import OnespaceCore
import SwiftUI

struct SearchSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(Router.self) private var router
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var notes: [NoteHit] = []
    @State private var isSearching = true

    private struct Hit: Identifiable { let id: String, icon: String, title: String, line: String, open: () -> Void }

    var body: some View {
        let isEmpty = query.allSatisfy(\.isWhitespace), others = isEmpty ? [] : others
        NavigationStack {
            List {
                if !notes.isEmpty {
                    SwiftUI.Section("Notes") {
                        ForEach(notes) { hit in
                            row(Hit(id: hit.id, icon: hit.page.emoji, title: hit.page.displayTitle, line: hit.line ?? "") {
                                if hit.page.isContainer { router.open(.notes, []) } else { router.open(.notes, [.note(hit.page.id)]) }
                            })
                        }
                    }
                }
                ForEach(others, id: \.title) { group in SwiftUI.Section(group.title) { ForEach(group.hits) { row($0) } } }
            }
            .overlay { if !isEmpty && notes.isEmpty && others.isEmpty { ContentUnavailableView.search(text: query) } }
            .searchable(text: $query, isPresented: $isSearching, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search everything")
            .navigationTitle("Search").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .onAppear { app.saveOpenNote() } // what was just typed counts too
        .task(id: query) {
            try? await Task.sleep(for: .milliseconds(150))
            if !Task.isCancelled { notes = isEmpty ? [] : app.run { try store.searchNotes(query) } ?? [] }
        }
    }

    private var others: [(title: String, hits: [Hit])] {
        let reminders = store.reminders.filter { matchesAll(query, $0.title, $0.notes) }.map { r in
            // A subtask opens the reminder it's in.
            let target = store.reminders.first { $0.id == r.parentId } ?? r
            return Hit(id: r.id, icon: r.completedAt == nil ? "🔔" : "✅", title: r.title, line: r.dueLabel() ?? "") { router.open(.reminders, []); router.sheet = .reminder(target) }
        }
        let countdowns = store.countdowns.filter { matchesAll(query, $0.title, $0.notes) }.map { c in Hit(id: c.id, icon: c.emoji, title: c.title, line: Words.date(c.lands())) { router.open(.countdowns, []); router.sheet = .countdown(c) } }
        let projects = store.projects.filter { matchesAll(query, $0.title, $0.area, $0.description) }.map { p in Hit(id: p.id, icon: p.emoji, title: p.displayTitle, line: p.status.label) { router.open(.projects, [.project(p.id)]) } }
        let upkeep = store.upkeepItems().filter { item in
            matchesAll(query, item.name, item.line, item.asset?.notes ?? "", item.asset?.serial ?? "") || item.tasks.contains { matchesAll(query, $0.task.title) } || item.logs.contains { matchesAll(query, $0.title, $0.provider, $0.notes) }
        }.map { item in Hit(id: item.id, icon: item.asset?.category.emoji ?? "🏡", title: item.name, line: item.line) { router.open(.upkeep, [.upkeepItem(item.id)]) } }
        return [("Reminders", reminders), ("Countdowns", countdowns), ("Projects", projects), ("Upkeep", upkeep)].filter { !$0.1.isEmpty }.map { (title: $0.0, hits: Array($0.1.prefix(30))) }
    }

    private func row(_ hit: Hit) -> some View {
        Button(action: hit.open) {
            HStack(spacing: 12) {
                Text(hit.icon)
                VStack(alignment: .leading, spacing: 2) {
                    Text(hit.title).foregroundStyle(Color.ink).lineLimit(1)
                    if !hit.line.isEmpty { Text(hit.line).font(.footnote).foregroundStyle(Color.muted).lineLimit(2) }
                }
            }
        }
    }
}
