import type { Platform } from '../../platform';
import type { CloudId } from '../device';
import { SCHEMA_VERSION } from '../schema';
import { neededPhotos, storedPhotos, type MergeDevice } from './engine';
import type { SyncOutcome } from './folder';
import { covers } from './merge';
import { hashOf, packDevice, partHashes, readDevice, readPartByHash, SYNC_FORMAT, unpackDevice, type DeviceState } from './state';
import { BUNDLE, type CloudFile, type CloudKind, type CloudStore } from './stores';
import { COLUMNS, PART_TABLES, readState, ROW_TABLES } from './track';

/**
 * Syncing through the person's own cloud storage, without an app that keeps a folder the same:
 *
 *   onespace-sync.zip     every row and deletion, as all devices together know them
 *   parts/<hash>.json     handwriting and placed items, named by what's in them
 *   photos/<dir>/<name>   a photo never changes once it has a name
 *
 * Each device merges the bundle into its own data and puts the result back if that says more. Two may do so at once,
 * and Google Drive can't refuse the second, whose bundle then lacks what the first one added. The first makes that
 * good: it finds a bundle it didn't write, merges it, and sees that its own changes are missing from it.
 */

/** The bundle isn't any one device's: the one that wrote it last may still lack handwriting that's mentioned in it. */
const EVERYONE = 'everyone';
const WORK = 'cache/cloud';
const DAY = 86_400_000;
const UNUSED_FOR = 7 * DAY;
const ATTEMPTS = 4;

/** What this device saw and wrote last time, so a check that finds nothing new is a single request. */
interface Memory {
  replica: string;
  /** The bundle whose contents this device has, and what's in it (see `contents`). */
  bundle: string;
  print: string;
  /** This device's data when that bundle had all of it. */
  data: string;
  /** The photos shown here, when all of them were both here and in the cloud. */
  photos: string;
  /** When everything was last compared, changed or not: files can be deleted by hand. */
  checkedAt: number;
  /** Files nothing needs anymore, and since when. */
  unused: Record<string, number>;
}

const memoryFile = (service: CloudId) => `cloud-${service}.json`;

async function remember({ files }: Platform, service: CloudId, replica: string): Promise<Memory> {
  const empty: Memory = { replica, bundle: '', print: '', data: '', photos: '', checkedAt: 0, unused: {} };
  if (!(await files.list('device')).includes(memoryFile(service))) return empty;
  try {
    const memory = JSON.parse(new TextDecoder().decode(await files.read(`device/${memoryFile(service)}`))) as Memory;
    return memory.replica === replica ? memory : empty;
  } catch {
    return empty;
  }
}

/** After signing in again, possibly to another account. */
export const forgetCloud = ({ files }: Platform, service: CloudId): Promise<void> => files.remove(`device/${memoryFile(service)}`);

/** Changes with any row, also one another transport brought, which `seq` doesn't count. */
async function dataMark(db: Platform['db']): Promise<string> {
  const { seq } = await readState(db);
  const [rows] = await db.query<{ n: number; s: number | null }>('SELECT count(*) AS n, sum(stamp % 1000000007) AS s FROM sync_rows');
  return `${seq} ${rows!.n} ${rows!.s ?? 0}`;
}

/** The same for two devices that have the same data, whoever wrote it and in whatever order. */
function contents({ tables }: DeviceState): Promise<string> {
  const byKey = <T>(entries: Iterable<[string, T]>) => [...entries].sort(([a], [b]) => (a < b ? -1 : 1));
  const rows = [...ROW_TABLES, ...PART_TABLES].map((t) =>
    byKey(tables[t]).map(([id, { vv, row }]) => [id, byKey(Object.entries(vv)), row && (t === 'ink' || t === 'items' ? ['hash'] : COLUMNS[t]).map((c) => row[c] ?? null)]),
  );
  return hashOf(JSON.stringify(rows));
}

