import { describe, expect, it } from 'vitest';
import { occursOn, visibleCalendars } from './calendars';
import { nextOccurrence, occurrences, remaining } from './countdowns';
import { addDays, dayOf, daysBetween, formatDate, gridStart } from './dates';
import { easter, holidayDate, roman, upcomingHolidays } from './holidays';
import type { Asset, Countdown, Project, Reminder, UpkeepTask } from './model';
import { decodeInk, encodeInk, strokeHits, strokePath } from './notes/ink';
import { decodeItems, encodeItems, unstackImages, type NoteItem } from './notes/items';
import { normalizeUrl } from './notes/links';
import { fromPlain, parsePaste } from './notes/paste';
import { isLate, timelineLabel } from './projects';
import { distanceUnit, parseMoney } from './region';
import { countIn, nextRepeat, parseQuickAdd, sectionsFor } from './reminders';
import { matchesAll } from './search';
import { decodeToday, encodeToday, greeting, summaryLine } from './today';
import { countdownText, distanceLeft, draftTask, dueDateText, dueTask, intervalLabel, nextDue, upkeepItems } from './upkeep';
import { describeWeather, parseForecast, parsePlaces } from './weather';

/** Ported from the Kotlin app's LogicTest, so both apps keep giving the same answers. */

const TUESDAY = dayOf(2026, 12, 1);
const countdown = (targetAt: number, repeat: Countdown['repeat'], more: Partial<Countdown> = {}): Countdown => ({
  id: 'c', title: 'c', emoji: '🎉', colorIndex: 0, targetAt, allDay: true, repeat, notes: '', remindMinutesBefore: null, pinned: false, createdAt: 0, holiday: null, ...more,
});

describe('countdowns', () => {
  it('rolls repeating ones forward and leaves one-offs', () => {
    const now = dayOf(2026, 12, 1);
    expect(nextOccurrence(countdown(dayOf(2020, 3, 5), 'YEARLY'), now)).toBe(dayOf(2027, 3, 5));
    expect(nextOccurrence(countdown(dayOf(2020, 12, 25), 'YEARLY'), now)).toBe(dayOf(2026, 12, 25));
    expect(nextOccurrence(countdown(dayOf(2020, 3, 5), 'NONE'), now)).toBe(dayOf(2020, 3, 5));
    expect(nextOccurrence(countdown(dayOf(2026, 11, 2), 'WEEKLY'), now)).toBe(dayOf(2026, 12, 7));
    expect(nextOccurrence(countdown(dayOf(2026, 1, 15), 'MONTHLY'), now)).toBe(dayOf(2026, 12, 15));
  });

  it('follows a holiday to its date each year', () => {
    const thanksgiving = countdown(dayOf(2026, 11, 26), 'YEARLY', { holiday: 'thanksgiving' });
    expect(nextOccurrence(thanksgiving, dayOf(2026, 11, 27))).toBe(dayOf(2027, 11, 25));
    expect(nextOccurrence(thanksgiving, dayOf(2027, 12, 1))).toBe(dayOf(2028, 11, 23));
    expect(nextOccurrence({ ...thanksgiving, holiday: null }, dayOf(2026, 11, 27))).toBe(dayOf(2027, 11, 26));
    expect(nextOccurrence(countdown(dayOf(2026, 4, 5), 'YEARLY', { holiday: 'easter' }), dayOf(2026, 6, 1))).toBe(dayOf(2027, 3, 28));
  });

  it('lands on every matching calendar day', () => {
    const [from, to] = [dayOf(2026, 11, 29), dayOf(2027, 1, 10)];
    expect(occurrences(countdown(dayOf(2026, 11, 2), 'WEEKLY'), from, to)).toHaveLength(6);
    expect(occurrences(countdown(dayOf(2026, 12, 25), 'NONE'), from, to)).toEqual([dayOf(2026, 12, 25)]);
    expect(occurrences(countdown(dayOf(2026, 10, 1), 'NONE'), from, to)).toEqual([]);
  });

  it('counts by calendar day and splits what remains', () => {
    const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();
    expect(daysBetween(at(3, 23), at(4, 19))).toBe(1);
    expect(daysBetween(at(3, 8), at(3, 23))).toBe(0);
    expect(remaining(90_061_000, 0)).toEqual({ days: 1, hours: 1, minutes: 1, seconds: 1 });
    expect(new Date(gridStart(dayOf(2026, 12, 15))).getDay()).toBe(0);
  });
});

