import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NoteEditor } from '../../data/notes/editor';
import { strokePath, type Stroke } from '../../data/notes/ink';
import { DEFAULT_TOOLS, InkLayer, type ToolName } from './ink';

// There's no browser here. The layer's effects run on a page that only passes on events.
const effects = vi.hoisted(() => [] as (() => void | (() => void))[]);
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useEffect: (effect: () => void) => void effects.push(effect) }));

class Sheet extends EventTarget {
  captured: number[] = [];
  getBoundingClientRect = () => ({ left: 100, top: 50 });
  setPointerCapture = (id: number) => void this.captured.push(id);
}
type Kind = 'pen' | 'touch' | 'mouse';
interface More {
  pressure?: number;
  buttons?: number;
  button?: number;
  isPrimary?: boolean;
  steps?: [x: number, y: number, pressure: number][];
}

const line = (id: string, y: number): Stroke => ({ id, tool: 'PEN', color: 1, width: 2, points: [0, y, 1, 100, y, 1] });
let stop: () => void = () => undefined;
afterEach(() => stop());

function open({ tool = 'PEN' as ToolName, active = true, finger = true, strokes = [] as Stroke[], selected = new Set<string>() } = {}) {
  let now = 1000;
  let all: readonly Stroke[] = strokes;
  const sheet = new Sheet();
  const scrolled: number[] = [];
  const picked: string[][] = [];
  const editor = { get: () => ({ strokes: all }), setStrokes: (next: readonly Stroke[]) => void (all = next) } as unknown as NoteEditor;
  effects.length = 0;
  renderToStaticMarkup(
    <InkLayer
      page={{ current: sheet as unknown as HTMLDivElement }} scroller={{ current: { scrollBy: (_: number, y: number) => scrolled.push(y) } as unknown as HTMLDivElement }}
      editor={editor} strokes={strokes} tools={{ ...DEFAULT_TOOLS, tool }} active={active} finger={finger} dark={false} selected={selected} setSelected={(ids) => picked.push([...ids])}
    />,
  );
  const ends = effects.map((e) => e());
  stop = () => ends.forEach((end) => end?.());
  const fire = (type: string, values: object) => {
    const event = new Event(type, { cancelable: true, bubbles: true });
    const stopped = vi.spyOn(event, 'stopPropagation');
    for (const [k, value] of Object.entries({ timeStamp: now, ...values })) Object.defineProperty(event, k, { value });
    sheet.dispatchEvent(event);
    return { prevented: event.defaultPrevented, stopped: stopped.mock.calls.length > 0 };
  };
  /** Positions are on the page, whose corner is at 100, 50 in the window. */
  const pointer = (type: string) => (kind: Kind, id: number, x: number, y: number, { pressure = 0.5, buttons = 1, button = 0, isPrimary = true, steps = [] }: More = {}) => {
    now += 8;
    const at = (px: number, py: number, p: number) => ({ pointerType: kind, pointerId: id, clientX: px + 100, clientY: py + 50, pressure: p, buttons, button, isPrimary, timeStamp: now });
    return fire(`pointer${type}`, { ...at(x, y, pressure), getCoalescedEvents: () => steps.map((s) => at(...s)) });
  };
  return {
    sheet, scrolled, picked, fire, wait: (ms: number) => void (now += ms), strokes: () => all,
    down: pointer('down'), move: pointer('move'), up: pointer('up'), cancel: pointer('cancel'),
  };
}
const pressures = (s: Stroke) => s.points.filter((_, i) => i % 3 === 2);

describe('drawing with a pen', () => {
  it('keeps the pressure of every step, within what can be seen', () => {
    const n = open();
    expect(n.down('pen', 1, 10, 10, { pressure: 0 })).toEqual({ prevented: true, stopped: true });
    n.move('pen', 1, 60, 10, { steps: [[30, 10, 0.2], [45, 10, 0.6], [60, 10, 1.4]] });
    n.up('pen', 1, 70, 10, { pressure: 0 });
    const [stroke] = n.strokes();
    // Lifting the pen reports no pressure, which would end each line in a point.
    expect(pressures(stroke!)).toEqual([0.05, 0.2, 0.6, 1, 1]);
    expect(stroke!.points.slice(0, 2)).toEqual([10, 10]);
    expect(stroke!.points.slice(-3, -1)).toEqual([70, 10]);
    expect(n.sheet.captured).toEqual([1]);
    const height = (p: number) => Math.max(...[...strokePath({ ...stroke!, width: 10, points: [0, 0, p, 50, 0, p] }).matchAll(/[ML][\d.-]+ ([\d.-]+)/g)].map((m) => Number(m[1])));
    expect(height(1)).toBeGreaterThan(height(0.2) * 1.5);
  });

  it('writes while typing too, where fingers and mice do not', () => {
    const n = open({ active: false });
    for (const kind of ['touch', 'mouse'] as const) {
      expect(n.down(kind, 5, 0, 0)).toEqual({ prevented: false, stopped: false });
      n.move(kind, 5, 50, 0);
      n.up(kind, 5, 50, 0);
    }
    expect(n.strokes()).toEqual([]);
    n.down('pen', 1, 0, 0);
    n.move('pen', 1, 50, 0);
    n.up('pen', 1, 50, 0);
    expect(n.strokes().length).toBe(1);
  });

  it('erases with the side button and the other end', () => {
    for (const buttons of [3, 32]) {
      const n = open({ strokes: [line('1', 20), line('2', 80)] });
      n.down('pen', 1, 50, 20, { buttons });
      n.up('pen', 1, 50, 20, { buttons: 0 });
      expect(n.strokes().map((s) => s.id)).toEqual(['2']);
    }
  });

  it('opens no menu while the pen is used, but does later', () => {
    const n = open();
    n.down('pen', 1, 0, 0, { buttons: 3 });
    expect(n.fire('contextmenu', {})).toEqual({ prevented: true, stopped: true });
    n.up('pen', 1, 0, 0);
    expect(n.fire('contextmenu', {}).prevented).toBe(true);
    n.wait(1000);
    expect(n.fire('contextmenu', {})).toEqual({ prevented: false, stopped: false });
  });

  it('drops a stroke the system took over', () => {
    const n = open();
    n.down('pen', 1, 0, 0);
    n.move('pen', 1, 50, 0);
    n.cancel('pen', 1, 50, 0);
    expect(n.strokes()).toEqual([]);
  });
});

