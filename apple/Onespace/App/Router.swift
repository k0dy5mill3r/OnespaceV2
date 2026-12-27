import OnespaceCore
import SwiftUI

enum Place: String, CaseIterable, Identifiable {
    case today, notes, calendar, countdowns, reminders, projects, upkeep
    var id: String { rawValue }
    var label: String { rawValue.capitalized }
    var icon: String {
        switch self {
        case .today: "sun.max"; case .notes: "book.closed"; case .calendar: "calendar"; case .countdowns: "hourglass"
        case .reminders: "bell"; case .projects: "hammer"; case .upkeep: "wrench.and.screwdriver"
        }
    }
}

/// The phone's five tabs. Two of them hold two sections, with a switch on top.
enum TabGroup: String, CaseIterable, Identifiable {
    case today, notes, calendar, plan, upkeep
    var id: String { rawValue }
    var label: String { rawValue.capitalized }
    var icon: String { self == .plan ? "checklist" : sections[0].icon }
    var sections: [Place] {
        switch self {
        case .today: [.today]; case .notes: [.notes]; case .calendar: [.calendar, .countdowns]
        case .plan: [.reminders, .projects]; case .upkeep: [.upkeep]
        }
    }
    init(_ section: Place) { self = Self.allCases.first { $0.sections.contains(section) }! }
}

/// A screen inside a section.
enum Route: Hashable {
    case note(String), trash, reminderList(String), finishedReminders, project(String), upkeepItem(String)
}

enum Sheet: Identifiable {
    case search, settings, customizeToday
    /// Nil makes a new one.
    case reminder(Reminder?), reminderList(ReminderList?), countdown(Countdown?), project(Project?), asset(Asset?), upkeepTask(UpkeepTask), upkeepLog(UpkeepLog), expense(ProjectExpense), event(Date)
    case look(Page), movePage(Page), linkNote(Project)

    var id: String {
        switch self {
        case .search: "search"; case .settings: "settings"; case .customizeToday: "customize"
        case .reminder(let r): "reminder-\(r?.id ?? "")"; case .reminderList(let l): "list-\(l?.id ?? "")"; case .countdown(let c): "countdown-\(c?.id ?? "")"
        case .project(let p): "project-\(p?.id ?? "")"; case .asset(let a): "asset-\(a?.id ?? "")"; case .upkeepTask(let t): "task-\(t.id)"; case .upkeepLog(let l): "log-\(l.id)"
        case .expense(let e): "expense-\(e.id)"; case .event(let d): "event-\(d.timeIntervalSince1970)"
        case .look(let p): "look-\(p.id)"; case .movePage(let p): "move-\(p.id)"; case .linkNote(let p): "link-\(p.id)"
        }
    }
}

/// What's open. It's the same for the phone's tabs and the iPad's sidebar, so resizing the window keeps your place.
@MainActor @Observable
final class Router {
    var section = Place.today { didSet { lastShown[TabGroup(section)] = section } }
    private var lastShown: [TabGroup: Place] = [:]
    private var paths: [Place: [Route]] = [:]
    var sheet: Sheet?

    func path(of section: Place) -> Binding<[Route]> {
        Binding { self.paths[section] ?? [] } set: { self.paths[section] = $0 }
    }
    /// Which of a tab's sections shows.
    func shown(in group: TabGroup) -> Place { lastShown[group] ?? group.sections[0] }
    var current: Route? { paths[section]?.last }

    /// `routes` replace what was open in the section; nil keeps it, or goes back to its start when it's already showing.
    func open(_ section: Place, _ routes: [Route]? = nil) {
        if let routes { paths[section] = routes } else if self.section == section { paths[section] = [] }
        self.section = section
        sheet = nil
    }
    func push(_ route: Route) { paths[section, default: []].append(route) }
    /// Takes a page that's gone off every section's screens.
    func close(note ids: Set<String>) {
        for section in Place.allCases { paths[section]?.removeAll { if case .note(let id) = $0 { ids.contains(id) } else { false } } }
    }
    func pop() { _ = paths[section]?.popLast() }
}
