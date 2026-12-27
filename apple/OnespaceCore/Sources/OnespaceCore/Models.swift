import Foundation

/// Epoch milliseconds, as every Onespace app stores times. A "day" is its local midnight.
public typealias Millis = Int

public extension Date {
    init(millis: Millis) { self.init(timeIntervalSince1970: Double(millis) / 1000) }
    var millis: Millis { Int((timeIntervalSince1970 * 1000).rounded()) }
}
public var nowMillis: Millis { Date().millis }
public func newId() -> String { UUID().uuidString.lowercased() }

/// A value stored by name. One this version doesn't know reads as `fallback`.
public protocol StoredEnum: RawRepresentable<String>, CaseIterable, SQLConvertible, Hashable, Sendable, Identifiable {
    static var fallback: Self { get }
}
public extension StoredEnum {
    var sql: SQLValue { .text(rawValue) }
    static func read(_ v: SQLValue) -> Self? { String.read(v).flatMap(Self.init(rawValue:)) }
    var id: String { rawValue }
}

public enum BlockType: String, StoredEnum {
    case paragraph = "PARAGRAPH", h1 = "H1", h2 = "H2", h3 = "H3", bullet = "BULLET", numbered = "NUMBERED", todo = "TODO", quote = "QUOTE"
    case callout = "CALLOUT", code = "CODE", divider = "DIVIDER", page = "PAGE", link = "LINK", image = "IMAGE"
    public static let fallback = paragraph
    public var isList: Bool { self == .bullet || self == .numbered || self == .todo }
    public var isTextual: Bool { ![.divider, .page, .link, .image].contains(self) }
}
public enum PaperStyle: String, StoredEnum {
    case blank = "BLANK", ruled = "RULED", grid = "GRID", dots = "DOTS"
    public static let fallback = blank
    public var label: String { rawValue.capitalized }
}
public enum Repeat: String, StoredEnum {
    case none = "NONE", weekly = "WEEKLY", monthly = "MONTHLY", yearly = "YEARLY"
    public static let fallback = none
    public var label: String { switch self { case .none: "Once"; case .weekly: "Every week"; case .monthly: "Every month"; case .yearly: "Every year" } }
}
public enum AssetCategory: String, StoredEnum {
    case appliance = "APPLIANCE", hvac = "HVAC", plumbing = "PLUMBING", electrical = "ELECTRICAL", roofExterior = "ROOF_EXTERIOR"
    case yard = "YARD", vehicle = "VEHICLE", safety = "SAFETY", other = "OTHER"
    public static let fallback = other
    public var label: String {
        switch self {
        case .appliance: "Appliance"; case .hvac: "Heating & cooling"; case .plumbing: "Plumbing"; case .electrical: "Electrical"
        case .roofExterior: "Roof & exterior"; case .yard: "Yard & garden"; case .vehicle: "Vehicle"; case .safety: "Safety"; case .other: "Other"
        }
    }
    public var emoji: String {
        switch self {
        case .appliance: "🧺"; case .hvac: "🌡️"; case .plumbing: "🚰"; case .electrical: "💡"
        case .roofExterior: "🏠"; case .yard: "🌿"; case .vehicle: "🚗"; case .safety: "🧯"; case .other: "🔧"
        }
    }
}
public enum IntervalUnit: String, StoredEnum {
    case days = "DAYS", weeks = "WEEKS", months = "MONTHS", years = "YEARS"
    public static let fallback = months
    public var label: String { rawValue.capitalized }
}
public enum LogKind: String, StoredEnum {
    case maintenance = "MAINTENANCE", repair = "REPAIR", install = "INSTALL", inspection = "INSPECTION", upgrade = "UPGRADE"
    public static let fallback = maintenance
    public var label: String { rawValue.capitalized }
    public var color: Int { switch self { case .maintenance: 4; case .repair: 1; case .install: 3; case .inspection: 5; case .upgrade: 0 } }
}
public enum Priority: String, StoredEnum {
    case none = "NONE", low = "LOW", medium = "MEDIUM", high = "HIGH"
    public static let fallback = none
    public var label: String { rawValue.capitalized }
}
public enum ReminderRepeat: String, StoredEnum {
    case none = "NONE", daily = "DAILY", weekdays = "WEEKDAYS", weekly = "WEEKLY", monthly = "MONTHLY", yearly = "YEARLY"
    public static let fallback = none
    public var label: String { self == .none ? "Never" : rawValue.capitalized }
}
public enum ProjectStatus: String, StoredEnum {
    case idea = "IDEA", planning = "PLANNING", inProgress = "IN_PROGRESS", onHold = "ON_HOLD", done = "DONE"
    public static let fallback = planning
    public var label: String { switch self { case .idea: "Idea"; case .planning: "Planning"; case .inProgress: "In progress"; case .onHold: "On hold"; case .done: "Done" } }
    public var color: Int { switch self { case .idea: 7; case .planning: 4; case .inProgress: 2; case .onHold: 6; case .done: 3 } }
}
public enum ExpenseCategory: String, StoredEnum {
    case materials = "MATERIALS", labor = "LABOR", tools = "TOOLS", permits = "PERMITS", delivery = "DELIVERY", other = "OTHER"
    public static let fallback = other
    public var label: String { rawValue.capitalized }
}
public enum PhotoKind: String, StoredEnum {
    case before = "BEFORE", progress = "PROGRESS", purchased = "PURCHASED", receipt = "RECEIPT", after = "AFTER", none = "NONE"
    public static let fallback = none
    public var label: String { self == .none ? "No tag" : rawValue.capitalized }
}

