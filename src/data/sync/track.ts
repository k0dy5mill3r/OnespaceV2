import type { DatabaseAdapter, SqlStatement } from '../../platform';
import { CREATE_SQL, ONESPACE_SQL } from '../schema';

/**
 * Remembers what changed on this device, for syncing. Three extra tables sit beside the Kotlin app's, which Room
 * ignores, and triggers fill them, so every change is seen no matter which code made it. The triggers use only
 * SQL that old Android versions know, because the Kotlin app runs them too after restoring one of our backups.
 * Onespace's own tables (`ONESPACE_SQL`) are made here first, at every open.
 *
 * `sync_rows` has one line per row that ever changed or came from another device:
 * - `stamp`: when it last changed. Always later than the version it replaced, even if the clock went back.
 * - `vv`: the version, as the newest stamp seen from each device. While `dirty`, this device's is `stamp`.
 * - `deletedAt`: set on a deleted row, whose line stays so the deletion reaches devices that were offline.
 * - `base`, `baseVv`: the row as it was before the first change other devices haven't got yet.
 * - `hash`: what `ink` or `items` contains. They can be megabytes, so they sync apart from their page.
 */

/** Parents come before what points at them. */
export const ROW_TABLES = [
  'pages', 'blocks', 'reminder_lists', 'projects', 'reminders', 'reminder_photos', 'project_expenses', 'project_photos', 'project_notes',
  'project_ideas', 'countdowns', 'assets', 'asset_icons', 'upkeep_tasks', 'upkeep_logs',
] as const;
export type RowTable = (typeof ROW_TABLES)[number];
export const PART_TABLES = ['ink', 'items'] as const;
export type PartTable = (typeof PART_TABLES)[number];
export type SyncTable = RowTable | PartTable;

/** Every column but the two that sync apart. */
export const COLUMNS = Object.fromEntries(
  ROW_TABLES.map((table) => {
    const sql = [...CREATE_SQL, ...ONESPACE_SQL].find((s) => s.includes(`EXISTS \`${table}\` (`))!;
    const columns = [...sql.matchAll(/[(,]\s*`(\w+)` (?:TEXT|INTEGER|REAL)/g)].map((m) => m[1]!);
    return [table, table === 'pages' ? columns.filter((c) => c !== 'ink' && c !== 'items') : columns];
  }),
) as Record<RowTable, string[]>;

export const SYNC_TABLES_SQL = [
  `CREATE TABLE IF NOT EXISTS sync_rows (tbl TEXT NOT NULL, id TEXT NOT NULL, stamp INTEGER NOT NULL, dirty INTEGER NOT NULL DEFAULT 0,
   vv TEXT NOT NULL DEFAULT '{}', deletedAt INTEGER, base TEXT, baseVv TEXT, hash TEXT, PRIMARY KEY (tbl, id))`,
  'CREATE TABLE IF NOT EXISTS sync_state (key TEXT NOT NULL PRIMARY KEY, value TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS sync_log (id TEXT NOT NULL PRIMARY KEY, at INTEGER NOT NULL, tbl TEXT NOT NULL, rowId TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL)',
];

const NOW = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)";
const LOCAL = "(SELECT value FROM sync_state WHERE key = 'applying') IS NULL";
const keyOf = (table: RowTable, row: 'OLD' | 'NEW') => (table === 'project_notes' ? `${row}.projectId || '|' || ${row}.pageId` : `${row}.id`);

