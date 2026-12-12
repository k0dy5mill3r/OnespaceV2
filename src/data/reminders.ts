import { addDays, addMonths, addYears, atMinutes, daysBetween, formatDay, formatMonth, formatTime, formatWeekday, minutesOf, shortDate, startOfDay } from './dates';
import { stableId } from './ids';
import { newId, type Priority, type Reminder, type ReminderList, type ReminderRepeat } from './model';
import { insert, nextSort, remove, update, upsert, type Snapshot, type Store } from './store';

// ---------- Dates

export const isOverdue = (r: Reminder, now = Date.now()): boolean =>
  r.completedAt === null && r.dueAt !== null && (r.hasTime ? r.dueAt < now : startOfDay(r.dueAt) < startOfDay(now));

/** When to notify: at the time, or 9 AM on the day for reminders without one. */
export const alertAt = (r: Reminder): number | null => (r.dueAt === null ? null : r.hasTime ? r.dueAt : atMinutes(r.dueAt, 9 * 60));

export function nextRepeat(day: number, repeat: ReminderRepeat): number {
  switch (repeat) {
    case 'NONE':
      return day;
    case 'DAILY':
      return addDays(day, 1);
    case 'WEEKDAYS': {
      let next = addDays(day, 1);
      while ([0, 6].includes(new Date(next).getDay())) next = addDays(next, 1);
      return next;
    }
    case 'WEEKLY':
      return addDays(day, 7);
    case 'MONTHLY':
      return addMonths(day, 1);
    case 'YEARLY':
      return addYears(day, 1);
  }
}

export function dueLabel(r: Pick<Reminder, 'dueAt' | 'hasTime'>, now = Date.now()): string | null {
  if (r.dueAt === null) return null;
  const days = daysBetween(now, r.dueAt);
  const day =
    days === 0 ? 'Today'
    : days === 1 ? 'Tomorrow'
    : days === -1 ? 'Yesterday'
    : days > 1 && days < 7 ? formatWeekday(r.dueAt)
    : shortDate(r.dueAt, now);
  return r.hasTime ? `${day}, ${formatTime(r.dueAt)}` : day;
}

// ---------- Quick add

export interface QuickAdd {
  title: string;
  /** Local midnight. */
  day: number | null;
  /** Minutes after midnight. */
  time: number | null;
  priority: Priority;
  flagged: boolean;
}

const DAY_NAMES: Record<string, number> = {
  sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4, friday: 5, fri: 5, saturday: 6, sat: 6,
};

/** "5pm", "5:30pm", "17:00", "5" followed by "pm", or "at 5". Returns the minutes and how many words it took. */
function parseTime(token: string, next: string | undefined, afterAt: boolean): [minutes: number, words: number] | null {
  const joined = next === 'am' || next === 'pm' ? token + next : token;
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/.exec(joined);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2] ?? 0);
  const half = m[3] ?? '';
  if (!half && m[2] === undefined) {
    if (!afterAt || hour < 1 || hour > 12) return null; // a bare number is only a time after "at"
    if (hour <= 6) hour += 12; // "at 5" means 5 PM; "at 9" means 9 AM
    return [(hour % 24) * 60, 1];
  }
  if (minute > 59) return null;
  if (half.startsWith('p') && hour >= 1 && hour <= 11) hour += 12;
  if (half.startsWith('a') && hour === 12) hour = 0;
  return hour > 23 ? null : [hour * 60 + minute, joined === token ? 1 : 2];
}

/**
 * Reads dates, times, priority and flags out of a typed reminder, so "Call plumber tomorrow at 3pm !!"
 * becomes "Call plumber", tomorrow, 3:00 PM, medium priority. Unrecognized words stay in the title.
 */
