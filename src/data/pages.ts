import type { Platform, SqlStatement } from '../platform';
import { stableId } from './ids';
import { newId, type Block, type Page } from './model';
import { deleteUnusedPictures, newBlock, picturesOn, readBlocks, readPart, setPart } from './notes/content';
import { decodeInk } from './notes/ink';
import { decodeItems } from './notes/items';
import { insert, nextSort, removeWhere, update, type Store } from './store';
import { unnoticed } from './sync/track';

/**
 * Notebooks (top-level pages) hold folders and notes; folders hold more of both; only notes hold
 * writing, and can have notes inside them too (sub-pages). A project's own note lives in its project and stays out of these lists.
 */

export const isContainer = (p: Page): boolean => p.projectId === null && (p.parentId === null || p.isFolder);
export const titleOf = (p: Page): string => p.title.trim() || (p.parentId === null && p.projectId === null ? 'Untitled notebook' : p.isFolder ? 'Untitled folder' : 'Untitled');

/** Its chosen color, or one that follows from its id, the same on every device (Java's String.hashCode). */
export function tintOf(p: Page): number {
  if (p.coverColor !== null) return ((p.coverColor % 8) + 8) % 8;
  let hash = 0;
  for (let i = 0; i < p.id.length; i++) hash = (hash * 31 + p.id.charCodeAt(i)) | 0;
  return ((hash % 8) + 8) % 8;
}

/**
 * Colors in `coverColor`: 0–7 are the Kotlin app's accents, 8–11 four more, and CUSTOM_COLOR + 0xRRGGBB one the person mixed.
 * The Kotlin app takes any of them modulo 8, so 8–11 show there as 0–3 (their nearest) and custom ones as one of its own.
 */
export const CUSTOM_COLOR = 0x1000000;
export const PAGE_COLORS: readonly (readonly [string, number])[] = [
  ['Blue', 4], ['Indigo', 8], ['Purple', 0], ['Pink', 1], ['Warm coral', 9], ['Orange', 2], ['Honey amber', 10], ['Emerald', 3], ['Teal', 5], ['Cyan', 11], ['Slate', 7],
];
export const isCustomColor = (c: number): boolean => c >= CUSTOM_COLOR && c < 2 * CUSTOM_COLOR;
/** `#rrggbb` as a `coverColor`. */
export const customColor = (hex: string): number => CUSTOM_COLOR + (parseInt(hex.replace('#', '').slice(0, 6), 16) || 0);
export const hexOfColor = (c: number): string => `#${(c - CUSTOM_COLOR).toString(16).padStart(6, '0')}`;

/** Its chosen color with the newer ones kept, which `tintOf` folds into 0–7 like the Kotlin app. */
export function colorOf(p: Page): number {
  const c = p.coverColor;
  return c !== null && ((c >= 0 && c < 12) || isCustomColor(c)) ? c : tintOf(p);
}

/** Words in a title that pick the icon of a page that has none; the first that matches. */
const NAMED_ICONS: readonly (readonly [RegExp, string])[] = [
  [/\b(sound|audio|media|mix)/i, '🎛️'],
  [/\badmin/i, '📋'],
  [/\bproject/i, '🚀'],
  [/\b(repair|fix)/i, '🛠️'],
  [/\b(ministr|church|worship)/i, '⛪'],
];

/** The icon a page's name picks when it has none chosen, or null. */
export function namedIcon(p: Page): string | null {
  for (const [words, icon] of NAMED_ICONS) if (words.test(p.title)) return icon;
  return null;
}

/** What a page shows without a chosen icon: by its name, else 📓 notebook, 📁 folder, ✍️ handwritten note, 📝 note. */
export function defaultIcon(p: Page, inked = false): string {
  const named = namedIcon(p);
  if (named) return named;
  if (p.parentId === null && p.projectId === null) return '📓';
  if (p.isFolder) return '📁';
  return inked ? '✍️' : '📝';
}

/** The emoji a page shows. "" is a symbol in the page's color, which the Kotlin app shows as its own symbol too. */
export const iconOf = (p: Page, inked = false): string => p.icon ?? defaultIcon(p, inked);

