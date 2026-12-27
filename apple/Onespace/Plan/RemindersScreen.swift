import OnespaceCore
import SwiftUI

struct RemindersScreen: View {
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(Router.self) private var router
    var body: some View {
        let sections = store.openReminders(), finished = store.finishedReminders.count
        ScreenScroll(maxWidth: 808) {
            QuickAddField(prompt: "Call plumber tomorrow at 3pm")
            if sections.isEmpty { Hint("Nothing to do. Type a reminder above: days, times and !! for priority are understood.") }
            ForEach(sections) { section in
                SectionHeader(title: section.title, count: section.items.count, color: section.isLate ? .danger : .accentColor)
                ReminderCard(items: section.items)
            }
            SectionHeader(title: "Lists", count: store.reminderLists.count) { Button("New list") { router.sheet = .reminderList(nil) } }
            CardGrid {
                ForEach(store.reminderLists) { list in
                    link(list.emoji ?? "📋", list.title, store.openCount(in: list.id), Color.accent(list.colorIndex), .reminderList(list.id))
                }
                link("✅", "Finished", finished, Color.accent(3), .finishedReminders)
            }
        }
        .navigationTitle("Reminders")
        .toolbar { Button("New reminder", systemImage: "plus") { router.sheet = .reminder(nil) } }
    }
    private func link(_ emoji: String, _ title: String, _ count: Int, _ color: Color, _ route: Route) -> some View {
        Button { router.push(route) } label: {
            HStack(spacing: 12) {
                IconSquare(emoji: emoji, color: color, size: 36)
                Text(title).fontWeight(.medium).lineLimit(1)
                Spacer()
                Text("\(count)").foregroundStyle(Color.muted)
            }.padding(12).background(Color.card, in: .rect(cornerRadius: 22)).contentShape(.rect)
        }.buttonStyle(.plain)
    }
}

struct ReminderListScreen: View {
    let id: String
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(Router.self) private var router
    var body: some View {
        if let list = store.reminderLists.first(where: { $0.id == id }) {
            let sections = store.reminders(in: id)
            ScreenScroll(maxWidth: 808) {
                QuickAddField(prompt: "Add to \(list.title)", listId: id)
                ForEach(sections) { section in
                    SectionHeader(title: section.title, count: section.items.count, color: .accent(list.colorIndex))
                    ReminderCard(items: section.items)
                }
            }
            .navigationTitle(list.title)
            .toolbar {
                Menu("More", systemImage: "ellipsis.circle") {
                    Button("Edit list", systemImage: "pencil") { router.sheet = .reminderList(list) }
                    Button("Delete list", systemImage: "trash", role: .destructive) {
                        app.run("List deleted") { try store.deleteList(list) }
                        if !store.reminderLists.contains(where: { $0.id == id }) { router.pop() }
                    }
                }
            }
        } else { ContentUnavailableView("This list is gone", systemImage: "list.bullet") }
    }
}

struct FinishedScreen: View {
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    var body: some View {
        let items = store.finishedReminders
        ScreenScroll(maxWidth: 808) { if items.isEmpty { Hint("Finished reminders end up here.") } else { ReminderCard(items: items) } }
            .navigationTitle("Finished")
            .toolbar { if !items.isEmpty { Button("Clear") { app.run("Finished reminders deleted") { try store.clearFinished() } } } }
    }
}

/// Understands days, times and priority in what's typed.
struct QuickAddField: View {
    let prompt: String
    var listId: String?
    var projectId: String?
    var dueAt: Millis?
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @State private var text = ""
    @FocusState private var isTyping: Bool
    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "plus").foregroundStyle(Color.muted)
            TextField(prompt, text: $text).focused($isTyping).submitLabel(.done).onSubmit(add)
            if !text.isEmpty { Button("Add", action: add).fontWeight(.medium) }
        }.padding(.horizontal, 16).frame(minHeight: 50).background(Color.card, in: .rect(cornerRadius: 22))
    }
    private func add() {
        guard let added = app.run({ try store.quickAdd(text, listId: listId, projectId: projectId, dueAt: dueAt) }) ?? nil else { return }
        text = ""
        isTyping = true // ready for the next one
        if added.dueAt != nil { app.needsAlerts() }
    }
}

struct ReminderCard: View {
    let items: [Reminder]
    var body: some View {
        LazyVStack(spacing: 0) {
            ForEach(items) { r in
                ReminderRow(reminder: r)
                if r.id != items.last?.id { Divider().padding(.leading, 52) }
            }
        }.background(Color.card, in: .rect(cornerRadius: 22))
    }
}

