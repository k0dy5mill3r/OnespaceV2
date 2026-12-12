/** The rows of database version 12 (see schema.ts and docs/DATA_COMPAT.md). Times are epoch milliseconds, money is cents. */

export const BLOCK_TYPES = [
  'PARAGRAPH', 'H1', 'H2', 'H3', 'BULLET', 'NUMBERED', 'TODO', 'QUOTE', 'CALLOUT', 'CODE', 'DIVIDER', 'PAGE', 'LINK', 'IMAGE',
] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];
export type PaperStyle = 'BLANK' | 'RULED' | 'GRID' | 'DOTS';

/** A page without its two big columns, `ink` and `items`, which only the editor reads. */
export interface Page {
  id: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  coverColor: number | null;
  isFavorite: boolean;
  trashedAt: number | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  paper: PaperStyle;
  isFolder: boolean;
  projectId: string | null;
}

export interface Block {
  id: string;
  pageId: string;
  type: BlockType;
  text: string;
  checked: boolean;
  indent: number;
  childPageId: string | null;
  sortOrder: number;
}

export type Repeat = 'NONE' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
export interface Countdown {
  id: string;
  title: string;
  emoji: string;
  colorIndex: number;
  targetAt: number;
  allDay: boolean;
  repeat: Repeat;
  notes: string;
  remindMinutesBefore: number | null;
  pinned: boolean;
  createdAt: number;
  /** A suggestion (see holidays.ts) whose date this countdown follows each year. */
  holiday: string | null;
}

export const ASSET_CATEGORIES = ['APPLIANCE', 'HVAC', 'PLUMBING', 'ELECTRICAL', 'ROOF_EXTERIOR', 'YARD', 'VEHICLE', 'SAFETY', 'OTHER'] as const;
export type AssetCategory = (typeof ASSET_CATEGORIES)[number];
export const INTERVAL_UNITS = ['DAYS', 'WEEKS', 'MONTHS', 'YEARS'] as const;
export type IntervalUnit = (typeof INTERVAL_UNITS)[number];
export const LOG_KINDS = ['MAINTENANCE', 'REPAIR', 'INSTALL', 'INSPECTION', 'UPGRADE'] as const;
export type LogKind = (typeof LOG_KINDS)[number];

export interface Asset {
  id: string;
  name: string;
  category: AssetCategory;
  location: string;
  brand: string;
  model: string;
  /** A vehicle's VIN. */
  serial: string;
  purchasedAt: number | null;
  warrantyUntil: number | null;
  notes: string;
  createdAt: number;
  year: number | null;
  plate: string;
  odometer: number | null;
  odometerAt: number | null;
}

/** An upkeep item's own icon, in Onespace's table beside Room's. `id` is the asset's. A photo shows over the emoji. */
export interface AssetIcon {
  id: string;
  emoji: string | null;
  iconPhoto: string | null;
}

export interface UpkeepTask {
  id: string;
  assetId: string | null;
  title: string;
  intervalValue: number;
  intervalUnit: IntervalUnit;
  /** When it's first due, until it has been done once. */
  startAt: number;
  lastDoneAt: number | null;
  notes: string;
  remind: boolean;
  createdAt: number;
  intervalDistance: number | null;
  lastDoneDistance: number | null;
}

export interface UpkeepLog {
  id: string;
  assetId: string | null;
  taskId: string | null;
  title: string;
  kind: LogKind;
  doneAt: number;
  costCents: number | null;
  provider: string;
  notes: string;
  mileage: number | null;
}

export interface ReminderList {
  id: string;
  title: string;
  emoji: string | null;
  colorIndex: number;
  sortOrder: number;
  createdAt: number;
}

export const PRIORITIES = ['NONE', 'LOW', 'MEDIUM', 'HIGH'] as const;
export type Priority = (typeof PRIORITIES)[number];
export const REMINDER_REPEATS = ['NONE', 'DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY', 'YEARLY'] as const;
export type ReminderRepeat = (typeof REMINDER_REPEATS)[number];

export interface Reminder {
  id: string;
  title: string;
  notes: string;
  listId: string | null;
  projectId: string | null;
  /** Local midnight of the day when `hasTime` is false. */
  dueAt: number | null;
  hasTime: boolean;
  repeat: ReminderRepeat;
  priority: Priority;
  flagged: boolean;
  completedAt: number | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  /** Set on a subtask, which has no list or project of its own. */
  parentId: string | null;
}

export interface ReminderPhoto {
  id: string;
  reminderId: string;
  file: string;
  aspect: number;
  createdAt: number;
}

export const PROJECT_STATUSES = ['IDEA', 'PLANNING', 'IN_PROGRESS', 'ON_HOLD', 'DONE'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export interface Project {
  id: string;
  title: string;
  emoji: string;
  colorIndex: number;
  status: ProjectStatus;
  area: string;
  description: string;
  startDate: number | null;
  targetDate: number | null;
  budgetCents: number | null;
  completedAt: number | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  /** The project's own note. */
  pageId: string | null;
  iconPhoto: string | null;
}

export const EXPENSE_CATEGORIES = ['MATERIALS', 'LABOR', 'TOOLS', 'PERMITS', 'DELIVERY', 'OTHER'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export interface ProjectExpense {
  id: string;
  projectId: string;
  title: string;
  amountCents: number;
  category: ExpenseCategory;
  vendor: string;
  date: number;
  notes: string;
}

export const PHOTO_KINDS = ['BEFORE', 'PROGRESS', 'PURCHASED', 'RECEIPT', 'AFTER', 'NONE'] as const;
export type PhotoKind = (typeof PHOTO_KINDS)[number];
export interface ProjectPhoto {
  id: string;
  projectId: string;
  file: string;
  /** Height divided by width, as for every stored picture. */
  aspect: number;
  caption: string;
  kind: PhotoKind;
  takenAt: number;
}

export interface ProjectNote {
  projectId: string;
  pageId: string;
  linkedAt: number;
}

export interface Tables {
  pages: Page;
  reminder_lists: ReminderList;
  reminders: Reminder;
  reminder_photos: ReminderPhoto;
  projects: Project;
  project_expenses: ProjectExpense;
  project_photos: ProjectPhoto;
  project_notes: ProjectNote;
  countdowns: Countdown;
  assets: Asset;
  asset_icons: AssetIcon;
  upkeep_tasks: UpkeepTask;
  upkeep_logs: UpkeepLog;
}
export type TableName = keyof Tables;

export const newId = (): string => crypto.randomUUID();
