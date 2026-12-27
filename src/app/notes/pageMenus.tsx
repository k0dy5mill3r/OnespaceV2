import { useState } from 'react';
import type { Page, PaperStyle } from '../../data/model';
import { toHtml, toPlainText } from '../../data/export/document';
import { exportNoteMarkdown, exportNoteWord, noteDoc } from '../../data/export/notes';
import { colorOf, createPage, duplicateNote, editPage, FOLDER_COLOR, folderHome, groupIntoFolder, isContainer, NOTEBOOK_COLOR, PAGE_COLORS, pageTree, quickNotebook, reorderPage, outermost, restorePage, titleOf, trashPage, trashPages } from '../../data/pages';
import type { Store } from '../../data/store';
import { getRoute, go } from '../router';
import { flushAll, useSession, type Session } from '../session';
import { run, show, toast, type MenuEntry } from '../ui/host';
import { Button, Drawer } from '../ui/overlays';
import { ColorInput, EmojiInput, Form, TextInput } from '../ui/parts';
import { drawing } from './drawing';
import { reviewFormatting } from './FormatReview';
import { customizeLook } from './IconColor';
import { chosenWith, clearSelection } from './organize';
import { pickPlaceFor } from './pickers';

/** The notebook or folder the Notes view is showing, if any. */
export function openContainer({ store }: Session): Page | undefined {
  const { view, id } = getRoute();
  const { path } = pageTree(store.get().pages);
  return view === 'notes' && id ? path(id).findLast(isContainer) : undefined;
}

/** Starts an empty note, where the person is or in Quick notes. */
export const newNote = (session: Session, parentId = openContainer(session)?.id): void =>
  run(async () => go('notes', await createPage(session.store, { parentId: parentId ?? (await quickNotebook(session.store)) })))();

/** The note that opens ready for handwriting, until it has. */
let toDraw: string | null = null;
export const opensDrawing = (id: string): boolean => toDraw === id;
export const drawingOpened = (): void => void (toDraw = null);
export const handwrite = (session: Session): void =>
  run(async () => {
    toDraw = await createPage(session.store, { parentId: await quickNotebook(session.store) });
    go('notes', toDraw);
  })();

// ---------- Name, icon and color

interface Look {
  title: string;
  icon: string;
  coverColor: number;
}

function LookForm({ heading, action, initial, save, close }: { heading: string; action: string; initial: Look; save: (look: Look) => Promise<unknown>; close: () => void }) {
  const [value, setValue] = useState(initial);
  const submit = run(async () => {
    await save({ ...value, title: value.title.trim() });
    close();
  });
  return (
    <Drawer title={heading} onClose={close} actions={<><Button onClick={close}>Cancel</Button><Button kind="filled" onClick={submit}>{action}</Button></>}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Form>
          <div className="grid grid-cols-[4rem_1fr] gap-3">
            <EmojiInput value={value.icon} onChange={(icon) => setValue({ ...value, icon })} />
            <TextInput label="Name" value={value.title} autoFocus onChange={(title) => setValue({ ...value, title })} />
          </div>
          <ColorInput value={value.coverColor} colors={PAGE_COLORS} onChange={(coverColor) => setValue({ ...value, coverColor })} />
        </Form>
      </form>
    </Drawer>
  );
}

function EditLook({ id, close }: { id: string; close: () => void }) {
  const { store } = useSession();
  const [page] = useState(() => store.get().pages.find((p) => p.id === id));
  if (!page) return null;
  return (
    <LookForm
      heading="Name, icon and color" action="Save" initial={{ title: page.title, icon: page.icon ?? '', coverColor: colorOf(page) }} close={close}
      save={(look) => editPage(store, id, { ...look, icon: look.icon === (page.icon ?? '') ? page.icon : look.icon || null })}
    />
  );
}
export const editLook = (page: Page): void =>
  run(async () => {
    // A title being typed saves first, so the form starts from it.
    await flushAll();
    show((close) => <EditLook id={page.id} close={close} />);
  })();