describe('holidays', () => {
  it('finds moving days', () => {
    expect([2024, 2026, 2027].map(easter)).toEqual([dayOf(2024, 3, 31), dayOf(2026, 4, 5), dayOf(2027, 3, 28)]);
    const all = upcomingHolidays(TUESDAY, true);
    expect(all.filter((h) => h.category === 'HOLIDAYS').slice(0, 6).map((h) => h.name)).toEqual([
      'Christmas Eve', 'Christmas', "New Year's Eve", "New Year's Day", 'Martin Luther King Jr. Day', "Valentine's Day",
    ]);
    const on = (id: string) => all.find((h) => h.id === id)!.date;
    expect(all.find((h) => h.id === 'super-bowl')!.label).toBe('Super Bowl LXI');
    expect(on('super-bowl')).toBe(dayOf(2027, 2, 14));
    expect(on('winter')).toBe(dayOf(2026, 12, 21));
    expect(on('spring')).toBe(dayOf(2027, 3, 20));
    expect(on('dst-end')).toBe(dayOf(2027, 11, 7));
    expect(on('cyber-monday')).toBe(dayOf(2027, 11, 29));
    expect(on('mardi-gras')).toBe(dayOf(2027, 2, 9));
    expect(on('election-day')).toBe(dayOf(2028, 11, 7));
    expect(holidayDate('election-day', 2027)).toBeNull();
    expect(roman(49)).toBe('XLIX');
    expect(upcomingHolidays(TUESDAY, false).some((h) => h.id === 'thanksgiving')).toBe(false);
  });

  it('reads other calendars', () => {
    expect(holidayDate('hanukkah', 2026)).toBe(dayOf(2026, 12, 4));
    expect(holidayDate('rosh-hashanah', 2026)).toBe(dayOf(2026, 9, 12));
    expect(holidayDate('passover', 2027)).toBe(dayOf(2027, 4, 21));
    expect(holidayDate('lunar-new-year', 2027)).toBe(dayOf(2027, 2, 6));
    expect(Math.abs(daysBetween(dayOf(2027, 2, 8), holidayDate('ramadan', 2027)!))).toBeLessThanOrEqual(1);
    expect(new Date(holidayDate('ramadan', 2030)!).getMonth()).toBe(0);
  });
});

const reminder = (id: string, dueAt: number | null, more: Partial<Reminder> = {}): Reminder => ({
  id, title: id, notes: '', listId: 'l', projectId: null, dueAt, hasTime: false, repeat: 'NONE', priority: 'NONE', flagged: false,
  completedAt: null, sortOrder: 1, createdAt: 0, updatedAt: 0, parentId: null, ...more,
});

describe('reminders', () => {
  it('reads dates, times and marks from typed text', () => {
    expect(parseQuickAdd('Call the plumber friday at 3pm !!', TUESDAY)).toEqual({
      title: 'Call the plumber', day: dayOf(2026, 12, 4), time: 15 * 60, priority: 'MEDIUM', flagged: false,
    });
    expect(parseQuickAdd('Take out trash tomorrow 7:30am #flag', TUESDAY)).toEqual({
      title: 'Take out trash', day: dayOf(2026, 12, 2), time: 7 * 60 + 30, priority: 'NONE', flagged: true,
    });
    expect(parseQuickAdd('Water plants tuesday', TUESDAY)).toMatchObject({ title: 'Water plants', day: dayOf(2026, 12, 8) });
    expect(parseQuickAdd('Buy milk', TUESDAY)).toMatchObject({ title: 'Buy milk', day: null, time: null });
    expect(parseQuickAdd('Buy 2 eggs', TUESDAY)).toMatchObject({ title: 'Buy 2 eggs', day: null, time: null });
    expect(parseQuickAdd('Dinner at 6 pm', TUESDAY)).toMatchObject({ title: 'Dinner', day: TUESDAY, time: 18 * 60 });
  });

  it('moves repeating ones to the next date', () => {
    expect(nextRepeat(dayOf(2026, 12, 4), 'WEEKDAYS')).toBe(dayOf(2026, 12, 7));
    expect(nextRepeat(dayOf(2026, 12, 4), 'WEEKLY')).toBe(dayOf(2026, 12, 11));
    expect(nextRepeat(dayOf(2027, 1, 31), 'MONTHLY')).toBe(dayOf(2027, 2, 28));
  });

  it('groups smart lists', () => {
    const data = {
      reminder_lists: [{ id: 'l', title: 'Home', emoji: null, colorIndex: 0, sortOrder: 1, createdAt: 0 }],
      reminders: [
        reminder('late', addDays(TUESDAY, -2)), reminder('today', TUESDAY), reminder('later', addDays(TUESDAY, 3), { flagged: true }), reminder('someday', null),
        reminder('done', TUESDAY, { completedAt: 1 }), reminder('task', null, { listId: null }), reminder('step', TUESDAY, { listId: null, parentId: 'today' }),
      ],
    };
    const today = sectionsFor(data, 'today', TUESDAY);
    expect(today.map((s) => [s.title, s.danger ?? false, s.items.map((i) => i.id)])).toEqual([['Overdue', true, ['late']], ['Today', false, ['today']]]);
    expect(countIn(data, 'scheduled', TUESDAY)).toBe(3);
    expect(countIn(data, 'flagged', TUESDAY)).toBe(1);
    expect(sectionsFor(data, 'all', TUESDAY).map((s) => s.title)).toEqual(['Home', 'Project tasks']);
    expect(sectionsFor(data, 'l', TUESDAY).map((s) => s.title)).toEqual([null, 'Completed']);
    expect(countIn(data, 'l', TUESDAY)).toBe(4);
  });
});

