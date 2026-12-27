import OnespaceCore
import SwiftUI

/// Accent bar, title, count, action.
struct SectionHeader<Action: View>: View {
    let title: String
    var count: Int?
    var color = Color.accentColor
    @ViewBuilder var action: Action

    var body: some View {
        HStack(spacing: 10) {
            Capsule().fill(color).frame(width: 4, height: 18)
            Text(title).font(.headline)
            if let count { Text("\(count)").font(.subheadline).foregroundStyle(Color.muted) }
            Spacer(minLength: 8)
            action.font(.subheadline.weight(.medium)).buttonStyle(.borderless)
        }
        .frame(minHeight: 32)
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isHeader)
    }
}
extension SectionHeader where Action == EmptyView {
    init(title: String, count: Int? = nil, color: Color = .accentColor) { self.init(title: title, count: count, color: color) { EmptyView() } }
}

struct Pill: View {
    let text: String, color: Color
    init(_ text: String, _ color: Color) { (self.text, self.color) = (text, color) }
    var body: some View {
        Text(text).font(.footnote.weight(.medium)).lineLimit(1).padding(.horizontal, 10).padding(.vertical, 3)
            .background(color.opacity(0.16), in: .capsule)
            .foregroundStyle(Color.ink.mix(color))
    }
}
private extension Color {
    /// The accent, darkened (or lightened in the dark) until it can be read on its own wash.
    func mix(_ accent: Color) -> Color {
        Color(uiColor: UIColor { traits in
            var (r, g, b, a, r2, g2, b2) = (CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0))
            UIColor(accent).resolvedColor(with: traits).getRed(&r, green: &g, blue: &b, alpha: &a)
            UIColor(self).resolvedColor(with: traits).getRed(&r2, green: &g2, blue: &b2, alpha: &a)
            return UIColor(red: r * 0.58 + r2 * 0.42, green: g * 0.58 + g2 * 0.42, blue: b * 0.58 + b2 * 0.42, alpha: 1)
        })
    }
}

/// Countdowns, upkeep items and projects all look like this: icon square, title over a line, a pill by nearness, a thin bar.
struct NearCard: View {
    let emoji: String
    var photo: URL?
    let color: Color, title: String, line: String, pill: String, pillColor: Color, progress: Double

    var body: some View {
        HStack(spacing: 12) {
            IconSquare(emoji: emoji, photo: photo, color: color)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.body.weight(.medium)).lineLimit(1)
                Text(line).font(.subheadline).foregroundStyle(Color.muted).lineLimit(1)
            }
            Spacer(minLength: 4)
            if !pill.isEmpty { Pill(pill, pillColor).layoutPriority(1) }
        }
        .padding(.horizontal, 12).padding(.vertical, 12)
        .frame(maxWidth: .infinity, minHeight: 68)
        .background(Color.card)
        .overlay(alignment: .bottomLeading) {
            GeometryReader { box in Rectangle().fill(pillColor).frame(width: box.size.width * progress) }.frame(height: 3)
        }
        .clipShape(.rect(cornerRadius: 22))
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }
}

struct IconSquare: View {
    let emoji: String
    var photo: URL?
    var color = Color.tile
    var size: CGFloat = 44
    var body: some View {
        ZStack {
            color.opacity(0.18)
            if let photo { Picture(url: photo, maxPixels: 256, fill: true) } else { Text(emoji).font(.system(size: size * 0.5)) }
        }
        .frame(width: size, height: size)
        .clipShape(.rect(cornerRadius: size * 0.28))
        .accessibilityHidden(true)
    }
}

/// Cards side by side where there's room: one column on a phone, two or three on an iPad.
struct CardGrid<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 300, maximum: 520), spacing: 10)], alignment: .leading, spacing: 10) { content }
    }
}

struct Card<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        content.frame(maxWidth: .infinity, alignment: .leading).padding(14).background(Color.card, in: .rect(cornerRadius: 22))
    }
}

struct Hint: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View { Card { Text(text).font(.subheadline).foregroundStyle(Color.muted) } }
}

