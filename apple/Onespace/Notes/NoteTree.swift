import OnespaceCore
import SwiftUI

/// Notebooks as one-line rows that unfold, with folders, notes and sub-pages under them.
struct NoteTree: View {
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(Router.self) private var router
    @AppStorage("pageSort") private var sort = PageSort.custom
    @AppStorage("openPages") private var openPages = ""

    private struct Item: Identifiable {
        let page: Page, depth: Int, hasInside: Bool
        var id: String { page.id }
    }
    private func items(_ tree: PageTree, open: Set<Substring>) -> [Item] {
        var out: [Item] = [], seen: Set<String> = []
        func add(_ pages: [Page], _ depth: Int) {
            for page in sort.apply(pages) where seen.insert(page.id).inserted {
                let inside = tree.children(page.id)
                out.append(Item(page: page, depth: depth, hasInside: !inside.isEmpty))
                if open.contains(Substring(page.id)) { add(inside, depth + 1) }
            }
        }
        add(tree.roots, 0)
        return out
    }

    var body: some View {
        let tree = store.tree, open = Set(openPages.split(separator: " "))
        VStack(alignment: .leading, spacing: 0) {
            SectionHeader(title: "Notebooks", count: tree.roots.count) {
                Menu {
                    Picker("Sort", selection: $sort) { ForEach(PageSort.allCases) { Text($0.label).tag($0) } }
                } label: { Image(systemName: "arrow.up.arrow.down").frame(width: 36, height: 36) }.accessibilityLabel("Sort")
                Button { newContainer(in: nil) } label: { Image(systemName: "plus").frame(width: 36, height: 36) }.accessibilityLabel("New notebook")
            }
            .padding(.leading, 6)
            if tree.roots.isEmpty { Text("A new note starts your first notebook.").font(.subheadline).foregroundStyle(Color.muted).padding(12) }
            LazyVStack(spacing: 0) {
                ForEach(items(tree, open: open)) { item in
                    let isOpen = open.contains(Substring(item.page.id))
                    row(item, isOpen: isOpen, notes: item.page.isContainer ? tree.notes(in: item.page.id) : 0) { toggle(item.page.id, open) }
                }
            }
            Button { router.open(.notes, [.trash]) } label: {
                Label("Trash", systemImage: "trash").foregroundStyle(Color.muted).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).padding(.horizontal, 12).contentShape(.rect)
            }.buttonStyle(.plain).padding(.top, 6)
        }
    }

    private func toggle(_ id: String, _ open: Set<Substring>) {
        var next = open
        if next.remove(Substring(id)) == nil { next.insert(Substring(id)) }
        withAnimation(.snappy(duration: 0.2)) { openPages = next.joined(separator: " ") }
    }
    private func newContainer(in parent: Page?) {
        guard let id = app.run({ try store.createPage(in: parent?.id, folder: parent != nil, color: parent == nil ? Page.notebookColor : Page.folderColor) }), let page = store.page(id) else { return }
        router.sheet = .look(page)
    }

    private func row(_ item: Item, isOpen: Bool, notes: Int, toggle: @escaping () -> Void) -> some View {
        let page = item.page, isCurrent = router.current == .note(page.id)
        return HStack(spacing: 0) {
            ForEach(0..<item.depth, id: \.self) { _ in Rectangle().fill(Color.tile).frame(width: 1).padding(.leading, 17).padding(.trailing, 4) }
            if item.hasInside || page.isContainer {
                Button(action: toggle) {
                    Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.muted).rotationEffect(.degrees(isOpen ? 90 : 0)).frame(width: 30, height: 44).contentShape(.rect)
                }.buttonStyle(.plain).accessibilityLabel(isOpen ? "Fold" : "Unfold")
            } else { Color.clear.frame(width: 30, height: 1) }
            Button { if page.isContainer { toggle() } else { router.open(.notes, [.note(page.id)]) } } label: {
                HStack(spacing: 10) {
                    if page.isNotebook { Capsule().fill(Color.accent(page.color)).frame(width: 4, height: 20) }
                    Text(page.emoji)
                    Text(page.displayTitle).fontWeight(page.isNotebook ? .medium : .regular).lineLimit(1)
                    Spacer(minLength: 4)
                    if page.isContainer { Text("\(notes)").font(.subheadline).foregroundStyle(Color.muted) }
                }
                .frame(minHeight: page.isNotebook ? 48 : 44).padding(.trailing, 12).contentShape(.rect)
            }
            .buttonStyle(.plain)
        }
        .background(isCurrent ? Color.primarySoft : .clear, in: .rect(cornerRadius: 14))
        .contentShape(.contextMenuPreview, .rect(cornerRadius: 14))
        .contextMenu {
            if page.isContainer {
                Button("New note", systemImage: "square.and.pencil") { app.newNote(in: page.id) }
                Button("New folder", systemImage: "folder.badge.plus") { newContainer(in: page) }
                Divider()
            }
            PageActions(page: page)
            if sort == .custom {
                Divider()
                Button("Move up", systemImage: "arrow.up") { shift(page, by: -1) }
                Button("Move down", systemImage: "arrow.down") { shift(page, by: 1) }
            }
        }
        .accessibilityAddTraits(isCurrent ? .isSelected : [])
    }

    private func shift(_ page: Page, by delta: Int) {
        let tree = store.tree
        var siblings = PageSort.custom.apply(page.parentId.map(tree.children) ?? tree.roots)
        guard let at = siblings.firstIndex(where: { $0.id == page.id }), siblings.indices.contains(at + delta) else { return }
        siblings.swapAt(at, at + delta)
        app.run { try store.reorder(siblings) }
    }
}

/// What every page's menu holds.
struct PageActions: View {
    let page: Page
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    var body: some View {
        if !page.isContainer {
            Button(page.isFavorite ? "Remove from favorites" : "Add to favorites", systemImage: page.isFavorite ? "star.slash" : "star") { app.run { try store.setFavorite(page, !page.isFavorite) } }
        }
        Button("Name, icon & color", systemImage: "paintpalette") { app.router.sheet = .look(page) }
        Button("Move to…", systemImage: "folder") { app.router.sheet = .movePage(page) }
        Button("Duplicate", systemImage: "plus.square.on.square") { app.duplicate(page) }
        Button("Move to trash", systemImage: "trash", role: .destructive) { app.trash(page) }
    }
}
