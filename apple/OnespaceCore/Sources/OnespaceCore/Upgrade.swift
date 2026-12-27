import Foundation

/// Brings an older database (backups can hold versions 2 to 12) to the current one. The same steps as `src/data/upgrade.ts`.
enum Upgrade {
    /// Columns added since version 3. `since` is the version that introduced the table: coming from before that, it's created whole.
    private static let added: [(version: Int, table: String, since: Int, column: String)] = [
        (5, "reminders", 4, "parentId TEXT DEFAULT NULL"),
        (6, "assets", 1, "year INTEGER DEFAULT NULL"),
        (6, "assets", 1, "plate TEXT NOT NULL DEFAULT ''"),
        (6, "assets", 1, "odometer INTEGER DEFAULT NULL"),
        (6, "assets", 1, "odometerAt INTEGER DEFAULT NULL"),
        (6, "upkeep_tasks", 1, "intervalDistance INTEGER DEFAULT NULL"),
        (6, "upkeep_tasks", 1, "lastDoneDistance INTEGER DEFAULT NULL"),
        (6, "upkeep_logs", 1, "mileage INTEGER DEFAULT NULL"),
        (7, "countdowns", 1, "holiday TEXT DEFAULT NULL"),
        (8, "projects", 4, "pageId TEXT DEFAULT NULL"),
        (9, "pages", 1, "isFolder INTEGER NOT NULL DEFAULT 0"),
        (10, "projects", 4, "iconPhoto TEXT DEFAULT NULL"),
        (12, "pages", 1, "projectId TEXT DEFAULT NULL"),
    ]

    /// Version 3 turned folders into pages.
    private static let foldersToPages = [
        "ALTER TABLE pages ADD COLUMN items TEXT NOT NULL DEFAULT ''",
        """
        INSERT INTO pages (id, folderId, parentId, title, icon, coverColor, isFavorite, trashedAt, sortOrder, createdAt, updatedAt, ink, paper, items)
        SELECT id, NULL, parentId, title, CASE WHEN parentId IS NULL THEN '📓' ELSE '📁' END, NULL, 0, NULL, sortOrder, createdAt, updatedAt, '', 'BLANK', '' FROM folders
        """,
        "UPDATE pages SET parentId = folderId WHERE parentId IS NULL AND folderId IN (SELECT id FROM folders)",
        "UPDATE pages SET folderId = NULL",
        """
        INSERT INTO blocks (id, pageId, type, text, checked, indent, childPageId, sortOrder)
        SELECT lower(hex(randomblob(16))), p.parentId, 'PAGE', '', 0, 0, p.id, (CASE WHEN p.id IN (SELECT id FROM folders) THEN 0 ELSE 100000 END) + p.sortOrder
        FROM pages p WHERE p.parentId IN (SELECT id FROM folders)
        """,
        """
        INSERT INTO blocks (id, pageId, type, text, checked, indent, childPageId, sortOrder)
        SELECT lower(hex(randomblob(16))), id, 'PARAGRAPH', '', 0, 0, NULL, 1000000 FROM folders
        """,
        "DROP TABLE folders",
    ]

    static func run(_ db: Database, mustHaveData: Bool = false) throws {
        let version = db.userVersion
        guard version <= Schema.version else { throw OnespaceError("This data was made with a newer version of Onespace. Update the app first.") }
        var sql: [String] = []
        if version < Schema.version {
            let isEmpty = try version == 0 && db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pages'").isEmpty
            guard isEmpty ? !mustHaveData : version >= 2 else { throw OnespaceError("This database isn't one Onespace can open.") }
            if !isEmpty {
                if version == 2 { sql += foldersToPages }
                sql += added.filter { version >= $0.since && version < $0.version }.map { "ALTER TABLE \($0.table) ADD COLUMN \($0.column)" }
            }
            sql += Schema.create // "IF NOT EXISTS", so this only fills in what's missing
            sql += [
                "CREATE TABLE IF NOT EXISTS room_master_table (id INTEGER PRIMARY KEY,identity_hash TEXT)",
                "INSERT OR REPLACE INTO room_master_table (id,identity_hash) VALUES(42, '\(Schema.roomIdentityHash)')",
                "PRAGMA user_version = \(Schema.version)",
            ]
        }
        try db.write((sql + Schema.own).map { Statement($0) })
    }
}
