import { useSyncExternalStore } from 'react';

// ---------- Choices about this window, kept on this device and not in backups

interface Prefs {
  /** Desktop: the sidebar shows icons only. */
  slimSidebar: boolean;
  /** Tablet: the icon rail is put away. */
  hideRail: boolean;
  /** Ultrawide: the third column is showing. */
  inspector: boolean;
  /** Closing the window leaves Onespace in the tray. */
  keepRunning: boolean;
  /** The list beside what's open, in pixels, as the person dragged it; null for the usual width. */
  listWidth: number | null;
  /** Desktop: how large everything is drawn. */
  zoom: number;
  /** Reminders whose subtasks are folded away in lists, newest last. */
  foldedSubtasks: string[];
}
const DEFAULTS: Prefs = { slimSidebar: false, hideRail: false, inspector: true, keepRunning: true, listWidth: null, zoom: 0.85, foldedSubtasks: [] };

/** The sizes a desktop window offers. Smaller than the system's by default: the layout was made for phones. */
export const ZOOMS = [0.7, 0.8, 0.85, 0.9, 1, 1.1, 1.25] as const;
const KEY = 'onespace.window';

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

let prefs: Prefs = DEFAULTS;
try {
  prefs = { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>) };
} catch {
  // Unreadable choices are the same as none.
}

export const getPrefs = (): Prefs => prefs;
export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]): void {
  prefs = { ...prefs, [key]: value };
  localStorage.setItem(KEY, JSON.stringify(prefs));
  changed();
}
export const usePrefs = (): Prefs => useSyncExternalStore(subscribe, getPrefs);

/** The open note has the whole window, until it's closed: no navigation, list or side panel. Phones always show it that way. */
let fullNote = false;
export function setFullNote(on: boolean): void {
  if (on === fullNote) return;
  fullNote = on;
  changed();
}
export function useFullNote(): boolean {
  const on = useSyncExternalStore(subscribe, () => fullNote);
  return useLayout().size !== 'phone' && on;
}

// ---------- Width

export type Size = 'phone' | 'tablet' | 'desktop' | 'wide';
export const sizeFor = (width: number): Size => (width < 768 ? 'phone' : width < 1100 ? 'tablet' : width <= 1440 ? 'desktop' : 'wide');

const RAIL = 72;
/** Below this, a list and what's open in it don't fit side by side. */
const TWO_PANES = 820;

const widthChanges = (listener: () => void) => {
  window.addEventListener('resize', listener);
  return () => window.removeEventListener('resize', listener);
};

export interface Layout {
  size: Size;
  /** List and detail side by side, rather than one at a time. */
  twoPane: boolean;
  nav: 'tabs' | 'rail' | 'hidden' | 'sidebar';
}

export function useLayout(): Layout {
  const width = useSyncExternalStore(widthChanges, () => window.innerWidth);
  const { slimSidebar, hideRail } = usePrefs();
  const size = sizeFor(width);
  const nav = size === 'phone' ? 'tabs' : size === 'tablet' ? (hideRail ? 'hidden' : 'rail') : slimSidebar ? 'rail' : 'sidebar';
  return { size, nav, twoPane: size !== 'phone' && width - (nav === 'rail' ? RAIL : 0) >= TWO_PANES };
}

/** Puts the navigation away or brings it back. Phones always show their tabs. */
export function toggleNav(): void {
  const size = sizeFor(window.innerWidth);
  if (fullNote && size !== 'phone') return setFullNote(false);
  if (size === 'tablet') setPref('hideRail', !prefs.hideRail);
  else if (size !== 'phone') setPref('slimSidebar', !prefs.slimSidebar);
}

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const darkChanges = (listener: () => void) => {
  darkQuery.addEventListener('change', listener);
  return () => darkQuery.removeEventListener('change', listener);
};
export function useDark(theme: string): boolean {
  const system = useSyncExternalStore(darkChanges, () => darkQuery.matches);
  return theme === 'DARK' || (theme !== 'LIGHT' && system);
}
