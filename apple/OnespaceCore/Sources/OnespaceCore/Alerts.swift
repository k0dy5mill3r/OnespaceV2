import Foundation

public struct Alert: Equatable, Sendable {
    public let id: String, title: String, body: String, at: Millis
    /// What a tap opens.
    public let target: Target
    public enum Target: Equatable, Sendable { case reminder(String), countdowns, upkeep }
}

extension Store {
    /// Every alert still ahead, soonest first, worded like the other apps'. iOS keeps 64 pending ones per app; the rest follow at the next change or start.
    public func upcomingAlerts(now: Millis = nowMillis, limit: Int = 60) -> [Alert] {
        var out: [Alert] = []
        for r in reminders {
            guard r.completedAt == nil, let at = r.alertAt, at > now else { continue }
            let note = r.notes.split(separator: "\n", omittingEmptySubsequences: false).first.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
            out.append(Alert(id: "reminder-\(r.id)", title: (r.flagged ? "🚩 " : "") + r.title, body: [r.hasTime ? Words.time(at) : "Today", note].filter { !$0.isEmpty }.joined(separator: ": "), at: at, target: .reminder(r.id)))
        }
        for c in countdowns {
            guard let minutes = c.remindMinutesBefore else { continue }
            let lead = minutes * 60_000
            var target = c.lands(now: now)
            if target - lead <= now && c.repeat != .none { target = c.next(after: target + 1) }
            guard target - lead > now else { continue }
            let when = c.allDay ? Words.date(target) : "\(Words.date(target)), \(Words.time(target))"
            out.append(Alert(id: "countdown-\(c.id)", title: "\(c.emoji) \(c.title)", body: "\(c.title) \(Countdown.leadText(minutes)) (\(when))", at: target - lead, target: .countdowns))
        }
        // One upkeep alert at 9 AM on each day something comes due, and tomorrow for anything already late.
        let first = Days.at(minutes: 9 * 60, on: now) > now ? Days.start(now) : Days.add(1, to: Days.start(now))
        for (day, tasks) in Dictionary(grouping: upkeepTasks.filter(\.remind).sorted { $0.nextDue < $1.nextDue }, by: { max(first, Days.start($0.nextDue)) }) {
            out.append(Alert(id: "upkeep-\(day)", title: tasks.count == 1 ? "Upkeep due: \(tasks[0].title)" : "\(tasks.count) upkeep tasks are due",
                             body: tasks.prefix(5).map(\.title).joined(separator: ", "), at: Days.at(minutes: 9 * 60, on: day), target: .upkeep))
        }
        return Array(out.sorted { ($0.at, $0.id) < ($1.at, $1.id) }.prefix(limit))
    }
}
