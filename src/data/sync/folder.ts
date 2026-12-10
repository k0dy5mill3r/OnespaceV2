import type { FolderRef, Platform } from '../../platform';
import { neededPhotos, storedPhotos, type MergeDevice } from './engine';
import { hashOf, packDevice, partHashes, readDevice, readPartByHash, unpackDevice, type DeviceState } from './state';
import { readState } from './track';

/**
 * Syncing through a folder that something else keeps the same everywhere: OneDrive, iCloud Drive, Syncthing.
 *
 *   Onespace Sync/devices/<device>.zip         all its rows and deletions; only that device writes it, so nothing clashes
 *   Onespace Sync/parts/<device>/<hash>.json   handwriting and placed items, named by what's in them
 *   Onespace Sync/photos/note_images/…         shared: a photo never changes once it has a name
 *
 * Files can arrive in any order or half-written. Whatever can't be read or found yet is tried again later.
 */

const ROOT = 'Onespace Sync';
const WORK = 'cache/sync';
const MEMORY = 'device/folder.json';
const UNUSED_FOR = 7 * 86_400_000;

/** What this device saw and wrote last time, to leave alone what hasn't changed. */
interface Memory {
  folder: string;
  replica: string;
  /** By device file: its size and time when it was last merged completely. */
  seen: Record<string, string>;
  published: string;
  seq: number;
  /** Photos no device shows anymore, and since when. */
  unused: Record<string, number>;
}

export interface SyncOutcome {
  changed: number;
  conflicts: number;
  /** What's still missing, in words; empty when everything arrived. */
  waiting: string;
  devices: { name: string; writtenAt: number }[];
}

async function remember({ files }: Platform, folder: string, replica: string): Promise<Memory> {
  const empty: Memory = { folder, replica, seen: {}, published: '', seq: -1, unused: {} };
  if (!(await files.list('device')).includes('folder.json')) return empty;
  try {
    const memory = JSON.parse(new TextDecoder().decode(await files.read(MEMORY))) as Memory;
    return memory.folder === folder && memory.replica === replica ? memory : empty;
  } catch {
    return empty;
  }
}

/** What others need to know. The time, and bases they can do without, don't make it different. */
const fingerprint = (state: DeviceState) => {
  const tables = { ...state.tables };
  for (const t of Object.keys(tables) as (keyof typeof tables)[]) tables[t] = new Map([...tables[t]].map(([id, r]) => [id, { ...r, base: null }]));
  return hashOf(packDevice({ ...state, writtenAt: 0, tables }));
};

export interface FolderSync {
  platform: Platform;
  folder: FolderRef;
  name: string;
  /** Names this device had before a restore. Their files are merged once more and then removed. */
  retired: readonly string[];
  merge: MergeDevice;
  onRetired: (replica: string) => Promise<void>;
}

