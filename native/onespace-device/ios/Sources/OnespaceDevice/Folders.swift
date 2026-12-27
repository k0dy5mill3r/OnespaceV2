import Foundation

/// Folders the person chose in Files, iCloud Drive included. Each is kept as a bookmark, which stays valid between starts.
final class Folders {
    private struct Problem: LocalizedError {
        let errorDescription: String?
        init(_ text: String) { errorDescription = text }
    }

    private let key = "onespace.folders"
    private let manager = FileManager.default

    func keep(_ url: URL) throws -> [String: Any] {
        let open = url.startAccessingSecurityScopedResource()
        defer { if open { url.stopAccessingSecurityScopedResource() } }
        var known = UserDefaults.standard.dictionary(forKey: key) ?? [:]
        let id = UUID().uuidString
        known[id] = try url.bookmarkData()
        UserDefaults.standard.set(known, forKey: key)
        return ["id": id, "name": url.lastPathComponent]
    }

    private func inside<T>(_ id: String, _ work: (URL) throws -> T) throws -> T {
        var known = UserDefaults.standard.dictionary(forKey: key) ?? [:]
        guard let bookmark = known[id] as? Data else { throw Problem("Choose the folder again.") }
        var stale = false
        let url = try URL(resolvingBookmarkData: bookmark, bookmarkDataIsStale: &stale)
        guard url.startAccessingSecurityScopedResource() else { throw Problem("The folder can't be reached right now.") }
        defer { url.stopAccessingSecurityScopedResource() }
        if stale, let fresh = try? url.bookmarkData() {
            known[id] = fresh
            UserDefaults.standard.set(known, forKey: key)
        }
        return try work(url)
    }

    func list(_ id: String, _ dir: String) throws -> [String: Any] {
        try inside(id) { root in
            let folder = dir.isEmpty ? root : root.appendingPathComponent(dir, isDirectory: true)
            guard manager.fileExists(atPath: folder.path) else {
                guard manager.fileExists(atPath: root.path) else { throw Problem("The folder can't be reached right now.") }
                return ["files": [[String: Any]](), "folders": [String]()]
            }
            let keys: Set<URLResourceKey> = [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey]
            let found = try manager.contentsOfDirectory(at: folder, includingPropertiesForKeys: Array(keys))
            let files: [[String: Any]] = found.compactMap { url in
                guard let info = try? url.resourceValues(forKeys: keys), info.isRegularFile == true else { return nil }
                var name = url.lastPathComponent
                // iCloud keeps ".name.icloud" in place of a file that isn't downloaded. Copying it in downloads it.
                if name.hasPrefix("."), name.hasSuffix(".icloud") { name = String(name.dropFirst().dropLast(".icloud".count)) }
                return ["name": name, "size": info.fileSize ?? 0, "modifiedAt": ((info.contentModificationDate?.timeIntervalSince1970 ?? 0) * 1000).rounded()]
            }
            let dirs: [String] = found.compactMap { url in
                (try? url.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory == true ? url.lastPathComponent : nil
            }
            return ["files": files, "folders": dirs]
        }
    }

    /// Forgets a folder's bookmark.
    func release(_ id: String) -> [String: Any] {
        var known = UserDefaults.standard.dictionary(forKey: key) ?? [:]
        known.removeValue(forKey: id)
        UserDefaults.standard.set(known, forKey: key)
        return [:]
    }

    private func coordinate(_ start: (NSFileCoordinator, NSErrorPointer, @escaping (URL) -> Void) -> Void, _ work: @escaping (URL) throws -> Void) throws {
        var outer: NSError?
        var inner: Error?
        start(NSFileCoordinator(), &outer) { url in
            do { try work(url) } catch { inner = error }
        }
        if let error = outer ?? inner { throw error }
    }

    func copyIn(_ id: String, _ path: String, _ to: String) throws -> [String: Any] {
        guard let target = URL(string: to) else { throw Problem("Bad path.") }
        try inside(id) { root in
            let source = root.appendingPathComponent(path)
            try coordinate({ $0.coordinate(readingItemAt: source, options: [], error: $1, byAccessor: $2) }) { url in
                if self.manager.fileExists(atPath: target.path) { try self.manager.removeItem(at: target) }
                try self.manager.copyItem(at: url, to: target)
            }
        }
        return [:]
    }

    func copyOut(_ from: String, _ id: String, _ path: String) throws -> [String: Any] {
        guard let source = URL(string: from) else { throw Problem("Bad path.") }
        try inside(id) { root in
            let target = root.appendingPathComponent(path)
            try manager.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
            try coordinate({ $0.coordinate(writingItemAt: target, options: .forReplacing, error: $1, byAccessor: $2) }) { url in
                try Data(contentsOf: source, options: .mappedIfSafe).write(to: url, options: .atomic)
            }
        }
        return [:]
    }

    func remove(_ id: String, _ path: String) throws -> [String: Any] {
        try inside(id) { root in
            let target = root.appendingPathComponent(path)
            let waiting = target.deletingLastPathComponent().appendingPathComponent(".\(target.lastPathComponent).icloud")
            guard manager.fileExists(atPath: target.path) || manager.fileExists(atPath: waiting.path) else { return }
            try coordinate({ $0.coordinate(writingItemAt: target, options: .forDeleting, error: $1, byAccessor: $2) }) { url in
                try self.manager.removeItem(at: url)
            }
            // Folders that are empty now go too.
            var dir = (path as NSString).deletingLastPathComponent
            while !dir.isEmpty {
                let folder = root.appendingPathComponent(dir, isDirectory: true)
                guard let left = try? manager.contentsOfDirectory(atPath: folder.path), left.isEmpty else { break }
                try? manager.removeItem(at: folder)
                dir = (dir as NSString).deletingLastPathComponent
            }
        }
        return [:]
    }
}
