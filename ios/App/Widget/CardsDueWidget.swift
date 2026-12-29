import SwiftUI
import WidgetKit

/// Home and lock screen widget "Cards due": the number of cards to review today and the days until the next exam. The
/// numbers come from the app (App/WidgetBridge.swift); each day has its own, so the widget goes on without the app.
private let group = "group.app.mystudy.personal186389"

struct Stored: Decodable {
    struct Day: Decodable { let day: String; let from: Double; let due: Int }
    struct Exam: Decodable { let title: String; let date: String }
    struct Colors: Decodable { let bg: String; let ink: String }
    let days: [Day]
    let exam: Exam?
    let colors: Colors

    static func load() -> Stored? {
        guard let data = UserDefaults(suiteName: group)?.data(forKey: "widget") else { return nil }
        return try? JSONDecoder().decode(Stored.self, from: data)
    }
}

struct CardsEntry: TimelineEntry {
    let date: Date
    /// nil: nothing stored yet, or the app was not opened for two weeks
    let due: Int?
    var exam: String?
    var background = Color(hex: "#1a1a1a")
    var ink = Color(hex: "#ece8df")
}

struct CardsProvider: TimelineProvider {
    func placeholder(in context: Context) -> CardsEntry { CardsEntry(date: Date(), due: 24, exam: "Exam in 45 days") }

    func getSnapshot(in context: Context, completion: @escaping (CardsEntry) -> Void) {
        completion(context.isPreview ? placeholder(in: context) : (entries().first ?? CardsEntry(date: Date(), due: nil)))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<CardsEntry>) -> Void) {
        let list = entries()
        completion(Timeline(entries: list.isEmpty ? [CardsEntry(date: Date(), due: nil)] : list, policy: .never))
    }

    /// one entry per flashcard day from now on, and an empty one after the last
    private func entries() -> [CardsEntry] {
        guard let stored = Stored.load() else { return [] }
        let now = Date()
        let start = stored.days.map { Date(timeIntervalSince1970: $0.from / 1000) }
        var out: [CardsEntry] = []
        for (i, day) in stored.days.enumerated() {
            if i + 1 < start.count, start[i + 1] <= now { continue }
            let at = max(start[i], now)
            out.append(entry(at, day.due, stored))
        }
        if let last = start.last, let end = Calendar.current.date(byAdding: .day, value: 1, to: last) {
            if end <= now { return [entry(now, nil, stored)] }
            out.append(entry(end, nil, stored))
        }
        return out
    }

    private func entry(_ at: Date, _ due: Int?, _ stored: Stored) -> CardsEntry {
        CardsEntry(date: at, due: due, exam: examLine(stored.exam, at), background: Color(hex: stored.colors.bg), ink: Color(hex: stored.colors.ink))
    }

    private func examLine(_ exam: Stored.Exam?, _ at: Date) -> String? {
        guard let exam = exam else { return nil }
        let part = exam.date.split(separator: "-").compactMap { Int($0) }
        guard part.count == 3, let day = Calendar.current.date(from: DateComponents(year: part[0], month: part[1], day: part[2])) else { return nil }
        let left = Calendar.current.dateComponents([.day], from: Calendar.current.startOfDay(for: at), to: day).day ?? -1
        switch left {
        case ..<0: return nil
        case 0: return "Exam today"
        case 1: return "Exam tomorrow"
        default: return "Exam in \(left) days"
        }
    }
}

struct CardsView: View {
    @Environment(\.widgetFamily) private var family
    let entry: CardsEntry

    private var word: String { entry.due == 1 ? "card due" : "cards due" }
    private var line: String {
        guard let due = entry.due else { return "Open MyStudy" }
        return due == 0 ? "All reviewed" : "\(due) \(word)"
    }

    var body: some View {
        content
            .widgetURL(URL(string: "mystudy://review"))
            .containerBackground(for: .widget) { entry.background }
    }

    @ViewBuilder private var content: some View {
        switch family {
        case .accessoryInline:
            Text(line)
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                VStack(spacing: 0) {
                    Text(entry.due.map(String.init) ?? "–").font(.title2.weight(.semibold)).minimumScaleFactor(0.5).lineLimit(1)
                    Text("cards").font(.system(size: 10, weight: .medium))
                }
                .padding(5)
            }
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 1) {
                Text(line).font(.headline)
                if let exam = entry.exam { Text(exam).font(.subheadline).foregroundStyle(.secondary) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        default:
            VStack(alignment: .leading, spacing: 0) {
                if let due = entry.due, due > 0 {
                    Text("\(due)").font(.system(size: 58, weight: .bold)).tracking(-2).minimumScaleFactor(0.5).lineLimit(1)
                    Text(word).font(.system(size: 16, weight: .medium))
                } else {
                    Text(line).font(.system(size: 24, weight: .bold))
                }
                Spacer(minLength: 0)
                if let exam = entry.exam { Text(exam).font(.system(size: 13)).opacity(0.7).lineLimit(1) }
            }
            .foregroundStyle(entry.ink)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }
}

@main
struct CardsDueWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "CardsDue", provider: CardsProvider()) { CardsView(entry: $0) }
            .configurationDisplayName("Cards due")
            .description("Cards to review today and the days until your next exam.")
            .supportedFamilies([.systemSmall, .accessoryCircular, .accessoryRectangular, .accessoryInline])
    }
}

extension Color {
    /// "#1a1a1a"
    init(hex: String) {
        let n = UInt32(hex.dropFirst(), radix: 16) ?? 0x1a1a1a
        self.init(red: Double((n >> 16) & 255) / 255, green: Double((n >> 8) & 255) / 255, blue: Double(n & 255) / 255)
    }
}