export async function syncFolder({ platform, folder, name, retired, merge, onRetired }: FolderSync): Promise<SyncOutcome> {
  const { archives, db, files } = platform;
  const folders = platform.folders!;
  // Choosing the sync folder itself on the second device means the same place.
  const root = folder.name === ROOT ? '' : `${ROOT}/`;
  const { replica } = await readState(db);
  const memory = await remember(platform, folder.id, replica);
  const out: SyncOutcome = { changed: 0, conflicts: 0, waiting: '', devices: [] };
  const text = async (path: string, to: string) => {
    await folders.copyIn(folder.id, path, to);
    const bytes = await files.read(to);
    await files.remove(to);
    return new TextDecoder().decode(bytes);
  };

  // ---------- Reading what the others have

  const found = (await folders.list(folder.id, `${root}devices`)).filter((e) => /^[\da-f]{12}\.zip$/.test(e.name));
  const done: string[] = [];
  let problem: unknown = null;
  let received = false;
  for (const entry of found) {
    const from = entry.name.slice(0, -4);
    const mark = `${entry.size} ${entry.modifiedAt}`;
    if (from === replica) continue;
    if (memory.seen[from] === mark) {
      done.push(from);
      continue;
    }
    const zip = `${WORK}/${entry.name}`;
    let state: string | null;
    try {
      await folders.copyIn(folder.id, `${root}devices/${entry.name}`, zip);
      state = await archives.readText(zip, 'state.json');
    } catch {
      state = null;
    } finally {
      await files.remove(zip);
    }
    if (state === null) {
      out.waiting = 'A file from another device is still arriving.';
      continue;
    }
    try {
      const device = unpackDevice(state);
      out.devices.push({ name: device.name, writtenAt: device.writtenAt });
      const parts = new Set((await folders.list(folder.id, `${root}parts/${from}`)).map((e) => e.name));
      const result = await merge(device, async (hash) => (parts.has(`${hash}.json`) ? text(`${root}parts/${from}/${hash}.json`, `${WORK}/part.json`).catch(() => null) : null));
      out.changed += result.changed;
      out.conflicts += result.conflicts;
      received = true;
      if (result.incomplete) out.waiting = `Handwriting from ${device.name} is still arriving.`;
      else {
        memory.seen[from] = mark;
        done.push(from);
      }
    } catch (error) {
      // The other devices still get their turn, and this one's changes still go out.
      problem ??= error;
    }
  }

  // ---------- Writing what this one has

  const ours = found.some((e) => e.name === `${replica}.zip`);
  const { seq } = await readState(db);
  const photosMissing = received || seq !== memory.seq || !ours || Object.keys(memory.unused).length > 0 ? await swapPhotos() : 0;
  if (photosMissing > 0) out.waiting ||= photosMissing === 1 ? 'One photo is still arriving.' : `${photosMissing} photos are still arriving.`;

  if (received || seq !== memory.seq || !ours) {
    const state = await readDevice(db, name);
    const print = await fingerprint(state);
    if (print !== memory.published || !ours) {
      const dir = `${root}parts/${replica}`;
      const wanted = partHashes(state.tables);
      const there = new Set((await folders.list(folder.id, dir)).map((e) => e.name));
      for (const hash of wanted) {
        if (there.has(`${hash}.json`)) continue;
        const part = await readPartByHash(db, hash);
        // Changed since: the next round has the new one.
        if (part === null) continue;
        await files.write(`${WORK}/part.json`, new TextEncoder().encode(part));
        await folders.copyOut(`${WORK}/part.json`, folder.id, `${dir}/${hash}.json`);
      }
      const manifest = { app: 'Onespace', kind: 'sync', device: name, writtenAt: state.writtenAt };
      await archives.create(`${WORK}/own.zip`, [{ path: 'manifest.json', text: JSON.stringify(manifest) }, { path: 'state.json', text: packDevice(state) }]);
      await folders.copyOut(`${WORK}/own.zip`, folder.id, `${root}devices/${replica}.zip`);
      for (const file of there) if (!wanted.has(file.replace(/\.json$/, ''))) await folders.remove(folder.id, `${dir}/${file}`);
      memory.published = print;
    }
    memory.seq = state.seq;
  }

  for (const old of retired) {
    if (found.some((e) => e.name === `${old}.zip`)) {
      if (!done.includes(old)) continue;
      await folders.remove(folder.id, `${root}devices/${old}.zip`);
      for (const part of await folders.list(folder.id, `${root}parts/${old}`)) await folders.remove(folder.id, `${root}parts/${old}/${part.name}`);
      delete memory.seen[old];
    }
    await onRetired(old);
  }
  // Photos still to come need another look even when nothing else changes.
  if (photosMissing > 0) memory.seq = -1;
  await files.remove(WORK);
  await files.write(MEMORY, new TextEncoder().encode(JSON.stringify(memory)));
  if (problem) throw problem;
  return out;

  async function swapPhotos(): Promise<number> {
    const [needed, stored] = [await neededPhotos(platform), await storedPhotos(platform)];
    const shared = new Set<string>();
    for (const dir of ['note_images', 'project_photos', 'reminder_photos']) {
      for (const e of await folders.list(folder.id, `${root}photos/${dir}`)) if (e.size > 0 || platform.os === 'ios') shared.add(`${dir}/${e.name}`);
    }
    let missing = 0;
    for (const photo of needed) {
      const path = `${root}photos/${photo}`;
      if (stored.has(photo)) {
        if (!shared.has(photo)) await folders.copyOut(`files/${photo}`, folder.id, path);
      } else if (!shared.has(photo) || !(await folders.copyIn(folder.id, path, `files/${photo}`).then(() => true, () => false))) missing++;
    }
    // Once every device's data is here, what none of it shows can go. A week later, in case someone brings it back.
    const everyone = found.every((e) => e.name === `${replica}.zip` || done.includes(e.name.slice(0, -4)));
    const unused: Memory['unused'] = {};
    for (const photo of shared) {
      if (needed.has(photo) || photo.endsWith('.part')) continue;
      const since = memory.unused[photo] ?? Date.now();
      if (everyone && Date.now() - since > UNUSED_FOR) await folders.remove(folder.id, `${root}photos/${photo}`);
      else unused[photo] = since;
    }
    memory.unused = unused;
    return missing;
  }
}
