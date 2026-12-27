import Foundation
@testable import OnespaceCore

/// Data in a folder of its own, thrown away afterwards.
@MainActor
final class Sandbox {
    let storage: Storage
    private(set) var store: Store

    init() throws {
        Days.zone = TimeZone(identifier: "America/New_York")!
        storage = Storage(root: FileManager.default.temporaryDirectory.appendingPathComponent("onespace-\(newId())"))
        store = try Store(storage: storage)
    }
    func reopen() throws {
        store.close()
        store = try Store(storage: storage)
    }
    func file(_ name: String) -> URL { storage.root.appendingPathComponent(name) }
    isolated deinit {
        store.close()
        try? FileManager.default.removeItem(at: storage.root)
    }

    /// A notebook with one note in it.
    func note() throws -> String { try store.createPage(in: store.createPage(in: nil, title: "Notebook")) }
}

/// What the shared app's own code answers, written by a script that runs `src/data/*.ts`.
struct Fixture: Decodable {
    struct Stable: Decodable { let parts: [String], id: String }
    struct Quick: Decodable { let text: String, title: String, day: Millis?, time: Int?, priority: String, flagged: Bool }
    struct Count: Decodable { let `repeat`: String, targetAt: Millis, holiday: String?, next: Millis }
    let now: Millis, stable: [Stable], holidays: [String: [Millis?]], quick: [Quick], countdowns: [Count]

    static func load() throws -> Fixture {
        Days.zone = TimeZone(identifier: "America/New_York")!
        return try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: Bundle.module.url(forResource: "Fixtures/shared-app", withExtension: "json")!))
    }
}
