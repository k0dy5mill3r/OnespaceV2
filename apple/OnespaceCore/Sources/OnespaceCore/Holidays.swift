import Foundation

/// Days suggested as countdowns. Rules and ids are the other apps' (`src/data/holidays.ts`); countdowns store the ids.
public struct Holiday: Identifiable, Sendable {
    public enum Category: String, CaseIterable, Sendable {
        case holidays = "Holidays", faith = "Faith & culture", seasons = "Seasons", sports = "Sports", shopping = "Shopping", fun = "Fun days"
    }
    public let id: String
    /// What the countdown is called.
    public let name: String
    /// How this year's one is shown, e.g. "Super Bowl LXI".
    public let label: String
    public let emoji: String, color: Int, category: Category, date: Millis, note: String
}

public enum Holidays {
    private struct Rule: Sendable {
        let category: Holiday.Category, usOnly: Bool, id: String, name: String, emoji: String, color: Int
        /// Nil in years it doesn't happen.
        let on: @Sendable (Int) -> Millis?
        let note: String
        let label: (@Sendable (Int) -> String)?
        init(_ category: Holiday.Category, usOnly: Bool, _ id: String, _ name: String, _ emoji: String, _ color: Int, _ on: @escaping @Sendable (Int) -> Millis?,
             note: String = "", label: (@Sendable (Int) -> String)? = nil) {
            (self.category, self.usOnly, self.id, self.name, self.emoji, self.color, self.on, self.note, self.label) = (category, usOnly, id, name, emoji, color, on, note, label)
        }
    }

    /// Every suggestion's next date after `today`, soonest first. US-only days are left out elsewhere.
    public static func upcoming(after today: Millis = nowMillis, us: Bool = Region.isUS) -> [Holiday] {
        let year = Days.year(of: today)
        return rules.filter { us || !$0.usOnly }.compactMap { r in
            // A few years ahead, for ones that skip years.
            for y in year...(year + 3) {
                if let date = r.on(y), date > today {
                    return Holiday(id: r.id, name: r.name, label: r.label?(y) ?? r.name, emoji: r.emoji, color: r.color, category: r.category, date: date, note: r.note)
                }
            }
            return nil
        }.sorted { $0.date < $1.date }
    }

    /// The date of a suggestion in a year, or nil if it doesn't happen then or isn't known.
    static func date(_ id: String, in year: Int) -> Millis? { rules.first { $0.id == id }?.on(year) }

    // MARK: Finding a day. Weekdays: 0 is Sunday.

    private static func add(_ days: Int, _ day: Millis) -> Millis { Days.add(days, to: day) }
    /// The nth given weekday of a month.
    private static func nth(_ year: Int, _ month: Int, _ n: Int, _ weekday: Int) -> Millis {
        let first = Days.of(year, month, 1)
        return add((weekday - Days.weekday(of: first) + 7) % 7 + (n - 1) * 7, first)
    }
    private static func last(_ year: Int, _ month: Int, _ weekday: Int) -> Millis {
        let end = add(-1, Days.addMonths(1, to: Days.of(year, month, 1)))
        return add(-((Days.weekday(of: end) - weekday + 7) % 7), end)
    }
    private static func thanksgiving(_ year: Int) -> Millis { nth(year, 11, 4, 4) }

    /// Western Easter Sunday, by the anonymous Gregorian algorithm.
    static func easter(_ year: Int) -> Millis {
        let a = year % 19, b = year / 100, c = year % 100
        let d = b / 4, e = b % 4, f = (b + 8) / 25, g = (b - f + 1) / 3
        let h = (19 * a + b - d - g + 15) % 30
        let i = c / 4, k = c % 4
        let l = (32 + 2 * e + 2 * i - h - k) % 7
        let m = (a + 11 * h + 22 * l) / 451
        let n = h + l - 7 * m + 114
        return Days.of(year, n / 31, n % 31 + 1)
    }

