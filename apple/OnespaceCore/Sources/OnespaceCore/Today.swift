import Foundation

/// What Today shows and in what order, kept in the setting the other apps use.
public enum TodaySection: String, CaseIterable, Identifiable, Sendable {
    case weather = "WEATHER", quickActions = "QUICK_ACTIONS", pinnedNotes = "PINNED_NOTES", schedule = "SCHEDULE", reminders = "REMINDERS", countdowns = "COUNTDOWNS", upkeep = "UPKEEP"
    public var id: String { rawValue }
    public var label: String {
        switch self {
        case .weather: "Weather"; case .quickActions: "Quick actions"; case .pinnedNotes: "Pinned notes"; case .schedule: "Today's schedule"
        case .reminders: "Reminders"; case .countdowns: "Coming up"; case .upkeep: "Upkeep"
        }
    }
    static let standard: [TodaySection] = [.weather, .quickActions, .schedule, .reminders, .countdowns, .upkeep, .pinnedNotes]
}

public struct TodaySlot: Identifiable, Equatable, Sendable {
    public let section: TodaySection
    public var visible: Bool
    public var id: String { section.id }

    /// Saved as "WEATHER,!QUICK_ACTIONS,…", where "!" hides one. Unknown names are skipped; sections it doesn't name show up after the one they follow by default.
    public static func decode(_ saved: String?) -> [TodaySlot] {
        guard let saved, !saved.allSatisfy(\.isWhitespace) else { return TodaySection.standard.map { TodaySlot(section: $0, visible: true) } }
        var out: [TodaySlot] = []
        for raw in saved.split(separator: ",").map({ $0.trimmingCharacters(in: .whitespaces) }) {
            let hidden = raw.hasPrefix("!")
            if let section = TodaySection(rawValue: hidden ? String(raw.dropFirst()) : raw), !out.contains(where: { $0.section == section }) { out.append(TodaySlot(section: section, visible: !hidden)) }
        }
        for (i, section) in TodaySection.allCases.enumerated() where !out.contains(where: { $0.section == section }) {
            let before = i == 0 ? nil : out.firstIndex { $0.section == TodaySection.allCases[i - 1] }
            out.insert(TodaySlot(section: section, visible: true), at: before.map { $0 + 1 } ?? 0)
        }
        return out
    }
    /// Recent notes is gone, so it's saved hidden: the Kotlin app would add it back shown.
    public static func encode(_ slots: [TodaySlot]) -> String { (slots.map { ($0.visible ? "" : "!") + $0.section.rawValue } + ["!RECENT_NOTES"]).joined(separator: ",") }
}

extension Store {
    /// The day in one line.
    public func summary(events: Int, now: Millis = nowMillis) -> String {
        let due = dueReminders(now: now).count, upkeep = dueUpkeep(now: now), late = upkeep.count { $0.status == .overdue }
        var parts: [String] = []
        if events > 0 { parts.append("\(Words.count(events, "event")) left today") }
        if due > 0 { parts.append("\(Words.count(due, "reminder")) due") }
        if late > 0 { parts.append("\(Words.count(late, "upkeep task")) overdue") } else if !upkeep.isEmpty { parts.append("\(Words.count(upkeep.count, "upkeep task")) this week") }
        if let next = upcomingCountdowns(now: now).first {
            let days = Days.between(now, next.lands(now: now))
            parts.append(days <= 0 ? "\(next.title) is today" : days == 1 ? "\(next.title) is tomorrow" : "\(next.title) in \(days) days")
        }
        return parts.isEmpty ? "Everything's in its place." : parts.joined(separator: " · ")
    }
}

public func greeting(name: String, now: Millis = nowMillis) -> String {
    let hour = Days.minutes(of: now) / 60, name = name.trimmingCharacters(in: .whitespaces)
    let hello = switch hour { case 5..<12: "Good morning"; case 12..<17: "Good afternoon"; case 17..<22: "Good evening"; default: "Hello" }
    return name.isEmpty ? hello : "\(hello), \(name)"
}
