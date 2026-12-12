import type { Platform } from '../platform';
import { addDays, addMonths, addYears, daysBetween, formatDate } from './dates';
import { newId, type Asset, type AssetCategory, type IntervalUnit, type LogKind, type UpkeepLog, type UpkeepTask } from './model';
import { distanceUnit, formatDistance } from './region';
import { remove, upsert, type Snapshot, type Store } from './store';

/** Item photos lie with the projects' (`PROJECT_PHOTOS`): that folder is in every backup and sync, the Kotlin app's included. */
export const ASSET_PHOTOS = 'files/project_photos';

export const CATEGORY_LABELS: Record<AssetCategory, string> = {
  APPLIANCE: 'Appliance', HVAC: 'Heating & cooling', PLUMBING: 'Plumbing', ELECTRICAL: 'Electrical', ROOF_EXTERIOR: 'Roof & exterior',
  YARD: 'Yard & garden', VEHICLE: 'Vehicle', SAFETY: 'Safety', OTHER: 'Other',
};
export const LOG_LABELS: Record<LogKind, string> = {
  MAINTENANCE: 'Maintenance', REPAIR: 'Repair', INSTALL: 'Install', INSPECTION: 'Inspection', UPGRADE: 'Upgrade',
};
export const LOG_COLORS: Record<LogKind, number> = { MAINTENANCE: 4, REPAIR: 1, INSTALL: 3, INSPECTION: 5, UPGRADE: 0 };

// ---------- When a task is due

export function nextDue(t: UpkeepTask): number {
  if (t.lastDoneAt === null) return t.startAt;
  const n = Math.max(1, t.intervalValue);
  switch (t.intervalUnit) {
    case 'DAYS':
      return addDays(t.lastDoneAt, n);
    case 'WEEKS':
      return addDays(t.lastDoneAt, 7 * n);
    case 'MONTHS':
      return addMonths(t.lastDoneAt, n);
    case 'YEARS':
      return addYears(t.lastDoneAt, n);
  }
}

/** How far is left before a task is due, negative when past it, or null without the readings to tell. */
export function distanceLeft(t: UpkeepTask, odometer: number | null | undefined): number | null {
  if (!t.intervalDistance || t.intervalDistance <= 0 || t.lastDoneDistance === null || odometer == null) return null;
  return t.lastDoneDistance + t.intervalDistance - odometer;
}

export function intervalLabel(t: Pick<UpkeepTask, 'intervalValue' | 'intervalUnit' | 'intervalDistance'>): string {
  const unit = t.intervalUnit.toLowerCase().slice(0, -1);
  const time = t.intervalValue === 1 ? `Every ${unit}` : `Every ${t.intervalValue} ${unit}s`;
  return t.intervalDistance && t.intervalDistance > 0 ? `${time} or ${formatDistance(t.intervalDistance)}` : time;
}

/** Most urgent first. */
export const DUE_STATUSES = ['OVERDUE', 'TODAY', 'SOON', 'LATER'] as const;
export type DueStatus = (typeof DUE_STATUSES)[number];
export const STATUS_LABELS: Record<DueStatus, string> = { OVERDUE: 'Overdue', TODAY: 'Due today', SOON: 'Due soon', LATER: 'On track' };

const SOON_DISTANCE = 500;
const urgency = (s: DueStatus) => DUE_STATUSES.indexOf(s);

export interface DueTask {
  task: UpkeepTask;
  asset: Asset | null;
  due: number;
  daysUntil: number;
  status: DueStatus;
  distanceLeft: number | null;
  /** The odometer, not the date, makes it due first. */
  byDistance: boolean;
  /** How far through its interval it is, 0 just done to 1 due. */
  elapsed: number;
}

export function dueTask(task: UpkeepTask, asset: Asset | null, now = Date.now()): DueTask {
  const due = nextDue(task);
  const daysUntil = daysBetween(now, due);
  const byDate: DueStatus = daysUntil < 0 ? 'OVERDUE' : daysUntil === 0 ? 'TODAY' : daysUntil <= 7 ? 'SOON' : 'LATER';
  const left = distanceLeft(task, asset?.odometer);
  const byOdometer: DueStatus | null = left === null ? null : left <= 0 ? 'OVERDUE' : left <= SOON_DISTANCE ? 'SOON' : 'LATER';
  const byDistance = byOdometer !== null && urgency(byOdometer) < urgency(byDate);
  const start = task.lastDoneAt ?? task.createdAt;
  const elapsed = byDistance ? 1 - left! / task.intervalDistance! : due <= start ? 1 : (now - start) / (due - start);
  return {
    task, asset, due, daysUntil, distanceLeft: left, byDistance, status: byDistance ? byOdometer : byDate, elapsed: Math.min(1, Math.max(0, elapsed)),
  };
}

