# Onespace for iPhone and iPad

The SwiftUI app. One target for both devices, iOS and iPadOS 17 or later, built with Xcode 16 or newer. It needs no packages from the network.

## Open and run
1. On a Mac, open `apple/Onespace.xcodeproj` in Xcode. If Xcode offers to download the iOS platform, let it.
2. **Simulator**: pick an iPhone or iPad next to the scheme name (Onespace) and press ⌘R. On an iPad simulator the mouse draws like a finger.
3. **Your own device**:
   - Connect it by cable and choose Trust on it. Turn on Settings → Privacy & Security → Developer Mode, which restarts it.
   - In Xcode: Onespace project → Onespace target → Signing & Capabilities → choose your Team. A free Apple Account works; the app then stops opening after 7 days until you run it again. If Xcode says the bundle ID is taken, change `app.onespace.swiftui` to one of your own.
   - Pick the device and press ⌘R. With a free account, allow the developer the first time in Settings → General → VPN & Device Management.
4. **Tests**: ⌘U in Xcode. The data layer also tests without a simulator, on Linux too: `swift test --package-path apple/OnespaceCore`.

To see it filled with made-up data (Debug builds only), add `-demo` under Product → Scheme → Edit Scheme → Run → Arguments. It's kept apart from your own data, and starts over at every launch.

## Apple Pencil
- The Pencil writes on any note at once. Fingers draw after tapping Draw; two fingers then scroll and zoom.
- "Only draw with Apple Pencil" (Settings, or a note's menu, on iPad) leaves fingers to scrolling. It switches `drawingPolicy` between `.anyInput` and `.pencilOnly`.
- Double tap and squeeze do what's chosen in the iPad's Settings → Apple Pencil. While the tool picker shows, PencilKit handles them; `NotePageController` does when it's hidden.
- Pressure and tilt are PencilKit's, and stay in the saved `PKDrawing`. The simulator has neither: try them on a real iPad.
- While typing, `FirstStroke` catches the Pencil's first stroke across the text; PencilKit draws from the next one on.
- UI tests draw with real touches. Launched with `-fingers-are-pencils`, `FirstStroke` takes fingers too.

## How it's built
- `OnespaceCore/` — a local Swift package without any UI: SQLite, the tables of `docs/DATA_COMPAT.md`, the rules for each feature, search, backups. Tests compare it with the shared app's own results.
- `Onespace/App/` — start, data, `Router` (what's open), `RootView` (tabs when compact, `NavigationSplitView` when regular), notifications, the device's calendars
- `Onespace/Ink/` — `NotePage` (the `PKCanvasView` with the writing beneath it, tool picker, Pencil), `NoteSession` (an open note, which outlives layout changes), `InkCodec` (`PKDrawing` to and from the other apps' strokes)
- `Onespace/Notes`, `Today`, `Plan`, `Upkeep`, `Calendar`, `Settings`, `UI` — the screens and their shared parts

A drawing is saved twice in one write: as `PKDrawing` data in our own table `page_drawings`, and as plain strokes in `pages.ink`, which the other apps read. If ink changed in another app, the plain strokes win.

## Not here yet
Sync, weather, note import and export, app lock, backups with a password, and widgets. Move data between this app and the others with a backup (Settings).
