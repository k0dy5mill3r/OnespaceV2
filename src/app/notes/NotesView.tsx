import { useEffect, useState } from 'react';
import { relativeTime, shortDate } from '../../data/dates';
import type { Page } from '../../data/model';
import { deleteForever, isContainer, PAGE_SORTS, pageTree, restorePage, sortPages, titleOf, trashedPages, type PageSort, type PageTree } from '../../data/pages';
import { setFullNote, useLayout } from '../layout';
import { go, hrefFor } from '../router';
import { useData, useNow, useSession } from '../session';
import { confirm, contextMenu, menuButton, report, run } from '../ui/host';
import { Icon } from '../ui/Icon';
import { Button, IconButton } from '../ui/overlays';
import { accent, Bar, Body, Empty, pageAccent, Panes, rowClass, Section, TextButton, Tile } from '../ui/parts';
import { DropMark, DropOut, rowRing, useRowDrag } from './dragRows';
import { openTransfer } from './NotesTransfer';
import { NoteView } from './NoteView';
import { clearSelection, organizeState, setSort, useOrganize } from './organize';
import { menuFor, newFolder, newNote, newNotebook, trashPicked } from './pageMenus';
import { customizeLook } from './IconColor';
import { PageTile } from './pickers';

const TRASH = 'trash';
const RECENT = 2;

/** The first line of writing in each note. */
function useFirstLines(notes: readonly Page[]): ReadonlyMap<string, string> {
  const { store } = useSession();
  const [lines, setLines] = useState<ReadonlyMap<string, string>>(new Map());
  const key = notes.map((n) => `${n.id}@${n.updatedAt}`).join();
  useEffect(() => {
    let current = true;
    const ids = key.split(',').map((k) => k.slice(0, k.lastIndexOf('@'))).slice(0, 500);
    store.db
      .query<{ pageId: string; text: string }>(
        `SELECT pageId, substr(text, 1, 140) AS text, min(sortOrder) FROM blocks
         WHERE pageId IN (${ids.map(() => '?').join(', ')}) AND type NOT IN ('IMAGE', 'PAGE', 'LINK') AND trim(text) != '' GROUP BY pageId`,
        ids,
      )
      .then((rows) => current && setLines(new Map(rows.map((r) => [r.pageId, r.text]))), report);
    return () => {
      current = false;
    };
  }, [store, key]);
  return lines;
}

const inside = (tree: PageTree, page: Page) => {
  const notes = tree.notesIn(page.id);
  return notes === 0 ? 'Empty' : notes === 1 ? '1 note' : `${notes} notes`;
};

/** Which notebooks, folders and notes the person unfolded or folded, kept between starts. */
const FOLDS = 'onespace.notes.folds';
let folds: Readonly<Record<string, boolean>> = {};
try {
  folds = JSON.parse(localStorage.getItem(FOLDS) ?? '{}') as Record<string, boolean>;
} catch {
  // Unreadable choices are the same as none.
}
function useFolds(): [Readonly<Record<string, boolean>>, (changes: Record<string, boolean>) => void] {
  const [current, setCurrent] = useState(folds);
  const change = (changes: Record<string, boolean>) => {
    folds = { ...folds, ...changes };
    try {
      localStorage.setItem(FOLDS, JSON.stringify(folds));
    } catch {
      // Then they last until the app closes.
    }
    setCurrent(folds);
  };
  return [current, change];
}

const Chevron = ({ open }: { open: boolean }) => <Icon name="right" size={14} className={`shrink-0 text-on-surface-variant transition-transform ${open ? 'rotate-90' : ''}`} />;
const HOVER = 'pointer-fine:opacity-0 pointer-fine:group-hover/row:opacity-100 pointer-fine:focus-visible:opacity-100';

/** Where a row's arrow starts at each depth of the tree: past the notebook's arrow, 16px further for each level. */
const indentOf = (depth: number) => 24 + Math.min(depth, 6) * 16;

/** A muted count of the notes inside, at the end of a notebook's or folder's row; the row's buttons take its place on hover. */
const Count = ({ n }: { n: number }) => (
  <span aria-label={n === 1 ? '1 note' : `${n} notes`} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-on-surface/6 px-2 py-0.5 text-xs font-medium tabular-nums text-on-surface-variant pointer-fine:group-hover/row:invisible">
    {n}
  </span>
);

