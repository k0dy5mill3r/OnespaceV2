import { beforeEach, describe, expect, it } from 'vitest';
import type { Platform } from '../platform';
import { createWebPlatform } from '../platform/web';
import { openData } from '.';
import { upcomingAlerts } from './alerts';
import { addDays, startOfDay } from './dates';
import { parseEnex, parseHtml } from './import/html';
import { cleanImportedTitle, parseMarkdown } from './import/markdown';
import { IMPORT_DIR, importLabel, importNotes, parseKeep, readSources, resolvePath } from './import/notes';
import { newBlock, readBlocks, readPart, setPart } from './notes/content';
import { openNote } from './notes/editor';
import { canMove, createPage, deleteForever, duplicateNote, movePage, pageTree, restorePage, tidyContainers, trashedPages, trashPage } from './pages';
import { deleteProject, draftProject, ensureNote, saveProject } from './projects';
import { completeReminder, deleteList, deleteReminder, draftReminder, quickAdd, saveReminder } from './reminders';
import { searchNotes } from './search';
import { startStore } from './startup';
import { insert, type Store } from './store';
import { completeTask, draftTask } from './upkeep';

let platform: Platform;
let store: Store;
const page = (id: string) => store.get().pages.find((p) => p.id === id)!;

beforeEach(async () => {
  platform = await createWebPlatform();
  await openData(platform);
  store = await startStore(platform);
});

describe('pages', () => {
  it('keeps notes inside notes, also after a start', async () => {
    const book = await createPage(store, { parentId: null, title: 'Home' });
    const [trip, packing] = [await createPage(store, { parentId: book, title: 'Trip' }), await createPage(store, { parentId: book, title: 'Packing' })];
    const folder = await createPage(store, { parentId: book, title: 'Old', folder: true });
    const open = await openNote(store, platform, trip, (e) => { throw e; });
    open.type(open.get().blocks[0]!.id, 'Not saved yet', 13);
    expect([canMove(store.get().pages, page(packing), trip), canMove(store.get().pages, page(folder), trip)]).toEqual([true, false]);
    await movePage(store, page(packing), trip);
    expect(canMove(store.get().pages, page(trip), packing)).toBe(false);
    await open.flush();
    expect(open.get().blocks.map((b) => [b.type, b.text, b.childPageId])).toEqual([['PARAGRAPH', 'Not saved yet', null], ['PAGE', '', packing]]);
    await open.close();
    expect(await tidyContainers(store)).toBe(0);
    expect(page(trip).isFolder).toBe(false);
    const tree = pageTree(store.get().pages);
    expect([tree.notesIn(book), tree.path(packing).map((p) => p.title)]).toEqual([2, ['Home', 'Trip', 'Packing']]);
    await movePage(store, page(packing), book);
    expect((await readBlocks(store.db, trip)).map((b) => b.type)).toEqual(['PARAGRAPH']);
  });

  it('marks pages that only hold pages as folders', async () => {
    const book = await createPage(store, { parentId: null, title: 'Home' });
    const old = await createPage(store, { parentId: book, title: 'Old folder' }, () => []);
    await createPage(store, { parentId: old, title: 'Inside' });
    await tidyContainers(store);
    expect(page(old).isFolder).toBe(true);
  });

  it('only lets notebooks and folders hold folders', async () => {
    const book = await createPage(store, { parentId: null, title: 'Home' });
    const folder = await createPage(store, { parentId: book, title: 'Kitchen', folder: true });
    const inner = await createPage(store, { parentId: folder, title: 'Sink', folder: true });
    const note = await createPage(store, { parentId: folder, title: 'Paint' });
    const { pages } = store.get();
    expect([null, note, inner, book].map((to) => canMove(pages, page(note), to))).toEqual([false, false, true, true]);
    expect(canMove(pages, page(folder), inner)).toBe(false);
    expect(await movePage(store, page(folder), null)).toBe(true);
    expect(page(folder).isFolder).toBe(false);
    const tree = pageTree(store.get().pages);
    expect(tree.roots.map((p) => p.title)).toEqual(['Home', 'Kitchen']);
    expect(tree.path(note).map((p) => p.title)).toEqual(['Kitchen', 'Paint']);
    expect((await readBlocks(store.db, book)).length).toBe(0);
  });

  it('trashes, restores and deletes with everything inside', async () => {
    await platform.files.write('files/note_images/a.jpg', new Uint8Array(3));
    const book = await createPage(store, { parentId: null, title: 'Home' });
    const note = await createPage(store, { parentId: book, title: 'Paint' }, (id) => [newBlock(id, 1, { type: 'IMAGE', text: 'a.jpg' })]);
    const copy = await duplicateNote(store, page(note));
    await trashPage(store, note);
    await trashPage(store, book);
    expect(trashedPages(store.get().pages).map((p) => p.id)).toEqual([book]);
    await restorePage(store, page(note));
    expect(pageTree(store.get().pages).path(note).map((p) => p.title)).toEqual(['Quick notes', 'Paint']);
    await deleteForever(store, platform, [page(book)]);
    expect(store.get().pages.some((p) => p.id === copy)).toBe(false);
    expect(await platform.files.list('files/note_images')).toEqual(['a.jpg']);
    await deleteForever(store, platform, [page(note)]);
    expect(await platform.files.list('files/note_images')).toEqual([]);
  });

  it('moves writing on a notebook into a note, once', async () => {
    const book = await createPage(store, { parentId: null, title: 'Old' });
    const ink = '{"strokes":[{"id":1,"tool":"PEN","color":1,"width":1,"points":[1,1,1]}]}';
    await store.write([insert('blocks', newBlock(book, 1, { text: 'Hello' })), setPart(book, 'ink', ink)]);
    expect(await tidyContainers(store)).toBe(1);
    expect(await tidyContainers(store)).toBe(0);
    const [note] = pageTree(store.get().pages).children(book);
    expect(note!.title).toBe('Old');
    expect((await readBlocks(store.db, note!.id)).map((b) => b.text)).toEqual(['Hello']);
    expect([await readPart(store.db, note!.id, 'ink'), await readPart(store.db, book, 'ink')]).toEqual([ink, '']);
  });

  it('finds notes by title and text', async () => {
    const book = await createPage(store, { parentId: null, title: 'Home' });
    await createPage(store, { parentId: book, title: 'Paint' }, (id) => [newBlock(id, 1, { text: 'Use 50% gloss in the kitchen' })]);
    await createPage(store, { parentId: book, title: 'Kitchen gloss' });
    expect((await searchNotes(store, 'gloss kitchen')).map((h) => h.page.title)).toEqual(['Kitchen gloss', 'Paint']);
    expect((await searchNotes(store, '50%')).map((h) => h.line)).toEqual(['Use 50% gloss in the kitchen']);
    expect(await searchNotes(store, '%')).toHaveLength(1);
  });
});

