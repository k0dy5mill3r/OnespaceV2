# Onespace (app.onespace) — agent guide

Native Android app: notes + handwriting, calendar, reminders, home projects, upkeep logs, countdowns.
Owner/tester: kody (Samsung S24 Ultra, S Pen). Latest: versionName 1.39.0, versionCode 69. Single `:app` module.

## Stack (verified in gradle/libs.versions.toml)
Kotlin 2.0.21, AGP 8.7.3 (Gradle 8.11.1, not 8.14), KSP, Compose BOM 2024.12.01 + Material 3, Navigation Compose 2.8.5,
Room 2.6.1 (KSP), DataStore Preferences, WorkManager 2.10, Glance 1.1.1 widgets, kotlinx-serialization-json,
OkHttp 4.12.0 (pinned to cached), ML Kit digital-ink-recognition 18.1.0 (handwriting to text). minSdk 26, compile/target 35.
Manual DI: `AppContainer` in `OnespaceApp.kt` (no Hilt). No Room-less JSON state store exists (see Storage).

## Tree (app/src/main/java/app/onespace)
- `OnespaceApp.kt`, `MainActivity.kt` — AppContainer, entry. Manifest-named classes stay put: `capture/`, `widget/`, `work/`, `ui/AuthRedirectActivity.kt`
- `ui/nav/OnespaceNav.kt` — `TopLevel` tabs: today, notes, calendar, plan, upkeep; routes: search, settings, project/{id}, asset/{id}, reminders/*, note/{id}
- Views: `ui/home` Today · `ui/calendar` + `ui/countdown` · `ui/upkeep` · `ui/search` · `ui/settings` (+ BackupSettings)
- `ui/plan` Plan tab shell (PlanScreen, PlanViewModels) · `ui/plan/reminders` To-Do/Reminders: RemindersHome (lists/smart tiles), ReminderListScreen, ReminderRow (row, swipe, quick add), ReminderSheet (edit sheet), Reminders.kt (labels/due text) · `ui/plan/projects` Projects: ProjectDetail (screen), ProjectOverview, ProjectCosts, ProjectPhotoSection, ProjectNoteCards, ProjectEditSheet, ProjectLabels
- `ui/notes/browse` notebook/folder lists, tree drag · `ui/notes/editor` PageEditorScreen (screen + note editor), PageHeader, BlockRows (block rows/text fields/todo), EditorToolbar, EditorDialogs, PageEditorViewModel, zoom, paste, handwriting sheet · `ui/notes/share` PDF/share · `ui/notes/canvas` floating items
- `ui/ink` ink model + handwriting (stylus) · `ui/transfer` Import & export UI (NotesTransfer, OneNoteImport) · `ui/components`, `ui/theme`
- Storage: `data/db` (Room: entities, DAOs, `OnespaceDatabase.kt`, `Migrations.kt`), `data/repo`, `data/prefs`, `data/backup` (zip backup/restore, OneDrive)
  `data/db` is PINNED: Room's schema folder `app/schemas/app.onespace.data.db.OnespaceDatabase/` is keyed by that class's package. Never move `OnespaceDatabase`.
- Importers/exporters: `data/transfer` (NotesInterchange, NoteFiles sinks/tree, MarkdownMirror, NoteDocument .docx)
  `data/transfer/markdown` (MD parse/write) · `/html` (parseHtml: Keep, ENML) · `/evernote` (parseEnex) · `/onenote` (Graph auth, client, importer)
- Other data: `data/{calendar,weather,holidays,links}`, `util`; `work` WorkManager; `widget` Glance; `capture` quick capture/share/tiles
- Tests: `app/src/test/java/app/onespace` (LogicTest, MarkdownRoundTripTest, NoteDocumentTest, AppFlowTest*). Room schemas: `app/schemas/.../1..12.json`.
  *AppFlowTest (Robolectric) can't download its jar in cloud containers; expect that one failure there.

## Build / run
- `./gradlew :app:assembleRelease` (R8 on); `:app:assembleDebug` (suffix `.debug`); `:app:compileDebugUnitTestKotlin` is the quick compile check; `:app:testDebugUnitTest` (use `--tests Class` to rerun failures only).
- Needs Android SDK 35 + build-tools 35.0.0 (`ANDROID_HOME`). Maven Central may 429 on first resolve: just retry.
- Robolectric UI tests can't run in cloud containers (jar downloads blocked); LogicTest/MarkdownRoundTripTest do. No emulator.
- MS client ID comes from `onespace.msClientId` in gradle.properties (public, not a secret).
- Release signing reads `keystore.properties` (uncommitted); without it, the debug key signs.
- SIGNING: keep using the ORIGINAL key until the on-hold security release ships. Copy
  `/mnt/project-files/onespace/signing/original-debug.keystore` to `~/.android/debug.keystore` (pw android, alias androiddebugkey)
  before assembleRelease; verify with `apksigner verify --print-certs` (cert starts db2162af). Never print or copy signing passwords.
- Deliver APK as `/mnt/project-files/onespace/Onespace-X.Y.Z.apk` + refreshed `onespace-source.zip`; bump versionCode every release.

## Storage and migration (real design — NOT a "schemaVersion v2 JSON state")
There is no JSON app-state file and no `migrateState()`. Persistent state:
1. **Room SQLite `onespace.db`, version 12** (`OnespaceDatabase`). Entities: pages, blocks, countdowns, assets, upkeep tasks/logs,
   reminder lists/reminders/photos, projects/expenses/photos/notes/ideas. Handwriting (`pages.ink`) and floating items (`pages.items`) are JSON-ish text columns.
2. **DataStore** `settings.preferences_pb` (SettingsStore keys; `today_layout` is a serialized list) plus small SharedPreferences (e.g. "onenote_import", "project_prefs", "note_layout").
3. Photo dirs in filesDir: note_images, project_photos, reminder_photos.
**Migration rules:** `exportSchema=true`; each new version gets an updated `app/schemas/.../N.json`. Prefer `AutoMigration(N, N+1)`
(3→12 all auto except hand-written `MIGRATION_2_3` in `data/db/Migrations.kt`). `fallbackToDestructiveMigrationFrom(1)` ONLY (1.0 test installs); never add other destructive paths.
New column needs a default. Never `SELECT *` over `pages` (ink can exceed the 2 MB CursorWindow): use the LIGHT column list and `PageRepository.ink()/items()/full()`.
Test hand-written SQL against sqlite3 and the schema JSON. One-off data fixes run once, gated by a pref flag (pattern: `private_notes_1_30`).

## Backup format (data/backup/BackupManager)
`.zip` with `manifest.json` {format=1, app="Onespace", appVersion, schema (=Room version), createdAt, counts, bytes},
`database/onespace.db` (WAL checkpointed), `settings/settings.preferences_pb`, `files/{note_images,project_photos,reminder_photos}/…`.
Restore: reject if `app != "Onespace"` or `manifest.schema` > installed DB version; sets current data aside, rolls back on failure,
relies on Room migrating an older DB on next open, then restarts (restored flag reschedules reminders). Older backups must keep restoring: never change
manifest field names/meaning or zip paths; only add optional fields with defaults. Targets: local SAF folder ("Onespace Backups", daily WorkManager, keep 7) and OneDrive app folder (keep 7).
On hold (branch `security-fixes`): password-encrypted `.onespace` backups, app lock.

## Importers that actually exist
- **OneNote**: Microsoft Graph (OAuth PKCE, redirect `app.onespace://auth`, scope Notes.Read) in `data/transfer/onenote` + `ui/transfer/OneNoteImport.kt`. Throttle-aware (400 ms spacing, pending pages retried).
- **Evernote** `.enex` (`parseEnex` in data/transfer/evernote/Enex.kt), **Google Keep** Takeout `.zip` and Notion `.zip` (detected by name in ui/transfer/NotesTransfer), Obsidian/Bear/Joplin/Logseq folders, any `.md/.txt/.html`: all via `NotesInterchange` + `data/transfer/{markdown,html}`.
- Exports: Markdown `.zip`/folder (round-trip tested), Word `.docx` zip, PDF, live Markdown mirror folder.
Importers only create pages; they must not alter existing pages or the schema. Keep `MarkdownRoundTripTest` green.

## Notes model (don't regress)
Notebook = top-level page; folder = `PageEntity.isFolder`; only notes hold blocks/ink/items. Project notes have `projectId` and are hidden from Notes lists/search/exports.
Ink/items must not shift when text changes elsewhere (see ui/notes/editor/PageEditorViewModel.onBlocksLaidOut). No inline bold/italic: block styles + colors only.

## Coding rules (token-saving)
- Reply with concise diffs/edits only; never re-print whole files. Use Edit on exact snippets; read only the needed line ranges.
- Zero placeholder code: no TODO stubs, fake data, empty handlers, or commented-out code.
- Trace edge cases (null, empty, rotation, old data, rollback, large ink) silently before editing; mention only what changes behavior.
- Don't refactor, rename, or move code unless asked. Match surrounding style. No new dependencies without asking.
- Never change DB/backup/importer behavior without checking it against existing user backups and `app/schemas`.

## UI design language (kody's, preserve)
Not Notion-like, not generic AI look. Use `ui/components/Common.kt`: `SectionHeader` (accent bar + title + count + action), `OnespaceCard` (22dp, surfaceContainerLow),
`NoticeCard`, `GlyphTile` (neutral surfaceContainerHighest rounded square, onSurface symbol, no gradient or color). Color only in pills/progress.
Notes: notebook cards, plain ink text. Countdown cards all same small size. Test on S24 Ultra widths and tablets (`readableWidth`, notes split view).

## Workflow (token-efficient)
- Output concise diffs/edits only; no whole-file reprints. Zero placeholders. Trace edge cases silently, report only behavior changes.
- Keep CLAUDE.md current: update it in the same change whenever file paths move or the Room schema/version changes (add `app/schemas/.../N.json`, note the new version above).
- Quick check after edits: `:app:compileDebugUnitTestKotlin`, then `:app:testDebugUnitTest` (rerun only failing classes). Splits/moves: script them, then let the compiler find missing imports.

## Process
Ask before irreversible changes. Update `README.md` features and this file when architecture changes. Keep this file under 150 lines.
