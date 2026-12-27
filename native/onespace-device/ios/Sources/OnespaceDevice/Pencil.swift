import UIKit
import WebKit

/// Apple Pencil on a note. Scribble would turn strokes near the note's text fields into typing, so it waits while a note is open,
/// as Apple advises for drawing over text. Double tap and squeeze do what's chosen in Settings → Apple Pencil.
final class Pencil: NSObject, UIScribbleInteractionDelegate, UIPencilInteractionDelegate {
    /// A note is open, and the Pencil writes on it.
    var writes = false
    var onAction: (String) -> Void = { _ in }

    func attach(to webView: WKWebView) {
        // The web view's text input is a private view inside it, and Scribble asks the view it writes in.
        let content = webView.scrollView.subviews.filter { $0 is UITextInput || NSStringFromClass(type(of: $0)).hasPrefix("WKContentView") }
        for view in [webView] + content { view.addInteraction(UIScribbleInteraction(delegate: self)) }
        let pencil = UIPencilInteraction()
        pencil.delegate = self
        webView.addInteraction(pencil)
    }

    func scribbleInteraction(_ interaction: UIScribbleInteraction, shouldBeginAt location: CGPoint) -> Bool { !writes }

    func pencilInteractionDidTap(_ interaction: UIPencilInteraction) { act(UIPencilInteraction.preferredTapAction) }

    @available(iOS 17.5, *)
    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveSqueeze squeeze: UIPencilInteraction.Squeeze) {
        if squeeze.phase == .ended { act(UIPencilInteraction.preferredSqueezeAction) }
    }

    private func act(_ action: UIPencilPreferredAction) {
        guard writes else { return }
        switch action {
        case .ignore: break
        case .switchEraser: onAction("eraser")
        case .switchPrevious: onAction("previous")
        default:
            // The system runs a shortcut itself. What's left are kinds of palettes.
            if #available(iOS 17.5, *), action == .runSystemShortcut { return }
            onAction("tools")
        }
    }
}
