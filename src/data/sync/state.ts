import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import type { DatabaseAdapter, SqlStatement, SqlValue } from '../../platform';
import { newId } from '../model';
import { readPart } from '../notes/content';
import { SCHEMA_VERSION } from '../schema';
import { emptyTables, type Conflict, type Rec, type Row, type Tables, type Value, type Versions } from './merge';
import { COLUMNS, PART_TABLES, readState, ROW_TABLES, type PartTable, type RowTable, type SyncTable } from './track';

/** Everything this device has, or another one sent. */
export interface DeviceState {
  replica: string;
  name: string;
  writtenAt: number;
  tables: Tables;
}

interface MetaRow {
  tbl: SyncTable;
  id: string;
  stamp: number;
  dirty: number;
  vv: string;
  deletedAt: number | null;
  base: string | null;
  baseVv: string | null;
  hash: string | null;
}

// ---------- The `base` column: SQL literals with commas between, which a trigger can write

const literal = (v: Value) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${v.replaceAll("'", "''")}'`);
const encodeBase = (table: RowTable, row: Row) => COLUMNS[table].map((c) => literal(row[c] ?? null)).join(',');

export function decodeBase(table: RowTable, text: string): Row | null {
  const values = [...text.matchAll(/'((?:[^']+|'')*)'|([^,']+)/g)].map(([, quoted, plain]): Value => (quoted !== undefined ? quoted.replaceAll("''", "'") : plain === 'NULL' ? null : Number(plain)));
  // Columns differ when another version wrote it. Then there's no base to compare with.
  return values.length === COLUMNS[table].length ? Object.fromEntries(COLUMNS[table].map((c, i) => [c, values[i]!])) : null;
}

