/**
 * How large notes are drawn: writing, handwriting and the lines of the paper together. It's one choice for every note,
 * kept on this device. The page is scaled with a transform, so its own lengths never change: `offsetTop` and stored
 * handwriting are in page units, and anything measured on the screen is divided by `noteZoom()`.
 */
const KEY = 'onespace.notes.zoom';
/** The Kotlin app's limits. */
const MIN = 0.25;
const MAX = 3;
/** Zooming is over when nothing came for this long. Then the page is drawn sharp again and the size is kept. */
const REST = 160;

let zoom = 1;
try {
  const saved = Number(localStorage.getItem(KEY));
  if (saved >= MIN && saved <= MAX) zoom = saved;
} catch {
  // Unreadable is the same as never chosen.
}

const listeners = new Set<() => void>();
export const noteZoom = (): number => zoom;
export const onNoteZoom = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

interface View {
  scroller: HTMLElement;
  /** What's scaled, by its `--zoom`. */
  page: HTMLElement;
  /** Where the writing is, whose corner is 0, 0 for handwriting. */
  sheet: HTMLElement;
}
let view: View | null = null;
let waiting: { factor: number; x: number; y: number } | null = null;
let frame = 0;
let resting: ReturnType<typeof setTimeout> | undefined;

function rest(): void {
  clearTimeout(resting);
  resting = undefined;
  if (view) view.page.style.willChange = '';
  try {
    localStorage.setItem(KEY, String(zoom));
  } catch {
    // It lasts until the app closes, then.
  }
}

function apply(): void {
  frame = 0;
  if (!view || !waiting) return;
  const { scroller, page, sheet } = view;
  const { factor, x, y } = waiting;
  waiting = null;
  const next = Math.min(MAX, Math.max(MIN, zoom * factor));
  if (next === zoom) return;
  const before = sheet.getBoundingClientRect();
  const [px, py] = [(x - before.left) / zoom, (y - before.top) / zoom];
  zoom = next;
  // Until it rests the page is only stretched, not drawn again, so a long note stays smooth.
  page.style.willChange = 'transform';
  page.style.setProperty('--zoom', String(zoom));
  // The spot under the fingers stays under them.
  const after = sheet.getBoundingClientRect();
  scroller.scrollBy({ left: after.left + px * zoom - x, top: after.top + py * zoom - y, behavior: 'instant' });
  clearTimeout(resting);
  resting = setTimeout(rest, REST);
  listeners.forEach((l) => l());
}

/** Zooms the open note around a place in the window, or the middle of what's shown. Drawn once a frame. */
export function zoomBy(factor: number, x?: number, y?: number): void {
  if (!view) return;
  const box = view.scroller.getBoundingClientRect();
  waiting = { factor: (waiting?.factor ?? 1) * factor, x: x ?? box.left + box.width / 2, y: y ?? box.top + box.height / 2 };
  frame ||= requestAnimationFrame(apply);
}

/** One step larger or smaller, in tenths. 0 is the usual size. */
export function stepNoteZoom(step: -1 | 0 | 1): void {
  const now = Math.round(zoom * 100);
  const next = step === 0 ? 100 : step > 0 ? Math.floor(now / 10) * 10 + 10 : Math.ceil(now / 10) * 10 - 10;
  zoomBy(Math.min(MAX, Math.max(MIN, next / 100)) / zoom);
}

/** The open note takes Ctrl+wheel and a trackpad's pinch. Fingers on the screen come from the ink layer, which knows what draws. */
export function watchZoom(opened: View): () => void {
  view = opened;
  const { scroller } = opened;
  // Passive, so it never holds up scrolling. A trackpad's pinch comes as this too, with Ctrl though no key is down.
  const wheel = (event: WheelEvent) => {
    if (event.ctrlKey && event.deltaY !== 0) zoomBy(Math.exp(-Math.max(-10, Math.min(10, event.deltaY)) / 100), event.clientX, event.clientY);
  };
  scroller.addEventListener('wheel', wheel, { passive: true });
  // The page would scroll as well, so the wheel is held back, but only while the key is down.
  const still = (event: WheelEvent) => event.preventDefault();
  const letGo = () => scroller.removeEventListener('wheel', still);
  const keyDown = (event: KeyboardEvent) => event.key === 'Control' && scroller.addEventListener('wheel', still, { passive: false });
  const keyUp = (event: KeyboardEvent) => event.key === 'Control' && letGo();
  window.addEventListener('keydown', keyDown);
  window.addEventListener('keyup', keyUp);
  window.addEventListener('blur', letGo);
  // WebKit on a Mac has events of its own for a trackpad's pinch. iPads send them too, beside the touches.
  let scale = 1;
  const pinch = (event: Event) => {
    const { scale: now, clientX, clientY } = event as MouseEvent & { scale: number };
    event.preventDefault();
    if (event.type !== 'gesturestart') zoomBy(now / scale, clientX, clientY);
    scale = now;
  };
  const kinds = navigator.maxTouchPoints === 0 ? ['gesturestart', 'gesturechange'] : [];
  kinds.forEach((kind) => scroller.addEventListener(kind, pinch));
  return () => {
    scroller.removeEventListener('wheel', wheel);
    letGo();
    window.removeEventListener('keydown', keyDown);
    window.removeEventListener('keyup', keyUp);
    window.removeEventListener('blur', letGo);
    kinds.forEach((kind) => scroller.removeEventListener(kind, pinch));
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    waiting = null;
    if (resting) rest();
    if (view === opened) view = null;
  };
}
