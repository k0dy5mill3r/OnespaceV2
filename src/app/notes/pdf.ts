import { ACCENTS, CODE_BACK, CODE_TEXT, css, INK, MUTED, pale } from '../../data/export/document';
import { exportNotePdf } from '../../data/export/notes';
import { PAGE_HEIGHT, PAGE_WIDTH, pageEnds, writePdf, type PdfPage, type PdfText } from '../../data/export/pdf';
import { formatDate } from '../../data/dates';
import type { Page } from '../../data/model';
import { isClosed, isToggle, NOTE_IMAGES, readBlocks, readPart } from '../../data/notes/content';
import { boundsOf, decodeInk } from '../../data/notes/ink';
import { decodeItems } from '../../data/notes/items';
import { siteName } from '../../data/notes/links';
import { pageTree, tintOf, titleOf } from '../../data/pages';
import { toBytes } from '../pictures';
import { flushAll, type Session } from '../session';
import { run, toast } from '../ui/host';
import { paintInk } from './drawing';
import { noteZoom } from './zoom';

/**
 * A PDF of the open note. Handwriting sits where it was written beside the text, so everything is drawn at the place
 * it has on the screen, always in light colors.
 */

const MARGIN = 24;
/** Pixels across a page: about 220 to the inch. */
const SHARPNESS = 1680;

interface Piece {
  top: number;
  bottom: number;
  draw: (context: CanvasRenderingContext2D) => void | Promise<void>;
  /** Text drawn with it, in the same units. */
  text?: Omit<PdfText, 'y'> & { baseline: number };
}

/** Breaks text as the browser does: at spaces, between ideographs, and inside words that don't fit. */
function wrap(context: CanvasRenderingContext2D, text: string, width: number): string[] {
  const fits = (s: string) => context.measureText(s.trimEnd()).width <= width + 0.5;
  return text.split('\n').flatMap((paragraph) => {
    const lines: string[] = [];
    let line = '';
    for (const word of paragraph.match(/\s+|[぀-鿿가-힯]|[^\s぀-鿿가-힯]+/g) ?? []) {
      if (fits(line + word)) {
        line += word;
        continue;
      }
      if (line.trim()) lines.push(line);
      line = line.trim() ? '' : line;
      for (const ch of word) {
        if (line && !fits(line + ch)) {
          lines.push(line);
          line = '';
        }
        line += ch;
      }
    }
    return [...lines, line];
  });
}

interface TextStyle {
  font: string;
  size: number;
  lineHeight: number;
  spacing: string;
}
const styleOf = (el: Element): TextStyle => {
  const s = getComputedStyle(el);
  return { font: `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`, size: parseFloat(s.fontSize), lineHeight: parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.5, spacing: s.letterSpacing === 'normal' ? '0px' : s.letterSpacing };
};

const measure = document.createElement('canvas').getContext('2d')!;

function textPieces(text: string, style: TextStyle, x: number, top: number, width: number, color: number, strike = false): Piece[] {
  measure.font = style.font;
  measure.letterSpacing = style.spacing;
  return wrap(measure, text, width).map((line, i) => {
    const y = top + i * style.lineHeight;
    const baseline = y + style.lineHeight / 2 + style.size * 0.35;
    const drawn = measure.measureText(line.trimEnd()).width;
    return {
      top: y, bottom: y + style.lineHeight, text: { text: line.trimEnd(), x, baseline, width: drawn, size: style.size },
      draw(context) {
        context.font = style.font;
        context.letterSpacing = style.spacing;
        context.fillStyle = css(color);
        context.fillText(line, x, baseline);
        if (strike) context.fillRect(x, baseline - style.size * 0.3, drawn, 1.2);
      },
    };
  });
}

