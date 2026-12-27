import Foundation
import Testing
@testable import OnespaceCore

/// The rules must answer what the shared app's answer, or the same data would look different on another device.
@MainActor struct ParityTests {
    let shared: Fixture
    init() throws { shared = try Fixture.load() }

    @Test func schemaIsRooms() throws {
        // From the Kotlin app's own schema file, when the whole repository is here.
        let json = URL(fileURLWithPath: #filePath).appendingPathComponent("../../../../../legacy/android-native/app/schemas/app.onespace.data.db.OnespaceDatabase/12.json").standardized
        guard let data = try? Data(contentsOf: json) else { return }
        struct File: Decodable {
            struct Index: Decodable { let createSql: String }
            struct Entity: Decodable { let tableName: String, createSql: String, indices: [Index]? }
            struct DB: Decodable { let version: Int, identityHash: String, entities: [Entity] }
            let database: DB
        }
        let room = try JSONDecoder().decode(File.self, from: data).database
        #expect(room.version == Schema.version)
        #expect(room.identityHash == Schema.roomIdentityHash)
        let sql = room.entities.flatMap { e in ([e.createSql] + (e.indices ?? []).map(\.createSql)).map { $0.replacingOccurrences(of: "${TABLE_NAME}", with: e.tableName) } }
        #expect(Set(sql) == Set(Schema.create))
    }

    @Test func stableIds() {
        for s in shared.stable { #expect((s.parts.count == 1 ? stableId(s.parts[0]) : stableId(s.parts[0], s.parts[1])) == s.id) }
    }

    @Test func holidays() {
        for (id, dates) in shared.holidays {
            #expect((2025...2032).map { Holidays.date(id, in: $0) } == dates, "\(id)")
        }
        #expect(Set(Holidays.upcoming(after: Days.of(2026, 1, 1) - 1, us: true).map(\.id)) == Set(shared.holidays.keys))
        #expect(Holidays.upcoming(after: Days.of(2026, 12, 27), us: true).first { $0.id == "super-bowl" }?.label == "Super Bowl LXI")
    }

    @Test func quickAdd() {
        for q in shared.quick {
            let mine = QuickAdd(q.text, now: shared.now)
            #expect(mine.title == q.title, "\(q.text)")
            #expect(mine.day == q.day, "\(q.text)")
            #expect(mine.time == q.time, "\(q.text)")
            #expect(mine.priority.rawValue == q.priority, "\(q.text)")
            #expect(mine.flagged == q.flagged, "\(q.text)")
        }
    }

    @Test func countdowns() {
        for c in shared.countdowns {
            let mine = Countdown(targetAt: c.targetAt, repeat: Repeat(rawValue: c.repeat)!, holiday: c.holiday)
            #expect(mine.next(after: shared.now) == c.next, "\(c.repeat) \(c.holiday ?? "")")
        }
        // The last day of the month stays that where it can.
        #expect(Countdown(targetAt: Days.of(2024, 1, 31), repeat: .monthly).next(after: Days.of(2026, 3, 5)) == Days.of(2026, 3, 31))
    }

    @Test func money() {
        #expect(Region.parseMoney("$1,299.99") == 129_999)
        #expect(Region.parseMoney("129,9") == 12_990)
        #expect(Region.parseMoney("12") == 1200)
        #expect(Region.parseMoney(".5") == 50)
        #expect(Region.parseMoney("abc") == nil)
        #expect(Region.parseMoney("1.2.3") == nil)
        #expect(Region.moneyInput(1205) == "12.05")
    }

    @Test func today() {
        let slots = TodaySlot.decode("UPKEEP,!WEATHER,RECENT_NOTES")
        #expect(slots.first?.section == .upkeep)
        #expect(slots.first { $0.section == .weather }?.visible == false)
        #expect(Set(slots.map(\.section)) == Set(TodaySection.allCases))
        #expect(TodaySlot.decode(TodaySlot.encode(slots)) == slots)
        #expect(TodaySlot.decode(nil).map(\.section) == TodaySection.standard)
    }
}
