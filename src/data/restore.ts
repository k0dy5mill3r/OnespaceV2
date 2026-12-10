import type { Platform } from '../platform';
import { PHOTO_DIRS } from './backup';
import { renameReplica, trackChanges } from './sync/track';
import { upgradeDatabase } from './upgrade';

/**
 * Restoring replaces everything, so it can always be undone until the last step. The current data
 * moves to `restore/previous`, and the journal says what was there. While the journal exists the
 * restore isn't finished: if the app stops halfway, the next start puts everything back.
 */

const DIR = 'restore';
const INCOMING = `${DIR}/incoming`;
const PREVIOUS = `${DIR}/previous`;
const JOURNAL = 'journal.json';
const DATABASE = 'onespace.db';
const PARTS = [...PHOTO_DIRS, 'settings'];

export async function restoreBackup(platform: Platform, archive: string): Promise<void> {
  const { archives, db, files } = platform;
  const hasFiles = async (dir: string) => (await files.list(dir)).length > 0;

  await undoUnfinishedRestore(platform);
  let present: string[];
  try {
    await archives.extract(archive, INCOMING);
    if (!(await files.list(`${INCOMING}/database`)).includes(DATABASE)) throw new Error('The backup has no database in it.');
    await db.snapshot(`${PREVIOUS}/${DATABASE}`);
    present = [];
    for (const part of PARTS) if (await hasFiles(part)) present.push(part);
    await files.write(`${DIR}/${JOURNAL}`, new TextEncoder().encode(JSON.stringify({ present })));
  } catch (error) {
    await files.remove(DIR);
    throw error;
  }

  try {
    for (const part of PARTS) {
      if (present.includes(part)) await files.move(part, `${PREVIOUS}/${part}`);
      if (await hasFiles(`${INCOMING}/${part}`)) await files.move(`${INCOMING}/${part}`, part);
    }
    await db.replace(`${INCOMING}/database/${DATABASE}`);
    await upgradeDatabase(db, { mustHaveData: true });
    // Other devices know later changes by this device's old name, so it goes on under a new one.
    await trackChanges(db);
    await renameReplica(db);
  } catch (error) {
    await undoUnfinishedRestore(platform);
    throw error;
  }
  await files.remove(`${DIR}/${JOURNAL}`); // From here on the restore counts as done.
  await files.remove(DIR);
}

/** Puts the data back as it was before a restore that didn't finish. Safe to repeat. */
export async function undoUnfinishedRestore({ db, files }: Platform): Promise<void> {
  if ((await files.list(DIR)).includes(JOURNAL)) {
    const present = readJournal(new TextDecoder().decode(await files.read(`${DIR}/${JOURNAL}`)));
    if (present) {
      for (const part of PARTS) {
        if ((await files.list(`${PREVIOUS}/${part}`)).length > 0) await files.move(`${PREVIOUS}/${part}`, part);
        else if (!present.includes(part)) await files.remove(part);
      }
      if ((await files.list(PREVIOUS)).includes(DATABASE)) await db.replace(`${PREVIOUS}/${DATABASE}`);
    }
    await files.remove(`${DIR}/${JOURNAL}`);
  }
  await files.remove(DIR);
}

/** Null when the app stopped while writing the journal, which is before anything moved. */
function readJournal(text: string): string[] | null {
  try {
    return (JSON.parse(text) as { present: string[] }).present;
  } catch {
    return null;
  }
}
