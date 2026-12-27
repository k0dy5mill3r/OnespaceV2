import Foundation

/// Most urgent first.
public enum DueStatus: Int, Comparable, Sendable {
    case overdue, today, soon, later
    public static func < (a: Self, b: Self) -> Bool { a.rawValue < b.rawValue }
    public var label: String { switch self { case .overdue: "Overdue"; case .today: "Due today"; case .soon: "Due soon"; case .later: "On track" } }
}

extension UpkeepTask {
    public var nextDue: Millis {
        guard let last = lastDoneAt else { return startAt }
        let n = max(1, intervalValue)
        return switch intervalUnit {
        case .days: Days.add(n, to: last)
        case .weeks: Days.add(7 * n, to: last)
        case .months: Days.addMonths(n, to: last)
        case .years: Days.addYears(n, to: last)
        }
    }
    public var intervalLabel: String {
        let unit = String(intervalUnit.rawValue.lowercased().dropLast())
        let time = intervalValue == 1 ? "Every \(unit)" : "Every \(intervalValue) \(unit)s"
        return intervalDistance.map { $0 > 0 ? "\(time) or \(Region.distance($0))" : time } ?? time
    }
}

/// A task, with when it's due by date or by the odometer.
public struct DueTask: Identifiable, Equatable {
    public let task: UpkeepTask, asset: Asset?, due: Millis, daysUntil: Int, status: DueStatus, distanceLeft: Int?
    /// The odometer, not the date, makes it due first.
    public let byDistance: Bool
    /// How far through its interval it is, 0 just done to 1 due.
    public let elapsed: Double
    public var id: String { task.id }

    public init(_ task: UpkeepTask, _ asset: Asset?, now: Millis = nowMillis) {
        (self.task, self.asset) = (task, asset)
        due = task.nextDue
        daysUntil = Days.between(now, due)
        let byDate: DueStatus = daysUntil < 0 ? .overdue : daysUntil == 0 ? .today : daysUntil <= 7 ? .soon : .later
        if let interval = task.intervalDistance, interval > 0, let last = task.lastDoneDistance, let odometer = asset?.odometer { distanceLeft = last + interval - odometer } else { distanceLeft = nil }
        let byOdometer: DueStatus? = distanceLeft.map { $0 <= 0 ? .overdue : $0 <= 500 ? .soon : .later }
        byDistance = byOdometer.map { $0 < byDate } ?? false
        status = byDistance ? byOdometer! : byDate
        let start = task.lastDoneAt ?? task.createdAt
        let part = byDistance ? 1 - Double(distanceLeft!) / Double(task.intervalDistance!) : due <= start ? 1 : Double(now - start) / Double(due - start)
        elapsed = min(1, max(0, part))
    }

    /// "Due Feb 11, 2027", with the distance when the odometer counts too.
    public var dateText: String {
        guard let left = distanceLeft, !byDistance, left > 0 else { return "Due \(Words.date(due))" }
        return "Due \(Words.date(due)) or in \(Region.distance(left))"
    }
    /// What's left: "in 62 days", "Due today", "Overdue by 3 days", or the distance when that's what makes it due.
    public var countdownText: String {
        if byDistance, let left = distanceLeft { return left < 0 ? "Overdue by \(Region.distance(-left))" : left == 0 ? "Due now" : "in \(Region.distance(left))" }
        let days = Words.count(abs(daysUntil), "day")
        return daysUntil < 0 ? "Overdue by \(days)" : daysUntil == 0 ? "Due today" : "in \(days)"
    }
}

/// A thing with its schedule and history.
public struct UpkeepItem: Identifiable, Equatable {
    /// The group for upkeep that isn't tied to one item.
    public static let generalId = "general"
    public let asset: Asset?, tasks: [DueTask], logs: [UpkeepLog]
    public init(asset: Asset?, tasks: [DueTask] = [], logs: [UpkeepLog] = []) { (self.asset, self.tasks, self.logs) = (asset, tasks, logs) }
    public var id: String { asset?.id ?? Self.generalId }
    public var name: String { asset.map { $0.name.trimmingCharacters(in: .whitespaces).isEmpty ? "Untitled item" : $0.name } ?? "Around the house" }
    public var spent: Int { logs.reduce(0) { $0 + ($1.costCents ?? 0) } }
    public var line: String {
        guard let asset else { return "Upkeep not tied to one item" }
        let make = [asset.brand, asset.model].filter { !$0.isEmpty }.joined(separator: " ")
        let parts = asset.category == .vehicle ? [asset.year.map(String.init) ?? "", make, asset.plate, asset.odometer.map(Region.distance) ?? ""] : [asset.location, make]
        let line = parts.filter { !$0.isEmpty }.joined(separator: ", ")
        return line.isEmpty ? asset.category.label : line
    }
}

public struct QuickTask: Identifiable, Sendable {
    public let title: String, value: Int, unit: IntervalUnit
    public var distance: Int?
    public var id: String { title }

