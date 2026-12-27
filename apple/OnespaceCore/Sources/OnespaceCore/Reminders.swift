import Foundation

/// Dates, times, priority and flags read out of a typed reminder, so "Call plumber tomorrow at 3pm !!" becomes "Call plumber",
/// tomorrow, 3:00 PM, medium priority. Unrecognized words stay in the title. The same rules as `src/data/reminders.ts`.
public struct QuickAdd: Equatable, Sendable {
    public var title: String
    /// Local midnight.
    public var day: Millis?
    /// Minutes after midnight.
    public var time: Int?
    public var priority = Priority.none
    public var flagged = false

    private static let weekdays: [String: Int] = [
        "sunday": 0, "sun": 0, "monday": 1, "mon": 1, "tuesday": 2, "tue": 2, "tues": 2, "wednesday": 3, "wed": 3,
        "thursday": 4, "thu": 4, "thur": 4, "thurs": 4, "friday": 5, "fri": 5, "saturday": 6, "sat": 6,
    ]

    /// "5pm", "5:30pm", "17:00", "5" followed by "pm", or "at 5". Returns the minutes and how many words it took.
    private static func time(_ token: String, next: String?, afterAt: Bool) -> (minutes: Int, words: Int)? {
        let joined = next == "am" || next == "pm" ? token + next! : token
        guard let m = joined.wholeMatch(of: #/(\d{1,2})(?::(\d{2}))?(am|pm|a|p)?/#), var hour = Int(m.1) else { return nil }
        let half = m.3.map(String.init) ?? "", minute = m.2.flatMap { Int($0) } ?? 0
        if half.isEmpty && m.2 == nil {
            guard afterAt, (1...12).contains(hour) else { return nil } // a bare number is only a time after "at"
            if hour <= 6 { hour += 12 } // "at 5" means 5 PM; "at 9" means 9 AM
            return (hour % 24 * 60, 1)
        }
        if minute > 59 { return nil }
        if half.hasPrefix("p") && (1...11).contains(hour) { hour += 12 }
        if half.hasPrefix("a") && hour == 12 { hour = 0 }
        return hour > 23 ? nil : (hour * 60 + minute, joined == token ? 1 : 2)
    }

    public init(_ input: String, now: Millis = nowMillis) {
        let today = Days.start(now), weekday = Days.weekday(of: today)
        let words = input.split(whereSeparator: \.isWhitespace).map(String.init)
        let lower = words.map { w in
            var w = w.lowercased()
            while w.hasSuffix(",") || w.hasSuffix(".") { w.removeLast() }
            return w
        }
        var used: Set<Int> = []
        title = ""
        func following(_ day: Int) -> Millis { Days.add((day - weekday + 6) % 7 + 1, to: today) }

        var i = 0
        while i < words.count {
            defer { i += 1 }
            let w = lower[i], prev = i > 0 ? lower[i - 1] : nil, next = i + 1 < words.count ? lower[i + 1] : nil
            func take(_ also: String...) {
                used.insert(i)
                if let prev, also.contains(prev) { used.insert(i - 1) }
            }
            if w == "today" {
                day = today
                take("on", "due")
            } else if w == "tonight" {
                day = today
                time = time ?? 20 * 60
                take()
            } else if w == "tomorrow" || w == "tmrw" {
                day = Days.add(1, to: today)
                take("due")
            } else if w == "week" && prev == "next" {
                day = following(1)
                take("next")
            } else if w == "weekend" && (prev == "this" || prev == "next") {
                let saturday = Days.add((6 - weekday + 7) % 7, to: today)
                day = prev == "next" && (weekday == 6 || weekday == 0) ? Days.add(7, to: saturday) : saturday
                take("this", "next")
            } else if let named = Self.weekdays[w], ["on", "next", "this", "by"].contains(prev ?? "") || i == words.count - 1 || next == "at" {
                day = following(named)
                take("on", "next", "this", "by")
            } else if w == "noon" {
                time = 12 * 60
                take("at")
            } else if ["!", "!!", "!!!"].contains(w) {
                priority = [.low, .medium, .high][w.count - 1]
                take()
            } else if w == "#flag" || w == "#flagged" || w == "🚩" {
                flagged = true
                take()
            } else if let found = Self.time(w, next: next, afterAt: prev == "at") {
                time = found.minutes
                take("at")
                if found.words == 2 {
                    i += 1
                    used.insert(i)
                }
            }
        }
        // A time on its own means the next time it comes around.
        if let time, day == nil { day = time < Days.minutes(of: now) ? Days.add(1, to: today) : today }
        title = words.indices.filter { !used.contains($0) }.map { words[$0] }.joined(separator: " ")
        if title.isEmpty { title = input.trimmingCharacters(in: .whitespacesAndNewlines) }
    }
}

extension ReminderRepeat {
    func next(after day: Millis) -> Millis {
        switch self {
        case .none: return day
        case .daily: return Days.add(1, to: day)
        case .weekdays:
            var next = Days.add(1, to: day)
            while [0, 6].contains(Days.weekday(of: next)) { next = Days.add(1, to: next) }
            return next
        case .weekly: return Days.add(7, to: day)
        case .monthly: return Days.addMonths(1, to: day)
        case .yearly: return Days.addYears(1, to: day)
        }
    }
}

extension Reminder {
    public func isOverdue(now: Millis = nowMillis) -> Bool {
        guard completedAt == nil, let dueAt else { return false }
        return hasTime ? dueAt < now : Days.start(dueAt) < Days.start(now)
    }
    /// When to notify: at the time, or 9 AM on the day for reminders without one.
    var alertAt: Millis? { dueAt.map { hasTime ? $0 : Days.at(minutes: 9 * 60, on: $0) } }

