import { normalizeUrl } from '../notes/links';
import { decodeEntities, parseHtml } from './html';
import { decodePath, mdBlock, type MdBlock } from './markdown';
import { sanitizeHtml } from './sanitize';

/** Pages saved from OneNote (File > Export) as .mht, .mhtml or .html. Other web pages saved that way work too, as one note. */

// ---------- The .mht container: an e-mail-like text with the page and its pictures as parts

export interface MhtPart {
  type: string;
  charset: string;
  /** Where the page finds it: an address, or "cid:" and an id. */
  names: string[];
  bytes: () => Uint8Array;
}

const toBytes = (binary: string) => Uint8Array.from(binary, (c) => c.charCodeAt(0));
function toBinary(bytes: Uint8Array): string {
  const out: string[] = [];
  for (let i = 0; i < bytes.length; i += 0x8000) out.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  return out.join('');
}

function decodeBody(body: string, encoding: string): Uint8Array {
  if (encoding === 'base64') {
    const clean = body.replace(/[^A-Za-z\d+/]/g, '');
    // A cut-off file can leave one character too many.
    return toBytes(atob(clean.length % 4 === 1 ? clean.slice(0, -1) : clean));
  }
  if (encoding === 'quoted-printable') {
    return toBytes(body.replace(/[ \t]+(?=\r?\n)/g, '').replace(/=\r?\n/g, '').replace(/=([\da-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))));
  }
  return toBytes(body);
}

function readPart(text: string, out: MhtPart[], depth = 0): void {
  const split = /\r?\n\r?\n/.exec(text);
  if (!split) return;
  const headers = new Map<string, string>();
  for (const line of text.slice(0, split.index).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon > 0) headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
  }
  const body = text.slice(split.index + split[0].length);
  const contentType = headers.get('content-type') ?? '';
  const parameter = (name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, 'i').exec(contentType)?.slice(1).find(Boolean) ?? '';
  const boundary = parameter('boundary');
  if (/^multipart\//i.test(contentType) && boundary && depth < 5) {
    for (const part of `\n${body}`.split(`\n--${boundary}`).slice(1)) if (!part.startsWith('--')) readPart(part.replace(/^[^\n]*\n/, '\n').replace(/^\n(?=\r?\n)/, '').replace(/^\n/, ''), out, depth + 1);
    return;
  }
  const location = headers.get('content-location');
  const id = headers.get('content-id')?.replace(/^<|>$/g, '');
  out.push({
    type: (contentType.split(';')[0] ?? '').trim().toLowerCase(), charset: parameter('charset'), names: [...(location ? [location] : []), ...(id ? [`cid:${id}`] : [])],
    bytes: () => decodeBody(body.replace(/\r?\n$/, ''), (headers.get('content-transfer-encoding') ?? '').toLowerCase()),
  });
}

export function parseMht(bytes: Uint8Array): MhtPart[] {
  const out: MhtPart[] = [];
  readPart(toBinary(bytes), out);
  return out;
}

