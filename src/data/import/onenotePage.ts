import type { NoteItem } from '../notes/items';
import { newStrokeId, type Stroke } from '../notes/ink';
import { normalizeUrl } from '../notes/links';
import { newId } from '../model';
import { decodeEntities, parseHtml } from './html';
import { mdBlock, type MdBlock } from './markdown';
import { sanitizeHtml } from './sanitize';

/**
 * A OneNote page as Microsoft Graph sends it, after signing in (`onenoteAccount.ts`): its HTML and, with handwriting, its InkML.
 * The Kotlin app's `OneNotePage.kt` and `OneNoteClient.kt`, with the same rules.
 */

/**
 * A picture on a OneNote page, with its spot on the page when OneNote gave one (CSS pixels). A picture that flows inside a
 * positioned box (rather than having a spot of its own) has the box's spot and the box's number in `flow`; pictures in the
 * same box go one under another.
 */
export interface OnImage {
  url: string;
  x: number | null;
  y: number | null;
  width: number | null;
  height: number | null;
  flow: number | null;
}

export interface OnConverted {
  blocks: MdBlock[];
  images: OnImage[];
}

const DEFAULT_FONT_PX = (11 * 96) / 72; // OneNote's Calibri 11
const LINE = 1.22;
const HEADING_PX: Record<string, number> = { h1: 16, h2: 14, h3: 12, h4: 12, h5: 11, h6: 11 };