    public func dueLabel(now: Millis = nowMillis) -> String? {
        guard let dueAt else { return nil }
        let days = Days.between(now, dueAt)
        let day = switch days {
        case 0: "Today"
        case 1: "Tomorrow"
        case -1: "Yesterday"
        case 2..<7: Words.weekday(dueAt)
        default: Words.short(dueAt, now: now)
        }
        return hasTime ? "\(day), \(Words.time(dueAt))" : day
    }
}

public struct ReminderSection: Identifiable, Equatable {
    public let title: String, items: [Reminder], isLate: Bool
    public var id: String { title }
    init(_ title: String, _ items: [Reminder], isLate: Bool = false) { (self.title, self.items, self.isLate) = (title, items, isLate) }
}

extension Store {
    public func subtasks(of id: String) -> [Reminder] { reminders.filter { $0.parentId == id } }

    private func byDue(_ a: Reminder, _ b: Reminder) -> Bool { (a.dueAt ?? .max, a.sortOrder) < (b.dueAt ?? .max, b.sortOrder) }

    /// What's due, by day, then what has no date. Every open task that isn't only in a project is in here.
    public func openReminders(now: Millis = nowMillis) -> [ReminderSection] {
        var out: [(String, [Reminder])] = []
        for r in reminders.filter({ $0.parentId == nil && $0.completedAt == nil && ($0.dueAt != nil || $0.projectId == nil) }).sorted(by: byDue) {
            let days = r.dueAt.map { Days.between(now, $0) }
            let key = switch days {
            case nil: "No date"
            case let d? where d < 0: "Overdue"
            case 0?: "Today"
            case 1?: "Tomorrow"
            case let d? where d < 7: Words.day(r.dueAt!)
            default: Words.month(r.dueAt!)
            }
            if out.last?.0 == key { out[out.count - 1].1.append(r) } else { out.append((key, [r])) }
        }
        return out.map { ReminderSection($0.0, $0.1, isLate: $0.0 == "Overdue") }
    }

    public func reminders(in list: String) -> [ReminderSection] {
        let all = reminders.filter { $0.parentId == nil && $0.listId == list }
        return [ReminderSection("To do", all.filter { $0.completedAt == nil }), ReminderSection("Completed", all.filter { $0.completedAt != nil }.sorted { $0.completedAt! > $1.completedAt! })]
            .filter { !$0.items.isEmpty }
    }
    public var finishedReminders: [Reminder] { reminders.filter { $0.parentId == nil && $0.completedAt != nil }.sorted { $0.completedAt! > $1.completedAt! } }
    public func openCount(in list: String) -> Int { reminders.count { $0.parentId == nil && $0.listId == list && $0.completedAt == nil } }

    /// Due today or late.
    public func dueReminders(now: Millis = nowMillis) -> [Reminder] {
        reminders.filter { $0.parentId == nil && $0.completedAt == nil && $0.dueAt.map { Days.between(now, $0) <= 0 } ?? false }.sorted(by: byDue)
    }

    public func draftReminder(listId: String? = nil, projectId: String? = nil, dueAt: Millis? = nil, parentId: String? = nil) -> Reminder {
        Reminder(listId: listId, projectId: projectId, dueAt: dueAt, sortOrder: nextSort(reminders.map(\.sortOrder)), parentId: parentId)
    }

