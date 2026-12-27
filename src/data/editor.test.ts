import { beforeEach, describe, expect, it } from 'vitest';
import { openData } from '.';
import type { Platform } from '../platform';
import { createWebPlatform } from '../platform/web';
import { hiddenIn, isToggle, LINK_PENDING, linkTitle, readBlocks, readPart } from './notes/content';
import { openNote, shiftsFor, type NoteEditor } from './notes/editor';
import { pickedFiles, picturesAsHtml, picturesFromHtml, toggled } from './notes/pictureClipboard';
import { createPage } from './pages';
import { createStore, type Store } from './store';

let platform: Platform;
let store: Store;
let note: NoteEditor;
let pageId: string;
const problem = (e: unknown) => {
  throw e;
};
beforeEach(async () => {
  platform = await createWebPlatform();
  await openData(platform);
  store = await createStore(platform.db);
  pageId = await createPage(store, { parentId: await createPage(store, { parentId: null, title: 'Book' }), title: 'Note' });
  note = await openNote(store, platform, pageId, problem);
});

const at = (i: number) => note.get().blocks[i]!;
const shape = () => note.get().blocks.map((b) => `${b.type}:${b.indent}:${b.text}`);
const type = (i: number, text: string) => note.type(at(i).id, text, text.length);

describe('typing in a note', () => {
  it('turns prefixes into styles and continues lists until an empty item', () => {
    type(0, '- ');
    type(0, 'Milk');
    type(0, 'Milk\n');
    expect(shape()).toEqual(['BULLET:0:Milk', 'BULLET:0:']);
    note.indent(at(1).id, 1);
    type(1, '\n');
    expect(shape()).toEqual(['BULLET:0:Milk', 'BULLET:0:']);
    type(1, '\n');
    expect(shape()).toEqual(['BULLET:0:Milk', 'PARAGRAPH:0:']);
  });

  it('keeps lines inside a toggle, and hides them only when it closes', async () => {
    type(0, '+ ');
    type(0, 'Trip');
    type(0, 'Trip\n');
    type(1, 'Socks');
    type(1, 'Socks\n');
    type(2, 'Hat');
    expect(shape()).toEqual(['BULLET:0:Trip', 'PARAGRAPH:1:Socks', 'PARAGRAPH:1:Hat']);
    const hidden = () => [...hiddenIn(note.get().blocks).keys()].map((id) => note.get().blocks.find((b) => b.id === id)!.text);
    expect([isToggle(at(0)), hidden()]).toEqual([true, []]);
    note.fold(at(0).id);
    // There's a line after it to go on from.
    expect([shape().length, shape()[3], hidden()]).toEqual([4, 'PARAGRAPH:0:', ['Socks', 'Hat']]);
    expect(note.focusNext(at(3).id, -1) && note.wantsFocus()).toBe(at(0).id);

    // Enter makes the next toggle, after the hidden lines.
    type(0, 'Trip\n');
    expect(shape().slice(0, 4)).toEqual(['BULLET:0:Trip', 'PARAGRAPH:1:Socks', 'PARAGRAPH:1:Hat', 'BULLET:0:']);
    note.backspace(at(3).id);
    type(3, 'After');
    note.move(at(3).id, -1);
    expect(shape().slice(0, 4)).toEqual(['PARAGRAPH:0:After', 'BULLET:0:Trip', 'PARAGRAPH:1:Socks', 'PARAGRAPH:1:Hat']);
    note.move(at(1).id, -1);
    expect(shape().slice(0, 4)).toEqual(['BULLET:0:Trip', 'PARAGRAPH:1:Socks', 'PARAGRAPH:1:Hat', 'PARAGRAPH:0:After']);
    // Joined to the line that shows before it.
    note.backspace(at(3).id);
    expect(shape().slice(0, 3)).toEqual(['BULLET:0:TripAfter', 'PARAGRAPH:1:Socks', 'PARAGRAPH:1:Hat']);
    expect(hidden()).toEqual(['Socks', 'Hat']);
    note.insert(at(0).id, 'TODO');
    expect(shape()[3]).toBe('TODO:0:');
    // Moving a line in opens it.
    note.indent(at(3).id, 1);
    expect(hidden()).toEqual([]);

    await note.flush();
    const stored = await readBlocks(store.db, pageId);
    expect(stored.map((b) => `${b.type}:${b.indent}:${b.text}`)).toEqual(shape());
    note.fold(at(0).id);
    note.remove(at(0).id);
    expect(shape()).toEqual(['PARAGRAPH:0:']);
    note.undo();
    expect(shape().length).toBe(5);
    note.change(at(0).id, { type: 'BULLET' });
    expect([isToggle(at(0)), hidden()]).toEqual([false, []]);
  });

  it('leaves a toggle on an empty line, and pastes and places things inside it', () => {
    note.insert(at(0).id, 'TOGGLE');
    type(0, 'Trip\n');
    note.insert(at(1).id, 'IMAGE', 'a.jpg');
    expect(shape()).toEqual(['BULLET:0:Trip', 'IMAGE:1:a.jpg', 'PARAGRAPH:1:']);
    note.paste(at(2).id, 0, 0, '- one\n- two', '');
    expect(shape().slice(2)).toEqual(['BULLET:1:one', 'BULLET:1:two']);
    type(3, 'two\n');
    type(4, '\n');
    expect(shape()[4]).toBe('BULLET:0:');
    note.change(at(3).id, { type: 'PARAGRAPH' });
    type(3, 'two\n');
    expect(shape()[4]).toBe('PARAGRAPH:1:');
    type(4, '\n');
    expect(shape()[4]).toBe('PARAGRAPH:0:');
    note.type(at(0).id, '\nTrip', 1);
    expect(shape().slice(0, 3)).toEqual(['PARAGRAPH:0:', 'BULLET:0:Trip', 'IMAGE:1:a.jpg']);
  });

  it('splits a line at the cursor and joins it again with backspace', () => {
    type(0, 'one two');
    note.type(at(0).id, 'one\n two', 4);
    expect(shape()).toEqual(['PARAGRAPH:0:one', 'PARAGRAPH:0: two']);
    expect(note.takeFocus(at(1).id)).toBe(0);
    note.backspace(at(1).id);
    expect(shape()).toEqual(['PARAGRAPH:0:one two']);
    expect(note.takeFocus(at(0).id)).toBe(3);
    expect(note.backspace(at(0).id)).toBe(false);
  });

  it('makes breaks, links and code, and leaves code after two empty lines', () => {
    type(0, '---');
    type(1, 'https://example.com/a\n');
    type(2, '```');
    type(2, 'x = 1\n\n\n');
    expect(shape()).toEqual(['DIVIDER:0:', 'LINK:0:https://example.com/a', 'CODE:0:x = 1', 'PARAGRAPH:0:']);
  });

  it('pastes several lines as blocks around the cursor, in one undo step', () => {
    type(0, 'ab');
    expect(note.paste(at(0).id, 1, 1, '# Title\n- x\n- y', '')).toBe(true);
    expect(shape()).toEqual(['PARAGRAPH:0:aTitle', 'BULLET:0:x', 'BULLET:0:yb']);
    note.undo();
    expect(shape()).toEqual(['PARAGRAPH:0:ab']);
    note.redo();
    expect(note.get().blocks).toHaveLength(3);
    expect(note.paste(at(0).id, 0, 0, 'one line', '')).toBe(false);
    expect(note.paste(at(0).id, 0, 0, 'one line', '<p>one line</p>')).toBe(false);
  });

  it("pastes an address as a link with the title the browser copied, or one that's looked up", () => {
    const url = 'https://www.amazon.com/Anker-Charger/dp/B0C1';
    expect(note.paste(at(0).id, 0, 0, url, `<a href="${url}">Anker Charger : Electronics</a>`)).toBe(true);
    expect(at(0)).toMatchObject({ type: 'LINK', text: url });
    expect(linkTitle(at(0))).toBe('Anker Charger : Electronics');
    // A title found later changes nothing of a link that has one.
    note.nameLink(at(0).id, 'Other');
    expect(linkTitle(at(0))).toBe('Anker Charger : Electronics');

    expect(note.paste(at(1).id, 0, 0, 'https://example.com/kitchen-remodel', '')).toBe(true);
    expect(at(1).childPageId).toBe(LINK_PENDING);
    expect(linkTitle(at(1))).toBeNull();
    note.nameLink(at(1).id, '  Kitchen remodel | Blog ');
    expect(linkTitle(at(1))).toBe('Kitchen remodel | Blog');
    // The title isn't a step of its own: undo takes back the paste.
    note.undo();
    expect(at(1)).toMatchObject({ type: 'PARAGRAPH', text: '' });
    // Shown as text, it's a plain line again.
    note.change(at(0).id, { type: 'PARAGRAPH' });
    expect(at(0).childPageId).toBeNull();
  });

  it('keeps a pasted title for the Kotlin app to carry', async () => {
    note.paste(at(0).id, 0, 0, 'https://example.com', '<a href="https://example.com">Example</a>');
    await note.flush();
    const [saved] = await readBlocks(store.db, pageId);
    expect(saved).toMatchObject({ type: 'LINK', text: 'https://example.com', childPageId: 'title:Example' });
  });

  it('clears every line in one undo step', () => {
    expect(note.paste(at(0).id, 0, 0, '# Title\n- x\n- y', '')).toBe(true);
    note.clear();
    expect(shape()).toEqual(['PARAGRAPH:0:']);
    note.undo();
    expect(shape()).toEqual(['H1:0:Title', 'BULLET:0:x', 'BULLET:0:y']);
  });

  it('deletes picked lines in one undo step, and all of them like clearing', () => {
    expect(note.paste(at(0).id, 0, 0, 'a\nb\nc\nd', '')).toBe(true);
    note.removeLines(new Set([at(1).id, at(2).id]));
    expect(shape()).toEqual(['PARAGRAPH:0:a', 'PARAGRAPH:0:d']);
    note.undo();
    expect(shape()).toEqual(['PARAGRAPH:0:a', 'PARAGRAPH:0:b', 'PARAGRAPH:0:c', 'PARAGRAPH:0:d']);
    note.removeLines(new Set(note.get().blocks.map((b) => b.id)));
    expect(shape()).toEqual(['PARAGRAPH:0:']);
  });

  it('picks pictures with Ctrl+click, copies them in note order and pastes them back', () => {
    for (const f of ['a.jpg', 'b.jpg', 'c.jpg']) note.insert(note.get().blocks.at(-1)!.id, 'IMAGE', f);
    const pics = note.get().blocks.filter((b) => b.type === 'IMAGE');
    let ids: string[] = [];
    ids = toggled(ids, pics[2]!.id);
    ids = toggled(ids, pics[0]!.id);
    ids = toggled(ids, pics[1]!.id);
    ids = toggled(ids, pics[1]!.id);
    expect(ids).toEqual([pics[2]!.id, pics[0]!.id]);
    const files = pickedFiles(note.get().blocks, [...ids, ids[0]!]);
    expect(files).toEqual(['a.jpg', 'c.jpg']);
    const html = picturesAsHtml(['a b.jpg', 'c"<d>.jpg', ...files]);
    expect(picturesFromHtml(html)).toEqual(['a b.jpg', 'c"<d>.jpg', 'a.jpg', 'c.jpg']);
    expect(picturesFromHtml('<img src="x.png">')).toBeNull();
    expect(picturesFromHtml(picturesAsHtml(['../x.jpg']))).toBeNull();
    const last = note.get().blocks.at(-1)!.id;
    for (const f of picturesFromHtml(html)!.slice(2)) note.insert(note.get().blocks.at(-1)!.id, 'IMAGE', f);
    expect(note.get().blocks.filter((b) => b.type === 'IMAGE').map((b) => b.text)).toEqual(['a.jpg', 'b.jpg', 'c.jpg', 'a.jpg', 'c.jpg']);
    expect(note.get().blocks.some((b) => b.id === last)).toBe(true);
  });

  it('deletes every picked picture in one undo step', () => {
    for (const f of ['a.jpg', 'b.jpg', 'c.jpg']) note.insert(note.get().blocks.at(-1)!.id, 'IMAGE', f);
    const before = shape();
    const pics = note.get().blocks.filter((b) => b.type === 'IMAGE');
    note.removeLines(new Set([pics[0]!.id, pics[2]!.id]));
    expect(note.get().blocks.filter((b) => b.type === 'IMAGE').map((b) => b.text)).toEqual(['b.jpg']);
    note.undo();
    expect(shape()).toEqual(before);
  });

  it('uses the formatted copy when the plain one comes as one line (Gemini)', () => {
    const plain = 'Create/check your profile and confirm your name.   Pick your target exam date so it has a deadline.Provision your lab tenant.';
    const html =
      '<h3>Immediate First 3 Moves Tonight</h3><ol><li><p><b>Create/check your profile</b> and confirm your name. <span>Microsoft Learn</span></p></li>' +
      '<li><p><b>Pick your target exam date</b> so it has a deadline.</p></li><li><p><b>Provision your lab tenant</b>.</p></li></ol>';
    expect(note.paste(at(0).id, 0, 0, plain, html)).toBe(true);
    expect(shape()).toEqual([
      'H3:0:Immediate First 3 Moves Tonight',
      'NUMBERED:0:Create/check your profile and confirm your name. Microsoft Learn',
      'NUMBERED:0:Pick your target exam date so it has a deadline.',
      'NUMBERED:0:Provision your lab tenant.',
    ]);
  });

  it('keeps the order through many inserts in one place, and after saving', async () => {
    type(0, 'first');
    for (let i = 0; i < 60; i++) note.type(at(0).id, 'first\n', 6);
    note.change(at(60).id, { text: 'last' });
    note.move(at(60).id, -1);
    await note.flush();
    const rows = await readBlocks(store.db, pageId);
    expect(rows.map((b) => b.id)).toEqual(note.get().blocks.map((b) => b.id));
    expect(rows[59]!.text).toBe('last');
  });

  it('never ends up without a line to write on', () => {
    note.remove(at(0).id);
    expect(shape()).toEqual(['PARAGRAPH:0:']);
  });
});

