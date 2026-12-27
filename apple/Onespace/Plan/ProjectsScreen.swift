import OnespaceCore
import SwiftUI

struct ProjectsScreen: View {
    @Environment(Store.self) private var store
    @Environment(Router.self) private var router
    private static let order: [ProjectStatus] = [.inProgress, .planning, .idea, .onHold, .done]
    var body: some View {
        ScreenScroll {
            if store.projects.isEmpty { ContentUnavailableView { Label("No projects yet", systemImage: "hammer") } description: { Text("Tasks, costs, photos and notes for one job, together.") } actions: { Button("New project") { router.sheet = .project(nil) }.buttonStyle(.borderedProminent) } }
            ForEach(Self.order) { status in
                let projects = store.projects.filter { $0.status == status }
                if !projects.isEmpty {
                    SectionHeader(title: status.label, count: projects.count, color: .accent(status.color))
                    CardGrid { ForEach(projects) { ProjectCard(project: $0) } }
                }
            }
        }
        .navigationTitle("Projects")
        .toolbar { Button("New project", systemImage: "plus") { router.sheet = .project(nil) } }
    }
}

struct ProjectCard: View {
    let project: Project
    @Environment(Store.self) private var store
    @Environment(Router.self) private var router
    var body: some View {
        let p = project, totals = store.totals(of: p), days = p.targetDate.map { Days.between(nowMillis, $0) }
        let line = [totals.tasks > 0 ? "\(totals.done) of \(totals.tasks) done" : nil, p.area.isEmpty ? nil : p.area, totals.spent > 0 ? Region.money(totals.spent) : nil].compactMap { $0 }.joined(separator: " · ")
        Button { router.push(.project(p.id)) } label: {
            NearCard(emoji: p.emoji, photo: p.iconPhoto.flatMap { store.storage.url(.projectPhotos, $0) }, color: .accent(p.colorIndex), title: p.displayTitle, line: line.isEmpty ? p.status.label : line,
                     pill: p.timeline() ?? "", pillColor: p.status == .done ? .accent(3) : days.map { Nearness(days: $0).color } ?? .accent(p.status.color), progress: totals.tasks == 0 ? 0 : Double(totals.done) / Double(totals.tasks))
        }.buttonStyle(.plain)
    }
}

struct ProjectScreen: View {
    let id: String
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(Router.self) private var router
    @State private var isDeleting = false
    @State private var photo: ProjectPhoto?

