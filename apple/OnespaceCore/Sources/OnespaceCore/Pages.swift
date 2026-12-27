import Foundation

/// Notebooks (top-level pages) hold folders and notes; folders hold more of both; only notes hold writing, and can have notes
/// inside them too. A project's own note lives in its project and stays out of these lists. The rules are `src/data/pages.ts`'s.
extension Page {
    public var isNotebook: Bool { parentId == nil && projectId == nil }
    public var isContainer: Bool { projectId == nil && (parentId == nil || isFolder) }
    public var displayTitle: String {
        let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
        return !t.isEmpty ? t : isNotebook ? "Untitled notebook" : isFolder ? "Untitled folder" : "Untitled"
    }

    /// A color the person mixed is this plus 0xRRGGBB.
    public static let customColor = 0x1000000
    public static let colors: [(name: String, value: Int)] = [
        ("Blue", 4), ("Indigo", 8), ("Purple", 0), ("Pink", 1), ("Warm coral", 9), ("Orange", 2), ("Honey amber", 10), ("Emerald", 3), ("Teal", 5), ("Cyan", 11), ("Slate", 7),
    ]
    /// What new notebooks and new folders start with.
    public static let notebookColor = 8, folderColor = 10

    /// Its chosen color, or one that follows from its id, the same on every device.
    public var color: Int {
        if let c = coverColor, (0..<12).contains(c) || (Self.customColor..<2 * Self.customColor).contains(c) { return c }
        let value = coverColor ?? Int(id.utf16.reduce(Int32(0)) { $0 &* 31 &+ Int32($1) })
        return ((value % 8) + 8) % 8
    }

    public var emoji: String {
        if let icon, !icon.isEmpty { return icon }
        let named: [(String, String)] = [("sound|audio|media|mix", "🎛️"), ("admin", "📋"), ("project", "🚀"), ("repair|fix", "🛠️"), ("ministr|church|worship", "⛪")]
        if icon == nil, let found = named.first(where: { title.range(of: "\\b(\($0.0))", options: [.regularExpression, .caseInsensitive]) != nil }) { return found.1 }
        return isNotebook ? "📓" : isFolder ? "📁" : "📝"
    }
}

public struct PageTree {
    public let byId: [String: Page]
    /// Notebooks, and any page whose parent is gone.
    public let roots: [Page]
    private let inside: [String: [Page]]

    public init(_ pages: [Page]) {
        let active = pages.filter { $0.trashedAt == nil && $0.projectId == nil }
        let byId = Dictionary(active.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        var inside: [String: [Page]] = [:], roots: [Page] = []
        for p in active {
            if let parent = p.parentId, byId[parent] != nil { inside[parent, default: []].append(p) } else { roots.append(p) }
        }
        (self.byId, self.roots, self.inside) = (byId, roots, inside)
    }

    public func children(_ id: String) -> [Page] { inside[id] ?? [] }

    /// From the notebook down to the page itself.
    public func path(_ id: String) -> [Page] {
        var out: [Page] = []
        var at = byId[id]
        while let p = at, !out.contains(where: { $0.id == p.id }) {
            out.insert(p, at: 0)
            at = p.parentId.flatMap { byId[$0] }
        }
        return out
    }

    /// Notes anywhere inside.
    public func notes(in id: String) -> Int {
        var seen: Set<String> = [id], queue = [id], n = 0
        while let next = queue.popLast() {
            for p in children(next) where seen.insert(p.id).inserted {
                if !p.isContainer { n += 1 }
                queue.append(p.id)
            }
        }
        return n
    }
}

public enum PageSort: String, CaseIterable, Identifiable {
    case custom, created, createdOldest, modified, title
    public var id: String { rawValue }
    public var label: String {
        switch self {
        case .custom: "Custom order"
        case .created: "Date created (newest)"
        case .createdOldest: "Date created (oldest)"
        case .modified: "Date modified"
        case .title: "Title"
        }
    }
    public func apply(_ list: [Page]) -> [Page] {
        switch self {
        case .custom: list.sorted { $0.sortOrder < $1.sortOrder }
        case .created: list.sorted { $0.createdAt > $1.createdAt }
        case .createdOldest: list.sorted { $0.createdAt < $1.createdAt }
        case .modified: list.sorted { $0.updatedAt > $1.updatedAt }
        case .title: list.sorted { $0.displayTitle.compare($1.displayTitle, options: [.caseInsensitive, .numeric]) == .orderedAscending }
        }
    }
}

extension Store {
    public var tree: PageTree { PageTree(pages) }
    public func page(_ id: String?) -> Page? { id.flatMap { id in pages.first { $0.id == id } } }

