import OnespaceCore
import SwiftUI
import UniformTypeIdentifiers
import UserNotifications

struct SettingsSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(AppSettings.self) private var settings
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var alerts: UNAuthorizationStatus?
    @State private var backup: URL?
    @State private var isPicking = false
    @State private var found: (file: URL, manifest: BackupManifest)?
    @State private var busy: String?
    @State private var problem: String?

    var body: some View {
        NavigationStack {
            Form {
                SwiftUI.Section("You") {
                    TextField("Your name", text: Binding { settings.string(.userName) ?? "" } set: { settings.set(.userName, $0) }).textContentType(.givenName)
                    Picker("Appearance", selection: Binding { settings.string(.theme) ?? "SYSTEM" } set: { settings.set(.theme, $0) }) {
                        Text("Same as \(UIDevice.current.model)").tag("SYSTEM")
                        Text("Light").tag("LIGHT")
                        Text("Dark").tag("DARK")
                    }
                }
                if UIDevice.current.userInterfaceIdiom == .pad {
                    SwiftUI.Section {
                        Toggle("Only draw with Apple Pencil", isOn: Binding { settings.pencilOnly } set: { settings.pencilOnly = $0 })
                    } header: { Text("Handwriting") } footer: { Text("Fingers scroll the page then. What double tap and squeeze do is set in the iPad's Settings, under Apple Pencil.") }
                }
                SwiftUI.Section("Access") {
                    access("Notifications", isOn: alerts == .authorized, isAsked: alerts != .notDetermined) { app.needsAlerts(); try? await Task.sleep(for: .seconds(1)) }
                    access("Calendars", isOn: app.events.isAllowed, isAsked: app.events.access != .notDetermined) { await app.events.ask() }
                }
                SwiftUI.Section {
                    if let backup { ShareLink(item: backup) { Label("Save or share the backup", systemImage: "square.and.arrow.up") } }
                    Button("Make a backup", systemImage: "archivebox") { work("Making a backup…") { backup = try await app.makeBackup(); settings.set(.lastBackupAt, nowMillis) } }
                    Button("Restore a backup", systemImage: "clock.arrow.circlepath") { isPicking = true }
                } header: { Text("Backup") } footer: { Text("Backups go between this app and Onespace for Android, Windows and Mac, in both directions. A backup with a password has to be made again without one.") }
                SwiftUI.Section { LabeledContent("Version", value: AppModel.version) }
            }
            .disabled(busy != nil)
            .overlay { if let busy { ProgressView(busy).padding(24).background(.regularMaterial, in: .rect(cornerRadius: 20)) } }
            .navigationTitle("Settings").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() }.disabled(busy != nil) } }
        }
        .interactiveDismissDisabled(busy != nil)
        .task { await readAlerts() }
        .fileImporter(isPresented: $isPicking, allowedContentTypes: [.zip, .data]) { result in
            work("Checking the backup…") {
                let picked = try result.get(), isScoped = picked.startAccessingSecurityScopedResource()
                defer { if isScoped { picked.stopAccessingSecurityScopedResource() } }
                let copy = URL.temporaryDirectory.appending(path: "restore.zip")
                found = try await Task.detached {
                    try? FileManager.default.removeItem(at: copy)
                    try FileManager.default.copyItem(at: picked, to: copy)
                    return (copy, try Backup.inspect(copy))
                }.value
            }
        }
        .confirmationDialog("Replace everything with this backup?", isPresented: Binding { found != nil } set: { if !$0 { found = nil } }, titleVisibility: .visible, presenting: found) { found in
            Button("Replace everything", role: .destructive) { work("Restoring…") { try await app.restore(found.file) } }
        } message: { found in Text("From \(Words.dateLong(found.manifest.createdAt)): \(found.manifest.contents). What's in the app now is replaced, so make a backup of it first if you may want it.") }
        .alert("That didn't work", isPresented: Binding { problem != nil } set: { if !$0 { problem = nil } }) { Button("OK") {} } message: { Text(problem ?? "") }
    }

    private func readAlerts() async { alerts = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus }
    private func work(_ text: String, _ job: @escaping () async throws -> Void) {
        busy = text
        Task {
            do { try await job() } catch { problem = error.localizedDescription }
            busy = nil
        }
    }
    private func access(_ title: String, isOn: Bool, isAsked: Bool, _ ask: @escaping () async -> Void) -> some View {
        LabeledContent(title) {
            if isOn { Text("On") } else {
                Button("Turn on") {
                    if isAsked, let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) } else { Task { await ask(); await readAlerts() } }
                }
            }
        }
    }
}
