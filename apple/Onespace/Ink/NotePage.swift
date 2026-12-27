import OnespaceCore
import PencilKit
import SwiftUI

/// A note's page: the writing, with one PKCanvasView over all of it. The canvas scrolls and zooms both.
struct NotePage: UIViewControllerRepresentable {
    let session: NoteSession
    let pencilOnly: Bool
    /// What the hosted writing needs from around it.
    let environment: (NoteContent) -> AnyView

    func makeUIViewController(context: Context) -> NotePageController { NotePageController(session, pencilOnly: pencilOnly, content: environment) }
    func updateUIViewController(_ page: NotePageController, context: Context) { page.pencilOnly = pencilOnly }
    static func dismantleUIViewController(_ page: NotePageController, coordinator: ()) { page.putAway() }
}

/// The canvas. While typing, touches go to the writing beneath it.
final class NoteCanvas: PKCanvasView {
    /// PencilKit records its steps here, apart from the undo of text fields.
    let steps = UndoManager()
    override var undoManager: UndoManager? { steps }
    weak var writing: UIView?
    var isTyping = true

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        if isTyping, let writing, let hit = writing.hitTest(convert(point, to: writing), with: event) { return hit }
        return super.hitTest(point, with: event)
    }
}

final class NotePageController: UIViewController, PKCanvasViewDelegate, PKToolPickerObserver, UIPencilInteractionDelegate {
    let session: NoteSession
    let canvas = NoteCanvas()
    let picker = PKToolPicker()
    var pencilOnly: Bool { didSet { if pencilOnly != oldValue { modeChanged() } } }
    private let writing: UIHostingController<AnyView>
    private var textHeight: CGFloat = 0
    private var width: CGFloat = 0
    /// Set while the drawing is put on the canvas from code, which isn't something the person drew.
    private var isShowing = false
    /// The tool before the last switch by a double tap.
    private var lastTool: PKTool?
    private var stepWatchers: [NSObjectProtocol] = []

