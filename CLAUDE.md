# Onespace — agent guide

Notes + handwriting, calendar, reminders, home projects, upkeep logs, countdowns. Owner/tester: kody (Samsung S24 Ultra, S Pen).
One React app for Windows 11 and macOS (Tauri v2), Android and iOS (Capacitor 8). It will replace the shipping Kotlin app, whose
source is in `legacy/android-native/`. **Status: every section works, plus sync, automatic backups, import, export, search, tray and the four layouts.
Not ported: weather at the current location, widgets, tiles, sharing into the app. iOS and macOS compile only on kody's Mac.**

## Layout
- `src/main.tsx` picks the adapter, then renders `src/app/` (UI: React 19, TypeScript, Vite 8, Tailwind 4; colors in `src/styles.css`)
- `src/app/App.tsx` opens the data, alerts and tray, then shows `Shell.tsx` (sidebar, rail, tabs) inside `lock/AppLock.tsx`, which mounts none of it while locked. One folder per section; `today/` opens first, `notes/` holds the editor and ink, `backup/` sync and backups (shown in Settings)
- `src/app/` helpers: `router.ts` (hash routes, sections), `layout.ts` (widths, saved panel choices, the dragged list width), `session.ts` (`useSession`, `flushAll`), `keyboard.ts` (iOS: `--keyboard`, its height; full-height layouts subtract it),
  `commands.ts` (shortcuts, context-aware New), `Palette.tsx`, `Inspector.tsx` (side panel), `ui/` (parts, dialogs, menus, icons)
