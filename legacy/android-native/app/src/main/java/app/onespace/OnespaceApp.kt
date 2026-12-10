package app.onespace

import app.onespace.data.repo.ProjectNoteSync
import android.app.Application
import app.onespace.data.calendar.CalendarRepository
import app.onespace.data.db.OnespaceDatabase
import app.onespace.data.backup.BackupManager
import app.onespace.data.links.LinkPreviews
import app.onespace.data.backup.OneDriveBackup
import app.onespace.data.backup.OneDriveClient
import app.onespace.data.transfer.MarkdownMirror
import app.onespace.data.transfer.onenote.MicrosoftAuth
import app.onespace.data.transfer.NotesInterchange
import app.onespace.data.prefs.SettingsStore
import app.onespace.data.repo.CountdownRepository
import app.onespace.data.repo.NoteImageStore
import app.onespace.data.weather.WeatherRepository
import app.onespace.data.repo.PageRepository
import app.onespace.data.repo.ProjectRepository
import app.onespace.data.repo.ReminderRepository
import app.onespace.data.repo.UpkeepRepository
import app.onespace.work.AutoBackup
import app.onespace.work.Notifications
import app.onespace.work.ReminderScheduler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

class AppContainer(val app: Application) {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    val db = OnespaceDatabase.build(app)
    val settings = SettingsStore(app)
    val reminderScheduler = ReminderScheduler(app)
    val images = NoteImageStore(app.filesDir, db.pages())
    val pages = PageRepository(db, images)
    val countdowns = CountdownRepository(db, reminderScheduler)
    val upkeep = UpkeepRepository(db, reminderScheduler)
    val calendar = CalendarRepository(app)
    val weather = WeatherRepository(app, settings)
    val reminders = ReminderRepository(db, reminderScheduler, app.filesDir)
    val projects = ProjectRepository(db, app.filesDir, reminderScheduler, pages)
    val projectNotes = ProjectNoteSync(db, pages, images, projects, app)

    val notesInterchange = NotesInterchange(pages, images, app.cacheDir)
    val microsoftAuth = MicrosoftAuth(app)
    val backups = BackupManager(app, db)
    val linkPreviews = LinkPreviews(app.cacheDir)
    /** A remembered Microsoft sign-in used only for backups to the app's own OneDrive folder. */
    val oneDriveAuth = MicrosoftAuth(app, key = "onedrive", scopes = MicrosoftAuth.ONEDRIVE_SCOPES, remember = true)
    val oneDrive = OneDriveBackup(OneDriveClient { oneDriveAuth.token() }, backups, app.cacheDir)
    val markdownMirror = MarkdownMirror(app.contentResolver, notesInterchange, pages, settings, scope)

    /** Asks the Calendar tab to open a page the next time it shows: 0 calendar, 1 countdowns, 2 new event. */
    val calendarPage = kotlinx.coroutines.flow.MutableStateFlow<Int?>(null)

    /** Asks the Calendar tab to jump to a day. */
    val calendarJump = kotlinx.coroutines.flow.MutableStateFlow<java.time.LocalDate?>(null)
}

class OnespaceApp : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        app.onespace.ui.notes.editor.NoteLayoutLift(this) // notes made from now on start below the pinned title
        container = AppContainer(this)
        Notifications.createChannels(this)
        container.scope.launch {
            val s = container.settings.settings.first()
            if (!s.onboarded) {
                container.pages.seedWelcome()
                container.settings.setOnboarded()
            }
            // Only notes hold writing: anything left on a notebook or folder moves into a note.
            container.pages.tidyContainers()
            container.reminders.seedIfEmpty()
            container.reminders.sweepPhotos()
            container.reminderScheduler.scheduleUpkeep()
            // After a restore, set every alarm again from the restored data.
            if (container.backups.consumeRestoredFlag()) {
                container.reminders.rescheduleAll()
                container.countdowns.all.first().forEach { container.reminderScheduler.scheduleCountdown(it) }
            }
            AutoBackup.schedule(this@OnespaceApp, folder = s.backupFolder != null, oneDrive = s.oneDriveBackup)
        }
        // Home screen widgets follow changes to countdowns and reminders.
        container.scope.launch { app.onespace.widget.WidgetSync.run(this@OnespaceApp) }
        // Each project keeps a page in Notes up to date, so exporting notes takes the projects along.
    }
}
