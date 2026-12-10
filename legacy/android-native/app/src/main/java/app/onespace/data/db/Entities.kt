package app.onespace.data.db

import androidx.room.ColumnInfo
import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Index
import androidx.room.PrimaryKey

// ---------- Pages ----------

/**
 * Block kinds. [LINK] holds a web address in its text and shows as a card (a video for YouTube).
 * [IMAGE] is a picture in line with the text; its text is the picture's file name in note_images.
 */
enum class BlockType { PARAGRAPH, H1, H2, H3, BULLET, NUMBERED, TODO, QUOTE, CALLOUT, CODE, DIVIDER, PAGE, LINK, IMAGE }

/**
 * A page. Pages nest: any page can hold sub-pages via [parentId], and top-level pages
 * (parentId null) make up the sidebar tree.
 */
@Entity(tableName = "pages", indices = [Index("parentId"), Index("folderId"), Index("updatedAt")])
data class PageEntity(
    @PrimaryKey val id: String,
    /** Unused since database version 3, when folders became pages. Kept to avoid a table rebuild. */
    val folderId: String? = null,
    val parentId: String?,
    val title: String,
    val icon: String?,
    val coverColor: Int?,
    val isFavorite: Boolean = false,
    val trashedAt: Long? = null,
    val sortOrder: Double,
    val createdAt: Long,
    val updatedAt: Long,
    /** Handwriting on this note, serialized [app.onespace.ui.ink.InkDocument] in dp units. */
    val ink: String = "",
    val paper: PaperStyle = PaperStyle.BLANK,
    /** Free-placed text boxes and images, serialized [app.onespace.ui.notes.canvas.NoteItems]. */
    @ColumnInfo(defaultValue = "") val items: String = "",
    /** A folder holds notes and other folders, never writing of its own. Top-level pages are notebooks and always hold. */
    @ColumnInfo(defaultValue = "0") val isFolder: Boolean = false,
    /**
     * Set on a project's own note while it lives only inside that project: it stays out of Notes
     * (lists, search, exports) until the project is exported as a note.
     */
    @ColumnInfo(defaultValue = "NULL") val projectId: String? = null,
)

/** Notebooks (top level) and folders hold notes and folders. Only notes hold typing and handwriting. */
val PageEntity.isContainer: Boolean get() = projectId == null && (parentId == null || isFolder)

@Entity(
    tableName = "blocks",
    foreignKeys = [ForeignKey(
        entity = PageEntity::class,
        parentColumns = ["id"],
        childColumns = ["pageId"],
        onDelete = ForeignKey.CASCADE,
    )],
    indices = [Index("pageId"), Index("childPageId")],
)
data class BlockEntity(
    @PrimaryKey val id: String,
    val pageId: String,
    val type: BlockType,
    val text: String,
    val checked: Boolean = false,
    val indent: Int = 0,
    val childPageId: String? = null,
    val sortOrder: Double,
)

// ---------- Countdowns ----------

enum class Repeat { NONE, WEEKLY, MONTHLY, YEARLY }

@Entity(tableName = "countdowns")
data class CountdownEntity(
    @PrimaryKey val id: String,
    val title: String,
    val emoji: String,
    val colorIndex: Int,
    val targetAt: Long,
    val allDay: Boolean,
    val repeat: Repeat,
    val notes: String,
    /** Minutes before the event to notify, or null for no reminder. */
    val remindMinutesBefore: Int?,
    val pinned: Boolean = false,
    val createdAt: Long,
    /** A holiday (see data/holidays) whose date this countdown follows each year, e.g. "thanksgiving". */
    @androidx.room.ColumnInfo(defaultValue = "NULL") val holiday: String? = null,
)

// ---------- Upkeep (home and vehicles) ----------

enum class AssetCategory { APPLIANCE, HVAC, PLUMBING, ELECTRICAL, ROOF_EXTERIOR, YARD, VEHICLE, SAFETY, OTHER }
enum class IntervalUnit { DAYS, WEEKS, MONTHS, YEARS }
enum class LogKind { MAINTENANCE, REPAIR, INSTALL, INSPECTION, UPGRADE }

@Entity(tableName = "assets")
data class AssetEntity(
    @PrimaryKey val id: String,
    val name: String,
    val category: AssetCategory,
    val location: String,
    val brand: String,
    val model: String,
    val serial: String,
    val purchasedAt: Long?,
    val warrantyUntil: Long?,
    val notes: String,
    val createdAt: Long,
    /** Vehicles: model year. */
    @ColumnInfo(defaultValue = "NULL") val year: Int? = null,
    /** Vehicles: licence plate. ([serial] holds the VIN.) */
    @ColumnInfo(defaultValue = "") val plate: String = "",
    /** Vehicles: last known odometer reading, in the phone's distance unit. */
    @ColumnInfo(defaultValue = "NULL") val odometer: Int? = null,
    @ColumnInfo(defaultValue = "NULL") val odometerAt: Long? = null,
) {
    val isVehicle: Boolean get() = category == AssetCategory.VEHICLE
}

@Entity(
    tableName = "upkeep_tasks",
    foreignKeys = [ForeignKey(
        entity = AssetEntity::class,
        parentColumns = ["id"],
        childColumns = ["assetId"],
        onDelete = ForeignKey.SET_NULL,
    )],
    indices = [Index("assetId")],
)
data class UpkeepTaskEntity(
    @PrimaryKey val id: String,
    val assetId: String?,
    val title: String,
    val intervalValue: Int,
    val intervalUnit: IntervalUnit,
    /** Anchor for the first due date when the task has never been done. */
    val startAt: Long,
    val lastDoneAt: Long?,
    val notes: String,
    val remind: Boolean = true,
    val createdAt: Long,
    /** Vehicles: also due every this many miles (or km), whichever comes first. */
    @ColumnInfo(defaultValue = "NULL") val intervalDistance: Int? = null,
    /** Vehicles: odometer reading when last done. */
    @ColumnInfo(defaultValue = "NULL") val lastDoneDistance: Int? = null,
)

@Entity(
    tableName = "upkeep_logs",
    foreignKeys = [
        ForeignKey(
            entity = AssetEntity::class,
            parentColumns = ["id"],
            childColumns = ["assetId"],
            onDelete = ForeignKey.SET_NULL,
        ),
        ForeignKey(
            entity = UpkeepTaskEntity::class,
            parentColumns = ["id"],
            childColumns = ["taskId"],
            onDelete = ForeignKey.SET_NULL,
        ),
    ],
    indices = [Index("assetId"), Index("taskId"), Index("doneAt")],
)
data class UpkeepLogEntity(
    @PrimaryKey val id: String,
    val assetId: String?,
    val taskId: String?,
    val title: String,
    val kind: LogKind,
    val doneAt: Long,
    /** Cost in cents, null when unknown. */
    val costCents: Long?,
    val provider: String,
    val notes: String,
    /** Vehicles: odometer reading when the work was done. */
    @ColumnInfo(defaultValue = "NULL") val mileage: Int? = null,
)

// ---------- Ink ----------

enum class PaperStyle { BLANK, RULED, GRID, DOTS }