- `src/data/` — shared by every system: `index.ts` (`openData`, at start and after a restore), `schema.ts` (version 12, from Room's `12.json`; `ONESPACE_SQL`: our own tables),
  `upgrade.ts` (versions 2–11 → 12), `settings.ts` (the Kotlin app's DataStore file), `backup.ts`, `restore.ts`
- `src/data/store.ts` keeps every table but note contents in memory; `startup.ts` loads it with the Kotlin start-up fixes. One file of rules per feature,
  `notes/editor.ts` (typing, undo, saving), `import/` (OneNote files, and after signing in `onenoteAccount.ts` + `onenotePage.ts`, sign-in `onenote` in `auth.ts`, token in `device/config.json`; Markdown, HTML, Evernote, Keep, zips), `export/` (Markdown, Word, PDF, `exportNotesToFolder`; `mirror.ts` keeps a Markdown folder, also written on hide and blur). All of it is in one sheet, 1.39.2's Import & export (`app/notes/NotesTransfer.tsx`, from Settings, the Notes bar and the palette). A one-off folder pick gives its access back (`folders.release`) unless `held`: it's another feature's folder
- `src/data/sync/` — `track.ts` (triggers that note every change), `merge.ts` (pure rules), `engine.ts` (applies a merge), `snapshots.ts` (safety copies),
  `folder.ts`, `cloud.ts` and `peer.ts` (the three transports), `service.ts` (when, status). For the cloud: `clients.ts` (client IDs), `auth.ts` (sign-in), `stores.ts` (Google Drive, OneDrive). `device.ts` holds choices that belong to one device; `autobackup.ts` the scheduled backups;
  `googleCalendar.ts` reads Google Calendar on computers (read only, its own sign-in `calendar` in `auth.ts`, token in `device/config.json`)
- `src/platform/` — the only code that knows the OS: `types.ts` (contract), `index.ts` (`loadPlatform`), `tauri.ts`, `capacitor.ts`,
  `web.ts` (in memory, for development and tests; not shipped), `shared.ts`, `zip.ts` (web + Capacitor)
- `src-tauri/` — Rust: `db.rs` (SQLite), `archive.rs` (zip), `cloud.rs` (HTTPS, the way back from sign-in, `web_page` for link titles), `security.rs` (Credential Manager/Keychain, Windows Hello), `storage.rs` (path safety), `capabilities/` (what the window may do)
- `native/onespace-device/` — our Capacitor plugin (Java, Swift): folders, cloud sign-in and HTTPS, calendars, handwriting to text
- `android/`, `ios/` — Capacitor projects. Committed; edit only for native settings. `cap sync` overwrites the web files inside them
- `assets/icon.svg` — icon source (`npx tauri icon assets/icon.svg`)
- `legacy/android-native/` — Kotlin app 1.39.2, **read-only reference** with its own CLAUDE.md (its rules apply only in there)
- `docs/DATA_COMPAT.md` — every table, enum, backup rule and importer rule. Read it before touching data, backup or import code

## Platform rules
- Outside `src/platform/`, never import `@tauri-apps/*`, `@capacitor/*`, `@capawesome/*` or `@sqlite.org/*`, or a specific adapter. Use `usePlatform()`. A test enforces this.
- A new OS ability goes into `types.ts` first, then into all three adapters. If a system lacks it, say so in the type (`tray: … | null`, `notifications.survivesExit`); never fake it.
- Adapters stay thin: no SQL about notes, no backup rules, no UI.
- Storage paths are relative, use `/`, and can't leave the app's folder (`safePath` in TS, `Storage::resolve` in Rust: keep both the same).
- `db.write([...])` is one transaction. Never send BEGIN/COMMIT yourself.
- Pictures and zips move by path, not through JavaScript memory: backups exceed 100 MB. Password backups (`backupCrypto.ts`, `.zip.enc`) stream through `readChunks`/`writeChunks`.
- Desktop notifications fire only while the app runs, so `data/alerts.ts` schedules them again at every start.
- `db.replace` keeps the old database beside it as `onespace.db.previous` until the new one is checked. `db.open` puts it back if the app stopped in between: never open a new, empty one instead.
- Only one desktop copy may run: the single-instance plugin shows the first one, and `running.lock` (`lib.rs`) is the backstop. A second would undo a restore in progress.
- Window size and position are saved by the window-state plugin, never whether it was hidden. `fit_to_screen` (`lib.rs`) then keeps it clear of the taskbar.

## Tray (Windows, macOS)
- `App.tsx` says what's in it, `tauri.ts` builds it: Open Onespace, New note, New reminder, Sync now, Quit. A left click opens the window; the tooltip tells the sync state.
- Closing the window saves and hides it (`keepRunning`, on by default, in Settings). With that off, closing quits.
- Quitting saves, hides the window, makes the "when quitting" backup if that's on, then ends. A failed save or backup never keeps it from quitting.
- New note and New reminder close whatever was open. Sync now stays in the background once syncing is set up, and otherwise opens its settings.

## Pen and touch (`src/app/notes/ink.tsx`)
- A pen always writes, also while typing, from the first contact: its pressure counts from 0.2 to 1, so a touch that reports 0 still shows. There's no threshold to add.
- Its side button (`buttons` 2) and other end (32) erase exactly as long as they're held: across lifts, from the middle of a line, and never opening a menu. Hovering never erases.
- Android's WebView keeps a pen that touches with its button held to itself (menu, text selection): the page gets no `pointerdown`. So `MainActivity.java` passes the pen on without its button and sends the window event `spen-barrel` (`detail.pressed`) instead. No browser or unit test shows this: after any change to pen input run `PenButtonTest` on an emulator (Commands). On iPad, `platform.pen` (`Pencil.swift`) keeps Scribble off while a note is open and passes on double tap and squeeze; the simulator has no Pencil.
- Held, it erases handwriting and typed text (`textEraser.ts`, `eraseText`). Letters only fade until the pen lifts, so the text doesn't close up under it. The eraser tool takes handwriting only.
- Fingers and mice draw only in drawing mode; fingers only with "Draw with finger".
- While the pen writes, touches do nothing. The pen takes over from a hand that came first, and touches within half a second of the pen don't draw.
- Two fingers scroll and pinch to zoom, and undo what the first one drew or erased; `glide` keeps the page going after them. With finger drawing off, the browser scrolls with one (`touch-action`); `touchstart` takes two from it.
- Zoom (`notes/zoom.ts`, 25–300%, one for all notes, per device; Ctrl+wheel and buttons on computers) scales the page with a transform on `--zoom`: divide anything measured on the screen by `noteZoom()`; `offsetTop` and ink are in page units. Text never wraps anew.
- Scrolling must never draw React again or listen with a blocking `wheel` or `touchmove`. Only `touchstart` may block, to hold the page under the pen. Finished strokes are their own composited layer (`will-change: opacity`; `transform` would blur it when zoomed), apart from the line being drawn. Never put `content-visibility` on lines: ink is placed by their measured height.

## Data rules
- The database is Room version 12 (`PRAGMA user_version`). There is no JSON state file and no `schemaVersion` field. Keep `user_version` and `room_master_table` valid so the Kotlin app can open our backups.
- Backups from the Kotlin app must always restore. In the manifest and zip, only add optional fields or entries; never rename, move or change meaning.
- Never `SELECT *` from `pages`: `ink` and `items` can be megabytes. Read them with `substr`.
- While `restore/journal.json` exists a restore is unfinished, and `openData` puts the old data back. Keep removing the journal the last step that matters.
- Notes can hold notes (sub-pages), and toggles are bullets with a mark in `childPageId` (`content.ts`). Never add a `BlockType`: the Kotlin app would crash on it. A LINK's title is `title:<name>` in its `childPageId` (`title:` alone: being looked up; none: older); it shows as a blue underlined link (`LinkText`). A pasted copy's `<a>` gives it, else `platform.webPage` + `pageTitle` (`links.ts`). A page's `coverColor` is 0–7 (Kotlin's accents), 8–11 (indigo, coral, amber, cyan) or `CUSTOM_COLOR` + RGB; Kotlin reads any modulo 8. Use `colorOf`/`pageAccent`, never `coverColor % 8` for display.
  Changes to a note's PAGE links from outside its editor go through `relink` (`pages.ts`), so an open note reads them.
- Notes lists: Ctrl/Cmd+click picks rows (the first also picks the open note, `picking`), Esc or a plain click on a note lets go (`notes/organize.ts`). A drag of a picked row moves them all; Delete/Backspace, the bar's trash button or "Delete selected (n)" trash them all in one write (`trashPicked`). New notebooks and folders (`addContainer`) and trashing (`trashAndStay`) never navigate, except to the main list when the open note is trashed. Rows drag (`notes/dragRows.tsx`, HTML drag and drop: mouse only):
  edges place beside, the middle goes into a notebook, folder or note that already holds pages (`dropsInside`), or onto any other note makes a folder of them (`groupIntoFolder`). `placePages` writes `sortOrder` and links in one write; reordering doesn't touch `updatedAt`.
  The sort (Custom, created, modified, title) is per device in localStorage; dragging up or down in another sort makes what's shown the custom order.
  Tauri's window has `dragDropEnabled: false`: on Windows its file drop swallows the page's drag events.
- Pictures in a note: Ctrl/Cmd+click (or "Select picture" in the menu, for touch) picks several; Esc, a plain click or a menu clears. Ctrl+C / "Copy images (n)" puts `text/html` marked `data-onespace-pictures` (file names in order) + PNG of the first on the clipboard, and remembers them (`data/notes/pictureClipboard.ts`) for where the clipboard can't be read; Ctrl+V and the right-click "Paste" (also on empty page) read it back, else system images/text. Delete/Backspace or "Delete selected images (n)" = one `removeLines` write, one undo.
- Formatting suggestions (`notes/formatFixes.ts`, drawer `notes/FormatReview.tsx`): after an import, and "Check formatting" in note and notebook menus. Typed bullets, numbers,
  checkboxes, `#`, `>` and dashes become real blocks; indents, stray spaces, wrapped lines and blank runs get fixed. Notes with ink or items keep their line count. One write, with undo.
- Importers only create pages, from HTML that went through `sanitizeHtml` (`import/sanitize.ts`: no scripts, frames, handlers or tracking pixels). Match the Kotlin parsers' output; port their tests along with them.
- App ids are `app.onespace.next` (mobile) and `app.onespace.desktop`. Don't switch to `app.onespace` without kody's decision: it would install over the Kotlin app, and its data needs a migration first.

## Today and Upkeep
- Today is 1.39.2's (`TodayScreen.kt`) on every system: search box, weather, greeting with `summaryLine`, seven quick tiles, sections, Customize.
- Without a saved layout the order is `STANDARD`; a saved one fills its gaps by the Kotlin app's order (`today.ts`).
- The Event tile adds to the phone's calendar. Computers only read Google Calendar, so there it opens Google's own form in the browser.
- The calendar shows events, countdowns, project targets and upkeep, never reminders. New there makes an event (`addEvent`).
- Upkeep rows always show the due date and the days left (`dueDateText`, `countdownText`), without opening the item.
- Upkeep items and projects take an emoji or a photo (`iconPicker.tsx`, from their form or by clicking the icon). Photos are cut to 256px and kept in `files/project_photos`;
  an item's choice is in `asset_icons` (`setAssetIcon`), a project's in its `emoji`/`iconPhoto` (`setProjectIcon`). Each removes the photo it replaces.
- Today is one column on every system, as on the phone (808px at most). Recent notes is gone; `encodeToday` saves it hidden so the Kotlin app doesn't add it back.
  Pinned notes are compact 56px cards. Notes' "Jump back in" shows the 2 latest as compact rows.

## Reminders
- There's no To-Do view. Reminders is the only one for tasks: what has a date, then "No date", then the lists and Finished (`reminders/lists.tsx`, opened by id: `#/reminders/<list or reminder or done>`).
- A project's tasks stay in Projects, and show in Reminders once they have a date. Every open task must be reachable from one of the two.
- Tables, backups and sync are unchanged: to-dos are `reminders` rows without `dueAt`. The TODO line in a note is something else and stays.
- Checking off a reminder checks off its open subtasks too, in one write (`completeReminder`); undo brings both back. A repeating one moves on and its subtasks start over.

## Sync (details in `docs/DATA_COMPAT.md`)
- No server. Devices swap their whole state through a shared folder (`folder.ts`), Google Drive or OneDrive (`cloud.ts`), or directly (`peer.ts`, port 47600, encrypted with the pairing code; phones only connect, computers also answer).
- Flow: `service.ts` starts a round at start, 5 seconds after the last edit (10 with a cloud), every minute, when the app is shown or focused, and when it's hidden with edits unsent → a transport brings the other state → `mergeDevice` (`engine.ts`) reads both, `mergeTables` decides, a safety copy is made, and one transaction saves it. An edit in between starts it over.
- Versions are counted per device, so a slow clock can't undo newer work. The clock only decides between edits made apart. Deletions stay as tombstones for good.
- Ink and placed items sync by hash, apart from their page, and are joined stroke by stroke. Photos never change once named.
- Triggers see every write, so features need no sync code. A new table goes into `ONESPACE_SQL` (never change Room's) and `ROW_TABLES`, parents first.
- `merge.ts` must give the same answer on both devices: no clock, no chance, no "local" side. An edit beats a deletion; a value that loses goes into `sync_log`.
- Every merge makes a safety copy first. Anything that replaces or copies the whole database runs inside `sync.exclusively`, and `onRestored()` right after it, never inside.
- After a restore the device gets a new name in versions and syncing pauses until the person starts it again.
- Merges wait while a dialog or drawer is open (`canApply`).
- The cloud has one `onespace-sync.zip` that all devices merge and rewrite; ink and photos lie beside it. Google Drive can't refuse a write that comes second, so a device
  whose changes are missing from a bundle it didn't write puts them back. Never write a bundle without having merged the current one, and keep `contents` the same on every device, or they rewrite it forever.
- Refresh tokens, pairing codes and the lock PIN verifier live in `platform.secrets` (Credential Manager, Keychain, Android Keystore) as `device-secrets`; `device/config.json` has "" for them, older files move them there at start. Where `secrets` is null (iOS) they stay in that file. Never in a backup, the interface or errors. App lock (Settings → Security & Privacy, `lock/`): PBKDF2 PIN (`pin.ts`), biometrics via `platform.biometric`, timing in `autoLock.ts`. "Hide screen" covers the window on blur/hide and sets `protectScreen` (FLAG_SECURE, content protection). Android has `allowBackup="false"`; SQLite runs with `secure_delete` and `temp_store = MEMORY` on every system.
- Safety copies: the newest 5 and the last of each of 7 days. A photo a merge takes out stays in `snapshots/photos` while any copy shows it.

## Cloud sync setup
Paste the IDs into `src/data/sync/clients.ts`, then build again. They're public, not secrets. Without one, Settings says so and offers no Connect button.
- **OneDrive**: entra.microsoft.com → App registrations → New, named Onespace, "any organizational directory and personal Microsoft accounts". Authentication → Mobile and desktop
  applications: add `http://localhost` and `onespace://auth` (Entra refuses schemes with dots; also in `auth.ts`, `AndroidManifest.xml` and `Info.plist`); allow public client flows. API permissions: Microsoft Graph, delegated, `Files.ReadWrite.AppFolder` and `Notes.Read` (OneNote import). Application (client) ID → `onedrive`.
- **Google**: console.cloud.google.com, **one project for all systems** (`drive.file` only shows an app its own files). Enable the Google Drive API and the Google Calendar API. Google Auth Platform: audience External,
  scopes `drive.file` and `calendar.readonly` (sensitive: unverified, sign-in warns until Google reviews it), then **publish** it: while it's "Testing", sign-ins end after 7 days. Then make one client for each:
  - Desktop app: ID and secret → `google.desktop`. Google asks for that secret even with PKCE.
  - iOS, bundle ID `app.onespace.next`: ID → `google.ios`.
  - Android, package `app.onespace.next` and the signing key's SHA-1 (`gradlew :app:signingReport` in `android/`): nothing to paste. Each signing key, debug or release, needs its own client.
    Google blocks browser sign-in for Android apps, so Play services do it (`googleToken`). OneDrive uses the browser everywhere.

## Commands
- `npm run dev` — browser, port 1420 · `npm run typecheck` · `npm run lint` · `npm test` · `npm run build`
- In `src-tauri/`: `cargo test` · `cargo clippy --all-targets -- -D warnings` · `cargo fmt --check`. oxlint's rules are in `.oxlintrc.json`, with the reason for each one that's off
- Test against real backups (only read): set `ONESPACE_BACKUPS` to a folder of backup `.zip` files, then `npm test` and `cargo test`. This also draws every view and note in them
- Tests have no browser: `views.test.tsx` draws the app to text at all four widths, `ink.test.tsx` sends pen and touch events to the ink layer
- Windows: `npm run desktop`, `npm run tauri build` → `src-tauri/target/release/bundle/nsis/Onespace_<version>_x64-setup.exe` (unsigned). Needs the Visual Studio C++ Build Tools
- macOS, on a Mac only: `npm run tauri build` → `bundle/macos/Onespace.app` and `bundle/dmg/`. To give it to others it must be signed and notarized. If the dmg step fails with a Finder "AppleEvent timed out", run `CI=true APPLE_SIGNING_IDENTITY=- npm run tauri bundle -- --bundles app,dmg` (skips arranging the window). kody's Mac commits and pushes this folder to GitHub by itself (launchd `app.onespace.github-sync`, every 5 minutes, after 2 without edits). The repository is public: never put secrets or real notes in it
- `npm run apk` — the Android app as a new revision: `android/app/build/outputs/apk/debug/Onespace-<version>-r<revision>.apk`. It raises `revision` in `package.json`,
  which is also Android's `versionCode`, so never lower it: a phone refuses an older one. Settings shows it
- With an emulator running, in `android/`: `gradlew :app:connectedDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.class=app.onespace.next.PenButtonTest`. It uninstalls the app and its data afterwards: never on kody's phone
- `npm run android` — builds, syncs, opens Android Studio. From a terminal: `npm run mobile:sync`, then `gradlew :app:assembleDebug` in `android/`
  with `JAVA_HOME` set to Android Studio's `jbr` and `ANDROID_HOME` to the SDK. Gradle stays at 9.5: 8.x can't run on Java 25, and 9.6 breaks this Android plugin
  The APK is `android/app/build/outputs/apk/debug/app-debug.apk`. A release (`:app:bundleRelease`) needs a signing key, which isn't set up
- iOS, on a Mac with Xcode only: `npm run ios`, then run or archive there. Never save the team in the project (public repository): pass `DEVELOPMENT_TEAM=<id> -allowProvisioningUpdates` to `xcodebuild`, install with `xcrun devicectl device install app`. A free account's build stops opening after 7 days; install over it, never delete the app. Its version is `MARKETING_VERSION` in `project.pbxproj`: raise it with `package.json`'s
- Capacitor stays at 8 until the SQLite and file picker plugins support 9. `overrides` in `package.json` gives its CLI `tar` 8 (security fixes); drop that once the CLI asks for 8 itself

## Working style
- Concise diffs; read only the lines needed. No placeholders, TODO stubs, fake data or empty handlers.
- Trace edge cases (null, empty, old data, rollback, large ink) before editing; mention only what changes behavior.
- Don't refactor, rename, move code or add dependencies unless asked. Ask before irreversible changes.
- Update this file in the same change when paths, commands or the schema change. Keep it under 150 lines.

## UI design language (kody's, preserve)
Shapes are the Kotlin app's (`Common.kt`), colors its roles in Material's blue, as it looks on kody's phone; the same on every system. Not generic AI look. Section headers: accent bar + title + count + action. Cards: 22px corners, low-contrast surface.
Icon tiles: neutral rounded squares, no gradients; page icons have no square at all. Color only in pills, progress, the weather card, pinned notes and page icons. Notes: a Notion-style tree, notebooks as one-line rows (48px) with a color bar and an unfold arrow, notes and sub-pages under them with 1px guide lines, one icon per row and a muted count on notebooks and folders; it stays beside an open note, under a breadcrumb (`Notebook › Folder › Note`). Plain ink text.
Countdowns, upkeep items and projects are 68px cards, all alike (`NearCard` in `ui/parts.tsx`): tinted icon square, title over a line, a pill by nearness (`nearnessOf`, red when late) and a 3px bar (countdowns `nearBar`, upkeep the interval used, projects tasks done); one column on phones, 2–3 on computers. Notes list: favorites and "Jump back in" as cards that slide sideways. Page icons (`PageTile`): the emoji alone, no plate. None chosen → by name (`namedIcon`), else drawn soft-gradient ones (`glyphOf`, `Glyph` in `pickers.tsx`): a journal in the notebook's color, a folder (honey gold while its color is unset or honey amber), a sheet with sky-blue lines, with a pen once it has ink; "" → the folder (a note's sheet) in its color; a notebook's 📓 and any 📁 draw too. `defaultIcon` is the emoji for text (exports). New notebooks start Indigo (`NOTEBOOK_COLOR`), new folders Honey amber (`FOLDER_COLOR`), both with no icon. Clicking one, or "Change icon & color" in its menu, opens `notes/IconColor.tsx` (`data/pageIcons.ts`).
New notes are on ruled paper (`PAPER` in `NoteView.tsx`): white, light blue lines, and a red one at 48px with a margin left of it, where ink has x down to -32. Paper starts at the left, blank pages are centered; both go on without end to the right and below.
A note is a Notion-style document: a big icon and title on top, no plate, `/` opens the insert grid, with toggles, callouts and sub-pages. A toggle can't close over handwriting beside its lines.
No inline bold/italic: block styles and colors only. Check all four widths, light and dark:
under 768 bottom tabs, to 1100 icon rail, to 1440 sidebar + two panes, above that the side panel too. A note's Full screen button (`useFullNote`, not on phones) hides all of them until the note closes and widens the page (`pageWidth`); Ctrl/Cmd+B ends it.
Phones copy 1.39.2: Material 3 tabs Today · Notes · Calendar · Plan · Upkeep (`TAB_GROUPS` in `router.ts`), a segmented switch under the bar for
the views a tab holds (`Bar`), and Today's "Search everything" box, which computers have too. Type is Roboto (Segoe UI where it's missing), titles 22px.
Shortcut hints come from `shortcut()`. Esc closes the top overlay. In a dialog, use `data-autofocus` (React's autoFocus runs too early).
