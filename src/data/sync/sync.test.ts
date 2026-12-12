import { describe, expect, it, vi } from 'vitest';
import { openData } from '..';
import type { Platform } from '../../platform';
import { createWebPlatform } from '../../platform/web';
import { newBlock, readBlocks, readPart, setPart } from '../notes/content';
import { openNote } from '../notes/editor';
import { decodeInk, encodeInk } from '../notes/ink';
import { decodeItems, encodeItems } from '../notes/items';
import { isContainer, createPage, deleteForever, editPage, movePage, trashPage } from '../pages';
import { deleteProject, draftProject, ensureNote, saveProject } from '../projects';
import { deleteList, deleteReminder, quickAdd, saveReminder } from '../reminders';
import { startStore } from '../startup';
import { setAssetIcon } from '../upkeep';
import { remove, upsert, type Store } from '../store';
import { mergeDevice, readLog, swapVersions } from './engine';
import { listCopies, makeCopy, putAside, restoreCopy } from './snapshots';
import { packDevice, readDevice, readPartByHash, unpackDevice } from './state';
import { COLUMNS, readState, ROW_TABLES } from './track';

interface Device {
  platform: Platform;
  store: Store;
  name: string;
}
async function device(name: string, from?: Device): Promise<Device> {
  const platform = await createWebPlatform();
  if (from) {
    await from.platform.db.snapshot('cache/x.db');
    await platform.db.open();
    await platform.files.write('cache/x.db', await from.platform.files.read('cache/x.db'));
    await platform.db.replace('cache/x.db');
  }
  await openData(platform);
  return { platform, store: await startStore(platform), name };
}
const send = async (from: Device, to: Device) => {
  const state = unpackDevice(packDevice(await readDevice(from.platform.db, from.name)));
  return mergeDevice(to.store, to.platform, state, (hash) => readPartByHash(from.platform.db, hash));
};
/** Until nobody has anything new. */
async function syncAll(...devices: Device[]) {
  for (let round = 0; round < 8; round++) {
    let changed = 0;
    for (const a of devices) for (const b of devices) if (a !== b) changed += (await send(a, b)).changed;
    if (changed === 0) return;
  }
  throw new Error('The devices never agree.');
}
async function contents({ platform: { db } }: Device) {
  const out: Record<string, unknown> = {};
  for (const t of ROW_TABLES) out[t] = await db.query(`SELECT ${COLUMNS[t].join(', ')}${t === 'pages' ? ', ink, items' : ''} FROM ${t} ORDER BY 1, 2`);
  return out;
}
const same = async (a: Device, b: Device) => expect(await contents(b)).toEqual(await contents(a));
const ink = (...ids: number[]) => encodeInk(ids.map((id) => ({ id: String(id), tool: 'PEN', color: 1, width: 1, points: [id, id, 1] })));
const reminder = (d: Device, id: string) => d.store.get().reminders.find((r) => r.id === id)!;
const texts = async (d: Device, id: string) => (await readBlocks(d.platform.db, id)).map((b) => b.text);

async function pair() {
  const a = await device('A');
  const book = await createPage(a.store, { parentId: null, title: 'Book' });
  const note = await createPage(a.store, { parentId: book, title: 'Note' }, (id) => [newBlock(id, 1, { id: 'l1', text: 'one' }), newBlock(id, 2, { id: 'l2', text: 'two' })]);
  const todo = (await quickAdd(a.store, 'Buy milk'))!;
  const b = await device('B');
  await syncAll(a, b);
  return { a, b, book, note, todo };
}
const line = (d: Device, pageId: string, id: string, sort: number, text: string) => d.store.write([upsert('blocks', newBlock(pageId, sort, { id, text }))]);

