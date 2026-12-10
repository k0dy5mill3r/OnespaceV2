import type { DeviceCalendar, DeviceEvent } from '../platform';
import { addDays } from './dates';

/** Which of the phone's calendars show, by the Kotlin app's rules and setting (a JSON list of hidden ids). */
export function visibleCalendars(all: readonly DeviceCalendar[], hidden: string | null): Set<string> {
  let ids: string[] | null = null;
  try {
    const saved: unknown = hidden === null ? null : JSON.parse(hidden);
    if (Array.isArray(saved)) ids = saved.map(String);
  } catch {
    // Not a list: as if nothing was chosen.
  }
  if (ids) return new Set(all.filter((c) => !ids.includes(c.id)).map((c) => c.id));
  const google = all.filter((c) => c.isGoogle);
  return new Set((google.length > 0 ? google : all).map((c) => c.id));
}

export const occursOn = (e: DeviceEvent, day: number): boolean => e.begin < addDays(day, 1) && Math.max(e.end, e.begin + 1) > day;

/** Whole days first, then by time. */
export const byTime = (a: DeviceEvent, b: DeviceEvent): number => Number(b.allDay) - Number(a.allDay) || a.begin - b.begin;
