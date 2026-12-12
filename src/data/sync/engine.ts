import type { Platform } from '../../platform';
import { NOTE_IMAGES } from '../notes/content';
import { decodeInk, encodeInk, type Stroke } from '../notes/ink';
import { decodeItems, encodeItems, imageFilesIn, type NoteItem } from '../notes/items';
import { tidyContainers } from '../pages';
import type { Store } from '../store';
import { mergeTables, type Merged, type Tables } from './merge';
import { makeCopy, putAside, type SafetyCopy } from './snapshots';
import { applyStatements, hashOf, isPhotoName, partHashes, photosIn, readDevice, readPartByHash, type DeviceState } from './state';
import { PART_TABLES, ROW_TABLES } from './track';

/** Handwriting or items by hash, from wherever the other device left them. Null when they haven't arrived yet. */
export type FetchPart = (hash: string) => Promise<string | null>;

export interface MergeResult {
  /** Rows that changed here. */
  changed: number;
  conflicts: number;
  /** Something the other device mentions hasn't arrived yet, so it should be tried again. */
  incomplete: boolean;
}

export type MergeDevice = (remote: DeviceState, fetchPart: FetchPart) => Promise<MergeResult>;

/** The later version of everything, plus whatever only the earlier one has. */
async function joinParts(tbl: 'ink' | 'items', newer: string, older: string): Promise<string> {
  const union = <T extends { id: string }>(a: readonly T[], b: readonly T[]) => [...a, ...b.filter((x) => !a.some((y) => y.id === x.id))];
  if (tbl === 'ink') {
    const [n, o] = [decodeInk(newer), decodeInk(older)];
    return n && o ? encodeInk(union<Stroke>(n, o)) : newer;
  }
  const [n, o] = [decodeItems(newer), decodeItems(older)];
  return n && o ? encodeItems(union<NoteItem>(n, o)) : newer;
}

const countChanges = (local: Tables, changes: Tables) =>
  [...ROW_TABLES, ...PART_TABLES].reduce((n, t) => {
    for (const [id, r] of changes[t]) if (JSON.stringify(local[t].get(id)?.row ?? null) !== JSON.stringify(r.row)) n++;
    return n;
  }, 0);

/** The first statement failed, so something was edited since the state was read. */
const isClash = (error: unknown) => /sync_state\.value/.test(error instanceof Error ? error.message : String(error));

/**
 * Merges what another device has into this one. A safety copy comes first, unless nothing here would change.
 * If something is edited while the merge is being worked out, it starts over with that edit included.
 */
export async function mergeDevice(store: Store, platform: Platform, remote: DeviceState, fetchPart: FetchPart): Promise<MergeResult> {
  const { db } = platform;
  let copy: SafetyCopy | null = null;
  for (let attempt = 1; ; attempt++) {
    const local = await readDevice(db, '');
    if (remote.replica === local.replica) return { changed: 0, conflicts: 0, incomplete: false };
    const merged = mergeTables(local.tables, remote.tables);
    const { parts, incomplete } = await gatherParts(db, local.tables, merged, fetchPart);
    const changed = countChanges(local.tables, merged.changes);
    if ([...ROW_TABLES, ...PART_TABLES].every((t) => merged.changes[t].size === 0)) return { changed: 0, conflicts: 0, incomplete };
    if (changed > 0) copy ??= await makeCopy(platform, `Before syncing with ${remote.name || 'another device'}`);
    const pages = new Set<string>([...merged.changes.ink.keys(), ...merged.changes.items.keys()]);
    for (const [id, r] of merged.changes.blocks) for (const row of [r.row, local.tables.blocks.get(id)?.row]) if (row) pages.add(String(row.pageId));
    try {
      await store.merge(applyStatements(merged.changes, parts, local.seq, merged.conflicts), changed > 0 ? [...pages] : []);
    } catch (error) {
      if (attempt < 5 && isClash(error)) continue;
      throw error;
    }
    if (changed > 0) {
      await tidyContainers(store);
      if (copy) await retirePhotos(platform, copy, local.tables, merged.changes);
    }
    return { changed, conflicts: merged.conflicts.length, incomplete };
  }
}