/** The page's icon as a button that opens "Customize icon & color". */
const IconChoice = ({ page, size, className = '' }: { page: Page; size: number; className?: string }) => (
  <button type="button" aria-label={`Change icon & color of ${titleOf(page)}`} onClick={() => customizeLook(page)} className={`shrink-0 rounded-lg hover:brightness-95 ${className}`}>
    <PageTile page={page} size={size} />
  </button>
);

/** A notebook on one line, with its spine in its color. A click unfolds what's inside. */
function NotebookRow({ page, tree, open, onFold, siblings }: { page: Page; tree: PageTree; open: boolean; onFold: () => void; siblings: readonly Page[] }) {
  const session = useSession();
  const { props, picked, aimed, lifted } = useRowDrag(page, siblings, null);
  return (
    <div data-page={page.id} {...props} aria-selected={picked || undefined} className="group/row relative" onContextMenu={contextMenu(() => menuFor(session, page))}>
      <button type="button" aria-expanded={open} onClick={onFold} className={`relative flex h-12 w-full items-center gap-2 overflow-hidden rounded-tile bg-card pr-14 pl-3 text-left hover:bg-card-hover ${rowRing(picked, aimed, lifted)}`}>
        <span aria-hidden className="absolute inset-y-0 left-0 w-1.5" style={{ background: pageAccent(page) }} />
        <Chevron open={open} />
        <span aria-hidden className="w-6 shrink-0" />
        <span className="min-w-0 flex-1 truncate font-medium">{titleOf(page)}</span>
        {page.isFavorite && <span role="img" aria-label="Favorite" className="shrink-0 text-on-surface-variant"><Icon name="star" size={16} /></span>}
        <Count n={tree.notesIn(page.id)} />
      </button>
      <IconChoice page={page} size={24} className="absolute top-3 left-[34px]" />
      <RowActions page={page} />
      <DropMark aimed={aimed} page={page} />
    </div>
  );
}

/** New note and the page's menu, at the end of its row: on hover where there's a mouse. */
function RowActions({ page }: { page: Page }) {
  const session = useSession();
  return (
    <span className={`absolute inset-y-0 right-1 flex items-center ${HOVER} pointer-coarse:hidden`}>
      {isContainer(page) && <IconButton icon="plus" label={`New note in ${titleOf(page)}`} onClick={() => newNote(session, page.id)} />}
      <IconButton icon="more" label={`Actions for ${titleOf(page)}`} onClick={menuButton(() => menuFor(session, page))} />
    </span>
  );
}

/** What's inside a notebook as one-line rows, folders first; anything with pages inside unfolds with its arrow. */
function Branch({ parent, depth, tree, noteId, isOpen, onFold }: { parent: Page; depth: number; tree: PageTree; noteId: string | undefined; isOpen: (p: Page) => boolean; onFold: (p: Page) => void }) {
  const session = useSession();
  const { sort } = useOrganize();
  const children = tree.children(parent.id);
  const sorted = [...sortPages(children.filter(isContainer), sort), ...sortPages(children.filter((p) => !isContainer(p)), sort)];
  const indent = { paddingLeft: indentOf(depth) };
  if (sorted.length === 0)
    return (
      <div className="flex h-9 items-center gap-2 text-sm text-on-surface-variant" style={{ ...indent, paddingLeft: indent.paddingLeft + 24 }}>
        Empty
        <TextButton icon="plus" onClick={() => newNote(session, parent.id)}>New note</TextButton>
      </div>
    );
  return (
    <div className="relative">
      <span aria-hidden className="absolute top-0 bottom-1 w-px bg-outline/25" style={{ left: indentOf(depth) - 4 }} />
      {sorted.map((p) => <BranchRow key={p.id} page={p} parent={parent} siblings={sorted} depth={depth} tree={tree} noteId={noteId} isOpen={isOpen} onFold={onFold} />)}
    </div>
  );
}