export async function hashOf(text: string): Promise<string> {
  if (!text) return '';
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const keyOf = (table: RowTable, row: Row) => (table === 'project_notes' ? `${row.projectId}|${row.pageId}` : String(row.id));
const madeAt = (row: Row) => Number(row.updatedAt ?? row.createdAt ?? row.doneAt ?? row.takenAt ?? row.linkedAt ?? row.date ?? 0);

/** Handwriting is hashed once after each change. This isn't a change itself, so it doesn't count as one. */
async function hashParts(db: DatabaseAdapter): Promise<void> {
  for (const part of PART_TABLES) {
    const unknown = await db.query<{ id: string; updatedAt: number }>(
      `SELECT id, updatedAt FROM pages WHERE (${part} <> '' OR EXISTS (SELECT 1 FROM sync_rows s WHERE s.tbl = '${part}' AND s.id = pages.id))
       AND NOT EXISTS (SELECT 1 FROM sync_rows s WHERE s.tbl = '${part}' AND s.id = pages.id AND s.hash IS NOT NULL)`,
    );
    for (const { id, updatedAt } of unknown) {
      const { seq } = await readState(db);
      const hash = await hashOf(await readPart(db, id, part));
      // Skipped when something changed meanwhile. The next read finds it again.
      await db.write([
        { sql: `INSERT INTO sync_rows (tbl, id, stamp) SELECT '${part}', ?, ? WHERE NOT EXISTS (SELECT 1 FROM sync_rows WHERE tbl = '${part}' AND id = ?)`, params: [id, updatedAt, id] },
        { sql: `UPDATE sync_rows SET hash = ? WHERE tbl = '${part}' AND id = ? AND (SELECT value FROM sync_state WHERE key = 'seq') = ?`, params: [hash, id, String(seq)] },
      ]);
    }
  }
}

export async function readDevice(db: DatabaseAdapter, name: string): Promise<DeviceState & { seq: number }> {
  await hashParts(db);
  const { seq, replica } = await readState(db);
  const tables = emptyTables();
  const meta = new Map<string, MetaRow>();
  for (const m of await db.query<MetaRow>('SELECT tbl, id, stamp, dirty, vv, deletedAt, base, baseVv, hash FROM sync_rows')) meta.set(`${m.tbl} ${m.id}`, m);
  const versionOf = (m: MetaRow): Versions => ({ ...(JSON.parse(m.vv) as Versions), ...(m.dirty ? { [replica]: m.stamp } : {}) });
  const pageTimes = new Map<string, number>();
  for (const t of ROW_TABLES) {
    for (const row of await db.query<Row>(`SELECT ${COLUMNS[t].join(', ')} FROM ${t}`)) {
      const id = keyOf(t, row);
      if (t === 'pages') pageTimes.set(id, Number(row.updatedAt));
      const m = meta.get(`${t} ${id}`);
      const base = m?.base ? decodeBase(t, m.base) : null;
      tables[t].set(id, {
        vv: m ? versionOf(m) : {}, stamp: m?.stamp || (t === 'blocks' ? (pageTimes.get(String(row.pageId)) ?? 0) : madeAt(row)), deletedAt: null, row,
        base: base && { row: base, vv: JSON.parse(m!.baseVv ?? '{}') as Versions }, dirty: m?.dirty === 1,
      });
    }
  }
  for (const m of meta.values()) {
    const part = m.tbl === 'ink' || m.tbl === 'items';
    if (part ? m.hash === null || !tables.pages.has(m.id) : m.deletedAt === null || tables[m.tbl]?.has(m.id) !== false) continue;
    tables[m.tbl].set(m.id, { vv: versionOf(m), stamp: m.stamp, deletedAt: m.deletedAt, row: part ? { hash: m.hash } : null, dirty: m.dirty === 1 });
  }
  return { replica, name, writtenAt: Date.now(), tables, seq };
}

/** The handwriting or items with this hash, if a page here has it. */
export async function readPartByHash(db: DatabaseAdapter, hash: string): Promise<string | null> {
  for (const { tbl, id } of await db.query<{ tbl: PartTable; id: string }>("SELECT tbl, id FROM sync_rows WHERE hash = ? AND tbl IN ('ink', 'items')", [hash])) {
    const text = await readPart(db, id, tbl);
    if ((await hashOf(text)) === hash) return text;
  }
  return null;
}

export const partHashes = (tables: Tables): Set<string> => new Set(PART_TABLES.flatMap((p) => [...tables[p].values()].map((r) => String(r.row?.hash ?? ''))).filter(Boolean));

const PHOTO_COLUMNS: [RowTable, column: string, dir: string][] = [
  ['reminder_photos', 'file', 'reminder_photos'], ['project_photos', 'file', 'project_photos'], ['project_ideas', 'file', 'project_photos'], ['projects', 'iconPhoto', 'project_photos'], ['asset_icons', 'iconPhoto', 'project_photos'],
];
/** A name that can't lead anywhere but into its folder. */
export const isPhotoName = (name: unknown): name is string => typeof name === 'string' && /^[\w-][\w. -]*$/.test(name);

/** Photos these rows show, as "note_images/a.jpg". Those on placed items are found in the items themselves. */
export function photosIn(tables: Tables): Set<string> {
  const out = new Set<string>();
  for (const [t, column, dir] of PHOTO_COLUMNS) for (const { row } of tables[t].values()) if (isPhotoName(row?.[column])) out.add(`${dir}/${row[column]}`);
  for (const { row } of tables.blocks.values()) if (row?.type === 'IMAGE' && isPhotoName(row.text)) out.add(`note_images/${row.text}`);
  return out;
}

// ---------- Saving a merge

export interface PartText {
  text: string;
  hash: string;
}

const many = (into: string, columns: readonly string[], rows: SqlValue[][], conflict: string): SqlStatement[] => {
  const out: SqlStatement[] = [];
  const size = Math.max(1, Math.floor(900 / columns.length));
  const marks = `(${columns.map(() => '?').join(', ')})`;
  for (let i = 0; i < rows.length; i += size) {
    const some = rows.slice(i, i + size);
    out.push({ sql: `INSERT INTO ${into} (${columns.join(', ')}) VALUES ${some.map(() => marks).join(', ')} ${conflict}`, params: some.flat() });
  }
  return out;
};
const overwrite = (key: string[], columns: readonly string[]) =>
  `ON CONFLICT (${key.join(', ')}) DO UPDATE SET ${columns.filter((c) => !key.includes(c)).map((c) => `${c} = excluded.${c}`).join(', ')}`;

/**
 * The statements that make this device match. The first one fails, undoing everything, if anything changed since
 * `seq` was read: the merge then has to be worked out again.
 */
export function applyStatements(changes: Tables, parts: ReadonlyMap<string, string>, seq: number, conflicts: readonly Conflict[], now = Date.now()): SqlStatement[] {
  const META = ['tbl', 'id', 'stamp', 'dirty', 'vv', 'deletedAt', 'base', 'baseVv', 'hash'];
  const upserts: SqlStatement[] = [];
  const deletes: SqlStatement[] = [];
  const meta: SqlValue[][] = [];
  const metaRow = (t: SyncTable, id: string, r: Rec, hash: string | null) => {
    // A row that's still ahead of the other device stays marked; only its base moved.
    const base = r.base && t !== 'ink' && t !== 'items' ? encodeBase(t, r.base.row) : null;
    meta.push([t, id, r.stamp, false, JSON.stringify(r.vv), r.deletedAt, base, base === null ? null : JSON.stringify(r.base!.vv), hash]);
  };
  for (const t of ROW_TABLES) {
    const rows: SqlValue[][] = [];
    const gone: string[] = [];
    for (const [id, r] of changes[t]) {
      metaRow(t, id, r, null);
      if (r.row) rows.push(COLUMNS[t].map((c) => r.row![c] ?? null));
      else gone.push(id);
    }
    const columns = t === 'pages' ? [...COLUMNS.pages, 'ink', 'items'] : COLUMNS[t];
    const key = t === 'project_notes' ? ['projectId', 'pageId'] : ['id'];
    if (t === 'project_notes') upserts.push(...many(t, columns, rows, overwrite(key, columns)));
    else upserts.push(...many(t, columns, t === 'pages' ? rows.map((r) => [...r, '', '']) : rows, overwrite(key, COLUMNS[t])));
    for (let i = 0; i < gone.length; i += 500) {
      const some = gone.slice(i, i + 500);
      const where = t === 'project_notes' ? "projectId || '|' || pageId" : 'id';
      deletes.unshift({ sql: `DELETE FROM ${t} WHERE ${where} IN (${some.map(() => '?').join(', ')})`, params: some });
    }
  }
  const texts: SqlStatement[] = [];
  for (const p of PART_TABLES) {
    for (const [id, r] of changes[p]) {
      const hash = String(r.row?.hash ?? '');
      metaRow(p, id, r, hash);
      const text = hash ? parts.get(hash) : '';
      if (text !== undefined) texts.push({ sql: `UPDATE pages SET ${p} = ? WHERE id = ?`, params: [text, id] });
    }
  }
  return [
    // NULL isn't allowed there, so a changed `seq` stops the transaction.
    { sql: "UPDATE sync_state SET value = CASE WHEN value = ? THEN value ELSE NULL END WHERE key = 'seq'", params: [String(seq)] },
    { sql: "INSERT INTO sync_state (key, value) VALUES ('applying', '1')" },
    ...upserts, ...deletes, ...texts,
    // As the trigger does. A page that comes back later brings its handwriting along.
    { sql: "DELETE FROM sync_rows WHERE tbl IN ('ink', 'items') AND id NOT IN (SELECT id FROM pages)" },
    ...many('sync_rows', META, meta, overwrite(['tbl', 'id'], META)),
    ...many('sync_log', ['id', 'at', 'tbl', 'rowId', 'title', 'kind', 'detail'], conflicts.map((c) => [newId(), now, c.tbl, c.rowId, c.title, c.kind, JSON.stringify(c.lost)]), ''),
    { sql: 'DELETE FROM sync_log WHERE id NOT IN (SELECT id FROM sync_log ORDER BY at DESC LIMIT 200)' },
    { sql: "DELETE FROM sync_state WHERE key = 'applying'" },
  ];
}

// ---------- Between devices

export const SYNC_FORMAT = 1;

type Packed = [id: string, vv: Versions | 0, stamp: number, deletedAt: number | null, values: Value[] | null, base?: [Value[], Versions]];

interface Bundle {
  app: 'Onespace';
  kind: 'sync';
  format: number;
  schema: number;
  replica: string;
  name: string;
  writtenAt: number;
  columns: Record<string, string[]>;
  tables: Record<string, Packed[]>;
}

const columnsOf = (t: SyncTable) => (t === 'ink' || t === 'items' ? ['hash'] : COLUMNS[t]);

export function packDevice(state: DeviceState): string {
  const bundle: Bundle = {
    app: 'Onespace', kind: 'sync', format: SYNC_FORMAT, schema: SCHEMA_VERSION, replica: state.replica, name: state.name, writtenAt: state.writtenAt, columns: {}, tables: {},
  };
  for (const t of [...ROW_TABLES, ...PART_TABLES] as SyncTable[]) {
    const columns = columnsOf(t);
    const values = (row: Row) => columns.map((c) => row[c] ?? null);
    bundle.columns[t] = columns;
    bundle.tables[t] = [...state.tables[t]].map(([id, r]): Packed => {
      const packed: Packed = [id, Object.keys(r.vv).length === 0 ? 0 : r.vv, r.stamp, r.deletedAt, r.row && values(r.row)];
      if (r.base) packed.push([values(r.base.row), r.base.vv]);
      return packed;
    });
  }
  return JSON.stringify(bundle);
}

/** Reads what another device sent, and refuses what this version can't merge safely. */
export function unpackDevice(text: string): DeviceState {
  let bundle: Bundle;
  try {
    bundle = JSON.parse(text) as Bundle;
  } catch {
    throw new Error("The other device's data is incomplete. It will be tried again.");
  }
  if (bundle?.app !== 'Onespace' || bundle.kind !== 'sync') throw new Error("That isn't Onespace sync data.");
  if (bundle.format > SYNC_FORMAT || bundle.schema > SCHEMA_VERSION) throw new Error(`${bundle.name || 'The other device'} has a newer version of Onespace. Update this one to sync.`);
  if (bundle.schema < SCHEMA_VERSION) throw new Error(`${bundle.name || 'The other device'} has an older version of Onespace. Update it to sync.`);
  const tables = emptyTables();
  for (const t of [...ROW_TABLES, ...PART_TABLES] as SyncTable[]) {
    const columns = bundle.columns[t] ?? [];
    if (columnsOf(t).some((c) => !columns.includes(c))) throw new Error("The other device's data is incomplete. It will be tried again.");
    const toRow = (values: Value[]): Row => Object.fromEntries(columnsOf(t).map((c) => [c, values[columns.indexOf(c)] ?? null]));
    for (const [id, vv, stamp, deletedAt, values, base] of bundle.tables[t] ?? []) {
      tables[t].set(id, { vv: vv || {}, stamp, deletedAt, row: values && toRow(values), base: base ? { row: toRow(base[0]), vv: base[1] } : null });
    }
  }
  return { replica: bundle.replica, name: bundle.name, writtenAt: bundle.writtenAt, tables };
}

export const squeeze = (text: string): Uint8Array => gzipSync(strToU8(text));
/** Stops at a size no real note reaches, so a small broken file can't fill the memory. */
export function unsqueeze(bytes: Uint8Array, limit = 256 << 20): string {
  const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(bytes.byteLength - 4, true);
  if (size > limit) throw new Error('The data is too large.');
  return strFromU8(gunzipSync(bytes));
}
