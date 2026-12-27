import OnespaceCore
import PencilKit
import SwiftUI
import XCTest
@testable import Onespace

@MainActor
final class InkTests: XCTestCase {
    private var root: URL!
    private var store: Store!

    override func setUp() async throws {
        root = URL.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        store = try Store(storage: Storage(root: root))
    }
    override func tearDown() async throws {
        store.close()
        try? FileManager.default.removeItem(at: root)
    }

    private let line = DemoData.stroke(1, .pen, 0xFF1E88E5, 6) { t in (20 + 300 * t, 100, 0.2 + 0.6 * t) }
    private let mark = DemoData.stroke(2, .highlighter, 0xFFF5C451, 20) { t in (20 + 300 * t, 200, 0.5) }

    /// Strokes as PencilKit makes them, which no converter has seen.
    private func drawn(_ width: CGFloat = 5, y: CGFloat = 300, date: Date = Date(timeIntervalSince1970: 1_800_000_000)) -> PKStroke {
        let points = (0...30).map { PKStrokePoint(location: CGPoint(x: 40 + 6 * CGFloat($0), y: y), timeOffset: Double($0) * 0.01, size: CGSize(width: width, height: width), opacity: 1, force: 1, azimuth: 0.4, altitude: 0.9) }
        return PKStroke(ink: PKInk(.pen, color: .red), path: PKStrokePath(controlPoints: points, creationDate: date))
    }

    func testInkFromAnotherAppGoesBackUnchanged() {
        let codec = InkCodec(), drawing = codec.drawing(from: [line, mark])
        XCTAssertEqual(drawing.strokes.map(\.ink.inkType), [.pen, .marker])
        XCTAssertEqual(codec.strokes(from: drawing), [line, mark])
    }

    func testNewStrokesKeepPlaceWidthAndColor() throws {
        let out = try XCTUnwrap(InkCodec().strokes(from: PKDrawing(strokes: [drawn()])).first)
        XCTAssertEqual(out.id, 1_800_000_000_000_000)
        XCTAssertEqual(out.points[0], 40, accuracy: 1)
        XCTAssertEqual(out.points[(out.count - 1) * 3], 220, accuracy: 4)
        XCTAssertEqual(out.points[1], 300, accuracy: 1)
        XCTAssertEqual(InkStroke.width(out.width, atPressure: out.points[2]), 5, accuracy: 0.5)
        XCTAssertEqual(out.color >> 16 & 0xff, 0xff)
    }

    func testTwoStrokesOfOneMomentGetTheirOwnIds() {
        let out = InkCodec().strokes(from: PKDrawing(strokes: [drawn(), drawn(y: 340)]))
        XCTAssertEqual(Set(out.map(\.id)).count, 2)
    }

    func testMovedStrokesAreWrittenWhereTheyAre() throws {
        var s = drawn()
        s.transform = CGAffineTransform(translationX: 0, y: 50)
        XCTAssertEqual(try XCTUnwrap(InkCodec().strokes(from: PKDrawing(strokes: [s])).first).points[1], 350, accuracy: 1)
    }

    func testErasedMiddleLeavesTwoPieces() {
        var s = drawn()
        let mask = UIBezierPath(rect: CGRect(x: 0, y: 200, width: 100, height: 200))
        mask.append(UIBezierPath(rect: CGRect(x: 160, y: 200, width: 200, height: 200)))
        s.mask = mask
        let out = InkCodec().strokes(from: PKDrawing(strokes: [s]))
        XCTAssertEqual(out.count, 2)
        XCTAssertFalse(out.contains { s in stride(from: 0, to: s.points.count, by: 3).contains { (110..<150).contains(s.points[$0]) } })
    }

    func testDotsSurvive() throws {
        let dot = InkStroke(id: 1_790_000_000_000_000, tool: .pen, color: 0xFF000000, width: 4, points: [10, 20, 0.5])
        let codec = InkCodec(), drawing = codec.drawing(from: [dot])
        XCTAssertEqual(drawing.strokes.count, 1)
        XCTAssertEqual(codec.strokes(from: drawing), [dot])
    }

    // MARK: Session

    private func session(_ id: String) throws -> NoteSession { try NoteSession(id, store: store) { XCTFail("\($0)") } }
    private func note() throws -> String { try store.createPage(in: store.quickNotebook()) }

