import { readdirSync, readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openData } from '../data';
import { startBackups } from '../data/autobackup';
import { isPast } from '../data/countdowns';
import { addDays, startOfDay } from '../data/dates';
import { loadDevice } from '../data/device';
import { startMirror } from '../data/export/mirror';
import { newBlock, setPart, styled } from '../data/notes/content';
import { numberAt, openNote } from '../data/notes/editor';
import { encodeInk } from '../data/notes/ink';
import { encodeItems } from '../data/notes/items';
import { createPage, customColor, editPage, isContainer, pageTree, titleOf } from '../data/pages';
import { draftProject, saveProject } from '../data/projects';
import { draftReminder, quickAdd, saveReminder } from '../data/reminders';
import { restoreBackup } from '../data/restore';
import { startStore } from '../data/startup';
import { insert } from '../data/store';
import { startSync } from '../data/sync/service';
import { draftTask } from '../data/upkeep';
import type { Platform } from '../platform';
import { createWebPlatform } from '../platform/web';
import { setFullNote, sizeFor, toggleNav } from './layout';
import { BlockRow, type BlockActions } from './notes/BlockRow';
import { DEFAULT_TOOLS, InkLayer } from './notes/ink';
import { NoteItems } from './notes/NoteItems';
import { addContainer, menuFor, trashAndStay, trashPicked } from './notes/pageMenus';
import { organizeState, toggleSelected } from './notes/organize';
import { PlatformContext } from './PlatformContext';
import { hrefFor, VIEW_IDS, type Route } from './router';
import { SessionContext, type Session } from './session';
import { Shell } from './Shell';

// There's no browser here: views are drawn to text, with the little they ask a window for.
const view = vi.hoisted(() => {
  const target = Object.assign(new EventTarget(), { innerWidth: 1280, matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) });
  Object.assign(globalThis, { window: target, location: { hash: '' }, matchMedia: target.matchMedia });
  Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null, setItem: () => undefined }, configurable: true });
  return target;
});
// Whatever IDs this copy is built with.
vi.mock('../data/sync/clients', () => ({ CLIENTS: { onedrive: '', google: { desktop: { id: '', secret: '' }, ios: '' } } }));
// Measures text on a canvas as soon as it loads.
vi.mock('./notes/pdf', () => ({ savePdf: async () => undefined }));
// Outside a browser React wants a second way to read each store, which is the same one.
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useSyncExternalStore: <T,>(subscribe: (l: () => void) => () => void, get: () => T) => react.useSyncExternalStore(subscribe, get, get) };
});

const WIDTHS = [375, 800, 1280, 3440];
const NAVIGATION = { phone: 'class="tabs ', tablet: 'w-18 ', desktop: 'w-62 ', wide: 'w-62 ' };

const noop = () => undefined;
const problem = (error: unknown) => { throw error; };
let closing: (() => unknown)[] = [];
beforeEach(() => void vi.spyOn(console, 'error'));
afterEach(async () => {
  for (const close of closing) await close();
  closing = [];
  // React reports bad markup, repeated keys and the like this way.
  expect(vi.mocked(console.error).mock.calls).toEqual([]);
  vi.restoreAllMocks();
});

async function open(platform: Platform): Promise<Session> {
  const { settings } = await openData(platform);
  const store = await startStore(platform);
  const device = await loadDevice(platform.files);
  const flush = async () => undefined;
  const sync = await startSync(store, platform, device, { flush, canApply: () => true, onProblem: problem });
  const backups = startBackups(platform, device, { version: '2', deviceName: () => 'Test', flush, exclusively: sync.exclusively, onProblem: problem });
  const markdown = startMirror(store, platform, device, { draw: { ink: async () => null, picture: async () => null }, flush });
  closing.push(backups.stop, sync.stop, markdown.stop);
  return { platform, store, settings, device, sync, backups, markdown, theme: 'SYSTEM', search: noop, syncAlerts: noop, setTheme: noop, onRestored: async () => undefined };
}