describe('syncing devices', () => {
  it('brings two devices with their own data together, without doubling the starter lists', async () => {
    const a = await device('A');
    const b = await device('B');
    await quickAdd(a.store, 'From A');
    await quickAdd(b.store, 'From B');
    await syncAll(a, b);
    await same(a, b);
    expect(a.store.get().reminder_lists.length).toBe(3);
    expect(a.store.get().reminders.map((r) => r.title).sort()).toEqual(['From A', 'From B']);
    expect((await send(a, b)).changed).toBe(0);
  });

  it('keeps changes to different fields, and lets the later one win on the same field', async () => {
    const { a, b, todo } = await pair();
    await saveReminder(a.store, { ...reminder(a, todo.id), title: 'Buy oat milk', notes: 'A' });
    await new Promise((r) => setTimeout(r, 5));
    await saveReminder(b.store, { ...reminder(b, todo.id), flagged: true, notes: 'B' });
    await syncAll(a, b);
    await same(a, b);
    expect(reminder(a, todo.id)).toMatchObject({ title: 'Buy oat milk', flagged: true, notes: 'B' });
    // The device that joined them has the log.
    const [entry] = await readLog(b.store);
    expect(entry).toMatchObject({ kind: 'fields', title: 'Buy oat milk', detail: JSON.stringify({ notes: 'A' }) });
    expect(await swapVersions(b.store, entry!)).toBe(true);
    await syncAll(a, b);
    expect(reminder(a, todo.id).notes).toBe('A');
  });

  it('keeps both versions of a line, and both sides’ handwriting', async () => {
    const { a, b, note } = await pair();
    await line(a, note, 'l1', 1, 'one from A');
    await line(b, note, 'l1', 1, 'one from B');
    await line(a, note, 'l3', 3, 'three');
    await b.store.write([remove('blocks', 'l2'), setPart(note, 'ink', ink(1, 2))]);
    await a.store.write([setPart(note, 'ink', ink(3))]);
    await syncAll(a, b);
    await same(a, b);
    expect((await texts(a, note)).sort()).toEqual(['one from A', 'one from B', 'three']);
    expect(decodeInk(await readPart(a.platform.db, note, 'ink'))!.map((s) => s.id).sort()).toEqual(['1', '2', '3']);
  });

  it('spreads deletions to a device that was away, and an edit beats one', async () => {
    const { a, b, todo, note, book } = await pair();
    const c = await device('C');
    await syncAll(a, b, c);
    const other = (await quickAdd(a.store, 'Other'))!;
    await syncAll(a, b, c);
    await deleteReminder(a.store, reminder(a, other.id));
    await deleteReminder(a.store, reminder(a, todo.id));
    await saveReminder(c.store, { ...reminder(c, todo.id), title: 'Changed while away' });
    await syncAll(a, b);
    expect(b.store.get().reminders).toEqual([]);
    await syncAll(a, b, c);
    await same(a, b);
    await same(a, c);
    expect(a.store.get().reminders.map((r) => r.title)).toEqual(['Changed while away']);

    // Writing in a note someone deletes for good brings back the whole note.
    await line(b, note, 'l1', 1, 'edited');
    await deleteForever(a.store, a.platform, a.store.get().pages.filter((p) => p.id === book));
    await syncAll(a, b, c);
    await same(a, b);
    await same(a, c);
    expect(await texts(a, note)).toEqual(['edited', 'two']);
  });

  it('handles projects and lists deleted on one side', async () => {
    const { a, b } = await pair();
    const p = { ...draftProject(a.store), title: 'Deck' };
    await saveProject(a.store, p);
    await ensureNote(a.store, a.platform, p);
    await quickAdd(a.store, 'Sand boards', { projectId: p.id });
    await syncAll(a, b);
    await quickAdd(b.store, 'Buy screws', { projectId: p.id });
    await deleteProject(a.store, a.platform, a.store.get().projects[0]!);
    const list = b.store.get().reminder_lists.find((l) => l.title === 'Home')!;
    await quickAdd(b.store, 'In the list', { listId: list.id });
    await deleteList(a.store, a.store.get().reminder_lists.find((l) => l.id === list.id)!);
    await syncAll(a, b);
    await same(a, b);
    expect(a.store.get().projects.length).toBe(1);
    expect(a.store.get().reminders.map((r) => r.title).sort()).toEqual(['Buy milk', 'Buy screws', 'In the list', 'Sand boards']);
  });

  it('opens a circle made by moving folders into each other', async () => {
    const { a, b, book } = await pair();
    const x = await createPage(a.store, { parentId: book, title: 'X', folder: true });
    const y = await createPage(a.store, { parentId: book, title: 'Y', folder: true });
    await syncAll(a, b);
    const page = (d: Device, id: string) => d.store.get().pages.find((p) => p.id === id)!;
    await movePage(a.store, page(a, x), y);
    await movePage(b.store, page(b, y), x);
    await syncAll(a, b);
    await same(a, b);
    expect([page(a, x).parentId, page(a, y).parentId].filter((p) => p === null).length).toBe(1);
  });

  it('merges copies of one old backup, whose changes were never tracked', async () => {
    const { a, note } = await pair();
    await a.platform.db.write([{ sql: 'DELETE FROM sync_rows' }, { sql: 'DELETE FROM sync_state' }]);
    const [c, d] = [await device('C', a), await device('D', a)];
    expect((await readState(c.platform.db)).replica).not.toBe((await readState(d.platform.db)).replica);
    await line(d, note, 'l1', 1, 'newer');
    await d.store.write([remove('blocks', 'l2')]);
    await syncAll(c, d);
    await same(c, d);
    expect(await texts(c, note)).toEqual(['newer']);
  });

  it('makes a copy before a merge that changes something, which can be gone back to', async () => {
    const { a, b, todo } = await pair();
    await b.platform.files.write('files/reminder_photos/p.jpg', new Uint8Array([1]));
    await a.platform.files.write('files/reminder_photos/p.jpg', new Uint8Array([1]));
    await a.store.write([upsert('reminder_photos', { id: 'p', reminderId: todo.id, file: 'p.jpg', aspect: 1, createdAt: 1 })]);
    await syncAll(a, b);
    const before = (await listCopies(b.platform)).length;
    await syncAll(a, b);
    expect((await listCopies(b.platform)).length).toBe(before);
    await deleteReminder(a.store, reminder(a, todo.id));
    await syncAll(a, b);
    expect(await b.platform.files.list('files/reminder_photos')).toEqual([]);
    const [copy] = await listCopies(b.platform);
    expect(copy).toMatchObject({ reason: 'Before syncing with A', photos: ['reminder_photos/p.jpg'] });
    const name = (await readState(b.platform.db)).replica;
    await restoreCopy(b.platform, copy!);
    expect(await b.platform.db.query('SELECT title FROM reminders')).toEqual([{ title: 'Buy milk' }]);
    expect(await b.platform.files.list('files/reminder_photos')).toEqual(['p.jpg']);
    expect((await readState(b.platform.db)).replica).not.toBe(name);
  });

  it('syncs an upkeep item\'s own icon, which goes with the item', async () => {
    const { a, b } = await pair();
    const asset = { id: 'f', name: 'Furnace', category: 'HVAC', location: '', brand: '', model: '', serial: '', purchasedAt: null, warrantyUntil: null, notes: '', createdAt: 1, year: null, plate: '', odometer: null, odometerAt: null } as const;
    await a.store.write([upsert('assets', asset)]);
    await a.platform.files.write('files/project_photos/i.jpg', new Uint8Array([1]));
    await setAssetIcon(a.store, a.platform, 'f', { emoji: '🔥', iconPhoto: 'i.jpg' });
    await syncAll(a, b);
    expect(b.store.get().asset_icons).toEqual([{ id: 'f', emoji: '🔥', iconPhoto: 'i.jpg' }]);
    await setAssetIcon(b.store, b.platform, 'f', { emoji: '🌡️', iconPhoto: null });
    expect(await b.platform.files.list('files/project_photos')).toEqual([]);
    await syncAll(a, b);
    await same(a, b);
    expect(a.store.get().asset_icons).toEqual([{ id: 'f', emoji: '🌡️', iconPhoto: null }]);
    await a.store.write([remove('assets', 'f')]);
    await syncAll(a, b);
    expect([a.store.get().asset_icons, b.store.get().asset_icons]).toEqual([[], []]);
  });

  it('starts over when something is edited during the merge', async () => {
    const { a, b, note, todo } = await pair();
    await a.store.write([setPart(note, 'ink', ink(1))]);
    await saveReminder(a.store, { ...reminder(a, todo.id), title: 'A' });
    const state = unpackDevice(packDevice(await readDevice(a.platform.db, 'A')));
    let tries = 0;
    await mergeDevice(b.store, b.platform, state, async (hash) => {
      if (tries++ === 0) await saveReminder(b.store, { ...reminder(b, todo.id), flagged: true });
      return readPartByHash(a.platform.db, hash);
    });
    expect(tries).toBe(2);
    expect(reminder(b, todo.id)).toMatchObject({ title: 'A', flagged: true });
  });

  it('leaves handwriting alone until it has arrived', async () => {
    const { a, b, note } = await pair();
    await a.store.write([setPart(note, 'ink', ink(1))]);
    const state = unpackDevice(packDevice(await readDevice(a.platform.db, 'A')));
    expect(await mergeDevice(b.store, b.platform, state, async () => null)).toMatchObject({ incomplete: true });
    expect(await mergeDevice(b.store, b.platform, state, async () => 'cut sho')).toMatchObject({ incomplete: true });
    expect(await readPart(b.platform.db, note, 'ink')).toBe('');
    await syncAll(a, b);
    await same(a, b);
  });

  it('updates an open note without losing what is being typed, or its undo', async () => {
    const { a, b, note } = await pair();
    const editor = await openNote(b.store, b.platform, note, (e) => { throw e; });
    editor.type('l2', 'two typed', 9);
    await line(a, note, 'l1', 1, 'one from A');
    await line(a, note, 'l3', 3, 'three');
    await send(a, b);
    await editor.flush();
    expect(editor.get().blocks.map((x) => x.text)).toEqual(['one from A', 'two typed', 'three']);
    editor.undo();
    expect(editor.get().blocks.map((x) => x.text)).toEqual(['one from A', 'two', 'three']);
    await editor.close();
    await syncAll(a, b);
    await same(a, b);
    expect(await texts(a, note)).toEqual(['one from A', 'two', 'three']);
  });

  it('refuses data from another version', async () => {
    const { a } = await pair();
    const packed = JSON.parse(packDevice(await readDevice(a.platform.db, 'Laptop')));
    expect(() => unpackDevice(JSON.stringify({ ...packed, schema: 99 }))).toThrow('Laptop has a newer version');
    expect(() => unpackDevice(JSON.stringify(packed).slice(0, 50))).toThrow('incomplete');
  });

  it('agrees after random edits on three devices', async () => {
    for (let seed = 1; seed <= 12; seed++) {
      let state = seed * 7919;
      const rnd = (n: number) => (state = (state * 1103515245 + 12345) % 2147483648) % n;
      const devices = [await device('A'), await device('B'), await device('C')];
      const pick = <T>(list: readonly T[]): T | undefined => list[rnd(list.length || 1)];
      for (let round = 0; round < 6; round++) {
        for (const d of devices) {
          for (let i = 0; i < 6; i++) {
            const s = d.store;
            const { pages, reminders, projects, reminder_lists } = s.get();
            const [p, r] = [pick(pages), pick(reminders)];
            switch (rnd(15)) {
              case 0: await createPage(s, { parentId: null, title: `book ${rnd(99)}` }); break;
              case 1: case 2: { const into = pick(pages.filter((x) => x.projectId === null)); await createPage(s, { parentId: into?.id ?? null, title: `n${rnd(99)}`, folder: (!into || isContainer(into)) && rnd(2) === 0 }); break; }
              case 3: case 4: if (p) { const b = pick(await readBlocks(s.db, p.id)); if (b && b.type !== 'PAGE') await s.write([upsert('blocks', { ...b, text: `t${rnd(999)}` })]); } break;
              case 5: if (p) await movePage(s, p, pick(pages)?.id ?? null); break;
              case 6: if (p) await (rnd(2) ? trashPage(s, p.id) : deleteForever(s, d.platform, [p])); break;
              case 7: if (p) await s.write([setPart(p.id, 'ink', ink(rnd(9), 10 + rnd(9)))]); break;
              case 8: case 9: await quickAdd(s, `todo ${rnd(99)}`, { listId: pick(reminder_lists)?.id ?? null, ...(r && rnd(2) ? { parentId: r.parentId ?? r.id } : {}) }); break;
              case 10: if (r) await saveReminder(s, { ...r, title: `r${rnd(99)}`, flagged: rnd(2) === 0 }); break;
              case 11: if (r) await deleteReminder(s, r); break;
              case 12: { const x = { ...draftProject(s), title: `p${rnd(9)}` }; await saveProject(s, x); await ensureNote(s, d.platform, x); await quickAdd(s, 'in project', { projectId: x.id }); break; }
              case 13: { const x = pick(projects); if (x) await deleteProject(s, d.platform, x); break; }
              default: if (p) await editPage(s, p.id, { title: `e${rnd(99)}`, isFavorite: rnd(2) === 0 });
            }
          }
        }
        await send(devices[rnd(3)]!, devices[rnd(3)]!);
        if (round % 2 === 1) {
          await syncAll(...devices);
          await same(devices[0]!, devices[1]!);
          await same(devices[0]!, devices[2]!);
          expect(await devices[0]!.platform.db.query('PRAGMA foreign_key_check')).toEqual([]);
        }
      }
    }
  }, 120_000);
});