    public static func suggestions(vehicle: Bool) -> [QuickTask] {
        guard vehicle else {
            return [
                .init(title: "Replace HVAC filter", value: 3, unit: .months), .init(title: "Test smoke & CO alarms", value: 6, unit: .months), .init(title: "Clean gutters", value: 6, unit: .months),
                .init(title: "Flush water heater", value: 1, unit: .years), .init(title: "Clean dryer vent", value: 1, unit: .years), .init(title: "Clean fridge coils", value: 1, unit: .years),
                .init(title: "Service furnace / AC", value: 1, unit: .years), .init(title: "Clean range hood filter", value: 3, unit: .months),
            ]
        }
        func d(_ miles: Int, _ km: Int) -> Int { Region.distanceUnit == "km" ? km : miles }
        return [
            .init(title: "Oil change", value: 6, unit: .months, distance: d(5_000, 8_000)), .init(title: "Rotate tires", value: 6, unit: .months, distance: d(7_500, 12_000)),
            .init(title: "Engine air filter", value: 1, unit: .years, distance: d(15_000, 24_000)), .init(title: "Cabin air filter", value: 1, unit: .years, distance: d(15_000, 24_000)),
            .init(title: "Inspect brakes", value: 1, unit: .years, distance: d(12_000, 20_000)), .init(title: "Replace wiper blades", value: 1, unit: .years),
            .init(title: "Check tire pressure", value: 1, unit: .months), .init(title: "Coolant flush", value: 5, unit: .years, distance: d(60_000, 100_000)),
            .init(title: "Transmission fluid", value: 4, unit: .years, distance: d(60_000, 100_000)), .init(title: "Replace battery", value: 4, unit: .years),
            .init(title: "Renew registration", value: 1, unit: .years), .init(title: "State inspection", value: 1, unit: .years),
        ]
    }
}

extension Store {
    /// Every item, then "Around the house" for the rest when there is any.
    public func upkeepItems(now: Millis = nowMillis) -> [UpkeepItem] {
        let known = Set(assets.map(\.id))
        func build(_ asset: Asset?) -> UpkeepItem {
            func mine(_ id: String?) -> Bool { asset.map { $0.id == id } ?? !(id.map(known.contains) ?? false) }
            return UpkeepItem(asset: asset, tasks: upkeepTasks.filter { mine($0.assetId) }.map { DueTask($0, asset, now: now) }.sorted { ($0.status.rawValue, $0.due) < ($1.status.rawValue, $1.due) },
                              logs: upkeepLogs.filter { mine($0.assetId) })
        }
        let general = build(nil)
        return assets.map(build) + (general.tasks.isEmpty && general.logs.isEmpty ? [] : [general])
    }
    /// What's late or due within a week.
    public func dueUpkeep(now: Millis = nowMillis) -> [DueTask] {
        upkeepItems(now: now).flatMap(\.tasks).filter { $0.status != .later }.sorted { ($0.status.rawValue, $0.due) < ($1.status.rawValue, $1.due) }
    }

    public func draftTask(for asset: Asset?, _ quick: QuickTask? = nil) -> UpkeepTask {
        UpkeepTask(assetId: asset?.id, title: quick?.title ?? "", intervalValue: quick?.value ?? 3, intervalUnit: quick?.unit ?? .months,
                   intervalDistance: quick?.distance, lastDoneDistance: quick?.distance == nil ? nil : asset?.odometer)
    }

    /// A vehicle's reading after work logged at `mileage`. Back-dated logs don't turn the odometer back.
    private func reading(_ assetId: String?, _ mileage: Int?, at: Millis) -> [Statement] {
        guard var asset = assets.first(where: { $0.id == assetId }), let mileage, mileage >= asset.odometer ?? 0 else { return [] }
        (asset.odometer, asset.odometerAt) = (mileage, at)
        return [.upsert(asset)]
    }
    public func saveLog(_ log: UpkeepLog) throws { try write([.upsert(log)] + reading(log.assetId, log.mileage, at: log.doneAt)) }

    /// Marks a task done now and records it in the history.
    @discardableResult
    public func complete(_ task: UpkeepTask, mileage: Int? = nil) throws -> Undo {
        let log = UpkeepLog(assetId: task.assetId, taskId: task.id, title: task.title, mileage: mileage)
        let asset = assets.first { $0.id == task.assetId }
        var done = task
        done.lastDoneAt = log.doneAt
        done.lastDoneDistance = mileage ?? task.lastDoneDistance
        try write([.upsert(log), .upsert(done)] + reading(task.assetId, mileage, at: log.doneAt))
        return { [weak self] in try self?.write([.delete("upkeep_logs", log.id), .upsert(task)] + (asset.map { [.upsert($0)] } ?? [])) }
    }

    /// Saves an item, and when its odometer was read.
    public func saveAsset(_ asset: Asset) throws {
        let old = assets.first { $0.id == asset.id }
        var a = asset
        a.name = a.name.trimmingCharacters(in: .whitespacesAndNewlines)
        if a.odometer != old?.odometer { a.odometerAt = a.odometer == nil ? nil : nowMillis }
        try write([.upsert(a)])
    }
    /// Deletes an item with its schedule. Its history stays, under "Around the house".
    public func deleteAsset(_ asset: Asset) throws -> Undo {
        let tasks = upkeepTasks.filter { $0.assetId == asset.id }, logs = upkeepLogs.filter { $0.assetId == asset.id }, icon = assetIcons.first { $0.id == asset.id }
        try write(tasks.map { .delete("upkeep_tasks", $0.id) } + [.delete("assets", asset.id)])
        return { [weak self] in
            let back: [Statement] = [.upsert(asset)] + tasks.map { .upsert($0) } + logs.map { .upsert($0) } + (icon.map { [.upsert($0)] } ?? [])
            try self?.write(back)
        }
    }

    /// Sets an item's own emoji, or with nil goes back to its kind's.
    public func setIcon(of asset: Asset, emoji: String?) throws {
        let old = assetIcons.first { $0.id == asset.id }
        try write([emoji.map { .upsert(AssetIcon(id: asset.id, emoji: $0, iconPhoto: nil)) } ?? .delete("asset_icons", asset.id)])
        if let photo = old?.iconPhoto { storage.remove(.projectPhotos, photo) }
    }
}
