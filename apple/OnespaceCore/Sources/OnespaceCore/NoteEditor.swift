import Foundation
import Observation

extension Block {
    // A toggle is stored as a bullet with a mark in `childPageId`, and holds the deeper lines right after it. There's no block type
    // for it: the Kotlin app can't read one it doesn't know.
    static let toggleOpen = "toggle", toggleClosed = "toggle-closed"
    public var isToggle: Bool { type == .bullet && (childPageId == Self.toggleOpen || childPageId == Self.toggleClosed) }
    public var isClosed: Bool { type == .bullet && childPageId == Self.toggleClosed }
    public var style: BlockStyle { isToggle ? .toggle : .plain(type) }
    /// A link's title is kept the same way, as "title:<name>".
    public var linkTitle: String {
        if let mark = childPageId, mark.hasPrefix("title:"), mark.count > 6 { return String(mark.dropFirst(6)) }
        return URL(string: text)?.host()?.replacingOccurrences(of: "www.", with: "") ?? text
    }

    func styled(_ style: BlockStyle, closed: Bool = false) -> Block {
        var out = self
        switch style {
        case .toggle: (out.type, out.childPageId) = (.bullet, closed ? Self.toggleClosed : Self.toggleOpen)
        case .plain(let type): (out.type, out.childPageId) = (type, nil)
        }
        return out
    }
}

/// What a line can be made into: every type, and a toggle.
public enum BlockStyle: Hashable, Sendable {
    case plain(BlockType), toggle
}

/// An open note: its rules for typing, undo and saving, as in the other apps (`src/data/notes/editor.ts`). The screen only draws it.
/// Handwriting isn't here: PencilKit keeps it, with its own undo.
@MainActor @Observable
public final class NoteEditor {
    public struct Focus: Equatable { public let id: String, cursor: Int }

    public let pageId: String
    public private(set) var blocks: [Block]
    /// Nil when the stored ones can't be read. They're left as they are, then.
    public private(set) var items: [NoteItem]?
    /// Where the cursor should go next. The text view that has it clears it.
    public var focus: Focus?
    public private(set) var canUndo = false
    public private(set) var canRedo = false

    @ObservationIgnored private let store: Store
    @ObservationIgnored private var savedBlocks: [Block]
    @ObservationIgnored private var savedItems: [NoteItem]?
    @ObservationIgnored private var committed: [Block]
    @ObservationIgnored private var undoSteps: [[Block]] = []
    @ObservationIgnored private var redoSteps: [[Block]] = []
    @ObservationIgnored private var pictures: Set<String>
    @ObservationIgnored private var saveTask: Task<Void, Never>?
    @ObservationIgnored private var stepTask: Task<Void, Never>?
    @ObservationIgnored private var tops: [String: Double]?
    @ObservationIgnored private var editedAt = Date.distantPast
    @ObservationIgnored public var onProblem: (Error) -> Void = { _ in }

    public static let maxIndent = 4
    private static let shortcuts: [(String, BlockStyle)] = [
        ("### ", .plain(.h3)), ("## ", .plain(.h2)), ("# ", .plain(.h1)), ("- ", .plain(.bullet)), ("* ", .plain(.bullet)), ("+ ", .toggle), ("1. ", .plain(.numbered)),
        ("[] ", .plain(.todo)), ("[ ] ", .plain(.todo)), ("> ", .plain(.quote)), ("! ", .plain(.callout)), ("```", .plain(.code)),
    ]

    public init(_ pageId: String, in store: Store) throws {
        self.pageId = pageId
        self.store = store
        let saved = try store.readBlocks(pageId)
        savedBlocks = saved
        let shown = saved.isEmpty ? [Block(pageId: pageId, sortOrder: 1)] : saved
        (blocks, committed) = (shown, shown)
        let items = try store.readItems(pageId)
        (self.items, savedItems) = (items, items)
        pictures = Set(try store.picturesOn(pageId))
        store.openNote = self
    }

