#if DEBUG
import OnespaceCore
import PencilKit

/// Made-up data for screenshots and tests, kept apart from anything real. Launch with `-demo`, and `-open` with a section's name or `note`, `draw`.
@MainActor
enum DemoData {
    private static let arguments = ProcessInfo.processInfo.arguments
    static var isWanted: Bool { arguments.contains("-demo") }
    /// The simulator has no Pencil, so UI tests let a finger take the way a Pencil's touches do.
    static let fingersArePencils = arguments.contains("-fingers-are-pencils")

    static func fill(_ store: Store, _ router: Router) {
        do {
            let today = Days.start(nowMillis), ideas = try note(store)
            try store.quickAdd("Water the plants today at 6pm")
            try store.quickAdd("Call the plumber tomorrow at 3pm !!")
            try store.quickAdd("Return library books")
            try store.save(Countdown(title: "Lake trip", emoji: "🏕️", colorIndex: 3, targetAt: Days.add(12, to: today)))
            try store.save(Countdown(title: "Grandma's birthday", emoji: "🎂", colorIndex: 1, targetAt: Days.add(4, to: today), repeat: .yearly))
            var project = store.draftProject()
            (project.title, project.emoji, project.status, project.area, project.budgetCents, project.targetDate) = ("Paint the hallway", "🎨", .inProgress, "Upstairs", 25_000, Days.add(20, to: today))
            try store.saveProject(project)
            try store.quickAdd("Buy rollers", projectId: project.id)
            try store.linkNote(ideas, to: project)
            var car = Asset(name: "Blue wagon", category: .vehicle)
            (car.brand, car.odometer) = ("Volvo", 48_200)
            try store.saveAsset(car)
            try store.save(UpkeepTask(assetId: car.id, title: "Rotate tires", intervalValue: 6, startAt: Days.add(3, to: today)))

            let open = arguments.firstIndex(of: "-open").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil }
            if let place = open.flatMap(Place.init(rawValue:)) { router.open(place) }
            if open == "note" || open == "draw" {
                router.open(.notes, [.note(ideas)])
                if open == "draw" { DispatchQueue.main.async { AppModel.shared.session(for: ideas)?.isDrawing = true } }
            }
        } catch { assertionFailure("\(error)") }
    }

    private static func note(_ store: Store) throws -> String {
        let house = try store.createPage(in: nil, title: "House", color: Page.notebookColor)
        _ = try store.createPage(in: house, title: "Garden plan")
        let id = try store.createPage(in: house, title: "Hallway ideas", icon: "🎨")
        let editor = try NoteEditor(id, in: store)
        for (type, text) in [(BlockType.h1, "Colors to try"), (.bullet, "Warm white for the ceiling"), (.bullet, "Deep green below the rail"), (.todo, "Order two samples"), (.quote, "Measure twice, paint once."), (.callout, "The rail is 92 cm from the floor.")] {
            editor.insert(type, after: editor.blocks.last?.id, text: text)
        }
        if let first = editor.blocks.first, first.text.isEmpty { editor.remove(first.id) }
        try editor.close()
        try store.setFavorite(store.page(id)!, true)
        // A house, a wave and a highlight.
        let house2: [(Double, Double)] = [(80, 470), (80, 380), (140, 325), (200, 380), (200, 470), (80, 470)]
        var strokes = zip(house2, house2.dropFirst()).enumerated().map { i, line in
            stroke(Int64(i), .pen, 0xFF1E88E5, 5) { t in (line.0.0 + (line.1.0 - line.0.0) * t, line.0.1 + (line.1.1 - line.0.1) * t, 0.3 + 0.5 * sin(.pi * t)) }
        }
        strokes.append(stroke(10, .pen, 0xFFE0567A, 6) { t in (230 + 110 * t, 420 + 26 * sin(t * 4 * .pi), t) })
        strokes.append(stroke(11, .highlighter, 0xFFF5C451, 20) { t in (225 + 120 * t, 470, 0.5) })
        let codec = InkCodec(), drawing = codec.drawing(from: strokes)
        try store.saveInk(id, strokes: codec.strokes(from: drawing), drawing: drawing.dataRepresentation())
        return id
    }
    static func stroke(_ i: Int64, _ tool: InkStroke.Tool, _ color: UInt32, _ width: Double, _ at: (Double) -> (Double, Double, Double)) -> InkStroke {
        InkStroke(id: 1_790_000_000_000_000 + i * 1_000_000, tool: tool, color: color, width: width, points: (0...40).flatMap { n -> [Double] in let p = at(Double(n) / 40); return [p.0, p.1, p.2] })
    }
}
#endif
