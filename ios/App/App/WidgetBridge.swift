import Foundation
import UserNotifications
import WebKit
import WidgetKit

/// Receives the cards due on each of the next days from the web app (src/native/widget.tsx) through
/// `window.webkit.messageHandlers.mystudyWidget`: keeps them for the widget (ios/App/Widget/) in the shared App Group and
/// plans the daily reminder, one notification per day with due cards at the chosen time.
final class WidgetBridge: NSObject, WKScriptMessageHandler {
    static let name = "mystudyWidget"
    /// also in App.entitlements, Widget.entitlements and Widget/CardsDueWidget.swift
    static let group = "group.app.mystudy.personal186389"
    private static let prefix = "mystudy.reminder."

    private struct Body: Decodable {
        struct Day: Decodable { let day: String; let due: Int }
        struct Reminder: Decodable { let on: Bool; let hour: Int; let minute: Int }
        let days: [Day]
        let reminder: Reminder
    }

    weak var webView: WKWebView?

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let text = message.body as? String, let data = text.data(using: .utf8),
              let body = try? JSONDecoder().decode(Body.self, from: data) else { return }
        UserDefaults(suiteName: WidgetBridge.group)?.set(data, forKey: "widget")
        WidgetCenter.shared.reloadAllTimelines()
        plan(body)
    }

    private func plan(_ body: Body) {
        let center = UNUserNotificationCenter.current()
        let ids = (0..<31).map { "\(WidgetBridge.prefix)\($0)" }
        guard body.reminder.on else {
            center.removePendingNotificationRequests(withIdentifiers: ids)
            return
        }
        center.requestAuthorization(options: [.alert, .sound]) { [weak self] granted, _ in
            center.removePendingNotificationRequests(withIdentifiers: ids)
            guard granted else {
                DispatchQueue.main.async {
                    self?.webView?.evaluateJavaScript("window.dispatchEvent(new Event('mystudy:no-notifications'))", completionHandler: nil)
                }
                return
            }
            for (i, day) in body.days.enumerated() where day.due > 0 {
                let part = day.day.split(separator: "-").compactMap { Int($0) }
                guard part.count == 3 else { continue }
                let when = DateComponents(year: part[0], month: part[1], day: part[2], hour: body.reminder.hour, minute: body.reminder.minute)
                guard let date = Calendar.current.date(from: when), date > Date() else { continue }
                let note = UNMutableNotificationContent()
                note.title = day.due == 1 ? "1 card to review" : "\(day.due) cards to review"
                note.body = "About \(max(1, Int((Double(day.due) / 4).rounded()))) min"
                note.sound = .default
                let trigger = UNCalendarNotificationTrigger(dateMatching: when, repeats: false)
                center.add(UNNotificationRequest(identifier: "\(WidgetBridge.prefix)\(i)", content: note, trigger: trigger))
            }
        }
    }
}