/** The colors new notebooks (indigo) and new folders (honey amber) start with. */
export const NOTEBOOK_COLOR = 8;
export const FOLDER_COLOR = 10;

/**
 * The drawn icon a page shows in place of an emoji. With none chosen and none by name: a journal, a folder (honey gold until it has
 * another color) or a note sheet, with a pen once it has handwriting. "" is the folder (a note's sheet) in its color; a notebook's 📓
 * and any 📁 draw too. Null: show `iconOf`.
 */
export type PageGlyph = 'notebook' | 'folder' | 'gold-folder' | 'note' | 'inked';
export function glyphOf(p: Page, inked = false): PageGlyph | null {
  const notebook = p.parentId === null && p.projectId === null;
  const sheet = inked ? 'inked' : 'note';
  const folder = p.coverColor === null || p.coverColor === FOLDER_COLOR ? 'gold-folder' : 'folder';
  if (p.icon === null) return namedIcon(p) ? null : notebook ? 'notebook' : p.isFolder ? folder : sheet;
  if (p.icon === '') return isContainer(p) ? (p.coverColor === FOLDER_COLOR ? 'gold-folder' : 'folder') : sheet;
  if (p.icon === '📁') return 'gold-folder';
  return p.icon === '📓' && notebook ? 'notebook' : null;
}

/** Ids of the notes with handwriting, read without loading it. */
export const INKED_SQL = `SELECT id FROM pages WHERE trashedAt IS NULL AND instr(substr(ink, 1, 400), '"points"') > 0`;

export interface PageTree {
  byId: Map<string, Page>;
  /** Notebooks first, then any page whose parent is gone. */
  roots: Page[];
  children(id: string): Page[];
  /** From the notebook down to the page itself. */
  path(id: string): Page[];
  /** Notes anywhere inside. */
  notesIn(id: string): number;
}

export function pageTree(pages: readonly Page[]): PageTree {
  const active = pages.filter((p) => p.trashedAt === null && p.projectId === null);
  const byId = new Map(active.map((p) => [p.id, p]));
  const inside = new Map<string | null, Page[]>();
  for (const p of active) {
    const parent = p.parentId !== null && byId.has(p.parentId) ? p.parentId : null;
    inside.set(parent, [...(inside.get(parent) ?? []), p]);
  }
  const children = (id: string) => inside.get(id) ?? [];
  const notesIn = (id: string, seen = new Set<string>()): number => {
    if (seen.has(id)) return 0;
    seen.add(id);
    return children(id).reduce((n, p) => n + notesIn(p.id, seen) + (isContainer(p) ? 0 : 1), 0);
  };
  return {
    byId,
    roots: inside.get(null) ?? [],
    children,
    notesIn: (id) => notesIn(id),
    path(id) {
      const out: Page[] = [];
      for (let p = byId.get(id); p && !out.includes(p); p = p.parentId === null ? undefined : byId.get(p.parentId)) out.unshift(p);
      return out;
    },
  };
}

/** The page and everything below it, trashed or not. */
export function withDescendants(pages: readonly Page[], rootId: string): string[] {
  const out = new Set([rootId]);
  for (const id of out) pages.forEach((p) => p.parentId === id && out.add(p.id));
  return [...out];
}

// ---------- Changes

const unlink = (list: readonly string[]): SqlStatement[] => removeWhere('blocks', 'childPageId', list);

/** Every page keeps a link to each page inside, as the Kotlin app expects. In a note it's a line of its writing. */
const link = (parentId: string, childId: string): SqlStatement => ({
  sql: `INSERT INTO blocks (id, pageId, type, text, checked, indent, childPageId, sortOrder)
        SELECT ?, ?, 'PAGE', '', 0, 0, ?, coalesce(max(sortOrder), 0) + 1 FROM blocks WHERE pageId = ?`,
  params: [newId(), parentId, childId, parentId],
});

/** Writes changes to the links in these pages. A note among them may be open, and then reads its writing again. */
const relink = (store: Store, statements: SqlStatement[], parents: readonly (string | null)[]): Promise<void> =>
  store.merge(statements, store.get().pages.filter((p) => parents.includes(p.id) && !isContainer(p)).map((p) => p.id));