export function parseQuickAdd(input: string, now = Date.now()): QuickAdd {
  const today = startOfDay(now);
  const weekday = new Date(today).getDay();
  const words = input.trim().split(/\s+/).filter(Boolean);
  const used = new Set<number>();
  const lower = (i: number) => words[i]?.toLowerCase().replace(/[,.]+$/, '');
  /** The next such weekday after today. */
  const following = (day: number) => addDays(today, (day - weekday + 6) % 7 + 1);

  let day: number | null = null;
  let time: number | null = null;
  let priority: Priority = 'NONE';
  let flagged = false;

  for (let i = 0; i < words.length; i++) {
    const w = lower(i)!;
    const prev = lower(i - 1);
    const take = (...also: string[]) => {
      used.add(i);
      if (prev !== undefined && also.includes(prev)) used.add(i - 1);
    };
    if (w === 'today') {
      day = today;
      take('on', 'due');
    } else if (w === 'tonight') {
      day = today;
      time ??= 20 * 60;
      take();
    } else if (w === 'tomorrow' || w === 'tmrw') {
      day = addDays(today, 1);
      take('due');
    } else if (w === 'week' && prev === 'next') {
      day = following(1);
      take('next');
    } else if (w === 'weekend' && (prev === 'this' || prev === 'next')) {
      const saturday = addDays(today, (6 - weekday + 7) % 7);
      day = prev === 'next' && (weekday === 6 || weekday === 0) ? addDays(saturday, 7) : saturday;
      take('this', 'next');
    } else if (w in DAY_NAMES && (['on', 'next', 'this', 'by'].includes(prev ?? '') || i === words.length - 1 || lower(i + 1) === 'at')) {
      day = following(DAY_NAMES[w]!);
      take('on', 'next', 'this', 'by');
    } else if (w === 'noon') {
      time = 12 * 60;
      take('at');
    } else if (/^!{1,3}$/.test(w)) {
      priority = (['LOW', 'MEDIUM', 'HIGH'] as const)[w.length - 1]!;
      take();
    } else if (w === '#flag' || w === '#flagged' || w === '🚩') {
      flagged = true;
      take();
    } else {
      const found = parseTime(w, lower(i + 1), prev === 'at');
      if (!found) continue;
      time = found[0];
      take('at');
      if (found[1] === 2) used.add(++i);
    }
  }
  // A time on its own means the next time it comes around.
  if (time !== null && day === null) day = time < minutesOf(now) ? addDays(today, 1) : today;
  return { title: words.filter((_, i) => !used.has(i)).join(' ') || input.trim(), day, time, priority, flagged };
}

// ---------- Lists

export const SMART_LISTS = { today: 'Today', scheduled: 'Scheduled', flagged: 'Flagged', all: 'All', done: 'Done' } as const;
export type SmartList = keyof typeof SMART_LISTS;
export const isSmart = (id: string): id is SmartList => Object.hasOwn(SMART_LISTS, id);

export interface ReminderSection {
  title: string | null;
  items: Reminder[];
  danger?: boolean;
}

const byDue = (a: Reminder, b: Reminder) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity) || a.sortOrder - b.sortOrder;
const newestDone = (a: Reminder, b: Reminder) => (b.completedAt ?? 0) - (a.completedAt ?? 0);

export const topLevel = (reminders: readonly Reminder[]): Reminder[] => reminders.filter((r) => r.parentId === null);
export const subtasksOf = (reminders: readonly Reminder[], id: string): Reminder[] => reminders.filter((r) => r.parentId === id);