describe('projects', () => {
  it('describes the timeline', () => {
    const p: Project = {
      id: 'p', title: 'Deck', emoji: '🔨', colorIndex: 0, status: 'PLANNING', area: '', description: '', startDate: null, targetDate: null, budgetCents: null,
      completedAt: null, sortOrder: 1, createdAt: 0, updatedAt: 0, pageId: null, iconPhoto: null,
    };
    expect(timelineLabel(p, TUESDAY)).toBeNull();
    expect(timelineLabel({ ...p, targetDate: dayOf(2026, 12, 6) }, TUESDAY)).toBe('Due in 5 days');
    expect(timelineLabel({ ...p, targetDate: dayOf(2026, 11, 29) }, TUESDAY)).toBe('2 days past target');
    expect(isLate({ ...p, targetDate: dayOf(2026, 11, 29) }, TUESDAY)).toBe(true);
    expect(timelineLabel({ ...p, startDate: dayOf(2026, 11, 20) }, TUESDAY)).toMatch(/^Started .*20/);
  });

  it('reads money', () => {
    expect(['1,234.50', '$12', '0.5', '', 'abc'].map(parseMoney)).toEqual([123450, 1200, 50, null, null]);
  });
});

describe('upkeep', () => {
  const now = Date.now();
  const asset = (id: string, more: Partial<Asset> = {}): Asset => ({
    id, name: id, category: 'HVAC', location: 'Basement', brand: '', model: '', serial: '', purchasedAt: null, warrantyUntil: null, notes: '', createdAt: now,
    year: null, plate: '', odometer: null, odometerAt: null, ...more,
  });
  const task = (id: string, more: Partial<UpkeepTask> = {}): UpkeepTask => ({
    id, assetId: null, title: id, intervalValue: 6, intervalUnit: 'MONTHS', startAt: now, lastDoneAt: null, notes: '', remind: true, createdAt: now,
    intervalDistance: null, lastDoneDistance: null, ...more,
  });

  it('is due by date or by mileage, whichever comes first', () => {
    expect(nextDue(task('a', { startAt: 5 }))).toBe(5);
    expect(nextDue(task('a', { lastDoneAt: dayOf(2026, 1, 31), intervalValue: 1 }))).toBe(dayOf(2026, 2, 28));
    const car = asset('car', { category: 'VEHICLE', odometer: 44_800 });
    const oil = task('oil', { assetId: 'car', lastDoneAt: now, intervalDistance: 5_000, lastDoneDistance: 40_000 });
    expect(dueTask(oil, car, now)).toMatchObject({ status: 'SOON', byDistance: true, distanceLeft: 200 });
    expect(dueTask(oil, { ...car, odometer: 45_300 }, now)).toMatchObject({ status: 'OVERDUE', distanceLeft: -300 });
    expect(dueTask({ ...oil, lastDoneDistance: 44_000 }, car, now).byDistance).toBe(false);
    expect(distanceLeft({ ...oil, lastDoneDistance: null }, car.odometer)).toBeNull();
    expect(intervalLabel(oil)).toMatch(/^Every 6 months or 5.000 (mi|km)$/);
    expect([distanceUnit('US'), distanceUnit('DE')]).toEqual(['mi', 'km']);
  });

  it('groups tasks and history by item', () => {
    const tenDays = (id: string, assetId: string | null, ago: number) =>
      task(id, { assetId, intervalValue: 10, intervalUnit: 'DAYS', lastDoneAt: addDays(now, -ago), createdAt: addDays(now, -30) });
    const log = { id: 'l', assetId: null, taskId: null, title: 'Fixed door', kind: 'REPAIR' as const, doneAt: now, costCents: 2500, provider: '', notes: '', mileage: null };
    const tasks = [tenDays('filter', 'f', 5), tenDays('service', 'f', 12), tenDays('gutters', null, 1)];
    const items = upkeepItems({ assets: [asset('f')], upkeep_tasks: tasks, upkeep_logs: [log] }, now);
    expect(items.map((i) => i.id)).toEqual(['f', 'general']);
    expect(items[0]!.tasks.map((t) => t.task.id)).toEqual(['service', 'filter']);
    expect(items[0]!.status).toBe('OVERDUE');
    expect(items[0]!.tasks[1]!.elapsed).toBeCloseTo(0.5, 1);
    expect(items[0]!.tasks[0]!.elapsed).toBe(1);
    expect(items[1]!.spent).toBe(2500);
  });
});

