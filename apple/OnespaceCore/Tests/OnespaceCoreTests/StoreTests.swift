import Foundation
import Testing
@testable import OnespaceCore

@MainActor struct StoreTests {
    let box: Sandbox
    var store: Store { box.store }
    init() throws { box = try Sandbox() }

    @Test func firstRunMakesTheStarterListsOnce() throws {
        #expect(store.reminderLists.map(\.title) == ["Reminders", "Home", "Groceries"])
        try box.reopen()
        #expect(store.reminderLists.count == 3)
        #expect(try store.db.query("SELECT identity_hash AS h FROM room_master_table").first?.get("h") == Schema.roomIdentityHash)
    }

    @Test func completingTakesSubtasksAlongAndUndoBringsThemBack() throws {
        let r = try #require(try store.quickAdd("Paint fence"))
        var sub = store.draftReminder(parentId: r.id)
        sub.title = "Buy paint"
        try store.saveReminder(sub)
        let undo = try store.complete(r)
        #expect(store.reminders.allSatisfy { $0.completedAt != nil })
        #expect(store.finishedReminders.count == 1)
        try undo()
        #expect(store.reminders.allSatisfy { $0.completedAt == nil })
    }

    @Test func repeatingMovesOnPastToday() throws {
        var r = store.draftReminder(dueAt: Days.at(minutes: 600, on: Days.of(2026, 1, 1)))
        (r.title, r.hasTime, r.repeat) = ("Stretch", true, .weekdays)
        try store.saveReminder(r)
        _ = try store.complete(store.reminders[0], now: Days.at(minutes: 700, on: Days.of(2026, 3, 7))) // a Saturday
        #expect(store.reminders[0].completedAt == nil)
        #expect(store.reminders[0].dueAt == Days.at(minutes: 600, on: Days.of(2026, 3, 9)))
    }

    @Test func deletingAListKeepsProjectTasksAndCanBeUndone() throws {
        let list = store.reminderLists[1]
        var project = store.draftProject()
        project.title = "Deck"
        try store.saveProject(project)
        try store.quickAdd("Loose", listId: list.id)
        try store.quickAdd("Sand it", listId: list.id, projectId: project.id)
        let undo = try store.deleteList(list)
        #expect(store.reminders.map(\.title) == ["Sand it"])
        #expect(store.reminders[0].listId == nil)
        try undo()
        #expect(store.reminders.count == 2)
        #expect(store.reminders.allSatisfy { $0.listId == list.id })
    }

    @Test func everyOpenTaskIsReachable() throws {
        try store.quickAdd("Someday")
        try store.quickAdd("Walk dog today")
        let titles = store.openReminders().flatMap(\.items).map(\.title)
        #expect(Set(titles) == ["Someday", "Walk dog"])
        #expect(store.openReminders().last?.title == "No date")
    }

    @Test func upkeepByDateAndOdometer() throws {
        var car = Asset(name: "Truck", category: .vehicle)
        car.odometer = 10_000
        try store.saveAsset(car)
        car = store.assets[0]
        #expect(car.odometerAt != nil)
        var task = store.draftTask(for: car, QuickTask(title: "Oil change", value: 6, unit: .months, distance: 5000))
        task.lastDoneAt = nowMillis
        try store.save(task)
        #expect(store.upkeepItems()[0].tasks[0].status == .later)
        let undo = try store.complete(task, mileage: 14_800)
        #expect(store.assets[0].odometer == 14_800)
        #expect(store.upkeepLogs.count == 1)
        try undo()
        #expect(store.assets[0].odometer == 10_000)
        car.odometer = 14_700
        try store.saveAsset(car)
        let due = store.upkeepItems()[0].tasks[0]
        #expect(due.byDistance && due.status == .soon && due.distanceLeft == 300)

        let back = try store.deleteAsset(store.assets[0])
        #expect(store.assets.isEmpty && store.upkeepTasks.isEmpty)
        try back()
        #expect(store.upkeepTasks.count == 1)
    }

    @Test func deletingAProjectTakesWhatIsInIt() throws {
        var p = store.draftProject()
        p.title = "Kitchen"
        try store.saveProject(p)
        try store.quickAdd("Order tiles", projectId: p.id)
        try store.saveExpense(ProjectExpense(projectId: p.id, title: "Tiles", amountCents: 9900))
        #expect(store.totals(of: p) == ProjectTotals(tasks: 1, done: 0, spent: 9900))
        let note = try store.ensureNote(for: store.projects[0])
        #expect(try store.ensureNote(for: store.projects[0]) == note)
        #expect(store.tree.byId[note] == nil) // it stays out of Notes
        #expect(try store.readBlocks(note).map(\.text) == ["Ideas", "", "Notes", ""])
        try store.deleteProject(store.projects[0])
        #expect(store.expenses.isEmpty && store.reminders.isEmpty)
        #expect(store.page(note)?.trashedAt != nil)
    }

