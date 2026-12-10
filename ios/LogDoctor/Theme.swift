import SwiftUI

/// Same flat palette as the web app (globals.css).
extension Color {
    init(hex: UInt32) {
        self.init(
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }

    static let brand = Color(hex: 0xD4572A)
    static let ok = Color(hex: 0x2F8A5F)
    static let warn = Color(hex: 0xB7860B)
}

extension Severity {
    var color: Color {
        switch self {
        case .critical: Color(hex: 0xD23C3C)
        case .high: Color(hex: 0xD9701F)
        case .medium: Color(hex: 0xB7860B)
        case .low: Color(hex: 0x7A746C)
        }
    }
}

enum Format {
    private static let relative: RelativeDateTimeFormatter = {
        let f = RelativeDateTimeFormatter()
        f.locale = Locale(identifier: "ar")
        f.unitsStyle = .short
        return f
    }()

    private static let dateTime: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "ar")
        f.timeZone = TimeZone(identifier: "Asia/Riyadh")
        f.dateStyle = .medium
        f.timeStyle = .short
        return f
    }()

    static func ago(_ date: Date) -> String { relative.localizedString(for: date, relativeTo: Date()) }
    static func date(_ date: Date) -> String { dateTime.string(from: date) }
    static func number(_ n: Int) -> String { n.formatted(.number.locale(Locale(identifier: "en_US"))) }
}

/// Small rounded label used for issue states.
struct Tag: View {
    let text: String
    var color: Color = .secondary

    var body: some View {
        Text(text)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(color)
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background(color.opacity(0.12), in: RoundedRectangle(cornerRadius: 5))
    }
}
