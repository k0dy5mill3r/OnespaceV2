import Foundation

/// Calendar arithmetic in the device's time zone, as in `src/data/dates.ts`.
public enum Days {
    /// Tests set this. The app follows the device, also while it travels.
    nonisolated(unsafe) static var zone = TimeZone.autoupdatingCurrent

    public static var calendar: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = zone
        return c
    }

    public static func of(_ year: Int, _ month: Int, _ day: Int) -> Millis {
        calendar.date(from: DateComponents(year: year, month: month, day: day))!.millis
    }
    public static func start(_ at: Millis) -> Millis { calendar.startOfDay(for: Date(millis: at)).millis }
    /// Keeps the time of day, across daylight saving changes too.
    public static func add(_ days: Int, to at: Millis) -> Millis { calendar.date(byAdding: .day, value: days, to: Date(millis: at))!.millis }
    /// Keeps the day of the month, or uses the month's last day when it's shorter (Jan 31 → Feb 28).
    public static func addMonths(_ months: Int, to at: Millis) -> Millis { calendar.date(byAdding: .month, value: months, to: Date(millis: at))!.millis }
    public static func addYears(_ years: Int, to at: Millis) -> Millis { addMonths(years * 12, to: at) }

    /// Midnights crossed going from one moment to another: 11 PM to 7 AM is 1.
    public static func between(_ from: Millis, _ to: Millis) -> Int {
        let c = calendar
        return c.dateComponents([.day], from: c.startOfDay(for: Date(millis: from)), to: c.startOfDay(for: Date(millis: to))).day ?? 0
    }
    public static func at(minutes: Int, on day: Millis) -> Millis {
        let c = calendar
        let start = c.startOfDay(for: Date(millis: day))
        return (c.date(bySettingHour: minutes / 60, minute: minutes % 60, second: 0, of: start) ?? start.addingTimeInterval(Double(minutes) * 60)).millis
    }
    public static func minutes(of at: Millis) -> Int {
        let c = calendar.dateComponents([.hour, .minute], from: Date(millis: at))
        return (c.hour ?? 0) * 60 + (c.minute ?? 0)
    }
    public static func year(of at: Millis) -> Int { calendar.component(.year, from: Date(millis: at)) }
    /// 0 is Sunday.
    public static func weekday(of at: Millis) -> Int { calendar.component(.weekday, from: Date(millis: at)) - 1 }
    public static func monthStart(_ at: Millis) -> Millis {
        let c = calendar
        return c.date(from: c.dateComponents([.year, .month], from: Date(millis: at)))!.millis
    }
    /// The 42 days of a six-week month grid, which starts on Sunday like the other apps'.
    public static func grid(_ month: Millis) -> [Millis] {
        let first = monthStart(month)
        let start = add(-weekday(of: first), to: first)
        return (0..<42).map { add($0, to: start) }
    }
}

/// Dates in words.
public enum Words {
    private static func format(_ at: Millis, _ style: Date.FormatStyle) -> String { Date(millis: at).formatted(style) }
    public static func date(_ at: Millis) -> String { format(at, .dateTime.month(.abbreviated).day().year()) }
    public static func dateLong(_ at: Millis) -> String { format(at, .dateTime.weekday(.wide).month(.wide).day().year()) }
    public static func day(_ at: Millis) -> String { format(at, .dateTime.weekday(.wide).month(.abbreviated).day()) }
    public static func weekday(_ at: Millis) -> String { format(at, .dateTime.weekday(.wide)) }
    public static func month(_ at: Millis) -> String { format(at, .dateTime.month(.wide).year()) }
    public static func time(_ at: Millis) -> String { format(at, .dateTime.hour().minute()) }
    /// "Nov 20", with the year when it isn't this one.
    public static func short(_ at: Millis, now: Millis = nowMillis) -> String {
        Days.year(of: at) == Days.year(of: now) ? format(at, .dateTime.month(.abbreviated).day()) : date(at)
    }
    public static func ago(_ at: Millis, now: Millis = nowMillis) -> String {
        let minutes = (now - at) / 60_000
        if minutes < 1 { return "Just now" }
        if minutes < 60 { return "\(minutes)m ago" }
        if minutes < 24 * 60 { return "\(minutes / 60)h ago" }
        if minutes < 7 * 24 * 60 { return "\(minutes / (24 * 60))d ago" }
        return date(at)
    }
    public static func count(_ n: Int, _ one: String) -> String { "\(n) \(one)\(n == 1 ? "" : "s")" }
}

/// Money and distance in the region's own units: the database stores neither.
public enum Region {
    static var code: String { Locale.current.region?.identifier ?? "US" }
    public static var isUS: Bool { code == "US" }
    public static var distanceUnit: String { ["US", "GB", "LR", "MM", "PR", "VI", "GU", "AS", "MP"].contains(code) ? "mi" : "km" }
    public static func distance(_ value: Int) -> String { "\(value.formatted()) \(distanceUnit)" }
    public static func money(_ cents: Int) -> String { (Decimal(cents) / 100).formatted(.currency(code: Locale.current.currency?.identifier ?? "USD")) }
    public static func moneyInput(_ cents: Int?) -> String {
        guard let cents else { return "" }
        return cents % 100 == 0 ? "\(cents / 100)" : "\(cents / 100).\(String(format: "%02d", abs(cents % 100)))"
    }
    /// "1,299.99" uses commas for thousands; "129,99" uses a decimal comma. Nil when there's no number.
    public static func parseMoney(_ input: String) -> Int? {
        var text = input.filter { $0.isASCII && ($0.isNumber || $0 == "." || $0 == ",") }
        text = text.contains(".") && text.contains(",") ? text.replacingOccurrences(of: ",", with: "") : text.replacingOccurrences(of: ",", with: ".")
        let parts = text.split(separator: ".", omittingEmptySubsequences: false)
        guard text.contains(where: \.isNumber), parts.count <= 2, let whole = Int(parts[0].isEmpty ? "0" : parts[0]), whole < 1_000_000_000_000 else { return nil }
        let cents = parts.count == 2 ? String(parts[1].prefix(2)).padding(toLength: 2, withPad: "0", startingAt: 0) : "00"
        return whole * 100 + (Int(cents) ?? 0)
    }
}

/// An id that follows from its parts, the same as `src/data/ids.ts` makes: devices that each make the starter lists make one set, not two.
public func stableId(_ parts: String...) -> String {
    let text = Array(parts.joined(separator: "\0").utf16)
    func word(_ seed: UInt32) -> String {
        var h = seed ^ UInt32(truncatingIfNeeded: text.count)
        for unit in text {
            h = (h ^ UInt32(unit)) &* 0x5bd1e995
            h = (h << 13) | (h >> 19)
        }
        h = (h ^ (h >> 16)) &* 0x85ebca6b
        h = (h ^ (h >> 13)) &* 0xc2b2ae35
        let hex = String(h ^ (h >> 16), radix: 16)
        return String(repeating: "0", count: 8 - hex.count) + hex
    }
    let hex = Array([0x9747b28c, 0x1b873593, 0xe6546b64, 0x38495ab5].map(word).joined())
    func cut(_ range: Range<Int>) -> String { String(hex[range]) }
    return "\(cut(0..<8))-\(cut(8..<12))-8\(cut(13..<16))-a\(cut(17..<20))-\(cut(20..<32))"
}
