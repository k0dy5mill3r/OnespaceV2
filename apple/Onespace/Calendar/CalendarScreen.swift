import OnespaceCore
import SwiftUI

/// Events, countdowns, project targets and upkeep. Reminders have their own place.
struct CalendarScreen: View {
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(Router.self) private var router
    @Environment(\.horizontalSizeClass) private var width
    @State private var month = Days.monthStart(nowMillis)
    @State private var day = Days.start(nowMillis)

    private struct Entry: Identifiable { let id: String, day: Millis, color: Color, emoji: String, title: String, line: String, open: () -> Void }

    var body: some View {
        let grid = Days.grid(month), end = Days.add(1, to: grid.last!)
        let events = app.events.events(from: grid[0], to: end), entries = Dictionary(grouping: entries(from: grid[0], to: end), by: \.day)
        let layout = width == .regular ? AnyLayout(HStackLayout(alignment: .top, spacing: 20)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 14))
        ScreenScroll {
            layout {
                VStack(spacing: 8) {
                    HStack {
                        Text(Words.month(month)).font(.title2.weight(.semibold))
                        Spacer()
                        Button("Today") { (month, day) = (Days.monthStart(nowMillis), Days.start(nowMillis)) }
                        arrow("Earlier month", "chevron.left", -1)
                        arrow("Later month", "chevron.right", 1)
                    }
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 2), count: 7), spacing: 2) {
                        ForEach(grid.prefix(7), id: \.self) { Text(Words.weekday($0).prefix(3)).font(.caption).foregroundStyle(Color.muted).accessibilityHidden(true) }
                        ForEach(grid, id: \.self) { at in cell(at, (events.filter { on(at, $0) }.map(\.color) + (entries[at] ?? []).map(\.color)).prefix(4)) }
                    }
                }
                .padding(14).background(Color.card, in: .rect(cornerRadius: 22))
                .gesture(DragGesture(minimumDistance: 40).onEnded { if abs($0.translation.width) > 2 * abs($0.translation.height) { go($0.translation.width < 0 ? 1 : -1) } })
                VStack(alignment: .leading, spacing: 10) {
                    let events = events.filter { on(day, $0) }, entries = entries[day] ?? []
                    SectionHeader(title: Words.day(day), count: events.count + entries.count)
                    if !app.events.isAllowed { CalendarAccess() } else if events.isEmpty && entries.isEmpty { Hint("Nothing on this day.") }
                    if !events.isEmpty { Card { VStack(alignment: .leading, spacing: 12) { ForEach(events) { EventRow(event: $0) } } } }
                    ForEach(entries) { entry in
                        Button(action: entry.open) { NearCard(emoji: entry.emoji, color: entry.color, title: entry.title, line: entry.line, pill: "", pillColor: entry.color, progress: 0) }.buttonStyle(.plain)
                    }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .navigationTitle("Calendar").navigationBarTitleDisplayMode(.inline)
        .toolbar { Button("New event", systemImage: "plus") { router.sheet = .event(Date(millis: Days.at(minutes: 9 * 60, on: day))) } }
    }

    private func go(_ delta: Int) {
        month = Days.addMonths(delta, to: month)
        day = Days.monthStart(nowMillis) == month ? Days.start(nowMillis) : month
    }
    private func arrow(_ label: String, _ icon: String, _ delta: Int) -> some View {
        Button { go(delta) } label: { Image(systemName: icon).frame(width: 40, height: 44).contentShape(.rect) }.accessibilityLabel(label)
    }
    /// An all-day event ends at the last day's midnight or just before it.
    private func on(_ day: Millis, _ e: CalendarEvent) -> Bool { e.start.millis < Days.add(1, to: day) && (e.end.millis > day || e.start.millis >= day) }

    private func cell(_ at: Millis, _ colors: ArraySlice<Color>) -> some View {
        let isDay = at == day, isToday = at == Days.start(nowMillis), inMonth = Days.monthStart(at) == month
        return Button { day = at } label: {
            VStack(spacing: 4) {
                Text(Date(millis: at).formatted(.dateTime.day())).fontWeight(isToday ? .bold : .regular).foregroundStyle(isDay ? Color.onPrimarySoft : isToday ? Color.accentColor : inMonth ? Color.ink : Color.muted.opacity(0.5))
                HStack(spacing: 3) { ForEach(Array(colors.enumerated()), id: \.offset) { Circle().fill($0.element).frame(width: 5, height: 5) } }.frame(height: 5)
            }.frame(maxWidth: .infinity, minHeight: 48).background(isDay ? Color.primarySoft : .clear, in: .rect(cornerRadius: 14)).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityLabel(Words.dateLong(at)).accessibilityValue(colors.isEmpty ? "" : "Has entries").accessibilityAddTraits(isDay ? .isSelected : [])
    }

    private func entries(from: Millis, to: Millis) -> [Entry] {
        var out = store.countdowns.flatMap { c in c.occurrences(from: from, to: to).map { at in
            Entry(id: "\(c.id)-\(at)", day: Days.start(at), color: .accent(c.colorIndex), emoji: c.emoji, title: c.title, line: c.allDay ? "Countdown" : Words.time(at)) { router.sheet = .countdown(c) }
        } }
        out += store.projects.compactMap { p in p.targetDate.flatMap { at in p.status == .done ? nil : Entry(id: p.id, day: Days.start(at), color: .accent(p.colorIndex), emoji: p.emoji, title: p.displayTitle, line: "Project target") { router.open(.projects, [.project(p.id)]) } } }
        out += store.upkeepItems().flatMap { item in item.tasks.map { t in
            Entry(id: t.id, day: Days.start(t.due), color: t.color, emoji: "🔧", title: t.task.title, line: item.name) { router.open(.upkeep, [.upkeepItem(item.id)]) }
        } }
        return out
    }
}

struct EventRow: View {
    let event: CalendarEvent
    var body: some View {
        HStack(spacing: 12) {
            Capsule().fill(event.color).frame(width: 4, height: 36)
            VStack(alignment: .leading, spacing: 2) {
                Text(event.title.isEmpty ? "Untitled event" : event.title).lineLimit(2)
                Text([event.allDay ? "All day" : "\(Words.time(event.start.millis)) – \(Words.time(event.end.millis))", event.place].filter { !$0.isEmpty }.joined(separator: " · ")).font(.footnote).foregroundStyle(Color.muted).lineLimit(1)
            }
        }.accessibilityElement(children: .combine)
    }
}

/// Asks for the device's calendars, or says where to allow them once that was refused.
struct CalendarAccess: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    var body: some View {
        Card {
            VStack(alignment: .leading, spacing: 10) {
                Text("Show the calendars on this \(UIDevice.current.model) here, iCloud and Google included.").font(.subheadline).foregroundStyle(Color.muted)
                if app.events.access == .notDetermined { Button("Show my calendars") { Task { await app.events.ask() } } } else if let url = URL(string: UIApplication.openSettingsURLString) { Button("Allow in Settings") { openURL(url) } }
            }
        }
    }
}