    func testDrawingIsSavedWholeAndForTheOtherApps() throws {
        let id = try note(), first = try session(id)
        first.drew(PKDrawing(strokes: [drawn()]))
        try first.close()
        XCTAssertEqual(try store.readInk(id).strokes?.count, 1)
        let point = try XCTUnwrap(session(id).drawing.strokes.first?.path.first)
        XCTAssertEqual(point.altitude, 0.9, accuracy: 0.01) // tilt, which only the PKDrawing holds
        XCTAssertEqual(point.azimuth, 0.4, accuracy: 0.01)
    }

    // MARK: Page

    private func page(_ session: NoteSession, size: CGSize) throws -> (NotePageController, UIWindow) {
        let settings = AppSettings(root.appending(path: "test-settings"))
        let page = NotePageController(session, pencilOnly: false) { [store] in AnyView($0.environment(AppModel.shared).environment(store!).environment(settings)) }
        let window = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first))
        window.frame = CGRect(origin: .zero, size: size)
        window.rootViewController = page
        window.makeKeyAndVisible()
        settle()
        return (page, window)
    }
    private func settle() { RunLoop.main.run(until: .now + 0.4) }

    func testModesDecideWhoDraws() throws {
        let s = try session(note()), (page, window) = try page(s, size: CGSize(width: 800, height: 900))
        XCTAssertEqual(page.canvas.drawingPolicy, .pencilOnly)
        XCTAssertFalse(page.canvas.hitTest(CGPoint(x: 100, y: 100), with: nil) === page.canvas, "typing: touches reach the writing")
        s.isDrawing = true
        settle()
        XCTAssertEqual(page.canvas.drawingPolicy, .anyInput)
        XCTAssertTrue(page.picker.isVisible)
        page.pencilOnly = true
        XCTAssertEqual(page.canvas.drawingPolicy, .pencilOnly)
        s.isDrawing = false
        settle()
        XCTAssertFalse(page.picker.isVisible)
        window.isHidden = true
    }

    func testPageFitsWideInkAndFollowsResizing() throws {
        let id = try note(), s = try session(id)
        s.drew(InkCodec().drawing(from: [DemoData.stroke(1, .pen, 0xFF000000, 4) { t in (900 * t, 100, 0.5) }]))
        let (page, window) = try page(s, size: CGSize(width: 1000, height: 700))
        XCTAssertEqual(page.canvas.zoomScale, 1, accuracy: 0.001)
        window.frame.size = CGSize(width: 400, height: 700) // as in Split View
        settle()
        XCTAssertLessThan(page.canvas.zoomScale, 0.5)
        XCTAssertEqual(page.canvas.contentSize.width, 400, accuracy: 1)
        XCTAssertEqual(page.canvas.drawing.strokes.count, 1)
        window.frame.size = CGSize(width: 1000, height: 700)
        settle()
        XCTAssertEqual(page.canvas.zoomScale, 1, accuracy: 0.001)
        XCTAssertEqual(s.drawing.strokes.first?.renderBounds.midY ?? 0, 100, accuracy: 3)
        window.isHidden = true
    }

    func testFirstPencilStrokeStaysAndCanBeUndone() throws {
        let s = try session(note()), (page, window) = try page(s, size: CGSize(width: 800, height: 900))
        page.picker.selectedTool = PKInkingTool(.pen, color: .black, width: 4)
        page.wrote(Array(drawn(y: 54).path))
        settle()
        XCTAssertTrue(s.isDrawing)
        XCTAssertEqual(s.drawing.strokes.count, 1)
        XCTAssertEqual(s.drawing.strokes.first?.renderBounds.midY ?? 0, 54, accuracy: 5)
        XCTAssertTrue(s.canUndo)
        s.undo()
        settle()
        XCTAssertEqual(page.canvas.drawing.strokes.count, 0)
        s.redo()
        settle()
        XCTAssertEqual(s.drawing.strokes.count, 1)
        window.isHidden = true
    }

    func testInkFollowsTheTextItIsBeside() throws {
        let id = try note(), s = try session(id)
        let first = try XCTUnwrap(s.editor.blocks.first)
        s.editor.type(first.id, "Above", cursor: 5)
        s.editor.insert(.paragraph, after: first.id, text: "Beside the ink")
        let (page, window) = try page(s, size: CGSize(width: 800, height: 900))
        s.drew(PKDrawing(strokes: [drawn(y: 54)]))
        page.showDrawing()
        s.editor.insert(.h1, after: first.id, text: "In between")
        let end = Date.now + 20
        while Date.now < end, page.canvas.drawing.strokes.first.map({ $0.renderBounds.midY < 90 }) ?? true { settle() }
        XCTAssertGreaterThan(try XCTUnwrap(page.canvas.drawing.strokes.first).renderBounds.midY, 90)
        window.isHidden = true
    }
}