/// A row of one table.
public protocol Record: Identifiable, Equatable, Sendable {
    static var table: String { get }
    /// How the store reads the whole table.
    static var select: String { get }
    init(row: Row)
    /// Every column, the key first.
    var columns: [(String, SQLConvertible)] { get }
}

/// A page without its two big columns, `ink` and `items`, which only an open note reads.
public struct Page: Record, Hashable {
    public static let table = "pages"
    public static let select = "SELECT id, parentId, title, icon, coverColor, isFavorite, trashedAt, sortOrder, createdAt, updatedAt, paper, isFolder, projectId FROM pages ORDER BY sortOrder"
    public var id: String, parentId: String?, title: String, icon: String?, coverColor: Int?, isFavorite: Bool, trashedAt: Millis?, sortOrder: Double
    public var createdAt: Millis, updatedAt: Millis, paper: PaperStyle, isFolder: Bool, projectId: String?
    public init(row r: Row) {
        id = r.get("id", ""); parentId = r.get("parentId"); title = r.get("title", ""); icon = r.get("icon"); coverColor = r.get("coverColor")
        isFavorite = r.get("isFavorite", false); trashedAt = r.get("trashedAt"); sortOrder = r.get("sortOrder", 0); createdAt = r.get("createdAt", 0)
        updatedAt = r.get("updatedAt", 0); paper = r.get("paper", .fallback); isFolder = r.get("isFolder", false); projectId = r.get("projectId")
    }
    public init(id: String = newId(), parentId: String?, title: String = "", icon: String? = nil, coverColor: Int? = nil, isFavorite: Bool = false, trashedAt: Millis? = nil,
                sortOrder: Double = 1, createdAt: Millis = nowMillis, updatedAt: Millis = nowMillis, paper: PaperStyle = .blank, isFolder: Bool = false, projectId: String? = nil) {
        self.id = id; self.parentId = parentId; self.title = title; self.icon = icon; self.coverColor = coverColor; self.isFavorite = isFavorite; self.trashedAt = trashedAt
        self.sortOrder = sortOrder; self.createdAt = createdAt; self.updatedAt = updatedAt; self.paper = paper; self.isFolder = isFolder; self.projectId = projectId
    }
    public var columns: [(String, SQLConvertible)] {
        [("id", id), ("parentId", parentId), ("title", title), ("icon", icon), ("coverColor", coverColor), ("isFavorite", isFavorite), ("trashedAt", trashedAt), ("sortOrder", sortOrder),
         ("createdAt", createdAt), ("updatedAt", updatedAt), ("paper", paper), ("isFolder", isFolder), ("projectId", projectId)]
    }
}

public struct Block: Record, Hashable {
    public static let table = "blocks"
    public static let select = "SELECT * FROM blocks ORDER BY sortOrder"
    public var id: String, pageId: String, type: BlockType, text: String, checked: Bool, indent: Int, childPageId: String?, sortOrder: Double
    public init(row r: Row) {
        id = r.get("id", ""); pageId = r.get("pageId", ""); type = r.get("type", .fallback); text = r.get("text", ""); checked = r.get("checked", false)
        indent = r.get("indent", 0); childPageId = r.get("childPageId"); sortOrder = r.get("sortOrder", 0)
    }
    public init(id: String = newId(), pageId: String, type: BlockType = .paragraph, text: String = "", checked: Bool = false, indent: Int = 0, childPageId: String? = nil, sortOrder: Double = 0) {
        self.id = id; self.pageId = pageId; self.type = type; self.text = text; self.checked = checked; self.indent = indent; self.childPageId = childPageId; self.sortOrder = sortOrder
    }
    public var columns: [(String, SQLConvertible)] {
        [("id", id), ("pageId", pageId), ("type", type), ("text", text), ("checked", checked), ("indent", indent), ("childPageId", childPageId), ("sortOrder", sortOrder)]
    }
}