    @Test func alertsAreAheadAndLimited() throws {
        for i in 0..<70 { try store.quickAdd("R\(i)", dueAt: Days.add(i + 1, to: Days.start(nowMillis))) }
        try store.save(Countdown(title: "Trip", targetAt: Days.add(10, to: nowMillis), remindMinutesBefore: 24 * 60))
        try store.save(UpkeepTask(assetId: nil, title: "Late", startAt: Days.add(-5, to: nowMillis)))
        let alerts = store.upcomingAlerts()
        #expect(alerts.count == 60)
        #expect(alerts.allSatisfy { $0.at > nowMillis })
        #expect(alerts.contains { $0.target == .upkeep } && alerts.contains { $0.target == .countdowns })
        #expect(Set(alerts.map(\.id)).count == 60)
    }

    // MARK: Pages

    @Test func movingKeepsLinksAndRefusesLoops() throws {
        let book = try store.createPage(in: nil, title: "Book"), folder = try store.createPage(in: book, title: "Folder", folder: true), note = try store.createPage(in: folder, title: "Note")
        #expect(!store.canMove(store.page(book)!, to: folder))
        #expect(!store.canMove(store.page(folder)!, to: note))
        try store.move(store.page(note)!, to: book)
        #expect(try store.readBlocks(folder).isEmpty)
        #expect(try store.readBlocks(book).filter { $0.childPageId == note }.count == 1)
        try store.move(store.page(folder)!, to: nil)
        #expect(store.page(folder)!.isNotebook && !store.page(folder)!.isFolder)
        #expect(store.tree.notes(in: book) == 1)
    }

    @Test func trashRestoreAndDeleteForever() throws {
        let book = try store.createPage(in: nil, title: "Book"), note = try store.createPage(in: book, title: "Note")
        let name = try store.storage.save(Data([1]), as: "jpg", in: .noteImages)
        let editor = try NoteEditor(note, in: store)
        editor.insert(.image, after: nil, text: name)
        try editor.close()
        try store.saveInk(note, strokes: [InkStroke(id: 1, tool: .pen, color: 0xFF000000, width: 2, points: [1, 2, 0.5])], drawing: Data([9]))
        _ = try store.trash(store.page(book)!)
        #expect(store.trashedPages.map(\.id) == [book])
        try store.restore(store.page(book)!)
        #expect(store.tree.children(book).map(\.id) == [note])
        _ = try store.trash(store.page(note)!)
        _ = try store.trash(store.page(book)!)
        try store.deleteForever([store.page(book)!])
        #expect(store.pages.isEmpty)
        #expect(store.storage.names(in: .noteImages).isEmpty)
        #expect(try store.db.query("SELECT 1 FROM page_drawings").isEmpty)
    }

    @Test func aNoteWhoseHomeIsGoneGoesToQuickNotes() throws {
        let book = try store.createPage(in: nil, title: "Book"), note = try store.createPage(in: book, title: "Note")
        _ = try store.trash(store.page(note)!)
        _ = try store.trash(store.page(book)!)
        try store.restore(store.page(note)!)
        #expect(store.page(store.page(note)!.parentId)?.title == "Quick notes")
    }

    @Test func writingOnANotebookMovesIntoANote() throws {
        let book = try store.createPage(in: nil, title: "Old")
        let ink = #"{"strokes":[{"id":5,"points":[1,2,0.5]}]}"#
        try store.write([.insert(Block(pageId: book, text: "Loose words", sortOrder: 1)), .update("pages", book, [("ink", ink)])])
        try box.reopen()
        let inside = store.tree.children(book)
        #expect(inside.count == 1)
        #expect(try store.readBlocks(inside[0].id).map(\.text) == ["Loose words"])
        #expect(try store.readInk(inside[0].id).strokes?.count == 1)
        #expect(try store.readInk(book).strokes?.isEmpty == true)
        try box.reopen()
        #expect(store.tree.children(book).count == 1)
    }

    @Test func search() throws {
        let note = try box.note()
        try store.rename(store.page(note)!, to: "Recipes")
        let editor = try NoteEditor(note, in: store)
        editor.type(editor.blocks[0].id, "Bake at 100% heat_now", cursor: 21)
        #expect(try store.searchNotes("recipes bake").map(\.id) == [note]) // also before it's saved
        #expect(try store.searchNotes("100%").first?.line == "Bake at 100% heat_now")
        #expect(try store.searchNotes("heatxnow").isEmpty)
        #expect(try store.searchNotes(" ").isEmpty)
    }
}
