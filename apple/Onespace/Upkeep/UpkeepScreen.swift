import OnespaceCore
import SwiftUI

struct UpkeepScreen: View {
    @Environment(Store.self) private var store
    @Environment(Router.self) private var router
    var body: some View {
        let items = store.upkeepItems(), due = store.dueUpkeep()
        ScreenScroll {
            if !due.isEmpty {
                SectionHeader(title: "Needs doing", count: due.count, color: due.contains { $0.status == .overdue } ? .danger : .accentColor)
                DueCard(tasks: due)
            }
            SectionHeader(title: "Items", count: items.count) { Button("Log something") { router.sheet = .upkeepLog(UpkeepLog(assetId: nil)) } }
            if items.isEmpty { Hint("Add an appliance, a car or anything else you look after. Onespace says when it needs something and keeps what was done.") }
            CardGrid { ForEach(items) { item in Button { router.push(.upkeepItem(item.id)) } label: { card(item) }.buttonStyle(.plain) } }
        }
        .navigationTitle("Upkeep")
        .toolbar { Button("New item", systemImage: "plus") { router.sheet = .asset(nil) } }
    }
    private func card(_ item: UpkeepItem) -> some View {
        let next = item.tasks.min { ($0.status, $0.due) < ($1.status, $1.due) }
        return ItemCard(item: item, line: next.map { "\($0.task.title) · \($0.dateText)" } ?? item.line, pill: next?.countdownText ?? "", color: next?.color ?? .accent(7), progress: next?.elapsed ?? 0)
    }
}

private struct ItemCard: View {
    let item: UpkeepItem, line: String, pill: String, color: Color, progress: Double
    @Environment(Store.self) private var store
    var body: some View {
        let icon = store.assetIcons.first { $0.id == item.id }
        NearCard(emoji: icon?.emoji ?? item.asset?.category.emoji ?? "🏡", photo: icon?.iconPhoto.flatMap { store.storage.url(.projectPhotos, $0) }, color: color, title: item.name, line: line, pill: pill, pillColor: color, progress: progress)
    }
}

extension DueTask {
    var color: Color { status == .overdue ? .danger : status == .today ? Nearness.week.color : byDistance ? Nearness.week.color : Nearness(days: daysUntil).color }
}

/// Upkeep that's due, each with a button for having done it. Always with its date and the days left.
struct DueCard: View {
    let tasks: [DueTask]
    var showsItem = true
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(Router.self) private var router
    @State private var asking: DueTask?
    @State private var mileage = ""
    var body: some View {
        VStack(spacing: 0) {
            ForEach(tasks) { due in
                HStack(spacing: 0) {
                    Button { done(due) } label: { Image(systemName: "circle").font(.title3).foregroundStyle(due.color).frame(width: 52, height: 56).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("Mark as done")
                    Button { if showsItem { router.open(.upkeep, [.upkeepItem(due.asset?.id ?? UpkeepItem.generalId)]) } else { router.sheet = .upkeepTask(due.task) } } label: {
                        HStack(spacing: 8) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(due.task.title)
                                Text([showsItem ? due.asset?.name : due.task.intervalLabel, due.dateText].compactMap { $0 }.joined(separator: " · ")).font(.footnote).foregroundStyle(Color.muted)
                            }.multilineTextAlignment(.leading)
                            Spacer(minLength: 0)
                            Pill(due.countdownText, due.color).layoutPriority(1)
                        }.padding(.vertical, 10).padding(.trailing, 14).contentShape(.rect)
                    }.buttonStyle(.plain)
                }
                if due.id != tasks.last?.id { Divider().padding(.leading, 52) }
            }
        }
        .background(Color.card, in: .rect(cornerRadius: 22))
        .alert("What does the odometer say?", isPresented: Binding { asking != nil } set: { if !$0 { asking = nil } }, presenting: asking) { due in
            TextField(Region.distanceUnit, text: $mileage).keyboardType(.numberPad)
            Button("Done") { finish(due, Int(mileage.filter(\.isNumber).prefix(9))) }
            Button("Cancel", role: .cancel) {}
        } message: { due in Text(due.task.title) }
    }
    private func done(_ due: DueTask) {
        guard due.asset?.category == .vehicle else { return finish(due, nil) }
        mileage = due.asset?.odometer.map(String.init) ?? ""
        asking = due
    }
    private func finish(_ due: DueTask, _ mileage: Int?) { app.run("Done and logged") { try store.complete(due.task, mileage: mileage) } }
}