public struct Countdown: Record {
    public static let table = "countdowns"
    public static let select = "SELECT * FROM countdowns ORDER BY targetAt"
    public var id: String, title: String, emoji: String, colorIndex: Int, targetAt: Millis, allDay: Bool, `repeat`: Repeat, notes: String, remindMinutesBefore: Int?
    public var pinned: Bool, createdAt: Millis
    /// A suggestion (see `Holidays`) whose date this countdown follows each year.
    public var holiday: String?
    public init(row r: Row) {
        id = r.get("id", ""); title = r.get("title", ""); emoji = r.get("emoji", ""); colorIndex = r.get("colorIndex", 0); targetAt = r.get("targetAt", 0); allDay = r.get("allDay", true)
        `repeat` = r.get("repeat", .fallback); notes = r.get("notes", ""); remindMinutesBefore = r.get("remindMinutesBefore"); pinned = r.get("pinned", false)
        createdAt = r.get("createdAt", 0); holiday = r.get("holiday")
    }
    public init(id: String = newId(), title: String = "", emoji: String = "🎉", colorIndex: Int = 0, targetAt: Millis, allDay: Bool = true, repeat: Repeat = .none, notes: String = "",
                remindMinutesBefore: Int? = nil, pinned: Bool = false, createdAt: Millis = nowMillis, holiday: String? = nil) {
        self.id = id; self.title = title; self.emoji = emoji; self.colorIndex = colorIndex; self.targetAt = targetAt; self.allDay = allDay; self.repeat = `repeat`; self.notes = notes
        self.remindMinutesBefore = remindMinutesBefore; self.pinned = pinned; self.createdAt = createdAt; self.holiday = holiday
    }
    public var columns: [(String, SQLConvertible)] {
        [("id", id), ("title", title), ("emoji", emoji), ("colorIndex", colorIndex), ("targetAt", targetAt), ("allDay", allDay), ("repeat", `repeat`), ("notes", notes),
         ("remindMinutesBefore", remindMinutesBefore), ("pinned", pinned), ("createdAt", createdAt), ("holiday", holiday)]
    }
}

public struct Asset: Record {
    public static let table = "assets"
    public static let select = "SELECT * FROM assets ORDER BY name COLLATE NOCASE"
    public var id: String, name: String, category: AssetCategory, location: String, brand: String, model: String
    /// A vehicle's VIN.
    public var serial: String
    public var purchasedAt: Millis?, warrantyUntil: Millis?, notes: String, createdAt: Millis, year: Int?, plate: String, odometer: Int?, odometerAt: Millis?
    public init(row r: Row) {
        id = r.get("id", ""); name = r.get("name", ""); category = r.get("category", .fallback); location = r.get("location", ""); brand = r.get("brand", ""); model = r.get("model", "")
        serial = r.get("serial", ""); purchasedAt = r.get("purchasedAt"); warrantyUntil = r.get("warrantyUntil"); notes = r.get("notes", ""); createdAt = r.get("createdAt", 0)
        year = r.get("year"); plate = r.get("plate", ""); odometer = r.get("odometer"); odometerAt = r.get("odometerAt")
    }
    public init(id: String = newId(), name: String = "", category: AssetCategory = .appliance) {
        self.id = id; self.name = name; self.category = category; location = ""; brand = ""; model = ""; serial = ""; notes = ""; createdAt = nowMillis; plate = ""
    }
    public var columns: [(String, SQLConvertible)] {
        [("id", id), ("name", name), ("category", category), ("location", location), ("brand", brand), ("model", model), ("serial", serial), ("purchasedAt", purchasedAt), ("warrantyUntil", warrantyUntil),
         ("notes", notes), ("createdAt", createdAt), ("year", year), ("plate", plate), ("odometer", odometer), ("odometerAt", odometerAt)]
    }
}