/** Handwriting that couldn't be fetched stays in the bundle as it is, unless what's here is newer. */
function carryOver(state: DeviceState, from: DeviceState): void {
  for (const part of PART_TABLES) {
    for (const [id, theirs] of from.tables[part]) {
      const mine = state.tables[part].get(id);
      if (!state.tables.pages.get(id)?.row || mine?.row?.hash === theirs.row?.hash) continue;
      if (!mine || !covers(mine.vv, theirs.vv) || covers(theirs.vv, mine.vv)) state.tables[part].set(id, theirs);
    }
  }
}

export interface CloudSync {
  platform: Platform;
  service: CloudId;
  store: CloudStore;
  name: string;
  merge: MergeDevice;
}

export async function syncCloud({ platform, service, store, name, merge }: CloudSync): Promise<SyncOutcome> {
  const { archives, db, files } = platform;
  const { replica, seq } = await readState(db);
  const memory = await remember(platform, service, replica);
  const out: SyncOutcome = { changed: 0, conflicts: 0, waiting: '', devices: [] };
  const byId = (a: CloudFile, b: CloudFile) => (a.id < b.id ? -1 : 1);
  const marks = (bundles: CloudFile[]) => bundles.map((b) => `${b.id} ${b.version}`).join(', ');
  const listBundles = async () => (await store.list('bundle')).sort(byId);

  /** By name. Two devices can add the same file to Google Drive at once; all of them keep the same one. */
  const listed = async (kind: CloudKind) => {
    const found = new Map<string, CloudFile>();
    for (const file of (await store.list(kind)).sort(byId)) {
      if (found.has(file.name)) await store.remove(file);
      else found.set(file.name, file);
    }
    return found;
  };
  /** False when it's gone. A file that was cut short never counts. */
  const fetchTo = async (file: CloudFile, to: string) => {
    if (!(await store.download(file, to))) return false;
    if ((await files.size(to)) !== file.size) throw new Error("A file didn't arrive completely. It's tried again soon.");
    return true;
  };
  /** Removes what nothing has needed for a week, in case someone brings it back before. */
  const tidy = async (kind: CloudKind, there: ReadonlyMap<string, CloudFile>, needed: ReadonlySet<string>) => {
    const unused = Object.fromEntries(Object.entries(memory.unused).filter(([key]) => !key.startsWith(`${kind}/`)));
    for (const [file, entry] of there) {
      if (needed.has(file)) continue;
      const since = memory.unused[`${kind}/${file}`] ?? Date.now();
      if (Date.now() - since > UNUSED_FOR) await store.remove(entry);
      else unused[`${kind}/${file}`] = since;
    }
    memory.unused = unused;
  };
  const save = () => files.write(`device/${memoryFile(service)}`, new TextEncoder().encode(JSON.stringify(memory)));

  try {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) if (await round()) return out;
    out.waiting = 'Other devices are syncing right now.';
    return out;
  } finally {
    await files.remove(WORK);
  }

  /** False when another device changed the bundle meanwhile. */
  async function round(): Promise<boolean> {
    const bundles = await listBundles();
    const known = bundles.length === 1 && marks(bundles) === memory.bundle;
    const check = Math.abs(Date.now() - memory.checkedAt) > DAY;
    if (known && !check && memory.photos && (await dataMark(db)) === memory.data) return true;

    // ---------- Reading what the others have

    let parts: Map<string, CloudFile> | null = null;
    const read: DeviceState[] = [];
    const incomplete: DeviceState[] = [];
    for (const bundle of known ? [] : bundles) {
      const zip = `${WORK}/in.zip`;
      if (!(await fetchTo(bundle, zip))) return false;
      const entry = (file: string) => archives.readText(zip, file).catch(() => null);
      const [manifest, text] = [await entry('manifest.json'), await entry('state.json')];
      await files.remove(zip);
      // It arrived whole, so one that can't be read is damaged. It's replaced, like one from before an update of
      // Onespace, which no device could read once all have updated. Every device still has its own data.
      if (manifest === null || text === null || (JSON.parse(manifest) as { schema: number }).schema < SCHEMA_VERSION) continue;
      const device = unpackDevice(text);
      read.push(device);
      out.devices.push({ name: device.name, writtenAt: device.writtenAt });
      const result = await merge(device, async (hash) => {
        parts ??= await listed('parts');
        const file = parts.get(`${hash}.json`);
        // Several are fetched at once, so each has its own name.
        const to = `${WORK}/${hash}.json`;
        if (!file || !(await fetchTo(file, to))) return null;
        return new TextDecoder().decode(await files.read(to));
      });
      out.changed += result.changed;
      out.conflicts += result.conflicts;
      if (result.incomplete) incomplete.push(device);
    }

    // ---------- Writing what they lack

    const data = await dataMark(db);
    const state = await readDevice(db, name);
    // A backup was restored meanwhile. Its older data must not go out as if it were the newest.
    if (state.replica !== replica || state.seq < seq) throw new Error('The data was replaced during the sync.');
    for (const device of incomplete) carryOver(state, device);
    const print = await contents(state);
    const inCloud = known ? memory.print : bundles.length === 1 && read.length === 1 ? await contents(read[0]!) : '';
    if (!known || check || print !== inCloud) {
      const there = parts ?? (await listed('parts'));
      const wanted = new Set([...partHashes(state.tables)].map((hash) => `${hash}.json`));
      for (const file of wanted) {
        const part = there.has(file) ? null : await readPartByHash(db, file.slice(0, -5));
        // Changed since, or not here either: the next round sends it, or the device that has it.
        if (part === null) continue;
        await files.write(`${WORK}/part.json`, new TextEncoder().encode(part));
        await store.upload(`${WORK}/part.json`, 'parts', file, null);
      }
      await tidy('parts', there, wanted);
    }
    let bundle = bundles[0] ?? null;
    if (print !== inCloud) {
      const manifest = { app: 'Onespace', kind: 'sync', format: SYNC_FORMAT, schema: SCHEMA_VERSION, device: name, writtenAt: state.writtenAt };
      await archives.create(`${WORK}/out.zip`, [{ path: 'manifest.json', text: JSON.stringify(manifest) }, { path: 'state.json', text: packDevice({ ...state, replica: EVERYONE }) }]);
      // Asked right before writing, so that two devices rarely undo each other.
      if (marks(await listBundles()) !== marks(bundles)) return false;
      bundle = await store.upload(`${WORK}/out.zip`, 'bundle', BUNDLE, bundle);
      if (!bundle) return false;
      for (const twin of bundles.slice(1)) await store.remove(twin);
    }
    if (incomplete.length > 0) {
      // The bundle has to be read again.
      Object.assign(memory, { bundle: '', print: '', data: '' });
      out.waiting = `Handwriting from ${incomplete[0]!.name || 'another device'} is still arriving.`;
    } else Object.assign(memory, { bundle: marks([bundle!]), print, data });
    await save();

    // ---------- Photos last: the rest shouldn't wait for them

    const needed = await neededPhotos(platform);
    const shown = await hashOf(JSON.stringify([...needed].sort()));
    if (check || shown !== memory.photos) {
      memory.photos = '';
      const missing = await swapPhotos(needed);
      if (missing === 0) memory.photos = shown;
      else out.waiting ||= missing === 1 ? 'One photo is still arriving.' : `${missing} photos are still arriving.`;
    }
    if (check) memory.checkedAt = Date.now();
    await save();
    return true;
  }

  async function swapPhotos(needed: ReadonlySet<string>): Promise<number> {
    const [stored, there] = [await storedPhotos(platform), await listed('photos')];
    let missing = 0;
    for (const photo of needed) {
      const file = there.get(photo);
      if (stored.has(photo)) {
        // An empty one is of no use to anyone, and Google refuses it.
        if (!file && (await files.size(`files/${photo}`)) > 0) await store.upload(`files/${photo}`, 'photos', photo, null);
      } else if (file && (await fetchTo(file, `${WORK}/photo`))) await files.move(`${WORK}/photo`, `files/${photo}`);
      else missing++;
    }
    await tidy('photos', there, needed);
    return missing;
  }
}