    var body: some View {
        if let p = store.projects.first(where: { $0.id == id }) {
            let totals = store.totals(of: p), tasks = store.tasks(of: p), expenses = store.expenses.filter { $0.projectId == id }, photos = store.projectPhotos.filter { $0.projectId == id }
            let notes = store.projectNotes.filter { $0.projectId == id }.compactMap { store.page($0.pageId) }.filter { $0.trashedAt == nil }
            ScreenScroll {
                HStack(spacing: 14) {
                    IconSquare(emoji: p.emoji, photo: p.iconPhoto.flatMap { store.storage.url(.projectPhotos, $0) }, color: .accent(p.colorIndex), size: 56)
                    VStack(alignment: .leading, spacing: 6) {
                        Text(p.displayTitle).font(.title2.weight(.semibold))
                        HStack {
                            Menu {
                                Picker("Status", selection: Binding { p.status } set: { status in app.run { var next = p; next.status = status; try store.saveProject(next) } }) { ForEach(ProjectStatus.allCases) { Text($0.label).tag($0) } }
                            } label: { Pill(p.status.label, .accent(p.status.color)) }.accessibilityLabel("Status: \(p.status.label)")
                            if let timeline = p.timeline() { Pill(timeline, p.isLate() ? .danger : .accent(4)) }
                        }
                    }
                }
                if !p.description.isEmpty { Card { Text(p.description) } }
                if p.budgetCents != nil || totals.spent > 0 {
                    Card {
                        VStack(alignment: .leading, spacing: 8) {
                            HStack { Text("\(Region.money(totals.spent)) spent").fontWeight(.medium); Spacer(); if let budget = p.budgetCents { Text("of \(Region.money(budget))").foregroundStyle(Color.muted) } }
                            if let budget = p.budgetCents, budget > 0 { ProgressView(value: min(1, Double(totals.spent) / Double(budget))).tint(totals.spent > budget ? .danger : .accent(3)) }
                        }
                    }
                }
                SectionHeader(title: "Tasks", count: tasks.count)
                QuickAddField(prompt: "Add a task", projectId: id)
                if !tasks.isEmpty { ReminderCard(items: tasks.filter { $0.completedAt == nil } + tasks.filter { $0.completedAt != nil }) }

                SectionHeader(title: "Notes", count: notes.count) { Button("Link a note") { router.sheet = .linkNote(p) } }
                CardGrid {
                    noteRow("📝", "Project note") { if let note = app.run({ try store.ensureNote(for: p) }) { router.push(.note(note)) } }
                    ForEach(notes) { note in
                        noteRow(note.emoji, note.displayTitle) { router.push(.note(note.id)) }
                            .contextMenu { Button("Unlink", systemImage: "link.badge.minus") { app.run { try store.unlinkNote(note.id, from: p) } } }
                    }
                }

                SectionHeader(title: "Costs", count: expenses.count) { Button("Add") { router.sheet = .expense(ProjectExpense(projectId: id)) } }
                if !expenses.isEmpty {
                    Card { VStack(spacing: 12) { ForEach(expenses) { e in
                        Button { router.sheet = .expense(e) } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(e.title.isEmpty ? e.category.label : e.title)
                                    Text([Words.date(e.date), e.vendor].filter { !$0.isEmpty }.joined(separator: " · ")).font(.footnote).foregroundStyle(Color.muted)
                                }
                                Spacer()
                                Text(Region.money(e.amountCents)).fontWeight(.medium)
                            }.contentShape(.rect)
                        }.buttonStyle(.plain)
                    } } }
                }

                SectionHeader(title: "Photos", count: photos.count) {
                    AddPhotos(folder: .projectPhotos) { try store.savePhoto(ProjectPhoto(projectId: id, file: $0, aspect: $1)) } label: { Text("Add") }
                }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 110, maximum: 200), spacing: 8)], spacing: 8) {
                    ForEach(photos) { photo in
                        if let url = store.storage.url(.projectPhotos, photo.file) {
                            Button { self.photo = photo } label: {
                                Color.clear.aspectRatio(1, contentMode: .fit).overlay { Picture(url: url, maxPixels: 500, fill: true) }.clipShape(.rect(cornerRadius: 16))
                                    .overlay(alignment: .bottomLeading) { if photo.kind != .none { Text(photo.kind.label).font(.caption).padding(.horizontal, 8).padding(.vertical, 3).background(.regularMaterial, in: .capsule).padding(6) } }
                            }
                            .buttonStyle(.plain).accessibilityLabel(photo.caption.isEmpty ? "Photo" : photo.caption)
                            .contextMenu {
                                Picker("Tag", selection: Binding { photo.kind } set: { kind in app.run { var next = photo; next.kind = kind; try store.savePhoto(next) } }) { ForEach(PhotoKind.allCases) { Text($0.label).tag($0) } }.pickerStyle(.menu)
                                Button("Delete", systemImage: "trash", role: .destructive) { app.run { try store.deletePhoto(photo) } }
                            }
                        }
                    }
                }
            }
            .navigationTitle(p.displayTitle).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                Menu("More", systemImage: "ellipsis.circle") {
                    Button("Edit project", systemImage: "pencil") { router.sheet = .project(p) }
                    Button("Delete project", systemImage: "trash", role: .destructive) { isDeleting = true }
                }
            }
            .confirmationDialog("Delete “\(p.displayTitle)”?", isPresented: $isDeleting, titleVisibility: .visible) {
                Button("Delete project", role: .destructive) {
                    if app.note?.id == p.pageId { app.closeNote() }
                    if app.run({ try store.deleteProject(p) }) != nil { router.pop() }
                }
            } message: { Text("Its tasks, costs and photos go for good. Its note goes to the trash, and linked notes stay.") }
            .fullScreenCover(item: $photo) { if let url = store.storage.url(.projectPhotos, $0.file) { PictureViewer(url: url) } }
        } else { ContentUnavailableView("This project is gone", systemImage: "hammer") }
    }

    private func noteRow(_ emoji: String, _ title: String, _ open: @escaping () -> Void) -> some View {
        Button(action: open) {
            HStack(spacing: 12) { Text(emoji); Text(title).fontWeight(.medium).lineLimit(1); Spacer(); Image(systemName: "chevron.right").font(.footnote).foregroundStyle(Color.muted) }
                .padding(.horizontal, 14).frame(minHeight: 52).background(Color.card, in: .rect(cornerRadius: 18)).contentShape(.rect)
        }.buttonStyle(.plain)
    }
}