struct ReminderRow: View {
    let reminder: Reminder
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(Router.self) private var router
    var body: some View {
        let r = reminder, done = r.completedAt != nil, subtasks = store.subtasks(of: r.id)
        HStack(alignment: .top, spacing: 0) {
            Button {
                if done { app.run { try store.uncomplete(r) } } else { app.run(r.repeat == .none || r.dueAt == nil ? "Done" : "Moved to its next date") { try store.complete(r) } }
            } label: {
                Image(systemName: done ? "checkmark.circle.fill" : "circle").font(.title3).foregroundStyle(done ? Color.accentColor : r.priority == .none ? Color.muted : r.priority.color).frame(width: 52, height: 48).contentShape(.rect)
            }.buttonStyle(.plain).accessibilityLabel(done ? "Mark as not done" : "Mark as done")
            Button { router.sheet = .reminder(r) } label: {
                HStack(spacing: 8) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(r.title.isEmpty ? "Untitled reminder" : r.title).strikethrough(done).foregroundStyle(done ? Color.muted : Color.ink).multilineTextAlignment(.leading)
                        let line = line(subtasks)
                        if !line.isEmpty { Text(line).font(.footnote).foregroundStyle(!done && r.isOverdue() ? Color.danger : Color.muted).multilineTextAlignment(.leading) }
                    }
                    Spacer(minLength: 0)
                    if r.flagged { Image(systemName: "flag.fill").font(.footnote).foregroundStyle(Color.accent(2)).accessibilityLabel("Flagged") }
                }.padding(.vertical, 12).padding(.trailing, 14).frame(minHeight: 48).contentShape(.rect)
            }.buttonStyle(.plain)
        }
        .contextMenu {
            Button(r.flagged ? "Remove flag" : "Flag", systemImage: "flag") { app.run { var next = r; next.flagged.toggle(); try store.saveReminder(next) } }
            if !done { Button("Tomorrow", systemImage: "sunrise") { app.run { try store.saveReminder(tomorrow) } } }
            Button("Delete", systemImage: "trash", role: .destructive) { app.run("Reminder deleted") { try store.deleteReminder(r) } }
        }
    }
    private var tomorrow: Reminder {
        var r = reminder
        let day = Days.add(1, to: Days.start(nowMillis))
        r.dueAt = r.hasTime ? Days.at(minutes: Days.minutes(of: r.dueAt ?? day), on: day) : day
        return r
    }
    private func line(_ subtasks: [Reminder]) -> String {
        let r = reminder
        let home = r.projectId.flatMap { id in store.projects.first { $0.id == id }?.displayTitle } ?? r.listId.flatMap { id in store.reminderLists.first { $0.id == id }?.title }
        return [r.dueLabel(), r.repeat == .none ? nil : r.repeat.label, home, subtasks.isEmpty ? nil : "\(subtasks.count { $0.completedAt != nil }) of \(subtasks.count) done"].compactMap { $0 }.joined(separator: " · ")
    }
}

extension Priority {
    var color: Color { switch self { case .none: .muted; case .low: .accent(4); case .medium: .accent(2); case .high: .danger } }
}

struct ReminderListEditor: View {
    @State var list: ReminderList
    @Environment(Store.self) private var store
    var body: some View {
        EditorSheet(title: "List", canSave: !list.title.allSatisfy(\.isWhitespace), save: { try store.save(list) }) {
            HStack(spacing: 12) {
                EmojiField(emoji: Binding { list.emoji ?? "📋" } set: { list.emoji = $0 })
                TextField("Name", text: $list.title)
            }
            ColorRow(color: $list.colorIndex)
        }.presentationDetents([.medium])
    }
}

struct ReminderEditor: View {
    @State private var r: Reminder
    @State private var subtasks: [Reminder]
    @State private var photos: [ReminderPhoto]
    @State private var newSubtask = ""
    @State private var viewed: URL?
    private let oldSubtasks: [Reminder], oldPhotos: [ReminderPhoto], isNew: Bool
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss

    init(_ reminder: Reminder, in store: Store) {
        oldSubtasks = store.subtasks(of: reminder.id)
        oldPhotos = store.reminderPhotos.filter { $0.reminderId == reminder.id }
        isNew = !store.reminders.contains { $0.id == reminder.id }
        _r = State(initialValue: reminder)
        _subtasks = State(initialValue: oldSubtasks)
        _photos = State(initialValue: oldPhotos)
    }

