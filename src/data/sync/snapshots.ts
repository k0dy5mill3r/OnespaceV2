import type { Platform } from '../../platform';
import { startOfDay } from '../dates';
import { trackChanges, renameReplica } from './track';
import { upgradeDatabase } from '../upgrade';

/**
 * A copy of the database from before each merge, kept on this device. Photos never change once stored, so they
 * aren't copied: those a merge takes out move in here with the copy that still shows them.
 */

const DIR = 'snapshots';
const INDEX = `${DIR}/index.json`;
/** The newest few, and the last of each recent day. */
const NEWEST = 5;
const DAYS = 7;

export interface SafetyCopy {
  at: number;
  /** "Before syncing with Laptop" */
  reason: string;
  /** Paths under files/ that were put aside after this copy was made. */
  photos: string[];
}

const fileOf = (c: SafetyCopy) => `${DIR}/${c.at}.db`;
const asideOf = (photo: string) => `${DIR}/photos/${photo}`;

/** Newest first. */
export async function listCopies({ files }: Platform): Promise<SafetyCopy[]> {
  const names = await files.list(DIR);
  if (!names.includes('index.json')) return [];
  try {
    const all = JSON.parse(new TextDecoder().decode(await files.read(INDEX))) as SafetyCopy[];
    return all.filter((c) => names.includes(`${c.at}.db`)).sort((a, b) => b.at - a.at);
  } catch {
    return [];
  }
}

const save = ({ files }: Platform, copies: SafetyCopy[]) => files.write(INDEX, new TextEncoder().encode(JSON.stringify(copies)));

export async function makeCopy(platform: Platform, reason: string, now = Date.now()): Promise<SafetyCopy> {
  const copies = await listCopies(platform);
  const copy: SafetyCopy = { at: Math.max(now, (copies[0]?.at ?? 0) + 1), reason, photos: [] };
  await platform.db.snapshot(fileOf(copy));
  const days = new Set<number>();
  const kept: SafetyCopy[] = [];
  // Photos set aside after a copy that goes may still be in older copies.
  let passed: string[] = [];
  for (const [i, c] of [copy, ...copies].entries()) {
    const day = startOfDay(c.at);
    if (i < NEWEST || (!days.has(day) && days.size < DAYS)) {
      kept.push({ ...c, photos: [...c.photos, ...passed] });
      passed = [];
    } else {
      await platform.files.remove(fileOf(c));
      passed.push(...c.photos);
    }
    days.add(day);
  }
  // The same photo may have been put aside again since.
  const shown = new Set(kept.flatMap((c) => c.photos));
  for (const photo of passed) if (!shown.has(photo)) await platform.files.remove(asideOf(photo));
  await save(platform, kept);
  return copy;
}

/** Takes photos no row shows anymore out of use, without losing them while a copy remains. */
export async function putAside(platform: Platform, copy: SafetyCopy, photos: readonly string[]): Promise<void> {
  if (photos.length === 0) return;
  for (const photo of photos) await platform.files.move(`files/${photo}`, asideOf(photo));
  const copies = await listCopies(platform);
  await save(platform, copies.map((c) => (c.at === copy.at ? { ...c, photos: [...c.photos, ...photos] } : c)));
}

/** Goes back to a copy, after making one of how things are now. */
export async function restoreCopy(platform: Platform, copy: SafetyCopy): Promise<void> {
  const { db, files } = platform;
  const work = 'cache/copy.db';
  // First, because making a new copy can clear out this one.
  await files.copy(fileOf(copy), work);
  for (const photo of (await listCopies(platform)).filter((c) => c.at >= copy.at).flatMap((c) => c.photos)) {
    const [dir, name] = photo.split('/') as [string, string];
    if ((await files.list(`${DIR}/photos/${dir}`)).includes(name)) await files.copy(asideOf(photo), `files/${photo}`);
  }
  await makeCopy(platform, 'Before going back to an earlier copy');
  await db.replace(work);
  await upgradeDatabase(db, { mustHaveData: true });
  await trackChanges(db);
  await renameReplica(db);
}
