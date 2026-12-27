import Foundation
import Observation

/// Settings, in the same file and format as the other apps (an Android DataStore "PreferenceMap" protobuf), so backups carry
/// them both ways. Settings this app doesn't know are kept untouched.
@MainActor @Observable
public final class AppSettings {
    public enum Key: String {
        case theme, fingerDrawing = "finger_drawing", userName = "user_name", todayLayout = "today_layout", lastBackupAt = "last_backup_at"
    }

    private var values: [(key: String, value: Data)] = []
    @ObservationIgnored private let url: URL
    @ObservationIgnored public var onProblem: (Error) -> Void = { _ in }

    public init(_ url: URL) {
        self.url = url
        guard let data = try? Data(contentsOf: url) else { return }
        if let read = Self.decode(data) { values = read } else {
            // Damaged: set aside, so the next change doesn't write over it.
            try? FileManager.default.removeItem(at: url.appendingPathExtension("damaged"))
            try? FileManager.default.moveItem(at: url, to: url.appendingPathExtension("damaged"))
        }
    }

    private func raw(_ key: Key) -> Field? { values.first { $0.key == key.rawValue }.flatMap { Self.fields($0.value)?.first } }
    private func set(_ key: Key, _ value: Data?) {
        let at = values.firstIndex { $0.key == key.rawValue }
        if let value { if let at { values[at].value = value } else { values.append((key.rawValue, value)) } } else if let at { values.remove(at: at) }
        do { try Self.encode(values).write(to: url, options: .atomic) } catch { onProblem(error) }
    }

    public func string(_ key: Key) -> String? { raw(key).flatMap { $0.number == 5 ? String(decoding: $0.bytes, as: UTF8.self) : nil } }
    public func bool(_ key: Key) -> Bool? { raw(key).flatMap { $0.number == 1 ? $0.varint != 0 : nil } }
    public func int(_ key: Key) -> Int? { raw(key).flatMap { $0.number == 4 ? Int(truncatingIfNeeded: $0.varint) : nil } }
    public func set(_ key: Key, _ value: String?) { set(key, value.map { Self.lengthField(5, Data($0.utf8)) }) }
    public func set(_ key: Key, _ value: Bool) { set(key, Data([1 << 3, value ? 1 : 0])) }
    public func set(_ key: Key, _ value: Int) { set(key, Self.varint(4 << 3) + Self.varint(UInt64(bitPattern: Int64(value)))) }

    // MARK: Protobuf: map<string, Value> preferences = 1, where Value holds one of bool = 1, float = 2, int32 = 3, int64 = 4, string = 5, …

    struct Field { var number = 0, varint: UInt64 = 0, bytes = Data() }

    nonisolated static func fields(_ data: Data) -> [Field]? {
        let data = [UInt8](data)
        var at = 0, out: [Field] = []
        func varint() -> UInt64? {
            var value: UInt64 = 0
            for shift in stride(from: UInt64(0), to: 64, by: 7) {
                guard at < data.count else { return nil }
                let byte = data[at]
                at += 1
                value |= UInt64(byte & 0x7f) << shift
                if byte < 0x80 { return value }
            }
            return nil
        }
        while at < data.count {
            guard let tag = varint(), tag >> 3 <= 0x1fffffff else { return nil }
            var field = Field(number: Int(tag >> 3))
            if tag & 7 == 0 {
                guard let v = varint() else { return nil }
                field.varint = v
            } else {
                guard let length = switch tag & 7 { case 1: UInt64(8); case 5: UInt64(4); case 2: varint(); default: UInt64?.none }, length <= UInt64(data.count - at) else { return nil }
                field.bytes = Data(data[at..<(at + Int(length))])
                at += Int(length)
            }
            out.append(field)
        }
        return out
    }
    nonisolated static func decode(_ data: Data) -> [(key: String, value: Data)]? {
        guard let entries = fields(data) else { return nil }
        var out: [(key: String, value: Data)] = []
        for entry in entries where entry.number == 1 {
            guard let parts = fields(entry.bytes) else { return nil }
            if let key = parts.first(where: { $0.number == 1 }), let value = parts.first(where: { $0.number == 2 }) { out.append((String(decoding: key.bytes, as: UTF8.self), value.bytes)) }
        }
        return out
    }
    nonisolated static func encode(_ values: [(key: String, value: Data)]) -> Data {
        values.reduce(Data()) { $0 + lengthField(1, lengthField(1, Data($1.key.utf8)) + lengthField(2, $1.value)) }
    }
    private nonisolated static func lengthField(_ number: UInt64, _ bytes: Data) -> Data { varint(number << 3 | 2) + varint(UInt64(bytes.count)) + bytes }
    private nonisolated static func varint(_ value: UInt64) -> Data {
        var value = value, out = Data()
        while value > 0x7f {
            out.append(UInt8(value & 0x7f) | 0x80)
            value >>= 7
        }
        out.append(UInt8(value))
        return out
    }
}
