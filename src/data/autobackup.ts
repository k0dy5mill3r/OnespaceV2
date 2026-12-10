import type { FolderRef, Platform } from '../platform';
import { backupName, exportArchive } from './backup';
import { startOfDay } from './dates';
import type { Device } from './device';

/**
 * Backups nobody has to think of: once a day while Onespace runs, and when quitting on desktop. They're ordinary
 * backup files, kept in storage and, if chosen, in a folder too. The oldest go when there are more than `keep`.
 */

export const BACKUP_DIR = 'backups';
const NAME = /^Onespace backup (\d{4})-(\d\d)-(\d\d) (\d\d)(\d\d)\.zip$/;

export interface StoredBackup {
  name: string;
  at: number;
  size: number;
}

const timeIn = (name: string): number | null => {
  const m = NAME.exec(name)?.slice(1).map(Number) as [number, number, number, number, number] | undefined;
  return m ? new Date(m[0], m[1] - 1, m[2], m[3], m[4]).getTime() : null;
};

/** Newest first. */
export async function listBackups({ files }: Platform): Promise<StoredBackup[]> {
  const out: StoredBackup[] = [];
  for (const name of await files.list(BACKUP_DIR)) {
    const at = timeIn(name);
    if (at !== null) out.push({ name, at, size: await files.size(`${BACKUP_DIR}/${name}`) });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Those beyond the newest `keep`. The one just `made` counts as newest even if the clock went back. Anything not named like a backup is someone else's. */
export const tooMany = (names: readonly string[], keep: number, made?: string): string[] =>
  names.filter((n) => NAME.test(n) && n !== made).sort().reverse().slice(Math.max(1, keep) - (made ? 1 : 0));

/** Changes whenever the data does, whether edited here or merged in. */
async function stateOf({ db }: Platform): Promise<string> {
  const [row] = await db.query<{ seq: string; rows: number; last: number }>(
    "SELECT (SELECT value FROM sync_state WHERE key = 'replica') || ' ' || (SELECT value FROM sync_state WHERE key = 'seq') AS seq, count(*) AS rows, max(stamp) AS last FROM sync_rows",
  );
  return `${row!.seq} ${row!.rows} ${row!.last}`;
}

/** Every device gets its own folder, so devices sharing one don't clear out each other's backups. */
const placeIn = (device: string) => `Onespace Backups/${device.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'Device'}`;

export interface BackupHooks {
  version: string;
  deviceName: () => string;
  flush: () => Promise<void>;
  /** Keeps merges and restores out while it runs. */
  exclusively: <T>(work: () => Promise<T>) => Promise<T>;
  onProblem: (error: unknown) => void;
}

export interface BackupService {
  /** Always makes one. */
  backUpNow(): Promise<void>;
  /** Makes one if that's turned on and something changed. */
  beforeQuitting(): Promise<void>;
  setFolder(folder: FolderRef | null): Promise<void>;
  stop(): void;
}

export function startBackups(platform: Platform, device: Device, hooks: BackupHooks): BackupService {
  const { files, folders } = platform;
  const save = (changes: Partial<ReturnType<Device['get']>['backup']>) => device.set({ backup: { ...device.get().backup, ...changes } });

  const make = async () => {
    await hooks.flush();
    await hooks.exclusively(async () => {
      const now = new Date();
      const name = backupName(now);
      const path = `${BACKUP_DIR}/${name}`;
      const of = await stateOf(platform);
      await files.remove(`${path}.part`);
      try {
        await exportArchive(platform, hooks.version, `${path}.part`, now);
        await files.move(`${path}.part`, path);
      } catch (error) {
        await files.remove(`${path}.part`);
        throw error;
      }
      await save({ lastAt: now.getTime(), lastOf: of });
      const { keep, folder } = device.get().backup;
      for (const old of tooMany(await files.list(BACKUP_DIR), keep, name)) await files.remove(`${BACKUP_DIR}/${old}`);
      if (!folder || !folders) return;
      const dir = placeIn(hooks.deviceName());
      await folders.copyOut(path, folder.id, `${dir}/${name}`);
      for (const old of tooMany((await folders.list(folder.id, dir)).map((e) => e.name), keep, name)) await folders.remove(folder.id, `${dir}/${old}`);
    });
  };
  let making: Promise<void> | null = null;
  const backUpNow = () => (making ??= make().finally(() => (making = null)));
  const changed = async () => (await stateOf(platform)) !== device.get().backup.lastOf;

  const daily = async () => {
    const { backup } = device.get();
    if (backup.daily && startOfDay(backup.lastAt) !== startOfDay(Date.now()) && (await changed())) await backUpNow();
  };
  const check = () => void daily().catch(hooks.onProblem);
  // Not while everything is still opening.
  const first = setTimeout(check, 20_000);
  const hourly = setInterval(check, 3_600_000);
  return {
    backUpNow,
    async beforeQuitting() {
      if (device.get().backup.onQuit && (await changed())) await backUpNow();
    },
    setFolder: (folder) => save({ folder }),
    stop() {
      clearTimeout(first);
      clearInterval(hourly);
    },
  };
}
