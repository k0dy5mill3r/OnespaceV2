import { memo, useEffect, useRef, type RefObject } from 'react';
import type { NoteEditor } from '../../data/notes/editor';
import { boundsOf, HIGHLIGHTER_COLORS, HIGHLIGHTER_WIDTHS, INK_COLORS, inkColor, movedBy, newStrokeId, PEN_WIDTHS, strokeHits, strokePath, strokesIn, type Box, type Point, type Stroke } from '../../data/notes/ink';

export type ToolName = 'PEN' | 'HIGHLIGHTER' | 'ERASER' | 'LASSO';
export interface Tools {
  tool: ToolName;
  pen: { color: number; width: number };
  highlighter: { color: number; width: number };
}
export const DEFAULT_TOOLS: Tools = { tool: 'PEN', pen: { color: INK_COLORS[0]!, width: PEN_WIDTHS[1]! }, highlighter: { color: HIGHLIGHTER_COLORS[0]!, width: HIGHLIGHTER_WIDTHS[1]! } };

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
/** A hand often comes down just after the pen leaves the screen. Touches this soon aren't drawing. */
const PALM = 500;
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

/** The note's handwriting, and drawing on it. It listens on the whole page, so a pen can write over the text. */
export function InkLayer({ page, scroller, editor, strokes, tools, active, finger, dark, selected, setSelected }: DrawingOptions) {
  const live = useRef<SVGPathElement>(null);
  const loop = useRef<SVGPathElement>(null);
  const moving = useRef<SVGGElement>(null);
  const latest = useRef({ tools, active, finger, dark, selected, setSelected });
  useEffect(() => {
    latest.current = { tools, active, finger, dark, selected, setSelected };
  });

  useEffect(() => {
    const el = page.current;
    if (!el) return;
    let drawing: { pointer: number; pen: boolean; before: readonly Stroke[]; stroke: Stroke | null; startX: number; startY: number; startedAt: number; last: [x: number, y: number, at: number]; pressure: number; moved: boolean } | null = null;
    /** A loop being drawn around handwriting, or selected handwriting being dragged. */
    let lasso: { pointer: number; pen: boolean; points: Point[]; drag: { x: number; y: number; dx: number; dy: number } | null } | null = null;
    const touches = new Map<number, number>();
    /** When a pen last wrote or hovered here. */
    let penAt = -Infinity;
    const at = (event: PointerEvent): Point => {
      const box = el.getBoundingClientRect();
      return [event.clientX - box.left, event.clientY - box.top];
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
    const stop = () => {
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

    const add = (event: PointerEvent) => {
      const d = drawing!;
      const box = el.getBoundingClientRect();
      const x = event.clientX - box.left;
      const y = Math.max(0, event.clientY - box.top);
      if (Math.hypot(event.clientX - d.startX, event.clientY - d.startY) > 3) d.moved = true;
      if (!d.stroke) {
        const all = editor.get().strokes ?? [];
        const left = all.filter((s) => !strokeHits(s, x, y, ERASER));
        if (left.length < all.length) editor.setStrokes(left);
        return;
      }
      const { points } = d.stroke;
      const [lx, ly, lt] = d.last;
      const first = points.length === 0;
      const nx = first ? x : lx + (x - lx) * 0.6;
      const ny = first ? y : ly + (y - ly) * 0.6;
      const distance = first ? 0 : Math.hypot(nx - lx, ny - ly);
      if (!first && distance < 0.35) return;
      if (event.pointerType === 'pen') d.pressure = Math.min(1, Math.max(0.05, event.pressure));
      else {
        // A finger or mouse has no pressure, so faster lines are thinner.
        const target = Math.min(1, Math.max(0.35, 1.05 - (distance / Math.max(1, event.timeStamp - lt)) * 0.9));
        d.pressure += (target - d.pressure) * 0.3;
      }
      d.last = [nx, ny, event.timeStamp];
      points.push(Math.round(nx * 100) / 100, Math.round(ny * 100) / 100, Math.round(d.pressure * 1000) / 1000);
    };

    const down = (event: PointerEvent) => {
      const { tools: t, active: on, finger: byFinger } = latest.current;
      const pen = event.pointerType === 'pen';
      if (pen) penAt = event.timeStamp;
      if (event.pointerType === 'touch') {
        // The first finger down is the only one, even if the end of an earlier one was missed.
        if (event.isPrimary) touches.clear();
        touches.set(event.pointerId, event.clientY);
      }
      const busy = drawing ?? lasso;
      // A hand resting on the page doesn't stop the pen, or move what it lies on.
      if (busy?.pen && busy.pointer !== event.pointerId) return event.stopPropagation();
      // The pen takes over from a hand that came down first, and a second finger means scrolling.
      if (busy) giveUp();
      if (!pen && touches.size > 1) return;
      const byHand = event.pointerType === 'mouse' ? event.button === 0 : byFinger && event.timeStamp - penAt > PALM;
      if (!editor.get().strokes || !(pen || (on && byHand))) return;
      event.preventDefault();
      event.stopPropagation();
      el.setPointerCapture(event.pointerId);
      // The pen's side button and its other end erase.
      const held = pen && event.buttons & (2 | 32) ? 'ERASER' : t.tool;
      // While typing, a pen always writes.
      const tool = held === 'LASSO' && !on ? 'PEN' : held;
      if (tool === 'LASSO') {
        const [x, y] = at(event);
        const box = boundsOf(chosen());
        const reach = FRAME + NEAR;
        const inside = box && x > box.left - reach && x < box.right + reach && y > box.top - reach && y < box.bottom + reach;
        lasso = { pointer: event.pointerId, pen, points: [[x, y]], drag: inside ? { x, y, dx: 0, dy: 0 } : null };
        if (!inside) latest.current.setSelected(new Set());
        return;
      }
      if (latest.current.selected.size > 0) latest.current.setSelected(new Set());
      const style = tool === 'HIGHLIGHTER' ? t.highlighter : t.pen;
      drawing = {
        pointer: event.pointerId, pen, before: editor.get().strokes ?? [], startX: event.clientX, startY: event.clientY, startedAt: event.timeStamp, last: [0, 0, event.timeStamp], pressure: 0.6, moved: false,
        stroke: tool === 'ERASER' ? null : { id: newStrokeId(), tool, ...style, points: [] },
      };
      add(event);
      showLive(drawing.stroke);
    };
    const move = (event: PointerEvent) => {
      if (event.pointerType === 'pen') penAt = event.timeStamp;
      const before = touches.get(event.pointerId);
      if (before !== undefined) {
        touches.set(event.pointerId, event.clientY);
        // While a finger draws, two fingers scroll.
        if (touches.size > 1 && !(drawing ?? lasso)?.pen && latest.current.active && latest.current.finger) scroller.current?.scrollBy(0, (before - event.clientY) / touches.size);
      }
      if (lasso?.pointer === event.pointerId) {
        const [x, y] = at(event);
        const last = lasso.points.at(-1)!;
        if (lasso.drag) lasso.drag = { ...lasso.drag, dx: x - lasso.drag.x, dy: y - lasso.drag.y };
        else if (Math.hypot(x - last[0], y - last[1]) > 2) lasso.points.push([x, y]);
        return showLasso();
      }
      if (drawing?.pointer !== event.pointerId) return;
      const steps = event.getCoalescedEvents?.() ?? [];
      (steps.length > 0 ? steps : [event]).forEach(add);
      showLive(drawing.stroke);
    };
    const up = (event: PointerEvent) => {
      touches.delete(event.pointerId);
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
      const { stroke, moved, startedAt } = drawing;
      if (stroke && moved && event.type === 'pointerup') {
        // Smoothing trails behind, so end where the pen did.
        const box = el.getBoundingClientRect();
        stroke.points.push(event.clientX - box.left, Math.max(0, event.clientY - box.top), stroke.points.at(-1) ?? 0.5);
      }
      stop();
      if (event.type === 'pointercancel') return;
      // Outside drawing, a quick tap with the pen is a tap.
      if (!latest.current.active && !moved && event.timeStamp - startedAt < 300) {
        const target = document.elementFromPoint(event.clientX, event.clientY);
        if (target instanceof HTMLElement) {
          target.focus();
          target.click();
        }
      } else if (stroke) editor.setStrokes([...(editor.get().strokes ?? []), stroke]);
    };
    // The page would scroll under the pen otherwise. A pointer's "down" always comes before its "touchstart".
    const hold = (event: TouchEvent) => (drawing || lasso) && event.preventDefault();
    // Holding the pen still, or its side button, isn't asking for a menu.
    const noMenu = (event: MouseEvent) => {
      if (!drawing && !lasso && event.timeStamp - penAt > PALM) return;
      event.preventDefault();
      event.stopPropagation();
    };

    el.addEventListener('pointerdown', down, { capture: true });
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('touchstart', hold, { passive: false });
    el.addEventListener('contextmenu', noMenu, { capture: true });
    return () => {
      el.removeEventListener('pointerdown', down, { capture: true });
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('touchstart', hold);
      el.removeEventListener('contextmenu', noMenu, { capture: true });
    };
  }, [page, scroller, editor]);

  const picked = strokes.filter((s) => selected.has(s.id));
  const box = boundsOf(picked);
  const frame = box && framed(box);
  return (
    <svg aria-hidden={strokes.length === 0} role="img" aria-label="Handwriting" className="pointer-events-none absolute inset-0 z-10 h-full w-full overflow-visible">
      {(frame ? strokes.filter((s) => !selected.has(s.id)) : strokes).map((s) => (
        <StrokeView key={s.id} stroke={s} dark={dark} />
      ))}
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
      <path ref={loop} className="fill-primary/8 stroke-primary" strokeWidth={1.4} strokeDasharray="6 5" />
      <path ref={live} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
