import OnespaceCore
import PencilKit
import SwiftUI

/// An open note: its writing (`NoteEditor`) and its drawing. It outlives the views, so turning the device or resizing the window loses nothing.
@MainActor @Observable
final class NoteSession: Identifiable {
    let id: String
    let editor: NoteEditor
    /// False when the stored ink can't be read. It's kept as it is, and can't be drawn over.
    let canDraw: Bool
    /// Finger drawing and the tool picker are on. A Pencil writes either way.
    var isDrawing = false { didSet { if isDrawing != oldValue { page?.modeChanged() } } }
    /// The line being typed in.
    var active: String?
    private(set) var canUndoInk = false
    private(set) var canRedoInk = false

    /// Kept current by the canvas on screen.
    @ObservationIgnored private(set) var drawing: PKDrawing
    @ObservationIgnored weak var page: NotePageController?
    @ObservationIgnored private let store: Store
    @ObservationIgnored private let codec = InkCodec()
    @ObservationIgnored private let onProblem: (Error) -> Void
    @ObservationIgnored private var isSaved = true
    @ObservationIgnored private var saving: Task<Void, Never>?

    init(_ id: String, store: Store, onProblem: @escaping (Error) -> Void) throws {
        (self.id, self.store, self.onProblem) = (id, store, onProblem)
        editor = try NoteEditor(id, in: store)
        editor.onProblem = onProblem
        let ink = try store.readInk(id)
        canDraw = ink.strokes != nil
        if let data = ink.drawing, let own = try? PKDrawing(data: data) { drawing = own } else { drawing = codec.drawing(from: ink.strokes ?? []) }
    }

    // MARK: Ink

    func drew(_ next: PKDrawing) {
        guard canDraw else { return }
        drawing = next
        isSaved = false
        saving?.cancel()
        saving = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(700))
            guard !Task.isCancelled, let self else { return }
            do { try saveInk() } catch { onProblem(error) }
        }
    }
    private func saveInk() throws {
        saving?.cancel()
        guard !isSaved else { return }
        try store.saveInk(id, strokes: codec.strokes(from: drawing), drawing: drawing.dataRepresentation())
        isSaved = true
    }
    func inkStepsChanged(_ steps: UndoManager) { (canUndoInk, canRedoInk) = (steps.canUndo, steps.canRedo) }

    /// Where each line of text is now. Ink beside text that an edit moved goes along.
    func laidOut(_ tops: [String: Double], at time: Date) {
        guard let shift = editor.laidOut(tops, at: time), canDraw, !drawing.strokes.isEmpty else { return }
        var moved = false
        let strokes = drawing.strokes.map { stroke in
            let dy = shift(stroke.renderBounds.midY)
            guard dy != 0 else { return stroke }
            moved = true
            var stroke = stroke
            stroke.transform = stroke.transform.concatenating(CGAffineTransform(translationX: 0, y: dy))
            return stroke
        }
        guard moved else { return }
        drew(PKDrawing(strokes: strokes))
        page?.showDrawing()
    }

    // MARK: Both

    /// Steps back in what's being done: the drawing while drawing, else the writing.
    var canUndo: Bool { isDrawing ? canUndoInk : editor.canUndo }
    var canRedo: Bool { isDrawing ? canRedoInk : editor.canRedo }
    func undo() { if isDrawing { page?.canvas.steps.undo() } else { editor.undo() } }
    func redo() { if isDrawing { page?.canvas.steps.redo() } else { editor.redo() } }

    func save() throws {
        try saveInk()
        try editor.flush()
    }
    func close() throws {
        try saveInk()
        try editor.close()
    }
}
