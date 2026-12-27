import Foundation

/// manifest.json at the top of every backup. The other apps read it too: only add optional fields.
public struct BackupManifest: Codable, Equatable, Sendable {
    public var format = 1, app = "Onespace", appVersion = ""
    /// The database version inside.
    public var schema = 0
    public var createdAt: Millis = 0
    public var pages = 0, reminders = 0, projects = 0, upkeep = 0, countdowns = 0, photos = 0, bytes = 0

    init() {}
    private enum CodingKeys: String, CodingKey { case format, app, appVersion, schema, createdAt, pages, reminders, projects, upkeep, countdowns, photos, bytes }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func number(_ key: CodingKeys) -> Int { (try? c.decodeIfPresent(Int.self, forKey: key)) ?? 0 }
        app = try c.decode(String.self, forKey: .app)
        appVersion = (try? c.decodeIfPresent(String.self, forKey: .appVersion)) ?? ""
        (format, schema, createdAt, pages, reminders) = (number(.format), number(.schema), number(.createdAt), number(.pages), number(.reminders))
        (projects, upkeep, countdowns, photos, bytes) = (number(.projects), number(.upkeep), number(.countdowns), number(.photos), number(.bytes))
    }

    /// "214 notes, 31 reminders, …", without what there's none of.
    public var contents: String {
        let parts = [(pages, "page"), (reminders, "reminder"), (projects, "project"), (upkeep, "upkeep entry"), (countdowns, "countdown"), (photos, "photo")]
        let words = parts.filter { $0.0 > 0 }.map { $0.0 != 1 && $0.1 == "upkeep entry" ? "\($0.0) upkeep entries" : Words.count($0.0, $0.1) }
        return words.isEmpty ? "Nothing in it" : words.joined(separator: ", ")
    }
}

/// Backups in the format all Onespace apps share (docs/DATA_COMPAT.md, section 2): a .zip with the database, settings and photos.
/// These run on any thread; `Store` isn't touched.
public enum Backup {
    /// The Kotlin app's name pattern, which sorts by date.
    public static func name(_ at: Date = .now) -> String {
        let c = Days.calendar.dateComponents([.year, .month, .day, .hour, .minute], from: at)
        return String(format: "Onespace backup %04d-%02d-%02d %02d%02d.zip", c.year!, c.month!, c.day!, c.hour!, c.minute!)
    }

    @discardableResult
    public static func export(_ storage: Storage, appVersion: String, to archive: URL) throws -> BackupManifest {
        let files = FileManager.default
        let copy = archive.deletingLastPathComponent().appendingPathComponent("\(newId()).db")
        defer { try? files.removeItem(at: copy) }
        let db = try Database(storage.database)
        defer { db.close() }
        try db.query("VACUUM INTO ?", [copy.path])

        let photos = Storage.Folder.allCases.flatMap { folder in storage.names(in: folder).map { (name: "\(folder.rawValue)/\($0)", url: storage.url(folder).appendingPathComponent($0)) } }
        var m = BackupManifest()
        (m.appVersion, m.schema, m.createdAt, m.photos) = (appVersion, Schema.version, nowMillis, photos.count)
        m.bytes = try ([copy] + photos.map(\.url)).reduce(0) { try $0 + (files.attributesOfItem(atPath: $1.path)[.size] as? Int ?? 0) }
        func count(_ sql: String) throws -> Int { try db.query("SELECT count(*) AS n FROM \(sql)").first?.get("n") ?? 0 }
        m.pages = try count("pages WHERE trashedAt IS NULL")
        m.reminders = try count("reminders")
        m.projects = try count("projects")
        m.upkeep = try count("assets") + count("upkeep_tasks") + count("upkeep_logs")
        m.countdowns = try count("countdowns")

        var entries: [(name: String, source: Zip.Source)] = [("manifest.json", .data(try JSONEncoder().encode(m))), ("database/onespace.db", .file(copy))]
        if files.fileExists(atPath: storage.settings.path) { entries.append(("settings/settings.preferences_pb", .file(storage.settings))) }
        entries += photos.map { ($0.name, .file($0.url)) }
        do { try Zip.create(archive, entries) } catch {
            try? files.removeItem(at: archive)
            throw error
        }
        return m
    }

