package app.onespace.data.db

import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Index
import androidx.room.PrimaryKey

// ---------- Reminders ----------

/** A user list of reminders, e.g. "Groceries" or "Errands". */
@Entity(tableName = "reminder_lists")
data class ReminderListEntity(
    @PrimaryKey val id: String,
    val title: String,
    val emoji: String? = null,
    val colorIndex: Int = 0,
    val sortOrder: Double,
    val createdAt: Long,
)

enum class Priority { NONE, LOW, MEDIUM, HIGH }

enum class ReminderRepeat { NONE, DAILY, WEEKDAYS, WEEKLY, MONTHLY, YEARLY }

/**
 * A reminder. It can live in a list, belong to a project as one of its tasks, or both.
 * [dueAt] is local midnight of the due day when [hasTime] is false.
 */
@Entity(tableName = "reminders", indices = [Index("listId"), Index("projectId"), Index("dueAt"), Index("completedAt"), Index("parentId")])
data class ReminderEntity(
    @PrimaryKey val id: String,
    val title: String,
    val notes: String = "",
    val listId: String? = null,
    val projectId: String? = null,
    val dueAt: Long? = null,
    val hasTime: Boolean = false,
    val repeat: ReminderRepeat = ReminderRepeat.NONE,
    val priority: Priority = Priority.NONE,
    val flagged: Boolean = false,
    val completedAt: Long? = null,
    val sortOrder: Double,
    val createdAt: Long,
    val updatedAt: Long,
    /** Set on a subtask: the reminder it belongs to. Subtasks have no list or project of their own. */
    @androidx.room.ColumnInfo(defaultValue = "NULL") val parentId: String? = null,
)

/** A picture attached to a reminder or one of its subtasks. */
@Entity(
    tableName = "reminder_photos",
    foreignKeys = [ForeignKey(entity = ReminderEntity::class, parentColumns = ["id"], childColumns = ["reminderId"], onDelete = ForeignKey.CASCADE)],
    indices = [Index("reminderId")],
)
data class ReminderPhotoEntity(
    @PrimaryKey val id: String,
    val reminderId: String,
    val file: String,
    val aspect: Float,
    val createdAt: Long,
)


// ---------- Projects ----------

enum class ProjectStatus { IDEA, PLANNING, IN_PROGRESS, ON_HOLD, DONE }

/** A home project: what, where, when, how much, and everything that goes with it. */
@Entity(tableName = "projects")
data class ProjectEntity(
    @PrimaryKey val id: String,
    val title: String,
    val emoji: String = "🔨",
    val colorIndex: Int = 0,
    val status: ProjectStatus = ProjectStatus.PLANNING,
    val area: String = "",
    val description: String = "",
    val startDate: Long? = null,
    val targetDate: Long? = null,
    val budgetCents: Long? = null,
    val completedAt: Long? = null,
    val sortOrder: Double,
    val createdAt: Long,
    val updatedAt: Long,
    /** The page in Notes that mirrors this project (see ProjectNoteSync). */
    @androidx.room.ColumnInfo(defaultValue = "NULL") val pageId: String? = null,
    /** A photo used as the project's icon (a file in project_photos); [emoji] still stands in where only text fits. */
    @androidx.room.ColumnInfo(defaultValue = "NULL") val iconPhoto: String? = null,
)

enum class ExpenseCategory { MATERIALS, LABOR, TOOLS, PERMITS, DELIVERY, OTHER }

@Entity(
    tableName = "project_expenses",
    foreignKeys = [ForeignKey(entity = ProjectEntity::class, parentColumns = ["id"], childColumns = ["projectId"], onDelete = ForeignKey.CASCADE)],
    indices = [Index("projectId")],
)
data class ProjectExpenseEntity(
    @PrimaryKey val id: String,
    val projectId: String,
    val title: String,
    val amountCents: Long,
    val category: ExpenseCategory = ExpenseCategory.MATERIALS,
    val vendor: String = "",
    val date: Long,
    val notes: String = "",
)

/** A project photo's tag. [NONE] is a photo left untagged. */
enum class PhotoKind { BEFORE, PROGRESS, PURCHASED, RECEIPT, AFTER, NONE }

@Entity(
    tableName = "project_photos",
    foreignKeys = [ForeignKey(entity = ProjectEntity::class, parentColumns = ["id"], childColumns = ["projectId"], onDelete = ForeignKey.CASCADE)],
    indices = [Index("projectId")],
)
data class ProjectPhotoEntity(
    @PrimaryKey val id: String,
    val projectId: String,
    val file: String,
    val aspect: Float,
    val caption: String = "",
    val kind: PhotoKind = PhotoKind.PROGRESS,
    val takenAt: Long,
)

/** A note from the Notes tab linked to a project. */
@Entity(
    tableName = "project_notes",
    primaryKeys = ["projectId", "pageId"],
    foreignKeys = [ForeignKey(entity = ProjectEntity::class, parentColumns = ["id"], childColumns = ["projectId"], onDelete = ForeignKey.CASCADE)],
    indices = [Index("pageId")],
)
data class ProjectNoteEntity(val projectId: String, val pageId: String, val linkedAt: Long)

enum class IdeaKind { PHOTO, LINK, NOTE }

/**
 * Something saved for inspiration on a project: a photo (camera or gallery), a web link, or a typed
 * note. Photos live in project_photos next to the project's own photos, so backups carry them.
 */
@Entity(
    tableName = "project_ideas",
    foreignKeys = [ForeignKey(entity = ProjectEntity::class, parentColumns = ["id"], childColumns = ["projectId"], onDelete = ForeignKey.CASCADE)],
    indices = [Index("projectId")],
)
data class ProjectIdeaEntity(
    @PrimaryKey val id: String,
    val projectId: String,
    val kind: IdeaKind,
    /** The note's text, or a caption for a photo or link. */
    val text: String = "",
    val url: String? = null,
    /** A link's page title, saved so the card reads well offline. */
    val title: String? = null,
    val file: String? = null,
    val aspect: Float = 1f,
    val createdAt: Long,
)
