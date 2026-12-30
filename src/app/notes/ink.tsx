import { memo, useEffect, useMemo, useRef, type RefObject } from 'react';
import type { NoteEditor } from '../../data/notes/editor';
import { boundsOf, HIGHLIGHTER_COLORS, HIGHLIGHTER_WIDTHS, INK_COLORS, inkColor, movedBy, newStrokeId, PEN_WIDTHS, strokeHits, strokePath, strokesIn, type Box, type Point, type Stroke } from '../../data/notes/ink';
import { textEraser, type TextEraser } from './textEraser';
import { noteZoom, zoomBy } from './zoom';

export type ToolName = 'PEN' | 'HIGHLIGHTER' | 'ERASER' | 'LASSO';
export interface Tools {
  tool: ToolName;
  pen: { color: number; width: number };
  highlighter: { color: number; width: number };
}
export const DEFAULT_TOOLS: Tools = { tool: 'PEN', pen: { color: INK_COLORS[0]!, width: PEN_WIDTHS[1]! }, highlighter: { color: HIGHLIGHTER_COLORS[0]!, width: HIGHLIGHTER_WIDTHS[1]! } };

const bounds = new WeakMap<Stroke, Box>();
/** Whether a stroke is worth a closer look. A long note has too many to go through every point at each move. */
function near(s: Stroke, [x, y]: Point): boolean {
  let box = bounds.get(s);
  if (!box) {
    box = boundsOf([s]) ?? { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    bounds.set(s, box);
  }
  const reach = ERASER + s.width / 2;
  return x >= box.left - reach && x <= box.right + reach && y >= box.top - reach && y <= box.bottom + reach;
}

const look = (s: Pick<Stroke, 'tool' | 'color' | 'width'>, dark: boolean) => {
  const color = inkColor(s.color, dark);
  return s.tool === 'HIGHLIGHTER'
    ? { fill: 'none', stroke: color, strokeWidth: s.width, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, opacity: dark ? 0.45 : 0.32 }
    : { fill: color, stroke: 'none', strokeWidth: 0, opacity: 1 };
};

const StrokeView = memo(function StrokeView({ stroke, dark }: { stroke: Stroke; dark: boolean }) {
  return <path d={strokePath(stroke)} {...look(stroke, dark)} />;
});

const ERASER = 10;
/** The least pressure a pen writes with. The lightest touch reports 0 at first, and must still leave a line that can be seen. */
const LIGHTEST = 0.2;
/** `buttons` while the pen's side button (2) is held, or its other end (32) is used. Android and Windows report either. */
const ERASING = 2 | 32;
/** `buttons` while any end of the pen is on the screen. Without one, a pen with its button held is only hovering. */
const CONTACT = 1 | 32;
/** Android's own word on the side button (MainActivity) may come this much after the pen's first mark, which it then takes back. */
const LATE = 120;
/** The eraser looks at every place between two events, this far apart. */
const STEP = 5;
/** How long a two-finger scroll looks back for its speed, and how slowly it runs out, in milliseconds. */
const FLICK = 100;
const GLIDE = 325;
/** A hand often comes down just after the pen leaves the screen. Touches this soon aren't drawing. */
const PALM = 500;
/** Two fingers scroll until they've come this much closer or further apart. From then on they zoom too. */
const PINCH = 16;
/** The frame around selected handwriting, and how near it a drag still moves it. */
const FRAME = 8;
const NEAR = 12;
const framed = (box: Box): Box => ({ left: box.left - FRAME, top: box.top - FRAME, right: box.right + FRAME, bottom: box.bottom + FRAME });

interface DrawingOptions {
  page: RefObject<HTMLDivElement | null>;
  scroller: RefObject<HTMLDivElement | null>;
  editor: NoteEditor;
  strokes: readonly Stroke[];
  tools: Tools;
  /** Drawing is on. A pen writes either way. */
  active: boolean;
  finger: boolean;
  dark: boolean;
  selected: ReadonlySet<string>;
  setSelected: (ids: ReadonlySet<string>) => void;
}

/**
 * The note's handwriting, and drawing on it. It listens on the whole page, so a pen can write over the text.
 * Finished strokes are a layer of their own, which scrolling only moves and the line being drawn never paints again.
 * `will-change` names opacity, not transform: a layer for transforms keeps the sharpness it started with, and blurs when zoomed.
 */
export const InkLayer = memo(function InkLayer({ page, scroller, editor, strokes, tools, active, finger, dark, selected, setSelected }: DrawingOptions) {
  const live = useRef<SVGPathElement>(null);
  const veil = useRef<SVGPathElement>(null);
  const loop = useRef<SVGPathElement>(null);
  const moving = useRef<SVGGElement>(null);
  const latest = useRef({ tools, active, finger, dark, selected, setSelected });
  useEffect(() => {
    latest.current = { tools, active, finger, dark, selected, setSelected };
  });

  useEffect(() => {
    const el = page.current;
    if (!el) return;
    let drawing: { pointer: number; pen: boolean; before: readonly Stroke[]; stroke: Stroke | null; startX: number; startY: number; startedAt: number; last: [x: number, y: number, at: number]; pressure: number; moved: boolean; button: boolean; switched: boolean; seen: PointerEvent; from: Point | null } | null = null;
    /** A loop being drawn around handwriting, or selected handwriting being dragged. */
    let lasso: { pointer: number; pen: boolean; points: Point[]; drag: { x: number; y: number; dx: number; dy: number } | null } | null = null;
    /**
     * The side button is held, as the pen's events tell and as Android itself does: its WebView can leave the button
     * out until the pen moves. Both outlast a stroke, so the eraser stays while the pen lifts and comes down again.
     */
    let told = false;
    let barrel = false;
    const watch = (event: PointerEvent) => {
      if (event.pointerType === 'pen') told = (event.buttons & ERASING) !== 0;
    };
    /** The typed letters erased since the pen came down. */
    let text: TextEraser | null = null;
    const touches = new Map<number, Point>();
    /** The browser was told to leave the fingers on the page to us. */
    let held = false;
    /** How far apart two fingers were: when they came down, and once they zoom, the last time they were looked at. */
    let apart = 0;
    let pinching = false;
    /** The finger that moved while the other may not have told yet. Between the two, a scroll looks like a pinch. */
    let ahead: number | null = null;
    const spread = () => {
      const [a, b] = [...touches.values()];
      return a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0;
    };
    const touch = (event: PointerEvent) => {
      // The first finger down is the only one, even if the end of an earlier one was missed.
      if (event.isPrimary) {
        touches.clear();
        held = false;
      }
      touches.set(event.pointerId, [event.clientX, event.clientY]);
      apart = spread();
      pinching = false;
      ahead = null;
    };
    const slide = (event: PointerEvent) => {
      const before = touches.get(event.pointerId);
      if (!before) return;
      touches.set(event.pointerId, [event.clientX, event.clientY]);
      // While a finger draws, two fingers scroll and zoom. Otherwise only where the browser left them to us.
      if (touches.size < 2 || (drawing ?? lasso)?.pen || !(held || (latest.current.active && latest.current.finger))) return;
      const across = (before[0] - event.clientX) / touches.size;
      const by = (before[1] - event.clientY) / touches.size;
      scrolls = [...scrolls.filter((s) => event.timeStamp - s.at < FLICK), { at: event.timeStamp, across, by }];
      scroller.current?.scrollBy(across, by);
      // A hand beside the pen mustn't zoom.
      if (touches.size > 2 || event.timeStamp - penAt < PALM) return;
      if (ahead === null) {
        ahead = event.pointerId;
        return;
      }
      if (ahead !== event.pointerId) ahead = null;
      const now = spread();
      if (!pinching && Math.abs(now - apart) <= PINCH) return;
      if (pinching && apart > 0 && now > 0) {
        const [a, b] = [...touches.values()];
        zoomBy(now / apart, (a![0] + b![0]) / 2, (a![1] + b![1]) / 2);
      }
      pinching = true;
      apart = now;
    };
    const lift = (event: PointerEvent) => {
      if (!touches.delete(event.pointerId)) return;
      // Two fingers that let go while moving keep the page going, like the system's own scrolling.
      if (touches.size === 1 && event.type === 'pointerup' && !pinching) glide(event.timeStamp);
      if (touches.size === 0) held = false;
    };
    /** How far two fingers scrolled lately, and the frame that keeps it going once they let go. */
    let scrolls: { at: number; across: number; by: number }[] = [];
    let gliding = 0;
    const settle = () => {
      if (gliding) cancelAnimationFrame(gliding);
      gliding = 0;
      scrolls = [];
    };
    const glide = (now: number) => {
      const recent = scrolls.filter((s) => now - s.at < FLICK);
      scrolls = [];
      if (recent.length === 0) return;
      const time = Math.max(16, now - recent[0]!.at);
      let across = recent.reduce((sum, s) => sum + s.across, 0) / time;
      let speed = recent.reduce((sum, s) => sum + s.by, 0) / time;
      let last: number | null = null;
      const step = (time: number) => {
        const passed = last === null ? 16 : Math.min(50, time - last);
        last = time;
        scroller.current?.scrollBy(across * passed, speed * passed);
        across *= Math.exp(-passed / GLIDE);
        speed *= Math.exp(-passed / GLIDE);
        gliding = Math.hypot(across, speed) > 0.02 ? requestAnimationFrame(step) : 0;
      };
      gliding = requestAnimationFrame(step);
    };
    /** When a pen last wrote or hovered here. */
    let penAt = -Infinity;
    /** A place on the page, at its usual size. */
    const at = (event: PointerEvent, box = el.getBoundingClientRect()): Point => [(event.clientX - box.left) / noteZoom(), (event.clientY - box.top) / noteZoom()];
    /** The same for writing, which can't leave the page at the top or left: nothing scrolls there. */
    const inside = (event: PointerEvent, box?: DOMRect): Point => {
      const [x, y] = at(event, box);
      return [Math.max(-el.offsetLeft, x), Math.max(0, y)];
    };
    const chosen = () => (editor.get().strokes ?? []).filter((s) => latest.current.selected.has(s.id));
    const showLasso = () => {
      loop.current?.setAttribute('d', lasso && !lasso.drag ? `M${lasso.points.map((p) => p.join(' ')).join('L')}z` : '');
      moving.current?.setAttribute('transform', lasso?.drag ? `translate(${lasso.drag.dx} ${lasso.drag.dy})` : '');
    };

    const showLive = (stroke: Stroke | null) => {
      const path = live.current;
      if (!path) return;
      path.setAttribute('d', stroke ? strokePath(stroke) : '');
      if (!stroke) return;
      const { fill, stroke: line, strokeWidth, opacity } = look(stroke, latest.current.dark);
      path.setAttribute('fill', fill);
      path.setAttribute('stroke', line);
      path.setAttribute('stroke-width', String(strokeWidth));
      path.setAttribute('opacity', String(opacity));
    };
    /** Deletes the letters passed over. Until then they're only faded. */
    const wipe = () => {
      const cuts = text?.cuts();
      text = null;
      veil.current?.setAttribute('d', '');
      if (cuts && cuts.size > 0) editor.eraseText(cuts);
    };
    const stop = () => {
      wipe();
      drawing = null;
      lasso = null;
      showLive(null);
      showLasso();
    };

    /** Ends what turned out not to be drawing, and puts back what it erased. */
    const giveUp = () => {
      if (drawing && !drawing.stroke && drawing.before !== editor.get().strokes) editor.setStrokes([...drawing.before]);
      stop();
    };

    const add = (event: PointerEvent, box?: DOMRect) => {
      const d = drawing!;
      const [x, y] = inside(event, box);
      if (Math.hypot(event.clientX - d.startX, event.clientY - d.startY) > 3) d.moved = true;
      if (!d.stroke) {
        if (d.button && event.pressure === 0 && (event.buttons & CONTACT) === 0) {
          d.from = null;
          return wipe();
        }
        const [fx, fy] = d.from ?? [x, y];
        const steps = Math.max(1, Math.ceil(Math.hypot(x - fx, y - fy) / STEP));
        const path = Array.from({ length: steps }, (_, i): Point => [fx + ((x - fx) * (i + 1)) / steps, fy + ((y - fy) * (i + 1)) / steps]);
        d.from = [x, y];
        const all = editor.get().strokes ?? [];
        const left = all.filter((s) => !path.some((p) => near(s, p) && strokeHits(s, ...p, ERASER)));
        if (left.length < all.length) editor.setStrokes(left);
        // The eraser tool is for handwriting. The pen's button takes the text too.
        if (!d.button) return;
        text ??= textEraser(el);
        for (const p of path) text.touch(...p);
        veil.current?.setAttribute('d', text.shape());
        return;
      }
      const { points } = d.stroke;
      const [lx, ly, lt] = d.last;
      const first = points.length === 0;
      const nx = first ? x : lx + (x - lx) * 0.6;
      const ny = first ? y : ly + (y - ly) * 0.6;
      const distance = first ? 0 : Math.hypot(nx - lx, ny - ly);
      if (!first && distance < 0.35) return;
      if (event.pointerType === 'pen') d.pressure = Math.min(1, Math.max(LIGHTEST, event.pressure));
      else {
        // A finger or mouse has no pressure, so faster lines are thinner.
        const target = Math.min(1, Math.max(0.35, 1.05 - (distance / Math.max(1, event.timeStamp - lt)) * 0.9));
        d.pressure += (target - d.pressure) * 0.3;
      }
      d.last = [nx, ny, event.timeStamp];
      points.push(Math.round(nx * 100) / 100, Math.round(ny * 100) / 100, Math.round(d.pressure * 1000) / 1000);
    };

    /** A stroke for the pen or highlighter. Null erases. */
    const strokeFor = (tool: Exclude<ToolName, 'LASSO'>): Stroke | null => {
      const { tools: t } = latest.current;
      return tool === 'ERASER' ? null : { id: newStrokeId(), tool, ...(tool === 'HIGHLIGHTER' ? t.highlighter : t.pen), points: [] };
    };
    const keep = (stroke: Stroke) => editor.setStrokes([...(editor.get().strokes ?? []), stroke]);

    /**
     * Takes up the eraser or puts it down when the button says so, also in the middle of a line. True when that was
     * all there was to do. `late`: the pen has been wrong since it came down.
     */
    const turn = (event: PointerEvent, late = false): boolean => {
      const d = drawing!;
      d.seen = event;
      const button = d.pen && (told || barrel);
      if (button === d.button) return false;
      wipe();
      if (d.stroke && d.moved && !(late && event.timeStamp - d.startedAt < LATE)) keep(d.stroke);
      // Let go in the air, where there's nothing to write on.
      if (!button && event.buttons === 0) {
        stop();
        return true;
      }
      const { tool } = latest.current.tools;
      drawing = { ...d, button, switched: true, moved: false, startX: event.clientX, startY: event.clientY, from: null, stroke: strokeFor(button ? 'ERASER' : tool === 'LASSO' ? 'PEN' : tool) };
      add(event);
      showLive(drawing.stroke);
      return true;
    };
    const onBarrel = (event: Event) => {
      barrel = (event as CustomEvent<{ pressed: boolean }>).detail.pressed;
      // Android knows best that it was let go.
      if (!barrel) told = false;
      if (drawing?.pen) turn(drawing.seen, true);
    };

    const down = (event: PointerEvent) => {
      settle();
      const { tools: t, active: on, finger: byFinger } = latest.current;
      const pen = event.pointerType === 'pen';
      if (pen) penAt = event.timeStamp;
      if (event.pointerType === 'touch') touch(event);
      const busy = drawing ?? lasso;
      // A hand resting on the page doesn't stop the pen, or move what it lies on.
      if (busy?.pen && !pen) return event.stopPropagation();
      // There's only one pen: the end of its last stroke, or of hovering with the button held, was missed.
      if (busy?.pen) stop();
      // The pen takes over from a hand that came down first, and a second finger means scrolling.
      else if (busy) giveUp();
      if (!pen && touches.size > 1) return;
      const byHand = event.pointerType === 'mouse' ? event.button === 0 : byFinger && event.timeStamp - penAt > PALM;
      if (!editor.get().strokes || !(pen || (on && byHand))) return;
      event.preventDefault();
      event.stopPropagation();
      el.setPointerCapture(event.pointerId);
      // Still held from before, though this event doesn't say so: the next one settles it, so nothing is erased yet.
      const sure = barrel || (event.buttons & ERASING) !== 0;
      if (pen && event.buttons & ERASING) told = true;
      const button = pen && (told || barrel);
      const held = button ? 'ERASER' : t.tool;
      // While typing, a pen always writes.
      const tool = held === 'LASSO' && !on ? 'PEN' : held;
      if (tool === 'LASSO') {
        const [x, y] = at(event);
        const box = boundsOf(chosen());
        const reach = FRAME + NEAR;
        const onIt = box && x > box.left - reach && x < box.right + reach && y > box.top - reach && y < box.bottom + reach;
        lasso = { pointer: event.pointerId, pen, points: [[x, y]], drag: onIt ? { x, y, dx: 0, dy: 0 } : null };
        if (!onIt) latest.current.setSelected(new Set());
        return;
      }
      if (latest.current.selected.size > 0) latest.current.setSelected(new Set());
      drawing = {
        pointer: event.pointerId, pen, before: editor.get().strokes ?? [], startX: event.clientX, startY: event.clientY, startedAt: event.timeStamp, last: [0, 0, event.timeStamp], pressure: 0.6, moved: false, button, switched: button, seen: event, from: null,
        stroke: strokeFor(tool),
      };
      if (!button || sure) add(event);
      showLive(drawing.stroke);
    };
    const move = (event: PointerEvent) => {
      if (event.pointerType === 'pen') penAt = event.timeStamp;
      watch(event);
      slide(event);
      if (lasso?.pointer === event.pointerId) {
        const [x, y] = at(event);
        const last = lasso.points.at(-1)!;
        if (lasso.drag) lasso.drag = { ...lasso.drag, dx: x - lasso.drag.x, dy: y - lasso.drag.y };
        else if (Math.hypot(x - last[0], y - last[1]) > 2) lasso.points.push([x, y]);
        return showLasso();
      }
      if (drawing?.pointer !== event.pointerId) return;
      if (turn(event)) return;
      const steps = event.getCoalescedEvents?.() ?? [];
      const box = el.getBoundingClientRect();
      (steps.length > 0 ? steps : [event]).forEach((step) => add(step, box));
      showLive(drawing.stroke);
    };
    const up = (event: PointerEvent) => {
      watch(event);
      lift(event);
      if (lasso?.pointer === event.pointerId) {
        const { points, drag } = lasso;
        stop();
        if (event.type === 'pointercancel') return;
        const all = editor.get().strokes ?? [];
        if (!drag) return latest.current.setSelected(new Set(strokesIn(all, points).map((s) => s.id)));
        // Nothing can be written above the page, so nothing moves there.
        const dy = Math.max(drag.dy, -(boundsOf(chosen())?.top ?? 0));
        if (drag.dx !== 0 || dy !== 0) editor.setStrokes(all.map((s) => (latest.current.selected.has(s.id) ? movedBy(s, drag.dx, dy) : s)));
        return;
      }
      if (drawing?.pointer !== event.pointerId) return;
      const { stroke, moved, startedAt, switched } = drawing;
      if (stroke && moved && event.type === 'pointerup') {
        // Smoothing trails behind, so end where the pen did.
        stroke.points.push(...inside(event), stroke.points.at(-1) ?? 0.5);
      }
      stop();
      if (event.type === 'pointercancel') return;
      // Letting go of the button just before lifting the pen isn't writing, and erasing isn't a tap.
      if (switched && !moved) return;
      // Outside drawing, a quick tap with the pen is a tap.
      if (!latest.current.active && !moved && event.timeStamp - startedAt < 300) {
        const target = document.elementFromPoint(event.clientX, event.clientY);
        if (target instanceof HTMLElement) {
          target.focus();
          target.click();
        }
      } else if (stroke) keep(stroke);
    };
    // The page would scroll under the pen otherwise. A pointer's "down" always comes before its "touchstart".
    // Two fingers are ours, to zoom with, unless the first already scrolls the page.
    const hold = (event: TouchEvent) => {
      const two = event.touches?.length > 1 && event.cancelable;
      if (two) held = true;
      if (drawing || lasso || two) event.preventDefault();
    };
    /** Fingers on the title zoom and scroll with those on the page, but never draw. */
    const outside = (event: PointerEvent) => event.pointerType === 'touch' && !el.contains(event.target as Node);
    const downOutside = (event: PointerEvent) => {
      if (!outside(event)) return;
      settle();
      touch(event);
      if (touches.size > 1 && !(drawing ?? lasso)?.pen) giveUp();
    };
    const moveOutside = (event: PointerEvent) => void (outside(event) && slide(event));
    const upOutside = (event: PointerEvent) => void (outside(event) && lift(event));
    // Holding the pen still, or its side button, isn't asking for a menu.
    const noMenu = (event: MouseEvent) => {
      const { pointerType } = event as PointerEvent;
      const byPen = pointerType === 'pen' || ((told || barrel) && pointerType !== 'mouse');
      if (!drawing && !lasso && !byPen && event.timeStamp - penAt > PALM) return;
      event.preventDefault();
      event.stopPropagation();
    };

    el.addEventListener('pointerdown', down, { capture: true });
    el.addEventListener('pointermove', move);
    el.addEventListener('wheel', settle, { passive: true });
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    // Around the page too: the title and the space beside it.
    const around = scroller.current;
    around?.addEventListener('touchstart', hold, { passive: false });
    around?.addEventListener('pointerdown', downOutside);
    around?.addEventListener('pointermove', moveOutside);
    around?.addEventListener('pointerup', upOutside);
    around?.addEventListener('pointercancel', upOutside);
    around?.addEventListener('contextmenu', noMenu, { capture: true });
    window.addEventListener('spen-barrel', onBarrel);
    return () => {
      settle();
      el.removeEventListener('pointerdown', down, { capture: true });
      el.removeEventListener('pointermove', move);
      el.removeEventListener('wheel', settle);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      around?.removeEventListener('touchstart', hold);
      around?.removeEventListener('pointerdown', downOutside);
      around?.removeEventListener('pointermove', moveOutside);
      around?.removeEventListener('pointerup', upOutside);
      around?.removeEventListener('pointercancel', upOutside);
      around?.removeEventListener('contextmenu', noMenu, { capture: true });
      window.removeEventListener('spen-barrel', onBarrel);
    };
  }, [page, scroller, editor]);

  const picked = useMemo(() => strokes.filter((s) => selected.has(s.id)), [strokes, selected]);
  const rest = useMemo(() => (picked.length > 0 ? strokes.filter((s) => !selected.has(s.id)) : strokes), [strokes, selected, picked]);
  const box = boundsOf(picked);
  const frame = box && framed(box);
  const layer = 'pointer-events-none absolute inset-0 z-10 h-full w-full overflow-visible';
  return (
    <>
      <svg aria-hidden={strokes.length === 0} role="img" aria-label="Handwriting" className={`${layer} will-change-[opacity]`}>
        {rest.map((s) => (
          <StrokeView key={s.id} stroke={s} dark={dark} />
        ))}
      </svg>
      <svg aria-hidden className={layer}>
        <g ref={moving}>
          {picked.map((s) => (
            <StrokeView key={s.id} stroke={s} dark={dark} />
          ))}
          {frame && (
            <rect
              x={frame.left} y={frame.top} width={frame.right - frame.left} height={frame.bottom - frame.top} rx={6}
              className="fill-primary/8 stroke-primary" strokeWidth={1.4} strokeDasharray="6 5"
            />
          )}
        </g>
        <path ref={veil} className="fill-surface" opacity={0.85} />
        <path ref={loop} className="fill-primary/8 stroke-primary" strokeWidth={1.4} strokeDasharray="6 5" />
        <path ref={live} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </>
  );
});
