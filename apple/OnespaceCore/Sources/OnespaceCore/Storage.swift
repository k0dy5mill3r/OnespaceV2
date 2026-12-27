import Foundation

/// Where everything lies on the device. `data/` holds all of it, so a restore swaps one folder.
///
///     data/onespace.db            the database
///     data/files/note_images/     pictures in notes, and the two folders below: the same names as in a backup
///     data/settings/              the settings file every Onespace app reads
public struct Storage: Sendable {
    public let root: URL
    public init(root: URL) { self.root = root }

    public var data: URL { root.appendingPathComponent("data", isDirectory: true) }
    var incoming: URL { root.appendingPathComponent("incoming", isDirectory: true) }
    var previous: URL { root.appendingPathComponent("previous", isDirectory: true) }
    public var database: URL { data.appendingPathComponent("onespace.db") }
    public var settings: URL { data.appendingPathComponent("settings/settings.preferences_pb") }

    public enum Folder: String, CaseIterable, Sendable {
        case noteImages = "files/note_images", projectPhotos = "files/project_photos", reminderPhotos = "files/reminder_photos"
    }
    public func url(_ folder: Folder) -> URL { data.appendingPathComponent(folder.rawValue, isDirectory: true) }
    /// Nil for names that would leave the folder.
    public func url(_ folder: Folder, _ name: String) -> URL? { Self.isPlain(name) ? url(folder).appendingPathComponent(name) : nil }
    static func isPlain(_ name: String) -> Bool { !name.isEmpty && !name.hasPrefix(".") && !name.contains("/") && !name.contains("\\") && !name.contains("\0") }

    public func names(in folder: Folder) -> [String] {
        ((try? FileManager.default.contentsOfDirectory(atPath: url(folder).path)) ?? []).filter(Self.isPlain).sorted()
    }
    public func remove(_ folder: Folder, _ name: String) {
        if let url = url(folder, name) { try? FileManager.default.removeItem(at: url) }
    }
    /// Keeps a picture under a new name, which is what goes in the database.
    public func save(_ picture: Data, as ext: String, in folder: Folder) throws -> String {
        let name = "\(newId()).\(ext)"
        try picture.write(to: url(folder).appendingPathComponent(name), options: .atomic)
        return name
    }

    static func makeFolders(in data: URL) throws {
        for path in Folder.allCases.map(\.rawValue) + ["settings"] {
            try FileManager.default.createDirectory(at: data.appendingPathComponent(path, isDirectory: true), withIntermediateDirectories: true)
        }
    }

    /// Call before opening the data. If the app stopped halfway through a restore, the data from before it comes back.
    public func prepare() throws {
        let files = FileManager.default
        try files.createDirectory(at: root, withIntermediateDirectories: true)
        if files.fileExists(atPath: previous.path) {
            if files.fileExists(atPath: data.path) { try files.removeItem(at: previous) } else { try files.moveItem(at: previous, to: data) }
        }
        try? files.removeItem(at: incoming)
        try Self.makeFolders(in: data)
    }
}
