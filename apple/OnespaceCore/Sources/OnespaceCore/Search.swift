import Foundation

public struct NoteHit: Identifiable, Equatable {
    public let page: Page
    /// The first line that matched, unless only the title did.
    public let line: String?
    public var id: String { page.id }
}

/// True when every word of the query appears somewhere in the fields.
public func matchesAll(_ query: String, _ fields: String...) -> Bool {
    let text = fields.joined(separator: " \0 ").lowercased()
    return query.lowercased().split(whereSeparator: \.isWhitespace).allSatisfy { text.contains($0) }
}

extension Store {
    /// Notes, folders and notebooks by title and by everything typed in them, title matches first.
    public func searchNotes(_ query: String, limit: Int = 50) throws -> [NoteHit] {
        let words = query.lowercased().split(whereSeparator: \.isWhitespace).map(String.init)
        guard let longest = words.max(by: { $0.count < $1.count }) else { return [] }
        try openNote?.flush()
        // The database finds the longest word; the others must be in the title or text too.
        let pattern = "%" + longest.replacingOccurrences(of: "([\\\\%_])", with: "\\\\$1", options: .regularExpression) + "%"
        let found: [String] = try db.query("""
        SELECT DISTINCT blocks.pageId AS id FROM blocks JOIN pages ON pages.id = blocks.pageId
        WHERE pages.trashedAt IS NULL AND pages.projectId IS NULL AND blocks.type != 'IMAGE' AND blocks.text LIKE ? ESCAPE '\\' ORDER BY pages.updatedAt DESC LIMIT 200
        """, [pattern]).compactMap { $0.get("id") }
        let ids = Set(found)
        return try pages.filter { $0.trashedAt == nil && $0.projectId == nil && (ids.contains($0.id) || matchesAll(longest, $0.displayTitle)) }.compactMap { page -> (hit: NoteHit, inTitle: Bool)? in
            let lines = try readBlocks(page.id).filter { $0.type != .image && !$0.text.isEmpty }.map(\.text)
            guard matchesAll(query, page.title + " \0 " + lines.joined(separator: " \0 ")) else { return nil }
            return (NoteHit(page: page, line: lines.first { l in words.contains { l.lowercased().contains($0) } }), matchesAll(query, page.title))
        }.sorted { $0.inTitle != $1.inTitle ? $0.inTitle : $0.hit.page.updatedAt > $1.hit.page.updatedAt }.prefix(limit).map(\.hit)
    }
}
