/** Handwriting, in the JSON the Kotlin app stores in `pages.ink`. Lengths are dp, which are CSS pixels. */

export interface Stroke {
  /** A 64-bit number, which JavaScript can't hold exactly, so it's kept as text. */
  id: string;
  tool: 'PEN' | 'HIGHLIGHTER';
  /** ARGB, like 0xFF1D1D24. */
  color: number;
  width: number;
  /** x, y, pressure, x, y, pressure, … */
  points: number[];
}

export const INK_COLORS = [0xff1d1d24, 0xff2f5bd3, 0xffd93a3a, 0xff1f9d57, 0xff8a3fd1, 0xfff08c00, 0xff8e6e53, 0xffe6007a];
export const HIGHLIGHTER_COLORS = [0xffffe135, 0xff7cf07c, 0xff66d9ff, 0xffff8ad8, 0xffffa94d];
export const PEN_WIDTHS = [1.6, 2.6, 4, 6.5];
export const HIGHLIGHTER_WIDTHS = [10, 16, 24];

/** Null when the text isn't handwriting this app understands. Such ink must be left alone, not saved over. */
export function decodeInk(data: string): Stroke[] | null {
  if (!data.trim()) return [];
  try {
    const { strokes = [] } = JSON.parse(data.replace(/"id"\s*:\s*(-?\d+)/g, '"id":"$1"')) as { strokes?: Stroke[] };
    return strokes.every((s) => typeof s.id === 'string' && Array.isArray(s.points)) ? strokes : null;
  } catch {
    return null;
  }
}

export const encodeInk = (strokes: readonly Stroke[]): string =>
  strokes.length === 0 ? '' : JSON.stringify({ strokes }).replace(/"id":"(-?\d+)"/g, '"id":$1');

let lastId = 0;
export function newStrokeId(): string {
  lastId = Math.max(lastId + 1, Date.now() * 1000);
  return String(lastId);
}

/** A CSS color. The default black ink turns near-white on dark paper. */
export function inkColor(color: number, dark: boolean): string {
  if (dark && color === INK_COLORS[0]) return '#ececf2';
  return `#${(color & 0xffffff).toString(16).padStart(6, '0')}`;
}

const n = (value: number) => Math.round(value * 100) / 100;
const circle = (x: number, y: number, r: number) =>
  `M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0z`;

/** SVG path data: a pressure-shaped outline to fill for the pen, a centerline to stroke for the highlighter. */
export function strokePath(s: Stroke): string {
  const p = s.points;
  const count = Math.floor(p.length / 3);
  if (count === 0) return '';
  const x = (i: number) => p[i * 3]!;
  const y = (i: number) => p[i * 3 + 1]!;
  if (s.tool === 'HIGHLIGHTER') {
    let d = `M${n(x(0))} ${n(y(0))}`;
    if (count === 1) return `${d}l.1 0`;
    for (let i = 1; i < count - 1; i++) d += `Q${n(x(i))} ${n(y(i))} ${n((x(i) + x(i + 1)) / 2)} ${n((y(i) + y(i + 1)) / 2)}`;
    return `${d}L${n(x(count - 1))} ${n(y(count - 1))}`;
  }
  const radius = (i: number) => (s.width / 2) * (0.35 + 0.65 * Math.min(1, Math.max(0, p[i * 3 + 2]!)));
  if (count === 1) return circle(x(0), y(0), radius(0));
  const left: [number, number][] = [];
  const right: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(count - 1, i + 1);
    const length = Math.hypot(x(b) - x(a), y(b) - y(a));
    const scale = radius(i) / (length > 0.0001 ? length : 1);
    const dx = (x(b) - x(a)) * scale;
    const dy = (y(b) - y(a)) * scale;
    left.push([x(i) - dy, y(i) + dx]);
    right.push([x(i) + dy, y(i) - dx]);
  }
  const side = (points: [number, number][]) => {
    let d = '';
    for (let i = 1; i < count - 1; i++) {
      const [ax, ay] = points[i]!;
      const [bx, by] = points[i + 1]!;
      d += `Q${n(ax)} ${n(ay)} ${n((ax + bx) / 2)} ${n((ay + by) / 2)}`;
    }
    return `${d}L${n(points[count - 1]![0])} ${n(points[count - 1]![1])}`;
  };
  right.reverse();
  const body = `M${n(left[0]![0])} ${n(left[0]![1])}${side(left)}L${n(right[0]![0])} ${n(right[0]![1])}${side(right)}z`;
  return body + circle(x(0), y(0), radius(0)) + circle(x(count - 1), y(count - 1), radius(count - 1));
}

