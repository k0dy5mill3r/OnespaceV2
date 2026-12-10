import { describe, expect, it } from 'vitest';
import { eventsFrom, shownCalendars } from './googleCalendar';

describe('Google Calendar', () => {
  it('turns timed and all-day events into Onespace events', () => {
    const [timed, allDay, ...rest] = eventsFrom(
      [
        { id: 'a', summary: 'Party', location: 'Hall', start: { dateTime: '2026-12-04T14:00:00Z' }, end: { dateTime: '2026-12-04T17:00:00Z' }, htmlLink: 'https://calendar.google.com/a' },
        { id: 'b', summary: 'Christmas', start: { date: '2026-12-25' }, end: { date: '2026-12-26' } },
        { id: 'c', status: 'cancelled', start: { date: '2026-12-01' } },
        { id: 'd', summary: 'No start' },
      ],
      'me@example.com', '#123456',
    );
    expect(rest).toEqual([]);
    expect(timed).toMatchObject({ id: 'a', calendarId: 'me@example.com', title: 'Party', location: 'Hall', allDay: false, color: '#123456', link: 'https://calendar.google.com/a' });
    expect(timed!.begin).toBe(Date.UTC(2026, 11, 4, 14));
    expect(timed!.end - timed!.begin).toBe(3 * 3600_000);
    // Whole days are local midnights, and end the day after.
    expect(allDay).toMatchObject({ allDay: true, begin: new Date(2026, 11, 25).getTime(), end: new Date(2026, 11, 26).getTime(), link: '' });
  });

  it('never ends an event before it starts', () => {
    const [e] = eventsFrom([{ id: 'a', start: { dateTime: '2026-12-04T14:00:00Z' }, end: { dateTime: '2026-12-04T13:00:00Z' } }], 'c', '#000');
    expect(e!.end).toBe(e!.begin);
  });

  it("shows Google's ticked calendars until the person chooses", () => {
    const calendar = (id: string, selected: boolean, primary = false) => ({ id, name: id, account: '', isGoogle: true, color: '', writable: false, primary, selected });
    const all = [calendar('me', false, true), calendar('work', true), calendar('holidays', false)];
    expect([...shownCalendars(all, null)]).toEqual(['me', 'work']);
    expect([...shownCalendars(all, ['work'])]).toEqual(['me', 'holidays']);
    expect([...shownCalendars(all, [])]).toEqual(['me', 'work', 'holidays']);
  });
});
