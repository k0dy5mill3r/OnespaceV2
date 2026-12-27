import Foundation
import Testing
@testable import OnespaceCore

@MainActor struct NoteTests {
    let box: Sandbox
    let page: String
    let note: NoteEditor
    init() throws {
        box = try Sandbox()
        page = try box.note()
        note = try NoteEditor(page, in: box.store)
    }
    private var texts: [String] { note.blocks.map(\.text) }
    private func type(_ i: Int, _ text: String) { note.type(note.blocks[i].id, text, cursor: text.utf16.count) }

    @Test func enterSplitsAndBackspaceJoins() {
        type(0, "Hello world")
        type(0, "Hello\n world")
        #expect(texts == ["Hello", " world"])
        #expect(note.focus == .init(id: note.blocks[1].id, cursor: 0))
        #expect(note.backspace(note.blocks[1].id))
        #expect(texts == ["Hello world"])
        #expect(note.focus?.cursor == 5)
        #expect(!note.backspace(note.blocks[0].id))
    }

    @Test func marksBecomeBlocks() {
        type(0, "- ")
        #expect(note.blocks[0].type == .bullet && texts == [""])
        type(0, "Milk\n")
        #expect(note.blocks[1].type == .bullet)
        type(1, "\n") // Enter on an empty item ends the list
        #expect(note.blocks[1].type == .paragraph && note.blocks.count == 2)
        type(1, "---")
        #expect(note.blocks[1].type == .divider && note.blocks.count == 3)
        type(2, "https://example.com/a\n")
        #expect(note.blocks[2].type == .link && note.blocks[2].linkTitle == "example.com")
    }

    @Test func togglesFoldAndNeverHideWhatIsTyped() {
        type(0, "+ ")
        type(0, "More\n")
        #expect(note.blocks[0].isToggle && note.blocks[1].indent == 1)
        type(1, "Inside")
        note.fold(note.blocks[0].id)
        #expect(note.visible.count == 1)
        type(0, "More\n") // past the closed one
        #expect(note.blocks.count == 3 && note.blocks[2].isToggle && note.visible.count == 2)
        note.remove(note.blocks[0].id)
        #expect(note.blocks.count == 1)
    }

    @Test func numbersRunPerDepth() {
        type(0, "1. ")
        type(0, "a\n")
        type(1, "b\n")
        note.indent(note.blocks[1].id, by: 1)
        #expect(note.blocks.map(note.number(of:)) == [1, 1, 2])
        note.indent(note.blocks[0].id, by: -1)
        #expect(note.blocks[0].indent == 0)
    }

    @Test func undoAndRedo() {
        type(0, "One")
        note.commit()
        type(0, "One\n")
        note.commit()
        #expect(note.canUndo)
        note.undo()
        #expect(texts == ["One"])
        note.undo()
        #expect(texts == [""] && !note.canUndo && note.canRedo)
        note.redo()
        note.redo()
        #expect(note.blocks.count == 2 && !note.canRedo)
    }

    @Test func movingKeepsOrderAfterSaving() throws {
        type(0, "a\nb")
        type(1, "b\nc")
        note.move(note.blocks[2].id, by: -1)
        #expect(texts == ["a", "c", "b"])
        note.move(note.blocks[0].id, by: 1)
        #expect(texts == ["c", "a", "b"])
        try note.flush()
        #expect(try box.store.readBlocks(page).map(\.text) == ["c", "a", "b"])
    }

    @Test func pastingLines() {
        type(0, "Start end")
        #expect(!note.paste(note.blocks[0].id, range: 6..<6, "one line"))
        #expect(note.paste(note.blocks[0].id, range: 6..<6, "x\n- [x] done\n  - deep\n2. two\n"))
        #expect(texts == ["Start x", "done", "deep", "twoend"])
        #expect(note.blocks.map(\.type) == [.paragraph, .todo, .bullet, .numbered])
        #expect(note.blocks[1].checked && note.blocks[2].indent == 1)
    }