describe('erasing text with the pen', () => {
  it('cuts letters, drops lines left empty, and takes one undo step with the ink', () => {
    type(0, 'Hello world');
    note.insert(at(0).id, 'BULLET', 'Gone');
    note.insert(at(1).id, 'TOGGLE', 'Fold');
    note.setItems([{ id: 'box', kind: 'TEXT', x: 0, y: 0, w: 100, h: 0, text: 'ab', file: '' }, { id: 'full', kind: 'TEXT', x: 0, y: 0, w: 100, h: 0, text: 'x', file: '' }]);
    note.setStrokes([{ id: '1', tool: 'PEN', color: 1, width: 2, points: [0, 0, 1] }]);
    note.eraseText(new Map());
    const before = shape();
    expect(before).toEqual(['PARAGRAPH:0:Hello world', 'BULLET:0:Gone', 'BULLET:0:Fold']);
    note.undo();
    note.redo();
    note.setStrokes([]);
    note.eraseText(new Map([[at(0).id, [[6, 7], [0, 1], [7, 11]]], [at(1).id, [[0, 4]]], [at(2).id, [[0, 4]]], ['box', [[0, 1]]], ['full', [[0, 1]]]]));
    expect(shape()).toEqual(['PARAGRAPH:0:ello ', 'BULLET:0:']);
    expect(isToggle(at(1))).toBe(true);
    expect(note.get().items!.map((i) => i.text)).toEqual(['b']);
    note.undo();
    expect([shape(), note.get().strokes!.length, note.get().items!.length]).toEqual([before, 1, 2]);
  });

  it('leaves an empty line when everything is erased', () => {
    type(0, 'All');
    note.eraseText(new Map([[at(0).id, [[0, 3]]]]));
    expect(shape()).toEqual(['PARAGRAPH:0:']);
  });
});

