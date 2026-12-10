import { addDays, dayOf, startOfDay } from './dates';

/** Days suggested as countdowns. Rules and ids match the Kotlin app's data/holidays; countdowns store the ids. */

export const SUGGESTION_CATEGORIES = {
  HOLIDAYS: 'Holidays',
  FAITH: 'Faith & culture',
  SEASONS: 'Seasons',
  SPORTS: 'Sports',
  SHOPPING: 'Shopping',
  FUN: 'Fun days',
} as const;
export type SuggestionCategory = keyof typeof SUGGESTION_CATEGORIES;

export interface Holiday {
  id: string;
  /** What the countdown is called. */
  name: string;
  /** How this year's one is shown, e.g. "Super Bowl LXI". */
  label: string;
  emoji: string;
  color: number;
  category: SuggestionCategory;
  date: number;
  note: string;
}

interface Rule extends Omit<Holiday, 'date' | 'label'> {
  usOnly: boolean;
  label?: (year: number) => string;
  /** Null in years it doesn't happen. */
  on: (year: number) => number | null;
}

const SUN = 0;
const MON = 1;
const THU = 4;
const FRI = 5;
const SAT = 6;

/** The nth given weekday of a month. */
function nth(year: number, month: number, n: number, weekday: number): number {
  const first = new Date(year, month - 1, 1).getDay();
  return dayOf(year, month, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7);
}
function last(year: number, month: number, weekday: number): number {
  const end = new Date(year, month, 0);
  return dayOf(year, month, end.getDate() - ((end.getDay() - weekday + 7) % 7));
}
const thanksgiving = (year: number) => nth(year, 11, 4, THU);