describe('notes', () => {
  it('keeps handwriting exactly, 64-bit ids included', () => {
    const stored = '{"strokes":[{"id":9007199254740993123,"tool":"PEN","color":4280098084,"width":2.6,"points":[1.5,2,0.5,10,20,1]}]}';
    const strokes = decodeInk(stored)!;
    expect(strokes[0]!.id).toBe('9007199254740993123');
    expect(encodeInk(strokes)).toBe(stored);
    expect(strokePath(strokes[0]!)).toMatch(/^M[^N]+z$/);
    expect([strokeHits(strokes[0]!, 5, 9, 4), strokeHits(strokes[0]!, 100, 9, 4)]).toEqual([true, false]);
    expect([decodeInk(''), decodeInk('not ink'), encodeInk([])]).toEqual([[], null, '']);
  });

  it('keeps items, and spreads out stacked pictures', () => {
    const image = (id: string, x: number, h: number): NoteItem => ({ id, kind: 'IMAGE', x, y: 300, w: 200, h, text: '', file: 'a.jpg' });
    const out = unstackImages([image('a', 24, 100), image('b', 24, 50), image('c', 500, 80)]);
    expect(out.map((i) => i.y)).toEqual([300, 412, 300]);
    expect(unstackImages(out)).toEqual(out);
    expect(decodeItems(encodeItems(out))).toEqual(out);
    expect(decodeItems('{"items":[{"id":"t","kind":"TEXT","x":1,"y":2,"w":3}]}')![0]).toMatchObject({ h: 0, text: '', file: '' });
  });

  it('recognizes web addresses', () => {
    expect(['  www.allen-heath.com/qu ', 'http://example.com/a?b=c', 'just some words', 'hello'].map(normalizeUrl)).toEqual([
      'https://www.allen-heath.com/qu', 'http://example.com/a?b=c', null, null,
    ]);
  });

  it('searches for every word', () => {
    expect(matchesAll('oil honda', 'Oil change', 'Honda CR-V')).toBe(true);
    expect(matchesAll('oil toyota', 'Oil change', 'Honda CR-V')).toBe(false);
    expect(matchesAll('  ', 'anything')).toBe(true);
  });

  it('keeps headings and lists in pasted plain text', () => {
    const blocks = fromPlain(
      'This content was generated by AI\n\nKeywords\n\nDishwasher, Home Ambiance, Lighting\n\nSummary\n\nKitchen Efficiency and Maintenance\n• Use powder detergent instead of pods.\n' +
        '• Clean P-traps to prevent odors.\n  - Nested point\n1. First step\n2) Second step\n[x] Done thing\n## Section',
    );
    expect(blocks.map((b) => b.type)).toEqual(['PARAGRAPH', 'H3', 'PARAGRAPH', 'H3', 'H3', 'BULLET', 'BULLET', 'BULLET', 'NUMBERED', 'NUMBERED', 'TODO', 'H2']);
    expect(blocks[7]).toMatchObject({ indent: 1, text: 'Nested point' });
    expect(blocks[10]!.checked).toBe(true);
    expect(fromPlain('Hi Bob\nThanks for the help yesterday, it went well.').map((b) => b.type)).toEqual(['PARAGRAPH', 'PARAGRAPH']);
  });

  it('reads the Markdown an AI chat copies, keeping only the words of its marks', () => {
    const blocks = fromPlain(
      '**Immediate First 3 Moves Tonight**\n\n1. **Create/check your profile** using a *personal* account.\n' +
        '2. **Pick your date** on the [MD-102 Certification Page](https://learn.microsoft.com/x) so it has a `deadline`.\n\nKeep 2*3*4 and snake_case_name as they are.',
    );
    expect(blocks.map((b) => [b.type, b.text])).toEqual([
      ['H3', 'Immediate First 3 Moves Tonight'],
      ['NUMBERED', 'Create/check your profile using a personal account.'],
      ['NUMBERED', 'Pick your date on the MD-102 Certification Page so it has a deadline.'],
      ['PARAGRAPH', 'Keep 2*3*4 and snake_case_name as they are.'],
    ]);
  });

  it('trusts the formatted copy when the plain one is Markdown with addresses', () => {
    const plain = '1. **Pick a date** on the [Certification Page](https://learn.microsoft.com/en-us/credentials/certifications/modern-desktop/)\n2. Provision a lab';
    const html = '<ol><li><b>Pick a date</b> on the <a href="https://learn.microsoft.com/">Certification Page</a></li><li>Provision a lab</li></ol>';
    expect(parsePaste(plain, html).map((b) => [b.type, b.text])).toEqual([['NUMBERED', 'Pick a date on the Certification Page'], ['NUMBERED', 'Provision a lab']]);
  });

  it('keeps structure in pasted HTML that matches the plain copy', () => {
    const html =
      '<html><head><style>p{}</style></head><body><p>This content was generated by AI</p><h2>Keywords</h2><p>Dishwasher, Lighting</p><h2>Summary</h2>' +
      '<p><b>Kitchen Efficiency &amp; Maintenance</b></p><ul><li>Use powder detergent.</li><li><p>Clean P-traps.</p><ul><li>Nested</li></ul></li></ul>' +
      '<ol><li>One</li><li>Two</li></ol><p>Line one<br>Line two</p></body></html>';
    const plain =
      'This content was generated by AI\nKeywords\nDishwasher, Lighting\nSummary\nKitchen Efficiency & Maintenance\nUse powder detergent.\nClean P-traps.\nNested\nOne\nTwo\nLine one\nLine two';
    const blocks = parsePaste(plain, html);
    expect(blocks.map((b) => b.type)).toEqual(['PARAGRAPH', 'H2', 'PARAGRAPH', 'H2', 'H3', 'BULLET', 'BULLET', 'BULLET', 'NUMBERED', 'NUMBERED', 'PARAGRAPH', 'PARAGRAPH']);
    expect([blocks[4]!.text, blocks[7]!.indent, blocks[11]!.text]).toEqual(['Kitchen Efficiency & Maintenance', 1, 'Line two']);
    expect(parsePaste('Something else', html).map((b) => b.text)).toEqual(['Something else']);
  });
});