    init(_ session: NoteSession, pencilOnly: Bool, content: (NoteContent) -> AnyView) {
        (self.session, self.pencilOnly) = (session, pencilOnly)
        var report: ((CGFloat) -> Void)?
        writing = UIHostingController(rootView: content(NoteContent(session: session) { report?($0) }))
        super.init(nibName: nil, bundle: nil)
        // After this pass: the page's size can't change while SwiftUI is laying it out.
        report = { [weak self] height in DispatchQueue.main.async { self?.textGrew(to: height) } }
        session.page = self
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        canvas.backgroundColor = .clear
        canvas.isOpaque = false
        canvas.delegate = self
        canvas.alwaysBounceVertical = true
        canvas.keyboardDismissMode = .interactive
        canvas.contentInsetAdjustmentBehavior = .always
        view.addSubview(canvas)

        // Under the ink, inside the scrolling: PencilKit draws above whatever lies at the bottom.
        addChild(writing)
        writing.view.backgroundColor = .clear
        writing.safeAreaRegions = []
        canvas.insertSubview(writing.view, at: 0)
        writing.didMove(toParent: self)
        canvas.writing = writing.view

        canvas.addGestureRecognizer(firstStroke)
        canvas.addInteraction(pencil)
        for name in [Notification.Name.NSUndoManagerDidCloseUndoGroup, .NSUndoManagerDidUndoChange, .NSUndoManagerDidRedoChange] {
            stepWatchers.append(NotificationCenter.default.addObserver(forName: name, object: canvas.steps, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self.map { $0.session.inkStepsChanged($0.canvas.steps) } }
            })
        }
        picker.stateAutosaveName = "onespace.notes"
        picker.showsDrawingPolicyControls = false // Onespace's own switch, in the note's menu, does this
        picker.addObserver(canvas)
        picker.addObserver(self)
        canvas.tool = picker.selectedTool
        showDrawing()
        modeChanged()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        canvas.frame = view.bounds
        if view.bounds.width != width {
            // Turned, or resized in Split View or Stage Manager. Text wraps anew then, which mustn't drag ink along.
            session.editor.forgetLayout()
            let wasFitted = width == 0 || canvas.zoomScale <= canvas.minimumZoomScale + 0.001
            let top = canvas.contentSize.height > 0 ? (canvas.contentOffset.y + canvas.adjustedContentInset.top) / canvas.zoomScale : 0
            width = view.bounds.width
            fit(reset: wasFitted)
            // The same lines stay at the top.
            canvas.contentOffset.y = max(0, top * canvas.zoomScale) - canvas.adjustedContentInset.top
        } else { fit() }
    }
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        modeChanged() // the canvas can only show the tools once it's in a window
    }

    /// Called when SwiftUI is done with this page. The session lives on.
    func putAway() {
        picker.setVisible(false, forFirstResponder: canvas)
        picker.removeObserver(self)
        picker.removeObserver(canvas)
        canvas.resignFirstResponder()
        canvas.delegate = nil
        stepWatchers.forEach(NotificationCenter.default.removeObserver)
    }

    // MARK: Size

    /// In the page's own points. As wide as the window, or as the widest ink: then the whole page is made smaller to fit, and lines of
    /// text keep the place the ink beside them expects.
    private var pageSize: CGSize {
        let ink = session.drawing.bounds, items = session.editor.items ?? []
        let right = max(ink.isNull ? 0 : ink.maxX, items.map { CGFloat($0.x + $0.w) }.max() ?? 0)
        let bottom = max(textHeight, ink.isNull ? 0 : ink.maxY, items.map { CGFloat($0.y + max($0.h, 48)) }.max() ?? 0)
        let pageWidth = max(width, right > width ? right + 24 : 0)
        let visible = view.bounds.height * pageWidth / max(width, 1)
        // Always room to go on writing below.
        return CGSize(width: pageWidth, height: max(visible, bottom + visible * 0.5))
    }

    private func textGrew(to height: CGFloat) {
        textHeight = height
        fit()
    }

    /// Lays out the page for the current size and zoom.
    private func fit(reset: Bool = false) {
        guard width > 0 else { return }
        let size = pageSize, smallest = min(1, width / size.width)
        let wasFitted = reset || abs(canvas.zoomScale - canvas.minimumZoomScale) < 0.001
        canvas.minimumZoomScale = smallest
        canvas.maximumZoomScale = 4
        if wasFitted && canvas.zoomScale != smallest { canvas.zoomScale = smallest }
        place(size)
    }
    private func place(_ size: CGSize) {
        let zoom = canvas.zoomScale, scaled = CGSize(width: size.width * zoom, height: size.height * zoom)
        // Not a frame: the hosted view keeps its unscaled size, so zooming never lays text out again.
        writing.view.bounds = CGRect(origin: .zero, size: size)
        writing.view.transform = CGAffineTransform(scaleX: zoom, y: zoom)
        writing.view.center = CGPoint(x: scaled.width / 2, y: scaled.height / 2)
        if canvas.contentSize != scaled { canvas.contentSize = scaled }
    }
    func scrollViewDidZoom(_ scrollView: UIScrollView) { place(pageSize) }

    /// Keeps the cursor above the keyboard while typing.
    func reveal(_ rect: CGRect, in view: UIView) { canvas.scrollRectToVisible(view.convert(rect, to: canvas).insetBy(dx: 0, dy: -24), animated: true) }

    // MARK: Drawing

    func showDrawing() {
        isShowing = true
        canvas.drawing = session.drawing
        isShowing = false
        countForTests()
        canvas.steps.removeAllActions() // earlier steps hold strokes in their old places
        session.inkStepsChanged(canvas.steps)
        fit()
    }

    func modeChanged() {
        guard isViewLoaded else { return }
        let drawing = session.isDrawing && session.canDraw
        canvas.isTyping = !drawing
        writing.view.isUserInteractionEnabled = !drawing
        firstStroke.isEnabled = session.canDraw && !drawing
        canvas.drawingPolicy = drawing && !pencilOnly ? .anyInput : .pencilOnly
        if #available(iOS 18.0, *) { canvas.isDrawingEnabled = session.canDraw } else { canvas.drawingGestureRecognizer.isEnabled = session.canDraw }
        // With fingers drawing, two of them scroll.
        guard view.window != nil else { return }
        picker.setVisible(drawing, forFirstResponder: canvas)
        if drawing { canvas.becomeFirstResponder() } else if canvas.isFirstResponder { canvas.resignFirstResponder() }
        avoidPicker()
    }

    func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) {
        guard !isShowing else { return }
        session.drew(canvasView.drawing)
        countForTests()
        session.inkStepsChanged(canvas.steps)
        fit()
    }
    /// UI tests can't see ink, only names.
    private func countForTests() {
        #if DEBUG
        if DemoData.isWanted { canvas.accessibilityIdentifier = "canvas-\(canvas.drawing.strokes.count)" }
        #endif
    }
    func canvasViewDidEndUsingTool(_ canvasView: PKCanvasView) {
        // Someone wrote with the Pencil beside the writing while typing: go on drawing, with the tools at hand.
        if !session.isDrawing { DispatchQueue.main.async { self.session.isDrawing = true } }
    }

    // MARK: The Pencil's first stroke while typing

    private lazy var firstStroke = FirstStroke(on: writing.view, in: canvas, target: self, action: #selector(firstStrokeChanged))
    private lazy var preview: CAShapeLayer = {
        let line = CAShapeLayer()
        (line.fillColor, line.lineCap, line.lineJoin) = (nil, .round, .round)
        return line
    }()

    @objc private func firstStrokeChanged() {
        let tool = picker.selectedTool as? PKInkingTool
        switch firstStroke.state {
        case .began, .changed:
            guard let tool, let first = firstStroke.points.first else { return }
            let path = UIBezierPath()
            path.move(to: first.location)
            firstStroke.points.forEach { path.addLine(to: $0.location) }
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            if preview.superlayer == nil { writing.view.layer.addSublayer(preview) }
            preview.strokeColor = PKInkingTool.convertColor(tool.color, from: .light, to: traitCollection.userInterfaceStyle).cgColor
            preview.opacity = tool.inkType == .marker ? 0.5 : 1
            preview.lineWidth = tool.width
            preview.path = path.cgPath
            CATransaction.commit()
        case .ended:
            preview.removeFromSuperlayer()
            wrote(firstStroke.points)
        default: preview.removeFromSuperlayer()
        }
    }

    /// Adds the stroke and goes on drawing. With the eraser or the lasso chosen it only brings up the tools.
    func wrote(_ stroke: [PKStrokePoint]) {
        if let tool = picker.selectedTool as? PKInkingTool, var last = stroke.last {
            var points = stroke.map { p in
                // An ordinary press is a force of 1, and a pressure of a half.
                let width = tool.inkType == .marker ? tool.width : InkStroke.width(tool.width, atPressure: p.force / 2)
                last = PKStrokePoint(location: p.location, timeOffset: p.timeOffset, size: CGSize(width: width, height: width), opacity: 1, force: p.force, azimuth: p.azimuth, altitude: p.altitude)
                return last
            }
            if points.count == 1 { // a dot: PencilKit draws a path only from one point to another
                points.append(PKStrokePoint(location: CGPoint(x: last.location.x + 0.1, y: last.location.y), timeOffset: 0.008, size: last.size, opacity: 1, force: last.force, azimuth: last.azimuth, altitude: last.altitude))
            }
            let new = PKStroke(ink: PKInk(tool.inkType, color: tool.color), path: PKStrokePath(controlPoints: points, creationDate: .now))
            put(DrawingStep(PKDrawing(strokes: canvas.drawing.strokes + [new])))
        }
        session.isDrawing = true
    }
    @objc private func put(_ step: DrawingStep) {
        canvas.steps.registerUndo(withTarget: self, selector: #selector(put), object: DrawingStep(canvas.drawing))
        isShowing = true
        canvas.drawing = step.drawing
        isShowing = false
        session.drew(step.drawing)
        countForTests()
        fit()
    }

    // MARK: Tool picker

    func toolPickerFramesObscuredDidChange(_ toolPicker: PKToolPicker) { avoidPicker() }
    func toolPickerVisibilityDidChange(_ toolPicker: PKToolPicker) { avoidPicker() }

    /// On an iPhone or in a narrow window the picker docks at the bottom, so the page can scroll out from under it. On an iPad it floats.
    private func avoidPicker() {
        let covered = picker.frameObscured(in: view)
        let bottom = covered.isNull || !session.isDrawing ? 0 : max(0, view.bounds.maxY - covered.minY - view.safeAreaInsets.bottom)
        canvas.contentInset.bottom = bottom
        canvas.verticalScrollIndicatorInsets.bottom = bottom
    }

    // MARK: Apple Pencil double tap and squeeze

    private lazy var pencil: UIPencilInteraction = {
        let i = UIPencilInteraction()
        i.delegate = self
        return i
    }()

    /// While the tool picker shows, PencilKit does what's chosen in Settings → Apple Pencil by itself. This does the same while it doesn't.
    private func perform(_ action: UIPencilPreferredAction) {
        guard session.canDraw, !picker.isVisible else { return }
        switch action {
        case .switchEraser: choose(picker.selectedTool is PKEraserTool ? lastTool ?? PKInkingTool(.pen, color: .black) : PKEraserTool(.vector))
        case .switchPrevious: if let lastTool { choose(lastTool) }
        case .ignore: break
        default:
            if #available(iOS 17.5, *), action == .runSystemShortcut { return }
            // The palette, the ink's attributes, the contextual palette: they're all in the picker.
            if session.isDrawing { modeChanged() } else { session.isDrawing = true }
        }
    }
    private func choose(_ tool: PKTool) {
        lastTool = picker.selectedTool
        picker.selectedTool = tool
        canvas.tool = tool
    }

    func pencilInteractionDidTap(_ interaction: UIPencilInteraction) { perform(UIPencilInteraction.preferredTapAction) }
    @available(iOS 17.5, *)
    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveTap tap: UIPencilInteraction.Tap) { perform(UIPencilInteraction.preferredTapAction) }
    @available(iOS 17.5, *)
    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveSqueeze squeeze: UIPencilInteraction.Squeeze) {
        if squeeze.phase == .ended { perform(UIPencilInteraction.preferredSqueezeAction) }
    }
}
