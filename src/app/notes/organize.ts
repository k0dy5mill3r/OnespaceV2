import { useSyncExternalStore } from 'react';
import { canMove, folderHome, isContainer, type PageSort, PAGE_SORTS } from '../../data/pages';
import type { Page } from '../../data/model';

/**
 * The notes picked with Ctrl or Cmd and a click, what's being dragged and where it would land, and the order lists
 * show. All of it belongs to this device and this run, except the order, which stays between starts.
 */

export interface DropTarget {
  id: string;
  /** Before or after the row among its neighbors, or into it: a notebook or folder takes it, a note becomes a folder with it. */
  where: 'before' | 'after' | 'into';
}

interface State {
  selected: ReadonlySet<string>;
  dragging: readonly string[];
  target: DropTarget | null;
  sort: PageSort;
}

const SORT = 'onespace.notes.sort';
function savedSort(): PageSort {
  try {
    const saved = localStorage.getItem(SORT);
    return PAGE_SORTS.some(([s]) => s === saved) ? (saved as PageSort) : 'custom';
  } catch {
    return 'custom';
  }
}

let state: State = { selected: new Set(), dragging: [], target: null, sort: savedSort() };
const listeners = new Set<() => void>();
const set = (changes: Partial<State>) => {
  state = { ...state, ...changes };
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const useOrganize = (): State => useSyncExternalStore(subscribe, () => state);
export const organizeState = (): State => state;

/** The set with the id added, or taken out when it was in. */
export function toggled(selected: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const out = new Set(selected);
  if (!out.delete(id)) out.add(id);
  return out;
}
/**
 * Ctrl or Cmd and a click on `id`. The first one also picks the note that's open (`openId`), which already looks picked,
 * so a drag of it takes the whole selection.
 */
export function picking(pages: readonly Page[], selected: ReadonlySet<string>, id: string, openId: string | null): ReadonlySet<string> {
  const open = selected.size === 0 && openId !== id ? pages.find((p) => p.id === openId && p.trashedAt === null && p.projectId === null && !isContainer(p)) : undefined;
  return toggled(open ? new Set([open.id]) : selected, id);
}
/**
 * Whether a drop into `row` puts what's dragged inside it rather than making a new folder: a notebook or folder, or a
 * note that already holds pages (it folds like a folder) and can take one of them.
 */
export function dropsInside(pages: readonly Page[], dragged: readonly Page[], row: Page): boolean {
  if (isContainer(row)) return true;
  return pages.some((p) => p.parentId === row.id && p.trashedAt === null) && dragged.some((p) => canMove(pages, p, row.id));
}
export const toggleSelected =(pages: readonly Page[], id: string, openId: string | null): void => set({ selected: picking(pages, state.selected, id, openId) });
export const clearSelection = (): void => void (state.selected.size > 0 && set({ selected: new Set() }));

/** What a menu or a drag on this page acts on: the selection when the page is in it, else the page alone. */
export function chosenWith(pages: readonly Page[], page: Page, selected: ReadonlySet<string> = state.selected): Page[] {
  if (!selected.has(page.id)) return [page];
  return pages.filter((p) => selected.has(p.id) && p.trashedAt === null);
}

export function setSort(sort: PageSort): void {
  try {
    localStorage.setItem(SORT, sort);
  } catch {
    // Then it lasts until the app closes.
  }
  set({ sort });
}

export const startDrag = (ids: readonly string[]): void => set({ dragging: ids, target: null });
export const endDrag = (): void => void ((state.dragging.length > 0 || state.target) && set({ dragging: [], target: null }));
export const aim = (target: DropTarget | null): void => {
  const t = state.target;
  if (t?.id !== target?.id || t?.where !== target?.where) set({ target });
};

/**
 * Where a drop on `row` lands: the top and bottom quarters place it beside the row, the middle goes into it.
 * `parentId` is the list's parent, where a drop beside the row goes. Null when nothing dragged can go there.
 */
export function dropAt(pages: readonly Page[], dragged: readonly Page[], row: Page, parentId: string | null, fraction: number): DropTarget['where'] | null {
  if (dragged.length === 0 || dragged.some((p) => p.id === row.id)) return null;
  const beside = dragged.some((p) => p.parentId === parentId || canMove(pages, p, parentId));
  const container = row.projectId === null && (row.parentId === null || row.isFolder);
  const into = container ? dragged.some((p) => canMove(pages, p, row.id)) : row.projectId === null && folderHome(pages, row) !== undefined;
  const edge = fraction < 0.25 ? 'before' : fraction > 0.75 ? 'after' : null;
  if (edge && beside) return edge;
  if (into) return 'into';
  return beside ? (fraction < 0.5 ? 'before' : 'after') : null;
}