/** True when the stroke passes within `radius` of a point. */
export function strokeHits(s: Stroke, px: number, py: number, radius: number): boolean {
  const reach = radius + s.width / 2;
  const p = s.points;
  for (let i = 0; i + 2 < p.length; i += 3) {
    const [bx, by] = [p[i]!, p[i + 1]!];
    const [ax, ay] = i > 0 ? [p[i - 3]!, p[i - 2]!] : [bx, by];
    const [dx, dy] = [bx - ax, by - ay];
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / len2));
    if (Math.hypot(px - (ax + t * dx), py - (ay + t * dy)) <= reach) return true;
  }
  return false;
}

export function inkBottom(strokes: readonly Stroke[]): number {
  let bottom = 0;
  for (const s of strokes) for (let i = 1; i < s.points.length; i += 3) bottom = Math.max(bottom, s.points[i]!);
  return bottom;
}

/** Moves whatever starts at or below `from` by `dy`, so ink stays beside the text it was written next to. */
export function shiftInk(strokes: readonly Stroke[], from: number, dy: number): Stroke[] {
  return strokes.map((s) => {
    let top = Infinity;
    for (let i = 1; i < s.points.length; i += 3) top = Math.min(top, s.points[i]!);
    return top < from ? s : { ...s, points: s.points.map((v, i) => (i % 3 === 1 ? v + dy : v)) };
  });
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Around every point of these strokes. Null when there are none. */
export function boundsOf(strokes: readonly Stroke[]): Box | null {
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const { points: p } of strokes) {
    for (let i = 0; i + 2 < p.length; i += 3) {
      box.left = Math.min(box.left, p[i]!);
      box.right = Math.max(box.right, p[i]!);
      box.top = Math.min(box.top, p[i + 1]!);
      box.bottom = Math.max(box.bottom, p[i + 1]!);
    }
  }
  return box.left === Infinity ? null : box;
}

export type Point = readonly [x: number, y: number];

export function isInside([x, y]: Point, loop: readonly Point[]): boolean {
  let inside = false;
  loop.forEach(([ax, ay], i) => {
    const [bx, by] = loop.at(i - 1)!;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  });
  return inside;
}

/** The strokes with most of their points inside a drawn loop. */
export function strokesIn(strokes: readonly Stroke[], loop: readonly Point[]): Stroke[] {
  if (loop.length < 3) return [];
  return strokes.filter(({ points: p }) => {
    const count = Math.floor(p.length / 3);
    const step = Math.max(1, Math.floor(count / 24));
    let [hits, total] = [0, 0];
    for (let i = 0; i < count; i += step) {
      total++;
      if (isInside([p[i * 3]!, p[i * 3 + 1]!], loop)) hits++;
    }
    return hits * 2 > total;
  });
}

export const movedBy = (s: Stroke, dx: number, dy: number): Stroke => ({ ...s, points: s.points.map((v, i) => (i % 3 === 0 ? v + dx : i % 3 === 1 ? v + dy : v)) });

/**
 * Sorts pen strokes into lines of writing. A stroke joins a line when its middle is within the line's height, or a
 * little above it for dots and accents. Each line then reads from left to right.
 */
export function groupLines(strokes: readonly Stroke[]): Stroke[][] {
  const lines: { top: number; bottom: number; strokes: [Stroke, Box][] }[] = [];
  const pens = strokes.filter((s) => s.tool === 'PEN').flatMap((s): [Stroke, Box][] => {
    const box = boundsOf([s]);
    return box ? [[s, box]] : [];
  });
  // Tall strokes first, so letters set a line's height and not dots.
  pens.sort(([, a], [, b]) => b.bottom - b.top - (a.bottom - a.top));
  for (const pen of pens) {
    const { top, bottom } = pen[1];
    const middle = (top + bottom) / 2;
    const line = lines.find((l) => {
      const height = Math.max(8, l.bottom - l.top);
      return middle >= l.top - height * 0.45 && middle <= l.bottom + height * 0.2;
    });
    if (!line) {
      lines.push({ top, bottom, strokes: [pen] });
      continue;
    }
    line.strokes.push(pen);
    // Only strokes mostly inside a line make it taller.
    if (Math.min(bottom, line.bottom) - Math.max(top, line.top) > (bottom - top) * 0.5) {
      line.top = Math.min(line.top, top);
      line.bottom = Math.max(line.bottom, bottom);
    }
  }
  return lines.sort((a, b) => a.top - b.top).map((l) => l.strokes.sort(([, a], [, b]) => a.left - b.left).map(([s]) => s));
}