describe('today', () => {
  it('reads saved layouts, old ones included', () => {
    const standard = decodeToday(null);
    expect(standard.map((s) => s.section)).toEqual(['WEATHER', 'QUICK_ACTIONS', 'SCHEDULE', 'REMINDERS', 'COUNTDOWNS', 'UPKEEP', 'PINNED_NOTES']);
    expect(encodeToday(standard)).toMatch(/,!RECENT_NOTES$/);
    const custom = [...standard].reverse().map((s) => (s.section === 'UPKEEP' ? { ...s, visible: false } : s));
    expect(decodeToday(encodeToday(custom))).toEqual(custom);
    const old = decodeToday('SCHEDULE,WEATHER,QUICK_ACTIONS,REMINDERS,COUNTDOWNS,!UPKEEP,BOGUS,RECENT_NOTES,SCHEDULE');
    expect(old).toHaveLength(standard.length);
    expect(old.map((s) => s.section).slice(0, 4)).toEqual(['SCHEDULE', 'WEATHER', 'QUICK_ACTIONS', 'PINNED_NOTES']);
    expect(old.filter((s) => !s.visible).map((s) => s.section)).toEqual(['UPKEEP']);
    expect([5, 12, 17, 23].map((h) => greeting(new Date(2026, 11, 8, h).getTime(), h === 5 ? 'Sam' : ''))).toEqual(['Good morning, Sam', 'Good afternoon', 'Good evening', 'Hello']);
  });

  it('sums up the day in one line', () => {
    const day = { events: 0, reminders: 0, upkeep: [], next: null };
    expect(summaryLine(day)).toBe("Everything's in its place.");
    expect(summaryLine({ ...day, events: 1, reminders: 1, next: { title: 'Christmas', days: 14 } })).toBe('1 event left today · 1 reminder due · Christmas in 14 days');
    expect(summaryLine({ ...day, reminders: 2, upkeep: [{ status: 'OVERDUE' }, { status: 'SOON' }], next: { title: 'Trip', days: 1 } })).toBe('2 reminders due · 1 upkeep task overdue · Trip is tomorrow');
    expect(summaryLine({ ...day, upkeep: [{ status: 'SOON' }, { status: 'TODAY' }], next: { title: 'Trip', days: 0 } })).toBe('2 upkeep tasks this week · Trip is today');
  });

  it('tells when upkeep is due, to the day', () => {
    const now = dayOf(2026, 12, 11);
    const at = (due: number) => dueTask({ ...draftTask(null), startAt: due }, null, now);
    expect(dueDateText(at(dayOf(2027, 2, 11)))).toBe(`Due ${formatDate(dayOf(2027, 2, 11))}`);
    expect([dayOf(2027, 2, 11), dayOf(2026, 12, 12), now, dayOf(2026, 12, 10), dayOf(2026, 12, 8)].map((d) => countdownText(at(d)))).toEqual(['in 62 days', 'in 1 day', 'Due today', 'Overdue by 1 day', 'Overdue by 3 days']);
  });

  it('reads forecasts and places', () => {
    const body = {
      current: { temperature_2m: 61.3, weather_code: 2, is_day: 0 },
      daily: { time: ['2026-12-08', '2026-12-09'], weather_code: [2, 3], temperature_2m_max: [70.2, 71], temperature_2m_min: [50, null], precipitation_probability_max: [10, null] },
    };
    const w = parseForecast(body, true, 'Austin, Texas', 42)!;
    expect(w).toMatchObject({ temperature: 61.3, feelsLike: 61.3, isDay: false, code: 2 });
    // A day without a low is left out.
    expect(w.days).toEqual([{ date: '2026-12-08', code: 2, high: 70.2, low: 50, rainChance: 10 }]);
    expect(describeWeather(2)[0]).toBe('Partly cloudy');
    expect(parseForecast({}, true, 'x', 0)).toBeNull();
    const at = { latitude: 1, longitude: 2 };
    expect(parsePlaces({ results: [{ name: 'Austin', admin1: 'Texas', country: 'United States', country_code: 'US', ...at }, { name: 'Paris', admin1: 'Île-de-France', country: 'France', country_code: 'FR', ...at }, { name: 'Oslo', country: 'Norway', ...at }] }).map((p) => p.region)).toEqual(['Texas', 'Île-de-France, France', 'Norway']);
    expect(parsePlaces({})).toEqual([]);
  });

  it("shows the phone's events on their days, from the chosen calendars", () => {
    const calendar = (id: string, isGoogle: boolean) => ({ id, name: id, account: '', isGoogle, color: '#000', writable: true, primary: false });
    const all = [calendar('1', true), calendar('2', false), calendar('3', true)];
    expect([...visibleCalendars(all, null)]).toEqual(['1', '3']);
    expect([...visibleCalendars([all[1]!], null)]).toEqual(['2']);
    expect([...visibleCalendars(all, '["3"]')]).toEqual(['1', '2']);
    expect([...visibleCalendars(all, '[]')]).toEqual(['1', '2', '3']);
    const day = dayOf(2026, 12, 1);
    const event = (begin: number, end: number) => ({ id: '1', calendarId: '1', title: 'x', begin, end, allDay: false, location: '', description: '', color: '#000' });
    const hour = 3_600_000;
    const on = (e: ReturnType<typeof event>) => [day, addDays(day, 1)].map((d) => occursOn(e, d));
    expect(on(event(day + 9 * hour, day + 10 * hour))).toEqual([true, false]);
    expect(on(event(day + 23 * hour, day + 26 * hour))).toEqual([true, true]);
    expect(on(event(day, addDays(day, 1)))).toEqual([true, false]);
    expect(on(event(addDays(day, 1), addDays(day, 1)))).toEqual([false, true]);
  });
});