/** What a smart list, or the list with this id, shows. */
export function sectionsFor(data: Pick<Snapshot, 'reminders' | 'reminder_lists'>, id: string, now = Date.now()): ReminderSection[] {
  const all = topLevel(data.reminders);
  const open = all.filter((r) => r.completedAt === null);
  const filled = (sections: ReminderSection[]) => sections.filter((s) => s.items.length > 0);
  const away = (r: Reminder) => daysBetween(now, r.dueAt!);
  if (!isSmart(id)) {
    const inList = all.filter((r) => r.listId === id);
    return filled([
      { title: null, items: inList.filter((r) => r.completedAt === null) },
      { title: 'Completed', items: inList.filter((r) => r.completedAt !== null).sort(newestDone) },
    ]);
  }
  switch (id) {
    case 'today': {
      const due = open.filter((r) => r.dueAt !== null && away(r) <= 0).sort(byDue);
      return filled([
        { title: 'Overdue', items: due.filter((r) => away(r) < 0), danger: true },
        { title: 'Today', items: due.filter((r) => away(r) === 0) },
      ]);
    }
    case 'scheduled': {
      const groups = new Map<string, Reminder[]>();
      for (const r of open.filter((o) => o.dueAt !== null).sort(byDue)) {
        const days = away(r);
        const key = days < 0 ? 'Overdue' : days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days < 7 ? formatDay(r.dueAt!) : formatMonth(r.dueAt!);
        groups.set(key, [...(groups.get(key) ?? []), r]);
      }
      return [...groups].map(([title, items]) => ({ title, items, danger: title === 'Overdue' }));
    }
    case 'flagged':
      return filled([{ title: null, items: open.filter((r) => r.flagged).sort(byDue) }]);
    case 'all': {
      const known = new Set(data.reminder_lists.map((l) => l.id));
      return filled([
        ...data.reminder_lists.map((l) => ({ title: l.title, items: open.filter((r) => r.listId === l.id) })),
        { title: 'Project tasks', items: open.filter((r) => r.listId === null || !known.has(r.listId)).sort(byDue) },
      ]);
    }
    case 'done':
      return filled([{ title: null, items: all.filter((r) => r.completedAt !== null).sort(newestDone) }]);
  }
}

/** Open reminders in a list, or finished ones for Done. */
export const countIn = (data: Pick<Snapshot, 'reminders' | 'reminder_lists'>, id: string, now = Date.now()): number =>
  sectionsFor(data, id, now).reduce((n, s) => n + (s.title === 'Completed' && !isSmart(id) ? 0 : s.items.length), 0);

// ---------- Changes. Those that can be undone resolve to the function that does it.

export type Undo = () => Promise<void>;

export function draftReminder(store: Store, values: Partial<Reminder> = {}): Reminder {
  const now = Date.now();
  return {
    id: newId(), title: '', notes: '', listId: null, projectId: null, dueAt: null, hasTime: false, repeat: 'NONE', priority: 'NONE',
    flagged: false, completedAt: null, sortOrder: nextSort(store.get().reminders), createdAt: now, updatedAt: now, parentId: null, ...values,
  };
}

/** Adds a reminder from typed text. `defaults` apply where the text doesn't say. */
export async function quickAdd(store: Store, text: string, defaults: Partial<Reminder> = {}): Promise<Reminder | null> {
  if (!text.trim()) return null;
  const q = parseQuickAdd(text);
  const due = q.day === null ? {} : { dueAt: q.time === null ? q.day : atMinutes(q.day, q.time), hasTime: q.time !== null };
  const reminder = draftReminder(store, { ...defaults, ...due, title: q.title, priority: q.priority, flagged: q.flagged || defaults.flagged === true });
  await store.write([insert('reminders', reminder)]);
  return reminder;
}

export const saveReminder = (store: Store, r: Reminder): Promise<void> =>
  store.write([
    upsert('reminders', {
      ...r, title: r.title.trim(), updatedAt: Date.now(), hasTime: r.dueAt !== null && r.hasTime, repeat: r.dueAt === null ? 'NONE' : r.repeat,
    }),
  ]);