struct ProjectEditor: View {
    @State var project: Project
    @Environment(Store.self) private var store
    var body: some View {
        EditorSheet(title: "Project", canSave: !project.title.allSatisfy(\.isWhitespace), save: { try store.saveProject(project) }) {
            SwiftUI.Section {
                HStack(spacing: 12) {
                    // A new emoji replaces a photo chosen in another app.
                    EmojiField(emoji: Binding { project.emoji } set: { (project.emoji, project.iconPhoto) = ($0, nil) })
                    TextField("Name", text: $project.title)
                }
                TextField("Room or area", text: $project.area)
                TextField("What's the plan?", text: $project.description, axis: .vertical).lineLimit(1...8)
                ColorRow(color: $project.colorIndex)
            }
            SwiftUI.Section {
                Picker("Status", selection: $project.status) { ForEach(ProjectStatus.allCases) { Text($0.label).tag($0) } }
                OptionalDate(title: "Start", at: $project.startDate)
                OptionalDate(title: "Target", at: $project.targetDate)
                MoneyField(title: "Budget", cents: $project.budgetCents)
            }
        }
    }
}

struct ExpenseEditor: View {
    @State var expense: ProjectExpense
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        EditorSheet(title: "Cost", canSave: expense.amountCents != 0, save: { try store.saveExpense(expense) }) {
            TextField("What for?", text: $expense.title)
            MoneyField(title: "Amount", cents: Binding { expense.amountCents == 0 ? nil : expense.amountCents } set: { expense.amountCents = $0 ?? 0 })
            Picker("Kind", selection: $expense.category) { ForEach(ExpenseCategory.allCases) { Text($0.label).tag($0) } }
            TextField("Store or contractor", text: $expense.vendor)
            DatePicker("Date", selection: Binding { Date(millis: expense.date) } set: { expense.date = $0.millis }, displayedComponents: .date)
            TextField("Notes", text: $expense.notes, axis: .vertical)
            if store.expenses.contains(where: { $0.id == expense.id }) {
                Button("Delete cost", role: .destructive) { app.run("Cost deleted") { try store.deleteExpense(expense) }; dismiss() }
            }
        }
    }
}

struct LinkNoteSheet: View {
    let project: Project
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    var body: some View {
        let linked = Set(store.projectNotes.filter { $0.projectId == project.id }.map(\.pageId))
        let notes = PageSort.modified.apply(store.pages.filter { $0.trashedAt == nil && $0.projectId == nil && !$0.isContainer && !linked.contains($0.id) && (query.isEmpty || matchesAll(query, $0.title)) })
        NavigationStack {
            List(notes) { note in
                Button { if app.run({ try store.linkNote(note.id, to: project) }) != nil { dismiss() } } label: { HStack { Text(note.emoji); Text(note.displayTitle).foregroundStyle(Color.ink) } }
            }
            .overlay { if notes.isEmpty { ContentUnavailableView("No notes to link", systemImage: "doc") } }
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always))
            .navigationTitle("Link a note").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }
}
