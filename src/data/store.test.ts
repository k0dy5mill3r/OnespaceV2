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
import { applyFixes, readForFixes, suggestFixes } from './notes/formatFixes';
import type { Block } from './model';
import { chosenWith, dropAt, dropsInside, picking, toggled } from '../app/notes/organize';
import { editPage, canMove, createPage, deleteForever, duplicateNote, FOLDER_COLOR, glyphOf, groupIntoFolder, movePage, pageTree, placePages, restorePage, sortPages, tidyContainers, trashedPages, trashPage, type PageSort } from './pages';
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
    // Notes start on ruled paper, and notes inside a note on that note's.
    const paperOf = (id: string) => store.get().pages.find((p) => p.id === id)!.paper;
    expect([book, trip].map(paperOf)).toEqual(['BLANK', 'RULED']);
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
    await editPage(store, old, { paper: 'GRID' });
    const within = await createPage(store, { parentId: old, title: 'Inside' });
    expect(store.get().pages.find((p) => p.id === within)!.paper).toBe('GRID');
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

describe('organizing notes', () => {
  const links = async (pageId: string) =>
    (await store.db.query<{ childPageId: string }>("SELECT childPageId FROM blocks WHERE pageId = ? AND type = 'PAGE' ORDER BY sortOrder", [pageId])).map((r) => r.childPageId);
  const order = (parentId: string) => sortPages(store.get().pages.filter((p) => p.parentId === parentId), 'custom').map((p) => p.title);
  let book: string;
  let a: string, b: string, c: string;
  beforeEach(async () => {
    book = await createPage(store, { parentId: null, title: 'Home' });
    a = await createPage(store, { parentId: book, title: 'A' });
    b = await createPage(store, { parentId: book, title: 'B' });
    c = await createPage(store, { parentId: book, title: 'C' });
  });

  it('reorders by dragging up and down, without counting as an edit', async () => {
    const before = page(c).updatedAt;
    expect(await placePages(store, [page(c)], book, a)).toBe(1);
    expect(order(book)).toEqual(['C', 'A', 'B']);
    await placePages(store, [page(c), page(a)], book, null);
    expect(order(book)).toEqual(['B', 'C', 'A']);
    expect(page(c).updatedAt).toBe(before);
    // A sorted list becomes the custom order with the drop in it.
    await placePages(store, [page(a)], book, b, ['C', 'B', 'A'].map((t) => store.get().pages.find((p) => p.title === t)!.id));
    expect(order(book)).toEqual(['C', 'A', 'B']);
  });

  it('groups notes dropped on a note into a folder in its place', async () => {
    const folder = (await groupIntoFolder(store, page(b), [page(c), page(a)]))!;
    expect(page(folder)).toMatchObject({ parentId: book, isFolder: true, title: 'New folder', sortOrder: 2, icon: null, coverColor: FOLDER_COLOR });
    expect(glyphOf(page(folder))).toBe('gold-folder');
    expect(order(folder)).toEqual(['B', 'C', 'A']);
    expect(await links(folder)).toEqual([b, c, a]);
    expect(await links(book)).toEqual([folder]);
    expect(pageTree(store.get().pages).children(book).map((p) => p.id)).toEqual([folder]);
    // A notebook has no notebook or folder around it.
    expect(await groupIntoFolder(store, page(book), [page(a)])).toBeNull();
  });

  it('moves notes out of a folder and into another', async () => {
    const folder = await createPage(store, { parentId: book, title: 'Old', folder: true });
    await placePages(store, [page(a), page(b)], folder, null);
    expect([order(folder), await links(book)]).toEqual([['A', 'B'], [c, folder]]);
    expect(page(a).isFolder).toBe(false);
    await placePages(store, [page(b)], book, c);
    expect([order(book), order(folder), await links(folder)]).toEqual([['B', 'C', 'Old'], ['A'], [a]]);
    // A note can't be a notebook, and nothing goes inside itself.
    expect(await placePages(store, [page(a)], null, null)).toBe(0);
    expect(await placePages(store, [page(book)], folder, null)).toBe(0);
  });

  it('sorts by date created, date modified and title', () => {
    const list = [
      { ...page(a), title: 'b2', createdAt: 3, updatedAt: 1 },
      { ...page(b), title: 'B10', createdAt: 1, updatedAt: 3 },
      { ...page(c), title: 'a', createdAt: 2, updatedAt: 2 },
    ];
    const titles = (sort: PageSort) => sortPages(list, sort).map((p) => p.title);
    expect(titles('created')).toEqual(['b2', 'a', 'B10']);
    expect(titles('createdOldest')).toEqual(['B10', 'a', 'b2']);
    expect(titles('modified')).toEqual(['B10', 'a', 'b2']);
    expect(titles('title')).toEqual(['a', 'b2', 'B10']);
  });

  it('picks notes with Ctrl and finds where a drop lands', () => {
    const picked = toggled(toggled(toggled(new Set(), a), b), a);
    expect([...picked]).toEqual([b]);
    const { pages } = store.get();
    expect(chosenWith(pages, page(b), picked).map((p) => p.id)).toEqual([b]);
    expect(chosenWith(pages, page(c), picked).map((p) => p.id)).toEqual([c]);
    expect([0.1, 0.5, 0.9].map((f) => dropAt(pages, [page(a)], page(b), book, f))).toEqual(['before', 'into', 'after']);
    expect(dropAt(pages, [page(a)], page(a), book, 0.5)).toBeNull();
    expect(dropAt(pages, [page(a)], page(book), null, 0.5)).toBe('into');
    expect(dropAt(pages, [page(a)], page(book), null, 0.1)).toBe('into');
  });

  it('drags every picked note into a folder, or into a new one, in one write', async () => {
    const folder = await createPage(store, { parentId: book, title: 'Box', folder: true });
    // The open note looks picked, so the first Ctrl+click picks it too; later ones only toggle.
    let picked = picking(store.get().pages, new Set(), b, a);
    picked = picking(store.get().pages, picked, c, a);
    expect([...picked].sort()).toEqual([a, b, c].sort());
    // A notebook that's open isn't picked along.
    expect([...picking(store.get().pages, new Set(), b, book)]).toEqual([b]);
    const list = chosenWith(store.get().pages, page(c), picked);
    let writes = 0;
    const merge = store.merge;
    store.merge = (...args) => (writes++, merge(...args));
    expect(await placePages(store, list, folder, null)).toBe(3);
    expect(writes).toBe(1);
    expect([a, b, c].map((id) => page(id).parentId)).toEqual([folder, folder, folder]);
    // Onto a note: a folder with that note and all the picked ones.
    const d = await createPage(store, { parentId: book, title: 'D' });
    const made = (await groupIntoFolder(store, page(d), chosenWith(store.get().pages, page(a), picked)))!;
    expect([a, b, c, d].map((id) => page(id).parentId)).toEqual([made, made, made, made]);
    store.merge = merge;
  });

  it('drops into a folder, or a note that holds pages, instead of making a new folder', async () => {
    const folder = await createPage(store, { parentId: book, title: 'Box', folder: true });
    const { pages } = store.get();
    expect(dropsInside(pages, [page(a)], page(folder))).toBe(true);
    expect(dropsInside(pages, [page(a)], page(b))).toBe(false);
    const sub = await createPage(store, { parentId: b, title: 'Inside B' });
    expect(dropsInside(store.get().pages, [page(a)], page(b))).toBe(true);
    // A folder can't go inside a note, so that drop still makes a folder.
    expect(dropsInside(store.get().pages, [page(folder)], page(b))).toBe(false);
    expect(await placePages(store, [page(a)], b, null)).toBe(1);
    expect(store.get().pages.filter((p) => p.parentId === b).map((p) => p.id)).toEqual([sub, a]);
  });
});

