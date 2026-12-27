import Foundation
import Testing
@testable import OnespaceCore

@MainActor struct BackupTests {
    let box: Sandbox
    init() throws { box = try Sandbox() }

    private func fill() throws -> String {
        let note = try box.note()
        let photo = try box.storage.save(Data((0..<400_000).map { UInt8(truncatingIfNeeded: $0 &* 31) }), as: "jpg", in: .noteImages)
        let editor = try NoteEditor(note, in: box.store)
        editor.type(editor.blocks[0].id, "Ünïcode 🎉", cursor: 0)
        editor.insert(.image, after: nil, text: photo)
        try editor.close()
        try box.store.saveInk(note, strokes: [InkStroke(id: 3, tool: .pen, color: 0xFF000000, width: 2, points: [1, 2, 0.5, 9, 9, 1])], drawing: Data([4, 5]))
        try box.store.quickAdd("Water plants tomorrow")
        try box.store.save(Countdown(title: "Trip", targetAt: Days.of(2030, 1, 1)))
        AppSettings(box.storage.settings).set(.userName, "Sam")
        return note
    }

    @Test func thereAndBack() throws {
        let note = try fill(), zip = box.file("b.zip")
        let made = try Backup.export(box.storage, appVersion: "1.0", to: zip)
        #expect(made.pages == 2 && made.reminders == 1 && made.photos == 1 && made.schema == 12)
        #expect(try Backup.inspect(zip) == made)

        // Something else happens, then the backup comes back.
        _ = try box.store.trash(box.store.page(note)!)
        try box.store.quickAdd("Later")
        try Backup.prepare(zip, in: box.storage)
        #expect(box.store.reminders.count == 2) // nothing has changed yet
        box.store.close()
        try Backup.swapIn(box.storage)
        try box.reopen()
        #expect(box.store.reminders.map(\.title) == ["Water plants"])
        #expect(box.store.page(note)?.trashedAt == nil)
        #expect(try box.store.readBlocks(note).first?.text == "Ünïcode 🎉")
        #expect(try box.store.readInk(note).drawing == Data([4, 5]))
        #expect(AppSettings(box.storage.settings).string(.userName) == "Sam")
        let photo = try #require(box.storage.names(in: .noteImages).first)
        #expect(try Data(contentsOf: box.storage.url(.noteImages, photo)!).count == 400_000)
        #expect(!FileManager.default.fileExists(atPath: box.storage.previous.path))
    }

    @Test func aRestoreThatStopsHalfwayPutsTheOldDataBack() throws {
        _ = try fill()
        box.store.close()
        // The app stopped after the old data moved out and before the new came in.
        try FileManager.default.moveItem(at: box.storage.data, to: box.storage.previous)
        try box.reopen()
        #expect(box.store.reminders.count == 1)
    }

