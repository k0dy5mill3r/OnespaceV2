import OnespaceCore
import PencilKit

/// Between PencilKit's drawings and the strokes the other Onespace apps read.
///
/// A note's PKDrawing is saved whole, with force, tilt and tools. Beside it goes a plain copy of the ink: this turns one into the other.
/// Only ink that came from another app, or changed there, is ever read from the plain copy.
@MainActor
final class InkCodec {
    /// What a stroke turned into last time. Strokes don't change, so saving after a new one only converts that one, and ink from
    /// another app goes back out exactly as it came in.
    private var known: [Key: [InkStroke]] = [:]

    private struct Key: Hashable {
        let created: TimeInterval, count: Int, x: CGFloat, y: CGFloat, transform: [CGFloat]
        /// Nil for a stroke the eraser cut into: what's left of it isn't in its path.
        init?(_ s: PKStroke) {
            guard s.mask == nil, let first = s.path.first else { return nil }
            let t = s.transform
            (created, count, x, y) = (s.path.creationDate.timeIntervalSinceReferenceDate, s.path.count, first.location.x, first.location.y)
            transform = [t.a, t.b, t.c, t.d, t.tx, t.ty]
        }
    }

    // MARK: From the other apps

    func drawing(from strokes: [InkStroke]) -> PKDrawing {
        PKDrawing(strokes: strokes.compactMap { s in
            guard let stroke = Self.stroke(s) else { return nil }
            if let key = Key(stroke) { known[key] = [s] }
            return stroke
        })
    }

    static func stroke(_ s: InkStroke) -> PKStroke? {
        guard s.count > 0 else { return nil }
        var points = (0..<s.count).map { i in
            let p = s.points[(i * 3)..<(i * 3 + 3)].map { CGFloat($0) }
            let width = s.tool == .pen ? InkStroke.width(s.width, atPressure: p[2]) : s.width
            return PKStrokePoint(location: CGPoint(x: p[0], y: p[1]), timeOffset: Double(i) * 0.008, size: CGSize(width: width, height: width), opacity: 1, force: p[2], azimuth: 0, altitude: .pi / 2)
        }
        // A dot: PencilKit draws a path only from one point to another.
        if points.count == 1 {
            let p = points[0]
            points.append(PKStrokePoint(location: CGPoint(x: p.location.x + 0.1, y: p.location.y), timeOffset: 0.008, size: p.size, opacity: 1, force: p.force, azimuth: 0, altitude: .pi / 2))
        }
        return PKStroke(ink: PKInk(s.tool == .pen ? .pen : .marker, color: color(s.color)), path: PKStrokePath(controlPoints: points, creationDate: date(s.id)))
    }

    // MARK: To the other apps

    func strokes(from drawing: PKDrawing) -> [InkStroke] {
        var used: Set<Int64> = [], next: [Key: [InkStroke]] = [:], out: [InkStroke] = []
        for stroke in drawing.strokes {
            let key = Key(stroke)
            var parts = key.flatMap { known[$0] } ?? Self.parts(of: stroke)
            for i in parts.indices { while !used.insert(parts[i].id).inserted { parts[i].id += 1 } }
            if let key { next[key] = parts }
            out += parts
        }
        known = next
        return out
    }

    /// One stroke, or each piece the eraser left of it.
    static func parts(of stroke: PKStroke) -> [InkStroke] {
        let path = stroke.path, t = stroke.transform
        guard path.count > 0 else { return [] }
        let scale = sqrt(abs(t.a * t.d - t.b * t.c)), highlighter = stroke.ink.inkType == .marker
        let ranges = stroke.mask == nil ? [0...CGFloat(path.count - 1)] : stroke.maskedPathRanges
        return ranges.compactMap { range in
            var points = Array(path.interpolatedPoints(in: range, by: .distance(3)))
            if points.isEmpty { points = [path.interpolatedPoint(at: range.lowerBound)] }
            // The other apps draw a width that follows the pressure. This is the pressure that gives the width PencilKit drew, from force and tilt together.
            let widths = points.map { max($0.size.width, 0.5) * scale }, width = widths.max() ?? 1
            var values: [Double] = []
            values.reserveCapacity(points.count * 3)
            for (p, w) in zip(points, widths) {
                let at = p.location.applying(t)
                values += [at.x, at.y, highlighter ? 0.5 : InkStroke.pressure(forWidth: w, of: width)]
            }
            return InkStroke(id: id(path.creationDate), tool: highlighter ? .highlighter : .pen, color: argb(stroke.ink.color), width: width, points: values)
        }
    }

    // MARK: Ids and colors

    /// The other apps' ids are the time in microseconds, so a stroke keeps its id through both. OneNote imports use nanoseconds, and get new ones.
    static func date(_ id: Int64) -> Date { Date(timeIntervalSince1970: Double(id) / (abs(id) > 100_000_000_000_000_000 ? 1e9 : 1e6)) }
    static func id(_ date: Date) -> Int64 { Int64(max(1, (date.timeIntervalSince1970 * 1e6).rounded())) }

    static func color(_ argb: UInt32) -> UIColor {
        UIColor(red: CGFloat(argb >> 16 & 0xff) / 255, green: CGFloat(argb >> 8 & 0xff) / 255, blue: CGFloat(argb & 0xff) / 255, alpha: 1)
    }
    /// The color as chosen on a light page, which is how both sides store it.
    static func argb(_ color: UIColor) -> UInt32 {
        var (r, g, b, a) = (CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0))
        color.resolvedColor(with: UITraitCollection(userInterfaceStyle: .light)).getRed(&r, green: &g, blue: &b, alpha: &a)
        func byte(_ v: CGFloat) -> UInt32 { UInt32(min(255, max(0, (v * 255).rounded()))) }
        return 0xFF00_0000 | byte(r) << 16 | byte(g) << 8 | byte(b)
    }
}
