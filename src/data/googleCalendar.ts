import type { DeviceCalendar, DeviceEvent, Platform } from '../platform';
import type { Device } from './device';
import { keepSignedIn, signIn, type AccessToken } from './sync/auth';

/**
 * Google Calendar on computers, which have no calendars of their own for Onespace to read. Read only, like a window:
 * events stay in Google and Onespace keeps no copy. Repeating events come one per time (`singleEvents`).
 */

const API = 'https://www.googleapis.com/calendar/v3';

/** An event from Google, with its page there. */
export interface GoogleEvent extends DeviceEvent {
  link: string;
}
export const isGoogleEvent = (e: DeviceEvent): e is GoogleEvent => 'link' in e;

interface ListedCalendar {
  id: string;
  summary?: string;
  summaryOverride?: string;
  backgroundColor?: string;
  primary?: boolean;
  selected?: boolean;
}
interface When {
  date?: string;
  dateTime?: string;
}
interface Item {
  id: string;
  status?: string;
  summary?: string;
  location?: string;
  description?: string;
  start?: When;
  end?: When;
  htmlLink?: string;
}

/** "2026-12-25" is that day at local midnight, wherever the computer is. */
function timeOf(when: When | undefined): number | null {
  if (when?.dateTime) {
    const at = Date.parse(when.dateTime);
    return Number.isNaN(at) ? null : at;
  }
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(when?.date ?? '');
  return day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).getTime() : null;
}

/** Turns Google's events into Onespace's. Cancelled ones and those without a start are left out. */
export function eventsFrom(items: readonly Item[], calendarId: string, color: string): GoogleEvent[] {
  const events: GoogleEvent[] = [];
  for (const item of items) {
    const begin = timeOf(item.start);
    if (item.status === 'cancelled' || begin === null) continue;
    events.push({
      id: item.id, calendarId, title: item.summary ?? '', begin, end: Math.max(timeOf(item.end) ?? begin, begin), allDay: !item.start?.dateTime,
      location: item.location ?? '', description: item.description ?? '', color, link: item.htmlLink ?? '',
    });
  }
  return events;
}

const nameOf = (c: ListedCalendar) => c.summaryOverride || c.summary || c.id;

/** Which calendars show: those chosen here, or before any choice, those ticked in Google Calendar. */
export const shownCalendars = (all: readonly (DeviceCalendar & { selected: boolean })[], hidden: string[] | null): Set<string> =>
  new Set(all.filter((c) => (hidden === null ? c.selected || c.primary : !hidden.includes(c.id))).map((c) => c.id));

export interface GoogleCalendar {
  calendars(): Promise<(DeviceCalendar & { selected: boolean })[]>;
  /** The events of these calendars, one per time a repeating one happens. */
  events(calendars: readonly DeviceCalendar[], from: number, to: number): Promise<GoogleEvent[]>;
}

async function call(platform: Platform, access: AccessToken, url: string): Promise<unknown> {
  const send = (token: string) => platform.cloud!.request({ method: 'GET', url, headers: { Authorization: `Bearer ${token}` } });
  const token = await access();
  let reply = await send(token);
  if (reply.status === 401) reply = await send(await access(token));
  if (reply.status === 200) return JSON.parse(reply.text) as unknown;
  let why = '';
  try {
    why = (JSON.parse(reply.text) as { error?: { message?: string } }).error?.message ?? '';
  } catch {
    // No explanation then.
  }
  if (reply.status === 429 || reply.status >= 500) throw new Error("Google Calendar is busy. It's tried again soon.");
  throw new Error(`Google Calendar refused: ${why || `error ${reply.status}`}`);
}

function open(platform: Platform, access: AccessToken): GoogleCalendar {
  const calendars = async () => {
    const list: ListedCalendar[] = [];
    let page = '';
    do {
      const reply = (await call(platform, access, `${API}/users/me/calendarList?maxResults=250${page && `&pageToken=${encodeURIComponent(page)}`}`)) as { items?: ListedCalendar[]; nextPageToken?: string };
      list.push(...(reply.items ?? []));
      page = reply.nextPageToken ?? '';
    } while (page);
    return list.map((c) => ({
      id: c.id, name: nameOf(c), account: '', isGoogle: true, color: c.backgroundColor ?? 'var(--color-accent-4)', writable: false, primary: c.primary === true, selected: c.selected === true,
    }));
  };
  return {
    calendars,
    async events(shown, from, to) {
      const lists = await Promise.all(
        shown.map(async (c) => {
          const items: Item[] = [];
          let page = '';
          do {
            const query = new URLSearchParams({ timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '2500' });
            if (page) query.set('pageToken', page);
            const reply = (await call(platform, access, `${API}/calendars/${encodeURIComponent(c.id)}/events?${query}`)) as { items?: Item[]; nextPageToken?: string };
            items.push(...(reply.items ?? []));
            page = reply.nextPageToken ?? '';
          } while (page);
          return eventsFrom(items, c.id, c.color);
        }),
      );
      return lists.flat();
    },
  };
}

let opened: { account: string; calendar: GoogleCalendar } | null = null;

/** The connected account, or null. */
export function googleCalendar(platform: Platform, device: Device): GoogleCalendar | null {
  const config = device.get().googleCalendar;
  if (!config || !platform.cloud) return null;
  // Connecting and disconnecting forget it, so the same account means the same sign-in, whose new refresh tokens it saved itself.
  if (opened?.account !== config.account) {
    const access = keepSignedIn(platform, { service: 'calendar', refreshToken: config.refreshToken }, async (refreshToken) => {
      const now = device.get().googleCalendar;
      // Signed out, or in as someone else, meanwhile: nothing to save.
      if (now?.account === config.account) await device.set({ googleCalendar: { ...now, refreshToken } });
    });
    opened = { account: config.account, calendar: open(platform, access) };
  }
  return opened.calendar;
}

/** Asks the person to sign in, then remembers the account on this device. False if they didn't. */
export async function connectGoogleCalendar(platform: Platform, device: Device, signal: AbortSignal): Promise<boolean> {
  const signedIn = await signIn(platform, 'calendar', signal);
  if (!signedIn) return false;
  const primary = (await call(platform, signedIn.access, `${API}/users/me/calendarList/primary`)) as ListedCalendar;
  if (signal.aborted) return false;
  opened = null;
  await device.set({ googleCalendar: { account: primary.id, refreshToken: signedIn.refreshToken, hidden: null } });
  return true;
}

export async function disconnectGoogleCalendar(platform: Platform, device: Device): Promise<void> {
  const config = device.get().googleCalendar;
  opened = null;
  await device.set({ googleCalendar: null });
  // Ends the sign-in at Google too, so the token is worth nothing even if a copy of it is somewhere. Offline, it's simply forgotten.
  if (config?.refreshToken && platform.cloud) {
    await platform.cloud
      .request({ method: 'POST', url: 'https://oauth2.googleapis.com/revoke', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: config.refreshToken }).toString() })
      .catch(() => undefined);
  }
}