export interface NewPage {
  id?: string;
  parentId: string | null;
  title?: string;
  icon?: string | null;
  folder?: boolean;
  coverColor?: number | null;
  /** False when the note it goes in links to it by itself. */
  linked?: boolean;
}

/** The rows for a page. Without a parent it's a notebook; `blocks` is a note's writing. */
export function pageRows(pages: readonly Page[], { id = newId(), parentId, title = '', icon = null, folder = false, coverColor = null, linked = true }: NewPage, blocks?: (pageId: string) => Block[]) {
  const now = Date.now();
  const note = parentId !== null && !folder;
  const parent = pages.find((p) => p.id === parentId);
  const row = {
    id, folderId: null, parentId, title, icon, coverColor, isFavorite: false, trashedAt: null, createdAt: now, updatedAt: now,
    sortOrder: nextSort(pages.filter((p) => p.parentId === parentId)), ink: '', items: '',
    // A note starts on ruled paper, or on the paper of the note it's in.
    paper: !note ? 'BLANK' : parent && !isContainer(parent) ? parent.paper : 'RULED', isFolder: folder && parentId !== null, projectId: null,
  };
  const content = note ? (blocks?.(id) ?? [newBlock(id, 1)]) : [];
  return { id, row, statements: [insert('pages', row), ...content.map((b) => insert('blocks', b)), ...(parentId === null || !linked ? [] : [link(parentId, id)])] };
}

export async function createPage(store: Store, page: NewPage, blocks?: (pageId: string) => Block[]): Promise<string> {
  const { id, statements } = pageRows(store.get().pages, page, blocks);
  await relink(store, statements, page.linked === false ? [] : [page.parentId]);
  return id;
}

/** Where a note goes when no notebook is chosen: the "Quick notes" notebook, made when there's none. */
export async function quickNotebook(store: Store): Promise<string> {
  const found = pageTree(store.get().pages).roots.find((p) => isContainer(p) && p.title.trim().toLowerCase() === 'quick notes');
  return found?.id ?? createPage(store, { parentId: null, title: 'Quick notes', icon: '⚡' });
}

export const editPage = (store: Store, id: string, changes: Partial<Pick<Page, 'title' | 'icon' | 'coverColor' | 'isFavorite' | 'paper'>>): Promise<void> =>
  store.write([update('pages', id, 'title' in changes || 'icon' in changes || 'coverColor' in changes ? { ...changes, updatedAt: Date.now() } : changes)]);

/** Only notebooks and folders hold folders and can be at the top level. A note can also go in another note, and nothing goes inside itself. */
export function canMove(pages: readonly Page[], page: Page, parentId: string | null): boolean {
  if (page.projectId !== null) return false;
  if (parentId === null) return isContainer(page);
  const parent = pages.find((p) => p.id === parentId);
  return parent !== undefined && parent.trashedAt === null && parent.projectId === null && (isContainer(parent) || !isContainer(page)) && !withDescendants(pages, page.id).includes(parentId);
}

/** Moves a page, with everything inside it, to the end of another page. Null makes a folder a notebook. */
export async function movePage(store: Store, page: Page, parentId: string | null): Promise<boolean> {
  const { pages } = store.get();
  if (page.parentId === parentId) return true;
  if (!canMove(pages, page, parentId)) return false;
  await relink(store, [
    ...unlink([page.id]),
    update('pages', page.id, {
      parentId, sortOrder: nextSort(pages.filter((p) => p.parentId === parentId)), updatedAt: Date.now(), isFolder: parentId !== null && isContainer(page),
    }),
    ...(parentId === null ? [] : [link(parentId, page.id)]),
  ], [page.parentId, parentId]);
  return true;
}

/** Moves a page one place up (-1) or down (1) among its neighbors. */
export async function reorderPage(store: Store, page: Page, delta: -1 | 1): Promise<void> {
  const tree = pageTree(store.get().pages);
  const siblings = [...(page.parentId !== null && tree.byId.has(page.parentId) ? tree.children(page.parentId) : tree.roots)];
  const at = siblings.findIndex((p) => p.id === page.id);
  const to = at + delta;
  if (at < 0 || to < 0 || to >= siblings.length) return;
  siblings.splice(to, 0, ...siblings.splice(at, 1));
  await store.write(siblings.flatMap((p, i) => (p.sortOrder === i + 1 ? [] : [update('pages', p.id, { sortOrder: i + 1 })])));
}