function NewContainer({ parent, close }: { parent: Page | null; close: () => void }) {
  const { store } = useSession();
  return (
    <LookForm
      heading={parent ? `New folder in ${titleOf(parent)}` : 'New notebook'} action={parent ? 'Add folder' : 'Add notebook'} close={close}
      initial={{ title: '', icon: '', coverColor: parent ? FOLDER_COLOR : NOTEBOOK_COLOR }}
      save={async (look) => void (await addContainer(store, parent, look))}
    />
  );
}
/** Adds a notebook (no parent) or a folder. The view stays where it is, and the new row shows up in the list. */
export const addContainer = (store: Store, parent: Page | null, { title, icon, coverColor }: { title: string; icon: string; coverColor: number }): Promise<string> =>
  createPage(store, { parentId: parent?.id ?? null, title, icon: icon || null, coverColor, folder: parent !== null });
export const newNotebook = (): void => show((close) => <NewContainer parent={null} close={close} />);
export const newFolder = (parent: Page): void => show((close) => <NewContainer parent={parent} close={close} />);

// ---------- Menus

const PAPER: [PaperStyle, string][] = [['BLANK', 'Blank paper'], ['RULED', 'Ruled paper'], ['GRID', 'Grid paper'], ['DOTS', 'Dotted paper']];

/** Moves a page to the trash. When what's open is in it, the main notes list shows instead, never the trash. */
export async function trashAndStay(store: Store, page: Page): Promise<void> {
  await flushAll();
  const { view, id } = getRoute();
  if (view === 'notes' && id !== null && pageTree(store.get().pages).path(id).some((p) => p.id === page.id)) go('notes');
  await trashPage(store, page.id);
  toast(`Moved ${titleOf(page)} to the trash`, () => restorePage(store, page));
}
export const trash = ({ store }: Session, page: Page) => run(() => trashAndStay(store, page));

/**
 * Moves the pages picked with Ctrl or Cmd and a click to the trash in one write, and lets go of them. Like one page,
 * it leaves the view where it is, unless what's open goes too: then the main notes list shows. Undo brings them all back.
 */
export async function trashPicked(store: Store, list: readonly Page[]): Promise<void> {
  const pages = store.get().pages;
  const roots = outermost(pages, list.filter((p) => p.projectId === null && p.trashedAt === null));
  if (roots.length === 0) return;
  await flushAll();
  const { view, id } = getRoute();
  if (view === 'notes' && id !== null && pageTree(pages).path(id).some((p) => roots.some((r) => r.id === p.id))) go('notes');
  await trashPages(store, roots.map((p) => p.id));
  clearSelection();
  toast(roots.length === 1 ? `Moved ${titleOf(roots[0]!)} to the trash` : `Moved ${roots.length} pages to the trash`, async () => {
    for (const r of roots) await restorePage(store, store.get().pages.find((p) => p.id === r.id) ?? r);
  });
}

/** The trash entry of a page's menu: the whole selection when the page is in it. */
function trashEntry(session: Session, page: Page): MenuEntry {
  const list = chosenWith(session.store.get().pages, page);
  return list.length > 1
    ? { label: `Delete selected (${list.length})`, icon: 'trash', danger: true, onSelect: run(() => trashPicked(session.store, list)) }
    : { label: 'Move to trash', icon: 'trash', danger: true, onSelect: trash(session, page) };
}

const arrange = ({ store }: Session, page: Page): MenuEntry[] => [
  { label: 'Move to', icon: 'move', onSelect: () => pickPlaceFor(page) },
  { label: 'Move up', icon: 'up', onSelect: run(() => reorderPage(store, page, -1)) },
  { label: 'Move down', icon: 'arrowDown', onSelect: run(() => reorderPage(store, page, 1)) },
];

const look = (page: Page): MenuEntry => ({ label: 'Rename', icon: 'edit', onSelect: () => editLook(page) });
const restyle = (page: Page): MenuEntry => ({ label: 'Change icon & color', icon: 'star', onSelect: () => customizeLook(page) });
const favorite = ({ store }: Session, page: Page): MenuEntry => ({
  label: page.isFavorite ? 'Remove from favorites' : 'Add to favorites', icon: 'star', onSelect: run(() => editPage(store, page.id, { isFavorite: !page.isFavorite })),
});

