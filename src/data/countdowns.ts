import { addDays, addMonths, addYears, atMinutes, daysBetween, minutesOf } from './dates';
import { holidayDate } from './holidays';
import type { Countdown, Repeat } from './model';

const STEP: Record<Exclude<Repeat, 'NONE'>, (at: number, n: number) => number> = {
  WEEKLY: (at, n) => addDays(at, 7 * n),
  MONTHLY: addMonths,
  YEARLY: addYears,
};

/** The next time a countdown lands, rolling repeating ones forward. One-off dates stay put when they pass. */
export function nextOccurrence(c: Pick<Countdown, 'targetAt' | 'repeat' | 'holiday'>, now = Date.now()): number {
  if (c.repeat === 'NONE' || c.targetAt >= now) return c.targetAt;
  const thisYear = new Date(now).getFullYear();
  if (c.repeat === 'YEARLY' && c.holiday !== null) {
    // Holidays like Thanksgiving land on a different date each year. Look ahead for ones that skip years.
    for (let year = thisYear; year <= thisYear + 4; year++) {
      const day = holidayDate(c.holiday, year);
      const at = day === null ? null : atMinutes(day, minutesOf(c.targetAt));
      if (at !== null && at >= now) return at;
    }
  }
  const step = STEP[c.repeat];
  const start = new Date(c.targetAt);
  const years = thisYear - start.getFullYear();
  // Jump close first, so old dates don't take thousands of steps.
  const jump =
    c.repeat === 'YEARLY' ? years
    : c.repeat === 'MONTHLY' ? years * 12 + new Date(now).getMonth() - start.getMonth()
    : Math.floor((now - c.targetAt) / (7 * 86_400_000));
  let at = step(c.targetAt, Math.max(0, jump - 1));
  while (at < now) at = step(at, 1);
  return at;
}

export const isPast = (c: Countdown, now = Date.now()): boolean =>
  c.repeat === 'NONE' && (c.allDay ? daysBetween(now, c.targetAt) < 0 : c.targetAt < now);

/** All-day countdowns are still "today" until midnight, so they're looked up from the start of the day. */
export const landsOn = (c: Countdown, now = Date.now()): number => nextOccurrence(c, c.allDay ? atMinutes(now, 0) : now);

/** Every time a countdown lands in a stretch of days. */
export function occurrences(c: Countdown, from: number, to: number): number[] {
  const out: number[] = [];
  for (let at = nextOccurrence(c, from); at >= from && at < to && out.length < 60; at = nextOccurrence(c, at + 1)) {
    out.push(at);
    if (c.repeat === 'NONE') break;
  }
  return out;
}

export interface Remaining {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

export function remaining(target: number, now: number): Remaining {
  const s = Math.floor(Math.abs(target - now) / 1000);
  return { days: Math.floor(s / 86_400), hours: Math.floor(s / 3600) % 24, minutes: Math.floor(s / 60) % 60, seconds: s % 60 };
}

/** How far along the wait is, 0 to 1: since the last occurrence, or since a one-off countdown was made. */
export function waited(c: Countdown, now = Date.now()): number {
  const target = landsOn(c, now);
  const start = c.repeat === 'NONE' ? c.createdAt : STEP[c.repeat](target, -1);
  return target <= start ? 1 : Math.min(1, Math.max(0, (now - start) / (target - start)));
}

export const REPEAT_LABELS: Record<Repeat, string> = { NONE: 'Once', WEEKLY: 'Every week', MONTHLY: 'Every month', YEARLY: 'Every year' };

/** When to notify, in minutes before. */
export const ALERT_CHOICES: [minutes: number | null, label: string][] = [
  [null, 'No alert'], [0, 'When it happens'], [60, '1 hour before'], [24 * 60, '1 day before'], [3 * 24 * 60, '3 days before'], [7 * 24 * 60, '1 week before'],
];

export function leadText(minutes: number): string {
  if (minutes === 0) return 'is happening now';
  if (minutes < 60) return `starts in ${minutes} minutes`;
  if (minutes < 24 * 60) return minutes < 120 ? 'is in 1 hour' : `is in ${Math.floor(minutes / 60)} hours`;
  if (minutes === 24 * 60) return 'is tomorrow';
  return `is in ${Math.floor(minutes / (24 * 60))} days`;
}

/** How near a countdown's day is, for its tile's pill: under a week, two weeks, a month, or further. */
export type Nearness = 'week' | 'fortnight' | 'month' | 'later';
export const nearnessOf = (days: number): Nearness => (days < 7 ? 'week' : days <= 14 ? 'fortnight' : days <= 30 ? 'month' : 'later');

/** How full a tile's bar is, 0 to 1: the last 30 days fill it, or the last 90 for days further away. Passed days stay full. */
export function nearBar(days: number): number {
  if (days <= 0) return 1;
  const scale = days <= 30 ? 30 : 90;
  return Math.max(0, 1 - days / scale);
}