    /// The page and everything below it, trashed or not.
    func withDescendants(_ root: String) -> [String] {
        let inside = Dictionary(grouping: pages.filter { $0.parentId != nil }, by: { $0.parentId! })
        var out = [root], seen: Set<String> = [root], at = 0
        while at < out.count {
            for p in inside[out[at]] ?? [] where seen.insert(p.id).inserted { out.append(p.id) }
            at += 1
        }
        return out
    }

    /// Every page keeps a link to each page inside, as the Kotlin app expects. In a note it's a line of its writing.
    private func link(_ parent: String, _ child: String) -> Statement {
        Statement("""
        INSERT INTO blocks (id, pageId, type, text, checked, indent, childPageId, sortOrder)
        SELECT ?, ?, 'PAGE', '', 0, 0, ?, coalesce(max(sortOrder), 0) + 1 FROM blocks WHERE pageId = ?
        """, [newId(), parent, child, parent])
    }

    /// Statements for a new page. Without a parent it's a notebook.
    func newPage(id: String = newId(), in parentId: String?, title: String, icon: String?, folder: Bool, color: Int?, projectId: String? = nil, blocks: [Block]? = nil, linked: Bool = true) -> (page: Page, statements: [Statement]) {
        let page = Page(id: id, parentId: parentId, title: title, icon: icon, coverColor: color, sortOrder: nextSort(pages.filter { $0.parentId == parentId }.map(\.sortOrder)),
                        paper: self.page(parentId)?.paper ?? .blank, isFolder: folder && parentId != nil, projectId: projectId)
        let isNote = projectId != nil || (parentId != nil && !folder)
        let content = isNote ? (blocks ?? [Block(pageId: id, sortOrder: 1)]) : []
        return (page, [.insert(page)] + content.map { .insert($0) } + (linked && parentId != nil ? [link(parentId!, id)] : []))
    }

    /// `linked` is false when the note it goes in adds the link by itself.
    @discardableResult
    public func createPage(in parentId: String?, title: String = "", icon: String? = nil, folder: Bool = false, color: Int? = nil, linked: Bool = true) throws -> String {
        let color = color ?? (parentId == nil ? Page.notebookColor : folder ? Page.folderColor : nil)
        let (page, statements) = newPage(in: parentId, title: title, icon: icon, folder: folder, color: color, linked: linked)
        try relink(statements, in: linked ? [parentId] : [])
        return page.id
    }

    /// Where a note goes when no notebook is chosen: "Quick notes", made when there's none.
    public func quickNotebook() throws -> String {
        try tree.roots.first { $0.isContainer && $0.title.trimmingCharacters(in: .whitespaces).lowercased() == "quick notes" }?.id ?? createPage(in: nil, title: "Quick notes", icon: "⚡")
    }

    public func rename(_ page: Page, to title: String) throws { try write([.update("pages", page.id, [("title", title), ("updatedAt", nowMillis)])]) }
    public func setLook(_ page: Page, icon: String?, color: Int?) throws { try write([.update("pages", page.id, [("icon", icon), ("coverColor", color), ("updatedAt", nowMillis)])]) }
    public func setFavorite(_ page: Page, _ on: Bool) throws { try write([.update("pages", page.id, [("isFavorite", on)])]) }
    public func setPaper(_ page: Page, _ paper: PaperStyle) throws { try write([.update("pages", page.id, [("paper", paper)])]) }