/** Leaves out pages that are inside another of the list: they move with it. */
const topmost = (pages: readonly Page[], list: readonly Page[]): Page[] =>
  list.filter((p, i) => list.findIndex((o) => o.id === p.id) === i && !list.some((o) => o.id !== p.id && withDescendants(pages, o.id).includes(p.id)));

/** Statements that move pages into `parentId` in this order, with their links, numbering the rows that changed place. */
function placement(moving: readonly Page[], parentId: string | null, order: readonly Page[]): SqlStatement[] {
  const ids = new Set(moving.map((p) => p.id));
  const now = Date.now();
  return [
    ...unlink(moving.filter((p) => p.parentId !== parentId).map((p) => p.id)),
    ...order.flatMap((p, i) => {
      const changes: Record<string, number | string | null | boolean> = p.sortOrder === i + 1 ? {} : { sortOrder: i + 1 };
      if (ids.has(p.id) && p.parentId !== parentId) Object.assign(changes, { parentId, updatedAt: now, isFolder: parentId !== null && isContainer(p) });
      return Object.keys(changes).length === 0 ? [] : [update('pages', p.id, changes)];
    }),
    ...(parentId === null ? [] : moving.filter((p) => p.parentId !== parentId).map((p) => link(parentId, p.id))),
  ];
}

/**
 * Moves pages, with what's inside them, into `parentId` just before `beforeId` (null: at the end), in one write. `order` is the
 * siblings as the list shows them, which becomes their own order; without it, their saved order. Pages that can't go there stay.
 * Resolves to how many moved.
 */
export async function placePages(store: Store, list: readonly Page[], parentId: string | null, beforeId: string | null, order?: readonly string[]): Promise<number> {
  const { pages } = store.get();
  const tree = pageTree(pages);
  const moving = topmost(pages, list).filter((p) => p.id !== beforeId && (p.parentId === parentId || canMove(pages, p, parentId)));
  if (moving.length === 0) return 0;
  const ids = new Set(moving.map((p) => p.id));
  const now = parentId === null ? tree.roots : tree.children(parentId);
  const shown = order ? [...order.flatMap((id) => now.filter((p) => p.id === id)), ...now.filter((p) => !order.includes(p.id))] : now;
  const rest = shown.filter((p) => !ids.has(p.id));
  const at = beforeId === null ? -1 : rest.findIndex((p) => p.id === beforeId);
  rest.splice(at < 0 ? rest.length : at, 0, ...moving);
  await relink(store, placement(moving, parentId, rest), [...moving.map((p) => p.parentId), parentId]);
  return moving.length;
}

/** Where a folder for these pages can go: the notebook or folder `anchor` is in, or the nearest one around it. */
export function folderHome(pages: readonly Page[], anchor: Page): Page | undefined {
  return pageTree(pages).path(anchor.id).slice(0, -1).findLast(isContainer);
}

/**
 * Makes a folder where `anchor` is and moves the pages, `anchor` first, into it in one write. Resolves to the folder's id,
 * or null when none of them can go into a folder there.
 */
export async function groupIntoFolder(store: Store, anchor: Page, list: readonly Page[], title = 'New folder'): Promise<string | null> {
  const { pages } = store.get();
  const home = folderHome(pages, anchor);
  if (!home) return null;
  const moving = topmost(pages, [anchor, ...list]).filter((p) => p.projectId === null && p.id !== home.id && !withDescendants(pages, p.id).includes(home.id));
  if (moving.length === 0) return null;
  const folder = pageRows(pages, { parentId: home.id, title, folder: true, coverColor: FOLDER_COLOR });
  // The folder takes the anchor's place when the anchor was right in there.
  const sortOrder = anchor.parentId === home.id && moving.includes(anchor) ? anchor.sortOrder : folder.row.sortOrder;
  await relink(store, [
    ...folder.statements.map((s, i) => (i === 0 ? insert('pages', { ...folder.row, sortOrder }) : s)),
    ...placement(moving, folder.id, moving),
  ], [...moving.map((p) => p.parentId), home.id]);
  return folder.id;
}