/** Runs something as if this device's clock said `time`. SQLite reads the same clock. */
async function at<T>(time: number, work: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ['Date'], now: time });
  try {
    return await work();
  } finally {
    vi.useRealTimers();
  }
}
const NOON = new Date(2026, 11, 8, 12).getTime();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const stateOf = async (d: Device) => packDevice(await readDevice(d.platform.db, d.name));
const addPhoto = async (d: Device, id: string, reminderId: string) => {
  await d.platform.files.write(`files/reminder_photos/${id}.jpg`, new Uint8Array([1]));
  await d.store.write([upsert('reminder_photos', { id, reminderId, file: `${id}.jpg`, aspect: 1, createdAt: 1 })]);
};
const photoIds = (d: Device) => d.store.get().reminder_photos.map((p) => p.id).sort();

describe('conflicts', () => {
  it('gives one answer for three edits of a field, whatever order they arrive in', async () => {
    for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
      const { a, b, todo } = await at(NOON, pair);
      const c = await device('C');
      await syncAll(a, b, c);
      // Made in an order that isn't the order of their clocks.
      await at(NOON + 2 * HOUR, () => saveReminder(a.store, { ...reminder(a, todo.id), title: 'second' }));
      await at(NOON + 3 * HOUR, () => saveReminder(b.store, { ...reminder(b, todo.id), title: 'last' }));
      await at(NOON + HOUR, () => saveReminder(c.store, { ...reminder(c, todo.id), title: 'first' }));
      const devices = order.map((i) => [a, b, c][i]!);
      await send(devices[0]!, devices[1]!);
      await send(devices[1]!, devices[2]!);
      await syncAll(...devices);
      await same(a, b);
      await same(a, c);
      expect(reminder(a, todo.id).title).toBe('last');
    }
  }, 60_000);

  it('settles edits made in the same millisecond alike on both sides', async () => {
    const { a, b, todo } = await at(NOON, pair);
    await at(NOON + DAY, () => saveReminder(a.store, { ...reminder(a, todo.id), title: 'from A' }));
    await at(NOON + DAY, () => saveReminder(b.store, { ...reminder(b, todo.id), title: 'from B' }));
    const [fromA, fromB] = [unpackDevice(await stateOf(a)), unpackDevice(await stateOf(b))];
    await mergeDevice(a.store, a.platform, fromB, async () => null);
    await mergeDevice(b.store, b.platform, fromA, async () => null);
    await same(a, b);
    expect([await readLog(a.store), await readLog(b.store)].map((l) => l.length)).toEqual([1, 1]);
  });

  it('lets an edit of the newest version win, even from a clock that is a year slow', async () => {
    const { a, b, todo } = await at(NOON, pair);
    await at(NOON + DAY, () => saveReminder(a.store, { ...reminder(a, todo.id), title: 'newer clock' }));
    await syncAll(a, b);
    await at(NOON - 365 * DAY, () => saveReminder(b.store, { ...reminder(b, todo.id), title: 'made after it' }));
    await syncAll(a, b);
    await same(a, b);
    expect(reminder(a, todo.id).title).toBe('made after it');
    expect(await readLog(a.store)).toEqual([]);
  });

  it('keeps something deleted when an old copy of it arrives late, or both deleted it', async () => {
    const { a, b, todo, note } = await pair();
    const late = await stateOf(b);
    await deleteReminder(a.store, reminder(a, todo.id));
    await a.store.write([remove('blocks', 'l2')]);
    await deleteReminder(b.store, reminder(b, todo.id));
    await syncAll(a, b);
    for (const d of [a, b]) {
      await mergeDevice(d.store, d.platform, { ...unpackDevice(late), replica: 'ffffffffffff' }, async () => null);
      expect(d.store.get().reminders).toEqual([]);
      expect(await texts(d, note)).toEqual(['one']);
    }
    await same(a, b);
    expect(await a.platform.db.query("SELECT count(*) AS n FROM sync_rows WHERE tbl = 'reminders' AND deletedAt IS NOT NULL")).toEqual([{ n: 1 }]);
  });

  it('lets an edit beat a deletion that has the later time', async () => {
    const { a, b, todo } = await at(NOON, pair);
    await at(NOON + DAY, () => saveReminder(b.store, { ...reminder(b, todo.id), title: 'still needed' }));
    await at(NOON + 2 * DAY, () => deleteReminder(a.store, reminder(a, todo.id)));
    await syncAll(a, b);
    await same(a, b);
    expect(a.store.get().reminders.map((r) => r.title)).toEqual(['still needed']);
    // Deleting it again, now that both know of the edit, sticks.
    await at(NOON + DAY, () => deleteReminder(a.store, reminder(a, todo.id)));
    await syncAll(a, b);
    expect(b.store.get().reminders).toEqual([]);
  });

  it('keeps photos added on both sides, and brings back a reminder that got one while it was deleted', async () => {
    const { a, b, todo } = await pair();
    await addPhoto(a, 'pa', todo.id);
    await addPhoto(b, 'pb', todo.id);
    await syncAll(a, b);
    await same(a, b);
    expect(photoIds(a)).toEqual(['pa', 'pb']);

    await deleteReminder(a.store, reminder(a, todo.id));
    await addPhoto(b, 'pc', todo.id);
    await syncAll(a, b);
    await same(a, b);
    expect(a.store.get().reminders.map((r) => r.id)).toEqual([todo.id]);
    expect(photoIds(a)).toEqual(['pa', 'pb', 'pc']);

    // One photo removed on one side while the reminder is renamed on the other: both happen.
    await a.store.write([remove('reminder_photos', 'pa')]);
    await saveReminder(b.store, { ...reminder(b, todo.id), title: 'Renamed' });
    await syncAll(a, b);
    await same(a, b);
    expect([reminder(a, todo.id).title, photoIds(b)]).toEqual(['Renamed', ['pb', 'pc']]);
  });

  it('joins drawings and placed pictures, with the later version of what both moved', async () => {
    const { a, b, note } = await at(NOON, pair);
    const stroke = (id: string, x: number) => ({ id, tool: 'PEN' as const, color: 1, width: 1, points: [x, 0, 0.25, x + 5, 5, 0.75] });
    const item = (id: string, x: number) => ({ id, kind: 'IMAGE' as const, x, y: 0, w: 10, h: 10, text: '', file: `${id}.jpg` });
    const draw = (d: Device, time: number, ...all: [string, number][]) =>
      at(time, () => d.store.write([setPart(note, 'ink', encodeInk(all.map((s) => stroke(...s)))), setPart(note, 'items', encodeItems(all.map((s) => item(...s))))]));
    // Longer than JavaScript's exact numbers, like those from OneNote imports.
    const shared = '1764950000123456789';
    await draw(a, NOON + HOUR, [shared, 0]);
    await syncAll(a, b);
    await draw(a, NOON + 3 * HOUR, [shared, 30], ['2', 1]);
    await draw(b, NOON + 2 * HOUR, [shared, 20], ['3', 1]);
    await syncAll(a, b);
    await same(a, b);
    expect(decodeInk(await readPart(b.platform.db, note, 'ink'))).toEqual([stroke(shared, 30), stroke('2', 1), stroke('3', 1)]);
    expect(decodeItems(await readPart(b.platform.db, note, 'items'))!.map((i) => [i.id, i.x])).toEqual([[shared, 30], ['2', 1], ['3', 1]]);

    // Wiped on one side only: the wipe arrives. Wiped while the other side draws: the drawing stays.
    await a.store.write([setPart(note, 'ink', '')]);
    await syncAll(a, b);
    expect(await readPart(b.platform.db, note, 'ink')).toBe('');
    await a.store.write([setPart(note, 'ink', ink(5))]);
    await syncAll(a, b);
    await a.store.write([setPart(note, 'ink', '')]);
    await b.store.write([setPart(note, 'ink', ink(5, 6))]);
    await syncAll(a, b);
    await same(a, b);
    expect(decodeInk(await readPart(a.platform.db, note, 'ink'))!.map((s) => s.id)).toEqual(['5', '6']);
  });

  it('brings back a deleted note that was drawn on elsewhere', async () => {
    const { a, b, note } = await pair();
    await a.store.write([setPart(note, 'ink', ink(1))]);
    await syncAll(a, b);
    await b.store.write([setPart(note, 'ink', ink(1, 2))]);
    await deleteForever(a.store, a.platform, a.store.get().pages.filter((p) => p.id === note));
    await syncAll(a, b);
    await same(a, b);
    expect(a.store.get().pages.some((p) => p.id === note)).toBe(true);
    expect(decodeInk(await readPart(a.platform.db, note, 'ink'))!.map((s) => s.id)).toEqual(['1', '2']);
    expect(await texts(a, note)).toEqual(['one', 'two']);
  });
});

