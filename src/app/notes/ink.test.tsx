import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NoteEditor } from '../../data/notes/editor';
import { strokePath, type Stroke } from '../../data/notes/ink';
import { DEFAULT_TOOLS, InkLayer, type ToolName } from './ink';

// There's no browser here. The layer's effects run on a page that only passes on events.
const effects = vi.hoisted(() => [] as (() => void | (() => void))[]);
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useEffect: (effect: () => void) => void effects.push(effect) }));

const zoom = vi.hoisted(() => ({ now: 1, by: [] as number[][] }));
vi.mock('./zoom', () => ({ noteZoom: () => zoom.now, zoomBy: (...to: number[]) => void zoom.by.push(to) }));

// Letters need a laid-out page. Here the pen takes the one letter whose place it touches: 10 wide each, on a line at y 300.
const TEXT_Y = 300;
vi.mock('./textEraser', () => ({
  textEraser: () => {
    const letters = new Set<number>();
    return {
      touch: (x: number, y: number) => void (Math.abs(y - TEXT_Y) <= 5 && letters.add(Math.floor(x / 10))),
      shape: () => '',
      cuts: () => new Map(letters.size > 0 ? [['line', [...letters].sort((a, b) => a - b).map((l) => [l, l + 1] as const)]] : []),
    };
  },
}));

class Sheet extends EventTarget {
  captured: number[] = [];
  /** How much of the page is left of it: the margin. */
  offsetLeft = 32;
  contains = () => true;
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
afterEach(() => {
  stop();
  zoom.now = 1;
  zoom.by = [];
});
/** Frames wait until a test draws them. */
let frames: ((time: number) => void)[] = [];
vi.stubGlobal('requestAnimationFrame', (frame: (time: number) => void) => frames.push(frame));
vi.stubGlobal('window', new EventTarget());
vi.stubGlobal('cancelAnimationFrame', () => void (frames = []));

function open({ tool = 'PEN' as ToolName, active = true, finger = true, strokes = [] as Stroke[], selected = new Set<string>() } = {}) {
  let now = 1000;
  let all: readonly Stroke[] = strokes;
  const sheet = new Sheet();
  const scrolled: number[] = [];
  const picked: string[][] = [];
  const wiped: [number, number][][] = [];
  const around = Object.assign(new EventTarget(), { scrollBy: (_: number, y: number) => scrolled.push(y) });
  const editor = { get: () => ({ strokes: all }), setStrokes: (next: readonly Stroke[]) => void (all = next), eraseText: (cuts: Map<string, [number, number][]>) => void wiped.push(cuts.get('line')!) } as unknown as NoteEditor;
  effects.length = 0;
  frames = [];
  renderToStaticMarkup(
    <InkLayer
      page={{ current: sheet as unknown as HTMLDivElement }} scroller={{ current: around as unknown as HTMLDivElement }}
      editor={editor} strokes={strokes} tools={{ ...DEFAULT_TOOLS, tool }} active={active} finger={finger} dark={false} selected={selected} setSelected={(ids) => picked.push([...ids])}
    />,
  );
  const ends = effects.map((e) => e());
  stop = () => ends.forEach((end) => end?.());
  const fire = (type: string, values: object) => {
    const event = new Event(type, { cancelable: true, bubbles: true });
    const stopped = vi.spyOn(event, 'stopPropagation');
    for (const [k, value] of Object.entries({ timeStamp: now, ...values })) Object.defineProperty(event, k, { value });
    (type === 'contextmenu' || type === 'touchstart' ? around : sheet).dispatchEvent(event);
    return { prevented: event.defaultPrevented, stopped: stopped.mock.calls.length > 0 };
  };
  /** Positions are on the page, whose corner is at 100, 50 in the window. */
  const pointer = (type: string) => (kind: Kind, id: number, x: number, y: number, { pressure = 0.5, buttons = 1, button = 0, isPrimary = true, steps = [] }: More = {}) => {
    now += 8;
    const at = (px: number, py: number, p: number) => ({ pointerType: kind, pointerId: id, clientX: px + 100, clientY: py + 50, pressure: p, buttons, button, isPrimary, timeStamp: now });
    return fire(`pointer${type}`, { ...at(x, y, pressure), getCoalescedEvents: () => steps.map((s) => at(...s)) });
  };
  return {
    sheet, scrolled, picked, wiped, fire, barrel: (pressed: boolean) => void window.dispatchEvent(new CustomEvent('spen-barrel', { detail: { pressed } })), wait: (ms: number) => void (now += ms), strokes: () => all,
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
    expect(pressures(stroke!)).toEqual([0.2, 0.2, 0.6, 1, 1]);
    expect(stroke!.points.slice(0, 2)).toEqual([10, 10]);
    expect(stroke!.points.slice(-3, -1)).toEqual([70, 10]);
    expect(n.sheet.captured).toEqual([1]);
    const height = (p: number) => Math.max(...[...strokePath({ ...stroke!, width: 10, points: [0, 0, p, 50, 0, p] }).matchAll(/[ML][\d.-]+ ([\d.-]+)/g)].map((m) => Number(m[1])));
    expect(height(1)).toBeGreaterThan(height(0.2) * 1.5);
  });