/** Finds the text behind every new hash and joins what both sides changed. What can't be found yet stays as it is here. */
async function gatherParts(db: Platform['db'], local: Tables, merged: Merged, fetchPart: FetchPart): Promise<{ parts: Map<string, string>; incomplete: boolean }> {
  const parts = new Map<string, string>();
  let incomplete = false;
  const mine = partHashes(local);
  const find = async (hash: string): Promise<string | null> => {
    const known = parts.get(hash) ?? (mine.has(hash) ? await readPartByHash(db, hash) : null) ?? (await fetchPart(hash));
    // Anything that doesn't match was cut short on the way.
    return known !== null && (parts.has(hash) || (await hashOf(known)) === hash) ? known : null;
  };
  for (const tbl of PART_TABLES) {
    for (const [id, rec] of merged.changes[tbl]) {
      const union = merged.unions.find((u) => u.tbl === tbl && u.id === id);
      const hash = String(rec.row?.hash ?? '');
      if (!union && (!hash || local[tbl].get(id)?.row?.hash === hash)) continue;
      const texts = await Promise.all((union ? [union.newer, union.older] : [hash]).map(find));
      if (texts.includes(null)) {
        incomplete = true;
        merged.changes[tbl].delete(id);
        merged.conflicts = merged.conflicts.filter((c) => c.tbl !== tbl || c.rowId !== id);
        continue;
      }
      const text = union ? await joinParts(tbl, texts[0]!, texts[1]!) : texts[0]!;
      const joined = union ? await hashOf(text) : hash;
      parts.set(joined, text);
      merged.changes[tbl].set(id, { ...rec, row: { hash: joined } });
    }
  }
  return { parts, incomplete };
}

async function retirePhotos(platform: Platform, copy: SafetyCopy, before: Tables, changes: Tables): Promise<void> {
  const replaced: Tables = { ...changes };
  for (const t of ROW_TABLES) replaced[t] = new Map([...changes[t].keys()].flatMap((id) => (before[t].has(id) ? [[id, before[t].get(id)!]] : [])));
  const shown = await neededPhotos(platform);
  const gone: string[] = [];
  for (const photo of photosIn(replaced)) {
    const [dir, name] = photo.split('/') as [string, string];
    if (!shown.has(photo) && (await platform.files.list(`files/${dir}`)).includes(name)) gone.push(photo);
  }
  await putAside(platform, copy, gone);
}

/** Every photo this device's data shows, as "note_images/a.jpg". */
export async function neededPhotos({ db }: Platform): Promise<Set<string>> {
  const out = new Set<string>();
  const add = async (dir: string, sql: string) => {
    for (const { file } of await db.query<{ file: string | null }>(sql)) if (isPhotoName(file)) out.add(`${dir}/${file}`);
  };
  await add('reminder_photos', 'SELECT file FROM reminder_photos');
  await add('project_photos', 'SELECT file FROM project_photos UNION SELECT file FROM project_ideas UNION SELECT iconPhoto FROM projects UNION SELECT iconPhoto FROM asset_icons');
  await add('note_images', "SELECT text AS file FROM blocks WHERE type = 'IMAGE'");
  for (const { items } of await db.query<{ items: string }>("SELECT items FROM pages WHERE length(items) BETWEEN 1 AND 500000 AND instr(items, 'IMAGE') > 0")) {
    for (const file of imageFilesIn(items)) if (isPhotoName(file)) out.add(`${NOTE_IMAGES.split('/')[1]}/${file}`);
  }
  return out;
}

/** Photos whose files are here, as "note_images/a.jpg". */
export async function storedPhotos({ files }: Platform): Promise<Set<string>> {
  const dirs = await Promise.all(['note_images', 'project_photos', 'reminder_photos'].map(async (dir) => (await files.list(`files/${dir}`)).filter(isPhotoName).map((f) => `${dir}/${f}`)));
  return new Set(dirs.flat());
}

export interface LogEntry {
  id: string;
  at: number;
  tbl: string;
  rowId: string;
  title: string;
  kind: 'fields' | 'both' | 'revived';
  detail: string;
}
export const readLog = (store: Store): Promise<LogEntry[]> => store.db.query<LogEntry>('SELECT * FROM sync_log ORDER BY at DESC, id LIMIT 200');

/** Puts back the values that lost, as a new edit that then syncs like any other. Resolves to false when the row is gone. */
export async function swapVersions(store: Store, entry: LogEntry): Promise<boolean> {
  const lost = JSON.parse(entry.detail) as Record<string, string | number | null>;
  const table = ROW_TABLES.find((t) => t === entry.tbl && t !== 'project_notes');
  const columns = Object.keys(lost).filter((c) => /^\w+$/.test(c));
  if (entry.kind !== 'fields' || !table || columns.length === 0) return false;
  const [now] = await store.db.query<Record<string, string | number | null>>(`SELECT ${columns.join(', ')} FROM ${table} WHERE id = ?`, [entry.rowId]);
  if (!now) return false;
  const swapped = JSON.stringify(Object.fromEntries(columns.map((c) => [c, now[c] ?? null])));
  await store.write([
    { sql: `UPDATE ${table} SET ${columns.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, params: [...columns.map((c) => lost[c]!), entry.rowId] },
    // Choosing again swaps them back.
    { sql: 'UPDATE sync_log SET detail = ? WHERE id = ?', params: [swapped, entry.id] },
  ]);
  return true;
}
