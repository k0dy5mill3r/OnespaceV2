import Foundation
#if canImport(SQLite3)
import SQLite3
#else
import CSQLite
#endif

public enum SQLValue: Equatable, Sendable {
    case null, int(Int), real(Double), text(String), blob(Data)
}

/// A Swift type that can be a column.
public protocol SQLConvertible {
    var sql: SQLValue { get }
    static func read(_ value: SQLValue) -> Self?
}

extension Int: SQLConvertible {
    public var sql: SQLValue { .int(self) }
    public static func read(_ v: SQLValue) -> Int? {
        switch v {
        case .int(let i): i
        case .real(let d): Int(exactly: d.rounded())
        default: nil
        }
    }
}
extension Double: SQLConvertible {
    public var sql: SQLValue { .real(self) }
    public static func read(_ v: SQLValue) -> Double? {
        switch v {
        case .int(let i): Double(i)
        case .real(let d): d
        default: nil
        }
    }
}
extension Bool: SQLConvertible {
    public var sql: SQLValue { .int(self ? 1 : 0) }
    public static func read(_ v: SQLValue) -> Bool? { Int.read(v).map { $0 != 0 } }
}
extension String: SQLConvertible {
    public var sql: SQLValue { .text(self) }
    public static func read(_ v: SQLValue) -> String? { if case .text(let s) = v { s } else { nil } }
}
extension Data: SQLConvertible {
    public var sql: SQLValue { .blob(self) }
    public static func read(_ v: SQLValue) -> Data? { if case .blob(let d) = v { d } else { nil } }
}
extension Optional: SQLConvertible where Wrapped: SQLConvertible {
    public var sql: SQLValue { self?.sql ?? .null }
    public static func read(_ v: SQLValue) -> Wrapped?? { .some(Wrapped.read(v)) }
}

public struct Row {
    let values: [String: SQLValue]
    public func get<T: SQLConvertible>(_ column: String, _ fallback: T) -> T { T.read(values[column] ?? .null) ?? fallback }
    public func get<T: SQLConvertible>(_ column: String) -> T? { T.read(values[column] ?? .null) }
}

public struct Statement {
    public var sql: String
    public var params: [SQLConvertible]
    public init(_ sql: String, _ params: [SQLConvertible] = []) {
        self.sql = sql
        self.params = params
    }
}

public struct OnespaceError: LocalizedError, Equatable {
    public let message: String
    public init(_ message: String) { self.message = message }
    public var errorDescription: String? { message }
}

/// One SQLite connection. Use it from one thread at a time.
public final class Database {
    private var handle: OpaquePointer?
    /// Tables changed since `takeTouched`, also by foreign keys.
    private var touched: Set<String> = []
    private static let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    public init(_ url: URL) throws {
        let flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX
        guard sqlite3_open_v2(url.path, &handle, flags, nil) == SQLITE_OK else {
            let message = handle.map { String(cString: sqlite3_errmsg($0)) } ?? "out of memory"
            sqlite3_close_v2(handle)
            handle = nil
            throw OnespaceError("The data couldn't be opened: \(message)")
        }
        sqlite3_busy_timeout(handle, 5000)
        sqlite3_update_hook(handle, { context, _, _, table, _ in
            guard let context, let table else { return }
            Unmanaged<Database>.fromOpaque(context).takeUnretainedValue().touched.insert(String(cString: table))
        }, Unmanaged.passUnretained(self).toOpaque())
        for pragma in ["journal_mode = WAL", "foreign_keys = ON", "secure_delete = ON", "temp_store = MEMORY"] { _ = try query("PRAGMA \(pragma)") }
    }

    deinit { close() }

    public func close() {
        sqlite3_close_v2(handle)
        handle = nil
    }

    private func problem() -> OnespaceError {
        OnespaceError("The database said: \(handle.map { String(cString: sqlite3_errmsg($0)) } ?? "it's closed")")
    }

    @discardableResult
    public func query(_ sql: String, _ params: [SQLConvertible] = []) throws -> [Row] {
        var statement: OpaquePointer?
        guard handle != nil, sqlite3_prepare_v2(handle, sql, -1, &statement, nil) == SQLITE_OK else { throw problem() }
        defer { sqlite3_finalize(statement) }
        for (i, param) in params.enumerated() {
            let at = Int32(i + 1)
            let result: Int32 = switch param.sql {
            case .null: sqlite3_bind_null(statement, at)
            case .int(let v): sqlite3_bind_int64(statement, at, Int64(v))
            case .real(let v): sqlite3_bind_double(statement, at, v)
            case .text(let v): sqlite3_bind_text(statement, at, v, Int32(v.utf8.count), Self.transient)
            case .blob(let v): v.withUnsafeBytes { v.isEmpty ? sqlite3_bind_zeroblob(statement, at, 0) : sqlite3_bind_blob(statement, at, $0.baseAddress, Int32(v.count), Self.transient) }
            }
            guard result == SQLITE_OK else { throw problem() }
        }
        let names = (0..<sqlite3_column_count(statement)).map { String(cString: sqlite3_column_name(statement, $0)) }
        var rows: [Row] = []
        while true {
            switch sqlite3_step(statement) {
            case SQLITE_DONE: return rows
            case SQLITE_ROW:
                var values: [String: SQLValue] = [:]
                for (i, name) in names.enumerated() { values[name] = column(statement, Int32(i)) }
                rows.append(Row(values: values))
            default: throw problem()
            }
        }
    }

    private func column(_ statement: OpaquePointer?, _ i: Int32) -> SQLValue {
        switch sqlite3_column_type(statement, i) {
        case SQLITE_INTEGER: return .int(Int(sqlite3_column_int64(statement, i)))
        case SQLITE_FLOAT: return .real(sqlite3_column_double(statement, i))
        case SQLITE_TEXT:
            guard let text = sqlite3_column_text(statement, i) else { return .text("") }
            // By length, so a stray NUL in old text doesn't cut it short.
            return .text(String(decoding: UnsafeBufferPointer(start: text, count: Int(sqlite3_column_bytes(statement, i))), as: UTF8.self))
        case SQLITE_BLOB:
            guard let bytes = sqlite3_column_blob(statement, i) else { return .blob(Data()) }
            return .blob(Data(bytes: bytes, count: Int(sqlite3_column_bytes(statement, i))))
        default: return .null
        }
    }

    /// Everything, or nothing at all.
    public func write(_ statements: [Statement]) throws {
        guard !statements.isEmpty else { return }
        try query("BEGIN IMMEDIATE")
        do {
            for s in statements { try query(s.sql, s.params) }
            try query("COMMIT")
        } catch {
            _ = try? query("ROLLBACK")
            throw error
        }
    }

    func takeTouched() -> Set<String> {
        defer { touched = [] }
        return touched
    }

    public var userVersion: Int { (try? query("PRAGMA user_version").first?.get("user_version")) ?? 0 }
}