async function build(session: Session, page: Page, sheet: HTMLElement): Promise<PdfPage[]> {
  const { store, platform } = session;
  const tint = ACCENTS[tintOf(page)] ?? ACCENTS[0]!;
  const origin = sheet.getBoundingClientRect();
  const placeOf = (el: Element) => {
    const r = el.getBoundingClientRect();
    const zoom = noteZoom();
    return { x: (r.left - origin.left) / zoom, y: (r.top - origin.top) / zoom, w: r.width / zoom, h: r.height / zoom };
  };
  const pieces: Piece[] = [];
  const shape = ({ x, y, w, h }: ReturnType<typeof placeOf>, radius: number, paint: (context: CanvasRenderingContext2D) => void) =>
    pieces.push({
      top: y, bottom: y + h,
      draw(context) {
        context.beginPath();
        context.roundRect(x, y, w, h, radius);
        paint(context);
      },
    });
  const fill = (color: number) => (context: CanvasRenderingContext2D) => {
    context.fillStyle = css(color);
    context.fill();
  };
  const picture = (file: string, x: number, y: number, w: number, h: number) =>
    pieces.push({
      top: y, bottom: y + h,
      async draw(context) {
        // Read again here, since a picture from an <img> would make the canvas unreadable.
        const bytes = await platform.files.read(`${NOTE_IMAGES}/${file}`).catch(() => null);
        const image = bytes && (await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>]), { imageOrientation: 'from-image' }).catch(() => null));
        if (!image) return;
        context.save();
        context.beginPath();
        context.roundRect(x, y, w, h, 12);
        context.clip();
        context.imageSmoothingQuality = 'high';
        context.drawImage(image, x, y, w, h);
        context.restore();
        image.close();
      },
    });
  const body = styleOf(sheet);
  const plain = (size: number, weight = 400): TextStyle => ({ font: `${weight} ${size}px ${getComputedStyle(sheet).fontFamily}`, size, lineHeight: size * 1.5, spacing: '0px' });

  // ---------- The typed text

  const { byId, path } = pageTree(store.get().pages);
  for (const b of await readBlocks(store.db, page.id)) {
    const row = sheet.querySelector<HTMLElement>(`[data-block="${CSS.escape(b.id)}"]`);
    // Closed toggles print closed, since handwriting below them has moved up.
    if (!row || row.hidden) continue;
    const mark = b.id.startsWith('psync-') ? tint : INK;
    const place = placeOf(row);
    if (b.type === 'DIVIDER') {
      [-18, 0, 18].forEach((dx) => shape({ x: place.x + place.w / 2 + dx - 3, y: place.y + place.h / 2 - 3, w: 6, h: 6 }, 3, fill(pale(mark, 0.7))));
      continue;
    }
    if (b.type === 'IMAGE') {
      const image = row.querySelector('img');
      const at = image && placeOf(image);
      if (at) picture(b.text, at.x, at.y, at.w, at.h);
      continue;
    }
    if (b.type === 'LINK' || b.type === 'PAGE') {
      const card = row.querySelector('button.w-full, a');
      const child = b.childPageId === null ? undefined : byId.get(b.childPageId);
      if (!card || (b.type === 'PAGE' && !child)) continue;
      const at = placeOf(card);
      shape(at, 16, fill(0xf4f3f7));
      const [first, second] = b.type === 'LINK' ? [siteName(b.text), b.text.replace(/^https?:\/\//, '')] : [titleOf(child!), ''];
      const line = (text: string, style: TextStyle, y: number, color: number) => pieces.push(...textPieces(text, style, at.x + 16, y, at.w - 32, color).slice(0, 1));
      line(first, plain(15, 500), second ? at.y + at.h / 2 - 22 : at.y + at.h / 2 - 11, INK);
      if (second) line(second, plain(13), at.y + at.h / 2 + 1, MUTED);
      continue;
    }
    const field = row.querySelector('textarea');
    if (!field) continue;
    const at = placeOf(field);
    const style = styleOf(field);
    const before = field.closest('.relative')!.previousElementSibling;
    const m = before && placeOf(before);
    const box = field.closest('.relative')!.parentElement!;
    if (b.type === 'CALLOUT') shape(placeOf(box), 16, fill(pale(tint, 0.13)));
    if (b.type === 'CODE') shape(placeOf(box), 14, fill(CODE_BACK));
    if (m && b.type === 'H1') shape(m, 2.5, fill(b.id.startsWith('psync-') ? tint : pale(tint, 0.45)));
    if (m && isToggle(b)) {
      const [cx, cy, r] = [m.x + m.w / 2, m.y + m.h / 2, 5];
      shape({ x: cx - r, y: cy - r, w: r * 2, h: r * 2 }, 0, (context) => {
        context.beginPath();
        if (isClosed(b)) [[-2, -r], [4, 0], [-2, r]].forEach(([dx, dy]) => context.lineTo(cx + dx!, cy + dy!));
        else [[-r, -2], [0, 4], [r, -2]].forEach(([dx, dy]) => context.lineTo(cx + dx!, cy + dy!));
        context.closePath();
        fill(mark)(context);
      });
    } else if (m && b.type === 'BULLET') {
      if (b.indent % 2 === 0) shape(m, 3.5, fill(mark));
      else {
        shape({ x: m.x + 0.8, y: m.y + 0.8, w: m.w - 1.6, h: m.h - 1.6 }, 3, (context) => {
          context.strokeStyle = css(mark);
          context.lineWidth = 1.6;
          context.stroke();
        });
      }
    }
    if (m && b.type === 'TODO') {
      shape({ x: m.x + 0.9, y: m.y + 0.9, w: m.w - 1.8, h: m.h - 1.8 }, m.w / 2, (context) => {
        context.strokeStyle = css(b.checked ? mark : MUTED);
        context.lineWidth = 1.8;
        if (b.checked) fill(mark)(context);
        context.stroke();
        if (!b.checked) return;
        context.beginPath();
        context.moveTo(m.x + m.w * 0.3, m.y + m.h * 0.52);
        context.lineTo(m.x + m.w * 0.45, m.y + m.h * 0.67);
        context.lineTo(m.x + m.w * 0.72, m.y + m.h * 0.36);
        context.strokeStyle = '#fff';
        context.stroke();
      });
    }
    if (m && b.type === 'NUMBERED') pieces.push(...textPieces(before.textContent ?? '', { ...body, ...styleOf(before) }, m.x, m.y, 100, mark));
    if (m && b.type === 'QUOTE') pieces.push(...textPieces('“', styleOf(before), m.x, m.y, 100, pale(mark, 0.6)).map(({ text: _, ...p }) => p));
    if (m && b.type === 'CALLOUT') pieces.push(...textPieces('💡', plain(17), m.x - 1, m.y - 3, 100, INK).map(({ text: _, ...p }) => p));
    pieces.push(...textPieces(b.text, style, at.x, at.y, at.w, b.type === 'CODE' ? CODE_TEXT : b.type === 'TODO' && b.checked ? MUTED : INK, b.type === 'TODO' && b.checked));
  }

  // ---------- What's placed freely

  for (const item of decodeItems(await readPart(store.db, page.id, 'items')) ?? []) {
    if (item.kind === 'IMAGE') picture(item.file, item.x, item.y, item.w, item.h);
    else {
      const field = sheet.querySelector(`[data-item="${CSS.escape(item.id)}"]`);
      if (!field) continue;
      const at = placeOf(field);
      pieces.push(...textPieces(item.text, styleOf(field), at.x, at.y, at.w, INK));
    }
  }
  const strokes = decodeInk(await readPart(store.db, page.id, 'ink')) ?? [];
  for (const s of strokes) {
    const box = boundsOf([s]);
    if (box) pieces.push({ top: box.top - s.width / 2, bottom: box.bottom + s.width / 2, draw: (context) => paintInk(context, [s]) });
  }

  // ---------- The title, above it all

  // Handwriting beside the red line is left of the text.
  const left = Math.min(0, Math.floor((boundsOf(strokes)?.left ?? 0) - 4));
  const width = -left + Math.max(sheet.clientWidth, ...(decodeItems(await readPart(store.db, page.id, 'items')) ?? []).map((i) => i.x + i.w + 12), (boundsOf(strokes)?.right ?? 0) + 12);
  const head: Piece[] = [];
  const unit = width / 840;
  const titleStyle = plain(30 * unit, 600);
  const title = textPieces([page.icon, page.title.trim() || 'Untitled'].filter(Boolean).join(' '), { ...titleStyle, lineHeight: 40 * unit }, 24, 0, width - 48, INK);
  const about = [path(page.id).slice(0, -1).map(titleOf).join(' › '), `Edited ${formatDate(page.updatedAt)}`].filter(Boolean).join('  ·  ');
  const under = title.at(-1)!.bottom;
  head.push(...title, ...textPieces(about, plain(13 * unit), 24, under, width - 48, MUTED).slice(0, 1));
  const rule = under + 30 * unit;
  head.push({
    top: rule, bottom: rule + 3 * unit,
    draw(context) {
      context.fillStyle = css(tint);
      context.fillRect(24, rule, width - 48, 3 * unit);
    },
  });
  const headHeight = rule + 12 * unit;
  const all = [...head, ...pieces.map((p) => ({ ...p, shift: headHeight }))] as (Piece & { shift?: number })[];

  // ---------- Pages

  const points = (PAGE_WIDTH - 2 * MARGIN) / width;
  const pixels = SHARPNESS / PAGE_WIDTH;
  const room = (PAGE_HEIGHT - 2 * MARGIN) / points;
  const spans = all.map((p) => ({ top: p.top + (p.shift ?? 0), bottom: p.bottom + (p.shift ?? 0) }));
  const total = Math.max(...spans.map((s) => s.bottom)) + 1;
  const out: PdfPage[] = [];
  let start = 0;
  for (const end of pageEnds(spans, total, room, room)) {
    const canvas = Object.assign(document.createElement('canvas'), { width: SHARPNESS, height: Math.round(PAGE_HEIGHT * pixels) });
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.scale(pixels, pixels);
    context.translate(MARGIN, MARGIN);
    context.scale(points, points);
    context.beginPath();
    context.rect(0, 0, width, end - start);
    context.clip();
    const text: PdfText[] = [];
    for (const [i, piece] of all.entries()) {
      const { top, bottom } = spans[i]!;
      if (bottom <= start || top >= end) continue;
      const dy = (piece.shift ?? 0) - start;
      context.save();
      context.translate(piece.shift === undefined ? 0 : -left, dy);
      await piece.draw(context);
      context.restore();
      if (piece.text && top >= start) {
        const t = piece.text;
        text.push({ text: t.text, x: MARGIN + (t.x - (piece.shift === undefined ? 0 : left)) * points, y: MARGIN + (t.baseline + dy) * points, width: t.width * points, size: t.size * points });
      }
    }
    out.push({ jpeg: await toBytes(canvas, 'image/jpeg', 0.9), width: canvas.width, height: canvas.height, text });
    // Phones count a canvas against the app until it's collected.
    canvas.width = canvas.height = 0;
    start = end;
  }
  return out;
}

export const savePdf = (session: Session, page: Page): void =>
  run(async () => {
    await flushAll();
    const sheet = document.querySelector<HTMLElement>('[data-sheet]');
    const now = session.store.get().pages.find((p) => p.id === page.id);
    if (!sheet || !now) return;
    const pages = await build(session, now, sheet);
    if ((await exportNotePdf(session.platform, now, writePdf(now.title.trim() || 'Untitled', pages))) && session.platform.kind !== 'capacitor') toast('Saved');
  })();