describe('formatting suggestions', () => {
  const lines = (pageId: string, texts: (string | Partial<Block>)[]) => texts.map((t, i) => newBlock(pageId, i + 1, typeof t === 'string' ? { text: t } : t));

  it('turns typed markers into lists, checklists, headings, quotes and dividers', () => {
    const fixes = suggestFixes(lines('p', ['# Trip', '• Passport', '    ◦ Copy', '1) Book', '[x] Pack', '☐ Charger', '> Said so', '---', { type: 'BULLET', text: '- Doubled' }]));
    expect(fixes.map((f) => [f.kind, f.set?.type, f.set?.text, f.set?.indent, f.set?.checked])).toEqual([
      ['heading', 'H1', 'Trip', 0, false], ['bullet', 'BULLET', 'Passport', 0, false], ['bullet', 'BULLET', 'Copy', 1, false],
      ['numbered', 'NUMBERED', 'Book', 0, false], ['todo', 'TODO', 'Pack', 0, true], ['todo', 'TODO', 'Charger', 0, false],
      ['quote', 'QUOTE', 'Said so', 0, false], ['divider', 'DIVIDER', '', 0, false], ['bullet', 'BULLET', 'Doubled', 0, false],
    ]);
  });

  it('lines up indents, removes stray spaces, joins broken lines and extra blank lines', () => {
    const blocks = lines('p', [
      { type: 'H2', text: 'Plan', indent: 2 }, { type: 'BULLET', text: 'One' }, { type: 'BULLET', text: 'Deep', indent: 3 },
      'Ends  ', 'This sentence was wrapped by the', 'exporter halfway.', '', '', '', 'Last', '', '',
    ]);
    const fixes = suggestFixes(blocks);
    expect(fixes.map((f) => [f.kind, f.set?.text, f.set?.indent, f.remove?.length ?? 0])).toEqual([
      ['indent', 'Plan', 0, 0], ['indent', 'Deep', 1, 0], ['spacing', 'Ends', 0, 0],
      ['join', 'This sentence was wrapped by the exporter halfway.', 0, 1], ['blank', undefined, undefined, 2], ['blank', undefined, undefined, 2],
    ]);
    // With handwriting, lines stay where they are.
    expect(suggestFixes(blocks, true).map((f) => f.kind)).toEqual(['indent', 'indent', 'spacing']);
    // Code, and lines that already look right, stay.
    expect(suggestFixes(lines('p', [{ type: 'CODE', text: '  - x' }, 'Fine.', { type: 'BULLET', text: 'Ok' }]))).toEqual([]);
  });

  it('applies the chosen fixes to a note, and undoes them', async () => {
    const book = await createPage(store, { parentId: null, title: 'Imported' });
    const note = await createPage(store, { parentId: book, title: 'N' }, (id) => lines(id, ['• A', 'broken line that goes on and', 'on here', '', '']));
    const { blocks, keepLines } = await readForFixes(store, note);
    const fixes = suggestFixes(blocks, keepLines);
    const undo = await applyFixes(store, [{ pageId: note, blocks, fixes: fixes.filter((f) => f.kind !== 'join') }]);
    const read = async () => (await readBlocks(store.db, note)).map((b) => [b.type, b.text]);
    expect(await read()).toEqual([['BULLET', 'A'], ['PARAGRAPH', 'broken line that goes on and'], ['PARAGRAPH', 'on here']]);
    await undo();
    expect(await read()).toEqual(blocks.map((b) => [b.type, b.text]));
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

  it('brings in a picked folder with sub-folders as nested pages', async () => {
    const { files } = platform;
    // As importFolder leaves it: the folder's own files, by their paths inside it.
    const names = ['Read me.md', 'Recipes/Soup.md', 'Recipes/Cakes/Lemon.md', 'Recipes/Cakes/Carrot.txt', 'Work/2024/Q1/Plan.md'];
    for (const name of names) await files.write(`${IMPORT_DIR}/${name}`, new TextEncoder().encode(`# ${name}\n\nText`));
    const scale = async (bytes: Uint8Array) => ({ bytes, extension: 'png' as const, aspect: 1 });
    const result = await importNotes(store, platform, await readSources(platform, names), 'Vault', scale);
    expect(result).toMatchObject({ notes: 5, skipped: 0 });
    const tree = pageTree(store.get().pages);
    const shape = (id: string): unknown[] => tree.children(id).map((p) => (tree.children(p.id).length > 0 ? [p.title, shape(p.id)] : p.title));
    expect(tree.byId.get(result.notebookId!)?.title).toBe('Vault');
    expect(shape(result.notebookId!)).toEqual(['Read me', ['Recipes', ['Soup', ['Cakes', ['Carrot', 'Lemon']]]], ['Work', [['2024', [['Q1', ['Plan']]]]]]]);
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
