import { useEffect, useState } from 'react';
import { relativeTime, shortDate } from '../../data/dates';
import type { Page } from '../../data/model';
import { deleteForever, isContainer, pageTree, restorePage, tintOf, titleOf, trashedPages, type PageTree } from '../../data/pages';
import { useLayout } from '../layout';
import { go, hrefFor } from '../router';
import { useData, useNow, useSession } from '../session';
import { confirm, contextMenu, menuButton, report, run } from '../ui/host';
import { Icon } from '../ui/Icon';
import { Button, IconButton } from '../ui/overlays';
import { accent, Bar, Body, Empty, Panes, rowClass, Section, TextButton, Tile } from '../ui/parts';
import { openImport } from './ImportNotes';
import { NoteView } from './NoteView';
import { menuFor, newFolder, newNote, newNotebook } from './pageMenus';
import { PageTile } from './pickers';

const TRASH = 'trash';
const RECENT = 6;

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

const Chevron = ({ open }: { open: boolean }) => <Icon name="right" size={16} className={`shrink-0 text-on-surface-variant transition-transform ${open ? 'rotate-90' : ''}`} />;
const HOVER = 'pointer-fine:opacity-0 pointer-fine:group-hover/row:opacity-100 pointer-fine:focus-visible:opacity-100';

