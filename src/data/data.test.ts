import { readFileSync, readdirSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Platform } from '../platform';
import { createWebPlatform } from '../platform/web';
import { openData } from '.';
import { backupName, countData, exportBackup, inspectBackup } from './backup';
import { restoreBackup } from './restore';
import { CREATE_SQL } from './schema';
import { decodePreferences, encodePreferences, loadSettings } from './settings';
import { upgradeDatabase } from './upgrade';

interface RoomSchema {
  entities: {
    tableName: string;
    createSql: string;
    fields: { columnName: string; affinity: string; notNull?: boolean; defaultValue?: string }[];
    indices?: { name: string; createSql: string }[];
    foreignKeys?: unknown[];
  }[];
  identityHash: string;
  setupQueries: string[];
}
const room = (version: number): RoomSchema =>
  JSON.parse(readFileSync(`legacy/android-native/app/schemas/app.onespace.data.db.OnespaceDatabase/${version}.json`, 'utf8')).database;
const createSql = (version: number) =>
  room(version).entities.flatMap((e) =>
    [e.createSql, ...(e.indices ?? []).map((i) => i.createSql)].map((sql) => sql.replaceAll('${TABLE_NAME}', e.tableName)),
  );

let platform: Platform;
beforeEach(async () => {
  platform = await createWebPlatform();
});

const PARENTS: Record<string, string> = {
  pageId: 'pages', folderId: 'folders', assetId: 'assets', taskId: 'upkeep_tasks', projectId: 'projects', reminderId: 'reminders',
};

/** An old database with one row in every table. A row's id is its table's name. */
async function makeOldDatabase({ db }: Platform, version: number) {
  await db.open();
  const { entities, setupQueries } = room(version);
  await db.write([
    ...[...createSql(version), ...setupQueries, 'PRAGMA defer_foreign_keys = ON'].map((sql) => ({ sql })),
    ...entities.map((e) => ({
      sql: `INSERT INTO ${e.tableName} VALUES (${e.fields.map(() => '?').join()})`,
      params: e.fields.map(({ columnName, affinity, notNull }) => {
        if (columnName === 'id') return e.tableName;
        if (PARENTS[columnName]) return PARENTS[columnName];
        if (!notNull) return null;
        return affinity === 'TEXT' ? columnName : 1;
      }),
    })),
    { sql: `PRAGMA user_version = ${version}` },
  ]);
}

