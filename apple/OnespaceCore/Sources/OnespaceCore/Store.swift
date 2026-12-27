import Foundation
import Observation

public typealias Undo = @MainActor () throws -> Void

/// Every table except note contents, in memory. Screens read the arrays; changes go through `write`, which saves them and
/// then reads the tables they touched again, so a screen never shows unsaved data.
@MainActor @Observable
public final class Store {
    public private(set) var pages: [Page] = []
    public private(set) var reminderLists: [ReminderList] = []
    public private(set) var reminders: [Reminder] = []
    public private(set) var reminderPhotos: [ReminderPhoto] = []
    public private(set) var projects: [Project] = []
    public private(set) var expenses: [ProjectExpense] = []
    public private(set) var projectPhotos: [ProjectPhoto] = []
    public private(set) var projectNotes: [ProjectNote] = []
    public private(set) var countdowns: [Countdown] = []
    public private(set) var assets: [Asset] = []
    public private(set) var assetIcons: [AssetIcon] = []
    public private(set) var upkeepTasks: [UpkeepTask] = []
    public private(set) var upkeepLogs: [UpkeepLog] = []

    @ObservationIgnored public let storage: Storage
    @ObservationIgnored let db: Database
    /// The note on screen. Changes to its links from outside make it save first, and read its writing again after.
    @ObservationIgnored weak var openNote: NoteEditor?
    /// Called after every change, to keep notifications current.
    @ObservationIgnored public var onChange: (() -> Void)?

    public init(storage: Storage) throws {
        self.storage = storage
        try storage.prepare()
        db = try Database(storage.database)
        try Upgrade.run(db)
        try load(nil)
        try tidyContainers()
        try seedLists()
        sweepReminderPhotos()
    }

    /// Nothing works after this. Used before a restore replaces the data.
    public func close() {
        try? openNote?.flush()
        db.close()
    }

    private func read<T: Record>(_ type: T.Type, _ tables: Set<String>?, into path: ReferenceWritableKeyPath<Store, [T]>) throws {
        guard tables?.contains(T.table) ?? true else { return }
        let rows = try db.query(T.select).map(T.init(row:))
        // Screens draw again only for what really changed.
        if rows != self[keyPath: path] { self[keyPath: path] = rows }
    }

    private func load(_ tables: Set<String>?) throws {
        try read(Page.self, tables, into: \.pages)
        try read(ReminderList.self, tables, into: \.reminderLists)
        try read(Reminder.self, tables, into: \.reminders)
        try read(ReminderPhoto.self, tables, into: \.reminderPhotos)
        try read(Project.self, tables, into: \.projects)
        try read(ProjectExpense.self, tables, into: \.expenses)
        try read(ProjectPhoto.self, tables, into: \.projectPhotos)
        try read(ProjectNote.self, tables, into: \.projectNotes)
        try read(Countdown.self, tables, into: \.countdowns)
        try read(Asset.self, tables, into: \.assets)
        try read(AssetIcon.self, tables, into: \.assetIcons)
        try read(UpkeepTask.self, tables, into: \.upkeepTasks)
        try read(UpkeepLog.self, tables, into: \.upkeepLogs)
    }

    /// One transaction.
    public func write(_ statements: [Statement]) throws {
        guard !statements.isEmpty else { return }
        _ = db.takeTouched()
        try db.write(statements)
        try load(db.takeTouched())
        onChange?()
    }

    /// Writes changes to the links in these pages. If one of them is the open note, it reads its writing again.
    func relink(_ statements: [Statement], in parents: [String?]) throws {
        let note = openNote.flatMap { parents.contains($0.pageId) ? $0 : nil }
        try note?.flush()
        try write(statements)
        try note?.reload()
    }
}

extension Statement {
    static func insert(_ table: String, _ columns: [(String, SQLConvertible)]) -> Statement {
        Statement("INSERT INTO \(table) (\(columns.map(\.0).joined(separator: ", "))) VALUES (\(marks(columns.count)))", columns.map(\.1))
    }
    static func insert(_ row: some Record) -> Statement {
        // A new page starts without ink. The two columns have no default in every version.
        insert(type(of: row).table, row.columns + (row is Page ? [("ink", ""), ("items", "")] : []))
    }
    /// Inserts a row or updates it in place. (INSERT OR REPLACE would delete it first, taking its children along.)
    static func upsert(_ row: some Record) -> Statement {
        var out = insert(row)
        out.sql += " ON CONFLICT (id) DO UPDATE SET " + row.columns.dropFirst().map { "\($0.0) = excluded.\($0.0)" }.joined(separator: ", ")
        return out
    }
    static func update(_ table: String, _ id: String, _ changes: [(String, SQLConvertible)]) -> Statement {
        Statement("UPDATE \(table) SET \(changes.map { "\($0.0) = ?" }.joined(separator: ", ")) WHERE id = ?", changes.map(\.1) + [id])
    }
    static func delete(_ table: String, _ id: String) -> Statement { Statement("DELETE FROM \(table) WHERE id = ?", [id]) }
    /// Split up, because SQLite limits how many values one statement takes.
    static func delete(_ table: String, where column: String, in values: [String]) -> [Statement] {
        stride(from: 0, to: values.count, by: 500).map { at in
            let part = Array(values[at..<min(at + 500, values.count)])
            return Statement("DELETE FROM \(table) WHERE \(column) IN (\(marks(part.count)))", part)
        }
    }
    static func marks(_ n: Int) -> String { Array(repeating: "?", count: n).joined(separator: ", ") }
}

func nextSort(_ values: [Double]) -> Double { max(0, values.max() ?? 0) + 1 }

extension Store {
    /// Saves a row as it is: a countdown, an item, a cost.
    public func save(_ row: some Record) throws { try write([.upsert(row)]) }
    /// Deletes a row, and returns what brings it back.
    @discardableResult
    public func delete(_ row: some Record) throws -> Undo {
        try write([.delete(type(of: row).table, row.id as? String ?? "")])
        return { [weak self] in try self?.save(row) }
    }
}