struct UpkeepItemScreen: View {
    let id: String
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(Router.self) private var router
    var body: some View {
        let item = store.upkeepItems().first { $0.id == id } ?? (id == UpkeepItem.generalId ? UpkeepItem(asset: nil, tasks: [], logs: []) : nil)
        if let item {
            let suggestions = QuickTask.suggestions(vehicle: item.asset?.category == .vehicle).filter { s in !item.tasks.contains { $0.task.title == s.title } }
            ScreenScroll(maxWidth: 808) {
                ItemCard(item: item, line: item.line, pill: item.spent > 0 ? Region.money(item.spent) : "", color: .accent(4), progress: 0)
                if let asset = item.asset { details(asset) }
                SectionHeader(title: "Upkeep", count: item.tasks.count) { Button("Add") { router.sheet = .upkeepTask(store.draftTask(for: item.asset)) } }
                if !item.tasks.isEmpty { DueCard(tasks: item.tasks, showsItem: false) }
                if !suggestions.isEmpty {
                    ScrollView(.horizontal) {
                        HStack { ForEach(suggestions) { s in Button("＋ \(s.title)") { router.sheet = .upkeepTask(store.draftTask(for: item.asset, s)) }.buttonStyle(.bordered).buttonBorderShape(.capsule) } }
                    }.scrollIndicators(.hidden)
                }
                SectionHeader(title: "History", count: item.logs.count) { Button("Log something") { router.sheet = .upkeepLog(UpkeepLog(assetId: item.asset?.id)) } }
                if !item.logs.isEmpty { Card { LazyVStack(alignment: .leading, spacing: 14) { ForEach(item.logs) { log in Button { router.sheet = .upkeepLog(log) } label: { LogRow(log: log) }.buttonStyle(.plain) } } } }
            }
            .navigationTitle(item.name).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if let asset = item.asset {
                    Menu("More", systemImage: "ellipsis.circle") {
                        Button("Edit item", systemImage: "pencil") { router.sheet = .asset(asset) }
                        Button("Delete item", systemImage: "trash", role: .destructive) {
                            app.run("Item deleted") { try store.deleteAsset(asset) }
                            if !store.assets.contains(where: { $0.id == asset.id }) { router.pop() }
                        }
                    }
                }
            }
        } else { ContentUnavailableView("This item is gone", systemImage: "wrench.and.screwdriver") }
    }
    @ViewBuilder private func details(_ a: Asset) -> some View {
        let rows: [(String, String)] = [
            (a.category == .vehicle ? "VIN" : "Serial number", a.serial), ("Location", a.location), ("Bought", a.purchasedAt.map(Words.date) ?? ""), ("Warranty until", a.warrantyUntil.map(Words.date) ?? ""), ("Notes", a.notes),
        ].filter { !$0.1.isEmpty }
        if !rows.isEmpty { Card { VStack(spacing: 10) { ForEach(rows, id: \.0) { row in LabeledContent(row.0) { Text(row.1).textSelection(.enabled) } } } } }
    }
}

private struct LogRow: View {
    let log: UpkeepLog
    var body: some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 2) {
                Text(log.title.isEmpty ? log.kind.label : log.title)
                Text([Words.date(log.doneAt), log.provider, log.mileage.map(Region.distance) ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")).font(.footnote).foregroundStyle(Color.muted)
                if !log.notes.isEmpty { Text(log.notes).font(.footnote).foregroundStyle(Color.muted) }
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 4) {
                Pill(log.kind.label, .accent(log.kind.color))
                if let cost = log.costCents { Text(Region.money(cost)).font(.subheadline) }
            }
        }.contentShape(.rect)
    }
}

