import OnespaceCore
import SwiftUI

/// Onespace's colors, from `src/styles.css`.
extension Color {
    init(hex: UInt32) { self.init(.sRGB, red: Double(hex >> 16 & 0xff) / 255, green: Double(hex >> 8 & 0xff) / 255, blue: Double(hex & 0xff) / 255) }
    init(_ light: UInt32, _ dark: UInt32) { self.init(uiColor: UIColor { UIColor(Color(hex: $0.userInterfaceStyle == .dark ? dark : light)) }) }

    static let canvas = Color(0xF9F9FF, 0x111318)
    static let card = Color(0xF1F2F9, 0x191C20)
    static let tile = Color(0xE2E2E9, 0x33353A)
    static let search = Color(0xE7E8EE, 0x282A2F)
    static let danger = Color(0xC62E3A, 0xFFB3B0)
    static let ink = Color(0x191C20, 0xE2E2E9)
    static let muted = Color(0x44474E, 0xC4C6D0)
    static let primarySoft = Color(0xD3E3FD, 0x0842A0)
    static let onPrimarySoft = Color(0x041E49, 0xD3E3FD)

    private static let accents = [
        Color(0x6C5CE7, 0x9D92F5), Color(0xE0567A, 0xF08AA6), Color(0xF08C2E, 0xFFB46E), Color(0x2BA86A, 0x6ED3A0), Color(0x1E88E5, 0x74B7F2), Color(0x00A3A3, 0x5ED0D0),
        Color(0x8E6E53, 0xC3A285), Color(0x5E6472, 0xA1A8B8), Color(0x4F46E5, 0xA5B4FC), Color(0xF2706A, 0xFF9E98), Color(0xD99A0B, 0xF5C451), Color(0x0891B2, 0x67D3EE),
    ]
    /// A stored color: 0–7 every app has, 8–11 for pages, and past `Page.customColor` one the person mixed.
    static func accent(_ i: Int) -> Color { i >= Page.customColor ? Color(hex: UInt32(i - Page.customColor)) : accents[((i % accents.count) + accents.count) % accents.count] }
}

extension Nearness {
    var color: Color {
        switch self {
        case .late: .danger; case .week: .accent(1); case .fortnight: .accent(2); case .month: .accent(4); case .later: .accent(7)
        }
    }
}