/** A notebook on one line, with its spine in its color. A click unfolds what's inside. */
function NotebookRow({ page, tree, open, onFold }: { page: Page; tree: PageTree; open: boolean; onFold: () => void }) {
  const session = useSession();
  return (
    <div data-page={page.id} className="group/row relative" onContextMenu={contextMenu(() => menuFor(session, page))}>
      <button type="button" aria-expanded={open} onClick={onFold} className="relative flex h-12 w-full items-center gap-2 overflow-hidden rounded-tile bg-card pr-4 pl-3 text-left hover:bg-card-hover">
        <span aria-hidden className="absolute inset-y-0 left-0 w-1.5" style={{ background: accent(tintOf(page)) }} />
        <Chevron open={open} />
        <span aria-hidden className="grid w-6 shrink-0 place-items-center text-xl leading-none">{page.icon || <Icon name="notebook" size={20} />}</span>
        <span className="min-w-0 flex-1 truncate font-medium">{titleOf(page)}</span>
        {page.isFavorite && <span role="img" aria-label="Favorite" className="shrink-0 text-on-surface-variant"><Icon name="star" size={16} /></span>}
        <span className="shrink-0 text-sm text-on-surface-variant pointer-fine:group-hover/row:invisible">{inside(tree, page)}</span>
      </button>
      <RowActions page={page} />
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
  const children = tree.children(parent.id);
  const sorted = [...children.filter(isContainer), ...children.filter((p) => !isContainer(p))];
  const indent = { paddingLeft: 8 + Math.min(depth, 6) * 16 };
  if (sorted.length === 0)
    return (
      <div className="flex h-9 items-center gap-2 text-sm text-on-surface-variant" style={{ ...indent, paddingLeft: indent.paddingLeft + 24 }}>
        Empty
        <TextButton icon="plus" onClick={() => newNote(session, parent.id)}>New note</TextButton>
      </div>
    );
  return sorted.map((p) => {
    const container = isContainer(p);
    const inner = tree.children(p.id).length > 0;
    const open = (container || inner) && isOpen(p);
    const selected = p.id === noteId;
    const body = (
      <>
        <PageTile page={p} size={24} />
        <span className={`min-w-0 flex-1 truncate ${container ? 'font-medium' : ''}`}>{titleOf(p)}</span>
      </>
    );
    const row = `flex h-9 min-w-0 flex-1 items-center gap-2 pr-16 text-left`;
    return (
      <div key={p.id}>
        <div
          data-page={p.id} ref={selected ? scrollTo : undefined} onContextMenu={contextMenu(() => menuFor(session, p))}
          className={`group/row relative flex items-center rounded-xl ${selected ? 'bg-primary-soft' : 'hover:bg-card-hover'}`} style={indent}
        >
          {container || inner ? (
            <button type="button" aria-expanded={open} aria-label={`${open ? 'Fold' : 'Unfold'} ${titleOf(p)}`} onClick={() => onFold(p)} className="grid size-6 shrink-0 place-items-center rounded-md hover:bg-on-surface/8">
              <Chevron open={open} />
            </button>
          ) : (
            <span className="w-6 shrink-0" />
          )}
          {container ? (
            <button type="button" onClick={() => onFold(p)} className={row}>{body}</button>
          ) : (
            <a href={hrefFor('notes', p.id)} aria-current={selected ? 'page' : undefined} className={row}>{body}</a>
          )}
          <RowActions page={p} />
        </div>
        {open && <Branch parent={p} depth={depth + 1} tree={tree} noteId={noteId} isOpen={isOpen} onFold={onFold} />}
      </div>
    );
  });
}

const scrollTo = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest' });

/** Cards beside each other that slide sideways, out to the edges of the pane. */
const STRIP = '-mx-5 flex gap-2.5 overflow-x-auto px-5 pb-2 [scrollbar-width:thin] [scrollbar-color:var(--color-tile)_transparent]';

/** A favorite: its icon beside its name, with where it lives underneath. */
function FavoriteCard({ page, tree }: { page: Page; tree: PageTree }) {
  const session = useSession();
  const tint = accent(tintOf(page));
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

/** A recent note as a small page: a strip in its notebook's color, its name and first words, and where and when. */
function PreviewCard({ page, line, tree }: { page: Page; line: string | undefined; tree: PageTree }) {
  const session = useSession();
  const now = useNow();
  const [notebook = page] = tree.path(page.id);
  const tint = accent(tintOf(notebook));
  return (
    <a href={hrefFor('notes', page.id)} onContextMenu={contextMenu(() => menuFor(session, page))} className="flex h-[132px] w-[196px] shrink-0 flex-col overflow-hidden rounded-[18px] bg-raised shadow-[0_1px_3px_#0003] hover:bg-card-hover">
      <span aria-hidden className="h-[5px] shrink-0" style={{ background: tint }} />
      <span className="flex min-h-0 flex-1 flex-col px-3.5 py-2.5">
        <span className="truncate text-sm font-semibold">{page.icon} {titleOf(page)}</span>
        <span className="mt-1 line-clamp-2 flex-1 text-[13px] leading-[18px] text-on-surface-variant">{line ?? 'Nothing typed'}</span>
        <span className="flex items-center gap-1.5 text-xs text-on-surface-variant">
          <span aria-hidden className="size-[7px] shrink-0 rounded-full" style={{ background: tint }} />
          <span className="truncate">{titleOf(notebook)} · {relativeTime(page.updatedAt, now)}</span>
        </span>
      </span>
    </a>
  );
}

function PageRow({ page, line, selected, tree }: { page: Page; line?: string | undefined; selected: boolean; tree: PageTree }) {
  const session = useSession();
  const now = useNow();
  const menu = () => menuFor(session, page);
  const container = isContainer(page);
  return (
    <div className="group relative flex items-center" onContextMenu={contextMenu(menu)}>
      <a href={hrefFor('notes', page.id)} aria-current={selected ? 'page' : undefined} className={rowClass(selected)}>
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
  return (
    <>
      <Bar title="Notes">
        <IconButton icon="import" label="Import notes" onClick={openImport} />
        <IconButton icon="plus" label="New note" onClick={() => newNote(session)} />
      </Bar>
      <Body narrow>
        {tree.roots.length === 0 && (
          <Empty
            icon="notebook" title="Start a notebook"
            action={<div className="flex flex-wrap justify-center gap-2"><Button kind="filled" onClick={newNotebook}>New notebook</Button><Button kind="soft" onClick={openImport}>Import notes</Button></div>}
          >
            Type, draw and add pictures on one page. You can bring notes from OneNote, Notion, Evernote, Keep or Markdown files.
          </Empty>
        )}
        {favorites.length > 0 && <Section title="Favorites" count={favorites.length} color={accent(2)}><div className={STRIP}>{favorites.map((p) => <FavoriteCard key={p.id} page={p} tree={tree} />)}</div></Section>}
        {recent.length > 0 && <Section title="Jump back in"><div className={STRIP}>{recent.map((p) => <PreviewCard key={p.id} page={p} line={lines.get(p.id)} tree={tree} />)}</div></Section>}
        {tree.roots.length > 0 && (
          <Section title="Notebooks" count={tree.roots.length} action={<TextButton icon="plus" onClick={newNotebook}>New notebook</TextButton>}>
            <div className="flex flex-col gap-2">
              {tree.roots.map((p) => (
                <div key={p.id}>
                  <NotebookRow page={p} tree={tree} open={isOpen(p)} onFold={() => onFold(p)} />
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
  const children = tree.children(page.id);
  const folders = children.filter(isContainer);
  const notes = children.filter((p) => !isContainer(p));
  // Notes inside a note show under it: where the open one is, or where the person unfolded them.
  const [unfolded, setUnfolded] = useState<ReadonlyMap<string, boolean>>(new Map());
  const way = new Set(noteId ? tree.path(noteId).map((p) => p.id) : []);
  const rows: { note: Page; depth: number; open: boolean | null }[] = [];
  const walk = (list: Page[], depth: number) =>
    list.forEach((note) => {
      const inner = tree.children(note.id);
      const open = inner.length === 0 || isContainer(note) ? null : (unfolded.get(note.id) ?? way.has(note.id));
      rows.push({ note, depth, open });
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
        <IconButton icon="more" label="Notebook actions" onClick={menuButton(() => menuFor(session, page))} />
        <IconButton icon="plus" label="New note" onClick={() => newNote(session, page.id)} />
      </Bar>
      <Body narrow>
        {children.length === 0 && (
          <Empty
            icon={page.parentId === null ? 'notebook' : 'folder'} title="Nothing in here yet"
            action={<div className="flex flex-wrap justify-center gap-2"><Button kind="filled" onClick={() => newNote(session, page.id)}>New note</Button><Button kind="soft" onClick={() => newFolder(page)}>New folder</Button></div>}
          />
        )}
        {folders.length > 0 && (
          <Section title="Folders" count={folders.length} color={accent(tintOf(page))} action={<TextButton icon="plus" onClick={() => newFolder(page)}>New folder</TextButton>}>
            <div className="-mx-2">
              {folders.map((p) => (
                <PageRow key={p.id} page={p} selected={false} tree={tree} />
              ))}
            </div>
          </Section>
        )}
        {notes.length > 0 && (
          <Section title="Notes" count={notes.length} color={accent(tintOf(page))}>
            <div className="-mx-2">
              {rows.map(({ note: p, depth, open }) => (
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
                  <div className="min-w-0 flex-1"><PageRow page={p} line={lines.get(p.id)} selected={p.id === noteId} tree={tree} /></div>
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