function triggersFor(table: RowTable): string[] {
  const columns = COLUMNS[table];
  // "INSERT OR IGNORE" would turn into whatever conflict rule the statement that fired the trigger has.
  const ensure = (tbl: string, id: string) =>
    `INSERT INTO sync_rows (tbl, id, stamp) SELECT '${tbl}', ${id}, 0 WHERE NOT EXISTS (SELECT 1 FROM sync_rows WHERE tbl = '${tbl}' AND id = ${id});`;
  const mark = (tbl: string, id: string, also: string) => `UPDATE sync_rows SET ${also}, stamp = max(${NOW}, stamp + 1), dirty = 1 WHERE tbl = '${tbl}' AND id = ${id};`;
  const count = "UPDATE sync_state SET value = value + 1 WHERE key = 'seq';";
  const trigger = (name: string, event: string, when: string, body: string) =>
    `CREATE TRIGGER IF NOT EXISTS sync_${table}_${name} AFTER ${event} ON ${table} WHEN ${LOCAL}${when} BEGIN ${body} ${count} END`;
  const before = columns.map((c) => `quote(OLD.${c})`).join(` || ',' || `);
  const out = [
    trigger('insert', 'INSERT', '', ensure(table, keyOf(table, 'NEW')) + mark(table, keyOf(table, 'NEW'), 'deletedAt = NULL')),
    trigger(
      'update', 'UPDATE', ` AND (${columns.map((c) => `OLD.${c} IS NOT NEW.${c}`).join(' OR ')})`,
      ensure(table, keyOf(table, 'NEW')) +
        mark(
          table, keyOf(table, 'NEW'),
          `baseVv = CASE WHEN dirty = 0 AND base IS NULL THEN vv ELSE baseVv END, base = CASE WHEN dirty = 0 AND base IS NULL THEN ${before} ELSE base END, deletedAt = NULL`,
        ),
    ),
    trigger(
      'delete', 'DELETE', '',
      ensure(table, keyOf(table, 'OLD')) +
        mark(table, keyOf(table, 'OLD'), `deletedAt = ${NOW}, base = NULL, baseVv = NULL`) +
        (table === 'pages' ? "DELETE FROM sync_rows WHERE tbl IN ('ink', 'items') AND id = OLD.id;" : ''),
    ),
  ];
  if (table === 'pages') {
    for (const part of PART_TABLES) {
      const body = ensure(part, 'NEW.id') + mark(part, 'NEW.id', 'hash = NULL, deletedAt = NULL');
      out.push(trigger(`${part}_insert`, 'INSERT', ` AND NEW.${part} <> ''`, body), trigger(part, `UPDATE OF ${part}`, ` AND OLD.${part} IS NOT NEW.${part}`, body));
    }
  }
  return out;
}

/** This device's name in versions. A new one must never be confused with an old one, so it's random. */
export const newReplica = (): string => crypto.randomUUID().replaceAll('-', '').slice(0, 12);

/** Starts tracking. Safe to repeat: run after every open. */
export async function trackChanges(db: DatabaseAdapter): Promise<void> {
  const sql = [...ONESPACE_SQL, ...SYNC_TABLES_SQL, ...ROW_TABLES.flatMap(triggersFor)];
  await db.write([
    ...sql.map((s) => ({ sql: s })),
    { sql: "INSERT INTO sync_state (key, value) SELECT 'seq', '0' WHERE NOT EXISTS (SELECT 1 FROM sync_state WHERE key = 'seq')" },
    { sql: "INSERT INTO sync_state (key, value) SELECT 'replica', ? WHERE NOT EXISTS (SELECT 1 FROM sync_state WHERE key = 'replica')", params: [newReplica()] },
  ]);
}

export async function readState(db: DatabaseAdapter): Promise<{ seq: number; replica: string }> {
  const rows = await db.query<{ key: string; value: string }>("SELECT key, value FROM sync_state WHERE key IN ('seq', 'replica')");
  const value = (key: string) => rows.find((r) => r.key === key)?.value ?? '';
  return { seq: Number(value('seq')), replica: value('replica') };
}

/** For start-up fixes every device makes alike. Not being anyone's edit, they give way to any real one. */
export const unnoticed = (statements: SqlStatement[]): SqlStatement[] =>
  statements.length === 0 ? [] : [{ sql: "INSERT INTO sync_state (key, value) VALUES ('applying', '1')" }, ...statements, { sql: "DELETE FROM sync_state WHERE key = 'applying'" }];

/** True once anything has been merged with another device. */
export const hasSynced = async (db: DatabaseAdapter): Promise<boolean> => (await db.query("SELECT 1 FROM sync_rows WHERE vv <> '{}' LIMIT 1")).length > 0;

/** Takes a new name after older data came back. Its unsent changes keep the name they were made under. */
export async function renameReplica(db: DatabaseAdapter): Promise<void> {
  const { replica } = await readState(db);
  const dirty = await db.query<{ tbl: string; id: string; stamp: number; vv: string }>('SELECT tbl, id, stamp, vv FROM sync_rows WHERE dirty = 1');
  await db.write([
    ...dirty.map((d): SqlStatement => ({
      sql: 'UPDATE sync_rows SET vv = ?, dirty = 0 WHERE tbl = ? AND id = ?', params: [JSON.stringify({ ...(JSON.parse(d.vv) as object), [replica]: d.stamp }), d.tbl, d.id],
    })),
    { sql: "UPDATE sync_state SET value = ? WHERE key = 'replica'", params: [newReplica()] },
  ]);
}
