import OnespaceCore
import SwiftUI

@main
struct OnespaceApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @Environment(\.scenePhase) private var phase
    @State private var app = AppModel.shared

    var body: some Scene {
        WindowGroup {
            Group {
                switch app.state {
                case .ready(let data):
                    RootView()
                        .environment(data.store)
                        .environment(data.settings)
                        .preferredColorScheme(data.settings.colorScheme)
                        .id(ObjectIdentifier(data.store)) // a restore starts every screen over
                case .failed(let message):
                    ContentUnavailableView {
                        Label("Onespace can't open its data", systemImage: "externaldrive.badge.exclamationmark")
                    } description: {
                        Text(message)
                    } actions: {
                        Button("Try again") { app.open() }.buttonStyle(.borderedProminent)
                    }
                }
            }
            .environment(app)
            .environment(app.router)
        }
        .onChange(of: phase) { _, now in
            if now == .active { app.becameActive() } else { app.saveOpenNote() }
        }
        .commands { AppCommands(app: app) }
    }
}

/// Shortcuts for a keyboard on an iPad. They also show when Command is held.
struct AppCommands: Commands {
    let app: AppModel
    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("New Note") { app.newNote() }.keyboardShortcut("n")
            Button("New Handwritten Note") { app.newNote(drawing: true) }.keyboardShortcut("n", modifiers: [.command, .shift])
            Button("New Reminder") { app.router.sheet = .reminder(nil) }.keyboardShortcut("r", modifiers: [.command, .shift])
        }
        CommandGroup(after: .toolbar) {
            Button("Search") { app.router.sheet = .search }.keyboardShortcut("k")
            ForEach(Array(Place.allCases.enumerated()), id: \.element) { i, section in
                Button(section.label) { app.router.open(section) }.keyboardShortcut(KeyEquivalent(Character("\(i + 1)")))
            }
        }
    }
}
