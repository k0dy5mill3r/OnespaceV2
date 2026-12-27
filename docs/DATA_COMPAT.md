# Data the shared app must stay compatible with

Audited from the Kotlin app 1.39.2 (versionCode 71), kept unmodified in `legacy/android-native/`. Paths below are
relative to `legacy/android-native/app/src/main/java/app/onespace/`. The schema's source of truth is
`legacy/android-native/app/schemas/app.onespace.data.db.OnespaceDatabase/12.json`.

## 1. Database: `onespace.db`, Room version 12

The version is SQLite's `PRAGMA user_version`. Room also checks `room_master_table` (id 42, `identity_hash`
`a0cd61dc74b2e71ce917ab3eed91a276`); a database written here must keep both, or the Kotlin app refuses to open it.

`?` = nullable, `=x` = SQL default. Ids are UUID text. Times are epoch milliseconds. Booleans are 0/1. Enums are
stored by name. Money is whole cents. `sortOrder` is REAL.

| Table | Columns |
|---|---|
| `pages` | id PK, folderId? (unused since v3), parentId?, title, icon?, coverColor? INT (0–7 Kotlin accents, 8–11 newer ones, 0x1000000 + RGB custom; Kotlin reads it modulo 8), icon? ("" = symbol, null = default by name and kind), isFavorite, trashedAt?, sortOrder, createdAt, updatedAt, ink TEXT, paper, items TEXT ='', isFolder =0, projectId? |
| `blocks` | id PK, pageId → pages CASCADE, type, text, checked, indent, childPageId?, sortOrder |
| `countdowns` | id PK, title, emoji, colorIndex, targetAt, allDay, repeat, notes, remindMinutesBefore?, pinned, createdAt, holiday? |
| `assets` | id PK, name, category, location, brand, model, serial, purchasedAt?, warrantyUntil?, notes, createdAt, year?, plate ='', odometer?, odometerAt? |
| `upkeep_tasks` | id PK, assetId? → assets SET NULL, title, intervalValue, intervalUnit, startAt, lastDoneAt?, notes, remind, createdAt, intervalDistance?, lastDoneDistance? |
| `upkeep_logs` | id PK, assetId? → assets SET NULL, taskId? → upkeep_tasks SET NULL, title, kind, doneAt, costCents?, provider, notes, mileage? |
| `reminder_lists` | id PK, title, emoji?, colorIndex, sortOrder, createdAt |
| `reminders` | id PK, title, notes, listId?, projectId?, dueAt?, hasTime, repeat, priority, flagged, completedAt?, sortOrder, createdAt, updatedAt, parentId? (no SQL foreign keys; the app cleans up) |
| `reminder_photos` | id PK, reminderId → reminders CASCADE, file, aspect REAL, createdAt |
| `projects` | id PK, title, emoji, colorIndex, status, area, description, startDate?, targetDate?, budgetCents?, completedAt?, sortOrder, createdAt, updatedAt, pageId?, iconPhoto? |
| `project_expenses` | id PK, projectId → projects CASCADE, title, amountCents, category, vendor, date, notes |
| `project_photos` | id PK, projectId → projects CASCADE, file, aspect REAL, caption, kind, takenAt |
| `project_notes` | (projectId → projects CASCADE, pageId) PK, linkedAt |
| `project_ideas` | id PK, projectId → projects CASCADE, kind, text, url?, title?, file?, aspect REAL, createdAt |

Onespace's own table, not Room's (`ONESPACE_SQL` in `schema.ts`, made by `trackChanges` at every open; Room ignores it, so the Kotlin app still opens our backups and restoring
one of its backups gets the table empty): `asset_icons` | id PK → assets CASCADE, emoji?, iconPhoto? — an upkeep item's own emoji or photo, in `files/project_photos/`.
The SwiftUI app (`apple/`) adds `page_drawings` | id PK → pages CASCADE, drawing BLOB, inkHash — a note's `PKDrawing`, written together with `pages.ink`. It counts only while `inkHash` matches
that ink, so an app that doesn't know the table can change the ink safely. `asset_icons` syncs like Room's tables. Never add columns to Room's tables: Room compares them when the Kotlin app migrates.