function BranchRow({ page: p, parent, siblings, depth, tree, noteId, isOpen, onFold }: { page: Page; parent: Page; siblings: readonly Page[]; depth: number; tree: PageTree; noteId: string | undefined; isOpen: (p: Page) => boolean; onFold: (p: Page) => void }) {
  const session = useSession();
  const { props, picked, aimed, lifted } = useRowDrag(p, siblings, parent.id);
  const indent = { paddingLeft: indentOf(depth) };
  const container = isContainer(p);
  const inner = tree.children(p.id).length > 0;
  const open = (container || inner) && isOpen(p);
  const selected = p.id === noteId;
  const body = (
    <>
      <span className={`min-w-0 flex-1 truncate ${container ? 'font-medium' : ''}`}>{titleOf(p)}</span>
    </>
  );
  const row = `flex h-9 min-w-0 flex-1 items-center gap-2 pr-16 text-left`;
  return (
    <div>
      <div
        data-page={p.id} {...props} aria-selected={picked || undefined} ref={selected ? scrollTo : undefined} onContextMenu={contextMenu(() => menuFor(session, p))}
        className={`group/row relative flex items-center rounded-xl ${selected ? 'bg-primary-soft' : 'hover:bg-card-hover'} ${rowRing(picked, aimed, lifted)}`} style={indent}
      >
        {container || inner ? (
          <button type="button" aria-expanded={open} aria-label={`${open ? 'Fold' : 'Unfold'} ${titleOf(p)}`} onClick={() => onFold(p)} className="grid size-6 shrink-0 place-items-center rounded-md hover:bg-on-surface/8">
            <Chevron open={open} />
          </button>
        ) : (
          <span className="w-6 shrink-0" />
        )}
        <IconChoice page={p} size={24} className="mr-2" />
        {container ? (
          <button type="button" onClick={() => onFold(p)} className={row}>{body}</button>
        ) : (
          <a href={hrefFor('notes', p.id)} aria-current={selected ? 'page' : undefined} className={row}>{body}</a>
        )}
        {container && <Count n={tree.notesIn(p.id)} />}
        <RowActions page={p} />
        <DropMark aimed={aimed} page={p} />
      </div>
      {open && <Branch parent={p} depth={depth + 1} tree={tree} noteId={noteId} isOpen={isOpen} onFold={onFold} />}
    </div>
  );
}

/** The order lists show, and how many notes are picked with Ctrl or Cmd and a click. */
function ListTools() {
  const { sort, selected } = useOrganize();
  const { store } = useSession();
  const label = PAGE_SORTS.find(([s]) => s === sort)?.[1] ?? '';
  return (
    <>
      {selected.size > 0 && <IconButton icon="trash" label={`Delete selected (${selected.size})`} onClick={run(() => trashPicked(store, pickedPages(store.get().pages)))} />}
      {selected.size > 0 && (
        <button type="button" onClick={clearSelection} aria-label={`${selected.size} selected. Clear the selection`} className="flex h-8 items-center gap-1 rounded-full bg-primary pr-2 pl-3 text-sm font-medium text-on-primary">
          {selected.size} selected
          <Icon name="close" size={16} />
        </button>
      )}
      <IconButton
        icon="menu" label={`Sort: ${label}`}
        onClick={menuButton(() => PAGE_SORTS.map(([value, text]: [PageSort, string]) => ({ label: text, checked: sort === value, onSelect: () => setSort(value) })))}
      />
    </>
  );
}

const pickedPages = (pages: readonly Page[]) => pages.filter((p) => organizeState().selected.has(p.id));

const scrollTo = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest' });

/** Cards beside each other that slide sideways, out to the edges of the pane. */
const STRIP = '-mx-5 flex gap-2.5 overflow-x-auto px-5 pb-2 [scrollbar-width:thin] [scrollbar-color:var(--color-tile)_transparent]';

/** A favorite: its icon beside its name, with where it lives underneath. */
function FavoriteCard({ page, tree }: { page: Page; tree: PageTree }) {
  const session = useSession();
  const tint = pageAccent(page);
  const parent = tree.path(page.id).at(-2);
  return (
    <a
      data-page={page.id} href={hrefFor('notes', page.id)} onContextMenu={contextMenu(() => menuFor(session, page))} className="flex h-[60px] w-[168px] shrink-0 items-center gap-2.5 rounded-2xl px-2.5 hover:brightness-95"
      style={{ background: `linear-gradient(90deg, color-mix(in srgb, ${tint} 18%, transparent), color-mix(in srgb, ${tint} 6%, transparent))` }}
    >
      <PageTile page={page} size={32} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{titleOf(page)}</span>
        {parent && <span className="block truncate text-xs text-on-surface-variant">in {titleOf(parent)}</span>}
      </span>
    </a>
  );
}

