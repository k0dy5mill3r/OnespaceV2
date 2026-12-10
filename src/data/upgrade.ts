import type { DatabaseAdapter, SqlStatement } from '../platform';
import { CREATE_SQL, ROOM_IDENTITY_HASH, SCHEMA_VERSION } from './schema';

/**
 * Columns added since version 3. `tableSince` is the version that introduced the table: coming from
 * before that, the table is created whole and needs no column added.
 */
const ADDED_COLUMNS = [
  { version: 5, table: 'reminders', tableSince: 4, column: 'parentId TEXT DEFAULT NULL' },
  { version: 6, table: 'assets', tableSince: 1, column: 'year INTEGER DEFAULT NULL' },
  { version: 6, table: 'assets', tableSince: 1, column: "plate TEXT NOT NULL DEFAULT ''" },
  { version: 6, table: 'assets', tableSince: 1, column: 'odometer INTEGER DEFAULT NULL' },
  { version: 6, table: 'assets', tableSince: 1, column: 'odometerAt INTEGER DEFAULT NULL' },
  { version: 6, table: 'upkeep_tasks', tableSince: 1, column: 'intervalDistance INTEGER DEFAULT NULL' },
  { version: 6, table: 'upkeep_tasks', tableSince: 1, column: 'lastDoneDistance INTEGER DEFAULT NULL' },
  { version: 6, table: 'upkeep_logs', tableSince: 1, column: 'mileage INTEGER DEFAULT NULL' },
  { version: 7, table: 'countdowns', tableSince: 1, column: 'holiday TEXT DEFAULT NULL' },
  { version: 8, table: 'projects', tableSince: 4, column: 'pageId TEXT DEFAULT NULL' },
  { version: 9, table: 'pages', tableSince: 1, column: 'isFolder INTEGER NOT NULL DEFAULT 0' },
  { version: 10, table: 'projects', tableSince: 4, column: 'iconPhoto TEXT DEFAULT NULL' },
  { version: 12, table: 'pages', tableSince: 1, column: 'projectId TEXT DEFAULT NULL' },
];

/** Version 3 turned folders into pages. The same statements as MIGRATION_2_3_SQL in the Kotlin app. */
const FOLDERS_TO_PAGES = [
  "ALTER TABLE pages ADD COLUMN items TEXT NOT NULL DEFAULT ''",
  `INSERT INTO pages (id, folderId, parentId, title, icon, coverColor, isFavorite, trashedAt, sortOrder, createdAt, updatedAt, ink, paper, items)
   SELECT id, NULL, parentId, title, CASE WHEN parentId IS NULL THEN '📓' ELSE '📁' END, NULL, 0, NULL, sortOrder, createdAt, updatedAt, '', 'BLANK', ''
   FROM folders`,
  'UPDATE pages SET parentId = folderId WHERE parentId IS NULL AND folderId IN (SELECT id FROM folders)',
  'UPDATE pages SET folderId = NULL',
  `INSERT INTO blocks (id, pageId, type, text, checked, indent, childPageId, sortOrder)
   SELECT lower(hex(randomblob(16))), p.parentId, 'PAGE', '', 0, 0, p.id,
          (CASE WHEN p.id IN (SELECT id FROM folders) THEN 0 ELSE 100000 END) + p.sortOrder
   FROM pages p WHERE p.parentId IN (SELECT id FROM folders)`,
  `INSERT INTO blocks (id, pageId, type, text, checked, indent, childPageId, sortOrder)
   SELECT lower(hex(randomblob(16))), id, 'PARAGRAPH', '', 0, 0, NULL, 1000000 FROM folders`,
  'DROP TABLE folders',
];

/**
 * Brings the open database to the current version in one transaction. An empty database gets the
 * full schema, unless `mustHaveData` (a restored one should never be empty).
 */
export async function upgradeDatabase(db: DatabaseAdapter, { mustHaveData = false } = {}): Promise<void> {
  const version = (await db.query<{ user_version: number }>('PRAGMA user_version'))[0]?.user_version ?? 0;
  if (version === SCHEMA_VERSION) return;
  if (version > SCHEMA_VERSION) throw new Error('This data was made with a newer version of Onespace. Update the app first.');
  const hasPages = (await db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pages'")).length > 0;
  const isEmpty = version === 0 && !hasPages;
  if (isEmpty ? mustHaveData : version < 2) throw new Error("This database isn't one Onespace can open.");

  const sql: string[] = [];
  if (!isEmpty) {
    if (version === 2) sql.push(...FOLDERS_TO_PAGES);
    for (const a of ADDED_COLUMNS) {
      if (version >= a.tableSince && version < a.version) sql.push(`ALTER TABLE ${a.table} ADD COLUMN ${a.column}`);
    }
  }
  const statements: SqlStatement[] = [
    ...sql,
    ...CREATE_SQL, // "IF NOT EXISTS", so this only fills in what's missing
    'CREATE TABLE IF NOT EXISTS room_master_table (id INTEGER PRIMARY KEY,identity_hash TEXT)',
    `INSERT OR REPLACE INTO room_master_table (id,identity_hash) VALUES(42, '${ROOM_IDENTITY_HASH}')`,
    `PRAGMA user_version = ${SCHEMA_VERSION}`,
  ].map((s) => ({ sql: s }));
  await db.write(statements);
}
