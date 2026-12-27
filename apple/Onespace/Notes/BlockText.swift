import OnespaceCore
import SwiftUI

/// One line's text. A UITextView, because Enter, Backspace at the start and pasting several lines all mean something here.
struct BlockText: UIViewRepresentable {
    let session: NoteSession
    let block: Block

    func makeUIView(context: Context) -> LineTextView {
        let view = LineTextView()
        view.delegate = context.coordinator
        view.isScrollEnabled = false
        view.backgroundColor = .clear
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.adjustsFontForContentSizeCategory = false
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        // The Pencil draws. Without this it would write into the text instead.
        view.addInteraction(UIScribbleInteraction(delegate: context.coordinator))
        return view
    }

    func updateUIView(_ view: LineTextView, context: Context) {
        let coordinator = context.coordinator, editor = session.editor
        (coordinator.session, coordinator.block) = (session, block)
        let id = block.id
        view.onBackspace = { [weak editor] in editor?.backspace(id) ?? false }
        view.onPaste = { [weak editor] in editor?.paste(id, range: $0, $1) ?? false }
        view.onIndent = { [weak editor] in editor?.indent(id, by: $0) }
        view.isCode = block.type == .code

        let look = Look(block)
        // Never while an input method is still composing a word.
        if view.markedTextRange == nil, view.text != block.text || view.look != look {
            let cursor = view.selectedRange
            view.look = look
            view.attributedText = NSAttributedString(string: block.text, attributes: look.attributes)
            view.selectedRange = NSRange(location: min(cursor.location, block.text.utf16.count), length: 0)
        }
        view.typingAttributes = look.attributes
        if view.tintColor != look.tint { view.tintColor = look.tint }
        view.accessibilityLabel = block.text.isEmpty ? "Empty line" : nil

        if let focus = editor.focus, focus.id == id {
            DispatchQueue.main.async {
                guard editor.focus == focus, view.window != nil else { return }
                editor.focus = nil
                view.becomeFirstResponder()
                view.selectedRange = NSRange(location: min(focus.cursor, view.text.utf16.count), length: 0)
            }
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView view: LineTextView, context: Context) -> CGSize? {
        let width = proposal.width.map { $0.isFinite ? $0 : 800 } ?? 800
        return CGSize(width: width, height: max(Look(block).line, view.sizeThatFits(CGSize(width: max(width, 1), height: .greatestFiniteMagnitude)).height))
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    final class Coordinator: NSObject, UITextViewDelegate, UIScribbleInteractionDelegate {
        var session: NoteSession?
        var block: Block?

        func textViewDidChange(_ view: UITextView) {
            guard let session, let block, view.markedTextRange == nil else { return }
            session.editor.type(block.id, view.text, cursor: view.selectedRange.location)
            reveal(view)
        }
        func textViewDidBeginEditing(_ view: UITextView) {
            session?.active = block?.id
            reveal(view)
        }
        func textViewDidEndEditing(_ view: UITextView) {
            // Moving to the next line ends one and begins another.
            if session?.active == block?.id { session?.active = nil }
        }
        func scribbleInteraction(_ interaction: UIScribbleInteraction, shouldBeginAt location: CGPoint) -> Bool { false }

        private func reveal(_ view: UITextView) {
            DispatchQueue.main.async { [weak self, weak view] in
                guard let view, view.isFirstResponder, let end = view.selectedTextRange?.end else { return }
                self?.session?.page?.reveal(view.caretRect(for: end), in: view)
            }
        }
    }
}

final class LineTextView: UITextView {
    var onBackspace: () -> Bool = { false }
    var onPaste: (Range<Int>, String) -> Bool = { _, _ in false }
    var onIndent: (Int) -> Void = { _ in }
    var isCode = false
    var look: Look?

    /// The note's own undo covers typing.
    override var undoManager: UndoManager? { nil }

    override func deleteBackward() {
        if selectedRange == NSRange(location: 0, length: 0), onBackspace() { return }
        super.deleteBackward()
    }
    override func paste(_ sender: Any?) {
        if let text = UIPasteboard.general.string, onPaste(selectedRange.location..<(selectedRange.location + selectedRange.length), text) { return }
        super.paste(sender)
    }
    override var keyCommands: [UIKeyCommand]? {
        let keys = [UIKeyCommand(input: "\t", modifierFlags: [], action: #selector(deeper)), UIKeyCommand(input: "\t", modifierFlags: .shift, action: #selector(shallower))]
        keys.forEach { $0.wantsPriorityOverSystemBehavior = true }
        return keys
    }
    @objc private func deeper() { if isCode { insertText("  ") } else { onIndent(1) } }
    @objc private func shallower() { onIndent(-1) }
}

/// How a kind of line looks. Sizes match the other apps'.
struct Look: Equatable {
    let size: CGFloat, line: CGFloat, weight: UIFont.Weight, design: UIFontDescriptor.SystemDesign, italic: Bool, struck: Bool, onDark: Bool

    init(_ b: Block) {
        (size, line, weight) = switch b.type {
        case .h1: (28, 36, .semibold)
        case .h2: (24, 32, .semibold)
        case .h3: (22, 28, .semibold)
        case .quote: (19, 28, .regular)
        case .code: (14, 22, .regular)
        default: (16, 24, .regular)
        }
        design = b.type == .quote ? .serif : b.type == .code ? .monospaced : .default
        italic = b.type == .quote
        struck = b.type == .todo && b.checked
        onDark = b.type == .code
    }

    private var font: UIFont {
        var d = UIFont.systemFont(ofSize: size, weight: weight).fontDescriptor
        d = d.withDesign(design) ?? d
        if italic { d = d.withSymbolicTraits(.traitItalic) ?? d }
        return UIFont(descriptor: d, size: size)
    }
    var color: UIColor { onDark ? UIColor(red: 0.91, green: 0.9, blue: 0.95, alpha: 1) : UIColor(Color.ink) }
    var tint: UIColor { onDark ? .white : UIColor(Color.accentColor) }
    var attributes: [NSAttributedString.Key: Any] {
        let font = font, style = NSMutableParagraphStyle()
        (style.minimumLineHeight, style.maximumLineHeight) = (line, line)
        // Within a taller line, text sits in the middle instead of at the bottom.
        var a: [NSAttributedString.Key: Any] = [.font: font, .paragraphStyle: style, .foregroundColor: color, .baselineOffset: (line - font.lineHeight) / 4]
        if struck { a[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
        return a
    }
}
