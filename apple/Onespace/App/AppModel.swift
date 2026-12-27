import OnespaceCore
import SwiftUI

struct Toast: Identifiable, Equatable {
    let id = UUID()
    let text: String
    var undo: Undo?
    static func == (a: Toast, b: Toast) -> Bool { a.id == b.id }
}

/// Opens the data and holds what isn't any one screen's.
@MainActor @Observable
final class AppModel {
    static let shared = AppModel()

    struct Loaded { let store: Store, settings: AppSettings }
    enum State { case ready(Loaded), failed(String) }

    private(set) var state = State.failed("")
    let router = Router()
    let events = CalendarEvents()
    var toast: Toast?
    var problem: String?
    /// The note on screen, with its drawing. It stays open until another one is, also while the layout changes around it.
    private(set) var note: NoteSession?
    @ObservationIgnored private let alerts = AlertScheduler()
    @ObservationIgnored let storage: Storage

    static let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""

    init() {
        var root = URL.applicationSupportDirectory.appending(path: "Onespace", directoryHint: .isDirectory)
        #if DEBUG
        // Tests and screenshots start from made-up data, apart from anything real.
        if DemoData.isWanted {
            root = URL.temporaryDirectory.appending(path: "OnespaceDemo", directoryHint: .isDirectory)
            try? FileManager.default.removeItem(at: root)
        }
        #endif
        storage = Storage(root: root)
        open()
        #if DEBUG
        if DemoData.isWanted, let store { DemoData.fill(store, router) }
        #endif
    }

    var store: Store? { if case .ready(let data) = state { data.store } else { nil } }
    var settings: AppSettings? { if case .ready(let data) = state { data.settings } else { nil } }

    func open() {
        do {
            let store = try Store(storage: storage)
            let settings = AppSettings(storage.settings)
            settings.onProblem = { [weak self] in self?.report($0) }
            store.onChange = { [weak self, weak store] in if let store { self?.alerts.sync(store) } }
            state = .ready(Loaded(store: store, settings: settings))
            alerts.sync(store)
        } catch { state = .failed(error.localizedDescription) }
    }

    func becameActive() {
        if let store { alerts.sync(store) }
        events.refresh()
    }

    func report(_ error: Error) { problem = error.localizedDescription }
    /// Does something that can fail, and says so when it does.
    @discardableResult
    func run<T>(_ work: () throws -> T) -> T? {
        do { return try work() } catch {
            report(error)
            return nil
        }
    }
    /// The same, for something that can be undone.
    func run(_ done: String, _ work: () throws -> Undo) {
        if let undo = run(work) { toast = Toast(text: done, undo: undo) }
    }

    /// Asks to send notifications, the first time something is saved that needs them.
    func needsAlerts() {
        Task { if await AlertScheduler.askPermission(), let store { alerts.sync(store) } }
    }

    // MARK: Notes

    func session(for id: String) -> NoteSession? {
        if let note, note.id == id { return note }
        closeNote()
        guard let store, store.page(id) != nil else { return nil }
        note = run { try NoteSession(id, store: store, onProblem: { [weak self] in self?.report($0) }) }
        return note
    }
    func saveOpenNote() { run { try note?.save() } }
    func closeNote() {
        run { try note?.close() }
        note = nil
    }

    func newNote(in parent: String? = nil, drawing: Bool = false) {
        guard let store, let id = run({ try store.createPage(in: parent ?? store.quickNotebook()) }) else { return }
        router.open(.notes, [.note(id)])
        session(for: id)?.isDrawing = drawing
    }
    func trash(_ page: Page) {
        guard let store else { return }
        let open = note?.id
        guard let undo = run({ try store.trash(page) }) else { return }
        let gone = Set(store.pages.filter { $0.trashedAt != nil }.map(\.id))
        if let open, gone.contains(open) { closeNote() }
        router.close(note: gone)
        toast = Toast(text: "Moved to the trash", undo: undo)
    }
    func duplicate(_ page: Page) {
        guard let store else { return }
        saveOpenNote() // the drawing on screen too
        if let id = run({ try store.duplicate(page) }) { router.open(.notes, [.note(id)]) }
    }

    // MARK: Backups

    /// The backup's file, to share or save. The packing happens off the main thread.
    func makeBackup() async throws -> URL {
        try note?.save()
        let folder = URL.temporaryDirectory.appending(path: "Backup", directoryHint: .isDirectory)
        try? FileManager.default.removeItem(at: folder)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let url = folder.appending(path: Backup.name()), storage = storage, version = Self.version
        try await Task.detached(priority: .userInitiated) { _ = try Backup.export(storage, appVersion: version, to: url) }.value
        return url
    }

    /// Replaces everything with a backup that's been checked. Until the swap, nothing here has changed.
    func restore(_ archive: URL) async throws {
        let storage = storage
        try await Task.detached(priority: .userInitiated) { try Backup.prepare(archive, in: storage) }.value
        closeNote()
        store?.close()
        router.open(.today, [])
        defer { open() }
        try Backup.swapIn(storage)
    }
}

extension AppSettings {
    var colorScheme: ColorScheme? { switch string(.theme) { case "LIGHT": .light; case "DARK": .dark; default: nil } }
    /// The other apps' "Draw with finger". An iPhone has no Pencil, so there fingers always draw.
    var pencilOnly: Bool {
        get { UIDevice.current.userInterfaceIdiom == .pad && bool(.fingerDrawing) == false }
        set { set(.fingerDrawing, !newValue) }
    }
}