    var body: some View {
        EditorSheet(title: isNew ? "New reminder" : "Reminder", canSave: !r.title.allSatisfy(\.isWhitespace), save: save) {
            SwiftUI.Section {
                TextField("What needs doing?", text: $r.title, axis: .vertical)
                TextField("Notes", text: $r.notes, axis: .vertical).lineLimit(1...8)
            }
            SwiftUI.Section {
                OptionalDate(title: "Date", at: $r.dueAt)
                if let due = r.dueAt {
                    Toggle("Time", isOn: Binding { r.hasTime } set: { on in
                        r.hasTime = on
                        r.dueAt = on ? Days.at(minutes: 9 * 60, on: Days.start(due)) : Days.start(due)
                    })
                    if r.hasTime { DatePicker("At", selection: Binding { Date(millis: due) } set: { r.dueAt = $0.millis }, displayedComponents: .hourAndMinute) }
                    Picker("Repeat", selection: $r.repeat) { ForEach(ReminderRepeat.allCases) { Text($0.label).tag($0) } }
                }
            }
            SwiftUI.Section {
                Picker("Priority", selection: $r.priority) { ForEach(Priority.allCases) { Text($0.label).tag($0) } }
                Toggle("Flag", isOn: $r.flagged)
                Picker("List", selection: $r.listId) {
                    Text("None").tag(String?.none)
                    ForEach(store.reminderLists) { Text("\($0.emoji ?? "") \($0.title)").tag(String?.some($0.id)) }
                }
                Picker("Project", selection: $r.projectId) {
                    Text("None").tag(String?.none)
                    ForEach(store.projects) { Text("\($0.emoji) \($0.displayTitle)").tag(String?.some($0.id)) }
                }
            }
            SwiftUI.Section("Subtasks") {
                ForEach($subtasks) { $task in
                    HStack {
                        Button { task.completedAt = task.completedAt == nil ? nowMillis : nil } label: { Image(systemName: task.completedAt == nil ? "circle" : "checkmark.circle.fill") }
                            .buttonStyle(.borderless).accessibilityLabel(task.completedAt == nil ? "Mark as done" : "Mark as not done")
                        TextField("Subtask", text: $task.title)
                    }
                }.onDelete { subtasks.remove(atOffsets: $0) }
                TextField("Add a subtask", text: $newSubtask).onSubmit(addSubtask)
            }
            SwiftUI.Section("Pictures") {
                if !photos.isEmpty {
                    ScrollView(.horizontal) {
                        HStack { ForEach(photos) { photo in
                            if let url = store.storage.url(.reminderPhotos, photo.file) {
                                Button { viewed = url } label: { Picture(url: url, maxPixels: 400, fill: true).frame(width: 96, height: 96).clipShape(.rect(cornerRadius: 14)) }
                                    .buttonStyle(.plain).accessibilityLabel("Picture").contextMenu { Button("Remove", systemImage: "trash", role: .destructive) { photos.removeAll { $0.id == photo.id } } }
                            }
                        } }
                    }
                }
                AddPhotos(folder: .reminderPhotos) { photos.append(ReminderPhoto(reminderId: r.id, file: $0, aspect: $1)) } label: { Label("Add pictures", systemImage: "photo.badge.plus") }
            }
            if !isNew {
                Button("Delete reminder", role: .destructive) {
                    guard let now = store.reminders.first(where: { $0.id == r.id }) else { return dismiss() }
                    app.run("Reminder deleted") { try store.deleteReminder(now) }
                    dismiss()
                }
            }
        }
        .fullScreenCover(isPresented: Binding { viewed != nil } set: { if !$0 { viewed = nil } }) { if let viewed { PictureViewer(url: viewed) } }
    }

    private func addSubtask() {
        guard !newSubtask.allSatisfy(\.isWhitespace) else { return }
        var task = store.draftReminder(parentId: r.id)
        task.title = newSubtask
        task.sortOrder = max(task.sortOrder, (subtasks.last?.sortOrder ?? 0) + 1)
        subtasks.append(task)
        newSubtask = ""
    }
    private func save() throws {
        addSubtask() // what's typed but not added yet
        try store.saveReminder(r)
        for task in subtasks where !oldSubtasks.contains(task) { try store.saveReminder(task) }
        for old in oldSubtasks where !subtasks.contains(where: { $0.id == old.id }) { _ = try store.deleteReminder(old) }
        for photo in photos where !oldPhotos.contains(photo) { try store.save(photo) }
        for old in oldPhotos where !photos.contains(where: { $0.id == old.id }) { _ = try store.delete(old) }
        if r.dueAt != nil { app.needsAlerts() }
    }
}