describe('safety copies', () => {
  it('changes nothing when the copy or the merge itself fails', async () => {
    const { a, b, todo } = await pair();
    await saveReminder(a.store, { ...reminder(a, todo.id), title: 'A' });
    const meta = () => b.platform.db.query('SELECT * FROM sync_rows ORDER BY tbl, id');
    const [before, metaBefore] = [await contents(b), await meta()];
    const state = unpackDevice(await stateOf(a));
    const full = { ...b.platform, db: { ...b.platform.db, snapshot: async () => { throw new Error('The disk is full.'); } } };
    await expect(mergeDevice(b.store, full, state, async () => null)).rejects.toThrow('full');
    // Stops at its very last step.
    await b.platform.db.write([{ sql: "CREATE TRIGGER stop BEFORE DELETE ON sync_state BEGIN SELECT raise(ABORT, 'stopped'); END" }]);
    await expect(mergeDevice(b.store, b.platform, state, async () => null)).rejects.toThrow('stopped');
    await b.platform.db.write([{ sql: 'DROP TRIGGER stop' }]);
    expect(await contents(b)).toEqual(before);
    expect(await meta()).toEqual(metaBefore);
    expect(reminder(b, todo.id).title).toBe('Buy milk');
    await syncAll(a, b);
    await same(a, b);
  });

  it('can undo a merge, and undo that too', async () => {
    const { a, b, todo } = await pair();
    const before = await contents(b);
    await saveReminder(a.store, { ...reminder(a, todo.id), title: 'Merged' });
    await send(a, b);
    const after = await contents(b);
    await restoreCopy(b.platform, (await listCopies(b.platform))[0]!);
    expect(await contents(b)).toEqual(before);
    const [undo] = await listCopies(b.platform);
    expect(undo!.reason).toBe('Before going back to an earlier copy');
    await restoreCopy(b.platform, undo!);
    expect(await contents(b)).toEqual(after);
  });

  it('keeps the newest five and one for each of seven days', async () => {
    const { platform } = await device('A');
    const made: number[] = [];
    for (let day = 0; day < 12; day++) for (const hour of [0, 5]) made.push((await makeCopy(platform, 'x', NOON + day * DAY + hour * HOUR)).at);
    const kept = (await listCopies(platform)).map((c) => c.at);
    const lastOfDay = made.filter((_, i) => i % 2 === 1).slice(-7);
    expect(kept).toEqual([...new Set([...made.slice(-5), ...lastOfDay])].sort((x, y) => y - x));
    expect((await platform.files.list('snapshots')).filter((f) => f.endsWith('.db')).length).toBe(kept.length);
    // A clock that went back must not cost the copy just made.
    const back = await makeCopy(platform, 'back', NOON);
    expect((await listCopies(platform))[0]).toEqual(back);
  });

  it('keeps a photo that was put aside twice for as long as any copy shows it', async () => {
    const { platform } = await device('A');
    const photo = 'reminder_photos/p.jpg';
    for (const day of [0, 20]) {
      const copy = await makeCopy(platform, 'x', NOON + day * DAY);
      await platform.files.write(`files/${photo}`, new Uint8Array([1]));
      await putAside(platform, copy, [photo]);
    }
    // Now the first copy goes, but not the second.
    for (let day = 21; day <= 26; day++) await makeCopy(platform, 'x', NOON + day * DAY);
    const copies = await listCopies(platform);
    expect(copies.at(-1)).toMatchObject({ at: NOON + 20 * DAY, photos: [photo] });
    await restoreCopy(platform, copies.at(-1)!);
    expect(await platform.files.list('files/reminder_photos')).toEqual(['p.jpg']);
  });
});
