import { Fragment, useEffect, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import { messageOf } from '../messageOf';
import { onRoute } from '../router';
import { Button, Dialog, MenuPanel } from './overlays';
import type { IconName } from './Icon';

/** Dialogs, drawers, menus and toasts, opened from anywhere with a function call. */

interface Overlay {
  key: number;
  node: ReactNode;
}
interface Toast {
  key: number;
  text: string;
  undo: (() => Promise<void>) | null;
  danger: boolean;
}

let state: { overlays: Overlay[]; toast: Toast | null } = { overlays: [], toast: null };
let nextKey = 1;
const listeners = new Set<() => void>();
const set = (next: Partial<typeof state>) => {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Shows an overlay until `close` is called or the person goes somewhere else. */
export function show(render: (close: () => void) => ReactNode): void {
  const key = nextKey++;
  const close = () => set({ overlays: state.overlays.filter((o) => o.key !== key) });
  set({ overlays: [...state.overlays, { key, node: render(close) }] });
}
export const hasOverlay = (): boolean => state.overlays.length > 0;
export const closeAll = (): void => set({ overlays: [] });

export function toast(text: string, undo: (() => Promise<void>) | null = null): void {
  set({ toast: { key: nextKey++, text, undo, danger: false } });
}
export function report(error: unknown): void {
  console.error(error);
  set({ toast: { key: nextKey++, text: messageOf(error), undo: null, danger: true } });
}
/** For event handlers: starts the work and shows a problem if it fails. */
export const run = (work: () => Promise<unknown>) => (): void => void work().catch(report);

export function confirm(options: { title: string; body: string; action: string; onConfirm: () => Promise<unknown> }): void {
  show((close) => (
    <Dialog
      title={options.title}
      onClose={close}
      actions={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            kind="danger"
            onClick={() => {
              close();
              options.onConfirm().catch(report);
            }}
          >
            {options.action}
          </Button>
        </>
      }
    >
      <p>{options.body}</p>
    </Dialog>
  ));
}

// ---------- Menus

export interface MenuItem {
  label: string;
  icon?: IconName;
  /** Shown at the end, e.g. "Ctrl N". */
  hint?: string;
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}
/** False and null are left out, and "-" is a divider. */
export type MenuEntry = MenuItem | '-' | false | null;

type Point = { x: number; y: number };

export function openMenu(at: Point, entries: MenuEntry[], label = 'Actions'): void {
  const items = entries.filter((e): e is MenuItem | '-' => Boolean(e));
  if (items.length > 0) show((close) => <MenuPanel at={at} items={items} label={label} close={close} />);
}

/** For a ⋯ button: the same actions as the right-click menu, for touch and keyboard. */
export const menuButton = (entries: () => MenuEntry[]) => (event: MouseEvent<HTMLElement>): void => {
  event.preventDefault();
  event.stopPropagation();
  const box = event.currentTarget.getBoundingClientRect();
  openMenu({ x: box.right, y: box.bottom + 4 }, entries());
};

/** For onContextMenu. Text fields keep the system's own menu, for copy, paste and spelling. */
export const contextMenu = (entries: () => MenuEntry[]) => (event: MouseEvent<HTMLElement>): void => {
  if ((event.target as HTMLElement).closest('input, textarea, [contenteditable]')) return;
  event.preventDefault();
  event.stopPropagation();
  // The menu key on a keyboard gives no position, so open beside the item.
  const box = event.currentTarget.getBoundingClientRect();
  const fromKeyboard = event.clientX === 0 && event.clientY === 0;
  openMenu(fromKeyboard ? { x: box.left + 24, y: box.top + 24 } : { x: event.clientX, y: event.clientY }, entries());
};

// ---------- Where they appear

export function OverlayHost() {
  const { overlays, toast: current } = useSyncExternalStore(subscribe, () => state);
  useEffect(() => onRoute(closeAll), []);
  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(() => state.toast?.key === current.key && set({ toast: null }), current.undo || current.danger ? 8000 : 3500);
    return () => clearTimeout(timer);
  }, [current]);
  const undo = current?.undo;
  return (
    <>
      {overlays.map((o) => (
        <Fragment key={o.key}>{o.node}</Fragment>
      ))}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+5rem)] z-50 flex justify-center px-4 md:bottom-6">
        {current && (
          <div
            key={current.key}
            className={`pointer-events-auto flex max-w-lg items-center gap-2 rounded-full py-1.5 pr-2 pl-5 shadow-float ${current.danger ? 'bg-error text-on-error' : 'bg-on-surface text-surface'}`}
          >
            <span className="py-1.5">{current.text}</span>
            {undo && (
              <button
                type="button"
                className="rounded-full px-3 py-1.5 font-semibold underline-offset-4 hover:underline"
                onClick={() => {
                  set({ toast: null });
                  undo().catch(report);
                }}
              >
                Undo
              </button>
            )}
            <button type="button" aria-label="Dismiss" className="rounded-full px-2.5 py-1.5 opacity-70 hover:opacity-100" onClick={() => set({ toast: null })}>
              ×
            </button>
          </div>
        )}
      </div>
    </>
  );
}