/** `pdf` is only there for the open note: a PDF is made from the page on the screen. */
export function noteMenu(session: Session, page: Page, pdf?: () => void): MenuEntry[] {
  const { store, platform } = session;
  // A project's own note stays with its project.
  const own = page.projectId !== null;
  const duplicate = run(async () => {
    await flushAll();
    go('notes', await duplicateNote(store, page));
  });
  const copyText = run(async () => {
    await flushAll();
    const doc = await noteDoc(store, platform, drawing, store.get().pages.find((p) => p.id === page.id) ?? page, null);
    const as = (type: string, text: string) => ({ [type]: new Blob([text], { type }) });
    // Apps that take styled text read the first, and others the second.
    await navigator.clipboard.write([new ClipboardItem({ ...as('text/html', toHtml(doc)), ...as('text/plain', toPlainText(doc)) })]);
    toast('Copied. Paste it into another app.');
  });
  const save = (make: typeof exportNoteWord) =>
    run(async () => {
      await flushAll();
      if ((await make(store, platform, drawing, store.get().pages.find((p) => p.id === page.id) ?? page)) && platform.kind !== 'capacitor') toast('Saved');
    });
  return [
    look(page),
    restyle(page),
    ...(own ? [] : [{ label: 'New page inside', icon: 'plus' as const, onSelect: () => newNote(session, page.id) }, groupEntry(session, page), favorite(session, page), ...arrange(session, page), { label: 'Duplicate', icon: 'copy' as const, onSelect: duplicate }]),
    { label: 'Copy with formatting', icon: 'text', onSelect: copyText },
    { label: 'Check formatting', icon: 'bulb', onSelect: () => reviewFormatting([page.id]) },
    '-',
    ...(pdf ? [{ label: 'PDF', icon: 'share' as const, onSelect: pdf }] : []),
    { label: 'Word document', icon: 'share', onSelect: save(exportNoteWord) },
    { label: 'Markdown', icon: 'share', onSelect: save(exportNoteMarkdown) },
    '-',
    ...PAPER.map(([paper, label]): MenuEntry => ({ label, checked: page.paper === paper, onSelect: run(() => editPage(store, page.id, { paper })) })),
    !own && '-',
    !own && trashEntry(session, page),
  ];
}

/** Makes a folder where `anchor` is with it and the other pages inside, then asks for the folder's name. */
export const groupAndName = ({ store }: Session, anchor: Page, list: readonly Page[]): void =>
  run(async () => {
    const id = await groupIntoFolder(store, anchor, list);
    clearSelection();
    const folder = store.get().pages.find((p) => p.id === id);
    if (folder) editLook(folder);
  })();

/** On any page that can be in a folder: the selection when the page is in it, else the page alone. */
function groupEntry(session: Session, page: Page): MenuEntry {
  const { pages } = session.store.get();
  if (page.projectId !== null || !folderHome(pages, page)) return false;
  const list = chosenWith(pages, page);
  return { label: `New folder with selected (${list.length})`, icon: 'folder', onSelect: () => groupAndName(session, page, list) };
}

const containerMenu = (session: Session, page: Page): MenuEntry[] => [
  { label: 'New note', icon: 'note', onSelect: () => newNote(session, page.id) },
  { label: 'New folder', icon: 'folder', onSelect: () => newFolder(page) },
  '-',
  look(page),
  restyle(page),
  favorite(session, page),
  ...arrange(session, page),
  groupEntry(session, page),
  { label: 'Check formatting', icon: 'bulb', onSelect: () => reviewFormatting([page.id]) },
  '-',
  trashEntry(session, page),
];

export const menuFor = (session: Session, page: Page): MenuEntry[] => (isContainer(page) ? containerMenu(session, page) : noteMenu(session, page));