    /// Adds a reminder from typed text. The other values apply where the text doesn't say.
    @discardableResult
    public func quickAdd(_ text: String, listId: String? = nil, projectId: String? = nil, dueAt: Millis? = nil) throws -> Reminder? {
        guard !text.allSatisfy(\.isWhitespace) else { return nil }
        let q = QuickAdd(text)
        var r = draftReminder(listId: listId, projectId: projectId, dueAt: dueAt)
        (r.title, r.priority, r.flagged) = (q.title, q.priority, q.flagged)
        if let day = q.day { (r.dueAt, r.hasTime) = (q.time.map { Days.at(minutes: $0, on: day) } ?? day, q.time != nil) }
        try write([.insert(r)])
        return r
    }

    public func saveReminder(_ reminder: Reminder) throws {
        var r = reminder
        r.title = r.title.trimmingCharacters(in: .whitespacesAndNewlines)
        r.updatedAt = nowMillis
        if let due = r.dueAt { if !r.hasTime { r.dueAt = Days.start(due) } } else { (r.hasTime, r.repeat) = (false, .none) }
        try write([.upsert(r)])
    }

    /// Marks a reminder and its open subtasks done, or moves a repeating one to its next date.
    @discardableResult
    public func complete(_ r: Reminder, now: Millis = nowMillis) throws -> Undo {
        let once = r.repeat == .none || r.dueAt == nil
        // Done once, the open subtasks are done too. Repeating, the finished ones start over.
        let subtasks = subtasks(of: r.id).filter { ($0.completedAt == nil) == once }
        let undo: Undo = { [weak self] in try self?.write(([r] + subtasks).map { .upsert($0) }) }
        if once {
            try write(([r] + subtasks).map { .update("reminders", $0.id, [("completedAt", now), ("updatedAt", now)]) })
            return undo
        }
        var next = r.repeat.next(after: Days.start(r.dueAt!))
        while next < Days.start(now) { next = r.repeat.next(after: next) }
        let due = r.hasTime ? Days.at(minutes: Days.minutes(of: r.dueAt!), on: next) : next
        try write([.update("reminders", r.id, [("dueAt", due), ("updatedAt", now)])]
            + subtasks.map { .update("reminders", $0.id, [("completedAt", Int?.none), ("updatedAt", now)]) })
        return undo
    }
    public func uncomplete(_ r: Reminder) throws { try write([.update("reminders", r.id, [("completedAt", Int?.none), ("updatedAt", nowMillis)])]) }

    /// Photo files stay until the next start, so undo can bring the pictures back.
    private func deleteReminders(_ doomed: [Reminder], list: ReminderList? = nil) throws -> Undo {
        var ids = Set(doomed.map(\.id))
        let subtasks = reminders.filter { r in r.parentId.map(ids.contains) ?? false && !ids.contains(r.id) }
        ids.formUnion(subtasks.map(\.id))
        let photos = reminderPhotos.filter { ids.contains($0.reminderId) }
        // Project tasks filed in a deleted list stay with their project.
        let detached = list.map { l in reminders.filter { $0.listId == l.id && !ids.contains($0.id) } } ?? []
        try write(Statement.delete("reminders", where: "id", in: Array(ids))
            + detached.map { .update("reminders", $0.id, [("listId", String?.none)]) }
            + (list.map { [.delete("reminder_lists", $0.id)] } ?? []))
        return { [weak self] in
            let rows: [Statement] = (list.map { [.upsert($0)] } ?? []) + (doomed + subtasks + detached).map { .upsert($0) } + photos.map { .upsert($0) }
            try self?.write(rows)
        }
    }
    public func deleteReminder(_ r: Reminder) throws -> Undo { try deleteReminders([r]) }
    public func deleteList(_ list: ReminderList) throws -> Undo { try deleteReminders(reminders.filter { $0.listId == list.id && $0.projectId == nil }, list: list) }
    public func clearFinished() throws -> Undo { try deleteReminders(finishedReminders) }

    public func draftList() -> ReminderList { ReminderList(sortOrder: nextSort(reminderLists.map(\.sortOrder))) }

    /// First run: the starter lists, the same ones on every device.
    func seedLists() throws {
        guard reminderLists.isEmpty else { return }
        let starters = [("Reminders", "📌", 0), ("Home", "🏠", 3), ("Groceries", "🛒", 2)]
        try write(starters.enumerated().map { i, l in
            .insert(ReminderList(id: stableId("list", l.0), title: l.0, emoji: l.1, colorIndex: l.2, sortOrder: Double(i + 1), createdAt: 0))
        })
    }
    /// Photos of deleted reminders wait until the next start, so deleting could be undone.
    func sweepReminderPhotos() {
        let used = Set(reminderPhotos.map(\.file))
        for name in storage.names(in: .reminderPhotos) where !used.contains(name) { storage.remove(.reminderPhotos, name) }
    }
}