/** Text in the encoding it says it's in. OneNote calls UTF-16 "unicode". */
export function decodeHtml(bytes: Uint8Array, charset = ''): string {
  const bom = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : bytes[0] === 0xef && bytes[1] === 0xbb ? 'utf-8' : '';
  const declared = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(toBinary(bytes.subarray(0, 2048)))?.[1] ?? '';
  const name = bom || (charset || declared || 'utf-8').toLowerCase();
  try {
    // A page that could be searched for its encoding above isn't in UTF-16, whatever it says.
    return new TextDecoder(/^(unicode|utf-?16)/.test(name) ? (bom || bytes[1] === 0 ? bom || 'utf-16le' : 'utf-8') : name).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

// ---------- The pages

export interface SavedPage {
  title: string;
  /** Pictures stand where they were, as IMAGE blocks whose text is the link in the page. */
  blocks: MdBlock[];
}

export const isOneNote = (html: string): boolean => /<meta[^>]+content\s*=\s*["']?(Microsoft )?OneNote/i.test(html) || /urn:schemas-microsoft-com:office:onenote/i.test(html.slice(0, 4096));

const attribute = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? decodeEntities(m[1] ?? m[2] ?? m[3] ?? '') : null;
};
const plain = (html: string) => decodeEntities(html.replace(/<[^>]*>/g, '')).replace(/[\s\u00a0]+/g, ' ').trim();

const MARK = '\ue000';

const PLACED = new RegExp(`<p>${MARK}\\d+${MARK}</p>`, 'g');

/** OneNote's cells hold whole paragraphs, which would each end the row. Pictures in them go below the table. */
const flatTable = (table: string): string => {
  const cells = table
    .replace(PLACED, '')
    .replace(/<input\b[^>]*>/gi, (tag) => (/ checked/i.test(tag) ? '☑ ' : '☐ '))
    .replace(/<\/?(?:p|div|ul|ol|li|h[1-6]|br)\b[^>]*>/gi, ' ');
  return `<div>${cells}</div>${(table.match(PLACED) ?? []).join('')}`;
};

function blocksOf(dirty: string, oneNote: boolean): MdBlock[] {
  const pictures: string[] = [];
  const marked = sanitizeHtml(dirty).replace(/<!--.*?-->/gs, '').replace(/<img\b[^>]*>/gi, (tag) => {
    const alt = attribute(tag, 'alt') ?? '';
    // Tags such as "To Do" are small pictures in front of the line.
    const size = Math.max(Number(attribute(tag, 'width') ?? 99), Number(attribute(tag, 'height') ?? 99));
    if (size <= 24 && alt) return /^to.?do\b/i.test(alt) ? `<input type=checkbox${/(completed|checked|done)/i.test(alt) && !/unchecked|not completed/i.test(alt) ? ' checked' : ''}>` : '';
    const link = attribute(tag, 'data-fullres-src') ?? attribute(tag, 'src');
    if (!link) return '';
    pictures.push(link);
    return `<p>${MARK}${pictures.length - 1}${MARK}</p>`;
  });
  const loose = marked
    .replace(new RegExp(`<(b|strong|i|em|s|strike|del)\\b[^>]*>\\s*(${PLACED.source})\\s*</\\1>`, 'gi'), '$2')
    .replace(/<pre\b[^>]*>.*?<\/pre>/gis, (pre) => pre.replace(PLACED, '</pre>$&<pre>'));
  // Elsewhere a table can be the layout of the whole page.
  const flat = oneNote ? loose.replace(/<table\b(?:(?!<table\b).)*?<\/table>/gis, flatTable) : loose;
  return parseHtml(flat).flatMap((b): MdBlock[] => {
    const at = new RegExp(`^${MARK}(\\d+)${MARK}$`).exec(b.text.trim());
    if (at) return [mdBlock('IMAGE', pictures[Number(at[1])]!)];
    if (!b.text.trim() && b.type !== 'DIVIDER') return [];
    const url = b.type === 'PARAGRAPH' && /^http/i.test(b.text) ? normalizeUrl(b.text) : null;
    return [url ? mdBlock('LINK', url) : b];
  });
}

/**
 * The pages in an exported page, section or notebook. OneNote writes them one after another, each starting with
 * its title in 20-point letters and then the date and time in gray.
 */
export function savedPages(html: string, name: string): SavedPage[] {
  const body = /<body[^>]*>(.*)/is.exec(html)?.[1]?.replace(/<\/body>.*$/is, '') ?? html;
  const own = plain(/<title[^>]*>(.*?)<\/title>/is.exec(html)?.[1] ?? '');
  if (!isOneNote(html)) return [{ title: own || name, blocks: blocksOf(body, false) }];
  const starts: { from: number; to: number; title: string }[] = [];
  const gray = /^(?:\s|<\/?(?:div|span|br|o:p)\b[^>]*>|&nbsp;)*<p[^>]*color:\s*(?:#767676|gray|#808080)[^>]*>.*?<\/p>/is;
  for (const m of body.matchAll(/<(p|h1)\b[^>]*font-size:\s*20(?:\.0)?pt[^>]*>(.*?)<\/\1>/gis)) {
    let to = m.index + m[0].length;
    const date = gray.exec(body.slice(to, to + 4000));
    // Big letters further down a page aren't a title.
    if (!date) continue;
    to += date[0].length;
    to += gray.exec(body.slice(to, to + 4000))?.[0].length ?? 0;
    starts.push({ from: m.index, to, title: plain(m[2]!) });
  }
  if (starts.length === 0) return [{ title: own || name, blocks: blocksOf(body, true) }];
  const before = blocksOf(body.slice(0, starts[0]!.from), true);
  const pages = starts.map(({ to, title }, i) => ({ title: title || 'Untitled', blocks: blocksOf(body.slice(to, starts[i + 1]?.from), true) }));
  if (before.length > 0) pages[0]!.blocks.unshift(...before);
  return pages;
}

/** The page inside an .mht, and a way to find the pictures it shows. */
export function openMht(bytes: Uint8Array): { html: string; find: (link: string) => MhtPart | null } | null {
  const parts = parseMht(bytes);
  const page = parts.find((p) => p.type === 'text/html') ?? parts.find((p) => p.type === 'application/xhtml+xml');
  if (!page) return null;
  const lower = (link: string) => decodePath(link).toLowerCase().replace(/\\/g, '/');
  const end = (link: string) => lower(link).split('/').at(-1)!;
  const images = parts.filter((p) => p.type.startsWith('image/'));
  return {
    html: decodeHtml(page.bytes(), page.charset),
    // The page says "Trip_files/image001.png"; the part says "file:///C:/1234/Trip_files/image001.png".
    find: (link) =>
      images.find((p) => p.names.some((n) => lower(n) === lower(link))) ?? images.find((p) => p.names.some((n) => lower(n).endsWith(`/${lower(link)}`))) ??
      images.find((p) => p.names.some((n) => end(n) === end(link))) ?? null,
  };
}

/** A picture written into the page itself. */
export function dataPicture(link: string): Uint8Array | null {
  const m = /^data:image\/[\w.+-]+;base64,(.*)$/is.exec(link);
  try {
    return m ? decodeBody(m[1]!, 'base64') : null;
  } catch {
    return null;
  }
}