    /// Only notebooks and folders hold folders and can be at the top level. A note can also go in another note, and nothing goes inside itself.
    public func canMove(_ page: Page, to parentId: String?) -> Bool {
        guard page.projectId == nil else { return false }
        guard let parentId else { return page.isContainer }
        guard let parent = self.page(parentId), parent.trashedAt == nil, parent.projectId == nil else { return false }
        return (parent.isContainer || !page.isContainer) && !withDescendants(page.id).contains(parentId)
    }

    /// Moves a page, with everything inside it, to the end of another page. Nil makes a folder a notebook.
    public func move(_ page: Page, to parentId: String?) throws {
        guard page.parentId != parentId, canMove(page, to: parentId) else { return }
        var statements = Statement.delete("blocks", where: "childPageId", in: [page.id])
        statements.append(.update("pages", page.id, [
            ("parentId", parentId), ("sortOrder", nextSort(pages.filter { $0.parentId == parentId }.map(\.sortOrder))), ("updatedAt", nowMillis), ("isFolder", parentId != nil && page.isContainer),
        ]))
        if let parentId { statements.append(link(parentId, page.id)) }
        try relink(statements, in: [page.parentId, parentId])
    }

    /// Makes this the order of pages that lie beside each other.
    public func reorder(_ siblings: [Page]) throws {
        try write(siblings.enumerated().compactMap { i, p in p.sortOrder == Double(i + 1) ? nil : .update("pages", p.id, [("sortOrder", Double(i + 1))]) })
    }

    /// Copies a note's writing, handwriting and pictures right after it. Both show the same picture files.
    @discardableResult
    public func duplicate(_ page: Page) throws -> String {
        if openNote?.pageId == page.id { try openNote?.flush() }
        let id = newId(), now = nowMillis
        let blocks = try readBlocks(page.id).filter { $0.type != .page }
        var statements = [
            Statement("""
            INSERT INTO pages (id, folderId, parentId, title, icon, coverColor, isFavorite, trashedAt, sortOrder, createdAt, updatedAt, ink, paper, items, isFolder, projectId)
            SELECT ?, folderId, parentId, ?, icon, coverColor, 0, NULL, sortOrder + 0.5, ?, ?, ink, paper, items, isFolder, projectId FROM pages WHERE id = ?
            """, [id, page.title.isEmpty ? "" : "\(page.title) (copy)", now, now, page.id]),
            Statement("INSERT INTO page_drawings (id, drawing, inkHash) SELECT ?, drawing, inkHash FROM page_drawings WHERE id = ?", [id, page.id]),
        ]
        for var b in blocks {
            (b.id, b.pageId) = (newId(), id)
            statements.append(.insert(b))
        }
        if let parent = page.parentId { statements.append(link(parent, id)) }
        try relink(statements, in: [page.parentId])
        return id
    }

    private func setTrashed(_ ids: [String], _ at: Millis?) -> [Statement] { ids.map { .update("pages", $0, [("trashedAt", at)]) } }

    @discardableResult
    public func trash(_ page: Page) throws -> Undo {
        if let note = openNote { try note.flush() }
        // Pages inside that were already in the trash stay there on undo.
        let ids = withDescendants(page.id).filter { self.page($0)?.trashedAt == nil }
        try write(setTrashed(ids, nowMillis))
        return { [weak self] in
            guard let self else { return }
            try write(setTrashed(ids, nil))
        }
    }