/** Marks a reminder and its open subtasks done, or moves a repeating one to its next date, which is returned as `movedTo`. */
export async function completeReminder(store: Store, r: Reminder, now = Date.now()): Promise<{ undo: Undo; movedTo: number | null }> {
  const all = subtasksOf(store.get().reminders, r.id);
  const once = r.repeat === 'NONE' || r.dueAt === null;
  // Done once, the open subtasks are done too. Repeating, the finished ones start over.
  const subtasks = all.filter((s) => (s.completedAt === null) === once);
  const undo = () => store.write([r, ...subtasks].map((row) => upsert('reminders', row)));
  if (r.repeat === 'NONE' || r.dueAt === null) {
    await store.write([r, ...subtasks].map((row) => update('reminders', row.id, { completedAt: now, updatedAt: now })));
    return { undo, movedTo: null };
  }
  let next = nextRepeat(startOfDay(r.dueAt), r.repeat);
  while (next < startOfDay(now)) next = nextRepeat(next, r.repeat);
  const dueAt = r.hasTime ? atMinutes(next, minutesOf(r.dueAt)) : next;
  await store.write([
    update('reminders', r.id, { dueAt, updatedAt: now }),
    // A fresh round: the checklist starts over.
    ...subtasks.map((s) => update('reminders', s.id, { completedAt: null, updatedAt: now })),
  ]);
  return { undo, movedTo: next };
}

export const uncompleteReminder = (store: Store, r: Reminder): Promise<void> =>
  store.write([update('reminders', r.id, { completedAt: null, updatedAt: Date.now() })]);

const DELETE_ORPHANS = { sql: 'DELETE FROM reminders WHERE parentId IS NOT NULL AND parentId NOT IN (SELECT id FROM reminders)' };

/** Photo files stay until the next start (sweepReminderPhotos), so undo can bring the pictures back. */
async function deleteReminders(store: Store, doomed: Reminder[], list?: ReminderList): Promise<Undo> {
  const { reminders, reminder_photos } = store.get();
  const ids = new Set(doomed.map((r) => r.id));
  const subtasks = reminders.filter((r) => r.parentId !== null && ids.has(r.parentId));
  subtasks.forEach((s) => ids.add(s.id));
  const photos = reminder_photos.filter((p) => ids.has(p.reminderId));
  // Project tasks filed in a deleted list stay with their project.
  const detached = list ? reminders.filter((r) => r.listId === list.id && !ids.has(r.id)) : [];
  await store.write([
    ...doomed.map((r) => remove('reminders', r.id)),
    DELETE_ORPHANS,
    ...detached.map((r) => update('reminders', r.id, { listId: null })),
    ...(list ? [remove('reminder_lists', list.id)] : []),
  ]);
  return () =>
    store.write([
      ...(list ? [upsert('reminder_lists', list)] : []),
      ...[...doomed, ...subtasks, ...detached].map((r) => upsert('reminders', r)),
      ...photos.map((p) => upsert('reminder_photos', p)),
    ]);
}

export const deleteReminder = (store: Store, r: Reminder): Promise<Undo> => deleteReminders(store, [r]);

/** Deletes finished reminders in one list, or everywhere for null. */
export const clearCompleted = (store: Store, listId: string | null): Promise<Undo> =>
  deleteReminders(store, topLevel(store.get().reminders).filter((r) => r.completedAt !== null && (listId === null || r.listId === listId)));

export const deleteList = (store: Store, list: ReminderList): Promise<Undo> =>
  deleteReminders(store, store.get().reminders.filter((r) => r.listId === list.id && r.projectId === null), list);

export async function saveList(store: Store, list: Partial<ReminderList> & Pick<ReminderList, 'title' | 'emoji' | 'colorIndex'>): Promise<string> {
  const row: ReminderList = { id: newId(), sortOrder: nextSort(store.get().reminder_lists), createdAt: Date.now(), ...list, title: list.title.trim() };
  await store.write([upsert('reminder_lists', row)]);
  return row.id;
}

/** First run: the Kotlin app's starter lists, so there's somewhere to put a to-do. They're the same lists on every device. */
export async function seedLists(store: Store): Promise<void> {
  if (store.get().reminder_lists.length > 0) return;
  await saveList(store, { id: stableId('list', 'Reminders'), createdAt: 0, title: 'Reminders', emoji: '📌', colorIndex: 0 });
  await saveList(store, { id: stableId('list', 'Home'), createdAt: 0, title: 'Home', emoji: '🏠', colorIndex: 3 });
  await saveList(store, { id: stableId('list', 'Groceries'), createdAt: 0, title: 'Groceries', emoji: '🛒', colorIndex: 2 });
}