describe('database', () => {
  it('creates exactly what Room creates', () => {
    expect(CREATE_SQL).toEqual(createSql(12));
  });

  it.each([0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])('upgrades version %i to what Room expects, keeping every row', async (version) => {
    const { db } = platform;
    if (version > 0) await makeOldDatabase(platform, version);
    await db.open();
    await upgradeDatabase(db);
    await upgradeDatabase(db);

    expect(await db.query('PRAGMA user_version')).toEqual([{ user_version: 12 }]);
    expect(await db.query('SELECT * FROM room_master_table')).toEqual([{ id: 42, identity_hash: room(12).identityHash }]);
    const tables = await db.query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'room_master_table'");
    expect(tables.map((t) => t.name).sort()).toEqual(room(12).entities.map((e) => e.tableName).sort());

    // The same comparison Room makes when it opens a database.
    for (const e of room(12).entities) {
      const columns = await db.query<{ name: string; type: string; notnull: number; dflt_value: string | null }>(`PRAGMA table_info(${e.tableName})`);
      const found = columns.map((c) => [c.name, c.type, c.notnull === 1, c.dflt_value]);
      const wanted = e.fields.map((f) => [f.columnName, f.affinity, f.notNull ?? false, f.defaultValue ?? null]);
      expect(found.sort()).toEqual(wanted.sort());
      const indices = await db.query<{ name: string; origin: string }>(`PRAGMA index_list(${e.tableName})`);
      expect(indices.filter((i) => i.origin === 'c').map((i) => i.name).sort()).toEqual((e.indices ?? []).map((i) => i.name).sort());
      const keys = await db.query<{ id: number }>(`PRAGMA foreign_key_list(${e.tableName})`);
      expect(keys).toHaveLength(e.foreignKeys?.length ?? 0);
    }
    for (const e of version > 2 ? room(version).entities : []) {
      expect(await db.query(`SELECT count(*) AS n FROM ${e.tableName}`)).toEqual([{ n: 1 }]);
    }
    expect(await db.query('PRAGMA foreign_key_check')).toEqual([]);
  });

  it('turns version 2 folders into pages', async () => {
    await makeOldDatabase(platform, 2);
    await upgradeDatabase(platform.db);
    expect(await platform.db.query('SELECT id, parentId, icon FROM pages ORDER BY id')).toEqual([
      { id: 'folders', parentId: null, icon: '📓' },
      { id: 'pages', parentId: 'folders', icon: null },
    ]);
    expect(await platform.db.query("SELECT childPageId FROM blocks WHERE pageId = 'folders' AND type = 'PAGE'")).toEqual([{ childPageId: 'pages' }]);
  });

  it.each([
    [13, /newer/],
    [1, /isn't one/],
  ])('leaves version %i alone', async (version, message) => {
    await platform.db.open();
    await platform.db.write([{ sql: 'CREATE TABLE pages (id TEXT)' }, { sql: `PRAGMA user_version = ${version}` }]);
    await expect(upgradeDatabase(platform.db)).rejects.toThrow(message);
    expect(await platform.db.query('PRAGMA user_version')).toEqual([{ user_version: version }]);
  });
});

describe('settings', () => {
  it('reads and writes the bytes Android DataStore does', async () => {
    // Each entry is length, key, value: theme = "DARK", dynamic_color = true, last_backup_at = 300L,
    // and an int called "fut" that this version doesn't know.
    const hex = [
      '0a0f0a057468656d6512062a044441524b',
      '0a130a0d64796e616d69635f636f6c6f7212020801',
      '0a150a0e6c6173745f6261636b75705f6174120320ac02',
      '0a090a0366757412021807',
    ].join('');
    const android = Uint8Array.from(Buffer.from(hex, 'hex'));
    expect(encodePreferences(decodePreferences(android))).toEqual(android);
    await platform.files.write('settings/settings.preferences_pb', android);
    const first = await loadSettings(platform.files);
    expect([first.get('theme'), first.get('dynamic_color'), first.get('last_backup_at'), first.get('user_name')]).toEqual(['DARK', true, 300, null]);

    await Promise.all([
      first.set('user_name', 'Zoë'),
      first.set('last_backup_at', 1796728516745),
      first.set('theme', null),
      first.set('dynamic_color', false),
    ]);
    const again = await loadSettings(platform.files);
    expect([again.get('theme'), again.get('dynamic_color'), again.get('last_backup_at'), again.get('user_name')]).toEqual([null, false, 1796728516745, 'Zoë']);
    expect(decodePreferences(await platform.files.read('settings/settings.preferences_pb')).has('fut')).toBe(true);
    expect(await platform.files.list('settings')).toEqual(['settings.preferences_pb']);
  });
});

/** Everything a backup covers, for comparing before and after. */
async function contents({ db, files }: Platform) {
  const all: Record<string, unknown> = {
    pages: await db.query('SELECT id, title FROM pages'),
    version: await db.query('PRAGMA user_version'),
  };
  for (const dir of ['files/note_images', 'files/project_photos', 'files/reminder_photos', 'settings']) {
    for (const name of (await files.list(dir)).sort()) all[`${dir}/${name}`] = Buffer.from(await files.read(`${dir}/${name}`)).toString('hex');
  }
  return all;
}

async function fill(p: Platform, label: string, dirs: string[], theme: string) {
  const { settings } = await openData(p);
  await settings.set('theme', theme);
  await p.db.write([
    {
      sql: "INSERT INTO pages (id, title, isFavorite, sortOrder, createdAt, updatedAt, ink, paper) VALUES (?, ?, 0, 1, 1, 1, '', 'BLANK')",
      params: [label, label],
    },
  ]);
  for (const dir of dirs) await p.files.write(`files/${dir}/${label}.jpg`, new TextEncoder().encode(label));
}

/** Catches the .zip that would have gone to a save dialog. */
async function backupOf(p: Platform): Promise<Uint8Array> {
  let bytes = new Uint8Array();
  const exportFile = async (from: string) => {
    bytes = Uint8Array.from(await p.files.read(from));
    return true;
  };
  await exportBackup({ ...p, files: { ...p.files, exportFile } }, '2.0.0');
  return bytes;
}

describe('backup and restore', () => {
  it('names backups like the Kotlin app', () => {
    expect(backupName(new Date(2026, 11, 8, 5, 5))).toBe('Onespace backup 2026-12-08 0505.zip');
  });

  it('round-trips everything and replaces what was there', async () => {
    await fill(platform, 'new', ['note_images', 'reminder_photos'], 'DARK');
    const zip = await backupOf(platform);
    expect(await platform.files.list('cache/backup')).toEqual([]);

    const other = await createWebPlatform();
    await fill(other, 'old', ['note_images', 'project_photos'], 'LIGHT');
    await other.files.write('in.zip', zip);
    expect(await inspectBackup(other, 'in.zip')).toMatchObject({ format: 1, app: 'Onespace', schema: 12, pages: 1, photos: 2 });
    expect((await other.archives.list('in.zip')).sort()).toEqual([
      'database/onespace.db',
      'files/note_images/new.jpg',
      'files/reminder_photos/new.jpg',
      'manifest.json',
      'settings/settings.preferences_pb',
    ]);
    await restoreBackup(other, 'in.zip');
    expect(await contents(other)).toEqual(await contents(platform));
    expect((await openData(other)).settings.get('theme')).toBe('DARK');
  });

  it('refuses other files and newer backups', async () => {
    const { archives, files } = platform;
    await files.write('photo.zip', new Uint8Array(100));
    await archives.create('other.zip', [{ path: 'readme.txt', text: 'hi' }]);
    await archives.create('newer.zip', [{ path: 'manifest.json', text: '{"app":"Onespace","schema":13}' }]);
    await expect(inspectBackup(platform, 'photo.zip')).rejects.toThrow("isn't an Onespace backup");
    await expect(inspectBackup(platform, 'other.zip')).rejects.toThrow("isn't an Onespace backup");
    await expect(inspectBackup(platform, 'newer.zip')).rejects.toThrow('newer version');
  });

  it('puts everything back when the backup turns out to be bad', async () => {
    await fill(platform, 'old', ['note_images'], 'LIGHT');
    const before = await contents(platform);
    const { archives, files } = platform;
    await files.write('bad.db', new Uint8Array(8192).fill(7));
    const blank = await createWebPlatform();
    await blank.db.open();
    await blank.db.write([{ sql: 'CREATE TABLE other (id TEXT)' }]);
    await blank.db.snapshot('foreign.db');
    await files.write('foreign.db', await blank.files.read('foreign.db'));
    for (const database of [null, 'bad.db', 'foreign.db']) {
      await archives.create('bad.zip', [
        { path: 'manifest.json', text: '{"app":"Onespace","schema":12}' },
        ...(database ? [{ path: 'database/onespace.db', file: database }] : []),
        { path: 'files/project_photos/x.jpg', text: 'x' },
      ]);
      await expect(restoreBackup(platform, 'bad.zip')).rejects.toThrow();
      expect(await contents(platform)).toEqual(before);
    }
  });

  it('never leaves a mix of old and new, wherever the app stops', { timeout: 120_000 }, async () => {
    await fill(platform, 'new', ['note_images', 'reminder_photos'], 'DARK');
    const zip = await backupOf(platform);
    const after = await contents(platform);
    let finished = false;
    let undone = 0;
    for (let steps = 0; !finished; steps++) {
      const p = await createWebPlatform();
      await fill(p, 'old', ['note_images', 'project_photos'], 'LIGHT');
      await p.files.write('in.zip', zip);
      const before = await contents(p);
      // After this many calls the app is "gone": every later call fails too, so nothing gets cleaned up.
      let left = steps;
      const dying = <T extends object>(target: T): T =>
        new Proxy(target, {
          get: (t, key) => async (...args: unknown[]) => {
            if (left-- <= 0) throw new Error('stopped');
            return (t[key as keyof T] as (...a: unknown[]) => unknown)(...args);
          },
        });
      const mortal = { ...p, db: dying(p.db), files: dying(p.files), archives: dying(p.archives) };
      finished = await restoreBackup(mortal, 'in.zip').then(() => true, () => false);
      // The next start can be cut short as well.
      left = steps % 12;
      await openData(mortal).catch(() => undefined);
      await openData(p);
      const now = await contents(p);
      if (JSON.stringify(now) === JSON.stringify(before)) undone++;
      else expect(now).toEqual(after);
      expect(await p.files.list('restore')).toEqual([]);
    }
    expect(undone).toBeGreaterThan(20);
  });

  // ONESPACE_BACKUPS is a folder of backups from the Kotlin app. They are only read.
  const folder = process.env.ONESPACE_BACKUPS;
  it.skipIf(!folder).each(folder ? readdirSync(folder).filter((f) => f.endsWith('.zip')) : ['(none)'])(
    'restores the real %s',
    { timeout: 120_000 },
    async (name) => {
      await openData(platform);
      await platform.files.write('in.zip', readFileSync(`${folder}/${name}`));
      const { pages, reminders, projects, upkeep, countdowns, photos } = await inspectBackup(platform, 'in.zip');
      await restoreBackup(platform, 'in.zip');
      const { settings } = await openData(platform);
      expect(await countData(platform)).toEqual({ pages, reminders, projects, upkeep, countdowns, photos });
      expect(await platform.db.query('PRAGMA foreign_key_check')).toEqual([]);
      expect(await platform.db.query('PRAGMA user_version')).toEqual([{ user_version: 12 }]);
      const raw = await platform.files.read('settings/settings.preferences_pb');
      expect(encodePreferences(decodePreferences(raw))).toEqual(raw);
      expect(settings.get('onboarded_v2')).toBe(true);
    },
  );
});
