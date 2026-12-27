import PencilKit
import UIKit.UIGestureRecognizerSubclass

/// Catches the stroke a Pencil makes across the writing while typing. PencilKit's own gesture belongs to a view inside the canvas, so it
/// never sees touches on the text, and hit testing can't tell a Pencil from a finger yet. From the next stroke on, PencilKit draws.
final class FirstStroke: UIGestureRecognizer {
    /// In the page's own points, without a size: that's up to the tool.
    private(set) var points: [PKStrokePoint] = []
    private weak var page: UIView?
    private weak var canvas: PKCanvasView?
    private var pencil: UITouch?
    private var start: TimeInterval = 0

    init(on page: UIView, in canvas: PKCanvasView, target: Any, action: Selector) {
        (self.page, self.canvas) = (page, canvas)
        super.init(target: target, action: action)
        allowedTouchTypes = [NSNumber(value: UITouch.TouchType.pencil.rawValue)]
        #if DEBUG
        if DemoData.fingersArePencils { allowedTouchTypes.append(NSNumber(value: UITouch.TouchType.direct.rawValue)) }
        #endif
    }

    override func reset() {
        super.reset()
        (points, pencil) = ([], nil)
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        let drawn = canvas?.drawingGestureRecognizer.view // PencilKit gets these touches itself
        for touch in touches {
            if pencil == nil, let page, let hit = touch.view, hit.isDescendant(of: page), drawn.map({ !hit.isDescendant(of: $0) }) ?? true {
                (pencil, start) = (touch, touch.timestamp)
                add(touch, event)
                state = .began // at once: neither scrolling nor the text gets this touch
            } else { ignore(touch, for: event) }
        }
    }
    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let pencil, touches.contains(pencil) else { return }
        add(pencil, event)
        state = .changed
    }
    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let pencil, touches.contains(pencil) else { return }
        add(pencil, event)
        state = .ended
    }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
        if let pencil, touches.contains(pencil) { state = .cancelled }
    }

    private func add(_ touch: UITouch, _ event: UIEvent) {
        guard let page else { return }
        for t in event.coalescedTouches(for: touch) ?? [touch] {
            points.append(PKStrokePoint(location: t.preciseLocation(in: page), timeOffset: t.timestamp - start, size: .zero, opacity: 1,
                                        force: t.force > 0 ? t.force : 1, azimuth: t.azimuthAngle(in: page), altitude: t.type == .pencil ? t.altitudeAngle : .pi / 2))
        }
    }
}

/// A drawing, as the undo manager holds one.
final class DrawingStep: NSObject {
    let drawing: PKDrawing
    init(_ drawing: PKDrawing) { self.drawing = drawing }
}