Indices: pages(parentId, folderId, updatedAt), blocks(pageId, childPageId), upkeep_tasks(assetId),
upkeep_logs(assetId, taskId, doneAt), reminders(listId, projectId, dueAt, completedAt, parentId), reminder_photos(reminderId),
project_expenses/photos/ideas(projectId), project_notes(pageId). One column each, named `index_<table>_<column>`.

**Enums**
- BlockType: PARAGRAPH H1 H2 H3 BULLET NUMBERED TODO QUOTE CALLOUT CODE DIVIDER PAGE LINK IMAGE
- PaperStyle: BLANK RULED GRID DOTS · Repeat: NONE WEEKLY MONTHLY YEARLY
- AssetCategory: APPLIANCE HVAC PLUMBING ELECTRICAL ROOF_EXTERIOR YARD VEHICLE SAFETY OTHER
- IntervalUnit: DAYS WEEKS MONTHS YEARS · LogKind: MAINTENANCE REPAIR INSTALL INSPECTION UPGRADE
- Priority: NONE LOW MEDIUM HIGH · ReminderRepeat: NONE DAILY WEEKDAYS WEEKLY MONTHLY YEARLY
- ProjectStatus: IDEA PLANNING IN_PROGRESS ON_HOLD DONE · ExpenseCategory: MATERIALS LABOR TOOLS PERMITS DELIVERY OTHER
- PhotoKind: BEFORE PROGRESS PURCHASED RECEIPT AFTER NONE · IdeaKind: PHOTO LINK NOTE

**Meaning that isn't in the schema**
- A page with no parent is a notebook; `isFolder` marks folders; only other pages (notes) hold writing, ink and items. A note can have notes inside it (`parentId`), each with a PAGE block in its writing.
  The Kotlin app turns such a note into a folder at its next start, with its writing in a note at the top: nothing is lost.
- `projectId` on a page hides it from Notes lists, search and exports.
- A PAGE block points at a sub-page through `childPageId`. An IMAGE block's `text` is a file name in `note_images`; a LINK block's `text` is its URL.
- A toggle is a BULLET whose `childPageId` is `toggle` or `toggle-closed`, holding the lines after it with a greater `indent`. There is no TOGGLE type: Room fails on one it
  doesn't know. The Kotlin app shows a bullet with indented lines. Whether it's closed is stored with the note, because handwriting below it moves along.
- `dueAt` is local midnight when `hasTime` is 0. Subtasks have `parentId` and no list or project.

**JSON inside `pages`** (kotlinx.serialization; defaults are left out, so every reader must supply them; empty string = none)
- `ink`: `{version=1, strokes:[{id, tool: PEN|HIGHLIGHTER, color: ARGB number, width, points:[x,y,pressure,…]}]}` in dp.
- `items`: `{version=1, items:[{id, kind: TEXT|IMAGE, x, y, w, h=0, text="", file=""}]}` in dp.
- Stroke ids are 64-bit. OneNote imports use nanosecond clocks, which JavaScript rounds above 2^53, so never match strokes across apps by id.
- Either column can exceed 2 MB, more than Android reads in one row. Lists select them as `''`; the editor reads them with `substr`.

**Start-up fixes** (`src/data/startup.ts`, after every open and restore): writing on a notebook or folder moves into a note inside it, a page that holds only pages becomes a folder, the first reminder lists
are made, and photos of deleted reminders are removed. Not ported: Kotlin 1.35's one-time ink shift, whose marker isn't in backups, so ink on notes
not opened since then may sit too low.

**Migrations.** 1 → wiped (1.0 test installs only). 2→3 is `MIGRATION_2_3_SQL` in `data/db/Migrations.kt` (folders become pages).
3→12 are Room auto-migrations, reproducible from the numbered schema files. Backups can hold any version from 2 to 12.

## 2. Backup `.zip` (`data/backup/BackupManager.kt`)