export function dueText(t: DueTask): string {
  const d = t.daysUntil;
  const time =
    d < -1 ? `${-d} days overdue`
    : d === -1 ? '1 day overdue'
    : d === 0 ? 'Due today'
    : d === 1 ? 'Due tomorrow'
    : d < 14 ? `Due in ${d} days`
    : d < 60 ? `Due in ${Math.floor(d / 7)} weeks`
    : `Due in ${Math.floor(d / 30)} months`;
  if (t.distanceLeft === null) return time;
  const left = t.distanceLeft;
  const distance = left < 0 ? `${formatDistance(-left)} overdue` : left === 0 ? 'Due now by mileage' : `${formatDistance(left)} to go`;
  return t.byDistance ? distance : `${time}, ${distance}`;
}

/** "Due Feb 11, 2027", with the distance when the odometer counts too. */
export const dueDateText = (t: DueTask): string => `Due ${formatDate(t.due)}${t.distanceLeft !== null && !t.byDistance && t.distanceLeft > 0 ? ` or in ${formatDistance(t.distanceLeft)}` : ''}`;

/** What's left, for a badge: "in 62 days", "Due today", "Overdue by 3 days". The distance, when that's what makes it due. */
export function countdownText({ daysUntil: d, byDistance, distanceLeft: left }: DueTask): string {
  if (byDistance && left !== null) return left < 0 ? `Overdue by ${formatDistance(-left)}` : left === 0 ? 'Due now' : `in ${formatDistance(left)}`;
  const days = `${Math.abs(d).toLocaleString()} ${Math.abs(d) === 1 ? 'day' : 'days'}`;
  return d < 0 ? `Overdue by ${days}` : d === 0 ? 'Due today' : `in ${days}`;
}

// ---------- Items: a thing with its schedule and history

/** The id of the group for upkeep that isn't tied to one item. */
export const GENERAL_ID = 'general';

export interface UpkeepItem {
  id: string;
  asset: Asset | null;
  name: string;
  /** Most urgent first. */
  tasks: DueTask[];
  logs: UpkeepLog[];
  spent: number;
  /** Null with nothing scheduled. */
  status: DueStatus | null;
}

type UpkeepData = Pick<Snapshot, 'assets' | 'upkeep_tasks' | 'upkeep_logs'>;

/** Every item, then "Around the house" for the rest when there is any. */
export function upkeepItems(data: UpkeepData, now = Date.now()): UpkeepItem[] {
  const known = new Set(data.assets.map((a) => a.id));
  const build = (asset: Asset | null): UpkeepItem => {
    const mine = (id: string | null) => (asset ? id === asset.id : id === null || !known.has(id));
    const tasks = data.upkeep_tasks.filter((t) => mine(t.assetId)).map((t) => dueTask(t, asset, now));
    tasks.sort((a, b) => urgency(a.status) - urgency(b.status) || a.due - b.due);
    const logs = data.upkeep_logs.filter((l) => mine(l.assetId));
    return {
      id: asset?.id ?? GENERAL_ID, asset, name: asset ? asset.name.trim() || 'Untitled item' : 'Around the house', tasks, logs,
      spent: logs.reduce((sum, l) => sum + (l.costCents ?? 0), 0), status: tasks[0]?.status ?? null,
    };
  };
  const general = build(null);
  const items = data.assets.map(build);
  return general.tasks.length || general.logs.length ? [...items, general] : items;
}

export function itemLine({ asset }: UpkeepItem): string {
  if (!asset) return 'Upkeep not tied to one item';
  const make = [asset.brand, asset.model].filter((s) => s.trim()).join(' ');
  const parts =
    asset.category === 'VEHICLE'
      ? [asset.year?.toString(), make, asset.plate, asset.odometer === null ? '' : formatDistance(asset.odometer)]
      : [asset.location, make];
  return parts.filter((s) => s?.trim()).join(', ') || CATEGORY_LABELS[asset.category];
}

// ---------- Suggestions

export interface QuickTask {
  title: string;
  value: number;
  unit: IntervalUnit;
  distance?: number;
}

const HOME_TASKS: QuickTask[] = [
  { title: 'Replace HVAC filter', value: 3, unit: 'MONTHS' },
  { title: 'Test smoke & CO alarms', value: 6, unit: 'MONTHS' },
  { title: 'Clean gutters', value: 6, unit: 'MONTHS' },
  { title: 'Flush water heater', value: 1, unit: 'YEARS' },
  { title: 'Clean dryer vent', value: 1, unit: 'YEARS' },
  { title: 'Clean fridge coils', value: 1, unit: 'YEARS' },
  { title: 'Service furnace / AC', value: 1, unit: 'YEARS' },
  { title: 'Clean range hood filter', value: 3, unit: 'MONTHS' },
];