describe('handwriting and pictures', () => {
  const stroke = (y: number) => ({ id: '9007199254740993', tool: 'PEN' as const, color: 0xff1d1d24, width: 2.6, points: [10, y, 0.5, 20, y, 0.5] });

  it('moves with the line it is beside, and back with undo', async () => {
    type(0, 'a');
    note.type(at(0).id, 'a\nb', 2);
    note.setStrokes([stroke(45)]);
    const [a, b] = [at(0).id, at(1).id];
    note.laidOut(new Map([[a, 10], [b, 40]]));
    note.type(a, 'a\n', 2);
    note.laidOut(new Map([[a, 10], [at(1).id, 40], [b, 70]]));
    expect(note.get().strokes![0]!.points[1]).toBe(75);
    await note.flush();
    expect(await readPart(store.db, pageId, 'ink')).toContain('"id":9007199254740993');
    note.undo();
    expect(note.get().strokes).toEqual([]);
  });

  it('works out shifts for deleted blocks from the next one', () => {
    const shift = shiftsFor(new Map([['a', 0], ['b', 30], ['c', 60]]), new Map([['a', 0], ['c', 30]]))!;
    expect([shift(10), shift(35), shift(65)]).toEqual([0, -30, -30]);
    expect(shiftsFor(new Map([['a', 0]]), new Map([['a', 0]]))).toBeNull();
  });

  it('leaves handwriting it cannot read alone', async () => {
    await store.write([{ sql: 'UPDATE pages SET ink = ? WHERE id = ?', params: ['not ink', pageId] }]);
    note = await openNote(store, platform, pageId, problem);
    note.setStrokes([stroke(1)]);
    type(0, 'text');
    await note.close();
    expect(await readPart(store.db, pageId, 'ink')).toBe('not ink');
  });

  it('deletes a removed picture only when the note closes', async () => {
    await platform.files.write('files/note_images/p.jpg', new Uint8Array([1]));
    note.insert(at(0).id, 'IMAGE', 'p.jpg');
    await note.flush();
    note.remove(at(0).id);
    await note.flush();
    expect(await platform.files.list('files/note_images')).toEqual(['p.jpg']);
    await note.close();
    expect(await platform.files.list('files/note_images')).toEqual([]);
  });
});
