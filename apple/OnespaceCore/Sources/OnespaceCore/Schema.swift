/// Database version 12, exactly as Room creates it in the Kotlin app and `src/data/schema.ts` in the shared one (a test
/// compares them). All three open each other's backups, so a change here needs a new version in all of them.
public enum Schema {
    public static let version = 12
    /// Room refuses to open a database whose stored hash differs.
    static let roomIdentityHash = "a0cd61dc74b2e71ce917ab3eed91a276"

    static let create: [String] = [
        "CREATE TABLE IF NOT EXISTS `pages` (`id` TEXT NOT NULL, `folderId` TEXT, `parentId` TEXT, `title` TEXT NOT NULL, `icon` TEXT, `coverColor` INTEGER, `isFavorite` INTEGER NOT NULL, `trashedAt` INTEGER, `sortOrder` REAL NOT NULL, `createdAt` INTEGER NOT NULL, `updatedAt` INTEGER NOT NULL, `ink` TEXT NOT NULL, `paper` TEXT NOT NULL, `items` TEXT NOT NULL DEFAULT '', `isFolder` INTEGER NOT NULL DEFAULT 0, `projectId` TEXT DEFAULT NULL, PRIMARY KEY(`id`))",
        "CREATE INDEX IF NOT EXISTS `index_pages_parentId` ON `pages` (`parentId`)",
        "CREATE INDEX IF NOT EXISTS `index_pages_folderId` ON `pages` (`folderId`)",
        "CREATE INDEX IF NOT EXISTS `index_pages_updatedAt` ON `pages` (`updatedAt`)",
        "CREATE TABLE IF NOT EXISTS `blocks` (`id` TEXT NOT NULL, `pageId` TEXT NOT NULL, `type` TEXT NOT NULL, `text` TEXT NOT NULL, `checked` INTEGER NOT NULL, `indent` INTEGER NOT NULL, `childPageId` TEXT, `sortOrder` REAL NOT NULL, PRIMARY KEY(`id`), FOREIGN KEY(`pageId`) REFERENCES `pages`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE )",
        "CREATE INDEX IF NOT EXISTS `index_blocks_pageId` ON `blocks` (`pageId`)",
        "CREATE INDEX IF NOT EXISTS `index_blocks_childPageId` ON `blocks` (`childPageId`)",
        "CREATE TABLE IF NOT EXISTS `countdowns` (`id` TEXT NOT NULL, `title` TEXT NOT NULL, `emoji` TEXT NOT NULL, `colorIndex` INTEGER NOT NULL, `targetAt` INTEGER NOT NULL, `allDay` INTEGER NOT NULL, `repeat` TEXT NOT NULL, `notes` TEXT NOT NULL, `remindMinutesBefore` INTEGER, `pinned` INTEGER NOT NULL, `createdAt` INTEGER NOT NULL, `holiday` TEXT DEFAULT NULL, PRIMARY KEY(`id`))",
        "CREATE TABLE IF NOT EXISTS `assets` (`id` TEXT NOT NULL, `name` TEXT NOT NULL, `category` TEXT NOT NULL, `location` TEXT NOT NULL, `brand` TEXT NOT NULL, `model` TEXT NOT NULL, `serial` TEXT NOT NULL, `purchasedAt` INTEGER, `warrantyUntil` INTEGER, `notes` TEXT NOT NULL, `createdAt` INTEGER NOT NULL, `year` INTEGER DEFAULT NULL, `plate` TEXT NOT NULL DEFAULT '', `odometer` INTEGER DEFAULT NULL, `odometerAt` INTEGER DEFAULT NULL, PRIMARY KEY(`id`))",
        "CREATE TABLE IF NOT EXISTS `upkeep_tasks` (`id` TEXT NOT NULL, `assetId` TEXT, `title` TEXT NOT NULL, `intervalValue` INTEGER NOT NULL, `intervalUnit` TEXT NOT NULL, `startAt` INTEGER NOT NULL, `lastDoneAt` INTEGER, `notes` TEXT NOT NULL, `remind` INTEGER NOT NULL, `createdAt` INTEGER NOT NULL, `intervalDistance` INTEGER DEFAULT NULL, `lastDoneDistance` INTEGER DEFAULT NULL, PRIMARY KEY(`id`), FOREIGN KEY(`assetId`) REFERENCES `assets`(`id`) ON UPDATE NO ACTION ON DELETE SET NULL )",
        "CREATE INDEX IF NOT EXISTS `index_upkeep_tasks_assetId` ON `upkeep_tasks` (`assetId`)",
        "CREATE TABLE IF NOT EXISTS `upkeep_logs` (`id` TEXT NOT NULL, `assetId` TEXT, `taskId` TEXT, `title` TEXT NOT NULL, `kind` TEXT NOT NULL, `doneAt` INTEGER NOT NULL, `costCents` INTEGER, `provider` TEXT NOT NULL, `notes` TEXT NOT NULL, `mileage` INTEGER DEFAULT NULL, PRIMARY KEY(`id`), FOREIGN KEY(`assetId`) REFERENCES `assets`(`id`) ON UPDATE NO ACTION ON DELETE SET NULL , FOREIGN KEY(`taskId`) REFERENCES `upkeep_tasks`(`id`) ON UPDATE NO ACTION ON DELETE SET NULL )",
        "CREATE INDEX IF NOT EXISTS `index_upkeep_logs_assetId` ON `upkeep_logs` (`assetId`)",
        "CREATE INDEX IF NOT EXISTS `index_upkeep_logs_taskId` ON `upkeep_logs` (`taskId`)",
        "CREATE INDEX IF NOT EXISTS `index_upkeep_logs_doneAt` ON `upkeep_logs` (`doneAt`)",
        "CREATE TABLE IF NOT EXISTS `reminder_lists` (`id` TEXT NOT NULL, `title` TEXT NOT NULL, `emoji` TEXT, `colorIndex` INTEGER NOT NULL, `sortOrder` REAL NOT NULL, `createdAt` INTEGER NOT NULL, PRIMARY KEY(`id`))",
        "CREATE TABLE IF NOT EXISTS `reminders` (`id` TEXT NOT NULL, `title` TEXT NOT NULL, `notes` TEXT NOT NULL, `listId` TEXT, `projectId` TEXT, `dueAt` INTEGER, `hasTime` INTEGER NOT NULL, `repeat` TEXT NOT NULL, `priority` TEXT NOT NULL, `flagged` INTEGER NOT NULL, `completedAt` INTEGER, `sortOrder` REAL NOT NULL, `createdAt` INTEGER NOT NULL, `updatedAt` INTEGER NOT NULL, `parentId` TEXT DEFAULT NULL, PRIMARY KEY(`id`))",
        "CREATE INDEX IF NOT EXISTS `index_reminders_listId` ON `reminders` (`listId`)",
        "CREATE INDEX IF NOT EXISTS `index_reminders_projectId` ON `reminders` (`projectId`)",
        "CREATE INDEX IF NOT EXISTS `index_reminders_dueAt` ON `reminders` (`dueAt`)",
        "CREATE INDEX IF NOT EXISTS `index_reminders_completedAt` ON `reminders` (`completedAt`)",
        "CREATE INDEX IF NOT EXISTS `index_reminders_parentId` ON `reminders` (`parentId`)",
        "CREATE TABLE IF NOT EXISTS `reminder_photos` (`id` TEXT NOT NULL, `reminderId` TEXT NOT NULL, `file` TEXT NOT NULL, `aspect` REAL NOT NULL, `createdAt` INTEGER NOT NULL, PRIMARY KEY(`id`), FOREIGN KEY(`reminderId`) REFERENCES `reminders`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE )",
        "CREATE INDEX IF NOT EXISTS `index_reminder_photos_reminderId` ON `reminder_photos` (`reminderId`)",
        "CREATE TABLE IF NOT EXISTS `projects` (`id` TEXT NOT NULL, `title` TEXT NOT NULL, `emoji` TEXT NOT NULL, `colorIndex` INTEGER NOT NULL, `status` TEXT NOT NULL, `area` TEXT NOT NULL, `description` TEXT NOT NULL, `startDate` INTEGER, `targetDate` INTEGER, `budgetCents` INTEGER, `completedAt` INTEGER, `sortOrder` REAL NOT NULL, `createdAt` INTEGER NOT NULL, `updatedAt` INTEGER NOT NULL, `pageId` TEXT DEFAULT NULL, `iconPhoto` TEXT DEFAULT NULL, PRIMARY KEY(`id`))",
        "CREATE TABLE IF NOT EXISTS `project_expenses` (`id` TEXT NOT NULL, `projectId` TEXT NOT NULL, `title` TEXT NOT NULL, `amountCents` INTEGER NOT NULL, `category` TEXT NOT NULL, `vendor` TEXT NOT NULL, `date` INTEGER NOT NULL, `notes` TEXT NOT NULL, PRIMARY KEY(`id`), FOREIGN KEY(`projectId`) REFERENCES `projects`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE )",
        "CREATE INDEX IF NOT EXISTS `index_project_expenses_projectId` ON `project_expenses` (`projectId`)",
        "CREATE TABLE IF NOT EXISTS `project_photos` (`id` TEXT NOT NULL, `projectId` TEXT NOT NULL, `file` TEXT NOT NULL, `aspect` REAL NOT NULL, `caption` TEXT NOT NULL, `kind` TEXT NOT NULL, `takenAt` INTEGER NOT NULL, PRIMARY KEY(`id`), FOREIGN KEY(`projectId`) REFERENCES `projects`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE )",
        "CREATE INDEX IF NOT EXISTS `index_project_photos_projectId` ON `project_photos` (`projectId`)",
        "CREATE TABLE IF NOT EXISTS `project_notes` (`projectId` TEXT NOT NULL, `pageId` TEXT NOT NULL, `linkedAt` INTEGER NOT NULL, PRIMARY KEY(`projectId`, `pageId`), FOREIGN KEY(`projectId`) REFERENCES `projects`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE )",
        "CREATE INDEX IF NOT EXISTS `index_project_notes_pageId` ON `project_notes` (`pageId`)",
        "CREATE TABLE IF NOT EXISTS `project_ideas` (`id` TEXT NOT NULL, `projectId` TEXT NOT NULL, `kind` TEXT NOT NULL, `text` TEXT NOT NULL, `url` TEXT, `title` TEXT, `file` TEXT, `aspect` REAL NOT NULL, `createdAt` INTEGER NOT NULL, PRIMARY KEY(`id`), FOREIGN KEY(`projectId`) REFERENCES `projects`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE )",
        "CREATE INDEX IF NOT EXISTS `index_project_ideas_projectId` ON `project_ideas` (`projectId`)",
    ]

    /// Tables beside Room's, which the other apps ignore. `asset_icons` is the shared app's. `page_drawings` is this app's:
    /// a note's PKDrawing, with everything PencilKit knows about it. `inkHash` says which `pages.ink` it goes with (see `Store.saveInk`).
    static let own: [String] = [
        "CREATE TABLE IF NOT EXISTS `asset_icons` (`id` TEXT NOT NULL, `emoji` TEXT, `iconPhoto` TEXT, PRIMARY KEY(`id`), FOREIGN KEY(`id`) REFERENCES `assets`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE )",
        "CREATE TABLE IF NOT EXISTS `page_drawings` (`id` TEXT NOT NULL, `drawing` BLOB NOT NULL, `inkHash` TEXT NOT NULL, PRIMARY KEY(`id`), FOREIGN KEY(`id`) REFERENCES `pages`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE )",
    ]
}
