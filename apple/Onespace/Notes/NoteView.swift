import OnespaceCore
import PhotosUI
import SwiftUI

/// A note: its title, the page, and the tools for what you're doing.
struct NoteView: View {
    let id: String
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(AppSettings.self) private var settings
    @Environment(\.horizontalSizeClass) private var width
    @State private var session: NoteSession?

    var body: some View {
        Group {
            if let page = store.page(id), page.trashedAt == nil {
                VStack(spacing: 0) {
                    NoteTitle(page: page) { session?.editor.focusEnd() }
                    if let session {
                        NotePage(session: session, pencilOnly: settings.pencilOnly) { content in
                            AnyView(content.environment(app).environment(store).environment(settings))
                        }
                        .id(ObjectIdentifier(session))
                        .ignoresSafeArea(.container, edges: .bottom)
                        .overlay(alignment: .top) { if !session.canDraw { UnreadableInk() } }
                        .overlay(alignment: .bottomTrailing) { if width == .compact, !session.isDrawing, session.active == nil, session.canDraw { DrawButton(session: session) } }
                        .safeAreaInset(edge: .bottom, spacing: 0) { if session.active != nil && !session.isDrawing { WritingBar(session: session) } }
                    } else { Spacer() }
                }
                .toolbar { if let session { NoteToolbar(page: page, session: session, settings: settings, compact: width == .compact) } }
            } else { ContentUnavailableView("This note is gone", systemImage: "doc", description: Text("It may be in the trash.")) }
        }
        .background(Color.canvas)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(width == .compact ? .hidden : .automatic, for: .tabBar)
        // Also on coming back from a note inside this one, which closed it.
        .onAppear { session = app.session(for: id) }
        .onDisappear { app.saveOpenNote() }
    }
}

private struct UnreadableInk: View {
    var body: some View {
        Text("This note has handwriting this version can't show. It's kept as it is.")
            .font(.subheadline).foregroundStyle(Color.muted).padding(12).background(Color.card, in: .rect(cornerRadius: 16)).padding()
    }
}

/// Where the thumb is, on a phone.
private struct DrawButton: View {
    let session: NoteSession
    var body: some View {
        Button { session.isDrawing = true } label: {
            Image(systemName: "pencil.tip").font(.title2).frame(width: 56, height: 56).background(Color.primarySoft, in: .rect(cornerRadius: 18)).foregroundStyle(Color.onPrimarySoft)
        }
        .shadow(color: .black.opacity(0.18), radius: 8, y: 3)
        .padding(20)
        .accessibilityLabel("Draw")
    }
}

private struct NoteTitle: View {
    let page: Page
    let next: () -> Void
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @State private var title = ""
    @FocusState private var isTyping: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            let path = store.tree.path(page.id).dropLast()
            if !path.isEmpty { Text(path.map(\.displayTitle).joined(separator: " › ")).font(.footnote).foregroundStyle(Color.muted).lineLimit(1).truncationMode(.head) }
            HStack(spacing: 10) {
                Button { app.router.sheet = .look(page) } label: { Text(page.emoji).font(.title2).frame(minWidth: 36, minHeight: 44) }.buttonStyle(.plain).accessibilityLabel("Change icon and color")
                TextField("Untitled", text: $title).font(.title2.weight(.semibold)).focused($isTyping).submitLabel(.next).onSubmit { save(); next() }
            }
        }
        .padding(.leading, 20).padding(.trailing, 20).padding(.bottom, 4)
        .onAppear { title = page.title }
        .onChange(of: page.title) { if !isTyping { title = page.title } }
        .onChange(of: isTyping) { if !isTyping { save() } }
        .onDisappear(perform: save)
    }
    private func save() { if let now = store.page(page.id), title != now.title { app.run { try store.rename(now, to: title) } } }
}

private struct NoteToolbar: ToolbarContent {
    let page: Page
    let session: NoteSession
    let settings: AppSettings
    let compact: Bool
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store

