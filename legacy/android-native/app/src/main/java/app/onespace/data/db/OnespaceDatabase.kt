package app.onespace.data.db

import android.content.Context
import androidx.room.AutoMigration
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase

@Database(
    entities = [
        PageEntity::class, BlockEntity::class,
        CountdownEntity::class,
        AssetEntity::class, UpkeepTaskEntity::class, UpkeepLogEntity::class,
        ReminderListEntity::class, ReminderEntity::class, ReminderPhotoEntity::class,
        ProjectEntity::class, ProjectExpenseEntity::class, ProjectPhotoEntity::class, ProjectNoteEntity::class, ProjectIdeaEntity::class,
    ],
    version = 12,
    exportSchema = true,
    // 1.3 → 1.4 only adds the reminder and project tables; 1.5 → 1.6 adds subtasks and reminder photos;
    // 1.7 adds vehicle details and mileage to upkeep.
    autoMigrations = [AutoMigration(from = 3, to = 4), AutoMigration(from = 4, to = 5), AutoMigration(from = 5, to = 6), AutoMigration(from = 6, to = 7), AutoMigration(from = 7, to = 8), AutoMigration(from = 8, to = 9), AutoMigration(from = 9, to = 10), AutoMigration(from = 10, to = 11), AutoMigration(from = 11, to = 12)],
)
abstract class OnespaceDatabase : RoomDatabase() {
    abstract fun pages(): PageDao
    abstract fun blocks(): BlockDao
    abstract fun countdowns(): CountdownDao
    abstract fun upkeep(): UpkeepDao
    abstract fun reminders(): ReminderDao
    abstract fun projects(): ProjectDao

    companion object {
        fun build(context: Context): OnespaceDatabase =
            Room.databaseBuilder(context, OnespaceDatabase::class.java, "onespace.db")
                .addMigrations(MIGRATION_2_3)
                // 1.0 test installs predate the notes model and are reset.
                .fallbackToDestructiveMigrationFrom(1)
                .build()
    }
}
