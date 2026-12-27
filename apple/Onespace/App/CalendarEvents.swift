import EventKit
import EventKitUI
import OnespaceCore
import SwiftUI

struct CalendarEvent: Identifiable, Equatable {
    let id: String, title: String, start: Date, end: Date, allDay: Bool, color: Color, place: String
}

/// The device's own calendars, which hold iCloud, Google and the rest. Onespace shows them and stores none of it.
@MainActor @Observable
final class CalendarEvents {
    @ObservationIgnored let store = EKEventStore()
    private(set) var access = EKEventStore.authorizationStatus(for: .event)
    /// Goes up when the calendars change, so screens ask again.
    private(set) var revision = 0
    @ObservationIgnored private var watcher: NSObjectProtocol?

    init() {
        watcher = NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: store, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.revision += 1 }
        }
    }

    var isAllowed: Bool { access == .fullAccess }
    func refresh() {
        let now = EKEventStore.authorizationStatus(for: .event)
        if now != access { (access, revision) = (now, revision + 1) }
    }
    func ask() async {
        _ = try? await store.requestFullAccessToEvents()
        refresh()
    }

    func events(from: Millis, to: Millis) -> [CalendarEvent] {
        _ = revision
        guard isAllowed else { return [] }
        return store.events(matching: store.predicateForEvents(withStart: Date(millis: from), end: Date(millis: to), calendars: nil)).map { e in
            CalendarEvent(id: "\(e.eventIdentifier ?? e.calendarItemIdentifier)-\(e.startDate.timeIntervalSince1970)", title: e.title ?? "", start: e.startDate, end: e.endDate, allDay: e.isAllDay,
                          color: Color(cgColor: e.calendar?.cgColor ?? UIColor.systemBlue.cgColor), place: e.location ?? "")
        }.sorted { ($0.allDay ? 0 : 1, $0.start) < ($1.allDay ? 0 : 1, $1.start) }
    }
}

/// The system's own form for a new event.
struct EventForm: UIViewControllerRepresentable {
    let day: Date
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss

    func makeUIViewController(context: Context) -> EKEventEditViewController {
        let event = EKEvent(eventStore: app.events.store)
        event.startDate = day
        event.endDate = day.addingTimeInterval(3600)
        event.calendar = app.events.store.defaultCalendarForNewEvents
        let form = EKEventEditViewController()
        form.eventStore = app.events.store
        form.event = event
        form.editViewDelegate = context.coordinator
        return form
    }
    func updateUIViewController(_ form: EKEventEditViewController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator { dismiss() } }

    final class Coordinator: NSObject, EKEventEditViewDelegate {
        let done: () -> Void
        init(done: @escaping () -> Void) { self.done = done }
        func eventEditViewController(_ controller: EKEventEditViewController, didCompleteWith action: EKEventEditViewAction) { done() }
    }
}