    /// Reads a backup's manifest without changing anything, and refuses files Onespace can't restore.
    public static func inspect(_ archive: URL) throws -> BackupManifest {
        let file = try FileHandle(forReadingFrom: archive)
        let start = try file.read(upToCount: 8)
        try file.close()
        if start == Data("OSBKENC1".utf8) { throw OnespaceError("This backup has a password, which this app can't open yet. Make one without a password in Onespace on another device, then restore that.") }
        guard let entry = try? Zip.entries(archive).first(where: { $0.name == "manifest.json" }), let data = try? Zip.read(entry, from: archive, limit: 1 << 20),
              let manifest = try? JSONDecoder().decode(BackupManifest.self, from: data), manifest.app == "Onespace" else { throw OnespaceError("That file isn't an Onespace backup.") }
        guard manifest.schema <= Schema.version else { throw OnespaceError("This backup was made with a newer version of Onespace. Update the app, then restore it.") }
        return manifest
    }

    /// Unpacks, checks and upgrades a backup beside the current data, which nothing has touched yet if this fails.
    public static func prepare(_ archive: URL, in storage: Storage) throws {
        _ = try inspect(archive)
        let files = FileManager.default
        try? files.removeItem(at: storage.incoming)
        do {
            try Storage.makeFolders(in: storage.incoming)
            // Only what a backup is known to hold, by plain names: nothing in it can point somewhere else.
            for entry in try Zip.entries(archive) {
                let target: String? = switch entry.name {
                case "database/onespace.db": "onespace.db"
                case "database/onespace.db-wal": "onespace.db-wal"
                case "settings/settings.preferences_pb": entry.name
                default: Storage.Folder.allCases.contains { entry.name.hasPrefix("\($0.rawValue)/") && Storage.isPlain(String(entry.name.dropFirst($0.rawValue.count + 1))) } ? entry.name : nil
                }
                if let target { try Zip.extract(entry, from: archive, to: storage.incoming.appendingPathComponent(target)) }
            }
            let url = storage.incoming.appendingPathComponent("onespace.db")
            guard files.fileExists(atPath: url.path) else { throw OnespaceError("The backup has no database in it.") }
            let db = try Database(url)
            defer { db.close() }
            guard try db.query("PRAGMA quick_check").first?.get("quick_check") == "ok" else { throw OnespaceError("The backup's database is damaged.") }
            try Upgrade.run(db, mustHaveData: true)
            try renameReplica(db)
            try db.query("PRAGMA wal_checkpoint(TRUNCATE)")
        } catch {
            try? files.removeItem(at: storage.incoming)
            throw error
        }
    }

    /// Puts a prepared backup in place. Close the store first and open a new one after. Interrupted, `Storage.prepare` puts the old data back.
    public static func swapIn(_ storage: Storage) throws {
        let files = FileManager.default
        guard files.fileExists(atPath: storage.incoming.path) else { throw OnespaceError("There's no backup to restore.") }
        try? files.removeItem(at: storage.previous)
        try files.moveItem(at: storage.data, to: storage.previous)
        do { try files.moveItem(at: storage.incoming, to: storage.data) } catch {
            try files.moveItem(at: storage.previous, to: storage.data)
            throw error
        }
    }

    /// The shared app counts versions per device for syncing, and its triggers keep running here. What came back from a backup goes on under a
    /// new name, or this copy's changes and that device's own would be taken for the same ones. The same as `renameReplica` in `src/data/sync/track.ts`.
    private static func renameReplica(_ db: Database) throws {
        guard try !db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sync_state'").isEmpty,
              let replica: String = try db.query("SELECT value FROM sync_state WHERE key = 'replica'").first?.get("value") else { return }
        var out: [Statement] = try db.query("SELECT tbl, id, stamp, vv FROM sync_rows WHERE dirty = 1").map { row in
            var vv = (try? JSONDecoder().decode([String: Int].self, from: Data(row.get("vv", "{}").utf8))) ?? [:]
            vv[replica] = row.get("stamp", 0)
            return Statement("UPDATE sync_rows SET vv = ?, dirty = 0 WHERE tbl = ? AND id = ?", [String(decoding: try JSONEncoder().encode(vv), as: UTF8.self), row.get("tbl", ""), row.get("id", "")])
        }
        out.append(Statement("UPDATE sync_state SET value = ? WHERE key = 'replica'", [String(newId().replacingOccurrences(of: "-", with: "").prefix(12))]))
        try db.write(out)
    }
}