    // MARK: Saving

    /// Writes whatever differs from what was last saved.
    public func flush() throws {
        saveTask?.cancel()
        guard store.page(pageId) != nil else { return } // deleted for good
        let old = Dictionary(savedBlocks.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let kept = Set(blocks.map(\.id))
        // The empty line an empty note shows isn't something anyone wrote.
        let blank = savedBlocks.isEmpty && blocks.count == 1 && blocks[0].type == .paragraph && blocks[0].text.isEmpty
        var statements = Statement.delete("blocks", where: "id", in: savedBlocks.map(\.id).filter { !kept.contains($0) })
        if !blank { statements += blocks.filter { old[$0.id] != $0 }.map { .upsert($0) } }
        if let items, items != savedItems { statements.append(.update("pages", pageId, [("items", NoteItem.encode(items))])) }
        guard !statements.isEmpty else { return }
        try store.write(statements + [.update("pages", pageId, [("updatedAt", nowMillis)])])
        savedBlocks = blocks
        savedItems = items
    }

    /// Saves, then deletes pictures that were taken out.
    public func close() throws {
        stepTask?.cancel()
        try flush()
        if store.openNote === self { store.openNote = nil }
        let shown = Set(blocks.filter { $0.type == .image }.map(\.text) + (items ?? []).map(\.file))
        try store.deleteUnusedPictures(Array(pictures.subtracting(shown)))
    }

    /// Reads the writing again after links in it changed from outside. Earlier steps don't fit anymore.
    func reload() throws {
        savedBlocks = try store.readBlocks(pageId)
        blocks = savedBlocks.isEmpty ? [Block(pageId: pageId, sortOrder: 1)] : savedBlocks
        (committed, undoSteps, redoSteps) = (blocks, [], [])
        tellSteps()
    }

    private func saveSoon() {
        saveTask?.cancel()
        saveTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(400))
            guard !Task.isCancelled, let self else { return }
            do { try flush() } catch { onProblem(error) }
        }
    }

    // MARK: Undo

    private func tellSteps() {
        canUndo = !undoSteps.isEmpty || blocks != committed
        canRedo = !redoSteps.isEmpty && blocks == committed
    }

    /// Ends the step being typed. Typing runs together into one until a pause.
    public func commit() {
        stepTask?.cancel()
        guard blocks != committed else { return }
        undoSteps.append(committed)
        if undoSteps.count > 200 { undoSteps.removeFirst() }
        redoSteps = []
        committed = blocks
        tellSteps()
    }

    private func set(_ next: [Block]) {
        blocks = next.isEmpty ? [Block(pageId: pageId, sortOrder: 1)] : opened(next)
        pictures.formUnion(blocks.filter { $0.type == .image }.map(\.text))
        editedAt = .now
        tellSteps()
        saveSoon()
        stepTask?.cancel()
        stepTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(700))
            if !Task.isCancelled { self?.commit() }
        }
    }

    private func go(to step: [Block]) {
        let before = Dictionary(blocks.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        if let touched = step.first(where: { before[$0.id] != $0 && $0.type.isTextual }) { focusOn(touched) }
        committed = step
        blocks = step
        editedAt = .now
        saveSoon()
        tellSteps()
    }
    public func undo() {
        commit()
        guard let step = undoSteps.popLast() else { return }
        redoSteps.append(blocks)
        go(to: step)
    }
    public func redo() {
        commit()
        guard let step = redoSteps.popLast() else { return }
        undoSteps.append(blocks)
        go(to: step)
    }

    // MARK: Lines

    private func index(_ id: String?) -> Int? { blocks.firstIndex { $0.id == id } }

    /// How many blocks go along with the one at `i`: a toggle's own lines, and itself.
    private func span(_ i: Int, in list: [Block]) -> Int {
        guard list[i].isToggle else { return 1 }
        return (list[(i + 1)...].firstIndex { $0.indent <= list[i].indent } ?? list.count) - i
    }
    /// The blocks inside closed toggles, each with the outermost toggle that hides it.
    private func hidden(in list: [Block]) -> [String: Int] {
        var out: [String: Int] = [:], i = 0
        while i < list.count {
            let n = list[i].isClosed ? span(i, in: list) : 1
            for j in (i + 1)..<max(i + 1, i + n) { out[list[j].id] = i }
            i += n
        }
        return out
    }
    /// Only closing a toggle hides lines. One that an edit puts inside a closed toggle opens it.
    private func opened(_ next: [Block]) -> [Block] {
        let before = hidden(in: blocks)
        var out = next
        while let found = hidden(in: out).first(where: { before[$0.key] == nil }) {
            if blocks.first(where: { $0.id == out[found.value].id })?.isClosed != true { break } // it's this edit that closes it
            out[found.value] = out[found.value].styled(.toggle)
        }
        return out
    }

    /// The lines to draw: all but those folded away.
    public var visible: [Block] {
        let away = hidden(in: blocks)
        return away.isEmpty ? blocks : blocks.filter { away[$0.id] == nil }
    }
    /// The number shown for a numbered line: its place in the run at the same depth.
    public func number(of block: Block) -> Int {
        guard let at = index(block.id) else { return 1 }
        var n = 1
        for b in blocks[..<at].reversed() where b.indent <= block.indent {
            if b.indent != block.indent || b.type != .numbered { break }
            n += 1
        }
        return n
    }

    private func shown(at i: Int) -> Int? { blocks.indices.contains(i) ? hidden(in: blocks)[blocks[i].id] ?? i : nil }
    /// The innermost toggle a block is in.
    private func toggle(over i: Int) -> Int? { blocks[..<i].indices.last { blocks[$0].isToggle && $0 + span($0, in: blocks) > i } }
    /// Where a new line after `i` goes: inside an open toggle, past a closed one.
    private func after(_ i: Int) -> (at: Int, indent: Int) {
        let b = blocks[i]
        if b.isClosed { return (i + span(i, in: blocks) - 1, b.indent) }
        return (i, b.isToggle ? min(Self.maxIndent, b.indent + 1) : b.indent)
    }
    private func focusOn(_ b: Block, _ cursor: Int? = nil) { focus = Focus(id: b.id, cursor: cursor ?? b.text.utf16.count) }
    private func replacing(_ i: Int, _ b: Block) -> [Block] {
        var out = blocks
        out[i] = b
        return out
    }

    /// Gives blocks placed after `i` (-1: at the start) their order between the neighbors, renumbering when there's no room left.
    private func inserting(_ added: [Block], after i: Int, in list: [Block]) -> [Block] {
        let low = i >= 0 ? list[i].sortOrder : (list.first?.sortOrder ?? 1) - 1
        let high = i + 1 < list.count ? list[i + 1].sortOrder : low + Double(added.count) + 1
        let step = (high - low) / Double(added.count + 1)
        var out = list
        out.insert(contentsOf: added.enumerated().map { n, b in
            var b = b
            b.sortOrder = low + step * Double(n + 1)
            return b
        }, at: i + 1)
        if step <= 1e-7 { for n in out.indices { out[n].sortOrder = Double(n + 1) } }
        return out
    }

    /// Makes a line something that isn't text, with the cursor on an empty line under it.
    private func place(_ type: BlockType, text: String, child: String?, at i: Int) {
        var object = blocks[i].styled(.plain(type))
        (object.text, object.childPageId, object.checked) = (text, child, false)
        if toggle(over: i) == nil { object.indent = 0 }
        var list = replacing(i, object)
        if i + 1 < list.count, list[i + 1].type == .paragraph, list[i + 1].text.isEmpty {
            focusOn(list[i + 1])
        } else {
            let next = Block(pageId: pageId, indent: object.indent)
            list = inserting([next], after: i, in: list)
            focusOn(next)
        }
        set(list)
    }

    /// The text of a line changed. `cursor` counts UTF-16 units, as text views do.
    public func type(_ id: String, _ text: String, cursor: Int) {
        guard let i = index(id), blocks[i].text != text else { return }
        var b = blocks[i]
        if b.type == .code {
            b.text = text
            // Two empty lines at the end leave the code.
            guard text.hasSuffix("\n\n\n") else { return set(replacing(i, b)) }
            b.text.removeLast(3)
            let next = Block(pageId: pageId, indent: b.indent)
            focusOn(next)
            return set(inserting([next], after: i, in: replacing(i, b)))
        }
        if let newline = text.firstIndex(of: "\n") {
            return split(i, before: String(text[..<newline]), rest: text[text.index(after: newline)...].replacingOccurrences(of: "\n", with: " "))
        }
        if b.type == .paragraph {
            if let (prefix, style) = Self.shortcuts.first(where: { text.hasPrefix($0.0) && cursor == $0.0.utf16.count }) {
                b = b.styled(style)
                b.text = String(text.dropFirst(prefix.count))
                focusOn(b, 0)
                return set(replacing(i, b))
            }
            if text == "---" { return place(.divider, text: "", child: nil, at: i) }
        }
        b.text = text
        set(replacing(i, b))
    }

    /// Enter in a line.
    private func split(_ i: Int, before: String, rest: String) {
        var b = blocks[i]
        if before.isEmpty && rest.isEmpty {
            if b.type.isList || b.type == .quote || b.type == .callout {
                // On an empty item it ends the list.
                if b.indent > 0 { b.indent -= 1 } else { b = b.styled(.plain(.paragraph)) }
                b.text = ""
                focusOn(b)
                return set(replacing(i, b))
            }
            if b.type == .paragraph, let over = toggle(over: i), i == over + span(over, in: blocks) - 1 {
                // On an empty last line it leaves the toggle.
                b.indent = blocks[over].indent
                b.text = ""
                focusOn(b)
                return set(replacing(i, b))
            }
        }
        if b.isToggle && before.isEmpty {
            // A new line above, so the toggle keeps its lines.
            b.text = rest
            focusOn(b, 0)
            return set(inserting([Block(pageId: pageId, indent: b.indent)], after: i - 1, in: replacing(i, b)))
        }
        if b.type == .paragraph, rest.isEmpty, let url = Self.address(before) { return place(.link, text: url, child: nil, at: i) }
        let spot = after(i)
        let style: BlockStyle = b.isClosed ? .toggle : b.type.isList && !b.isToggle ? .plain(b.type) : .plain(.paragraph)
        let next = Block(pageId: pageId, text: rest, indent: spot.indent).styled(style)
        b.text = before
        focusOn(next, 0)
        set(inserting([next], after: spot.at, in: replacing(i, b)))
    }

    static func address(_ text: String) -> String? {
        let t = text.trimmingCharacters(in: .whitespaces)
        guard t.lowercased().hasPrefix("http://") || t.lowercased().hasPrefix("https://"), !t.contains(" "), let url = URL(string: t), url.host() != nil else { return nil }
        return t
    }

    /// Lines pasted into a line. False when it's a single one, which the text view pastes itself.
    public func paste(_ id: String, range: Range<Int>, _ plain: String) -> Bool {
        guard let i = index(id), blocks[i].type != .code else { return false }
        let lines = plain.split(whereSeparator: \.isNewline).map(String.init).filter { !$0.allSatisfy(\.isWhitespace) }
        guard lines.count > 1 else { return false }
        commit()
        let old = blocks[i].text as NSString
        let prefix = old.substring(to: min(range.lowerBound, old.length)), suffix = old.substring(from: min(range.upperBound, old.length))
        var parsed = lines.map { read($0, indent: blocks[i].indent) }
        let spot = after(i)
        var here = blocks[i]
        if here.type == .paragraph && prefix.isEmpty {
            (parsed[0].id, parsed[0].sortOrder) = (here.id, here.sortOrder)
            here = parsed[0]
        } else { here.text = prefix + parsed[0].text }
        var added = Array(parsed.dropFirst())
        focusOn(added[added.count - 1])
        added[added.count - 1].text += suffix
        set(inserting(added, after: spot.at, in: replacing(i, here)))
        commit()
        return true
    }

    /// A pasted line, with marks like "- " made into what they mean.
    private func read(_ line: String, indent: Int) -> Block {
        let depth = line.prefix { $0 == " " || $0 == "\t" }.reduce(0) { $0 + ($1 == "\t" ? 2 : 1) } / 2
        let text = line.trimmingCharacters(in: .whitespaces)
        var b = Block(pageId: pageId, text: text, indent: min(Self.maxIndent, indent))
        if let mark = text.range(of: "^[-*] \\[[ xX]\\] ", options: .regularExpression) {
            b.type = .todo
            b.checked = text[mark].lowercased().contains("x")
            b.text = String(text[mark.upperBound...])
        } else if let mark = text.range(of: "^\\d{1,3}[.)] ", options: .regularExpression) {
            b.type = .numbered
            b.text = String(text[mark.upperBound...])
        } else if let mark = text.range(of: "^• ?", options: .regularExpression) {
            b.type = .bullet
            b.text = String(text[mark.upperBound...])
        } else if let (prefix, style) = Self.shortcuts.first(where: { text.hasPrefix($0.0) && $0.0.hasSuffix(" ") && $0.0 != "! " && $0.0 != "+ " }) {
            b = b.styled(style)
            b.text = String(text.dropFirst(prefix.count))
        }
        if b.type.isList { b.indent = min(Self.maxIndent, indent + depth) }
        return b
    }

    /// Backspace with the cursor at the start of a line. False when there's nothing to do.
    @discardableResult
    public func backspace(_ id: String) -> Bool {
        guard let i = index(id) else { return false }
        var b = blocks[i]
        let amid = toggle(over: i).map { i < $0 + span($0, in: blocks) - 1 } ?? false
        if b.type != .paragraph {
            set(replacing(i, b.styled(.plain(.paragraph))))
            return true
        }
        if b.indent > 0 && !amid {
            b.indent -= 1
            set(replacing(i, b))
            return true
        }
        guard let at = shown(at: i - 1) else { return false }
        var list = blocks
        let previous = blocks[at]
        if previous.type == .divider {
            list.remove(at: i - 1)
        } else if !previous.type.isTextual {
            guard b.text.isEmpty, i + 1 < blocks.count else { return false }
            if blocks[i + 1].type.isTextual { focusOn(blocks[i + 1], 0) }
            list.remove(at: i)
        } else {
            focusOn(previous)
            list.remove(at: i)
            list[at].text += b.text
        }
        set(list)
        return true
    }

    public func setStyle(_ id: String, _ style: BlockStyle) {
        guard let i = index(id), blocks[i].type.isTextual else { return }
        commit()
        set(replacing(i, blocks[i].styled(style)))
        commit()
    }
    public func setChecked(_ id: String, _ on: Bool) {
        guard let i = index(id) else { return }
        var b = blocks[i]
        b.checked = on
        set(replacing(i, b))
    }
    /// Closes an open toggle or opens a closed one.
    public func fold(_ id: String) {
        guard let i = index(id), blocks[i].isToggle else { return }
        commit()
        set(replacing(i, blocks[i].styled(.toggle, closed: !blocks[i].isClosed)))
        commit()
    }
    public func indent(_ id: String, by delta: Int) {
        guard let i = index(id) else { return }
        let group = i..<(i + span(i, in: blocks))
        guard blocks[i].indent + delta >= 0, blocks[group].allSatisfy({ $0.indent + delta <= Self.maxIndent }) else { return }
        var list = blocks
        for j in group { list[j].indent += delta }
        set(list)
    }
    public func move(_ id: String, by delta: Int) {
        guard let i = index(id) else { return }
        let n = span(i, in: blocks), group = Array(blocks[i..<(i + n)])
        let orders = blocks.map(\.sortOrder)
        var rest = blocks
        rest.removeSubrange(i..<(i + n))
        let to: Int
        if delta < 0 {
            guard let above = shown(at: i - 1) else { return }
            to = above
        } else {
            guard i < rest.count else { return }
            to = i + (rest[i].indent >= group[0].indent ? span(i, in: rest) : 1)
        }
        rest.insert(contentsOf: group, at: to)
        for j in rest.indices { rest[j].sortOrder = orders[j] }
        commit()
        set(rest)
        commit()
    }
    public func remove(_ id: String) {
        guard let i = index(id) else { return }
        // A closed toggle goes with the lines in it, as nothing else shows them.
        let count = blocks[i].isClosed ? span(i, in: blocks) : 1
        commit()
        if let near = shown(at: i - 1), blocks[near].type.isTextual { focusOn(blocks[near]) }
        var list = blocks
        list.removeSubrange(i..<(i + count))
        set(list)
        commit()
    }

    /// Puts something on a new line after `id`, or in place of it when that's an empty line. A `.page` needs its page.
    public func insert(_ type: BlockType, after id: String?, text: String = "", child: String? = nil) {
        commit()
        guard var i = shown(at: index(id) ?? blocks.count - 1) else { return }
        if blocks[i].type != .paragraph || !blocks[i].text.isEmpty {
            let spot = after(i)
            blocks = inserting([Block(pageId: pageId, indent: spot.indent)], after: spot.at, in: blocks)
            i = spot.at + 1
        }
        if type.isTextual {
            var b = blocks[i].styled(.plain(type))
            b.text = text
            focusOn(b)
            set(replacing(i, b))
        } else { place(type, text: text, child: child, at: i) }
        commit()
    }

    /// A tap under the last line.
    public func focusEnd() {
        guard let last = blocks.last else { return }
        if last.type == .paragraph && last.text.isEmpty { return focusOn(last) }
        let next = Block(pageId: pageId)
        focusOn(next)
        set(inserting([next], after: blocks.count - 1, in: blocks))
    }

    // MARK: Placed things

    public func setItem(_ item: NoteItem) {
        guard let i = items?.firstIndex(where: { $0.id == item.id }) else { return }
        items![i] = item
        saveSoon()
    }
    public func removeItem(_ id: String) {
        items?.removeAll { $0.id == id }
        saveSoon()
    }

    /// Tells where each line's top is now. After an edit it returns how far what's drawn at a height must move to stay beside its text.
    /// Text also moves when the window changes size or a picture loads: that returns nil, as handwriting stays.
    public func laidOut(_ now: [String: Double], at time: Date = .now) -> ((Double) -> Double)? {
        let before = tops
        tops = now
        guard let before, time.timeIntervalSince(editedAt) < 1, let shift = Self.shift(from: before, to: now) else { return nil }
        if let moved = items?.map({ item in
            var item = item
            item.y = max(0, item.y + shift(item.y))
            return item
        }), moved != items {
            items = moved
            saveSoon()
        }
        return shift
    }
    /// After the page's width changed: positions from before don't say anything about an edit.
    public func forgetLayout() { tops = nil }

    /// Each line's stretch of page moves as far as that line did. A deleted line's stretch follows the next one that's still there.
    static func shift(from before: [String: Double], to after: [String: Double]) -> ((Double) -> Double)? {
        let order = before.sorted { $0.value < $1.value }
        var deltas = Array(repeating: 0.0, count: order.count), below = 0.0
        for i in order.indices.reversed() {
            if let now = after[order[i].key] { below = now - order[i].value }
            deltas[i] = abs(below) < 0.5 ? 0 : below
        }
        if deltas.allSatisfy({ $0 == 0 }) { return nil }
        return { y in order.lastIndex { $0.value <= y }.map { deltas[$0] } ?? 0 }
    }
}
