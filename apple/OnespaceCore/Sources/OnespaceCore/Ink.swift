import Foundation

/// Handwriting, in the JSON every Onespace app stores in `pages.ink`:
/// `{"strokes":[{"id":…,"tool":"PEN","color":4280098084,"width":2.6,"points":[x,y,pressure,…]}]}`. Lengths are points on the page.
public struct InkStroke: Codable, Equatable, Sendable {
    public enum Tool: String, Codable, Sendable { case pen = "PEN", highlighter = "HIGHLIGHTER" }
    public var id: Int64
    public var tool: Tool
    /// ARGB, like 0xFF1D1D24.
    public var color: UInt32
    public var width: Double
    public var points: [Double]

    public init(id: Int64, tool: Tool, color: UInt32, width: Double, points: [Double]) {
        self.id = id; self.tool = tool; self.color = color; self.width = width; self.points = points
    }

    private enum CodingKeys: String, CodingKey { case id, tool, color, width, points }
    /// Kotlin leaves out what has its default value.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(Int64.self, forKey: .id)
        tool = try c.decodeIfPresent(Tool.self, forKey: .tool) ?? .pen
        color = UInt32(truncatingIfNeeded: try c.decodeIfPresent(Int64.self, forKey: .color) ?? 0xFF1D1D24)
        width = try c.decodeIfPresent(Double.self, forKey: .width) ?? 2.6
        points = try c.decode([Double].self, forKey: .points)
    }

    public var count: Int { points.count / 3 }

    /// How wide the pen is at a pressure. The other apps draw it so, and `pressure(forWidth:)` turns it around.
    public static func width(_ width: Double, atPressure p: Double) -> Double { width * (0.35 + 0.65 * min(1, max(0, p))) }
    public static func pressure(forWidth w: Double, of width: Double) -> Double { width <= 0 ? 0.5 : min(1, max(0, (w / width - 0.35) / 0.65)) }

    public func moved(dy: Double) -> InkStroke {
        var out = self
        for i in stride(from: 1, to: points.count, by: 3) { out.points[i] += dy }
        return out
    }
}

public enum InkFormat {
    private struct Ink: Codable { var strokes: [InkStroke]? }

    /// Nil when the text isn't handwriting this app understands. Such ink must be left alone, not saved over.
    public static func decode(_ text: String) -> [InkStroke]? {
        if text.allSatisfy(\.isWhitespace) { return [] }
        return (try? JSONDecoder().decode(Ink.self, from: Data(text.utf8))).map { $0.strokes ?? [] }
    }

    public static func encode(_ strokes: [InkStroke]) -> String {
        if strokes.isEmpty { return "" }
        // By hand: numbers as short as they were, and fast for pages with a million points.
        var out = "{\"strokes\":["
        for (i, s) in strokes.enumerated() {
            out += "\(i > 0 ? "," : ""){\"id\":\(s.id),\"tool\":\"\(s.tool.rawValue)\",\"color\":\(s.color),\"width\":\(short(s.width)),\"points\":["
            for (j, p) in s.points.enumerated() {
                if j > 0 { out += "," }
                out += short(p)
            }
            out += "]}"
        }
        return out + "]}"
    }

    private static func short(_ value: Double) -> String {
        guard value.isFinite else { return "0" }
        let rounded = (value * 1000).rounded() / 1000
        return rounded == rounded.rounded() && abs(rounded) < 1e15 ? String(Int(rounded)) : String(rounded)
    }

    /// Says whether a saved PKDrawing still goes with the ink beside it. FNV-1a, the same in every run.
    static func hash(_ text: String) -> String {
        String(text.utf8.reduce(UInt64(0xcbf29ce484222325)) { ($0 ^ UInt64($1)) &* 0x100000001b3 }, radix: 16)
    }
}

/// A text box or picture placed freely on a note, in the JSON of `pages.items`.
public struct NoteItem: Codable, Identifiable, Equatable, Sendable {
    public enum Kind: String, Codable, Sendable { case text = "TEXT", image = "IMAGE" }
    public var id: String, kind: Kind, x: Double, y: Double, w: Double
    /// 0 for text boxes, which are as tall as their text.
    public var h: Double
    public var text: String, file: String