    /// March equinox, June solstice, September, December (Meeus, table 27.B; within about an hour).
    private static func seasonStart(_ year: Int, _ which: Int) -> Millis {
        let seasons = [
            [2451623.80984, 365242.37404, 0.05169, -0.00411, -0.00057], [2451716.56767, 365241.62603, 0.00325, 0.00888, -0.0003],
            [2451810.21715, 365242.01767, -0.11575, 0.00337, 0.00078], [2451900.05952, 365242.74049, -0.06223, -0.00823, 0.00032],
        ]
        let y = Double(year - 2000) / 1000
        let julian = seasons[which].reversed().reduce(0) { $0 * y + $1 }
        return Days.start(Int((julian - 2440587.5) * 86_400_000))
    }

    static func roman(_ n: Int) -> String {
        let parts = [(1000, "M"), (900, "CM"), (500, "D"), (400, "CD"), (100, "C"), (90, "XC"), (50, "L"), (40, "XL"), (10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I")]
        var n = n, out = ""
        for (value, letters) in parts { while n >= value { n -= value; out += letters } }
        return out
    }

    /// The first day in a Gregorian year that has this month and day in another calendar.
    private static func find(_ calendar: Calendar.Identifier, _ year: Int, _ month: Int, _ day: Int) -> Millis? {
        var other = Calendar(identifier: calendar), utc = Calendar(identifier: .gregorian)
        other.timeZone = .gmt
        utc.timeZone = .gmt
        guard let start = utc.date(from: DateComponents(year: year, month: 1, day: 1, hour: 12)) else { return nil }
        for n in 0..<366 {
            let noon = start.addingTimeInterval(Double(n) * 86_400), at = other.dateComponents([.month, .day], from: noon)
            guard at.month == month, at.day == day, at.isLeapMonth != true else { continue }
            let g = utc.dateComponents([.year, .month, .day], from: noon)
            return g.year == year ? Days.of(year, g.month!, g.day!) : nil
        }
        return nil
    }
    private static func eveOf(_ day: Millis?) -> Millis? { day.map { add(-1, $0) } }
    /// Foundation counts months from Tishri, with Adar I always in sixth place: Kislev is 3 and Nisan 8 in every year.
    private static func hebrew(_ year: Int, _ month: Int, _ day: Int) -> Millis? { find(.hebrew, year, month, day) }
    private static func islamic(_ year: Int, _ month: Int, _ day: Int) -> Millis? { find(.islamicUmmAlQura, year, month, day) }

    /// Published dates: calendar libraries can be a day off when the new moon falls near midnight in Beijing.
    private static func lunarNewYear(_ year: Int) -> Millis? {
        let known = [2025: (1, 29), 2026: (2, 17), 2027: (2, 6), 2028: (1, 26), 2029: (2, 13), 2030: (2, 3), 2031: (1, 23), 2032: (2, 11), 2033: (1, 31), 2034: (2, 19), 2035: (2, 8),
                     2036: (1, 28), 2037: (2, 15), 2038: (2, 4), 2039: (1, 24), 2040: (2, 12)]
        return known[year].map { Days.of(year, $0.0, $0.1) } ?? find(.chinese, year, 1, 1)
    }
    private static func taxDay(_ year: Int) -> Millis {
        let day = Days.of(year, 4, 15), weekday = Days.weekday(of: day)
        return add(weekday == 6 ? 2 : weekday == 0 ? 1 : 0, day)
    }

    private static let moon = "The exact day depends on the moon and can differ by a day where you are."
    private static let sundown = "Begins at sundown the evening before."

    private static let rules: [Rule] = [
        Rule(.holidays, usOnly: false, "new-year-s-day", "New Year's Day", "🎆", 2, { Days.of($0, 1, 1) }),
        Rule(.holidays, usOnly: true, "martin-luther-king-jr-day", "Martin Luther King Jr. Day", "🕊️", 4, { nth($0, 1, 3, 1) }),
        Rule(.holidays, usOnly: false, "valentine-s-day", "Valentine's Day", "❤️", 1, { Days.of($0, 2, 14) }),
        Rule(.holidays, usOnly: true, "presidents-day", "Presidents' Day", "🇺🇸", 4, { nth($0, 2, 3, 1) }),
        Rule(.holidays, usOnly: false, "st-patrick-s-day", "St. Patrick's Day", "🍀", 3, { Days.of($0, 3, 17) }),
        Rule(.holidays, usOnly: false, "easter", "Easter", "🐣", 5, { easter($0) }),
        Rule(.holidays, usOnly: true, "mother-s-day", "Mother's Day", "💐", 1, { nth($0, 5, 2, 0) }),
        Rule(.holidays, usOnly: true, "memorial-day", "Memorial Day", "🇺🇸", 4, { last($0, 5, 1) }),
        Rule(.holidays, usOnly: true, "father-s-day", "Father's Day", "👔", 4, { nth($0, 6, 3, 0) }),
        Rule(.holidays, usOnly: true, "juneteenth", "Juneteenth", "✊🏾", 2, { Days.of($0, 6, 19) }),
        Rule(.holidays, usOnly: true, "independence-day", "Independence Day", "🎆", 4, { Days.of($0, 7, 4) }),
        Rule(.holidays, usOnly: true, "labor-day", "Labor Day", "🛠️", 0, { nth($0, 9, 1, 1) }),
        Rule(.holidays, usOnly: true, "grandparents-day", "Grandparents Day", "👵", 1, { add(6, nth($0, 9, 1, 1)) }),
        Rule(.holidays, usOnly: true, "columbus-day", "Columbus Day / Indigenous Peoples' Day", "🧭", 6, { nth($0, 10, 2, 1) }),
        Rule(.holidays, usOnly: false, "halloween", "Halloween", "🎃", 2, { Days.of($0, 10, 31) }),
        // Federal elections: the Tuesday after the first Monday in November, in even years.
        Rule(.holidays, usOnly: true, "election-day", "Election Day", "🗳️", 4, { $0 % 2 == 0 ? add(1, nth($0, 11, 1, 1)) : nil }),
        Rule(.holidays, usOnly: true, "veterans-day", "Veterans Day", "🎖️", 4, { Days.of($0, 11, 11) }),
        Rule(.holidays, usOnly: true, "thanksgiving", "Thanksgiving", "🦃", 2, { thanksgiving($0) }),
        Rule(.holidays, usOnly: false, "christmas-eve", "Christmas Eve", "🎄", 3, { Days.of($0, 12, 24) }),
        Rule(.holidays, usOnly: false, "christmas", "Christmas", "🎄", 3, { Days.of($0, 12, 25) }),
        Rule(.holidays, usOnly: false, "new-year-s-eve", "New Year's Eve", "🥂", 2, { Days.of($0, 12, 31) }),

        Rule(.faith, usOnly: false, "lunar-new-year", "Lunar New Year", "🧧", 1, { lunarNewYear($0) }),
        Rule(.faith, usOnly: false, "ash-wednesday", "Ash Wednesday", "✝️", 7, { add(-46, easter($0)) }),
        Rule(.faith, usOnly: false, "palm-sunday", "Palm Sunday", "🌿", 3, { add(-7, easter($0)) }),
        Rule(.faith, usOnly: false, "good-friday", "Good Friday", "✝️", 7, { add(-2, easter($0)) }),
        Rule(.faith, usOnly: false, "passover", "Passover", "🍷", 0, { eveOf(hebrew($0, 8, 15)) }, note: "Begins at sundown; this is the night of the first Seder."),
        Rule(.faith, usOnly: false, "ramadan", "Ramadan begins", "🌙", 5, { islamic($0, 9, 1) }, note: moon),
        Rule(.faith, usOnly: false, "eid-al-fitr", "Eid al-Fitr", "🌙", 3, { islamic($0, 10, 1) }, note: moon),
        Rule(.faith, usOnly: false, "eid-al-adha", "Eid al-Adha", "🕋", 3, { islamic($0, 12, 10) }, note: moon),
        Rule(.faith, usOnly: false, "rosh-hashanah", "Rosh Hashanah", "🍎", 1, { hebrew($0, 1, 1) }, note: sundown),
        Rule(.faith, usOnly: false, "yom-kippur", "Yom Kippur", "🕊️", 7, { hebrew($0, 1, 10) }, note: sundown),
        Rule(.faith, usOnly: false, "hanukkah", "Hanukkah", "🕎", 4, { eveOf(hebrew($0, 3, 25)) }, note: "The first candle is lit at sundown this day."),

        Rule(.seasons, usOnly: false, "spring", "First Day of Spring", "🌱", 3, { seasonStart($0, 0) }),
        Rule(.seasons, usOnly: false, "summer", "First Day of Summer", "☀️", 2, { seasonStart($0, 1) }),
        Rule(.seasons, usOnly: false, "fall", "First Day of Fall", "🍂", 6, { seasonStart($0, 2) }),
        Rule(.seasons, usOnly: false, "winter", "First Day of Winter", "❄️", 4, { seasonStart($0, 3) }),
        Rule(.seasons, usOnly: true, "dst-start", "Daylight Saving Time Starts", "⏰", 2, { nth($0, 3, 2, 0) }),
        Rule(.seasons, usOnly: true, "dst-end", "Daylight Saving Time Ends", "🌙", 0, { nth($0, 11, 1, 0) }),

        Rule(.sports, usOnly: true, "super-bowl", "Super Bowl", "🏈", 3, { nth($0, 2, 2, 0) }, label: { "Super Bowl \(roman($0 - 1966))" }),
        Rule(.sports, usOnly: true, "daytona-500", "Daytona 500", "🏁", 7, { nth($0, 2, 3, 0) }),
        Rule(.sports, usOnly: true, "masters", "The Masters final round", "⛳", 3, { nth($0, 4, 2, 0) }),
        Rule(.sports, usOnly: true, "kentucky-derby", "Kentucky Derby", "🏇", 1, { nth($0, 5, 1, 6) }),
        Rule(.sports, usOnly: true, "indy-500", "Indianapolis 500", "🏎️", 4, { add(-1, last($0, 5, 1)) }),

        Rule(.shopping, usOnly: true, "tax-day", "Tax Day", "🧾", 7, { taxDay($0) }),
        Rule(.shopping, usOnly: true, "black-friday", "Black Friday", "🛍️", 7, { add(1, thanksgiving($0)) }),
        Rule(.shopping, usOnly: true, "small-business-saturday", "Small Business Saturday", "🏪", 3, { add(2, thanksgiving($0)) }),
        Rule(.shopping, usOnly: true, "cyber-monday", "Cyber Monday", "💻", 4, { add(4, thanksgiving($0)) }),

        Rule(.fun, usOnly: true, "groundhog-day", "Groundhog Day", "🦫", 6, { Days.of($0, 2, 2) }),
        Rule(.fun, usOnly: false, "mardi-gras", "Mardi Gras", "🎭", 0, { add(-47, easter($0)) }),
        Rule(.fun, usOnly: false, "pi-day", "Pi Day", "🥧", 2, { Days.of($0, 3, 14) }),
        Rule(.fun, usOnly: false, "april-fools", "April Fools' Day", "🤡", 2, { Days.of($0, 4, 1) }),
        Rule(.fun, usOnly: false, "earth-day", "Earth Day", "🌎", 3, { Days.of($0, 4, 22) }),
        Rule(.fun, usOnly: false, "star-wars-day", "Star Wars Day", "🌌", 7, { Days.of($0, 5, 4) }),
        Rule(.fun, usOnly: true, "cinco-de-mayo", "Cinco de Mayo", "🪅", 2, { Days.of($0, 5, 5) }),
        Rule(.fun, usOnly: true, "donut-day", "National Donut Day", "🍩", 1, { nth($0, 6, 1, 5) }),
    ]
}