export function quickTasks(vehicle: boolean, unit = distanceUnit()): QuickTask[] {
  if (!vehicle) return HOME_TASKS;
  const d = (miles: number, km: number) => (unit === 'km' ? km : miles);
  return [
    { title: 'Oil change', value: 6, unit: 'MONTHS', distance: d(5_000, 8_000) },
    { title: 'Rotate tires', value: 6, unit: 'MONTHS', distance: d(7_500, 12_000) },
    { title: 'Engine air filter', value: 1, unit: 'YEARS', distance: d(15_000, 24_000) },
    { title: 'Cabin air filter', value: 1, unit: 'YEARS', distance: d(15_000, 24_000) },
    { title: 'Inspect brakes', value: 1, unit: 'YEARS', distance: d(12_000, 20_000) },
    { title: 'Replace wiper blades', value: 1, unit: 'YEARS' },
    { title: 'Check tire pressure', value: 1, unit: 'MONTHS' },
    { title: 'Coolant flush', value: 5, unit: 'YEARS', distance: d(60_000, 100_000) },
    { title: 'Transmission fluid', value: 4, unit: 'YEARS', distance: d(60_000, 100_000) },
    { title: 'Replace battery', value: 4, unit: 'YEARS' },
    { title: 'Renew registration', value: 1, unit: 'YEARS' },
    { title: 'State inspection', value: 1, unit: 'YEARS' },
  ];
}

// ---------- Changes

export function draftTask(asset: Asset | null, quick?: QuickTask): UpkeepTask {
  const now = Date.now();
  return {
    id: newId(), assetId: asset?.id ?? null, title: quick?.title ?? '', intervalValue: quick?.value ?? 3, intervalUnit: quick?.unit ?? 'MONTHS', startAt: now,
    lastDoneAt: null, notes: '', remind: true, createdAt: now, intervalDistance: quick?.distance ?? null, lastDoneDistance: quick?.distance ? (asset?.odometer ?? null) : null,
  };
}

/** A vehicle's reading after work logged at `mileage`. Back-dated logs don't turn the odometer back. */
function withReading(store: Store, assetId: string | null, mileage: number | null, at: number) {
  const asset = store.get().assets.find((a) => a.id === assetId);
  if (!asset || mileage === null || (asset.odometer !== null && mileage < asset.odometer)) return [];
  return [upsert('assets', { ...asset, odometer: mileage, odometerAt: at })];
}

export const saveLog = (store: Store, log: UpkeepLog): Promise<void> =>
  store.write([upsert('upkeep_logs', log), ...withReading(store, log.assetId, log.mileage, log.doneAt)]);

/** Marks a task done now and records it in the history. Resolves to the function that undoes both. */
export async function completeTask(store: Store, task: UpkeepTask, mileage: number | null = null): Promise<() => Promise<void>> {
  const doneAt = Date.now();
  const asset = store.get().assets.find((a) => a.id === task.assetId);
  const log: UpkeepLog = {
    id: newId(), assetId: task.assetId, taskId: task.id, title: task.title, kind: 'MAINTENANCE', doneAt, costCents: null, provider: '', notes: '', mileage,
  };
  await store.write([
    upsert('upkeep_logs', log),
    upsert('upkeep_tasks', { ...task, lastDoneAt: doneAt, lastDoneDistance: mileage ?? task.lastDoneDistance }),
    ...withReading(store, task.assetId, mileage, doneAt),
  ]);
  return () => store.write([remove('upkeep_logs', log.id), upsert('upkeep_tasks', task), ...(asset ? [upsert('assets', asset)] : [])]);
}

/** Sets an upkeep item's own emoji or photo (kept in `files/project_photos`), or with neither goes back to its kind's emoji. */
export async function setAssetIcon(store: Store, { files }: Platform, assetId: string, icon: { emoji: string | null; iconPhoto: string | null }): Promise<void> {
  const old = store.get().asset_icons.find((i) => i.id === assetId);
  const emoji = icon.emoji || null;
  await store.write([emoji === null && icon.iconPhoto === null ? remove('asset_icons', assetId) : upsert('asset_icons', { id: assetId, emoji, iconPhoto: icon.iconPhoto })]);
  if (old?.iconPhoto && old.iconPhoto !== icon.iconPhoto) await files.remove(`${ASSET_PHOTOS}/${old.iconPhoto}`);
}
