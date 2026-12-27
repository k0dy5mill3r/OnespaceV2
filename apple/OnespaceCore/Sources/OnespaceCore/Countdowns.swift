import Foundation

extension Countdown {
    private func step(_ at: Millis, _ n: Int) -> Millis {
        switch `repeat` {
        case .none: at
        case .weekly: Days.add(7 * n, to: at)
        case .monthly: Days.addMonths(n, to: at)
        case .yearly: Days.addYears(n, to: at)
        }
    }

    /// The next time it lands, rolling repeating ones forward. One-off dates stay put when they pass.
    public func next(after now: Millis) -> Millis {
        if `repeat` == .none || targetAt >= now { return targetAt }
        let thisYear = Days.year(of: now)
        if `repeat` == .yearly, let holiday {
            // Holidays like Thanksgiving land on a different date each year. Look ahead for ones that skip years.
            for year in thisYear...(thisYear + 4) {
                if let day = Holidays.date(holiday, in: year), case let at = Days.at(minutes: Days.minutes(of: targetAt), on: day), at >= now { return at }
            }
        }
        let years = thisYear - Days.year(of: targetAt)
        // Jump close first, so old dates don't take thousands of steps. Always from the first date: Jan 31 stays the 31st where it can.
        var n = switch `repeat` {
        case .monthly: max(0, years * 12 - 12)
        case .yearly: max(0, years - 1)
        default: max(0, (now - targetAt) / (7 * 86_400_000) - 1)
        }
        while step(targetAt, n) < now { n += 1 }
        return step(targetAt, n)
    }

    /// All-day countdowns are still "today" until midnight, so they're looked up from the start of the day.
    public func lands(now: Millis = nowMillis) -> Millis { next(after: allDay ? Days.start(now) : now) }
    public func isPast(now: Millis = nowMillis) -> Bool { `repeat` == .none && (allDay ? Days.between(now, targetAt) < 0 : targetAt < now) }

    /// Every time it lands in a stretch of days.
    public func occurrences(from: Millis, to: Millis) -> [Millis] {
        var out: [Millis] = [], at = next(after: from)
        while at >= from, at < to, out.count < 60 {
            out.append(at)
            if `repeat` == .none { break }
            at = next(after: at + 1)
        }
        return out
    }

    public static let alertChoices: [(minutes: Int?, label: String)] = [
        (nil, "No alert"), (0, "When it happens"), (60, "1 hour before"), (24 * 60, "1 day before"), (3 * 24 * 60, "3 days before"), (7 * 24 * 60, "1 week before"),
    ]
    static func leadText(_ minutes: Int) -> String {
        if minutes == 0 { return "is happening now" }
        if minutes < 60 { return "starts in \(minutes) minutes" }
        if minutes < 24 * 60 { return minutes < 120 ? "is in 1 hour" : "is in \(minutes / 60) hours" }
        return minutes == 24 * 60 ? "is tomorrow" : "is in \(minutes / (24 * 60)) days"
    }
}

/// How near a day is, for its card's pill: late, under a week, two weeks, a month, or further.
public enum Nearness: Sendable {
    case late, week, fortnight, month, later
    public init(days: Int) { self = days < 0 ? .late : days < 7 ? .week : days <= 14 ? .fortnight : days <= 30 ? .month : .later }
    /// How full a card's bar is, 0 to 1: the last 30 days fill it, or the last 90 for days further away.
    public static func bar(days: Int) -> Double { days <= 0 ? 1 : max(0, 1 - Double(days) / (days <= 30 ? 30 : 90)) }
}

extension Store {
    /// Those still ahead, soonest first, then the ones that passed.
    public func upcomingCountdowns(now: Millis = nowMillis) -> [Countdown] { countdowns.filter { !$0.isPast(now: now) }.sorted { $0.lands(now: now) < $1.lands(now: now) } }
    public func pastCountdowns(now: Millis = nowMillis) -> [Countdown] { countdowns.filter { $0.isPast(now: now) }.sorted { $0.targetAt > $1.targetAt } }
}
