import OnespaceCore
import SwiftUI

/// Tabs on an iPhone and in a narrow iPad window, a sidebar beside the content everywhere else. Both show the same `Router`.
struct RootView: View {
    @Environment(\.horizontalSizeClass) private var width
    @Environment(AppModel.self) private var app
    @Environment(Router.self) private var router

    var body: some View {
        @Bindable var router = router
        Group { if width == .compact { Tabs() } else { Split() } }
            .overlay(alignment: .bottom) { ToastBar() }
            .animation(.snappy, value: app.toast)
            .sheet(item: $router.sheet) { SheetScreen(sheet: $0) }
            .alert("Something went wrong", isPresented: Binding { app.problem != nil } set: { if !$0 { app.problem = nil } }) { Button("OK") {} } message: { Text(app.problem ?? "") }
            .tint(.accentColor)
    }
}

private struct Tabs: View {
    @Environment(Router.self) private var router
    var body: some View {
        TabView(selection: Binding { TabGroup(router.section) } set: { group in
            // The open tab again goes back to its start.
            router.open(router.shown(in: group), TabGroup(router.section) == group ? [] : nil)
        }) {
            ForEach(TabGroup.allCases) { group in
                let shown = router.shown(in: group)
                NavigationStack(path: router.path(of: shown)) {
                    PlaceScreen(place: shown)
                        .safeAreaInset(edge: .top, spacing: 0) {
                            if group.sections.count > 1 {
                                Picker("Section", selection: Binding { shown } set: { router.section = $0 }) { ForEach(group.sections) { Text($0.label).tag($0) } }
                                    .pickerStyle(.segmented).padding(.horizontal, 16).padding(.vertical, 8).background(.bar)
                            }
                        }
                        .navigationDestination(for: Route.self) { RouteScreen(route: $0) }
                }
                .id(shown)
                .tabItem { Label(group.label, systemImage: group.icon) }
                .tag(group)
            }
        }
    }
}

private struct Split: View {
    @Environment(Router.self) private var router
    var body: some View {
        NavigationSplitView {
            Sidebar().navigationSplitViewColumnWidth(min: 240, ideal: 300, max: 380)
        } detail: {
            NavigationStack(path: router.path(of: router.section)) {
                PlaceScreen(place: router.section).navigationDestination(for: Route.self) { RouteScreen(route: $0) }
            }
            .id(router.section)
        }
    }
}

private struct Sidebar: View {
    @Environment(AppModel.self) private var app
    @Environment(Router.self) private var router
    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 2) {
                ForEach(Place.allCases) { place in
                    let isOpen = router.section == place && !isNoteOpen
                    Button { router.open(place) } label: {
                        Label(place.label, systemImage: place.icon).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).padding(.horizontal, 12)
                            .background(isOpen ? Color.primarySoft : .clear, in: .rect(cornerRadius: 14)).foregroundStyle(isOpen ? Color.onPrimarySoft : Color.ink).contentShape(.rect)
                    }
                    .buttonStyle(.plain).hoverEffect(.highlight).accessibilityAddTraits(isOpen ? .isSelected : [])
                }
                NoteTree().padding(.top, 14)
            }
            .padding(.horizontal, 10).padding(.bottom, 20)
        }
        .navigationTitle("Onespace")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { Button("Search", systemImage: "magnifyingglass") { router.sheet = .search } }
            ToolbarItem(placement: .topBarTrailing) { Button("New note", systemImage: "square.and.pencil") { app.newNote() } }
            ToolbarItem(placement: .bottomBar) {
                HStack { Button { router.sheet = .settings } label: { Label("Settings", systemImage: "gearshape").labelStyle(.titleAndIcon) }; Spacer() }
            }
        }
    }
    private var isNoteOpen: Bool { if router.section == .notes, case .note = router.current { true } else { false } }
}

struct PlaceScreen: View {
    let place: Place
    var body: some View {
        switch place {
        case .today: TodayScreen(); case .notes: NotesScreen(); case .calendar: CalendarScreen(); case .countdowns: CountdownsScreen()
        case .reminders: RemindersScreen(); case .projects: ProjectsScreen(); case .upkeep: UpkeepScreen()
        }
    }
}

struct RouteScreen: View {
    let route: Route
    var body: some View {
        switch route {
        case .note(let id): NoteView(id: id).id(id)
        case .trash: TrashScreen()
        case .reminderList(let id): ReminderListScreen(id: id)
        case .finishedReminders: FinishedScreen()
        case .project(let id): ProjectScreen(id: id)
        case .upkeepItem(let id): UpkeepItemScreen(id: id)
        }
    }
}

private struct SheetScreen: View {
    let sheet: Sheet
    @Environment(Store.self) private var store
    var body: some View {
        switch sheet {
        case .search: SearchSheet()
        case .settings: SettingsSheet()
        case .customizeToday: CustomizeToday()
        case .reminder(let r): ReminderEditor(r ?? store.draftReminder(), in: store)
        case .reminderList(let l): ReminderListEditor(list: l ?? store.draftList())
        case .countdown(let c): CountdownEditor(countdown: c ?? Countdown(targetAt: Days.add(1, to: Days.start(nowMillis))))
        case .project(let p): ProjectEditor(project: p ?? store.draftProject())
        case .asset(let a): AssetEditor(asset: a ?? Asset(), in: store)
        case .upkeepTask(let t): UpkeepTaskEditor(task: t)
        case .upkeepLog(let l): UpkeepLogEditor(log: l)
        case .expense(let e): ExpenseEditor(expense: e)
        case .event(let day): EventForm(day: day).ignoresSafeArea()
        case .look(let p): LookSheet(page: p)
        case .movePage(let p): MoveSheet(page: p)
        case .linkNote(let p): LinkNoteSheet(project: p)
        }
    }
}
