import OnespaceCore
import SwiftUI

/// What lies on the page under the ink: paper, lines of writing, and things placed freely. Sizes are fixed, as in the other apps:
/// handwriting sits beside the text, and mustn't end up next to something else on another device.
struct NoteContent: View {
    let session: NoteSession
    let grew: (CGFloat) -> Void
    @Environment(Store.self) private var store

    private struct Tops: PreferenceKey {
        static let defaultValue: [String: Double] = [:]
        static func reduce(value: inout [String: Double], nextValue: () -> [String: Double]) { value.merge(nextValue()) { a, _ in a } }
    }

    var body: some View {
        let editor = session.editor
        ZStack(alignment: .topLeading) {
            Paper(style: store.page(session.id)?.paper ?? .blank)
                .contentShape(.rect)
                .onTapGesture { editor.focusEnd() }
            VStack(alignment: .leading, spacing: 0) {
                ForEach(editor.visible) { block in
                    BlockRow(session: session, block: block)
                        .background { GeometryReader { box in Color.clear.preference(key: Tops.self, value: [block.id: box.frame(in: .named("page")).minY]) } }
                }
            }
            .padding(.top, 12)
            .frame(maxWidth: 840, alignment: .leading)
            .fixedSize(horizontal: false, vertical: true)
            .background { GeometryReader { box in Color.clear.onChange(of: box.size.height, initial: true) { _, height in grew(height) } } }
            ForEach(editor.items ?? []) { PlacedItem(session: session, item: $0) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .coordinateSpace(.named("page"))
        .onPreferenceChange(Tops.self) { tops in
            let time = Date.now // the keyboard may load before the next line gets its turn
            DispatchQueue.main.async { MainActor.assumeIsolated { session.laidOut(tops, at: time) } }
        }
        .dynamicTypeSize(.large)
    }
}

/// Lines, squares or dots, 28 points apart.
struct Paper: View {
    let style: PaperStyle
    var body: some View {
        Canvas(rendersAsynchronously: true) { context, size in
            guard style != .blank else { return }
            let step = style == .ruled ? 32.0 : 24.0
            var path = Path()
            for y in stride(from: step, to: size.height, by: step) {
                if style == .dots {
                    for x in stride(from: step, to: size.width, by: step) { path.addEllipse(in: CGRect(x: x - 1, y: y - 1, width: 2, height: 2)) }
                } else {
                    path.move(to: CGPoint(x: 0, y: y))
                    path.addLine(to: CGPoint(x: size.width, y: y))
                }
            }
            if style == .grid {
                for x in stride(from: step, to: size.width, by: step) {
                    path.move(to: CGPoint(x: x, y: 0))
                    path.addLine(to: CGPoint(x: x, y: size.height))
                }
            }
            if style == .dots { context.fill(path, with: .color(Color.muted.opacity(0.35))) } else { context.stroke(path, with: .color(Color.muted.opacity(0.18)), lineWidth: 1) }
        }
        .accessibilityHidden(true)
    }
}

struct BlockRow: View {
    let session: NoteSession
    let block: Block
    @Environment(Store.self) private var store
    @Environment(AppModel.self) private var app

    var body: some View {
        content
            .padding(.top, top).padding(.bottom, block.type == .image || block.type == .link ? 6 : 2)
            .padding(.leading, 24 + CGFloat(block.indent) * 24).padding(.trailing, 20)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
    private var top: CGFloat {
        switch block.type { case .h1: 20; case .h2: 14; case .h3: 10; case .callout, .code, .quote, .image, .link: 6; default: 2 }
    }

    @ViewBuilder private var content: some View {
        switch block.type {
        case .divider:
            HStack(spacing: 12) { ForEach(0..<3, id: \.self) { _ in Circle().fill(Color.ink.opacity(0.7)).frame(width: 6, height: 6) } }
                .frame(maxWidth: .infinity).padding(.vertical, 16).contentShape(.rect)
                .contextMenu { LineMenu(session: session, block: block) }
        case .image:
            if let url = store.storage.url(.noteImages, block.text) {
                Picture(url: url).clipShape(.rect(cornerRadius: 16)).frame(maxHeight: 900, alignment: .leading)
                    .contextMenu { LineMenu(session: session, block: block) }
                    .accessibilityLabel("Picture")
            }
        case .link:
            if let url = URL(string: block.text) {
                Link(destination: url) { Text(block.linkTitle).underline().font(.system(size: 16)).multilineTextAlignment(.leading) }.contextMenu { LineMenu(session: session, block: block) }
            }
        case .page:
            if let page = store.page(block.childPageId), page.trashedAt == nil {
                Button { app.router.push(.note(page.id)) } label: {
                    HStack(spacing: 8) {
                        Text(page.emoji)
                        Text(page.displayTitle).fontWeight(.medium).underline(color: Color.muted.opacity(0.4))
                    }.font(.system(size: 16)).padding(.vertical, 4)
                }.buttonStyle(.plain)
            }
        default:
            HStack(alignment: .top, spacing: 0) {
                marker
                BlockText(session: session, block: block).opacity(block.type == .todo && block.checked ? 0.5 : 1)
            }
            .padding(block.type == .callout ? 12 : block.type == .code ? 14 : 0)
            .background {
                if block.type == .callout {
                    Color.ink.opacity(0.08).overlay(alignment: .leading) { Color.ink.frame(width: 4) }.clipShape(.rect(cornerRadius: 16))
                } else if block.type == .code { Color(hex: 0x1E1C27).clipShape(.rect(cornerRadius: 14)) }
            }
        }
    }

    @ViewBuilder private var marker: some View {
        if block.isToggle {
            Button { session.editor.fold(block.id) } label: {
                Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).rotationEffect(.degrees(block.isClosed ? 0 : 90)).frame(width: 26, height: 24).contentShape(.rect)
            }.buttonStyle(.plain).accessibilityLabel(block.isClosed ? "Open" : "Close")
        } else {
            switch block.type {
            case .h1: Capsule().fill(Color.ink.opacity(0.3)).frame(width: 5, height: 24).padding(.top, 6).padding(.trailing, 12)
            case .bullet:
                Circle().strokeBorder(Color.ink, lineWidth: block.indent % 2 == 0 ? 4 : 1.6).frame(width: 7, height: 7).padding(.top, 9).padding(.leading, 4).padding(.trailing, 13)
            case .numbered: Text("\(session.editor.number(of: block))").font(.system(size: 16, weight: .semibold)).frame(minWidth: 24, minHeight: 24, alignment: .leading).padding(.trailing, 6)
            case .todo:
                Button { session.editor.setChecked(block.id, !block.checked) } label: {
                    Image(systemName: block.checked ? "checkmark.circle.fill" : "circle").font(.system(size: 20)).frame(width: 24, height: 24).padding(.trailing, 8).contentShape(.rect)
                }.buttonStyle(.plain).accessibilityLabel(block.text.isEmpty ? "To-do" : block.text).accessibilityValue(block.checked ? "Done" : "Not done")
            case .quote: Text("“").font(.system(size: 44, weight: .bold, design: .serif)).frame(width: 24, height: 28, alignment: .top).padding(.trailing, 10)
            case .callout: Image(systemName: "lightbulb").frame(height: 24).padding(.trailing, 10)
            default: EmptyView()
            }
        }
    }
}

/// What can be done with a whole line.
struct LineMenu: View {
    let session: NoteSession
    let block: Block
    var body: some View {
        Button("Move up", systemImage: "arrow.up") { session.editor.move(block.id, by: -1) }
        Button("Move down", systemImage: "arrow.down") { session.editor.move(block.id, by: 1) }
        if block.type != .page { Button("Delete", systemImage: "trash", role: .destructive) { session.editor.remove(block.id) } }
    }
}

/// A text box or picture that another Onespace app placed freely. Drag to move it.
struct PlacedItem: View {
    let session: NoteSession
    let item: NoteItem
    @Environment(Store.self) private var store
    @GestureState private var drag = CGSize.zero

    var body: some View {
        Group {
            if item.kind == .image {
                if let url = store.storage.url(.noteImages, item.file) { Picture(url: url, fill: true).frame(width: item.w, height: max(item.h, 1)) }
            } else { Text(item.text).font(.system(size: 16)).frame(width: item.w, alignment: .leading) }
        }
        .contentShape(.rect)
        .contextMenu { Button("Delete", systemImage: "trash", role: .destructive) { session.editor.removeItem(item.id) } }
        .offset(x: item.x + drag.width, y: item.y + drag.height)
        .gesture(DragGesture(coordinateSpace: .named("page")).updating($drag) { value, state, _ in state = value.translation }.onEnded { value in
            var moved = item
            moved.x = max(0, item.x + value.translation.width)
            moved.y = max(0, item.y + value.translation.height)
            session.editor.setItem(moved)
        })
    }
}