/// A scrolling screen: a comfortable reading width, whatever the window's.
struct ScreenScroll<Content: View>: View {
    var maxWidth: CGFloat = 1100
    @ViewBuilder var content: Content
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) { content }
                .frame(maxWidth: maxWidth, alignment: .leading)
                .padding(.horizontal, 16).padding(.vertical, 12)
                .frame(maxWidth: .infinity)
        }
        .background(Color.canvas)
        .scrollDismissesKeyboard(.interactively)
    }
}

// MARK: Forms

/// A sheet with Cancel and Save, for anything edited as a copy first.
struct EditorSheet<Content: View>: View {
    let title: String
    var canSave = true
    let save: () throws -> Void
    @ViewBuilder var content: Content
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form { content }
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Save") { if app.run(save) != nil { dismiss() } }.disabled(!canSave)
                    }
                }
        }
    }
}

struct ColorRow: View {
    @Binding var color: Int
    var choices = Array(0..<8)
    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 4) {
                ForEach(choices, id: \.self) { i in
                    Button { color = i } label: {
                        Circle().fill(Color.accent(i)).frame(width: 28, height: 28)
                            .overlay { if color == i { Image(systemName: "checkmark").font(.footnote.bold()).foregroundStyle(.white) } }
                            .frame(width: 44, height: 44)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Page.colors.first { $0.value == i }?.name ?? "Brown")
                    .accessibilityAddTraits(color == i ? .isSelected : [])
                }
            }
        }
        .scrollIndicators(.hidden)
    }
}

/// One emoji. Whatever is typed last replaces it.
struct EmojiField: View {
    @Binding var emoji: String
    var body: some View {
        TextField("Icon", text: Binding { emoji } set: { typed in if let last = typed.last { emoji = String(last) } })
            .multilineTextAlignment(.center).font(.title2)
            .frame(width: 48, height: 44).background(Color.tile.opacity(0.6), in: .rect(cornerRadius: 12))
            .accessibilityLabel("Icon, an emoji")
    }
}

/// A date that may be missing.
struct OptionalDate: View {
    let title: String
    @Binding var at: Millis?
    var parts: DatePickerComponents = .date
    var body: some View {
        Toggle(title, isOn: Binding { at != nil } set: { at = $0 ? Days.start(nowMillis) : nil })
        if let value = at {
            DatePicker(title, selection: Binding { Date(millis: value) } set: { at = $0.millis }, displayedComponents: parts).labelsHidden()
        }
    }
}

/// Keeps what's typed while it's being typed, and passes on the amount it means.
struct MoneyField: View {
    let title: String
    @Binding var cents: Int?
    @State private var text = ""
    var body: some View {
        LabeledContent(title) {
            TextField("0.00", text: $text).keyboardType(.decimalPad).multilineTextAlignment(.trailing)
        }
        .onAppear { text = Region.moneyInput(cents) }
        .onChange(of: text) { cents = Region.parseMoney(text) }
    }
}

struct NumberField: View {
    let title: String
    @Binding var value: Int?
    var unit = ""
    @State private var text = ""
    var body: some View {
        LabeledContent(title) {
            HStack(spacing: 4) {
                TextField("–", text: $text).keyboardType(.numberPad).multilineTextAlignment(.trailing)
                if !unit.isEmpty { Text(unit) }
            }
        }
        .onAppear { text = value.map(String.init) ?? "" }
        .onChange(of: text) { value = Int(text.filter(\.isNumber).prefix(9)) }
    }
}

/// The message at the bottom after something was done, with a way back.
struct ToastBar: View {
    @Environment(AppModel.self) private var app
    var body: some View {
        if let toast = app.toast {
            HStack(spacing: 16) {
                Text(toast.text).font(.subheadline)
                if let undo = toast.undo {
                    Button("Undo") {
                        app.run { try undo() }
                        app.toast = nil
                    }.font(.subheadline.bold())
                }
            }
            .padding(.horizontal, 18).padding(.vertical, 12)
            .background(.regularMaterial, in: .capsule)
            .shadow(color: .black.opacity(0.15), radius: 12, y: 4)
            .padding(.bottom, 64)
            .transition(.move(edge: .bottom).combined(with: .opacity))
            .task(id: toast.id) {
                UIAccessibility.post(notification: .announcement, argument: toast.text)
                try? await Task.sleep(for: .seconds(6))
                if !Task.isCancelled { app.toast = nil }
            }
        }
    }
}
