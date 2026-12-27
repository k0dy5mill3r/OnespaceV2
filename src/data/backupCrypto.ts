import type { FileAdapter } from '../platform';

/**
 * Password-protected backups: the ordinary .zip, encrypted with AES-256-GCM under a key from PBKDF2-SHA-256.
 * It goes piece by piece, so a backup of hundreds of MB never sits in memory whole. Plain .zip backups stay as they are,
 * and the Kotlin app can only read those.
 *
 * Layout: "OSBKENC1", iterations (u32), salt (16), piece size (u32); then each piece as IV (12) + ciphertext + tag (16).
 * Each piece's additional data is the header, its number and whether it's the last, so pieces can't be
 * reordered, dropped or cut off without the restore noticing.
 */

const MAGIC = new TextEncoder().encode('OSBKENC1');
const HEADER = 32;
const ITERATIONS = 600_000;
const PIECE = 1 << 20;
const IV = 12;
const TAG = 16;

/** The ending encrypted backups get after ".zip". */
export const ENCRYPTED_EXTENSION = 'enc';

async function keyFor(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as Uint8Array<ArrayBuffer>, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

const extra = (header: Uint8Array, index: number, last: boolean) => {
  const out = new Uint8Array(header.length + 5);
  out.set(header);
  new DataView(out.buffer).setUint32(header.length, index);
  out[header.length + 4] = last ? 1 : 0;
  return out;
};

/** Gives the bytes again in pieces of exactly `size`, but the last. */
async function* pieces(source: AsyncIterable<Uint8Array>, size: number): AsyncGenerator<Uint8Array> {
  let held = new Uint8Array(size);
  let filled = 0;
  for await (const chunk of source) {
    for (let at = 0; at < chunk.length; ) {
      const take = Math.min(size - filled, chunk.length - at);
      held.set(chunk.subarray(at, at + take), filled);
      filled += take;
      at += take;
      if (filled === size) {
        yield held;
        held = new Uint8Array(size);
        filled = 0;
      }
    }
  }
  if (filled > 0) yield held.subarray(0, filled);
}

/** Each piece with whether it's the last. An empty source gives one empty last piece. */
async function* withLast(source: AsyncIterable<Uint8Array>): AsyncGenerator<[Uint8Array, boolean]> {
  let pending: Uint8Array | null = null;
  for await (const piece of source) {
    if (pending) yield [pending, false];
    pending = piece;
  }
  yield [pending ?? new Uint8Array(), true];
}

export async function isEncryptedBackup(files: FileAdapter, path: string): Promise<boolean> {
  for await (const first of pieces(files.readChunks(path), MAGIC.length)) {
    return first.length === MAGIC.length && first.every((b, i) => b === MAGIC[i]);
  }
  return false;
}

export async function encryptBackup(files: FileAdapter, from: string, to: string, password: string, iterations = ITERATIONS): Promise<void> {
  if (!password) throw new Error('Choose a password.');
  const header = new Uint8Array(HEADER);
  header.set(MAGIC);
  const view = new DataView(header.buffer);
  view.setUint32(8, iterations);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  header.set(salt, 12);
  view.setUint32(28, PIECE);
  const key = await keyFor(password, salt, iterations);
  async function* sealed() {
    yield header;
    let index = 0;
    for await (const [plain, last] of withLast(pieces(files.readChunks(from), PIECE))) {
      const iv = crypto.getRandomValues(new Uint8Array(IV));
      const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: extra(header, index++, last) }, key, plain as Uint8Array<ArrayBuffer>));
      const out = new Uint8Array(IV + data.length);
      out.set(iv);
      out.set(data, IV);
      yield out;
    }
  }
  await files.writeChunks(to, sealed());
}

/** Writes the plain .zip to `to`. A wrong password and a damaged file both fail with the same message. */
export async function decryptBackup(files: FileAdapter, from: string, to: string, password: string): Promise<void> {
  const wrong = () => new Error('Wrong password, or the file is damaged.');
  const source = files.readChunks(from)[Symbol.asyncIterator]();
  // The header first, then whole encrypted pieces from what follows it.
  let rest: Uint8Array = new Uint8Array();
  const header = new Uint8Array(HEADER);
  let got = 0;
  while (got < HEADER) {
    const { value, done } = await source.next();
    if (done) throw new Error("That file isn't an Onespace backup.");
    const take = Math.min(HEADER - got, value.length);
    header.set(value.subarray(0, take), got);
    got += take;
    rest = value.subarray(take);
  }
  if (!MAGIC.every((b, i) => b === header[i])) throw new Error("That file isn't an Onespace backup.");
  const view = new DataView(header.buffer);
  const iterations = view.getUint32(8);
  const piece = view.getUint32(28);
  if (iterations < 1 || iterations > 10_000_000 || piece < 1 || piece > 64 << 20) throw wrong();
  const key = await keyFor(password, header.slice(12, 28), iterations);
  async function* after() {
    if (rest.length) yield rest;
    for (let next = await source.next(); !next.done; next = await source.next()) yield next.value;
  }
  async function* opened() {
    let index = 0;
    for await (const [box, last] of withLast(pieces(after(), IV + piece + TAG))) {
      if (box.length < IV + TAG) throw wrong();
      try {
        yield new Uint8Array(
          await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: box.slice(0, IV), additionalData: extra(header, index++, last) },
            key,
            box.slice(IV) as Uint8Array<ArrayBuffer>,
          ),
        );
      } catch {
        throw wrong();
      }
    }
  }
  try {
    await files.writeChunks(to, opened());
  } catch (error) {
    await files.remove(to);
    throw error;
  }
}