describe('reminders', () => {
  it('starts with lists, and undo brings back a deleted one whole', async () => {
    const [list] = store.get().reminder_lists;
    expect(store.get().reminder_lists.map((l) => l.title)).toEqual(['Reminders', 'Home', 'Groceries']);
    const r = (await quickAdd(store, 'Paint fence', { listId: list!.id }))!;
    await saveReminder(store, draftReminder(store, { title: 'Sand', parentId: r.id }));
    await store.write([insert('reminder_photos', { id: 'p', reminderId: r.id, file: 'x.jpg', aspect: 1, createdAt: 1 })]);
    const before = store.get();
    const undo = await deleteList(store, list!);
    expect([store.get().reminders.length, store.get().reminder_photos.length]).toEqual([0, 0]);
    await undo();
    expect(store.get()).toEqual(before);
    await (await deleteReminder(store, r))();
    expect(store.get().reminders.map((x) => x.title).sort()).toEqual(['Paint fence', 'Sand']);
  });

  it('moves a repeating one on and starts its checklist over', async () => {
    const today = startOfDay(Date.now());
    const r = draftReminder(store, { title: 'Bins', dueAt: addDays(today, -15), repeat: 'WEEKLY' });
    await saveReminder(store, r);
    await saveReminder(store, draftReminder(store, { title: 'Glass', parentId: r.id, completedAt: 5 }));
    const { undo, movedTo } = await completeReminder(store, r);
    expect(movedTo).toBe(addDays(today, 6));
    expect(store.get().reminders.map((x) => x.completedAt)).toEqual([null, null]);
    await undo();
    expect(store.get().reminders.find((x) => x.parentId)!.completedAt).toBe(5);
  });

  it('checks off the open subtasks with their reminder, and undoes both', async () => {
    const r = draftReminder(store, { title: 'Paint' });
    await saveReminder(store, r);
    await saveReminder(store, draftReminder(store, { title: 'Sand', parentId: r.id }));
    await saveReminder(store, draftReminder(store, { title: 'Prime', parentId: r.id, completedAt: 5 }));
    await saveReminder(store, draftReminder(store, { title: 'Other' }));
    const before = store.get().reminders;
    const { undo, movedTo } = await completeReminder(store, r, 1000);
    expect(movedTo).toBeNull();
    const by = (title: string) => store.get().reminders.find((x) => x.title === title)!;
    expect(['Paint', 'Sand', 'Prime', 'Other'].map((t) => by(t).completedAt)).toEqual([1000, 1000, 5, null]);
    expect(by('Sand').updatedAt).toBe(1000);
    await undo();
    expect(store.get().reminders).toEqual(before);
  });

  it('plans alerts for what is still ahead', async () => {
    const tomorrow = addDays(startOfDay(Date.now()), 1);
    await saveReminder(store, draftReminder(store, { title: 'Call', dueAt: tomorrow }));
    await saveReminder(store, draftReminder(store, { title: 'Past', dueAt: addDays(tomorrow, -3) }));
    const task = { ...draftTask(null), title: 'Filter', startAt: addDays(tomorrow, 2) };
    await store.write([insert('upkeep_tasks', task)]);
    const alerts = upcomingAlerts(store.get());
    expect(alerts.map((a) => [a.title, a.at.getHours()])).toEqual([['Call', 9], ['Upkeep due: Filter', 9]]);
    await (await completeTask(store, task))();
    expect(store.get().upkeep_tasks[0]).toEqual(task);
    expect(store.get().upkeep_logs).toEqual([]);
  });
});