    @Test func refusesWhatIsNotABackup() throws {
        let file = box.file("x.zip")
        try Data("hello".utf8).write(to: file)
        #expect(throws: OnespaceError("That file isn't an Onespace backup.")) { try Backup.inspect(file) }
        try Data("OSBKENC1 and more".utf8).write(to: file)
        #expect { try Backup.inspect(file) } throws: { ($0 as? OnespaceError)?.message.contains("password") == true }
        try Zip.create(file, [("manifest.json", .data(Data(#"{"app":"Onespace","schema":13}"#.utf8)))])
        #expect { try Backup.inspect(file) } throws: { ($0 as? OnespaceError)?.message.contains("newer version") == true }
        try Zip.create(file, [("manifest.json", .data(Data(#"{"app":"Onespace","schema":12}"#.utf8))), ("files/note_images/../../evil", .data(Data([1])))])
        #expect(throws: OnespaceError("The backup has no database in it.")) { try Backup.prepare(file, in: box.storage) }
        #expect(!FileManager.default.fileExists(atPath: box.storage.incoming.path))
    }

    @Test func aDamagedFileIsNoticed() throws {
        _ = try fill()
        let zip = box.file("b.zip")
        try Backup.export(box.storage, appVersion: "1", to: zip)
        var data = try Data(contentsOf: zip)
        data[data.count / 2] ^= 0xff // in the photo
        try data.write(to: zip)
        #expect(throws: OnespaceError.self) { try Backup.prepare(zip, in: box.storage) }
        #expect(box.store.reminders.count == 1)
    }

    @Test func oldVersionsAreUpgraded() throws {
        let url = box.file("old.db")
        let db = try Database(url)
        // Version 2, before folders became pages.
        for sql in [
            "CREATE TABLE folders (id TEXT NOT NULL PRIMARY KEY, parentId TEXT, title TEXT NOT NULL, sortOrder REAL NOT NULL, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL)",
            "CREATE TABLE pages (id TEXT NOT NULL PRIMARY KEY, folderId TEXT, parentId TEXT, title TEXT NOT NULL, icon TEXT, coverColor INTEGER, isFavorite INTEGER NOT NULL, trashedAt INTEGER, sortOrder REAL NOT NULL, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, ink TEXT NOT NULL, paper TEXT NOT NULL)",
            "CREATE TABLE blocks (id TEXT NOT NULL PRIMARY KEY, pageId TEXT NOT NULL, type TEXT NOT NULL, text TEXT NOT NULL, checked INTEGER NOT NULL, indent INTEGER NOT NULL, childPageId TEXT, sortOrder REAL NOT NULL)",
            "CREATE TABLE countdowns (id TEXT NOT NULL PRIMARY KEY)", "CREATE TABLE assets (id TEXT NOT NULL PRIMARY KEY)", "CREATE TABLE upkeep_tasks (id TEXT NOT NULL PRIMARY KEY, assetId TEXT)",
            "CREATE TABLE upkeep_logs (id TEXT NOT NULL PRIMARY KEY, assetId TEXT, taskId TEXT, doneAt INTEGER)",
            "INSERT INTO folders VALUES ('f', NULL, 'Work', 1, 1, 1)", "INSERT INTO pages VALUES ('p', 'f', NULL, 'Plan', NULL, NULL, 0, NULL, 1, 1, 1, '', 'RULED')",
            "PRAGMA user_version = 2",
        ] { try db.query(sql) }
        try Upgrade.run(db, mustHaveData: true)
        #expect(db.userVersion == 12)
        let pages = try db.query(Page.select).map(Page.init(row:))
        #expect(pages.first { $0.id == "p" }?.parentId == "f" && pages.first { $0.id == "f" }?.icon == "📓")
        #expect(try db.query("SELECT 1 FROM blocks WHERE childPageId = 'p' AND pageId = 'f'").count == 1)
        try db.query("PRAGMA user_version = 13")
        #expect(throws: OnespaceError.self) { try Upgrade.run(db) }
    }

    @Test func settingsKeepWhatTheyDoNotKnow() throws {
        let url = box.storage.settings
        let unknown = Data([0x0a, 0x09]) + Data([0x0a, 0x01, 0x7a, 0x12, 0x04, 0x15, 0, 0, 0x80]) // "z" = a float, cut short: damaged
        try unknown.write(to: url)
        let s = AppSettings(url)
        s.set(.lastBackupAt, -5)
        s.set(.fingerDrawing, false)
        s.set(.theme, "DARK")
        let again = AppSettings(url)
        #expect(again.int(.lastBackupAt) == -5 && again.bool(.fingerDrawing) == false && again.string(.theme) == "DARK" && again.string(.userName) == nil)
        var values = try #require(AppSettings.decode(Data(contentsOf: url)))
        values.append(("weather_place", Data([0x2a, 1, 0x78])))
        try AppSettings.encode(values).write(to: url)
        let third = AppSettings(url)
        third.set(.theme, String?.none)
        #expect(try AppSettings.decode(Data(contentsOf: url))?.last?.key == "weather_place")
        #expect(third.string(.theme) == nil)
    }

    /// Set ONESPACE_BACKUPS to a folder of backups to try them all. They're only read.
    @Test func realBackupsOpen() throws {
        guard let folder = ProcessInfo.processInfo.environment["ONESPACE_BACKUPS"] else { return }
        for name in try FileManager.default.contentsOfDirectory(atPath: folder) where name.hasSuffix(".zip") {
            try Backup.prepare(URL(fileURLWithPath: folder).appendingPathComponent(name), in: box.storage)
            box.store.close()
            try Backup.swapIn(box.storage)
            try box.reopen()
            for page in box.store.pages { #expect(try box.store.readInk(page.id).strokes != nil, "\(name): \(page.id)") }
            _ = box.store.upcomingAlerts()
        }
    }

    /// Set ONESPACE_EXPORT to a file to leave a backup there, for the shared app's tests to restore.
    @Test func leavesABackupForTheSharedApp() throws {
        guard let path = ProcessInfo.processInfo.environment["ONESPACE_EXPORT"] else { return }
        _ = try fill()
        try Backup.export(box.storage, appVersion: "1.0", to: URL(fileURLWithPath: path))
    }
}
