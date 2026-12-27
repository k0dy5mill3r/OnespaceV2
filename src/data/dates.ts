/** Calendar arithmetic in the device's time zone. A "day" is the epoch time of its local midnight. */

export const DAY_MS = 86_400_000;

export const dayOf = (year: number, month: number, day: number): number => new Date(year, month - 1, day).getTime();

export function startOfDay(at: number): number {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Keeps the time of day, across daylight saving changes too. */
export function addDays(at: number, days: number): number {
  const d = new Date(at);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

/** Keeps the day of the month, or uses the month's last day when it's shorter (Jan 31 → Feb 28). */
export function addMonths(at: number, months: number): number {
  const d = new Date(at);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return d.getTime();
}

export const addYears = (at: number, years: number): number => addMonths(at, years * 12);

/** Midnights crossed going from one moment to another: 11 PM to 7 AM is 1. */
export function daysBetween(from: number, to: number): number {
  const utc = (at: number) => {
    const d = new Date(at);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  };
  return Math.round((utc(to) - utc(from)) / DAY_MS);
}

/** That day at the given minute of the clock. */
export function atMinutes(day: number, minutes: number): number {
  const d = new Date(day);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, minutes).getTime();
}

export function minutesOf(at: number): number {
  const d = new Date(at);
  return d.getHours() * 60 + d.getMinutes();
}

/** The first day of a six-week month grid, which starts on Sunday like the Kotlin app's. */
export function gridStart(month: number): number {
  const d = new Date(month);
  return new Date(d.getFullYear(), d.getMonth(), 1 - new Date(d.getFullYear(), d.getMonth(), 1).getDay()).getTime();
}

// ---------- The texts <input type="date"> and <input type="time"> use

const two = (n: number) => String(n).padStart(2, '0');

export function toDateInput(at: number | null): string {
  if (at === null) return '';
  const d = new Date(at);
  return `${String(d.getFullYear()).padStart(4, '0')}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

export function fromDateInput(text: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  return m ? dayOf(Number(m[1]), Number(m[2]), Number(m[3])) : null;
}

export const toTimeInput = (minutes: number): string => `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;

export function fromTimeInput(text: string): number | null {
  const m = /^(\d{2}):(\d{2})/.exec(text);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

// ---------- Words

const formatter = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat(undefined, options);
  return (at: number) => format.format(at);
};
export const formatDate = formatter({ month: 'short', day: 'numeric', year: 'numeric' });
export const formatDateLong = formatter({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
export const formatDay = formatter({ weekday: 'long', month: 'short', day: 'numeric' });
export const formatWeekday = formatter({ weekday: 'long' });
export const formatWeekdayShort = formatter({ weekday: 'short' });
export const formatMonth = formatter({ month: 'long', year: 'numeric' });
export const formatTime = formatter({ hour: 'numeric', minute: '2-digit' });
const formatMonthDay = formatter({ month: 'short', day: 'numeric' });

/** "Nov 20", with the year when it isn't this one. */
export const shortDate = (at: number, now = Date.now()): string =>
  new Date(at).getFullYear() === new Date(now).getFullYear() ? formatMonthDay(at) : formatDate(at);

export function relativeTime(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h ago`;
  if (minutes < 7 * 24 * 60) return `${Math.floor(minutes / (24 * 60))}d ago`;
  return formatDate(at);
}