export type PageSort = 'custom' | 'created' | 'createdOldest' | 'modified' | 'title';
export const PAGE_SORTS: [PageSort, string][] = [['custom', 'Custom order'], ['created', 'Date created (newest)'], ['createdOldest', 'Date created (oldest)'], ['modified', 'Date modified'], ['title', 'Title']];

/** Pages in the chosen order. Custom is their saved order, which dragging changes. */
export function sortPages(list: readonly Page[], sort: PageSort): Page[] {
  const out = [...list];
  if (sort === 'custom') return out.sort((a, b) => a.sortOrder - b.sortOrder);
  if (sort === 'created') return out.sort((a, b) => b.createdAt - a.createdAt);
  if (sort === 'createdOldest') return out.sort((a, b) => a.createdAt - b.createdAt);
  if (sort === 'modified') return out.sort((a, b) => b.updatedAt - a.updatedAt);
  return out.sort((a, b) => titleOf(a).localeCompare(titleOf(b), undefined, { sensitivity: 'base', numeric: true }));
}

/** Copies a note's writing, handwriting and pictures right after it. Both show the same picture files. */
export async function duplicateNote(store: Store, page: Page): Promise<string> {
  const id = newId();
  const now = Date.now();
  const blocks = (await readBlocks(store.db, page.id)).filter((b) => b.type !== 'PAGE');
  await relink(store, [
    {
      sql: `INSERT INTO pages (id, folderId, parentId, title, icon, coverColor, isFavorite, trashedAt, sortOrder, createdAt, updatedAt, ink, paper, items, isFolder, projectId)
            SELECT ?, folderId, parentId, ?, icon, coverColor, 0, NULL, sortOrder + 0.5, ?, ?, ink, paper, items, isFolder, projectId FROM pages WHERE id = ?`,
      params: [id, page.title.trim() ? `${page.title} (copy)` : '', now, now, page.id],
    },
    ...blocks.map((b) => insert('blocks', { ...b, id: newId(), pageId: id })),
    ...(page.parentId === null ? [] : [link(page.parentId, id)]),
  ], [page.parentId]);
  return id;
}

const setTrashed = (list: string[], at: number | null): SqlStatement[] => list.map((id) => update('pages', id, { trashedAt: at }));

export const trashPage = (store: Store, id: string): Promise<void> => store.write(setTrashed(withDescendants(store.get().pages, id), Date.now()));

/** The pages in `list` that aren't inside another of them: what's left after the others come along with them. */
export function outermost(pages: readonly Page[], list: readonly Page[]): Page[] {
  const ids = new Set(list.map((p) => p.id));
  const byId = new Map(pages.map((p) => [p.id, p]));
  return list.filter((p) => {
    for (let up = p.parentId === null ? undefined : byId.get(p.parentId), seen = 0; up && seen < pages.length; up = up.parentId === null ? undefined : byId.get(up.parentId), seen++) {
      if (ids.has(up.id)) return false;
    }
    return true;
  });
}

/** Moves several pages to the trash, with everything inside them, in one write. */
export function trashPages(store: Store, ids: readonly string[]): Promise<void> {
  const { pages } = store.get();
  return store.write(setTrashed([...new Set(ids.flatMap((id) => withDescendants(pages, id)))], Date.now()));
}

/** Brings a page back with everything inside it. A note whose folder or project is gone goes to Quick notes. */
export async function restorePage(store: Store, page: Page): Promise<void> {
  const { pages, projects } = store.get();
  const back = setTrashed(withDescendants(pages, page.id), null);
  const home =
    page.projectId !== null
      ? projects.some((p) => p.id === page.projectId && p.pageId === page.id)
      : page.parentId === null || pages.some((p) => p.id === page.parentId && p.trashedAt === null);
  if (home) return store.write(back);
  const parentId = isContainer(page) ? null : await quickNotebook(store);
  await store.write([
    ...unlink([page.id]),
    update('pages', page.id, { parentId, projectId: null, sortOrder: nextSort(store.get().pages.filter((p) => p.parentId === parentId)) }),
    ...(parentId === null ? [] : [link(parentId, page.id)]),
    ...back,
  ]);
}