struct AssetEditor: View {
    @State private var asset: Asset
    @State private var emoji: String
    private let oldEmoji: String
    @Environment(Store.self) private var store
    init(asset: Asset, in store: Store) {
        _asset = State(initialValue: asset)
        oldEmoji = store.assetIcons.first { $0.id == asset.id }?.emoji ?? ""
        _emoji = State(initialValue: oldEmoji)
    }
    var body: some View {
        let isVehicle = asset.category == .vehicle
        EditorSheet(title: "Item", canSave: !asset.name.allSatisfy(\.isWhitespace), save: save) {
            SwiftUI.Section {
                HStack(spacing: 12) {
                    EmojiField(emoji: Binding { emoji.isEmpty ? asset.category.emoji : emoji } set: { emoji = $0 })
                    TextField("Name", text: $asset.name)
                }
                Picker("Kind", selection: $asset.category) { ForEach(AssetCategory.allCases) { Text("\($0.emoji) \($0.label)").tag($0) } }
                if !isVehicle { TextField("Where is it?", text: $asset.location) }
            }
            SwiftUI.Section {
                TextField(isVehicle ? "Make" : "Brand", text: $asset.brand)
                TextField("Model", text: $asset.model)
                TextField(isVehicle ? "VIN" : "Serial number", text: $asset.serial).autocorrectionDisabled()
                if isVehicle {
                    NumberField(title: "Year", value: $asset.year)
                    TextField("License plate", text: $asset.plate).autocorrectionDisabled()
                    NumberField(title: "Odometer", value: $asset.odometer, unit: Region.distanceUnit)
                }
            }
            SwiftUI.Section {
                OptionalDate(title: "Bought", at: $asset.purchasedAt)
                OptionalDate(title: "Warranty until", at: $asset.warrantyUntil)
                TextField("Notes", text: $asset.notes, axis: .vertical)
            }
        }
    }
    private func save() throws {
        try store.saveAsset(asset)
        if emoji != oldEmoji { try store.setIcon(of: asset, emoji: emoji.isEmpty ? nil : emoji) }
    }
}

struct UpkeepTaskEditor: View {
    @State var task: UpkeepTask
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        EditorSheet(title: "Upkeep", canSave: !task.title.allSatisfy(\.isWhitespace), save: {
            try store.save(task)
            if task.remind { app.needsAlerts() }
        }) {
            SwiftUI.Section {
                TextField("What needs doing?", text: $task.title)
                Picker("Item", selection: $task.assetId) {
                    Text("Around the house").tag(String?.none)
                    ForEach(store.assets) { Text($0.name).tag(String?.some($0.id)) }
                }
            }
            SwiftUI.Section {
                Stepper("Every \(task.intervalValue)", value: $task.intervalValue, in: 1...999)
                Picker("Unit", selection: $task.intervalUnit) { ForEach(IntervalUnit.allCases) { Text($0.label).tag($0) } }.pickerStyle(.segmented)
                if store.assets.first(where: { $0.id == task.assetId })?.category == .vehicle { NumberField(title: "Or every", value: $task.intervalDistance, unit: Region.distanceUnit) }
                if let last = task.lastDoneAt {
                    DatePicker("Last done", selection: Binding { Date(millis: last) } set: { task.lastDoneAt = $0.millis }, displayedComponents: .date)
                } else { DatePicker("First due", selection: Binding { Date(millis: task.startAt) } set: { task.startAt = Days.start($0.millis) }, displayedComponents: .date) }
                Toggle("Remind me", isOn: $task.remind)
            }
            TextField("Notes", text: $task.notes, axis: .vertical)
            if store.upkeepTasks.contains(where: { $0.id == task.id }) {
                Button("Delete upkeep", role: .destructive) { app.run("Upkeep deleted") { try store.delete(task) }; dismiss() }
            }
        }
    }
}

struct UpkeepLogEditor: View {
    @State var log: UpkeepLog
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        EditorSheet(title: "Log", canSave: !log.title.allSatisfy(\.isWhitespace), save: { try store.saveLog(log) }) {
            SwiftUI.Section {
                TextField("What was done?", text: $log.title)
                Picker("Item", selection: $log.assetId) {
                    Text("Around the house").tag(String?.none)
                    ForEach(store.assets) { Text($0.name).tag(String?.some($0.id)) }
                }
                Picker("Kind", selection: $log.kind) { ForEach(LogKind.allCases) { Text($0.label).tag($0) } }
                DatePicker("Done", selection: Binding { Date(millis: log.doneAt) } set: { log.doneAt = $0.millis }, displayedComponents: .date)
            }
            SwiftUI.Section {
                MoneyField(title: "Cost", cents: $log.costCents)
                TextField("Who did it?", text: $log.provider)
                if store.assets.first(where: { $0.id == log.assetId })?.category == .vehicle { NumberField(title: "Odometer", value: $log.mileage, unit: Region.distanceUnit) }
                TextField("Notes", text: $log.notes, axis: .vertical)
            }
            if store.upkeepLogs.contains(where: { $0.id == log.id }) {
                Button("Delete from history", role: .destructive) { app.run("Deleted from history") { try store.delete(log) }; dismiss() }
            }
        }
    }
}
