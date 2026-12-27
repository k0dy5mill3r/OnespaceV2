import OnespaceCore
import SwiftUI

struct CountdownsScreen: View {
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(Router.self) private var router
    @State private var category = Holiday.Category.holidays
    var body: some View {
        let next = store.upcomingCountdowns(), past = store.pastCountdowns(), taken = Set(store.countdowns.compactMap(\.holiday))
        let ideas = Holidays.upcoming().filter { $0.category == category && !taken.contains($0.id) }
        ScreenScroll {
            SectionHeader(title: "Coming up", count: next.count)
            if next.isEmpty { Hint("Count down to a trip, a birthday or one of the days below.") }
            CardGrid { ForEach(next) { CountdownCard(countdown: $0) } }
            SectionHeader(title: "Suggestions")
            ScrollView(.horizontal) { HStack { ForEach(Holiday.Category.allCases, id: \.self) { c in
                Button(c.rawValue) { category = c }.buttonStyle(.bordered).buttonBorderShape(.capsule).tint(c == category ? .accentColor : .gray).accessibilityAddTraits(c == category ? .isSelected : [])
            } } }.scrollIndicators(.hidden)
            CardGrid {
                ForEach(ideas) { h in
                    Button { app.run { try store.save(Countdown(title: h.name, emoji: h.emoji, colorIndex: h.color, targetAt: h.date, repeat: .yearly, notes: h.note, holiday: h.id)) } } label: {
                        HStack(spacing: 12) {
                            IconSquare(emoji: h.emoji, color: .accent(h.color))
                            VStack(alignment: .leading, spacing: 2) { Text(h.label).fontWeight(.medium).lineLimit(1); Text(Words.day(h.date)).font(.subheadline).foregroundStyle(Color.muted) }
                            Spacer()
                            Image(systemName: "plus").foregroundStyle(Color.accentColor)
                        }.padding(12).background(Color.card, in: .rect(cornerRadius: 22)).contentShape(.rect)
                    }.buttonStyle(.plain).accessibilityHint("Adds a countdown")
                }
            }
            if !past.isEmpty {
                SectionHeader(title: "Passed", count: past.count, color: .muted)
                CardGrid { ForEach(past) { CountdownCard(countdown: $0) } }
            }
        }
        .navigationTitle("Countdowns")
        .toolbar { Button("New countdown", systemImage: "plus") { router.sheet = .countdown(nil) } }
    }
}

struct CountdownCard: View {
    let countdown: Countdown
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    var body: some View {
        let c = countdown, at = c.lands(), days = Days.between(nowMillis, at), past = c.isPast()
        Button { app.router.sheet = .countdown(c) } label: {
            NearCard(emoji: c.emoji, color: .accent(c.colorIndex), title: c.title, line: c.allDay ? Words.day(at) : "\(Words.day(at)), \(Words.time(at))",
                     pill: past ? "\(Words.count(-days, "day")) ago" : days == 0 ? "Today" : days == 1 ? "Tomorrow" : "\(days) days", pillColor: past ? .accent(7) : Nearness(days: days).color, progress: past ? 0 : Nearness.bar(days: days))
        }
        .buttonStyle(.plain)
        .contextMenu { Button("Delete", systemImage: "trash", role: .destructive) { app.run("Countdown deleted") { try store.delete(c) } } }
    }
}

struct CountdownEditor: View {
    @State var countdown: Countdown
    @Environment(AppModel.self) private var app
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        EditorSheet(title: "Countdown", canSave: !countdown.title.allSatisfy(\.isWhitespace), save: save) {
            SwiftUI.Section {
                HStack(spacing: 12) { EmojiField(emoji: $countdown.emoji); TextField("What are you waiting for?", text: $countdown.title) }
                ColorRow(color: $countdown.colorIndex)
            }
            SwiftUI.Section {
                DatePicker("When", selection: Binding { Date(millis: countdown.targetAt) } set: {
                    countdown.targetAt = $0.millis
                    countdown.holiday = nil // its own date now, not the holiday's
                }, displayedComponents: countdown.allDay ? .date : [.date, .hourAndMinute])
                Toggle("All day", isOn: $countdown.allDay)
                Picker("Repeat", selection: $countdown.repeat) { ForEach(Repeat.allCases) { Text($0.label).tag($0) } }
                Picker("Alert", selection: $countdown.remindMinutesBefore) {
                    ForEach(Countdown.alertChoices, id: \.minutes) { Text($0.label).tag($0.minutes) }
                    if let own = countdown.remindMinutesBefore, !Countdown.alertChoices.contains(where: { $0.minutes == own }) { Text("\(own) minutes before").tag(Int?.some(own)) }
                }
            }
            TextField("Notes", text: $countdown.notes, axis: .vertical)
            if store.countdowns.contains(where: { $0.id == countdown.id }) {
                Button("Delete countdown", role: .destructive) { app.run("Countdown deleted") { try store.delete(countdown) }; dismiss() }
            }
        }
    }
    private func save() throws {
        var c = countdown
        c.title = c.title.trimmingCharacters(in: .whitespacesAndNewlines)
        if c.allDay { c.targetAt = Days.start(c.targetAt) }
        try store.save(c)
        if c.remindMinutesBefore != nil { app.needsAlerts() }
    }
}