  it('writes on the page whatever its zoom, in the margin too but never past its edge', () => {
    zoom.now = 2;
    const n = open();
    n.down('pen', 1, 100, 60);
    n.move('pen', 1, -200, 60);
    n.up('pen', 1, -200, 60);
    const [stroke] = n.strokes();
    expect(stroke!.points.slice(0, 2)).toEqual([50, 30]);
    expect(stroke!.points.slice(-3, -1)).toEqual([-32, 30]);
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

  it('erases only while the side button is held, also in the middle of a line', () => {
    for (const buttons of [3, 32]) {
      const n = open({ strokes: [line('1', 20), line('2', 80)] });
      n.down('pen', 1, 50, 0);
      n.move('pen', 1, 50, 10);
      n.move('pen', 1, 50, 20, { buttons, button: buttons === 32 ? 5 : 2 });
      n.move('pen', 1, 50, 30, { buttons });
      expect(n.strokes().map((s) => s.id)).toEqual(['2', expect.any(String)]);
      // Let go: it writes again, and touching line 2 leaves it alone.
      n.move('pen', 1, 50, 60, { button: buttons === 32 ? 5 : 2 });
      n.move('pen', 1, 50, 80);
      n.up('pen', 1, 50, 80, { buttons: 0 });
      expect(n.strokes()[0]!.id).toBe('2');
      expect(n.strokes().at(-1)!.points.slice(0, 2)).toEqual([50, 60]);
      expect(n.strokes().some((s) => s.id === '1')).toBe(false);
    }
  });

  it('keeps erasing while the button is held from one touch to the next, then writes', () => {
    const n = open({ strokes: [line('1', 20), line('2', 80), line('3', 140), line('4', 200)] });
    const left = () => n.strokes().map((s) => s.id);
    n.down('pen', 1, 50, 20, { buttons: 3 });
    n.up('pen', 1, 50, 20, { buttons: 2 });
    expect(left()).toEqual(['2', '3', '4']);
    // Lifted, with the button still held.
    n.move('pen', 1, 50, 50, { buttons: 2, pressure: 0 });
    n.down('pen', 2, 50, 80, { buttons: 33 });
    n.up('pen', 2, 50, 80, { buttons: 32 });
    expect(left()).toEqual(['3', '4']);
    // The WebView leaves the button out until the pen moves.
    n.down('pen', 3, 50, 135, { buttons: 1 });
    expect(left()).toEqual(['3', '4']);
    n.move('pen', 3, 50, 140, { buttons: 3 });
    n.up('pen', 3, 50, 140, { buttons: 0 });
    expect(left()).toEqual(['4']);
    n.down('pen', 4, 0, 200);
    n.move('pen', 4, 50, 200);
    n.up('pen', 4, 50, 200, { buttons: 0 });
    expect(left()).toEqual(['4', expect.any(String)]);
  });

  it('believes Android when the pen events never mention the button', () => {
    const n = open({ strokes: [line('1', 20), line('2', 80), line('3', 140)] });
    n.barrel(true);
    for (const [id, y] of [[1, 20], [2, 80]] as const) {
      n.down('pen', id, 50, y);
      n.move('pen', id, 60, y);
      n.up('pen', id, 60, y, { buttons: 0 });
      n.move('pen', id, 60, y, { buttons: 0, pressure: 0 });
    }
    expect(n.strokes().map((s) => s.id)).toEqual(['3']);
    n.barrel(false);
    n.down('pen', 3, 50, 140);
    n.move('pen', 3, 90, 140);
    n.up('pen', 3, 90, 140, { buttons: 0 });
    expect(n.strokes().length).toBe(2);
  });

  it('takes back the mark made before Android tells of the button', () => {
    const n = open({ strokes: [line('1', 20)] });
    n.down('pen', 1, 40, 5);
    n.move('pen', 1, 50, 20);
    n.barrel(true);
    n.up('pen', 1, 50, 20, { buttons: 0 });
    expect(n.strokes()).toEqual([]);
  });

  it('deletes the letters it passes once it lifts or the button is let go, and never with the eraser tool', () => {
    const n = open();
    n.down('pen', 1, 5, TEXT_Y, { buttons: 3 });
    // A fast pen skips letters between two events. The eraser doesn't.
    n.move('pen', 1, 45, TEXT_Y, { buttons: 3 });
    expect(n.wiped).toEqual([]);
    n.up('pen', 1, 45, TEXT_Y, { buttons: 2 });
    expect(n.wiped).toEqual([[[0, 1], [1, 2], [2, 3], [3, 4], [4, 5]]]);
    n.down('pen', 2, 75, TEXT_Y, { buttons: 3 });
    n.move('pen', 2, 75, TEXT_Y + 20, { buttons: 1 });
    expect(n.wiped[1]).toEqual([[7, 8]]);
    n.up('pen', 2, 75, TEXT_Y + 20, { buttons: 0 });

    const tool = open({ tool: 'ERASER' });
    tool.down('pen', 1, 5, TEXT_Y);
    tool.up('pen', 1, 5, TEXT_Y, { buttons: 0 });
    expect(tool.wiped).toEqual([]);
  });

  it('erases and writes nothing while the pen hovers with its button held', () => {
    const n = open({ strokes: [line('1', 20)] });
    n.down('pen', 1, 50, 20, { buttons: 2, button: 2, pressure: 0 });
    n.move('pen', 1, 60, 20, { buttons: 2, pressure: 0 });
    n.move('pen', 1, 70, 20, { buttons: 0, pressure: 0 });
    n.move('pen', 1, 90, 20, { buttons: 0, pressure: 0 });
    expect(n.strokes()).toEqual([line('1', 20)]);
  });

  it('leaves no mark when the button is let go just before the pen lifts', () => {
    const n = open({ strokes: [line('1', 20)] });
    n.down('pen', 1, 50, 20, { buttons: 3 });
    n.move('pen', 1, 51, 20);
    n.up('pen', 1, 51, 20, { buttons: 0 });
    expect(n.strokes()).toEqual([]);
  });

  it('marks the lightest touch at once, wide enough to see', () => {
    const n = open();
    n.down('pen', 1, 10, 10, { pressure: 0 });
    n.up('pen', 1, 10, 10, { pressure: 0 });
    expect(n.strokes()[0]!.points).toEqual([10, 10, 0.2]);
  });

  it('opens no menu while the pen is used, but does later', () => {
    const n = open();
    n.down('pen', 1, 0, 0, { buttons: 3 });
    expect(n.fire('contextmenu', {})).toEqual({ prevented: true, stopped: true });
    n.up('pen', 1, 0, 0);
    expect(n.fire('contextmenu', {}).prevented).toBe(true);
    n.wait(1000);
    expect(n.fire('contextmenu', {})).toEqual({ prevented: false, stopped: false });
    n.barrel(true);
    expect(n.fire('contextmenu', { pointerType: 'pen' }).prevented).toBe(true);
    expect(n.fire('contextmenu', { pointerType: 'mouse' }).prevented).toBe(false);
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

  it('keep the page going when they let go while moving, until something touches it', () => {
    const n = open();
    const scroll = (rest: number) => {
      n.down('touch', 2, 50, 100);
      n.down('touch', 3, 80, 100, { isPrimary: false });
      n.move('touch', 2, 50, 60);
      n.move('touch', 3, 80, 60);
      n.wait(rest);
      n.up('touch', 2, 50, 60);
      n.up('touch', 3, 80, 60);
    };
    scroll(300);
    expect(frames.length).toBe(0);
    scroll(0);
    n.scrolled.length = 0;
    for (let time = 0; frames.length > 0 && time < 10_000; time += 16) frames.shift()!(time);
    expect(frames.length).toBe(0);
    expect(n.scrolled.length).toBeGreaterThan(10);
    expect(n.scrolled.at(-1)!).toBeLessThan(n.scrolled[0]! / 10);
    scroll(0);
    expect(frames.length).toBe(1);
    n.down('pen', 1, 0, 0);
    expect(frames.length).toBe(0);
  });

  it('zoom with two around the middle between them, and never while they only scroll or lie beside the pen', () => {
    const n = open();
    const pinch = () => {
      n.down('touch', 2, 100, 100);
      n.down('touch', 3, 200, 100, { isPrimary: false });
      for (const by of [20, 40, 60]) {
        n.move('touch', 2, 100 - by, 100);
        n.move('touch', 3, 200 + by, 100);
      }
      n.up('touch', 2, 40, 100);
      n.up('touch', 3, 260, 100);
    };
    pinch();
    // Positions in the window, where the page's corner is at 100, 50. Nothing goes on by itself after a pinch.
    expect(zoom.by).toEqual([[180 / 140, 250, 150], [220 / 180, 250, 150]]);
    expect([n.strokes(), frames.length]).toEqual([[], 0]);
    zoom.by = [];
    n.down('pen', 1, 0, 0);
    n.up('pen', 1, 0, 0);
    pinch();
    n.wait(1000);
    n.down('touch', 2, 100, 100);
    n.down('touch', 3, 100, 130, { isPrimary: false });
    for (const y of [40, 80, 120]) {
      n.move('touch', 2, 100, 100 + y);
      n.move('touch', 3, 100, 130 + y);
    }
    expect(zoom.by).toEqual([]);
  });

  it('are ours to zoom with as soon as there are two, also when only the pen draws', () => {
    const n = open({ finger: false, active: false });
    n.down('touch', 2, 100, 100);
    expect(n.fire('touchstart', { touches: [1] }).prevented).toBe(false);
    n.down('touch', 3, 200, 100, { isPrimary: false });
    expect(n.fire('touchstart', { touches: [1, 2] }).prevented).toBe(true);
    n.move('touch', 2, 80, 100);
    n.move('touch', 3, 220, 100);
    n.move('touch', 2, 60, 100);
    n.move('touch', 3, 240, 100);
    expect(zoom.by.length).toBe(1);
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