/** The trash, without pages that are listed through the trashed folder they're in. */
export function trashedPages(pages: readonly Page[]): Page[] {
  const trashed = new Set(pages.filter((p) => p.trashedAt !== null).map((p) => p.id));
  return pages.filter((p) => trashed.has(p.id) && (p.parentId === null || !trashed.has(p.parentId))).sort((a, b) => b.trashedAt! - a.trashedAt!);
}

/** Deletes pages from the trash for good, with their pictures. */
export async function deleteForever(store: Store, platform: Platform, roots: readonly Page[]): Promise<void> {
  const { pages } = store.get();
  const list = [...new Set(roots.flatMap((p) => withDescendants(pages, p.id)))];
  const pictures = await picturesOn(store.db, list);
  await relink(store, [...unlink(list), ...removeWhere('project_notes', 'pageId', list), ...removeWhere('pages', 'id', list)], roots.map((p) => p.parentId));
  await deleteUnusedPictures(platform, pictures);
}

/**
 * Keeps writing off notebooks and folders. A page that holds pages and nothing else becomes a folder (old versions
 * didn't mark them); a note with sub-pages stays a note, though the Kotlin app would make it a folder too. Anything written on a notebook or folder moves into a new note at the top of it. Nothing is deleted, and a
 * second run changes nothing. Resolves to the number of notes made. `quiet` keeps it from counting as an edit.
 */
export async function tidyContainers(store: Store, quiet = false): Promise<number> {
  const tree = pageTree(store.get().pages);
  const out: SqlStatement[] = [];
  let made = 0;
  for (const p of tree.byId.values()) {
    const top = p.parentId === null || !tree.byId.has(p.parentId);
    const inside = tree.children(p.id);
    if (!top && !p.isFolder && inside.length === 0) continue;
    const content = (await readBlocks(store.db, p.id)).filter((b) => b.type !== 'PAGE');
    const writing = content.some((b) => b.type !== 'PARAGRAPH' || b.text.trim());
    const ink = await readPart(store.db, p.id, 'ink');
    const items = await readPart(store.db, p.id, 'items');
    // Ink or items this app can't read still count as something to keep.
    const hasInk = decodeInk(ink)?.length !== 0;
    const hasItems = decodeItems(items)?.length !== 0;
    if (!top && !p.isFolder && (content.length > 0 || hasInk || hasItems)) continue;
    if (p.parentId !== null && !p.isFolder) out.push(update('pages', p.id, { isFolder: true }));
    if (!writing && !hasInk && !hasItems) {
      out.push(...removeWhere('blocks', 'id', content.map((b) => b.id)));
      continue;
    }
    // Every device that has this page makes the same note, so syncing doesn't double it.
    const fixed = stableId('tidy', p.id);
    const id = store.get().pages.some((o) => o.id === fixed) ? newId() : fixed;
    const line = stableId('tidy-line', id);
    const lineId = (await store.db.query('SELECT 1 FROM blocks WHERE id = ?', [line])).length > 0 ? newId() : line;
    const note = pageRows(store.get().pages, { id, parentId: p.id, title: p.title.trim() || 'Notes', coverColor: p.coverColor }, (noteId) => (writing ? [] : [newBlock(noteId, 1, { id: lineId })]));
    out.push(...note.statements, update('pages', note.id, { paper: p.paper, sortOrder: Math.min(1, ...inside.map((c) => c.sortOrder)) - 1 }));
    out.push(...(writing ? content.map((b) => ({ sql: 'UPDATE blocks SET pageId = ? WHERE id = ?', params: [note.id, b.id] })) : removeWhere('blocks', 'id', content.map((b) => b.id))));
    if (hasInk) out.push(setPart(note.id, 'ink', ink), setPart(p.id, 'ink', ''));
    if (hasItems) out.push(setPart(note.id, 'items', items), setPart(p.id, 'items', ''));
    made++;
  }
  await store.write(quiet ? unnoticed(out) : out);
  return made;
}
