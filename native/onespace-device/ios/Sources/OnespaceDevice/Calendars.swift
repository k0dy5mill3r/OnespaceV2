import EventKit
import UIKit

/// Calendars from the accounts on the phone.
final class Calendars {
    private let store = EKEventStore()

    static func permission() -> String {
        let status = EKEventStore.authorizationStatus(for: .event)
        if #available(iOS 17.0, *), status == .fullAccess { return "granted" }
        switch status {
        case .authorized: return "granted"
        case .notDetermined: return "prompt"
        default: return "denied"
        }
    }

    func ask(_ done: @escaping () -> Void) {
        if #available(iOS 17.0, *) {
            store.requestFullAccessToEvents { _, _ in done() }
        } else {
            store.requestAccess(to: .event) { _, _ in done() }
        }
    }

    private func color(_ calendar: EKCalendar?) -> String {
        var (r, g, b, a): (CGFloat, CGFloat, CGFloat, CGFloat) = (0.5, 0.5, 0.5, 1)
        if let color = calendar?.cgColor { UIColor(cgColor: color).getRed(&r, green: &g, blue: &b, alpha: &a) }
        let byte = { (v: CGFloat) in Int((min(max(v, 0), 1) * 255).rounded()) }
        return String(format: "#%02x%02x%02x", byte(r), byte(g), byte(b))
    }

    func list() -> [[String: Any]] {
        let first = store.defaultCalendarForNewEvents?.calendarIdentifier
        return store.calendars(for: .event).map { c in
            let account = c.source?.title ?? ""
            return [
                "id": c.calendarIdentifier, "name": c.title, "account": account, "isGoogle": account.lowercased().contains("gmail"),
                "color": color(c), "writable": c.allowsContentModifications, "primary": c.calendarIdentifier == first
            ]
        }
    }

    private func date(_ ms: Double) -> Date { Date(timeIntervalSince1970: ms / 1000) }
    private func ms(_ date: Date) -> Double { (date.timeIntervalSince1970 * 1000).rounded() }

    func events(from: Double, to: Double) -> [[String: Any]] {
        let range = store.predicateForEvents(withStart: date(from), end: date(to), calendars: nil)
        return store.events(matching: range).sorted { $0.startDate < $1.startDate }.map { e in
            var (begin, end): (Date, Date) = (e.startDate, e.endDate)
            if e.isAllDay {
                // Ends a second before midnight here. Onespace wants the midnight after the last day.
                let days = Calendar.current
                begin = days.startOfDay(for: begin)
                end = days.date(byAdding: .day, value: 1, to: days.startOfDay(for: end.addingTimeInterval(-1))) ?? end
            }
            return [
                "id": e.eventIdentifier ?? "", "calendarId": e.calendar?.calendarIdentifier ?? "", "title": (e.title ?? "").isEmpty ? "(No title)" : e.title!,
                "begin": ms(begin), "end": ms(end), "allDay": e.isAllDay, "location": e.location ?? "", "description": e.notes ?? "", "color": color(e.calendar)
            ]
        }
    }

    func add(calendar: String, title: String, begin: Double, end: Double, allDay: Bool, location: String, notes: String) throws {
        let event = EKEvent(eventStore: store)
        event.calendar = store.calendar(withIdentifier: calendar) ?? store.defaultCalendarForNewEvents
        event.title = title
        event.isAllDay = allDay
        event.startDate = date(begin)
        event.endDate = allDay ? date(end).addingTimeInterval(-1) : date(end)
        event.location = location
        event.notes = notes
        try store.save(event, span: .thisEvent)
    }

    func remove(_ id: String, at begin: Double) throws {
        let range = store.predicateForEvents(withStart: date(begin).addingTimeInterval(-60), end: date(begin).addingTimeInterval(86_400), calendars: nil)
        guard let event = store.events(matching: range).first(where: { $0.eventIdentifier == id && abs($0.startDate.timeIntervalSince1970 * 1000 - begin) < 60_000 }) ?? store.event(withIdentifier: id) else { return }
        try store.remove(event, span: .thisEvent)
    }
}
