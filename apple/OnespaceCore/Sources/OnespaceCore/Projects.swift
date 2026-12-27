import Foundation

extension Project {
    public var displayTitle: String { title.trimmingCharacters(in: .whitespaces).isEmpty ? "Untitled project" : title }
    public func isLate(now: Millis = nowMillis) -> Bool { status != .done && targetDate.map { Days.between(now, $0) < 0 } ?? false }
    public func timeline(now: Millis = nowMillis) -> String? {
        if status == .done { return completedAt.map { "Finished \(Words.short($0, now: now))" } ?? "Finished" }
        if let target = targetDate {
            let days = Days.between(now, target)
            return days < 0 ? "\(Words.count(-days, "day")) past target" : days == 0 ? "Due today" : days == 1 ? "Due tomorrow" : days <= 30 ? "Due in \(days) days" : "Due \(Words.short(target, now: now))"
        }
        return startDate.map { "\(Days.between(now, $0) > 0 ? "Starts" : "Started") \(Words.short($0, now: now))" }
    }
}

public struct ProjectTotals: Equatable { public let tasks: Int, done: Int, spent: Int }

extension Store {
    public func totals(of project: Project) -> ProjectTotals {
        let tasks = tasks(of: project)
        return ProjectTotals(tasks: tasks.count, done: tasks.count { $0.completedAt != nil }, spent: expenses.reduce(0) { $0 + ($1.projectId == project.id ? $1.amountCents : 0) })
    }
    public func tasks(of project: Project) -> [Reminder] { reminders.filter { $0.projectId == project.id && $0.parentId == nil } }

    public func draftProject() -> Project { Project(sortOrder: nextSort(projects.map(\.sortOrder))) }

    /// Saves a project and notes when it was finished. A form opened before the project got its note keeps the link.
    public func saveProject(_ project: Project) throws {
        let old = projects.first { $0.id == project.id }
        var p = project
        p.title = p.title.trimmingCharacters(in: .whitespacesAndNewlines)
        p.completedAt = p.status != .done ? nil : old?.status == .done ? old?.completedAt : nowMillis
        p.updatedAt = nowMillis
        p.pageId = p.pageId ?? old?.pageId
        try write([.upsert(p)])
        if let photo = old?.iconPhoto, photo != p.iconPhoto { storage.remove(.projectPhotos, photo) }
    }

    /// Writes something in a project, which counts as changing the project.
    private func write(in projectId: String, _ statements: [Statement]) throws { try write(statements + [.update("projects", projectId, [("updatedAt", nowMillis)])]) }
    public func saveExpense(_ e: ProjectExpense) throws { try write(in: e.projectId, [.upsert(e)]) }
    public func deleteExpense(_ e: ProjectExpense) throws -> Undo {
        try write(in: e.projectId, [.delete("project_expenses", e.id)])
        return { [weak self] in try self?.saveExpense(e) }
    }
    public func savePhoto(_ p: ProjectPhoto) throws { try write(in: p.projectId, [.upsert(p)]) }
    public func deletePhoto(_ p: ProjectPhoto) throws {
        try write(in: p.projectId, [.delete("project_photos", p.id)])
        storage.remove(.projectPhotos, p.file)
    }
    public func linkNote(_ pageId: String, to project: Project) throws {
        try write(in: project.id, [Statement("INSERT INTO project_notes (projectId, pageId, linkedAt) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", [project.id, pageId, nowMillis])])
    }
    public func unlinkNote(_ pageId: String, from project: Project) throws {
        try write(in: project.id, [Statement("DELETE FROM project_notes WHERE projectId = ? AND pageId = ?", [project.id, pageId])])
    }

    /// Deletes a project with its tasks, costs and photos. Linked notes stay, and its own note goes to the Notes trash.
    public func deleteProject(_ p: Project) throws {
        let ideas: [String] = try db.query("SELECT file FROM project_ideas WHERE projectId = ?", [p.id]).compactMap { $0.get("file") }
        let doomed = projectPhotos.filter { $0.projectId == p.id }.map(\.file) + ideas + [p.iconPhoto].compactMap { $0 }
        try write([
            Statement("DELETE FROM reminders WHERE projectId = ?", [p.id]),
            Statement("DELETE FROM reminders WHERE parentId IS NOT NULL AND parentId NOT IN (SELECT id FROM reminders)"),
            .delete("projects", p.id),
        ] + (p.pageId.map { withDescendants($0).map { .update("pages", $0, [("trashedAt", nowMillis)]) } } ?? []))
        for file in doomed { storage.remove(.projectPhotos, file) }
    }

    /// The project's own note, made the first time it's opened. It lives inside the project and stays out of Notes. Ideas that version
    /// 1.27 kept in the project move into it.
    public func ensureNote(for project: Project) throws -> String {
        let existing = pages.first { $0.id == project.pageId && $0.trashedAt == nil }
        let ideas = try db.query("SELECT id, kind, text, url, file FROM project_ideas WHERE projectId = ? ORDER BY createdAt", [project.id])
        if let existing, ideas.isEmpty { return existing.id }

        var statements: [Statement] = [], last = 0.0
        let id: String
        if let existing {
            id = existing.id
            last = try readBlocks(id).last?.sortOrder ?? 0
        } else {
            // The same id on every device, so two that open it before syncing don't end up with a note each.
            let fixed = stableId("project-note", project.id)
            id = pages.contains { $0.id == fixed } ? newId() : fixed
            let lines: [(BlockType, String)] = [(.h2, "Ideas"), (.paragraph, ""), (.h2, "Notes"), (.paragraph, "")]
            let blocks = lines.enumerated().map { i, l in Block(id: stableId("project-line", id, String(i + 1)), pageId: id, type: l.0, text: l.1, sortOrder: Double(i + 1)) }
            statements = newPage(id: id, in: nil, title: "Project Notes", icon: project.emoji, folder: false, color: project.colorIndex, projectId: project.id, blocks: blocks).statements
            statements.append(.update("projects", project.id, [("pageId", id)]))
            last = 4
        }
        func add(_ type: BlockType, _ text: String) {
            last += 1
            statements.append(.insert(Block(pageId: id, type: type, text: text, sortOrder: last)))
        }
        var moved: [String] = []
        for idea in ideas {
            if idea.get("kind", "") == "PHOTO", let file: String = idea.get("file"), let from = storage.url(.projectPhotos, file), let to = storage.url(.noteImages, file) {
                // The picture may be missing or impossible to copy now; the idea stays for next time.
                if !FileManager.default.fileExists(atPath: to.path) { do { try FileManager.default.copyItem(at: from, to: to) } catch { continue } }
                moved.append(file)
                add(.image, file)
            } else if idea.get("kind", "") == "LINK", let url: String = idea.get("url") { add(.link, url) }
            for line in idea.get("text", "").split(separator: "\n").map({ $0.trimmingCharacters(in: .whitespaces) }) where !line.isEmpty { add(.paragraph, line) }
            statements.append(.delete("project_ideas", idea.get("id", "")))
        }
        if !ideas.isEmpty { add(.paragraph, "") }
        try write(statements)
        for file in moved { storage.remove(.projectPhotos, file) }
        return id
    }
}
