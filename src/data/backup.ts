import type { ArchiveSource, DatabaseAdapter, FileAdapter, Platform } from '../platform';
import { encryptBackup, ENCRYPTED_EXTENSION } from './backupCrypto';
import { SCHEMA_VERSION } from './schema';

/** manifest.json at the top of every backup. The Kotlin app reads it too: only add optional fields. */
export interface BackupManifest {
  format: number;
  app: string;
  appVersion: string;
  /** The database version inside. */
  schema: number;
  createdAt: number;
  pages: number;
  reminders: number;
  projects: number;
  upkeep: number;
  countdowns: number;
  photos: number;
  bytes: number;
}

export type DataCounts = Pick<BackupManifest, 'pages' | 'reminders' | 'projects' | 'upkeep' | 'countdowns' | 'photos'>;

export const PHOTO_DIRS = ['files/note_images', 'files/project_photos', 'files/reminder_photos'] as const;

const WORK_DIR = 'cache/backup';

async function countRows(db: DatabaseAdapter): Promise<Omit<DataCounts, 'photos'>> {
  const [row] = await db.query<Omit<DataCounts, 'photos'>>(`SELECT
    (SELECT count(*) FROM pages WHERE trashedAt IS NULL) AS pages,
    (SELECT count(*) FROM reminders) AS reminders,
    (SELECT count(*) FROM projects) AS projects,
    (SELECT count(*) FROM assets) + (SELECT count(*) FROM upkeep_tasks) + (SELECT count(*) FROM upkeep_logs) AS upkeep,
    (SELECT count(*) FROM countdowns) AS countdowns`);
  return row!;
}

async function listPhotos(files: FileAdapter): Promise<string[]> {
  const names = await Promise.all(PHOTO_DIRS.map(async (dir) => (await files.list(dir)).map((name) => `${dir}/${name}`)));
  return names.flat();
}

export async function countData(platform: Platform): Promise<DataCounts> {
  return { ...(await countRows(platform.db)), photos: (await listPhotos(platform.files)).length };
}

/**
 * Packs the database, settings and photos into one .zip and hands it to the person to save or share. Null if they cancelled.
 * With a password it's encrypted (backupCrypto.ts) and named "….zip.enc".
 */
export async function exportBackup(platform: Platform, appVersion: string, now = new Date(), password: string | null = null): Promise<BackupManifest | null> {
  const { files } = platform;
  const archive = 'cache/export/backup.zip';
  try {
    const manifest = await exportArchive(platform, appVersion, archive, now);
    if (password) {
      const sealed = `${archive}.${ENCRYPTED_EXTENSION}`;
      await encryptBackup(files, archive, sealed, password);
      await files.remove(archive);
      return (await files.exportFile(sealed, `${backupName(now)}.${ENCRYPTED_EXTENSION}`)) ? manifest : null;
    }
    return (await files.exportFile(archive, backupName(now))) ? manifest : null;
  } finally {
    await files.remove('cache/export');
  }
}

/** Makes the .zip in storage, and returns what went in. */
export async function exportArchive({ archives, db, files }: Platform, appVersion: string, archive: string, now = new Date()): Promise<BackupManifest> {
  const database = `${WORK_DIR}/onespace.db`;
  await files.remove(WORK_DIR);
  try {
    await db.snapshot(database);
    const photos = await listPhotos(files);
    const sizes = await Promise.all([database, ...photos].map((path) => files.size(path)));
    const manifest: BackupManifest = {
      format: 1,
      app: 'Onespace',
      appVersion,
      schema: SCHEMA_VERSION,
      createdAt: now.getTime(),
      ...(await countRows(db)),
      photos: photos.length,
      bytes: sizes.reduce((a, b) => a + b, 0),
    };
    const entries: ArchiveSource[] = [
      { path: 'manifest.json', text: JSON.stringify(manifest) },
      { path: 'database/onespace.db', file: database },
    ];
    if ((await files.list('settings')).includes('settings.preferences_pb')) {
      entries.push({ path: 'settings/settings.preferences_pb', file: 'settings/settings.preferences_pb' });
    }
    entries.push(...photos.map((path) => ({ path, file: path })));
    await archives.create(archive, entries);
    return manifest;
  } finally {
    await files.remove(WORK_DIR);
  }
}

/** The Kotlin app's name pattern, which sorts by date and is how it finds old backups to clear out. */
export function backupName(at: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  return `Onespace backup ${day} ${two(at.getHours())}${two(at.getMinutes())}.zip`;
}

/** Reads a backup's manifest without changing anything, and refuses files Onespace can't restore. */
export async function inspectBackup({ archives }: Platform, archive: string): Promise<BackupManifest> {
  const text = await archives.readText(archive, 'manifest.json').catch(() => null);
  let manifest: Partial<BackupManifest> | null = null;
  try {
    manifest = text && JSON.parse(text);
  } catch {
    // Not JSON, so not ours.
  }
  if (manifest?.app !== 'Onespace') throw new Error("That file isn't an Onespace backup.");
  const full: BackupManifest = {
    format: 1, app: 'Onespace', appVersion: '', schema: 0, createdAt: 0,
    pages: 0, reminders: 0, projects: 0, upkeep: 0, countdowns: 0, photos: 0, bytes: 0,
    ...manifest,
  };
  if (full.schema > SCHEMA_VERSION) {
    throw new Error('This backup was made with a newer version of Onespace. Update the app, then restore it.');
  }
  return full;
}