/// An upkeep item's own emoji or photo. `id` is the item's.
public struct AssetIcon: Record {
    public static let table = "asset_icons"
    public static let select = "SELECT * FROM asset_icons"
    public var id: String, emoji: String?, iconPhoto: String?
    public init(row r: Row) { id = r.get("id", ""); emoji = r.get("emoji"); iconPhoto = r.get("iconPhoto") }
    public init(id: String, emoji: String?, iconPhoto: String?) { self.id = id; self.emoji = emoji; self.iconPhoto = iconPhoto }
    public var columns: [(String, SQLConvertible)] { [("id", id), ("emoji", emoji), ("iconPhoto", iconPhoto)] }
}

public struct UpkeepTask: Record {
    public static let table = "upkeep_tasks"
    public static let select = "SELECT * FROM upkeep_tasks"
    public var id: String, assetId: String?, title: String, intervalValue: Int, intervalUnit: IntervalUnit
    /// When it's first due, until it has been done once.
    public var startAt: Millis
    public var lastDoneAt: Millis?, notes: String, remind: Bool, createdAt: Millis, intervalDistance: Int?, lastDoneDistance: Int?
    public init(row r: Row) {
        id = r.get("id", ""); assetId = r.get("assetId"); title = r.get("title", ""); intervalValue = r.get("intervalValue", 1); intervalUnit = r.get("intervalUnit", .fallback); startAt = r.get("startAt", 0)
        lastDoneAt = r.get("lastDoneAt"); notes = r.get("notes", ""); remind = r.get("remind", true); createdAt = r.get("createdAt", 0)
        intervalDistance = r.get("intervalDistance"); lastDoneDistance = r.get("lastDoneDistance")
    }
    public init(id: String = newId(), assetId: String?, title: String = "", intervalValue: Int = 3, intervalUnit: IntervalUnit = .months, startAt: Millis = nowMillis, lastDoneAt: Millis? = nil,
                intervalDistance: Int? = nil, lastDoneDistance: Int? = nil, createdAt: Millis = nowMillis) {
        self.id = id; self.assetId = assetId; self.title = title; self.intervalValue = intervalValue; self.intervalUnit = intervalUnit; self.startAt = startAt; self.lastDoneAt = lastDoneAt
        notes = ""; remind = true; self.createdAt = createdAt; self.intervalDistance = intervalDistance; self.lastDoneDistance = lastDoneDistance
    }
    public var columns: [(String, SQLConvertible)] {
        [("id", id), ("assetId", assetId), ("title", title), ("intervalValue", intervalValue), ("intervalUnit", intervalUnit), ("startAt", startAt), ("lastDoneAt", lastDoneAt), ("notes", notes),
         ("remind", remind), ("createdAt", createdAt), ("intervalDistance", intervalDistance), ("lastDoneDistance", lastDoneDistance)]
    }
}

public struct UpkeepLog: Record {
    public static let table = "upkeep_logs"
    public static let select = "SELECT * FROM upkeep_logs ORDER BY doneAt DESC"
    public var id: String, assetId: String?, taskId: String?, title: String, kind: LogKind, doneAt: Millis, costCents: Int?, provider: String, notes: String, mileage: Int?
    public init(row r: Row) {
        id = r.get("id", ""); assetId = r.get("assetId"); taskId = r.get("taskId"); title = r.get("title", ""); kind = r.get("kind", .fallback); doneAt = r.get("doneAt", 0)
        costCents = r.get("costCents"); provider = r.get("provider", ""); notes = r.get("notes", ""); mileage = r.get("mileage")
    }
    public init(id: String = newId(), assetId: String?, taskId: String? = nil, title: String = "", kind: LogKind = .maintenance, doneAt: Millis = nowMillis, mileage: Int? = nil) {
        self.id = id; self.assetId = assetId; self.taskId = taskId; self.title = title; self.kind = kind; self.doneAt = doneAt; provider = ""; notes = ""; self.mileage = mileage
    }
    public var columns: [(String, SQLConvertible)] {
        [("id", id), ("assetId", assetId), ("taskId", taskId), ("title", title), ("kind", kind), ("doneAt", doneAt), ("costCents", costCents), ("provider", provider), ("notes", notes), ("mileage", mileage)]
    }
}

