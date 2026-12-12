/** What Today shows and in what order, kept in the setting the Kotlin app uses. */
export const TODAY_SECTIONS = {
  WEATHER: ['Weather', 'Now and the next few days'],
  QUICK_ACTIONS: ['Quick actions', 'New note, handwriting, reminder and more'],
  PINNED_NOTES: ['Pinned notes', 'Your favorites'],
  SCHEDULE: ["Today's schedule", "What's left on this phone's calendars"],
  REMINDERS: ['Reminders', 'Due today or overdue'],
  COUNTDOWNS: ['Coming up', 'Your next countdowns'],
  UPKEEP: ['Upkeep', 'Home and car chores due soon'],
} as const satisfies Record<string, readonly [label: string, detail: string]>;
export type TodaySection = keyof typeof TODAY_SECTIONS;
export interface TodaySlot {
  section: TodaySection;
  visible: boolean;
}

/** The Kotlin app's order, by which both apps place what a saved layout doesn't name. */
const ORDER = Object.keys(TODAY_SECTIONS) as TodaySection[];
/** For someone who never changed it: the day first, then notes. */
const STANDARD: TodaySection[] = ['WEATHER', 'QUICK_ACTIONS', 'SCHEDULE', 'REMINDERS', 'COUNTDOWNS', 'UPKEEP', 'PINNED_NOTES'];

/** Saved as "WEATHER,!QUICK_ACTIONS,…", where "!" hides one. Recent notes is gone, so it's saved hidden: the Kotlin app would add it back shown. */
export const encodeToday = (slots: readonly TodaySlot[]): string => [...slots.map((s) => (s.visible ? '' : '!') + s.section), '!RECENT_NOTES'].join(',');

/** Unknown names are skipped. Sections a later version added show up after the one they follow by default. */
export function decodeToday(saved: string | null): TodaySlot[] {
  if (!saved?.trim()) return STANDARD.map((section) => ({ section, visible: true }));
  const slots: TodaySlot[] = [];
  for (const raw of saved.split(',')) {
    const name = raw.trim().replace(/^!/, '') as TodaySection;
    if (ORDER.includes(name) && !slots.some((s) => s.section === name)) slots.push({ section: name, visible: !raw.trim().startsWith('!') });
  }
  ORDER.forEach((section, i) => {
    if (slots.some((s) => s.section === section)) return;
    slots.splice(slots.findIndex((s) => s.section === ORDER[i - 1]) + 1, 0, { section, visible: true });
  });
  return slots;
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The day in one line, as in 1.39.2. `upkeep` has what's due within a week, `next` the countdown that comes first. */
export function summaryLine(day: { events: number; reminders: number; upkeep: readonly { status: string }[]; next: { title: string; days: number } | null }): string {
  const overdue = day.upkeep.filter((t) => t.status === 'OVERDUE').length;
  const { next } = day;
  const parts = [
    day.events > 0 && `${count(day.events, 'event')} left today`,
    day.reminders > 0 && `${count(day.reminders, 'reminder')} due`,
    overdue > 0 ? `${count(overdue, 'upkeep task')} overdue` : day.upkeep.length > 0 && `${count(day.upkeep.length, 'upkeep task')} this week`,
    next && (next.days <= 0 ? `${next.title} is today` : next.days === 1 ? `${next.title} is tomorrow` : `${next.title} in ${next.days} days`),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : "Everything's in its place.";
}

export function greeting(now: number, name: string): string {
  const hour = new Date(now).getHours();
  const hello = hour >= 5 && hour < 12 ? 'Good morning' : hour >= 12 && hour < 17 ? 'Good afternoon' : hour >= 17 && hour < 22 ? 'Good evening' : 'Hello';
  return name.trim() ? `${hello}, ${name.trim()}` : hello;
}