/** A recent note as a compact row card: a bar in its notebook's color, its name over its first words, and where and when. */
function PreviewCard({ page, line, tree }: { page: Page; line: string | undefined; tree: PageTree }) {
  const session = useSession();
  const now = useNow();
  const [notebook = page] = tree.path(page.id);
  const tint = pageAccent(notebook);
  return (
    <a href={hrefFor('notes', page.id)} onContextMenu={contextMenu(() => menuFor(session, page))} className="flex h-[60px] min-w-0 items-center gap-2.5 overflow-hidden rounded-2xl bg-raised pr-3 shadow-[0_1px_3px_#0003] hover:bg-card-hover">
      <span aria-hidden className="h-full w-[5px] shrink-0" style={{ background: tint }} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{page.icon} {titleOf(page)}</span>
        <span className="block truncate text-xs text-on-surface-variant">{line ?? 'Nothing typed'}</span>
        <span className="block truncate text-xs text-on-surface-variant">{titleOf(notebook)} · {relativeTime(page.updatedAt, now)}</span>
      </span>
    </a>
  );
}

function PageRow({ page, line, selected, tree, siblings }: { page: Page; line?: string | undefined; selected: boolean; tree: PageTree; siblings: readonly Page[] }) {
  const session = useSession();
  const now = useNow();
  const menu = () => menuFor(session, page);
  const container = isContainer(page);
  const { props, picked, aimed, lifted } = useRowDrag(page, siblings, page.parentId !== null && tree.byId.has(page.parentId) ? page.parentId : null);
  return (
    <div data-page={page.id} {...props} aria-selected={picked || undefined} className="group relative flex items-center" onContextMenu={contextMenu(menu)}>
      <DropMark aimed={aimed} page={page} />
      <a href={hrefFor('notes', page.id)} aria-current={selected ? 'page' : undefined} className={`${rowClass(selected)} ${rowRing(picked, aimed, lifted)}`}>
        <PageTile page={page} />
        <span className="min-w-0 flex-1 pr-7">
          <span className="block truncate font-medium">{titleOf(page)}</span>
          <span className="block truncate text-sm text-on-surface-variant">
            {container ? inside(tree, page) : (line ?? 'Nothing typed')}
          </span>
        </span>
        {!container && <span className="text-sm text-on-surface-variant pointer-fine:group-hover:invisible pointer-coarse:mr-6">{shortDate(page.updatedAt, now)}</span>}
      </a>
      <IconButton icon="more" label={`Actions for ${titleOf(page)}`} onClick={menuButton(menu)} className="absolute right-1 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100" />
    </div>
  );
}