```
manifest.json                       {format:1, app:"Onespace", appVersion, schema, createdAt, pages, reminders, projects, upkeep, countdowns, photos, bytes}
database/onespace.db                WAL checkpointed into it
database/onespace.db-wal            only if the checkpoint left something; must be restored with the database
settings/settings.preferences_pb    Android DataStore protobuf; missing if never written
files/note_images/<file>            also project_photos/ and reminder_photos/; flat folders
```

- `schema` is the database's `user_version`. `pages` leaves out trashed pages; `upkeep` adds assets, tasks and logs.
- Restore refuses when `manifest.json` is missing, `app` isn't "Onespace", or `schema` is newer than the app. Unknown JSON keys
  and unknown zip entries are ignored, so **only adding** optional fields or entries is safe. `format` is written but never checked.
- Restore sets the current data aside and puts it back on failure, then reschedules reminders.
- Names: `Onespace backup yyyy-MM-dd HHmm.zip`, in a folder `Onespace Backups` or OneDrive's app folder, newest 7 kept.
- Entries have no sizes in their local headers (Java's streaming writer): read through the central directory.
- Not in backups: SharedPreferences `quick_capture`, `project_notes`, `onenote_import`, `note_layout`, `project_prefs`, and the Microsoft sign-in (`ms_app`, `ms_auth*`, `vault`).

**Settings keys:** theme, dynamic_color, hidden_calendars (JSON list of id strings), finger_drawing, calendar_month_view, weather_mode
(OFF/CURRENT/CITY), weather_place (JSON), weather_fahrenheit, user_name, onboarded_v2, today_layout (`WEATHER,!UPKEEP,…`, `!` = hidden),
markdown_folder, markdown_synced_at, backup_folder, last_backup_at, onedrive_backup. The folder values and calendar ids only mean something on the phone that wrote them.

**Start-up fixes the Kotlin app makes that aren't ported yet.** Restored data is left as it was in the backup until the feature arrives:
- `PageRepository.tidyContainers` (every start, and after imports): a page that holds pages becomes a folder, and its own writing moves to a page inside. Ours differs: a note with writing keeps its sub-pages and stays a note, also in imports.
- `ProjectNoteSync`, `private_notes_1_30` (once): moves private project notes. Needed with Projects.
- `reminders.seedIfEmpty` and `sweepPhotos`, and setting every alarm again after a restore. Needed with Reminders and Countdowns.
- Automatic folder and OneDrive backups (`AutoBackup`).

**Password-protected backups (shared app only, `data/backupCrypto.ts`).** Optional, named `….zip.enc`: the ordinary `.zip` above, encrypted. Header: `OSBKENC1`, PBKDF2-SHA-256 iterations (u32 BE), salt (16 bytes), piece size (u32 BE, 1 MiB). Then each piece: IV (12) + AES-256-GCM ciphertext + tag (16); its additional data is the 32-byte header, the piece number (u32 BE) and 1 for the last piece, else 0. Restore recognizes the header, asks for the password and restores the decrypted `.zip` as usual. Plain `.zip` backups are unchanged; the Kotlin app can only read those.

## 3. Notes importers

Every import creates a new top-level page holding the results. None changes existing notes.
Ported to `src/data/import/` and `src/data/export/`. OneNote comes two ways: after signing in to Microsoft (`onenoteAccount.ts`, `onenotePage.ts`: the Kotlin rules below, with ink and placed pictures), or from files
exported from OneNote (`.mht`, `.mhtml`, `.html`; `onenote.ts`), which hold ink only as pictures, so it can't be edited. Unlike the Kotlin app, a OneNote import is written
in one step at the end, so pages OneNote won't send after a second try come in as titles only and aren't remembered for later; sub-pages go inside their page.

| Source | Entry point | Rules to keep |
|---|---|---|
| Markdown, text | `data/transfer/markdown/Markdown.kt` | Front matter; H4–H6 → H3; indent 2 spaces or 1 tab, capped at 4; a lone URL → LINK; `> [!x]` → CALLOUT; lone `![]()` or `![[x.png]]` → IMAGE; lone `[x](y.md)` → PAGE; leading `\` unescaped |
| HTML | `data/transfer/html/Html.kt` | Regex tokenizer; bold/italic/strike kept as Markdown marks; `data-tag="to-do"`, `<en-todo>` and checkboxes → TODO; table cells joined by ` \| ` |
| Evernote `.enex` | `data/transfer/evernote/Enex.kt` | One folder per file; note body goes through the HTML parser; pictures are not imported |
| Google Keep | `parseKeep` in `data/transfer/NotesInterchange.kt` | `.json` with textContent or listContent; trashed notes skipped; attachments placed below the text |
| Notion, Obsidian, Bear, Joplin, Logseq | `importFiles`, same file | `Page.md` beside `Page/` makes sub-pages; Notion's id suffix removed from titles; nested zips opened; shared top folder stripped; a first H1 equal to the title dropped; Obsidian pictures found by name alone |
| OneNote | `data/transfer/onenote/` | Microsoft Graph, scope Notes.Read, PKCE, redirect `app.onespace://auth`; 400 ms between requests; unread pages remembered for later; pictures and ink keep their positions |

Pictures are scaled to at most 2048 px, turned upright and saved as `<uuid>.jpg` (quality 88) or `.png` (with transparency).

**Markdown export** must round-trip through the importer (`MarkdownRoundTripTest`): one `.md` per page, sub-pages in a folder of the same name,
pictures in `attachments/`, ink as a PNG, front matter `title, created, updated, icon, color, pinned, onespace-id`. `.docx` and PDF are export only.

## 4. Sync (shared app only)

**In `onespace.db`**, beside Room's tables, which Room ignores: `sync_rows`, `sync_state`, `sync_log` and triggers named `sync_*`. `user_version` stays 12.
The Kotlin app runs the triggers too after restoring one of our backups, so they use only old SQL.

- `sync_rows`, one per row that changed: `stamp` (when), `vv` (newest stamp seen from each device), `deletedAt` (the tombstone; its line is kept for good),
  `base` (the row before changes others haven't got), `hash` (contents of `ink` or `items`, which sync apart from their page).
- `updatedAt` alone isn't enough: several tables lack it, clocks differ, and it can't tell "newer" from "changed on both".

| Both devices… | Result |
|---|---|
| changed different fields | both kept |
| changed the same field | the later wins; the other value goes into `sync_log`, and Settings can swap them |
| changed the same line of a note | the line is kept twice |
| changed / deleted | the change wins and the row returns |

`sync_log` is written on the device that did the merge and isn't synced.

**Folder** (`Onespace Sync/`): `devices/<device>.zip` with everything one device has, written only by that device; `parts/<device>/<hash>.json` for ink and items; `photos/`.
**Cloud** (OneDrive `Apps/Onespace/`, Google Drive `Onespace Sync/`): `onespace-sync.zip` with `manifest.json` (`format`, `schema`) and `state.json`, as in a device's file but for all devices together
(`replica` is `everyone`); `parts/<hash>.json`; `photos/<dir>/<name>`. In Google Drive these names are flat, and the property `onespace` (`bundle`, `parts`, `photos`, `folder`) tells them apart.
A bundle with an older `schema` or one that's damaged is replaced; a newer one stops syncing until the app is updated. Parts and photos nothing needs are removed after a week.
**Direct**, port 47600: `GET /sync/manifest`, `POST /sync/merge`, `GET` and `PUT` for `/sync/part/…` and `/sync/photo/…`. Messages are encrypted with a key made from the
pairing code (AES-GCM), which is never sent. Only computers answer; phones connect to them. Only private and tailnet addresses are allowed.

**Files of one device**, in no backup: `device/config.json`, `device/folder.json`, `device/cloud-google.json`, `device/cloud-onedrive.json`, `device/markdown.json`, `snapshots/` (safety copies: the newest 5 and one for each of 7 days),
`backups/` (automatic backups, ordinary `.zip` files as in section 2).