describe('projects', () => {
  it('keeps its own note, takes in old ideas, and trashes the note with the project', async () => {
    const project = { ...draftProject(store), title: 'Deck' };
    await saveProject(store, project);
    await store.write([
      { sql: "INSERT INTO project_ideas (id, projectId, kind, text, url, aspect, createdAt) VALUES ('i', ?, 'LINK', 'Nice one', 'https://a.com', 1, 1)", params: [project.id] },
    ]);
    const id = await ensureNote(store, platform, project);
    expect((await readBlocks(store.db, id)).map((b) => b.text)).toEqual(['Ideas', '', 'Notes', '', 'https://a.com', 'Nice one', '']);
    expect(await ensureNote(store, platform, store.get().projects[0]!)).toBe(id);
    expect(pageTree(store.get().pages).byId.has(id)).toBe(false);
    await saveProject(store, { ...project, status: 'DONE' }); // a form from before the note existed
    expect(store.get().projects[0]).toMatchObject({ pageId: id, completedAt: expect.any(Number) });
    await deleteProject(store, platform, store.get().projects[0]!);
    await restorePage(store, page(id));
    expect(pageTree(store.get().pages).path(id).map((p) => p.title)).toEqual(['Quick notes', 'Project Notes']);
  });
});

describe('importing notes', () => {
  it('reads Markdown from Onespace and other apps', () => {
    const md = parseMarkdown(
      '---\ntitle: "Kitchen: phase 1"\ncolor: Rose\n---\n\n# Kitchen plan\n\nFirst line  \nsecond line\n\n\\# not a heading\n\n1\\. not a number\n\n- Tile\n\t- Grout\n\t\t- Sanded\n1. Measure\n' +
        '- [x] Call plumber\n\t- [ ] Pick paint\n\n> Measure twice  \n> cut once\n\n> [!NOTE]\n> Permit needed\n\n~~~~\na = ```2```\n~~~~\n\n---\n\nhttps://example.com/x\n\n' +
        '![](attachments/photo%20one.jpg)\n\n[Sub page](Kitchen%20remodel/Sub%20page.md)\n\nSee https://example.com inline',
    );
    expect(md.frontMatter).toEqual({ title: 'Kitchen: phase 1', color: 'Rose' });
    expect(md.blocks.map((b) => [b.type, b.text, b.indent])).toEqual([
      ['H1', 'Kitchen plan', 0], ['PARAGRAPH', 'First line\nsecond line', 0], ['PARAGRAPH', '# not a heading', 0], ['PARAGRAPH', '1. not a number', 0],
      ['BULLET', 'Tile', 0], ['BULLET', 'Grout', 1], ['BULLET', 'Sanded', 2], ['NUMBERED', 'Measure', 0], ['TODO', 'Call plumber', 0], ['TODO', 'Pick paint', 1],
      ['QUOTE', 'Measure twice\ncut once', 0], ['CALLOUT', 'Permit needed', 0], ['CODE', 'a = ```2```', 0], ['DIVIDER', '', 0], ['LINK', 'https://example.com/x', 0],
      ['IMAGE', 'attachments/photo one.jpg', 0], ['PAGE', 'Sub page', 0], ['PARAGRAPH', 'See https://example.com inline', 0],
    ]);
    expect(md.blocks.at(-2)!.childRef).toBe('Kitchen remodel/Sub page.md');
    const obsidian = parseMarkdown('Intro\n\n![[photo one.png]]\n\n> [!tip] Remember\n> the filter size\n\n* [ ] Task\n1) First');
    expect(obsidian.images).toEqual(['photo one.png']);
    expect(obsidian.blocks.map((b) => b.type)).toEqual(['PARAGRAPH', 'IMAGE', 'CALLOUT', 'TODO', 'NUMBERED']);
    expect(cleanImportedTitle('Export/Trip plan 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d.md')).toBe('Trip plan');
  });

  it('reads Evernote, HTML and Keep', () => {
    const blocks = parseHtml('<div><h1>Title</h1><ul><li>One</li><li>Two</li></ul><en-todo checked="true"/>Done thing<br/><blockquote>Quote</blockquote></div>');
    expect(blocks.map((b) => [b.type, b.text, b.checked])).toEqual([
      ['H1', 'Title', false], ['BULLET', 'One', false], ['BULLET', 'Two', false], ['TODO', 'Done thing', true], ['QUOTE', 'Quote', false],
    ]);
    const notes = parseEnex(
      '<en-export><note><title>Tom &amp; Al</title><content><![CDATA[<en-note><div>Milk</div></en-note>]]></content></note>' +
        '<note><title>Second</title><content><![CDATA[<en-note>Hi</en-note>]]></content></note></en-export>',
    );
    expect(notes.map((n) => [n.title, n.blocks.map((b) => b.text)])).toEqual([['Tom & Al', ['Milk']], ['Second', ['Hi']]]);
    expect(parseKeep('{"title":"List","listContent":[{"text":"Eggs","isChecked":true}]}')!.blocks).toMatchObject([{ type: 'TODO', text: 'Eggs', checked: true }]);
    expect(['{"isTrashed":true,"textContent":"x"}', '{"a":1}', 'nope', 'null'].map(parseKeep)).toEqual([null, null, null, null]);
  });

  it('names imports and resolves links', () => {
    expect([resolvePath('Home/Kitchen', 'Sink.md'), resolvePath('Home/Kitchen', '../Sink.md'), resolvePath('Home', 'My%20note.md')]).toEqual([
      'Home/Kitchen/Sink.md', 'Home/Sink.md', 'Home/My note.md',
    ]);
    expect([['Export-1a2b3c4d-1111-2222-3333-444455556666.zip'], ['My notebook.enex'], ['takeout-20240101.zip']].map((n) => importLabel(n))).toEqual([
      'Notion import', 'Evernote import', 'Google Keep import',
    ]);
  });

  it('brings in a zip with folders, sub-pages and pictures, leaving other notes alone', async () => {
    const existing = await createPage(store, { parentId: null, title: 'Mine' });
    const before = { ...page(existing) };
    const { files, archives } = platform;
    await files.write('pic.png', new Uint8Array([1, 2, 3]));
    await archives.create(`${IMPORT_DIR}/vault.zip`, [
      { path: 'Vault/Trip.md', text: 'Plan\n\n![[map.png]]\n\n[Packing](Trip/Packing.md)' },
      { path: 'Vault/Trip/Packing.md', text: '- [ ] Socks' },
      { path: 'Vault/Work/Ideas.md', text: '# Ideas\n\nOne' },
      { path: 'Vault/.obsidian/app.json', text: '{}' },
      { path: 'Vault/img/map.png', file: 'pic.png' },
    ]);
    const scale = async (bytes: Uint8Array) => ({ bytes, extension: 'png' as const, aspect: 0.5 });
    const result = await importNotes(store, platform, await readSources(platform, ['vault.zip']), 'Vault', scale);
    expect(result).toMatchObject({ notes: 3, pictures: 1, skipped: 0 });
    const tree = pageTree(store.get().pages);
    const shape = (id: string): unknown[] => tree.children(id).map((p) => (tree.children(p.id).length > 0 ? [p.title, shape(p.id)] : p.title));
    // "Trip" has writing of its own, so it stays a note with a sub-page.
    expect(shape(result.notebookId!)).toEqual([['Trip', ['Packing']], ['Work', ['Ideas']]]);
    const trip = tree.children(result.notebookId!)[0]!;
    expect(trip.isFolder).toBe(false);
    expect((await readBlocks(store.db, trip.id)).map((b) => b.type)).toEqual(['PARAGRAPH', 'IMAGE', 'PAGE']);
    expect(await files.list('files/note_images')).toHaveLength(1);
    expect(page(existing)).toEqual(before);
  });

  it('leaves nothing behind when it fails', async () => {
    const pages = store.get().pages.length;
    const source = (path: string, text: string) => ({ path, text: async () => text, bytes: async () => new Uint8Array(1) });
    let calls = 0;
    const scale = async (bytes: Uint8Array) => {
      if (++calls > 1) throw new Error('out of memory');
      return { bytes, extension: 'jpg' as const, aspect: 1 };
    };
    const sources = [source('a.md', '![](1.png)\n\n![](2.png)'), source('1.png', ''), source('2.png', '')];
    await expect(importNotes(store, platform, sources, 'X', scale)).rejects.toThrow('out of memory');
    expect(store.get().pages).toHaveLength(pages);
    expect(await platform.files.list('files/note_images')).toEqual([]);
  });
});
