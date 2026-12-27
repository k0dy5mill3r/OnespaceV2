import XCTest

/// Notes, with real touches.
final class NoteUITests: XCTestCase {
    private let app = XCUIApplication()
    /// What the demo note starts with.
    private let strokes = 7

    override func setUp() { continueAfterFailure = false }
    override func tearDown() { XCUIDevice.shared.orientation = .portrait }

    private func open(_ what: String, _ more: String...) {
        app.launchArguments = ["-demo", "-open", what] + more
        app.launch()
        XCTAssertTrue(canvas(strokes).waitForExistence(timeout: 20), app.debugDescription)
    }
    private func canvas(_ count: Int) -> XCUIElement { app.descendants(matching: .any).matching(identifier: "canvas-\(count)").firstMatch }
    private func drag(_ canvas: XCUIElement, _ from: CGVector, _ to: CGVector) {
        canvas.coordinate(withNormalizedOffset: from).press(forDuration: 0.05, thenDragTo: canvas.coordinate(withNormalizedOffset: to))
    }

    func testFingerDrawsAndUndoes() {
        open("draw")
        drag(canvas(strokes), CGVector(dx: 0.3, dy: 0.2), CGVector(dx: 0.7, dy: 0.3))
        XCTAssertTrue(canvas(strokes + 1).waitForExistence(timeout: 5), app.debugDescription)
        app.buttons["Undo"].firstMatch.tap()
        XCTAssertTrue(canvas(strokes).waitForExistence(timeout: 5))
        app.buttons["Redo"].firstMatch.tap()
        XCTAssertTrue(canvas(strokes + 1).waitForExistence(timeout: 5))
    }

    func testPencilWritesAcrossTextWithoutChoosingToDraw() {
        open("note", "-fingers-are-pencils")
        drag(canvas(strokes), CGVector(dx: 0.2, dy: 0.05), CGVector(dx: 0.6, dy: 0.3))
        XCTAssertTrue(canvas(strokes + 1).waitForExistence(timeout: 5), app.debugDescription)
        XCTAssertTrue(app.buttons["Done"].waitForExistence(timeout: 5), "goes on drawing")
    }

    func testWays() {
        continueAfterFailure = true
        for way in ["a", "b", "c"] {
            open("note", "-fingers-are-pencils", "-way-" + way)
            let before = canvas(strokes).frame
            drag(canvas(strokes), CGVector(dx: 0.2, dy: 0.05), CGVector(dx: 0.6, dy: 0.3))
            let drew = canvas(strokes + 1).waitForExistence(timeout: 8)
            let now = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'canvas-'")).firstMatch
            XCTFail("PENCIL \(way) drew=\(drew) canvas=\(before) \(now.identifier) \(now.label)")
        }
    }

    func testFingerScrollsAndTypesWhileNotDrawing() {
        open("note")
        drag(canvas(strokes), CGVector(dx: 0.5, dy: 0.5), CGVector(dx: 0.5, dy: 0.4))
        XCTAssertTrue(canvas(strokes).exists)
        let line = app.textViews.matching(NSPredicate(format: "value CONTAINS 'Warm white'")).firstMatch
        XCTAssertTrue(line.waitForExistence(timeout: 5), app.debugDescription)
        line.tap()
        line.typeText("\nLinen for the walls")
        XCTAssertTrue(app.textViews.matching(NSPredicate(format: "value CONTAINS 'Linen for the walls'")).firstMatch.waitForExistence(timeout: 5))
    }

    func testNoteStaysOpenWhenTurned() {
        open("draw")
        drag(canvas(strokes), CGVector(dx: 0.3, dy: 0.2), CGVector(dx: 0.7, dy: 0.3))
        XCTAssertTrue(canvas(strokes + 1).waitForExistence(timeout: 5))
        for way in [UIDeviceOrientation.landscapeLeft, .portrait] {
            XCUIDevice.shared.orientation = way
            XCTAssertTrue(canvas(strokes + 1).waitForExistence(timeout: 5))
            XCTAssertTrue(app.buttons["Done"].waitForExistence(timeout: 5), "still drawing")
        }
    }
}