/** Western Easter Sunday, by the anonymous Gregorian algorithm. */
export function easter(year: number): number {
  const div = (a: number, b: number) => Math.floor(a / b);
  const a = year % 19, b = div(year, 100), c = year % 100;
  const d = div(b, 4), e = b % 4, f = div(b + 8, 25), g = div(b - f + 1, 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = div(c, 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = div(a + 11 * h + 22 * l, 451);
  return dayOf(year, div(h + l - 7 * m + 114, 31), ((h + l - 7 * m + 114) % 31) + 1);
}

/** March equinox, June solstice, September, December (Meeus, table 27.B; within about an hour). */
const SEASONS = [
  [2451623.80984, 365242.37404, 0.05169, -0.00411, -0.00057],
  [2451716.56767, 365241.62603, 0.00325, 0.00888, -0.0003],
  [2451810.21715, 365242.01767, -0.11575, 0.00337, 0.00078],
  [2451900.05952, 365242.74049, -0.06223, -0.00823, 0.00032],
];
function seasonStart(year: number, which: number): number {
  const y = (year - 2000) / 1000;
  const julian = SEASONS[which]!.reduce((sum, factor, power) => sum + factor * y ** power, 0);
  return startOfDay((julian - 2440587.5) * 86_400_000);
}

export function roman(n: number): string {
  const parts: [number, string][] = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ];
  let out = '';
  for (const [value, letters] of parts) for (; n >= value; n -= value) out += letters;
  return out;
}

// ---------- Days set by other calendars, read from the ones built into the web view

const found = new Map<string, number | null>();

/** The first day in a Gregorian year that has this month and day in another calendar. */
function inCalendar(calendar: string, year: number, month: string, day: number): number | null {
  const key = `${calendar} ${year} ${month} ${day}`;
  const known = found.get(key);
  if (known !== undefined) return known;
  const format = new Intl.DateTimeFormat(`en-u-ca-${calendar}`, { month: /^\d/.test(month) ? 'numeric' : 'long', day: 'numeric', timeZone: 'UTC' });
  let match: number | null = null;
  for (let n = 1; n <= 366 && match === null; n++) {
    const noon = new Date(Date.UTC(year, 0, n, 12));
    if (noon.getUTCFullYear() !== year) break;
    const parts = format.formatToParts(noon);
    const is = (type: string, value: string) => parts.some((p) => p.type === type && p.value === value);
    if (is('month', month) && is('day', String(day))) match = dayOf(year, noon.getUTCMonth() + 1, noon.getUTCDate());
  }
  found.set(key, match);
  return match;
}
const eveOf = (day: number | null) => (day === null ? null : addDays(day, -1));
const hebrew = (year: number, month: string, day: number) => inCalendar('hebrew', year, month, day);
const islamic = (year: number, month: string, day: number) => inCalendar('islamic-umalqura', year, month, day);

/** Published dates: calendar libraries can be a day off when the new moon falls near midnight in Beijing. */
const LUNAR_NEW_YEARS: Record<number, string> = {
  2025: '1-29', 2026: '2-17', 2027: '2-6', 2028: '1-26', 2029: '2-13', 2030: '2-3', 2031: '1-23', 2032: '2-11',
  2033: '1-31', 2034: '2-19', 2035: '2-8', 2036: '1-28', 2037: '2-15', 2038: '2-4', 2039: '1-24', 2040: '2-12',
};
function lunarNewYear(year: number): number | null {
  const [month, day] = (LUNAR_NEW_YEARS[year] ?? '').split('-').map(Number);
  return month && day ? dayOf(year, month, day) : inCalendar('chinese', year, '1', 1);
}

function taxDay(year: number): number {
  const day = dayOf(year, 4, 15);
  const weekday = new Date(day).getDay();
  return addDays(day, weekday === SAT ? 2 : weekday === SUN ? 1 : 0);
}

const MOON = 'The exact day depends on the moon and can differ by a day where you are.';
const SUNDOWN = 'Begins at sundown the evening before.';

const rule = (
  category: SuggestionCategory, usOnly: boolean, id: string, name: string, emoji: string, color: number,
  on: Rule['on'], extra: { note?: string; label?: Rule['label'] } = {},
): Rule => ({ category, usOnly, id, name, emoji, color, on, note: '', ...extra });
const fixed = (month: number, day: number) => (year: number) => dayOf(year, month, day);

const RULES: Rule[] = [
  rule('HOLIDAYS', false, 'new-year-s-day', "New Year's Day", '🎆', 2, fixed(1, 1)),
  rule('HOLIDAYS', true, 'martin-luther-king-jr-day', 'Martin Luther King Jr. Day', '🕊️', 4, (y) => nth(y, 1, 3, MON)),
  rule('HOLIDAYS', false, 'valentine-s-day', "Valentine's Day", '❤️', 1, fixed(2, 14)),
  rule('HOLIDAYS', true, 'presidents-day', "Presidents' Day", '🇺🇸', 4, (y) => nth(y, 2, 3, MON)),
  rule('HOLIDAYS', false, 'st-patrick-s-day', "St. Patrick's Day", '🍀', 3, fixed(3, 17)),
  rule('HOLIDAYS', false, 'easter', 'Easter', '🐣', 5, easter),
  rule('HOLIDAYS', true, 'mother-s-day', "Mother's Day", '💐', 1, (y) => nth(y, 5, 2, SUN)),
  rule('HOLIDAYS', true, 'memorial-day', 'Memorial Day', '🇺🇸', 4, (y) => last(y, 5, MON)),
  rule('HOLIDAYS', true, 'father-s-day', "Father's Day", '👔', 4, (y) => nth(y, 6, 3, SUN)),
  rule('HOLIDAYS', true, 'juneteenth', 'Juneteenth', '✊🏾', 2, fixed(6, 19)),
  rule('HOLIDAYS', true, 'independence-day', 'Independence Day', '🎆', 4, fixed(7, 4)),
  rule('HOLIDAYS', true, 'labor-day', 'Labor Day', '🛠️', 0, (y) => nth(y, 9, 1, MON)),
  rule('HOLIDAYS', true, 'grandparents-day', 'Grandparents Day', '👵', 1, (y) => addDays(nth(y, 9, 1, MON), 6)),
  rule('HOLIDAYS', true, 'columbus-day', "Columbus Day / Indigenous Peoples' Day", '🧭', 6, (y) => nth(y, 10, 2, MON)),
  rule('HOLIDAYS', false, 'halloween', 'Halloween', '🎃', 2, fixed(10, 31)),
  // Federal elections: the Tuesday after the first Monday in November, in even years.
  rule('HOLIDAYS', true, 'election-day', 'Election Day', '🗳️', 4, (y) => (y % 2 === 0 ? addDays(nth(y, 11, 1, MON), 1) : null)),
  rule('HOLIDAYS', true, 'veterans-day', 'Veterans Day', '🎖️', 4, fixed(11, 11)),
  rule('HOLIDAYS', true, 'thanksgiving', 'Thanksgiving', '🦃', 2, thanksgiving),
  rule('HOLIDAYS', false, 'christmas-eve', 'Christmas Eve', '🎄', 3, fixed(12, 24)),
  rule('HOLIDAYS', false, 'christmas', 'Christmas', '🎄', 3, fixed(12, 25)),
  rule('HOLIDAYS', false, 'new-year-s-eve', "New Year's Eve", '🥂', 2, fixed(12, 31)),

  rule('FAITH', false, 'lunar-new-year', 'Lunar New Year', '🧧', 1, lunarNewYear),
  rule('FAITH', false, 'ash-wednesday', 'Ash Wednesday', '✝️', 7, (y) => addDays(easter(y), -46)),
  rule('FAITH', false, 'palm-sunday', 'Palm Sunday', '🌿', 3, (y) => addDays(easter(y), -7)),
  rule('FAITH', false, 'good-friday', 'Good Friday', '✝️', 7, (y) => addDays(easter(y), -2)),
  rule('FAITH', false, 'passover', 'Passover', '🍷', 0, (y) => eveOf(hebrew(y, 'Nisan', 15)), { note: 'Begins at sundown; this is the night of the first Seder.' }),
  rule('FAITH', false, 'ramadan', 'Ramadan begins', '🌙', 5, (y) => islamic(y, '9', 1), { note: MOON }),
  rule('FAITH', false, 'eid-al-fitr', 'Eid al-Fitr', '🌙', 3, (y) => islamic(y, '10', 1), { note: MOON }),
  rule('FAITH', false, 'eid-al-adha', 'Eid al-Adha', '🕋', 3, (y) => islamic(y, '12', 10), { note: MOON }),
  rule('FAITH', false, 'rosh-hashanah', 'Rosh Hashanah', '🍎', 1, (y) => hebrew(y, 'Tishri', 1), { note: SUNDOWN }),
  rule('FAITH', false, 'yom-kippur', 'Yom Kippur', '🕊️', 7, (y) => hebrew(y, 'Tishri', 10), { note: SUNDOWN }),
  rule('FAITH', false, 'hanukkah', 'Hanukkah', '🕎', 4, (y) => eveOf(hebrew(y, 'Kislev', 25)), { note: 'The first candle is lit at sundown this day.' }),

  rule('SEASONS', false, 'spring', 'First Day of Spring', '🌱', 3, (y) => seasonStart(y, 0)),
  rule('SEASONS', false, 'summer', 'First Day of Summer', '☀️', 2, (y) => seasonStart(y, 1)),
  rule('SEASONS', false, 'fall', 'First Day of Fall', '🍂', 6, (y) => seasonStart(y, 2)),
  rule('SEASONS', false, 'winter', 'First Day of Winter', '❄️', 4, (y) => seasonStart(y, 3)),
  rule('SEASONS', true, 'dst-start', 'Daylight Saving Time Starts', '⏰', 2, (y) => nth(y, 3, 2, SUN)),
  rule('SEASONS', true, 'dst-end', 'Daylight Saving Time Ends', '🌙', 0, (y) => nth(y, 11, 1, SUN)),

  rule('SPORTS', true, 'super-bowl', 'Super Bowl', '🏈', 3, (y) => nth(y, 2, 2, SUN), { label: (y) => `Super Bowl ${roman(y - 1966)}` }),
  rule('SPORTS', true, 'daytona-500', 'Daytona 500', '🏁', 7, (y) => nth(y, 2, 3, SUN)),
  rule('SPORTS', true, 'masters', 'The Masters final round', '⛳', 3, (y) => nth(y, 4, 2, SUN)),
  rule('SPORTS', true, 'kentucky-derby', 'Kentucky Derby', '🏇', 1, (y) => nth(y, 5, 1, SAT)),
  rule('SPORTS', true, 'indy-500', 'Indianapolis 500', '🏎️', 4, (y) => addDays(last(y, 5, MON), -1)),

  rule('SHOPPING', true, 'tax-day', 'Tax Day', '🧾', 7, taxDay),
  rule('SHOPPING', true, 'black-friday', 'Black Friday', '🛍️', 7, (y) => addDays(thanksgiving(y), 1)),
  rule('SHOPPING', true, 'small-business-saturday', 'Small Business Saturday', '🏪', 3, (y) => addDays(thanksgiving(y), 2)),
  rule('SHOPPING', true, 'cyber-monday', 'Cyber Monday', '💻', 4, (y) => addDays(thanksgiving(y), 4)),

  rule('FUN', true, 'groundhog-day', 'Groundhog Day', '🦫', 6, fixed(2, 2)),
  rule('FUN', false, 'mardi-gras', 'Mardi Gras', '🎭', 0, (y) => addDays(easter(y), -47)),
  rule('FUN', false, 'pi-day', 'Pi Day', '🥧', 2, fixed(3, 14)),
  rule('FUN', false, 'april-fools', "April Fools' Day", '🤡', 2, fixed(4, 1)),
  rule('FUN', false, 'earth-day', 'Earth Day', '🌎', 3, fixed(4, 22)),
  rule('FUN', false, 'star-wars-day', 'Star Wars Day', '🌌', 7, fixed(5, 4)),
  rule('FUN', true, 'cinco-de-mayo', 'Cinco de Mayo', '🪅', 2, fixed(5, 5)),
  rule('FUN', true, 'donut-day', 'National Donut Day', '🍩', 1, (y) => nth(y, 6, 1, FRI)),
];

/** Every suggestion's next date after `today`, soonest first. US-only days are left out elsewhere. */
export function upcomingHolidays(today: number, us: boolean): Holiday[] {
  const thisYear = new Date(today).getFullYear();
  return RULES.filter((r) => us || !r.usOnly)
    .flatMap(({ id, name, emoji, color, category, note, label, on }) => {
      // A few years ahead, for ones that skip years.
      for (let year = thisYear; year <= thisYear + 3; year++) {
        const date = on(year);
        if (date !== null && date > today) return [{ id, name, emoji, color, category, note, date, label: label?.(year) ?? name }];
      }
      return [];
    })
    .sort((a, b) => a.date - b.date);
}

/** The date of a suggestion in a year, or null if it doesn't happen then or isn't known. */
export const holidayDate = (id: string, year: number): number | null => RULES.find((r) => r.id === id)?.on(year) ?? null;