    @Test func manyInsertsBetweenTwoLinesStayInOrder() throws {
        type(0, "a\nz")
        for i in 0..<80 { type(0, "a\n\(i)") }
        #expect(note.blocks.map(\.sortOrder) == note.blocks.map(\.sortOrder).sorted())
        #expect(Set(note.blocks.map(\.sortOrder)).count == 82)
        try note.flush()
        #expect(try box.store.readBlocks(page).map(\.text) == texts)
    }

    @Test func onlyLookingChangesNothing() throws {
        let before = box.store.page(page)?.updatedAt
        try note.close()
        #expect(box.store.page(page)?.updatedAt == before)
    }

    @Test func aPageAddedFromOutsideShowsInTheOpenNote() throws {
        type(0, "Mine")
        let child = try box.store.createPage(in: page, title: "Sub")
        #expect(note.blocks.map(\.type) == [.paragraph, .page])
        #expect(note.blocks[1].childPageId == child && texts[0] == "Mine")
    }

    @Test func handwritingFollowsItsText() {
        type(0, "a\nb")
        let (a, b) = (note.blocks[0].id, note.blocks[1].id)
        #expect(note.laidOut([a: 0, b: 30]) == nil)
        type(0, "a\nnew")
        let shift = note.laidOut([a: 0, note.blocks[1].id: 30, b: 60])
        #expect(shift?(5) == 0)
        #expect(shift?(40) == 30)
        note.forgetLayout()
        #expect(note.laidOut([a: 0, b: 90]) == nil) // the window changed size
    }

    // MARK: Ink

    @Test func inkReadsWhatTheOtherAppsWrite() throws {
        let kotlin = #"{"version":1,"strokes":[{"id":1735689600123456789,"tool":"HIGHLIGHTER","color":4294959413,"width":16.0,"points":[1.5,2,0.5,3,4,1]},{"id":2,"points":[0,0,0.3]}],"later":true}"#
        let strokes = try #require(InkFormat.decode(kotlin))
        #expect(strokes[0].id == 1_735_689_600_123_456_789) // past what a double holds
        #expect(strokes[0].tool == .highlighter && strokes[1].tool == .pen && strokes[1].color == 0xFF1D1D24)
        #expect(InkFormat.decode(InkFormat.encode(strokes)) == strokes)
        #expect(InkFormat.encode([]) == "")
        #expect(InkFormat.decode("") == [])
        #expect(InkFormat.decode("{broken") == nil)
        // Java's signed colors mean the same.
        #expect(InkFormat.decode(#"{"strokes":[{"id":1,"color":-16777216,"points":[]}]}"#)?[0].color == 0xFF000000)
    }

    @Test func aDrawingIsUsedOnlyWhileItMatchesTheInk() throws {
        let stroke = InkStroke(id: 7, tool: .pen, color: 0xFF2F5BD3, width: 2.6, points: [1, 2, 0.5, 3, 4, 0.75])
        try box.store.saveInk(page, strokes: [stroke], drawing: Data([1, 2, 3]))
        #expect(try box.store.readInk(page).drawing == Data([1, 2, 3]))
        let copy = try box.store.duplicate(box.store.page(page)!)
        #expect(try box.store.readInk(copy).drawing == Data([1, 2, 3]))
        // Another app adds a stroke after a restore there and back.
        try box.store.write([.update("pages", page, [("ink", InkFormat.encode([stroke, stroke.moved(dy: 9)]))])])
        let ink = try box.store.readInk(page)
        #expect(ink.drawing == nil && ink.strokes?.count == 2)
        #expect(ink.strokes?[1].points == [1, 11, 0.5, 3, 13, 0.75])
    }

    @Test func pressureAndWidthTurnAround() {
        for p in [0, 0.2, 0.5, 1] { #expect(abs(InkStroke.pressure(forWidth: InkStroke.width(4, atPressure: p), of: 4) - p) < 1e-9) }
    }

    @Test func itemsKeepTheirMissingParts() {
        let items = NoteItem.decode(#"{"items":[{"id":"a","kind":"TEXT","x":1,"y":2,"w":200,"text":"hi"}]}"#)
        #expect(items?[0].h == 0 && items?[0].file == "")
        #expect(NoteItem.decode(NoteItem.encode(items!)) == items)
        #expect(NoteItem.decode("[") == nil)
    }
}