function attr(attrs: string, name: string): string | null {
  const m = new RegExp(`(?<![\\w-])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs);
  return m ? (m[1] ?? m[2] ?? '') : null;
}

function position(attrs: string): [x: number, y: number] | null {
  const style = attr(attrs, 'style');
  if (!style || !/absolute/i.test(style)) return null;
  const left = Number(/left\s*:\s*(-?[\d.]+)px/i.exec(style)?.[1] ?? 0);
  const top = Number(/top\s*:\s*(-?[\d.]+)px/i.exec(style)?.[1] ?? 0);
  return [Number.isFinite(left) ? left : 0, Number.isFinite(top) ? top : 0];
}

/** A font-size in a style, in CSS pixels (OneNote writes points). */
function fontPx(style: string): number | null {
  const m = /font-size\s*:\s*([\d.]+)(pt|px)/i.exec(style);
  if (!m) return null;
  const v = Number(m[1]);
  if (!Number.isFinite(v)) return null;
  return m[2]!.toLowerCase() === 'pt' ? (v * 96) / 72 : v;
}

function cssPx(style: string, name: string): number | null {
  const v = Number(new RegExp(`(?<![-\\w])${name}\\s*:\\s*([\\d.]+)px`, 'i').exec(style)?.[1] ?? NaN);
  return Number.isFinite(v) ? v : null;
}

const numberOr = (text: string | null): number | null => {
  const v = text === null ? NaN : Number(text);
  return Number.isFinite(v) && text!.trim() !== '' ? v : null;
};

/**
 * Turns the HTML that Microsoft Graph returns for a OneNote page into blocks. Outlines, headings, lists, to-do tags and
 * tables become blocks (through `parseHtml`, like any HTML note); pictures are collected with their position.
 */
export function convertOneNoteHtml(dirty: string): OnConverted {
  const html = sanitizeHtml(dirty);
  const body = /<body[^>]*>(.*)<\/body>/is.exec(html)?.[1] ?? html;
  const images: OnImage[] = [];
  // OneNote places "outlines" (boxes of text and pictures) at a spot on the page, and things inside a box flow down from its
  // top. To put a picture where it really is, and so under any handwriting drawn on it, follow the flow: each line of text and
  // each picture moves a cursor down. Text height is estimated from the font size and the box's width.
  interface Box {
    n: number;
    x: number;
    y: number;
    width: number;
    cursor: number;
    chars: number;
    pictureInLine: boolean;
    /** True right after a line ends, so closing an outer block (a list item around a paragraph) adds nothing. */
    justEnded: boolean;
    font: number;
  }
  const endLine = (b: Box, empty: boolean) => {
    const perLine = Math.max(8, b.width / (b.font * 0.5));
    if (b.chars > 0) b.cursor += Math.max(1, Math.ceil(b.chars / perLine)) * b.font * LINE;
    else if (!b.pictureInLine && !b.justEnded && empty) b.cursor += b.font * LINE;
    b.chars = 0;
    b.pictureInLine = false;
    b.justEnded = true;
  };
  const stack: (Box | null)[] = [];
  let boxes = 0;
  let last = 0;
  for (const m of body.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g)) {
    const open = stack.at(-1);
    if (open) open.chars += decodeEntities(body.slice(last, m.index)).replace(/\s+/g, ' ').trim().length;
    last = m.index + m[0].length;
    const close = m[1] === '/';
    const name = m[2]!.toLowerCase();
    const attrs = m[3] ?? '';
    const box = open ?? null;
    switch (name) {
      case 'div': {
        if (close) {
          stack.pop();
          break;
        }
        const at = position(attrs);
        stack.push(at ? { n: boxes++, x: at[0], y: at[1], width: cssPx(attr(attrs, 'style') ?? '', 'width') ?? 624, cursor: 0, chars: 0, pictureInLine: false, justEnded: false, font: DEFAULT_FONT_PX } : box);
        break;
      }
      case 'p': case 'li': case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': case 'tr':
        if (!box) break;
        if (close) endLine(box, true);
        else {
          if (box.chars > 0) endLine(box, false); // text before a nested block
          box.justEnded = false;
          box.font = fontPx(attr(attrs, 'style') ?? '') ?? (Object.hasOwn(HEADING_PX, name) ? (HEADING_PX[name]! * 96) / 72 : DEFAULT_FONT_PX);
        }
        break;
      case 'br':
        if (box) endLine(box, true);
        break;
      case 'img': {
        const src = attr(attrs, 'data-fullres-src') ?? attr(attrs, 'src');
        if (src === null) break;
        const own = position(attrs);
        const style = attr(attrs, 'style') ?? '';
        const w = numberOr(attr(attrs, 'width')) ?? cssPx(style, 'width');
        const h = numberOr(attr(attrs, 'height')) ?? cssPx(style, 'height');
        const flowBox = own === null ? box : null;
        let y = own?.[1] ?? null;
        if (flowBox) {
          if (flowBox.chars > 0) endLine(flowBox, false); // a picture after text starts below it
          y = flowBox.y + flowBox.cursor;
          flowBox.cursor += (h ?? (w !== null ? w * 0.75 : 240)) + 2;
          flowBox.pictureInLine = true;
        }
        images.push({ url: decodeEntities(src), x: own?.[0] ?? flowBox?.x ?? null, y, width: w, height: h, flow: flowBox?.n ?? null });
        break;
      }
    }
  }
  const blocks = parseHtml(body.replace(/<img[^>]*>/gi, ''))
    .filter((b) => b.text.trim() !== '')
    // A line that's only a web address becomes a link card.
    .map((b) => {
      const url = b.type === 'PARAGRAPH' && /^http/i.test(b.text) ? normalizeUrl(b.text) : null;
      return url ? mdBlock('LINK', url) : b;
    });
  return { blocks, images };
}

// ---------- Handwriting (InkML)

interface Channel {
  name: string;
  units: string;
  max: number | null;
}

/** Size of one unit in CSS pixels (96 per inch). */
function toPixels(units: string | null | undefined): number {
  switch ((units ?? '').toLowerCase()) {
    case 'cm': return 96 / 2.54;
    case 'mm': return 96 / 25.4;
    case 'in': return 96;
    case 'pt': return 96 / 72;
    case 'px': case 'dev': return 1;
    default: return 96 / 2540; // himetric
  }
}

const parseColor = (hex: string | undefined): number => {
  const h = hex?.replace(/^#/, '');
  return h && /^[\da-f]{6}$/i.test(h) ? 0xff000000 + parseInt(h, 16) : 0xff000000;
};

/**
 * Decodes an InkML trace: points are separated by commas; each value may be prefixed with `!` (explicit), `'` (difference from
 * the last point) or `"` (difference of differences), and the mode sticks for that channel until it changes.
 */
export function decodeTrace(trace: string, channelCount: number): number[][] {
  const out: number[][] = [];
  const mode: string[] = Array<string>(channelCount).fill('!');
  const last: number[] = Array<number>(channelCount).fill(0);
  const velocity: number[] = Array<number>(channelCount).fill(0);
  for (const raw of trace.split(',')) {
    const point = raw.trim();
    if (!point) continue;
    const v: number[] = Array<number>(channelCount).fill(0);
    let c = 0;
    for (const t of point.matchAll(/([!'"])?\s*(-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g)) {
      if (c >= channelCount) break;
      if (t[1]) mode[c] = t[1];
      const n = Number(t[2]) || 0;
      if (mode[c] === "'") {
        velocity[c] = n;
        v[c] = last[c]! + n;
      } else if (mode[c] === '"') {
        velocity[c]! += n;
        v[c] = last[c]! + velocity[c]!;
      } else {
        velocity[c] = n - last[c]!;
        v[c] = n;
      }
      c++;
    }
    if (c === 0) continue;
    for (let i = c; i < channelCount; i++) v[i] = last[i]!;
    if (out.length === 0) velocity.fill(0);
    for (let i = 0; i < channelCount; i++) last[i] = v[i]!;
    out.push(v);
  }
  return out;
}

/**
 * Reads OneNote's InkML into strokes, in CSS pixels on the page (the same space as the page's HTML positions). Supports the
 * InkML value encodings: explicit, first and second differences.
 */
export function parseInkMl(xml: string): Stroke[] {
  const channelBlock = /<(?:inkml:)?traceFormat[^>]*>(.*?)<\/(?:inkml:)?traceFormat>/s.exec(xml)?.[1] ?? '';
  let channels: Channel[] = [...channelBlock.matchAll(/<(?:inkml:)?channel\b([^>]*)\/?>/g)].map(([, a = '']) => ({
    name: (attr(a, 'name') ?? '').toUpperCase(), units: (attr(a, 'units') ?? '').toLowerCase(), max: numberOr(attr(a, 'max')),
  }));
  if (channels.length === 0) channels = [{ name: 'X', units: 'himetric', max: null }, { name: 'Y', units: 'himetric', max: null }];
  const index = (name: string, fallback: number) => {
    const i = channels.findIndex((c) => c.name === name);
    return i >= 0 ? i : fallback;
  };
  const [xi, yi, fi] = [index('X', 0), index('Y', 1), index('F', -1)];
  const [scaleX, scaleY] = [toPixels(channels[xi]?.units), toPixels(channels[yi]?.units)];
  const maxF = channels[fi]?.max ?? 32767;

  const brushes = new Map<string, Map<string, { value: string; units: string | null }>>();
  for (const [, id = '', inside = ''] of xml.matchAll(/<(?:inkml:)?brush\b[^>]*xml:id="([^"]+)"[^>]*>(.*?)<\/(?:inkml:)?brush>/gs)) {
    const props = new Map<string, { value: string; units: string | null }>();
    for (const [, p = ''] of inside.matchAll(/<(?:inkml:)?brushProperty\b([^>]*)\/?>/g)) props.set((attr(p, 'name') ?? '').toLowerCase(), { value: attr(p, 'value') ?? '', units: attr(p, 'units') });
    brushes.set(id, props);
  }

  const strokes: Stroke[] = [];
  for (const [, attrs = '', trace = ''] of xml.matchAll(/<(?:inkml:)?trace\b([^>]*)>(.*?)<\/(?:inkml:)?trace>/gs)) {
    const brush = brushes.get((attr(attrs, 'brushRef') ?? '').replace(/^#/, '')) ?? new Map<string, { value: string; units: string | null }>();
    const values = decodeTrace(trace, channels.length);
    if (values.length === 0) continue;
    const points: number[] = [];
    for (const v of values) {
      points.push((v[xi] ?? 0) * scaleX, (v[yi] ?? 0) * scaleY, fi >= 0 ? Math.min(1, Math.max(0.05, (v[fi] ?? maxF / 2) / maxF)) : 0.5);
    }
    const width = brush.get('width');
    const w = numberOr(width?.value ?? null);
    const transparency = numberOr(brush.get('transparency')?.value ?? null) ?? 0;
    const highlighter = transparency > 0 || brush.get('tip')?.value.toLowerCase() === 'rectangle';
    strokes.push({
      id: newStrokeId(), tool: highlighter ? 'HIGHLIGHTER' : 'PEN', color: parseColor(brush.get('color')?.value),
      width: Math.min(40, Math.max(0.8, w !== null ? w * toPixels(width?.units ?? 'himetric') : 2)), points,
    });
  }
  return strokes;
}

/**
 * Moves a stroke by (`dx`, `dy`) and makes it smaller to store: points closer than `minGap` to the last kept point are dropped
 * (OneNote records far more than the eye can see) and positions are rounded to a tenth. The first and last points are kept.
 */
export function compacted(s: Stroke, dx = 0, dy = 0, minGap = 0.6): Stroke {
  const count = Math.floor(s.points.length / 3);
  if (count === 0) return s;
  const p = s.points;
  const out: number[] = [];
  const keep = (i: number) => out.push(Math.round((p[i * 3]! + dx) * 10) / 10, Math.round((p[i * 3 + 1]! + dy) * 10) / 10, Math.round(p[i * 3 + 2]! * 100) / 100);
  keep(0);
  let [lx, ly] = [p[0]!, p[1]!];
  for (let i = 1; i < count; i++) {
    const [x, y] = [p[i * 3]!, p[i * 3 + 1]!];
    if (i === count - 1 || Math.hypot(x - lx, y - ly) >= minGap) {
      keep(i);
      [lx, ly] = [x, y];
    }
  }
  return { ...s, points: out };
}

// ---------- Placing pictures and ink

/** A picture of the page once it's kept: its file in note_images and height / width. */
export interface KeptPicture {
  image: OnImage;
  file: string;
  aspect: number;
}

/** A picture's size on the page: OneNote's size when given (kept in proportion), else 320 wide. */
function sizeOf({ image, aspect }: KeptPicture): [w: number, h: number] {
  const w = Math.min(4000, Math.max(48, image.width ?? 320));
  const h = image.height !== null && image.width !== null ? image.height * (w / image.width) : w * aspect;
  return [w, h];
}

/**
 * Pictures and ink keep their layout relative to each other, moved below the typed text (`blockCount` lines). Pictures with no
 * place at all go below everything else. `images` are all the page's pictures, kept or not, since they set the layout.
 */
export function placeOnPage(images: readonly OnImage[], kept: readonly KeptPicture[], strokes: readonly Stroke[], blockCount: number): { items: NoteItem[]; ink: Stroke[] } {
  const textBottom = 90 + blockCount * 34;
  const xs = (s: Stroke) => s.points.filter((_, i) => i % 3 === 0);
  const ys = (s: Stroke) => s.points.filter((_, i) => i % 3 === 1);
  const placed = images.filter((i) => i.y !== null);
  const least = (values: number[]) => (values.length > 0 ? Math.min(...values) : null);
  const tops = [least(placed.map((i) => i.y!)), least(strokes.flatMap(ys))].filter((v) => v !== null);
  const lefts = [least(placed.map((i) => i.x ?? 0)), least(strokes.flatMap(xs))].filter((v) => v !== null);
  const minTop = tops.length > 0 ? Math.min(...tops) : 0;
  const minLeft = lefts.length > 0 ? Math.min(...lefts) : 0;
  const dx = 24 - minLeft;
  const dy = textBottom - minTop;

  const items: NoteItem[] = [];
  const loose: KeptPicture[] = [];
  for (const k of kept) {
    if (k.image.y === null) {
      loose.push(k);
      continue;
    }
    const [w, h] = sizeOf(k);
    items.push({ id: newId(), kind: 'IMAGE', x: (k.image.x ?? minLeft) + dx, y: k.image.y + dy, w, h, text: '', file: k.file });
  }
  const inkBottom = strokes.length > 0 ? Math.max(...strokes.flatMap(ys)) + dy : 0;
  let stackY = Math.max(textBottom, ...items.map((i) => i.y + i.h), inkBottom) + 24;
  for (const k of loose) {
    const [w, h] = sizeOf(k);
    items.push({ id: newId(), kind: 'IMAGE', x: 24, y: stackY, w, h, text: '', file: k.file });
    stackY += h + 16;
  }
  return { items, ink: strokes.map((s) => compacted(s, dx, dy)) };
}

// ---------- Graph's replies

/** Splits a multipart body into [headers, content] pairs. */
export function splitMultipart(body: string, boundary: string): [headers: string, content: string][] {
  const out: [string, string][] = [];
  for (const part of body.split(`--${boundary}`)) {
    const p = part.replace(/^[\r\n]+/, '');
    if (!p.trim() || p.startsWith('--')) continue;
    const split = /\r?\n\r?\n/.exec(p);
    if (!split) continue;
    out.push([p.slice(0, split.index), p.slice(split.index + split[0].length).replace(/[\r\n]+$/, '')]);
  }
  return out;
}

/**
 * A page's HTML and InkML from what Graph sent. With handwriting it's a multipart body; Onespace isn't given the reply's
 * headers, so the boundary is read from its first line.
 */
export function pageParts(text: string): { html: string; inkml: string | null } {
  const boundary = /^\s*--([^\s]+)\r?\n/.exec(text)?.[1];
  if (!boundary) return { html: text, inkml: null };
  const parts = splitMultipart(text, boundary);
  const html = parts.find(([h]) => h.toLowerCase().includes('html'))?.[1] ?? parts[0]?.[1] ?? '';
  return { html, inkml: parts.find(([h]) => h.toLowerCase().includes('inkml'))?.[1] ?? null };
}

/** What a failed Graph request means, for the person. Never holds a token: Graph's own message at most. */
export function graphError(status: number, body: string): string {
  let message = '';
  try {
    message = (JSON.parse(body) as { error?: { message?: string } }).error?.message ?? '';
  } catch {
    // No explanation then.
  }
  switch (status) {
    case 429: return 'Microsoft limits how fast OneNote can be read and asked Onespace to wait longer than it could.';
    case 401: return "Microsoft didn't let Onespace read OneNote for this account. Sign in again; if it keeps happening, the account may not allow OneNote access from other apps.";
    case 403: return `This account doesn't allow reading these notebooks${message ? ` (${message})` : '.'}`;
    case 404: return "OneNote couldn't find that item. It may have been moved or deleted.";
    default: return message || `OneNote returned an error (${status}).`;
  }
}