const inSession = (session: Session, node: React.ReactNode) => {
  const html = renderToStaticMarkup(<PlatformContext value={session.platform}><SessionContext value={session}>{node}</SessionContext></PlatformContext>);
  const tags = html.match(/<[^>]*>/g)!.join('').replace(/ (?:value|data-text|title|aria-label|alt|placeholder)="[^"]*"/g, '');
  expect(tags).not.toMatch(/NaN|undefined|\[object|Infinity/);
  return html;
};
function draw(session: Session, to: Route['view'], id: string | null = null, width = 1280): string {
  view.innerWidth = width;
  location.hash = hrefFor(to, id);
  view.dispatchEvent(new Event('hashchange'));
  return inSession(session, <Shell />);
}
const escaped = (text: string) => renderToStaticMarkup(<>{text}</>);
const shows = (html: string, texts: string[]) => expect(texts.filter((t) => t.trim() && !html.includes(escaped(t)))).toEqual([]);

/** Opens every view at every width, then everything in it. */
async function drawEverything(session: Session) {
  const data = session.store.get();
  const now = Date.now();
  for (const width of WIDTHS) {
    const size = sizeFor(width);
    for (const v of [...VIEW_IDS, 'settings'] as const) {
      const html = draw(session, v, null, width);
      expect(html).toContain(NAVIGATION[size]);
      expect(html.includes('aria-label="Side panel"')).toBe(size === 'wide' && v !== 'settings');
    }
    shows(draw(session, 'projects', null, width), data.projects.filter((p) => p.status !== 'DONE').map((p) => p.title));
    shows(draw(session, 'countdowns', null, width), data.countdowns.filter((c) => !isPast(c, now)).map((c) => c.title));
    shows(draw(session, 'upkeep', null, width), data.assets.map((a) => a.name));
    shows(draw(session, 'notes', null, width), pageTree(data.pages).roots.map(titleOf));
    // A project's tasks without a date are in the project. Nothing else may go missing.
    shows(draw(session, 'reminders', null, width), data.reminders.filter((r) => (r.dueAt !== null || !data.projects.some((p) => p.id === r.projectId)) && r.completedAt === null && r.parentId === null).map((r) => r.title));
  }
  shows(draw(session, 'reminders', 'done'), data.reminders.filter((r) => r.completedAt !== null && r.parentId === null).map((r) => r.title));
  for (const p of data.projects) shows(draw(session, 'projects', p.id), [p.title, ...data.reminders.filter((r) => r.projectId === p.id && r.completedAt === null && r.parentId === null).map((r) => r.title)]);
  for (const a of data.assets) shows(draw(session, 'upkeep', a.id), [a.name]);
  for (const c of data.countdowns) shows(draw(session, 'countdowns', c.id), [c.title]);
  for (const l of data.reminder_lists) shows(draw(session, 'reminders', l.id), [l.title, ...data.reminders.filter((r) => r.listId === l.id && r.completedAt === null && r.parentId === null).map((r) => r.title)]);
  for (const r of data.reminders) shows(draw(session, 'reminders', r.id), [r.title]);
  for (const p of data.pages.filter((x) => x.trashedAt === null && x.projectId === null)) shows(draw(session, 'notes', p.id), [titleOf(p)]);
  draw(session, 'notes', 'trash');
  for (const day of data.reminders.flatMap((r) => r.dueAt ?? [])) draw(session, 'calendar', new Date(day).toISOString().slice(0, 10));
}

/** The inside of every note, which the app only shows once it has loaded. */
async function drawNotes(session: Session) {
  const { store, platform } = session;
  const counts = { notes: 0, blocks: 0, strokes: 0, items: 0 };
  for (const page of store.get().pages.filter((p) => !isContainer(p))) {
    const editor = await openNote(store, platform, page.id, problem);
    const { blocks, strokes, items } = editor.get();
    expect([strokes, items]).not.toContain(null);
    const html = inSession(
      session,
      <>
        {blocks.map((b, i) => (
          <BlockRow
            key={b.id} editor={editor} block={b} actions={{} as BlockActions} number={b.type === 'NUMBERED' ? numberAt(blocks, i) : 0} alone={false}
            child={store.get().pages.find((p) => p.id === b.childPageId)}
          />
        ))}
        <NoteItems editor={editor} items={items!} locked={false} onPutInText={noop} />
        <InkLayer page={{ current: null }} scroller={{ current: null }} editor={editor} strokes={strokes!} tools={DEFAULT_TOOLS} active={false} finger dark={false} selected={new Set()} setSelected={noop} />
      </>,
    );
    shows(html, blocks.filter((b) => b.type === 'PARAGRAPH').map((b) => b.text));
    expect(html.match(/<path d="M[^"]+" fill=/g)?.length ?? 0).toBe(strokes!.filter((s) => s.points.length >= 3).length);
    await editor.close();
    counts.notes++;
    counts.blocks += blocks.length;
    counts.strokes += strokes!.length;
    counts.items += items!.length;
  }
  return counts;
}

describe('every view', () => {
  it('draws with nothing in it', async () => {
    const platform = await createWebPlatform();
    await drawEverything(await open(platform));
  });

  it('keeps to-dos without a date in Reminders, and has no To-Do view', async () => {
    const session = await open(await createWebPlatform());
    const [list] = session.store.get().reminder_lists;
    await quickAdd(session.store, 'Buy milk', { listId: list?.id ?? null });
    for (const width of WIDTHS) {
      const html = draw(session, 'reminders', null, width);
      shows(html, ['Buy milk', 'No date']);
      expect(html).not.toContain('To-Do');
    }
  });

  it('leaves reminders out of the calendar', async () => {
    const session = await open(await createWebPlatform());
    await quickAdd(session.store, 'Call Sam today');
    shows(draw(session, 'reminders'), ['Call Sam']);
    for (const width of WIDTHS) {
      const html = draw(session, 'calendar', null, width);
      shows(html, ['Add an event']);
      expect(html).not.toContain('Call Sam');
    }
  });

  it('stays on the notes list after adding a notebook or folder and after trashing a note', async () => {
    const session = await open(await createWebPlatform());
    draw(session, 'notes');
    const book = await addContainer(session.store, null, { title: 'Garage', icon: '', coverColor: 2 });
    const folder = await addContainer(session.store, session.store.get().pages.find((p) => p.id === book)!, { title: 'Tools', icon: '', coverColor: 2 });
    expect(location.hash).toBe(hrefFor('notes'));
    expect(draw(session, 'notes')).toContain('Garage');
    expect(session.store.get().pages.find((p) => p.id === folder)).toMatchObject({ parentId: book, isFolder: true });
    // Trashing the open note shows the main list, not the trash.
    const note = await createPage(session.store, { parentId: folder, title: 'Drill' });
    draw(session, 'notes', note);
    await trashAndStay(session.store, session.store.get().pages.find((p) => p.id === note)!);
    expect(location.hash).toBe(hrefFor('notes'));
    // Trashing one that isn't open leaves the view as it is.
    const other = await createPage(session.store, { parentId: book, title: 'Saw' });
    draw(session, 'notes', book);
    await trashAndStay(session.store, session.store.get().pages.find((p) => p.id === other)!);
    expect(location.hash).toBe(hrefFor('notes', book));
  });

  it('trashes every picked note at once, lets go of them, and stays on the notes list', async () => {
    const session = await open(await createWebPlatform());
    const { store } = session;
    const book = await createPage(store, { parentId: null, title: 'Garage' });
    const [a, b, c, keep] = await Promise.all(['Drill', 'Saw', 'Sander', 'Keep'].map((title) => createPage(store, { parentId: book, title })));
    const inside = await createPage(store, { parentId: a!, title: 'Bits' });
    draw(session, 'notes', b);
    const page = (id: string) => store.get().pages.find((p) => p.id === id)!;
    for (const id of [a!, b!, c!]) toggleSelected(store.get().pages, id, null);
    const trash = menuFor(session, page(c!)).find((e) => e && e !== '-' && e.label.startsWith('Delete selected'));
    expect(trash && trash !== '-' && trash.label).toBe('Delete selected (3)');
    const write = vi.spyOn(store, 'write');
    await trashPicked(store, [page(a!), page(inside), page(b!), page(c!)]);
    expect(write).toHaveBeenCalledTimes(1);
    expect([a, b, c, inside].map((id) => page(id!).trashedAt !== null)).toEqual([true, true, true, true]);
    expect(page(keep!).trashedAt).toBeNull();
    expect(organizeState().selected.size).toBe(0);
    // The open note went with them: the main list shows, not the trash.
    expect(location.hash).toBe(hrefFor('notes'));
  });

  it('shows the tree with one icon per row, counts and guides, the breadcrumb, and countdowns as tiles', async () => {
    const session = await open(await createWebPlatform());
    const { store } = session;
    const book = await createPage(store, { parentId: null, title: 'Abundant Life' });
    const folder = await createPage(store, { parentId: book, title: 'Archive Projects', folder: true });
    const note = await createPage(store, { parentId: folder, title: 'Project - Sound Clean Up' });
    await editPage(store, folder, { coverColor: customColor('#123456') });
    await editPage(store, book, { coverColor: 9 });
    const html = draw(session, 'notes', note);
    shows(html, ['Abundant Life', 'Archive Projects', 'Project - Sound Clean Up', '🎛️', '🚀', 'Change icon & color of Archive Projects']);
    // The notebook's journal is drawn in the same color as its bar.
    expect(html).not.toContain('📓');
    expect(html).toContain('stop-color:color-mix(in srgb, var(--color-accent-9) 50%, white)');
    expect(html).toContain('aria-label="1 note"');
    expect(html).toContain('#123456');
    expect(html).toContain('var(--color-accent-9)');
    expect(html).toMatch(/aria-current="page"[^>]*>Project - Sound Clean Up</);
    await store.write([insert('countdowns', { id: 'soon', title: 'Dune part 3', emoji: '🎬', colorIndex: 4, targetAt: addDays(startOfDay(Date.now()), 1), allDay: true, repeat: 'NONE', notes: '', remindMinutesBefore: null, pinned: false, createdAt: 0, holiday: null })]);
    const tiles = draw(session, 'countdowns');
    shows(tiles, ['Dune part 3', 'Tomorrow']);
    expect(tiles).toContain('#6366F1');
    expect(tiles).toContain('h-[68px]');
  });

  it('gives an open note the whole window in full screen, except on phones', async () => {
    const session = await open(await createWebPlatform());
    const book = await createPage(session.store, { parentId: null, title: 'Church' });
    const note = await createPage(session.store, { parentId: book, title: 'Sermon' });
    for (const width of WIDTHS) {
      const nav = NAVIGATION[sizeFor(width)];
      const usual = draw(session, 'notes', note, width);
      expect(usual).toContain(nav);
      setFullNote(true);
      const full = draw(session, 'notes', note, width);
      if (sizeFor(width) === 'phone') {
        expect(full).toBe(usual);
        setFullNote(false);
        continue;
      }
      expect(usual).toContain('aria-label="Full screen"');
      expect(full).toContain('aria-label="Exit full screen"');
      expect(full).toMatch(/aria-current="page"[^>]*>Sermon</);
      for (const other of [nav, 'aria-label="Resize the list"', 'aria-label="Side panel"']) expect(full).not.toContain(other);
      toggleNav();
      expect(draw(session, 'notes', note, width)).toBe(usual);
    }
  });

  it('lists a favorite notebook once', async () => {
    const session = await open(await createWebPlatform());
    const book = await createPage(session.store, { parentId: null, title: 'Quick notes', icon: '⚡' });
    const note = await createPage(session.store, { parentId: book, title: 'Plans' });
    await editPage(session.store, book, { isFavorite: true });
    const links = () => draw(session, 'notes').split(`data-page="${book}"`).length - 1;
    expect(links()).toBe(1);
    expect(draw(session, 'notes')).not.toContain('Favorites');
    await editPage(session.store, note, { isFavorite: true });
    expect(links()).toBe(1);
    expect(draw(session, 'notes')).toContain('Favorites');
  });

  it('draws cloud storage: connected, ready and not set up', async () => {
    const request = async () => { throw new Error('No internet.'); };
    const platform = await createWebPlatform();
    const session = await open({ ...platform, os: 'android', cloud: { signIn: async () => null, request, googleToken: async () => null } });
    shows(draw(session, 'settings'), ['Google Drive', 'Sign in with the same account on each device.', 'Connect', 'OneDrive', 'built without a client ID']);
    await session.device.set({ clouds: [{ service: 'onedrive', account: 'me@example.com', refreshToken: 'secret' }] });
    for (const width of WIDTHS) {
      const html = draw(session, 'settings', null, width);
      shows(html, ['me@example.com · Not synced yet', 'OneDrive actions', 'Sync now']);
      expect(html).not.toContain('secret');
    }
    await session.sync.syncNow();
    shows(draw(session, 'settings'), ['No internet.']);
  });

  it('draws a little of everything, missing values included', async () => {
    const platform = await createWebPlatform();
    const session = await open(platform);
    const { store } = session;
    const today = startOfDay(Date.now());
    const book = await createPage(store, { parentId: null, title: 'Book & <more>' });
    const note = await createPage(store, { parentId: book, title: 'Plans' }, (id) =>
      (['PARAGRAPH', 'H1', 'H2', 'H3', 'BULLET', 'NUMBERED', 'TODO', 'QUOTE', 'CALLOUT', 'CODE', 'DIVIDER', 'LINK', 'IMAGE', 'PAGE'] as const).map((type, i) =>
        newBlock(id, i, { type, text: type === 'LINK' ? 'https://example.com/a' : type === 'IMAGE' ? 'gone.jpg' : `${type} "text"` }),
      ),
    );
    await store.write([insert('blocks', newBlock(note, 20, { ...styled('TOGGLE', true), text: 'Fold' })), insert('blocks', newBlock(note, 21, { indent: 1, text: 'Inside the fold' }))]);
    await createPage(store, { parentId: note, title: 'Sub-page' });
    await createPage(store, { parentId: book, title: '' });
    const stroke = { color: 0xff1d1d24, width: 2, points: [1, 2, 0.5, 30, 40, 0.9, 60, 20, 0.1] };
    await store.write([
      setPart(note, 'ink', encodeInk([{ id: '1', tool: 'PEN', ...stroke }, { id: '2', tool: 'HIGHLIGHTER', ...stroke }, { id: '3', tool: 'PEN', ...stroke, points: [5, 5, 1] }, { id: '4', tool: 'PEN', ...stroke, points: [5, 5, 1, 5, 5, 1] }])),
      setPart(note, 'items', encodeItems([{ id: 'a', kind: 'TEXT', x: 1, y: 2, w: 100, h: 0, text: 'Box', file: '' }, { id: 'b', kind: 'IMAGE', x: 1, y: 2, w: 0, h: 0, text: '', file: 'gone.jpg' }])),
      insert('countdowns', { id: 'c1', title: 'Trip', emoji: '', colorIndex: 99, targetAt: addDays(today, 30), allDay: true, repeat: 'NONE', notes: '', remindMinutesBefore: null, pinned: true, createdAt: 0, holiday: null }),
      insert('countdowns', { id: 'c2', title: 'Long ago', emoji: '🎉', colorIndex: 0, targetAt: 0, allDay: false, repeat: 'NONE', notes: '', remindMinutesBefore: 5, pinned: false, createdAt: 0, holiday: 'no-such-day' }),
      insert('assets', {
        id: 'car', name: 'Car', category: 'VEHICLE', location: '', brand: '', model: '', serial: '', purchasedAt: null, warrantyUntil: null, notes: '', createdAt: 0, year: null, plate: '', odometer: null, odometerAt: null,
      }),
      insert('upkeep_tasks', { ...draftTask(null), id: 't1', title: 'Change filter', startAt: addDays(today, -3) }),
      insert('upkeep_tasks', { ...draftTask(null), id: 't2', assetId: 'car', title: 'Oil', intervalDistance: 5000 }),
      insert('upkeep_logs', { id: 'l1', assetId: null, taskId: null, title: 'Fixed', kind: 'REPAIR', doneAt: today, costCents: null, provider: '', notes: '', mileage: null }),
    ]);
    await saveProject(store, { ...draftProject(store), title: 'Deck', budgetCents: 0 });
    await saveProject(store, { ...draftProject(store), title: 'Shed', budgetCents: 10_000, status: 'DONE' });
    const parent = (await quickAdd(store, 'Call home tomorrow 5pm'))!;
    await quickAdd(store, 'Step', { parentId: parent.id });
    await saveReminder(store, draftReminder(store, { title: 'Late', dueAt: addDays(today, -400), repeat: 'MONTHLY', listId: null }));
    await drawEverything(session);
    expect(await drawNotes(session)).toMatchObject({ strokes: 4, items: 2 });
  });

  // ONESPACE_BACKUPS is a folder of backups from the Kotlin app. They are only read.
  const folder = process.env.ONESPACE_BACKUPS;
  it.skipIf(!folder).each(folder ? readdirSync(folder).filter((f) => f.endsWith('.zip')) : ['(none)'])('draws everything in the real %s', { timeout: 300_000 }, async (name) => {
    const platform = await createWebPlatform();
    await openData(platform);
    await platform.files.write('in.zip', readFileSync(`${folder}/${name}`));
    await restoreBackup(platform, 'in.zip');
    await platform.files.remove('in.zip');
    const session = await open(platform);
    await drawEverything(session);
    // Nothing is left out: what was drawn is what the database holds.
    const [stored] = await platform.db.query("SELECT count(*) AS notes, sum((length(ink) - length(replace(ink, '\"points\"', ''))) / 8) AS strokes FROM pages WHERE projectId IS NOT NULL OR (parentId IS NOT NULL AND NOT isFolder)");
    expect(await drawNotes(session)).toMatchObject(stored!);
  });
});