describe('a hand on the screen', () => {
  it('does not stop the pen, scroll, or move what it lies on', () => {
    const n = open();
    n.down('pen', 1, 0, 0);
    expect(n.down('touch', 2, 80, 200).stopped).toBe(true);
    expect(n.fire('touchstart', {}).prevented).toBe(true);
    n.down('touch', 3, 90, 220, { isPrimary: false });
    n.move('touch', 2, 80, 240);
    n.move('touch', 3, 90, 260);
    n.move('pen', 1, 50, 0);
    n.up('touch', 2, 80, 240);
    n.up('pen', 1, 60, 0);
    n.up('touch', 3, 90, 260);
    expect(n.strokes().length).toBe(1);
    expect(n.strokes()[0]!.points.slice(-3, -1)).toEqual([60, 0]);
    expect(n.scrolled).toEqual([]);
  });

  it('gives way when it came down before the pen', () => {
    for (const tool of ['PEN', 'ERASER'] as const) {
      const n = open({ tool, strokes: [line('1', 200), line('2', 20)] });
      n.down('touch', 2, 80, 200);
      n.move('touch', 2, 85, 205);
      n.down('touch', 3, 80, 300, { isPrimary: false });
      n.down('pen', 1, 0, 20);
      n.move('pen', 1, 50, 20);
      n.up('pen', 1, 50, 20);
      n.up('touch', 2, 85, 205);
      n.up('touch', 3, 80, 300);
      expect(n.strokes().map((s) => s.id).slice(0, 2)).toEqual(tool === 'PEN' ? ['1', '2'] : ['1']);
      expect(n.strokes().length).toBe(tool === 'PEN' ? 3 : 1);
    }
  });

  it('leaves no mark between two strokes of the pen, while a finger later does', () => {
    const n = open();
    n.move('pen', 1, 0, 0, { buttons: 0 });
    for (const marks of [0, 1]) {
      n.down('touch', 2, 80, 200);
      n.move('touch', 2, 120, 200);
      n.up('touch', 2, 120, 200);
      expect(n.strokes().length).toBe(marks);
      n.wait(1000);
    }
  });
});

describe('fingers', () => {
  it('scroll with two, taking back what the first one drew or erased', () => {
    for (const tool of ['PEN', 'ERASER', 'LASSO'] as const) {
      const n = open({ tool, strokes: [line('1', 100)] });
      n.down('touch', 2, 50, 100);
      n.down('touch', 3, 80, 100, { isPrimary: false });
      n.move('touch', 2, 50, 60);
      n.move('touch', 3, 80, 60);
      n.up('touch', 2, 50, 60);
      n.up('touch', 3, 80, 60);
      expect(n.strokes()).toEqual([line('1', 100)]);
      expect(n.scrolled).toEqual([20, 20]);
    }
  });

  it('are left to the page when only the pen draws', () => {
    const n = open({ finger: false });
    expect(n.down('touch', 2, 0, 0)).toEqual({ prevented: false, stopped: false });
    expect(n.fire('touchstart', {}).prevented).toBe(false);
    n.move('touch', 2, 0, 90);
    n.up('touch', 2, 0, 90);
    expect([n.strokes(), n.scrolled]).toEqual([[], []]);
  });

  it('still draw after the end of a touch was missed', () => {
    const n = open();
    n.down('touch', 2, 0, 0);
    n.cancel('touch', 9, 0, 0);
    n.down('touch', 4, 0, 0);
    n.move('touch', 4, 50, 0);
    n.up('touch', 4, 50, 0);
    expect(n.strokes().length).toBe(1);
    // Without pressure, speed shapes the line.
    expect(pressures(n.strokes()[0]!).every((p) => p >= 0.35 && p <= 1)).toBe(true);
  });
});

it('selects with a loop and drags the selection, never above the page', () => {
  const n = open({ tool: 'LASSO', strokes: [line('1', 20), line('2', 300)] });
  n.down('mouse', 1, -20, 0);
  for (const [x, y] of [[150, 0], [150, 60], [-20, 60]] as const) n.move('mouse', 1, x, y);
  n.up('mouse', 1, -20, 60);
  expect(n.picked.at(-1)).toEqual(['1']);

  const m = open({ tool: 'LASSO', strokes: [line('1', 20), line('2', 300)], selected: new Set(['1']) });
  m.down('mouse', 1, 50, 20);
  m.move('mouse', 1, 60, -90);
  m.up('mouse', 1, 60, -90);
  expect(m.strokes()[0]!.points).toEqual([10, 0, 1, 110, 0, 1]);
  expect(m.strokes()[1]).toEqual(line('2', 300));
});
