import { Inflate, Zip, ZipDeflate } from 'fflate';
import { safePath } from './shared';

/**
 * Zip reading and writing for the web and Capacitor adapters (desktop does this in Rust), in
 * chunks because backups run past 100 MB.
 *
 * Reading goes through the central directory. Android writes entries without sizes up front, and
 * finding where those end by scanning can mistake picture data for a boundary.
 */

type Sink = (chunk: Uint8Array) => Promise<void>;

export interface ZipEntry {
  name: string;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  offset: number;
}

const CHUNK = 1 << 20;
const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

export async function readDirectory(blob: Blob): Promise<ZipEntry[]> {
  const tailStart = Math.max(0, blob.size - 65_557); // end record plus the longest possible comment
  const tail = viewOf(await bytesOf(blob.slice(tailStart)));
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Not a zip file.');
  const count = tail.getUint16(end + 10, true);
  const length = tail.getUint32(end + 12, true);
  const start = tail.getUint32(end + 16, true);
  if (count === 0xffff || start === 0xffffffff) throw new Error('This zip file is too large.');

  const bytes = await bytesOf(blob.slice(start, start + length));
  const dir = viewOf(bytes);
  const entries: ZipEntry[] = [];
  for (let i = 0, p = 0; i < count; i++) {
    if (p + 46 > bytes.length || dir.getUint32(p, true) !== 0x02014b50) throw new Error('The zip file is damaged.');
    const nameLength = dir.getUint16(p + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLength));
    if (!name.endsWith('/')) {
      entries.push({
        name,
        method: dir.getUint16(p + 10, true),
        crc: dir.getUint32(p + 16, true),
        compressedSize: dir.getUint32(p + 20, true),
        size: dir.getUint32(p + 24, true),
        offset: dir.getUint32(p + 42, true),
      });
    }
    p += 46 + nameLength + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true);
  }
  return entries;
}

/** Every file entry, after checking that none would be written outside the target folder. */
export async function readSafeDirectory(blob: Blob): Promise<ZipEntry[]> {
  const entries = await readDirectory(blob);
  entries.forEach((e) => safePath(e.name));
  return entries;
}

/** Unpacks one entry into `sink`, checking its length and checksum. */
export async function readEntry(blob: Blob, entry: ZipEntry, sink: Sink): Promise<void> {
  const header = viewOf(await bytesOf(blob.slice(entry.offset, entry.offset + 30)));
  if (header.byteLength < 30 || header.getUint32(0, true) !== 0x04034b50) throw new Error('The zip file is damaged.');
  if (entry.method !== 0 && entry.method !== 8) throw new Error(`Unsupported compression in ${entry.name}.`);
  const start = entry.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
  const end = start + entry.compressedSize;

  let crc = 0xffffffff;
  let size = 0;
  let out: Uint8Array[] = [];
  const inflate = new Inflate((chunk) => out.push(chunk));
  for (let at = start; at < end; at += CHUNK) {
    const chunk = await bytesOf(blob.slice(at, Math.min(at + CHUNK, end)));
    if (entry.method === 0) out.push(chunk);
    else inflate.push(chunk, at + CHUNK >= end);
    for (const piece of out) {
      crc = updateCrc(crc, piece);
      size += piece.length;
      if (piece.length > 0) await sink(piece);
    }
    out = [];
  }
  if (size !== entry.size || (crc ^ 0xffffffff) >>> 0 !== entry.crc) throw new Error(`${entry.name} is damaged.`);
}

export async function readEntryText(blob: Blob, name: string): Promise<string | null> {
  const entry = (await readDirectory(blob)).find((e) => e.name === name);
  if (!entry) return null;
  const decoder = new TextDecoder();
  let text = '';
  await readEntry(blob, entry, async (chunk) => {
    text += decoder.decode(chunk, { stream: true });
  });
  return text + decoder.decode();
}

/** Writes a zip into `sink`. Always deflate: Java's ZipInputStream refuses streamed stored entries. */
export async function writeZip(
  entries: { path: string; chunks: () => AsyncIterable<Uint8Array> }[],
  sink: Sink,
): Promise<void> {
  let out: Uint8Array[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    out.push(chunk);
  });
  const flush = async () => {
    const ready = out;
    out = [];
    for (const chunk of ready) if (chunk.length > 0) await sink(chunk);
  };
  for (const { path, chunks } of entries) {
    // Photos are already compressed, so don't spend time on them.
    const file = new ZipDeflate(safePath(path), { level: /\.(jpe?g|png|webp|gif|heic)$/i.test(path) ? 0 : 6 });
    zip.add(file);
    for await (const chunk of chunks()) {
      file.push(chunk);
      await flush();
    }
    file.push(new Uint8Array(0), true);
    await flush();
  }
  zip.end();
  await flush();
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

function updateCrc(crc: number, bytes: Uint8Array): number {
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  return crc;
}