    var body: some ToolbarContent {
        ToolbarItemGroup(placement: .topBarTrailing) {
            Button("Undo", systemImage: "arrow.uturn.backward") { session.undo() }.disabled(!session.canUndo).keyboardShortcut("z")
            Button("Redo", systemImage: "arrow.uturn.forward") { session.redo() }.disabled(!session.canRedo).keyboardShortcut("z", modifiers: [.command, .shift])
            if session.canDraw && (!compact || session.isDrawing) {
                Button(session.isDrawing ? "Done" : "Draw", systemImage: session.isDrawing ? "checkmark.circle.fill" : "pencil.tip.crop.circle") { session.isDrawing.toggle() }
                    .keyboardShortcut("d")
            }
            Menu {
                if UIDevice.current.userInterfaceIdiom == .pad {
                    Toggle("Only draw with Apple Pencil", systemImage: "hand.draw", isOn: Binding { settings.pencilOnly } set: { settings.pencilOnly = $0 })
                }
                Picker("Paper", systemImage: "doc.plaintext", selection: Binding { page.paper } set: { paper in app.run { try store.setPaper(page, paper) } }) {
                    ForEach(PaperStyle.allCases) { Text($0.label).tag($0) }
                }.pickerStyle(.menu)
                Divider()
                if page.projectId == nil {
                    Button("New page inside", systemImage: "doc.badge.plus") {
                        guard let id = app.run({ try store.createPage(in: page.id, linked: false) }) else { return }
                        session.editor.insert(.page, after: session.active, child: id)
                        app.router.push(.note(id))
                    }
                    PageActions(page: page)
                }
            } label: { Label("More", systemImage: "ellipsis.circle") }
        }
    }
}

/// Above the keyboard: what the line is, and what to add.
private struct WritingBar: View {
    let session: NoteSession
    @Environment(AppModel.self) private var app

    static let styles: [(BlockStyle, String, String)] = [
        (.plain(.paragraph), "Text", "textformat"), (.plain(.h1), "Heading 1", "textformat.size.larger"), (.plain(.h2), "Heading 2", "textformat.size"), (.plain(.h3), "Heading 3", "textformat.size.smaller"),
        (.plain(.todo), "To-do", "checklist"), (.plain(.bullet), "Bullets", "list.bullet"), (.plain(.numbered), "Numbers", "list.number"), (.toggle, "Toggle", "chevron.right.square"),
        (.plain(.quote), "Quote", "text.quote"), (.plain(.callout), "Callout", "lightbulb"), (.plain(.code), "Code", "curlybraces"),
    ]

    var body: some View {
        let editor = session.editor, id = session.active ?? "", block = editor.blocks.first { $0.id == id }
        ScrollView(.horizontal) {
            HStack(spacing: 2) {
                Menu {
                    Picker("Style", selection: Binding { block?.style ?? .plain(.paragraph) } set: { editor.setStyle(id, $0) }) {
                        ForEach(Self.styles, id: \.0) { Label($0.1, systemImage: $0.2).tag($0.0) }
                    }
                } label: { icon("textformat", "Style") }
                button("To-do", "checklist") { editor.setStyle(id, block?.type == .todo ? .plain(.paragraph) : .plain(.todo)) }
                button("Bullets", "list.bullet") { editor.setStyle(id, block?.type == .bullet ? .plain(.paragraph) : .plain(.bullet)) }
                button("Less indent", "decrease.indent") { editor.indent(id, by: -1) }
                button("More indent", "increase.indent") { editor.indent(id, by: 1) }
                button("Move up", "arrow.up") { editor.move(id, by: -1) }
                button("Move down", "arrow.down") { editor.move(id, by: 1) }
                AddPhotos(folder: .noteImages) { file, _ in editor.insert(.image, after: id, text: file) } label: { icon("photo", "Picture") }
                button("Break", "ellipsis") { editor.insert(.divider, after: id) }
                button("Delete line", "trash") { editor.remove(id) }
                button("Hide keyboard", "keyboard.chevron.compact.down") { UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil) }
            }
            .padding(.horizontal, 8)
        }
        .scrollIndicators(.hidden)
        .frame(height: 48)
        .background(.bar)
    }
    private func icon(_ name: String, _ label: String) -> some View { Image(systemName: name).frame(width: 44, height: 44).contentShape(.rect).accessibilityLabel(label) }
    private func button(_ label: String, _ name: String, _ action: @escaping () -> Void) -> some View { Button(action: action) { icon(name, label) } }
}
