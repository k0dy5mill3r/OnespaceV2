import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { runDeviceCheck } from '../app/deviceCheck';
import type { Platform } from './types';
import { bindable } from './shared';
import { createWebPlatform } from './web';

const SCHEMA = 'legacy/android-native/app/schemas/app.onespace.data.db.OnespaceDatabase/12.json';

let platform: Platform;
beforeEach(async () => {
  platform = await createWebPlatform();
  await platform.db.open();
});

describe('layering', () => {
  it('keeps system packages inside src/platform', () => {
    const offenders = readdirSync('src', { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.startsWith(`platform${sep}`))
      .filter((f) => /from\s+'(@tauri-apps|@capacitor|@capawesome|@sqlite\.org)|platform\/(tauri|capacitor|web|zip|shared)'/.test(readFileSync(join('src', f), 'utf8')))
      .map((f) => relative('.', f));
    expect(offenders).toEqual([]);
  });
});

describe('web adapter', () => {
  it('passes the on-device check', async () => {
    const results = await runDeviceCheck(platform);
    expect(results.filter((r) => !r.ok)).toEqual([]);
  });

  it('holds the Android app’s version 12 schema through a copy and restore', async () => {
    const { database } = JSON.parse(readFileSync(SCHEMA, 'utf8'));
    const statements = database.entities.flatMap((e: { tableName: string; createSql: string; indices?: { createSql: string }[] }) =>
      [e.createSql, ...(e.indices ?? []).map((i) => i.createSql)].map((sql) => ({ sql: sql.replaceAll('${TABLE_NAME}', e.tableName) })),
    );
    await platform.db.write([...statements, ...database.setupQueries.map((sql: string) => ({ sql })), { sql: 'PRAGMA user_version = 12' }]);
    await platform.db.snapshot('backup.db');
    await platform.db.close();
    await platform.db.open();
    expect(await platform.db.query('SELECT name FROM sqlite_master')).toEqual([]);

    await platform.db.replace('backup.db');
    expect(await platform.db.query('PRAGMA user_version')).toEqual([{ user_version: 12 }]);
    expect(await platform.db.query('SELECT identity_hash FROM room_master_table')).toEqual([{ identity_hash: database.identityHash }]);
    await expect(
      platform.db.write([{ sql: "INSERT INTO blocks VALUES ('b', 'no-page', 'PARAGRAPH', '', 0, 0, NULL, 1)" }]),
    ).rejects.toThrow(/FOREIGN KEY/);
  });

  it('stores missing and impossible numbers as NULL, and leaves real ones alone', async () => {
    expect(bindable([undefined, NaN, Infinity, -Infinity, null, 0, '', false, true, 1_733_000_000_000])).toEqual([null, null, null, null, null, 0, '', 0, 1, 1_733_000_000_000]);
    await platform.db.write([{ sql: 'CREATE TABLE t (a INTEGER, b INTEGER)' }, { sql: 'INSERT INTO t VALUES (?, ?)', params: [NaN, 1_733_000_000_000] }]);
    expect(await platform.db.query('SELECT a, b FROM t')).toEqual([{ a: null, b: 1_733_000_000_000 }]);
  });

  it('refuses damaged zips and unsafe paths', async () => {
    const { archives, files } = platform;
    await archives.create('ok.zip', [{ path: 'a.txt', text: 'hello hello hello' }]);
    const bytes = await files.read('ok.zip');
    const damaged = bytes.slice();
    damaged[37]! ^= 0xff; // inside the compressed data
    await files.write('bad.zip', damaged);
    await expect(archives.extract('bad.zip', 'out')).rejects.toThrow();

    const escaping = Uint8Array.from(Buffer.from(Buffer.from(bytes).toString('latin1').replaceAll('a.txt', '../ab'), 'latin1'));
    await files.write('escape.zip', escaping);
    await expect(archives.extract('escape.zip', 'out')).rejects.toThrow(/Unsafe path/);
    await expect(files.read('../secret')).rejects.toThrow(/Unsafe path/);
  });
});