    public init(id: String = newId(), kind: Kind, x: Double, y: Double, w: Double, h: Double = 0, text: String = "", file: String = "") {
        self.id = id; self.kind = kind; self.x = x; self.y = y; self.w = w; self.h = h; self.text = text; self.file = file
    }
    private enum CodingKeys: String, CodingKey { case id, kind, x, y, w, h, text, file }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        kind = try c.decode(Kind.self, forKey: .kind)
        x = try c.decode(Double.self, forKey: .x); y = try c.decode(Double.self, forKey: .y); w = try c.decode(Double.self, forKey: .w)
        h = try c.decodeIfPresent(Double.self, forKey: .h) ?? 0
        text = try c.decodeIfPresent(String.self, forKey: .text) ?? ""
        file = try c.decodeIfPresent(String.self, forKey: .file) ?? ""
    }

    private struct Items: Codable { var items: [NoteItem]? }
    /// Nil when this app can't read them; leave them alone then.
    public static func decode(_ text: String) -> [NoteItem]? {
        if text.allSatisfy(\.isWhitespace) { return [] }
        return (try? JSONDecoder().decode(Items.self, from: Data(text.utf8))).map { $0.items ?? [] }
    }
    public static func encode(_ items: [NoteItem]) -> String {
        guard !items.isEmpty, let data = try? JSONEncoder().encode(Items(items: items)) else { return "" }
        return String(decoding: data, as: UTF8.self)
    }
}

/// A note's handwriting as stored: what every app reads, and this app's own PKDrawing when it's still current.
public struct StoredInk: Sendable {
    /// Nil when it can't be read. The note then shows without it, and never saves over it.
    public let strokes: [InkStroke]?
    /// `PKDrawing.dataRepresentation()`, with force, tilt and tool. Nil when another app changed the ink since.
    public let drawing: Data?
}

extension Store {
    public func readInk(_ pageId: String) throws -> StoredInk {
        let row = try db.query("SELECT pages.ink AS ink, drawing, inkHash FROM pages LEFT JOIN page_drawings ON page_drawings.id = pages.id WHERE pages.id = ?", [pageId]).first
        let ink = row?.get("ink", "") ?? ""
        return StoredInk(strokes: InkFormat.decode(ink), drawing: row?.get("inkHash") == InkFormat.hash(ink) ? row?.get("drawing") : nil)
    }

    /// Saves both forms together, so they always match.
    public func saveInk(_ pageId: String, strokes: [InkStroke], drawing: Data) throws {
        guard page(pageId) != nil else { return } // deleted for good meanwhile
        let ink = InkFormat.encode(strokes)
        try write([
            Statement("UPDATE pages SET ink = ?, updatedAt = ? WHERE id = ?", [ink, nowMillis, pageId]),
            strokes.isEmpty
                ? .delete("page_drawings", pageId)
                : Statement("INSERT INTO page_drawings (id, drawing, inkHash) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET drawing = excluded.drawing, inkHash = excluded.inkHash",
                            [pageId, drawing, InkFormat.hash(ink)]),
        ])
    }

    func readItems(_ pageId: String) throws -> [NoteItem]? {
        NoteItem.decode(try db.query("SELECT items FROM pages WHERE id = ?", [pageId]).first?.get("items", "") ?? "")
    }

    public func readBlocks(_ pageId: String) throws -> [Block] {
        try db.query("SELECT * FROM blocks WHERE pageId = ? ORDER BY sortOrder", [pageId]).map(Block.init(row:))
    }

    func picturesOn(_ pageId: String) throws -> [String] {
        try (readItems(pageId) ?? []).filter { $0.kind == .image }.map(\.file) + readBlocks(pageId).filter { $0.type == .image }.map(\.text)
    }

    /// Deletes pictures no page shows anymore. Duplicated notes share their files.
    func deleteUnusedPictures(_ names: [String]) throws {
        for name in Set(names) where Storage.isPlain(name) {
            let uses: Int = try db.query("SELECT (SELECT count(*) FROM pages WHERE instr(items, ?) > 0) + (SELECT count(*) FROM blocks WHERE type = 'IMAGE' AND text = ?) AS n", [name, name]).first?.get("n", 1) ?? 1
            if uses == 0 { storage.remove(.noteImages, name) }
        }
    }
}