export function NotesView({ id }: { id: string | null }) {
  const { pages } = useData();
  const { twoPane } = useLayout();
  const session = useSession();
  const tree = pageTree(pages);
  // A project's own note isn't in the tree, but opens here.
  const page = pages.find((p) => p.id === id && p.trashedAt === null);
  const note = page && !isContainer(page) ? page : undefined;
  const container = page && !note ? page : undefined;
  // Full screen lasts while notes are open, also from one to the next.
  const reading = note !== undefined;
  useEffect(() => (reading ? () => setFullNote(false) : undefined), [reading]);
  const { selected } = useOrganize();
  // Escape lets go of the selection, and Delete or Backspace trashes it. Dialogs and menus stop them for themselves;
  // in a field or the open note they're the writing's.
  useEffect(() => {
    if (selected.size === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') return clearSelection();
      const el = e.target instanceof HTMLElement ? e.target : null;
      const writing = el?.closest('input, textarea, select, [contenteditable="true"], [data-sheet], [role="dialog"]');
      if ((e.key !== 'Delete' && e.key !== 'Backspace') || writing || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      run(() => trashPicked(session.store, pickedPages(session.store.get().pages)))();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected.size, session]);
  return (
    <Panes
      open={note !== undefined}
      list={id === TRASH ? <Trash /> : container ? <Container page={container} noteId={undefined} tree={tree} /> : <Shelf tree={tree} noteId={note?.id} />}
      detail={
        note ? (
          <NoteView key={note.id} page={note} />
        ) : (
          twoPane && (
            <Empty icon="note" title={container ? `Pick a note from ${titleOf(container)}` : 'Pick a note, or start one'} action={<Button kind="soft" onClick={() => newNote(session)}>New note</Button>}>
              {container ? undefined : 'New notes go to Quick notes unless a notebook is open.'}
            </Empty>
          )
        )
      }
    />
  );
}

/** Notebooks, favorites and what was written last. */
function Shelf({ tree, noteId }: { tree: PageTree; noteId: string | undefined }) {
  const session = useSession();
  const [folded, fold] = useFolds();
  // The way to the open note stays unfolded, also after going back from it.
  const way = noteId ? tree.path(noteId).slice(0, -1) : [];
  const key = way.map((p) => p.id).join();
  useEffect(() => {
    const closed = way.filter((p) => folds[p.id] === undefined);
    if (closed.length > 0) fold(Object.fromEntries(closed.map((p) => [p.id, true])));
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once for each open note
  }, [key]);
  const isOpen = (p: Page) => folded[p.id] ?? way.includes(p);
  const onFold = (p: Page) => fold({ [p.id]: !isOpen(p) });
  const { pages } = useData();
  const all = [...tree.byId.values()];
  // Notebooks are all listed below, where a star marks the favorites.
  const favorites = all.filter((p) => p.isFavorite && !tree.roots.includes(p));
  const recent = all.filter((p) => !isContainer(p)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, RECENT);
  const lines = useFirstLines(recent);
  const trashed = trashedPages(pages).length;
  const roots = sortPages(tree.roots, useOrganize().sort);
  return (
    <>
      <Bar title="Notes">
        <ListTools />
        <IconButton icon="import" label="Import & export" onClick={openTransfer} />
        <IconButton icon="plus" label="New note" onClick={() => newNote(session)} />
      </Bar>
      <Body narrow>
        {tree.roots.length === 0 && (
          <Empty
            icon="notebook" title="Start a notebook"
            action={<div className="flex flex-wrap justify-center gap-2"><Button kind="filled" onClick={newNotebook}>New notebook</Button><Button kind="soft" onClick={openTransfer}>Import notes</Button></div>}
          >
            Type, draw and add pictures on one page. You can bring notes from OneNote, Notion, Evernote, Keep or Markdown files.
          </Empty>
        )}
        {favorites.length > 0 && <Section title="Favorites" count={favorites.length} color={accent(2)}><div className={STRIP}>{favorites.map((p) => <FavoriteCard key={p.id} page={p} tree={tree} />)}</div></Section>}
        {recent.length > 0 && <Section title="Jump back in"><div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{recent.map((p) => <PreviewCard key={p.id} page={p} line={lines.get(p.id)} tree={tree} />)}</div></Section>}
        {tree.roots.length > 0 && (
          <Section title="Notebooks" count={tree.roots.length} action={<TextButton icon="plus" onClick={newNotebook}>New notebook</TextButton>}>
            <div className="flex flex-col gap-2">
              {roots.map((p) => (
                <div key={p.id}>
                  <NotebookRow page={p} tree={tree} open={isOpen(p)} onFold={() => onFold(p)} siblings={roots} />
                  {isOpen(p) && <div className="pt-1"><Branch parent={p} depth={0} tree={tree} noteId={noteId} isOpen={isOpen} onFold={onFold} /></div>}
                </div>
              ))}
            </div>
          </Section>
        )}
        {trashed > 0 && (
          <a href={hrefFor('notes', TRASH)} className={`${rowClass()} text-on-surface-variant`}>
            <Icon name="trash" />
            <span className="flex-1">Trash</span>
            {trashed}
          </a>
        )}
      </Body>
    </>
  );
}

function Container({ page, noteId, tree }: { page: Page; noteId: string | undefined; tree: PageTree }) {
  const session = useSession();
  const { sort } = useOrganize();
  const children = tree.children(page.id);
  const folders = sortPages(children.filter(isContainer), sort);
  const notes = sortPages(children.filter((p) => !isContainer(p)), sort);
  // Notes inside a note show under it: where the open one is, or where the person unfolded them.
  const [unfolded, setUnfolded] = useState<ReadonlyMap<string, boolean>>(new Map());
  const way = new Set(noteId ? tree.path(noteId).map((p) => p.id) : []);
  const rows: { note: Page; depth: number; open: boolean | null; siblings: Page[] }[] = [];
  const walk = (list: Page[], depth: number) =>
    list.forEach((note) => {
      const inner = sortPages(tree.children(note.id), sort);
      const open = inner.length === 0 || isContainer(note) ? null : (unfolded.get(note.id) ?? way.has(note.id));
      rows.push({ note, depth, open, siblings: list });
      if (open) walk(inner, depth + 1);
    });
  walk(notes, 0);
  const nested = rows.some((r) => r.open !== null);
  const lines = useFirstLines(rows.map((r) => r.note));
  const parent = page.parentId !== null && tree.byId.has(page.parentId) ? page.parentId : null;
  return (
    <>
      <Bar
        title={
          <span className="flex items-center gap-1">
            <IconButton icon="back" label={parent ? `Back to ${titleOf(tree.byId.get(parent)!)}` : 'All notebooks'} onClick={() => go('notes', parent)} className="-ml-2" />
            <span className="truncate">
              {page.icon} {titleOf(page)}
            </span>
          </span>
        }
      >
        <ListTools />
        <IconButton icon="more" label="Notebook actions" onClick={menuButton(() => menuFor(session, page))} />
        <IconButton icon="plus" label="New note" onClick={() => newNote(session, page.id)} />
      </Bar>
      <Body narrow>
        {parent && <DropOut parent={tree.byId.get(parent)!} />}
        {children.length === 0 && (
          <Empty
            icon={page.parentId === null ? 'notebook' : 'folder'} title="Nothing in here yet"
            action={<div className="flex flex-wrap justify-center gap-2"><Button kind="filled" onClick={() => newNote(session, page.id)}>New note</Button><Button kind="soft" onClick={() => newFolder(page)}>New folder</Button></div>}
          />
        )}
        {folders.length > 0 && (
          <Section title="Folders" count={folders.length} color={pageAccent(page)} action={<TextButton icon="plus" onClick={() => newFolder(page)}>New folder</TextButton>}>
            <div className="-mx-2">
              {folders.map((p) => (
                <PageRow key={p.id} page={p} selected={false} tree={tree} siblings={folders} />
              ))}
            </div>
          </Section>
        )}
        {notes.length > 0 && (
          <Section title="Notes" count={notes.length} color={pageAccent(page)}>
            <div className="-mx-2">
              {rows.map(({ note: p, depth, open, siblings }) => (
                <div key={p.id} className="flex items-center" style={{ paddingLeft: Math.min(depth, 5) * 16 }}>
                  {nested && (
                    <span className="w-7 shrink-0">
                      {open !== null && (
                        <button
                          type="button" aria-expanded={open} aria-label={`Pages inside ${titleOf(p)}`} onClick={() => setUnfolded(new Map(unfolded).set(p.id, !open))}
                          className="grid size-7 place-items-center rounded-full text-on-surface-variant hover:bg-card-hover"
                        >
                          <Icon name="right" size={18} className={`transition-transform ${open ? 'rotate-90' : ''}`} />
                        </button>
                      )}
                    </span>
                  )}
                  <div className="min-w-0 flex-1"><PageRow page={p} line={lines.get(p.id)} selected={p.id === noteId} tree={tree} siblings={siblings} /></div>
                </div>
              ))}
            </div>
          </Section>
        )}
      </Body>
    </>
  );
}

function Trash() {
  const { store, platform } = useSession();
  const { pages } = useData();
  const now = useNow();
  const trashed = trashedPages(pages);
  const destroy = (list: Page[], title: string, action: string) => () =>
    confirm({ title, body: "The writing, handwriting and pictures can't be brought back.", action, onConfirm: () => deleteForever(store, platform, list) });
  return (
    <>
      <Bar
        title={
          <span className="flex items-center gap-1">
            <IconButton icon="back" label="All notebooks" onClick={() => go('notes')} className="-ml-2" />
            Trash
          </span>
        }
      >
        {trashed.length > 0 && <TextButton onClick={destroy(trashed, 'Empty the trash?', 'Delete all')}>Empty trash</TextButton>}
      </Bar>
      <Body narrow>
        {trashed.length === 0 && <Empty icon="trash" title="The trash is empty" />}
        <ul className="-mx-2">
          {trashed.map((p) => (
            <li key={p.id} className={rowClass()}>
              <Tile size={36}>{p.icon || <Icon name={isContainer(p) ? 'folder' : 'note'} size={18} />}</Tile>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{titleOf(p)}</span>
                <span className="block truncate text-sm text-on-surface-variant">Deleted {shortDate(p.trashedAt!, now)}</span>
              </span>
              <IconButton icon="undo" label={`Restore ${titleOf(p)}`} onClick={run(() => restorePage(store, p))} />
              <IconButton icon="trash" label={`Delete ${titleOf(p)} forever`} onClick={destroy([p], `Delete ${titleOf(p)} forever?`, 'Delete forever')} />
            </li>
          ))}
        </ul>
      </Body>
    </>
  );
}
