import type { Platform } from '../platform';

export interface CheckResult {
  name: string;
  detail: string;
  ok: boolean;
}

const DIR = 'cache/device-check';

/**
 * Exercises each adapter on the device it's running on. Swaps the database for a copy of
 * itself, so that step only runs while the database is still empty.
 */
export async function runDeviceCheck({ db, files, archives, notifications, tray }: Platform): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  const check = async (name: string, run: () => Promise<string>) => {
    try {
      results.push({ name, detail: await run(), ok: true });
    } catch (error) {
      results.push({ name, detail: error instanceof Error ? error.message : String(error), ok: false });
    }
  };
  const expect = (condition: boolean, message: string) => {
    if (!condition) throw new Error(message);
  };
  const photo = Uint8Array.from({ length: 3_000_000 }, (_, i) => (i * 31 + (i >> 8)) & 0xff);

  await check('Database', async () => {
    await db.open();
    await db.write([
      { sql: 'CREATE TEMP TABLE IF NOT EXISTS device_check (a TEXT, b REAL, c INTEGER, d TEXT)' },
      { sql: 'DELETE FROM device_check' },
      { sql: 'INSERT INTO device_check VALUES (?, ?, ?, ?)', params: ['[📓]', 1.5, true, null] },
    ]);
    const failed = await db
      .write([{ sql: "INSERT INTO device_check VALUES ('x', 0, 0, NULL)" }, { sql: 'INSERT INTO missing_table VALUES (1)' }])
      .then(() => false, () => true);
    const rows = await db.query<{ a: string; b: number; c: number; d: null }>('SELECT * FROM device_check');
    const row = rows[0];
    expect(failed && rows.length === 1, 'A failed write was not rolled back.');
    expect(row?.a === '[📓]' && row.b === 1.5 && row.c === 1 && row.d === null, `Values changed: ${JSON.stringify(row)}`);
    const [version] = await db.query<{ v: string }>('SELECT sqlite_version() AS v');
    return `SQLite ${version?.v}`;
  });
  await check('Files', async () => {
    await files.write(`${DIR}/photo.jpg`, photo);
    const back = await files.read(`${DIR}/photo.jpg`);
    expect(back.length === photo.length && back.every((b, i) => b === photo[i]), 'The file came back different.');
    expect((await files.list(DIR)).includes('photo.jpg'), 'The file is not listed.');
    return `${back.length.toLocaleString()} bytes written and read`;
  });
  await check('Database copy and restore', async () => {
    if ((await db.query('SELECT 1 FROM sqlite_master LIMIT 1')).length > 0) return 'Skipped: the database is in use';
    await db.snapshot(`${DIR}/onespace.db`);
    await db.replace(`${DIR}/onespace.db`);
    await files.write(`${DIR}/broken.db`, photo.slice(0, 8192));
    const refused = await db.replace(`${DIR}/broken.db`).then(() => false, () => true);
    expect(refused, 'A broken database was accepted.');
    await db.query('SELECT count(*) FROM sqlite_master');
    return 'Restores a good copy, refuses a broken one';
  });
  await check('Zip', async () => {
    await archives.create(`${DIR}/test.zip`, [
      { path: 'manifest.json', text: '{"app":"Onespace"}' },
      { path: 'files/note_images/photo.jpg', file: `${DIR}/photo.jpg` },
    ]);
    const names = await archives.list(`${DIR}/test.zip`);
    expect(names.join() === 'manifest.json,files/note_images/photo.jpg', `Unexpected entries: ${names.join()}`);
    expect((await archives.readText(`${DIR}/test.zip`, 'manifest.json')) === '{"app":"Onespace"}', 'The manifest changed.');
    await archives.extract(`${DIR}/test.zip`, `${DIR}/out`);
    const back = await files.read(`${DIR}/out/files/note_images/photo.jpg`);
    expect(back.length === photo.length && back.every((b, i) => b === photo[i]), 'The photo came back different.');
    return 'Packed and unpacked';
  });
  await check('Clean up', async () => {
    await files.remove(DIR);
    expect((await files.list(DIR)).length === 0, 'Files were left behind.');
    return 'Scratch files removed';
  });
  await check('Notifications', async () => {
    const when = notifications.survivesExit ? 'even when closed' : 'while running';
    return `Permission: ${await notifications.permission()}; delivered ${when}`;
  });
  results.push({ name: 'System tray', detail: tray ? 'Available' : 'Not on this system', ok: true });
  return results;
}
