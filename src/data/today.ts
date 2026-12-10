/** What Today shows and in what order, kept in the setting the Kotlin app uses. */
export const TODAY_SECTIONS = {
  WEATHER: ['Weather', 'Now and the next few days'],
  QUICK_ACTIONS: ['Quick actions', 'New note, to-do, countdown and more'],
  PINNED_NOTES: ['Pinned notes', 'Your favorites'],
  SCHEDULE: ["Today's schedule", "What's left on this phone's calendars"],
  REMINDERS: ['Reminders', 'Due today or overdue'],
  COUNTDOWNS: ['Coming up', 'Your next countdowns'],
  UPKEEP: ['Upkeep', 'Home and car chores due soon'],
  RECENT_NOTES: ['Recent notes', 'What you wrote lately'],
} as const satisfies Record<string, readonly [label: string, detail: string]>;
export type TodaySection = keyof typeof TODAY_SECTIONS;
export interface TodaySlot {
  section: TodaySection;
  visible: boolean;
}

const ORDER = Object.keys(TODAY_SECTIONS) as TodaySection[];

/** Saved as "WEATHER,!QUICK_ACTIONS,…", where "!" hides one. */
export const encodeToday = (slots: readonly TodaySlot[]): string => slots.map((s) => (s.visible ? '' : '!') + s.section).join(',');

/** Unknown names are skipped. Sections a later version added show up after the one they follow by default. */
export function decodeToday(saved: string | null): TodaySlot[] {
  const slots: TodaySlot[] = [];
  for (const raw of (saved ?? '').split(',')) {
    const name = raw.trim().replace(/^!/, '') as TodaySection;
    if (ORDER.includes(name) && !slots.some((s) => s.section === name)) slots.push({ section: name, visible: !raw.trim().startsWith('!') });
  }
  ORDER.forEach((section, i) => {
    if (slots.some((s) => s.section === section)) return;
    slots.splice(slots.findIndex((s) => s.section === ORDER[i - 1]) + 1, 0, { section, visible: true });
  });
  return slots;
}

export function greeting(now: number, name: string): string {
  const hour = new Date(now).getHours();
  const hello = hour >= 5 && hour < 12 ? 'Good morning' : hour >= 12 && hour < 17 ? 'Good afternoon' : hour >= 17 && hour < 22 ? 'Good evening' : 'Hello';
  return name.trim() ? `${hello}, ${name.trim()}` : hello;
}