public struct ReminderList: Record {
    public static let table = "reminder_lists"
    public static let select = "SELECT * FROM reminder_lists ORDER BY sortOrder"
    public var id: String, title: String, emoji: String?, colorIndex: Int, sortOrder: Double, createdAt: Millis
    public init(row r: Row) {
        id = r.get("id", ""); title = r.get("title", ""); emoji = r.get("emoji"); colorIndex = r.get("colorIndex", 0); sortOrder = r.get("sortOrder", 0); createdAt = r.get("createdAt", 0)
    }
    public init(id: String = newId(), title: String = "", emoji: String? = nil, colorIndex: Int = 0, sortOrder: Double, createdAt: Millis = nowMillis) {
        self.id = id; self.title = title; self.emoji = emoji; self.colorIndex = colorIndex; self.sortOrder = sortOrder; self.createdAt = createdAt
    }
    public var columns: [(String, SQLConvertible)] {
        [("id", id), ("title", title), ("emoji", emoji), ("colorIndex", colorIndex), ("sortOrder", sortOrder), ("createdAt", createdAt)]
    }
}

public struct Reminder: Record {
    public static let table = "reminders"
    public static let select = "SELECT * FROM reminders ORDER BY sortOrder"
    public var id: String, title: String, notes: String, listId: String?, projectId: String?
    /// Local midnight of the day when `hasTime` is false.
    public var dueAt: Millis?
    public var hasTime: Bool, `repeat`: ReminderRepeat, priority: Priority, flagged: Bool, completedAt: Millis?, sortOrder: Double, createdAt: Millis, updatedAt: Millis
    /// Set on a subtask, which has no list or project of its own.
    public var parentId: String?
    public init(row r: Row) {
        id = r.get("id", ""); title = r.get("title", ""); notes = r.get("notes", ""); listId = r.get("listId"); projectId = r.get("projectId"); dueAt = r.get("dueAt"); hasTime = r.get("hasTime", false)
        `repeat` = r.get("repeat", .fallback); priority = r.get("priority", .fallback); flagged = r.get("flagged", false); completedAt = r.get("completedAt"); sortOrder = r.get("sortOrder", 0)
        createdAt = r.get("createdAt", 0); updatedAt = r.get("updatedAt", 0); parentId = r.get("parentId")
    }
    public init(id: String = newId(), title: String = "", listId: String? = nil, projectId: String? = nil, dueAt: Millis? = nil, hasTime: Bool = false, repeat: ReminderRepeat = .none,
                priority: Priority = .none, flagged: Bool = false, sortOrder: Double, parentId: String? = nil) {
        self.id = id; self.title = title; notes = ""; self.listId = listId; self.projectId = projectId; self.dueAt = dueAt; self.hasTime = hasTime; self.repeat = `repeat`; self.priority = priority
        self.flagged = flagged; self.sortOrder = sortOrder; createdAt = nowMillis; updatedAt = createdAt; self.parentId = parentId
    }
    public var columns: [(String, SQLConvertible)] {
        [("id", id), ("title", title), ("notes", notes), ("listId", listId), ("projectId", projectId), ("dueAt", dueAt), ("hasTime", hasTime), ("repeat", `repeat`), ("priority", priority),
         ("flagged", flagged), ("completedAt", completedAt), ("sortOrder", sortOrder), ("createdAt", createdAt), ("updatedAt", updatedAt), ("parentId", parentId)]
    }
}

public struct ReminderPhoto: Record {
    public static let table = "reminder_photos"
    public static let select = "SELECT * FROM reminder_photos ORDER BY createdAt"
    public var id: String, reminderId: String, file: String
    /// Height divided by width, as for every stored picture.
    public var aspect: Double
    public var createdAt: Millis
    public init(row r: Row) { id = r.get("id", ""); reminderId = r.get("reminderId", ""); file = r.get("file", ""); aspect = r.get("aspect", 1); createdAt = r.get("createdAt", 0) }
    public init(reminderId: String, file: String, aspect: Double) { id = newId(); self.reminderId = reminderId; self.file = file; self.aspect = aspect; createdAt = nowMillis }
    public var columns: [(String, SQLConvertible)] { [("id", id), ("reminderId", reminderId), ("file", file), ("aspect", aspect), ("createdAt", createdAt)] }
}

