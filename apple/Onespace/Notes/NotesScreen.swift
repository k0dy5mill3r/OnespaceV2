import OnespaceCore
import SwiftUI

struct NotesScreen: View {
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(Router.self) private var router
    @Environment(\.horizontalSizeClass) private var width

    var body: some View {
        // Nothing from the trash, and no notebooks or folders. A project's own note stays with its project.
        let notes = store.pages.filter { $0.trashedAt == nil && $0.projectId == nil && !$0.isContainer }
        let favorites = PageSort.title.apply(notes.filter(\.isFavorite)), recent = PageSort.modified.apply(notes).prefix(width == .compact ? 2 : 9)
        ScreenScroll {
            if !favorites.isEmpty {
                SectionHeader(title: "Favorites", count: favorites.count)
                ScrollView(.horizontal) {
                    HStack(spacing: 10) { ForEach(favorites) { card($0).frame(width: 220) } }
                }.scrollIndicators(.hidden)
            }
            if !recent.isEmpty {
                SectionHeader(title: "Jump back in")
                CardGrid { ForEach(recent) { card($0) } }
            }
            // On an iPad the sidebar holds the notebooks.
            if width == .compact { NoteTree() } else if notes.isEmpty {
                ContentUnavailableView { Label("No notes yet", systemImage: "book.closed") } actions: { Button("New note") { app.newNote() }.buttonStyle(.borderedProminent) }
            }
        }
        .navigationTitle("Notes")
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button("Search", systemImage: "magnifyingglass") { router.sheet = .search }
                Button("New handwritten note", systemImage: "pencil.tip.crop.circle.badge.plus") { app.newNote(drawing: true) }
                Button("New note", systemImage: "square.and.pencil") { app.newNote() }
            }
        }
    }

    private func card(_ page: Page) -> some View {
        Button { router.push(.note(page.id)) } label: {
            HStack(spacing: 12) {
                Text(page.emoji).font(.title3)
                VStack(alignment: .leading, spacing: 2) {
                    Text(page.displayTitle).fontWeight(.medium).lineLimit(1)
                    Text(Words.ago(page.updatedAt)).font(.footnote).foregroundStyle(Color.muted)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 14).frame(minHeight: 60).background(Color.card, in: .rect(cornerRadius: 22)).contentShape(.rect)
        }
        .buttonStyle(.plain)
        .contextMenu { PageActions(page: page) }
    }
}

struct TrashScreen: View {
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @State private var doomed: [Page] = []
    var body: some View {
        let pages = store.trashedPages
        List(pages) { page in
            HStack(spacing: 12) {
                Text(page.emoji)
                VStack(alignment: .leading) {
                    Text(page.displayTitle)
                    Text("Deleted \(Words.ago(page.trashedAt ?? 0))").font(.footnote).foregroundStyle(Color.muted)
                }
                Spacer()
                Button("Restore") { app.run { try store.restore(page) } }.buttonStyle(.borderless)
                Button("Delete", systemImage: "trash", role: .destructive) { doomed = [page] }.labelStyle(.iconOnly).buttonStyle(.borderless)
            }
        }
        .overlay { if pages.isEmpty { ContentUnavailableView("The trash is empty", systemImage: "trash") } }
        .navigationTitle("Trash")
        .toolbar { if !pages.isEmpty { Button("Empty trash", role: .destructive) { doomed = pages } } }
        .confirmationDialog(doomed.count == 1 ? "Delete “\(doomed[0].displayTitle)” for good?" : "Delete everything in the trash for good?", isPresented: Binding { !doomed.isEmpty } set: { if !$0 { doomed = [] } }, titleVisibility: .visible) {
            Button("Delete for good", role: .destructive) { let pages = doomed; app.run { try store.deleteForever(pages) } }
        } message: { Text("This can't be undone.") }
    }
}

struct LookSheet: View {
    let page: Page
    @Environment(Store.self) private var store
    @State private var title: String
    @State private var icon: String
    @State private var color: Int
    @FocusState private var isNaming: Bool
    init(page: Page) {
        self.page = page
        _title = State(initialValue: page.title)
        _icon = State(initialValue: page.icon ?? "")
        _color = State(initialValue: page.color)
    }
    var body: some View {
        EditorSheet(title: page.isNotebook ? "Notebook" : page.isFolder ? "Folder" : "Note", save: save) {
            SwiftUI.Section {
                HStack(spacing: 12) {
                    EmojiField(emoji: $icon)
                    TextField("Name", text: $title).font(.title3).focused($isNaming)
                }
                if !icon.isEmpty { Button("Use the usual icon") { icon = "" } }
            }
            SwiftUI.Section("Color") {
                ColorRow(color: $color, choices: Page.colors.map(\.value))
                ColorPicker("Another color", selection: Binding { Color.accent(color) } set: { color = Page.customColor + Int(InkCodec.argb(UIColor($0)) & 0xFFFFFF) }, supportsOpacity: false)
            }
        }
        .presentationDetents([.medium, .large])
        .onAppear { isNaming = page.title.isEmpty }
    }
    private func save() throws {
        guard let now = store.page(page.id) else { return }
        if title != now.title { try store.rename(now, to: title) }
        // An untouched color stays unset, so it keeps following the notebook's.
        let nextColor = color == page.color ? now.coverColor : color, nextIcon = icon.isEmpty ? nil : icon
        if nextIcon != now.icon || nextColor != now.coverColor { try store.setLook(now, icon: nextIcon, color: nextColor) }
    }
}

struct MoveSheet: View {
    let page: Page
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        let tree = store.tree
        let places = tree.roots.flatMap { inside($0, 0, tree) }
        NavigationStack {
            List {
                if page.isFolder && page.parentId != nil { Button("Make it a notebook") { move(to: nil) } }
                ForEach(places, id: \.page.id) { place in
                    Button { move(to: place.page.id) } label: {
                        HStack(spacing: 10) {
                            Text(place.page.emoji)
                            Text(place.page.displayTitle).foregroundStyle(Color.ink)
                            Spacer()
                            if place.page.id == page.parentId { Image(systemName: "checkmark") }
                        }.padding(.leading, CGFloat(place.depth) * 20)
                    }.disabled(place.page.id == page.parentId)
                }
            }
            .overlay { if places.isEmpty { ContentUnavailableView("Nowhere to move it", systemImage: "folder", description: Text("Make another notebook or folder first.")) } }
            .navigationTitle("Move “\(page.displayTitle)”").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }
    /// Notebooks and folders it can go in.
    private func inside(_ at: Page, _ depth: Int, _ tree: PageTree) -> [(page: Page, depth: Int)] {
        guard depth < 20, at.isContainer, at.id != page.id else { return [] }
        let here = at.id == page.parentId || store.canMove(page, to: at.id) ? [(at, depth)] : []
        return here + tree.children(at.id).flatMap { inside($0, depth + 1, tree) }
    }
    private func move(to parent: String?) { if app.run({ try store.move(page, to: parent) }) != nil { dismiss() } }
}
