import OnespaceCore
import SwiftUI
import UserNotifications

/// Keeps the system's pending notifications matching the data.
@MainActor
final class AlertScheduler {
    private var task: Task<Void, Never>?
    nonisolated static let doneAction = "done", reminderCategory = "reminder"

    func sync(_ store: Store) {
        task?.cancel()
        task = Task {
            try? await Task.sleep(for: .milliseconds(400))
            let center = UNUserNotificationCenter.current()
            let status = await center.notificationSettings().authorizationStatus
            guard !Task.isCancelled, status == .authorized || status == .provisional || status == .ephemeral else { return }
            let alerts = store.upcomingAlerts()
            center.removeAllPendingNotificationRequests()
            for alert in alerts {
                let content = UNMutableNotificationContent()
                (content.title, content.body, content.sound) = (alert.title, alert.body, .default)
                switch alert.target {
                case .reminder(let id): (content.userInfo, content.categoryIdentifier) = (["reminder": id], Self.reminderCategory)
                case .countdowns: content.userInfo = ["section": Place.countdowns.rawValue]
                case .upkeep: content.userInfo = ["section": Place.upkeep.rawValue]
                }
                let at = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: Date(millis: alert.at))
                try? await center.add(UNNotificationRequest(identifier: alert.id, content: content, trigger: UNCalendarNotificationTrigger(dateMatching: at, repeats: false)))
                if Task.isCancelled { return }
            }
        }
    }

    /// Asks once. After that the answer is in the system's Settings.
    static func askPermission() async -> Bool {
        (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        let done = UNNotificationAction(identifier: AlertScheduler.doneAction, title: "Done")
        center.setNotificationCategories([UNNotificationCategory(identifier: AlertScheduler.reminderCategory, actions: [done], intentIdentifiers: [])])
        return true
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions { [.banner, .sound, .list] }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        let reminder = info["reminder"] as? String, section = (info["section"] as? String).flatMap(Place.init(rawValue:)), done = response.actionIdentifier == AlertScheduler.doneAction
        await MainActor.run {
            let app = AppModel.shared
            if let section { return app.router.open(section, []) }
            guard let store = app.store, let r = store.reminders.first(where: { $0.id == reminder }) else { return }
            if done { app.run { _ = try store.complete(r) } } else {
                app.router.open(.reminders, [])
                app.router.sheet = .reminder(r)
            }
        }
    }
}
