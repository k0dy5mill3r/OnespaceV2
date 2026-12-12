import type { DatabaseAdapter, SqlRow, SqlStatement, SqlValue } from '../platform';
import type { TableName, Tables } from './model';

/**
 * Every table except note contents, in memory. Screens read `get()`; changes go through `write`, which
 * saves them and then reads the tables they touched again, so a screen never shows unsaved data.
 */

export type Snapshot = { readonly [T in TableName]: readonly Tables[T][] };

export interface Store {
  readonly db: DatabaseAdapter;
  get(): Snapshot;
  subscribe(listener: () => void): () => void;
  /**
   * One transaction, like `db.write`. Resolves once `get()` shows the result. A function is asked for its statements
   * when its turn comes, so it can see what the writes before it did.
   */
  write(statements: SqlStatement[] | (() => SqlStatement[])): Promise<void>;
  /** Writes what came from another device, or from outside an open note. `pages` are those whose writing changed, which open editors must read again. */
  merge(statements: SqlStatement[], pages: readonly string[]): Promise<void>;
  /** How many merges have changed a page's writing. */
  merges(pageId: string): number;
}

/** `ink` and `items` can be megabytes, so lists never read them. */
const PAGE_COLUMNS = 'id, parentId, title, icon, coverColor, isFavorite, trashedAt, sortOrder, createdAt, updatedAt, paper, isFolder, projectId';

const QUERIES: Record<TableName, { sql: string; booleans?: string[]; cascade?: TableName[] }> = {
  pages: { sql: `SELECT ${PAGE_COLUMNS} FROM pages ORDER BY sortOrder`, booleans: ['isFavorite', 'isFolder'] },
  reminder_lists: { sql: 'SELECT * FROM reminder_lists ORDER BY sortOrder' },
  reminders: { sql: 'SELECT * FROM reminders ORDER BY sortOrder', booleans: ['hasTime', 'flagged'], cascade: ['reminder_photos'] },
  reminder_photos: { sql: 'SELECT * FROM reminder_photos ORDER BY createdAt' },
  projects: { sql: 'SELECT * FROM projects ORDER BY sortOrder', cascade: ['project_expenses', 'project_photos', 'project_notes'] },
  project_expenses: { sql: 'SELECT * FROM project_expenses ORDER BY date DESC' },
  project_photos: { sql: 'SELECT * FROM project_photos ORDER BY takenAt DESC' },
  project_notes: { sql: 'SELECT * FROM project_notes ORDER BY linkedAt DESC' },
  countdowns: { sql: 'SELECT * FROM countdowns ORDER BY targetAt', booleans: ['allDay', 'pinned'] },
  assets: { sql: 'SELECT * FROM assets ORDER BY name COLLATE NOCASE', cascade: ['asset_icons', 'upkeep_tasks', 'upkeep_logs'] },
  asset_icons: { sql: 'SELECT * FROM asset_icons' },
  upkeep_tasks: { sql: 'SELECT * FROM upkeep_tasks', booleans: ['remind'], cascade: ['upkeep_logs'] },
  upkeep_logs: { sql: 'SELECT * FROM upkeep_logs ORDER BY doneAt DESC' },
};
const TABLES = Object.keys(QUERIES) as TableName[];

function touchedBy(statements: SqlStatement[]): TableName[] {
  const touched = new Set<TableName>();
  for (const { sql } of statements) {
    const name = /^\s*(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(\w+)/i.exec(sql)?.[1] as TableName | undefined;
    if (!name || !QUERIES[name]) continue;
    touched.add(name);
    QUERIES[name].cascade?.forEach((t) => touched.add(t));
  }
  return [...touched];
}

export async function createStore(db: DatabaseAdapter): Promise<Store> {
  const read = async (tables: TableName[]): Promise<Partial<Snapshot>> => {
    const entries = await Promise.all(
      tables.map(async (table) => {
        const { sql, booleans = [] } = QUERIES[table];
        const rows = await db.query<SqlRow & Record<string, unknown>>(sql);
        for (const row of rows) for (const column of booleans) row[column as keyof typeof row] = (row[column] === 1) as never;
        return [table, rows];
      }),
    );
    return Object.fromEntries(entries) as Partial<Snapshot>;
  };

  let snapshot = (await read(TABLES)) as Snapshot;
  let tail: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();
  const merges = new Map<string, number>();
  const write = (from: SqlStatement[] | (() => SqlStatement[]), pages: readonly string[] = []) => {
    // One at a time, so an older read can't replace a newer one.
    const run = tail.then(async () => {
      const statements = typeof from === 'function' ? from() : from;
      if (statements.length === 0) return;
      await db.write(statements);
      for (const id of pages) merges.set(id, (merges.get(id) ?? 0) + 1);
      const touched = touchedBy(statements);
      if (touched.length > 0) snapshot = { ...snapshot, ...(await read(touched)) };
      if (touched.length > 0 || pages.length > 0) listeners.forEach((listener) => listener());
    });
    tail = run.catch(() => undefined);
    return run;
  };

  return {
    db,
    get: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    write: (statements) => write(statements),
    merge: write,
    merges: (pageId) => merges.get(pageId) ?? 0,
  };
}

// ---------- Statements

type Row = Record<string, SqlValue>;
const marks = (values: readonly unknown[]) => values.map(() => '?').join(', ');

export function insert(table: TableName | 'blocks', row: object): SqlStatement {
  const columns = Object.keys(row);
  return { sql: `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${marks(columns)})`, params: Object.values(row as Row) };
}

/** Inserts a row or updates it in place. (INSERT OR REPLACE would delete it first, taking its children along.) */
export function upsert(table: Exclude<TableName, 'pages' | 'project_notes'> | 'blocks', row: object): SqlStatement {
  const { sql, params } = insert(table, row);
  const changes = Object.keys(row).filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`);
  return { sql: `${sql} ON CONFLICT (id) DO UPDATE SET ${changes.join(', ')}`, params };
}

export function update(table: TableName, id: string, changes: object): SqlStatement {
  return {
    sql: `UPDATE ${table} SET ${Object.keys(changes).map((c) => `${c} = ?`).join(', ')} WHERE id = ?`,
    params: [...Object.values(changes as Row), id],
  };
}

/** Deletes rows whose `column` is one of the values. Split up, because SQLite limits how many one statement takes. */
export function removeWhere(table: TableName | 'blocks', column: string, values: readonly string[]): SqlStatement[] {
  const out: SqlStatement[] = [];
  for (let i = 0; i < values.length; i += 500) {
    const part = values.slice(i, i + 500);
    out.push({ sql: `DELETE FROM ${table} WHERE ${column} IN (${marks(part)})`, params: part });
  }
  return out;
}

export const remove = (table: TableName | 'blocks', id: string): SqlStatement => ({ sql: `DELETE FROM ${table} WHERE id = ?`, params: [id] });

export const nextSort = (rows: readonly { sortOrder: number }[]): number => rows.reduce((max, r) => Math.max(max, r.sortOrder), 0) + 1;
