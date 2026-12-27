import OnespaceCore
import SwiftUI

struct TodayScreen: View {
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(AppSettings.self) private var settings
    @Environment(Router.self) private var router

    var body: some View {
        TimelineView(.everyMinute) { _ in
            let now = nowMillis, events = app.events.events(from: Days.start(now), to: Days.add(1, to: Days.start(now)))
            ScreenScroll(maxWidth: 808) {
                Button { router.sheet = .search } label: {
                    Label("Search everything", systemImage: "magnifyingglass").foregroundStyle(Color.muted).frame(maxWidth: .infinity, minHeight: 48, alignment: .leading).padding(.horizontal, 18).background(Color.search, in: .capsule)
                }.buttonStyle(.plain)
                VStack(alignment: .leading, spacing: 4) {
                    Text(Words.day(now)).font(.subheadline).foregroundStyle(Color.muted)
                    Text(greeting(name: settings.string(.userName) ?? "", now: now)).font(.title.weight(.semibold))
                    Text(store.summary(events: events.count { $0.end > .now })).font(.subheadline).foregroundStyle(Color.muted)
                }.padding(.vertical, 4)
                ForEach(TodaySlot.decode(settings.string(.todayLayout)).filter(\.visible)) { TodayPart(part: $0.section, now: now, events: events) }
                Button("Customize", systemImage: "slider.horizontal.3") { router.sheet = .customizeToday }.font(.subheadline).frame(maxWidth: .infinity, minHeight: 44)
            }
        }
        .navigationTitle("Today")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Settings", systemImage: "gearshape") { router.sheet = .settings } } }
    }
}

private struct TodayPart: View {
    let part: TodaySection, now: Millis, events: [CalendarEvent]
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(Router.self) private var router

    var body: some View {
        switch part {
        case .weather: EmptyView()
        case .quickActions:
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 80, maximum: 140), spacing: 8)], spacing: 8) {
                tile("Note", "square.and.pencil", 4) { app.newNote() }
                tile("Draw", "pencil.tip.crop.circle", 0) { app.newNote(drawing: true) }
                tile("Reminder", "bell", 2) { router.sheet = .reminder(store.draftReminder(dueAt: Days.start(now))) }
                tile("Event", "calendar.badge.plus", 1) { router.sheet = .event(.now) }
                tile("Countdown", "hourglass", 5) { router.sheet = .countdown(nil) }
                tile("Project", "hammer", 6) { router.sheet = .project(nil) }
                tile("Upkeep", "wrench.and.screwdriver", 3) { router.sheet = .upkeepLog(UpkeepLog(assetId: nil)) }
            }
        case .pinnedNotes:
            let notes = PageSort.title.apply(store.pages.filter { $0.isFavorite && $0.trashedAt == nil && !$0.isContainer })
            if !notes.isEmpty {
                SectionHeader(title: "Pinned notes", count: notes.count)
                CardGrid {
                    ForEach(notes) { page in
                        Button { router.open(.notes, [.note(page.id)]) } label: {
                            HStack(spacing: 12) { Text(page.emoji).font(.title3); Text(page.displayTitle).fontWeight(.medium).lineLimit(1); Spacer(minLength: 0) }
                                .padding(.horizontal, 14).frame(height: 56).background(Color.accent(page.color).opacity(0.14), in: .rect(cornerRadius: 18))
                        }.buttonStyle(.plain)
                    }
                }
            }
        case .schedule:
            SectionHeader(title: "Today's schedule", count: events.count) { Button("Calendar") { router.open(.calendar, []) } }
            if !app.events.isAllowed { CalendarAccess() } else if events.isEmpty { Hint("Nothing on the calendar today.") } else {
                Card { VStack(alignment: .leading, spacing: 12) { ForEach(events) { EventRow(event: $0) } } }
            }
        case .reminders:
            let due = store.dueReminders(now: now)
            SectionHeader(title: "Reminders", count: due.count) { Button("All") { router.open(.reminders, []) } }
            QuickAddField(prompt: "Add a reminder for today", dueAt: Days.start(now))
            if !due.isEmpty { ReminderCard(items: due) }
        case .countdowns:
            let next = store.upcomingCountdowns(now: now).prefix(3)
            if !next.isEmpty {
                SectionHeader(title: "Coming up", count: next.count) { Button("All") { router.open(.countdowns, []) } }
                CardGrid { ForEach(next) { CountdownCard(countdown: $0) } }
            }
        case .upkeep:
            let due = store.dueUpkeep(now: now)
            if !due.isEmpty {
                SectionHeader(title: "Upkeep", count: due.count) { Button("All") { router.open(.upkeep, []) } }
                DueCard(tasks: due)
            }
        }
    }
    private func tile(_ label: String, _ icon: String, _ color: Int, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 8) {
                Image(systemName: icon).font(.title3).foregroundStyle(Color.accent(color)).frame(height: 24)
                Text(label).font(.footnote.weight(.medium)).lineLimit(1).minimumScaleFactor(0.8)
            }
            .frame(maxWidth: .infinity, minHeight: 76).background(Color.card, in: .rect(cornerRadius: 20)).contentShape(.rect)
        }.buttonStyle(.plain)
    }
}

struct CustomizeToday: View {
    @Environment(AppSettings.self) private var settings
    @Environment(\.dismiss) private var dismiss
    @State private var slots: [TodaySlot] = []
    @State private var weather: (at: Int, slot: TodaySlot)?

    var body: some View {
        NavigationStack {
            List {
                ForEach($slots) { $slot in Toggle(slot.section.label, isOn: $slot.visible) }.onMove { slots.move(fromOffsets: $0, toOffset: $1) }
            }
            .environment(\.editMode, .constant(.active))
            .navigationTitle("Customize Today").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .onAppear {
            slots = TodaySlot.decode(settings.string(.todayLayout))
            // This app has no weather. Its place is kept for the apps that do.
            if let at = slots.firstIndex(where: { $0.section == .weather }) { weather = (at, slots.remove(at: at)) }
        }
        .onChange(of: slots) { old, now in
            guard !old.isEmpty else { return }
            var all = now
            if let weather { all.insert(weather.slot, at: min(weather.at, all.count)) }
            let text = TodaySlot.encode(all)
            if text != settings.string(.todayLayout) { settings.set(.todayLayout, text) }
        }
    }
}