public struct Project: Record {
    public static let table = "projects"
    public static let select = "SELECT * FROM projects ORDER BY sortOrder"
    public var id: String, title: String, emoji: String, colorIndex: Int, status: ProjectStatus, area: String, description: String, startDate: Millis?, targetDate: Millis?, budgetCents: Int?
    public var completedAt: Millis?, sortOrder: Double, createdAt: Millis, updatedAt: Millis
    /// The project's own note.
    public var pageId: String?
    public var iconPhoto: String?
    public init(row r: Row) {
        id = r.get("id", ""); title = r.get("title", ""); emoji = r.get("emoji", ""); colorIndex = r.get("colorIndex", 0); status = r.get("status", .fallback); area = r.get("area", "")
        description = r.get("description", ""); startDate = r.get("startDate"); targetDate = r.get("targetDate"); budgetCents = r.get("budgetCents"); completedAt = r.get("completedAt")
        sortOrder = r.get("sortOrder", 0); createdAt = r.get("createdAt", 0); updatedAt = r.get("updatedAt", 0); pageId = r.get("pageId"); iconPhoto = r.get("iconPhoto")
    }
    public init(id: String = newId(), title: String = "", emoji: String = "🔨", colorIndex: Int = 0, status: ProjectStatus = .planning, sortOrder: Double) {
        self.id = id; self.title = title; self.emoji = emoji; self.colorIndex = colorIndex; self.status = status; area = ""; description = ""; self.sortOrder = sortOrder
        createdAt = nowMillis; updatedAt = createdAt
    }
    public var columns: [(String, SQLConvertible)] {
        [("id", id), ("title", title), ("emoji", emoji), ("colorIndex", colorIndex), ("status", status), ("area", area), ("description", description), ("startDate", startDate), ("targetDate", targetDate),
         ("budgetCents", budgetCents), ("completedAt", completedAt), ("sortOrder", sortOrder), ("createdAt", createdAt), ("updatedAt", updatedAt), ("pageId", pageId), ("iconPhoto", iconPhoto)]
    }
}

public struct ProjectExpense: Record {
    public static let table = "project_expenses"
    public static let select = "SELECT * FROM project_expenses ORDER BY date DESC"
    public var id: String, projectId: String, title: String, amountCents: Int, category: ExpenseCategory, vendor: String, date: Millis, notes: String
    public init(row r: Row) {
        id = r.get("id", ""); projectId = r.get("projectId", ""); title = r.get("title", ""); amountCents = r.get("amountCents", 0); category = r.get("category", .fallback)
        vendor = r.get("vendor", ""); date = r.get("date", 0); notes = r.get("notes", "")
    }
    public init(id: String = newId(), projectId: String, title: String = "", amountCents: Int = 0, category: ExpenseCategory = .materials, date: Millis = nowMillis) {
        self.id = id; self.projectId = projectId; self.title = title; self.amountCents = amountCents; self.category = category; vendor = ""; self.date = date; notes = ""
    }
    public var columns: [(String, SQLConvertible)] {
        [("id", id), ("projectId", projectId), ("title", title), ("amountCents", amountCents), ("category", category), ("vendor", vendor), ("date", date), ("notes", notes)]
    }
}

public struct ProjectPhoto: Record {
    public static let table = "project_photos"
    public static let select = "SELECT * FROM project_photos ORDER BY takenAt DESC"
    public var id: String, projectId: String, file: String, aspect: Double, caption: String, kind: PhotoKind, takenAt: Millis
    public init(row r: Row) {
        id = r.get("id", ""); projectId = r.get("projectId", ""); file = r.get("file", ""); aspect = r.get("aspect", 1); caption = r.get("caption", ""); kind = r.get("kind", .fallback); takenAt = r.get("takenAt", 0)
    }
    public init(projectId: String, file: String, aspect: Double) {
        id = newId(); self.projectId = projectId; self.file = file; self.aspect = aspect; caption = ""; kind = .none; takenAt = nowMillis
    }
    public var columns: [(String, SQLConvertible)] {
        [("id", id), ("projectId", projectId), ("file", file), ("aspect", aspect), ("caption", caption), ("kind", kind), ("takenAt", takenAt)]
    }
}

public struct ProjectNote: Record {
    public static let table = "project_notes"
    public static let select = "SELECT * FROM project_notes ORDER BY linkedAt DESC"
    public var projectId: String, pageId: String, linkedAt: Millis
    public var id: String { "\(projectId)|\(pageId)" }
    public init(row r: Row) { projectId = r.get("projectId", ""); pageId = r.get("pageId", ""); linkedAt = r.get("linkedAt", 0) }
    public var columns: [(String, SQLConvertible)] { [("projectId", projectId), ("pageId", pageId), ("linkedAt", linkedAt)] }
}
