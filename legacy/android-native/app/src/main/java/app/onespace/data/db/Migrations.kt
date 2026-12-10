package app.onespace.data.db

import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase

/** SQL for [MIGRATION_2_3], kept separate so it can be checked against a plain SQLite database. */
val MIGRATION_2_3_SQL = listOf(
    "ALTER TABLE pages ADD COLUMN items TEXT NOT NULL DEFAULT ''",
    // Every notebook, section and folder becomes a page with the same id, so the tree keeps its shape.
    """INSERT INTO pages (id, folderId, parentId, title, icon, coverColor, isFavorite, trashedAt, sortOrder, createdAt, updatedAt, ink, paper, items)
       SELECT id, NULL, parentId, title, CASE WHEN parentId IS NULL THEN '📓' ELSE '📁' END, NULL, 0, NULL, sortOrder, createdAt, updatedAt, '', 'BLANK', ''
       FROM folders""",
    // Top-level notes move under the page that replaced their folder.
    "UPDATE pages SET parentId = folderId WHERE parentId IS NULL AND folderId IN (SELECT id FROM folders)",
    "UPDATE pages SET folderId = NULL",
    // Former folders list their children as page links (sub-folders first), like any parent page.
    """INSERT INTO blocks (id, pageId, type, text, checked, indent, childPageId, sortOrder)
       SELECT lower(hex(randomblob(16))), p.parentId, 'PAGE', '', 0, 0, p.id,
              (CASE WHEN p.id IN (SELECT id FROM folders) THEN 0 ELSE 100000 END) + p.sortOrder
       FROM pages p WHERE p.parentId IN (SELECT id FROM folders)""",
    """INSERT INTO blocks (id, pageId, type, text, checked, indent, childPageId, sortOrder)
       SELECT lower(hex(randomblob(16))), id, 'PARAGRAPH', '', 0, 0, NULL, 1000000 FROM folders""",
    "DROP TABLE folders",
)

/** 1.1 → 1.2: folders are folded into the page tree and pages gain free-placed items. */
val MIGRATION_2_3 = object : Migration(2, 3) {
    override fun migrate(db: SupportSQLiteDatabase) {
        MIGRATION_2_3_SQL.forEach(db::execSQL)
    }
}