    /// Brings a page back with everything inside it. A note whose folder or project is gone goes to Quick notes.
    public func restore(_ page: Page) throws {
        let back = setTrashed(withDescendants(page.id), nil)
        let hasHome = page.projectId != nil
            ? projects.contains { $0.id == page.projectId && $0.pageId == page.id }
            : page.parentId == nil || pages.contains { $0.id == page.parentId && $0.trashedAt == nil }
        if hasHome { return try write(back) }
        let parentId = page.isContainer ? nil : try quickNotebook()
        var statements = Statement.delete("blocks", where: "childPageId", in: [page.id])
        statements.append(.update("pages", page.id, [("parentId", parentId), ("projectId", String?.none), ("sortOrder", nextSort(pages.filter { $0.parentId == parentId }.map(\.sortOrder)))]))
        if let parentId { statements.append(link(parentId, page.id)) }
        try write(statements + back)
    }

    /// The trash, without pages that are listed through the trashed folder they're in.
    public var trashedPages: [Page] {
        let trashed = Set(pages.filter { $0.trashedAt != nil }.map(\.id))
        return pages.filter { trashed.contains($0.id) && !($0.parentId.map(trashed.contains) ?? false) }.sorted { $0.trashedAt! > $1.trashedAt! }
    }

    /// Deletes pages for good, with their pictures.
    public func deleteForever(_ roots: [Page]) throws {
        let ids = Array(Set(roots.flatMap { withDescendants($0.id) }))
        let pictures = try ids.flatMap { try picturesOn($0) }
        try relink(Statement.delete("blocks", where: "childPageId", in: ids) + Statement.delete("project_notes", where: "pageId", in: ids) + Statement.delete("pages", where: "id", in: ids),
                   in: roots.map(\.parentId))
        try deleteUnusedPictures(pictures)
    }

    /// Keeps writing off notebooks and folders. A page that holds pages and nothing else becomes a folder (old versions didn't mark them);
    /// anything written on a notebook or folder moves into a new note at the top of it. Nothing is deleted, and a second run changes nothing.
    func tidyContainers() throws {
        let tree = tree
        var out: [Statement] = []
        for p in tree.byId.values {
            let top = p.parentId.map { tree.byId[$0] == nil } ?? true
            let inside = tree.children(p.id)
            if !top && !p.isFolder && inside.isEmpty { continue }
            let content = try readBlocks(p.id).filter { $0.type != .page }
            let writing = content.contains { $0.type != .paragraph || !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            let row = try db.query("SELECT ink, items FROM pages WHERE id = ?", [p.id]).first
            let ink = row?.get("ink", "") ?? "", items = row?.get("items", "") ?? ""
            // Ink or items this app can't read still count as something to keep.
            let hasInk = InkFormat.decode(ink)?.isEmpty != true, hasItems = NoteItem.decode(items)?.isEmpty != true
            if !top && !p.isFolder && (!content.isEmpty || hasInk || hasItems) { continue }
            if p.parentId != nil && !p.isFolder { out.append(.update("pages", p.id, [("isFolder", true)])) }
            guard writing || hasInk || hasItems else {
                out += Statement.delete("blocks", where: "id", in: content.map(\.id))
                continue
            }
            // Every device that has this page makes the same note, so syncing doesn't double it.
            let fixed = stableId("tidy", p.id)
            let id = pages.contains { $0.id == fixed } ? newId() : fixed
            let title = p.title.trimmingCharacters(in: .whitespaces)
            var (note, statements) = newPage(id: id, in: p.id, title: title.isEmpty ? "Notes" : title, icon: nil, folder: false, color: p.coverColor, blocks: writing ? [] : nil)
            note.sortOrder = min(1, inside.map(\.sortOrder).min() ?? 1) - 1
            note.paper = p.paper
            statements[0] = .insert(note)
            out += statements
            out += writing ? content.map { .update("blocks", $0.id, [("pageId", id)]) } : Statement.delete("blocks", where: "id", in: content.map(\.id))
            out.append(Statement("UPDATE pages SET ink = ?, items = ? WHERE id = ?", [ink, items, id]))
            out.append(Statement("UPDATE pages SET ink = '', items = '' WHERE id = ?", [p.id]))
            out.append(Statement("UPDATE page_drawings SET id = ? WHERE id = ?", [id, p.id]))
        }
        try write(out)
    }
}
