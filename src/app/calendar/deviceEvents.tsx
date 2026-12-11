import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { byTime, visibleCalendars } from '../../data/calendars';
import { addDays, atMinutes, formatDay, formatTime, minutesOf, startOfDay } from '../../data/dates';
import { newId } from '../../data/model';
import { upsert } from '../../data/store';
import { connectGoogleCalendar, disconnectGoogleCalendar, googleCalendar, isGoogleEvent, shownCalendars } from '../../data/googleCalendar';
import { canSignIn } from '../../data/sync/auth';
import type { DeviceCalendar, DeviceEvent, NotificationPermission } from '../../platform';
import { messageOf } from '../messageOf';
import { useSession, type Session } from '../session';
import { confirm, contextMenu, menuButton, report, run, show, toast, type MenuEntry } from '../ui/host';
import { Button, Dialog, Drawer, IconButton } from '../ui/overlays';
import { DateInput, Form, Pair, rowClass, Select, TextArea, TextInput, TimeInput, Toggle } from '../ui/parts';

/**
 * Events from the calendars on the phone, or on a computer from Google Calendar. They stay there: Onespace shows them but keeps no copy.
 * Google's are read only.
 */

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

/** Where events come from: the phone's own calendars, Google Calendar (computers), or nowhere (browsers). */
export type EventSource = 'device' | 'google' | null;

interface DeviceDays {
  /** Null while it isn't known yet, and where Onespace can't read calendars at all. With Google, "granted" once connected. */
  permission: NotificationPermission | null;
  events: DeviceEvent[];
}

/** Google is asked again this often, since nothing says when its events change. */
const GOOGLE_EVERY = 5 * 60_000;
/** The last Google failure shown, so a computer that's offline doesn't say so at every look. */
let lastProblem = '';

export function useDeviceEvents(from: number, to: number): DeviceDays & { allow: () => void; source: EventSource } {
  const session = useSession();
  const { platform, settings, device } = session;
  const { calendars } = platform;
  const google = useSyncExternalStore(device.subscribe, () => device.get().googleCalendar);
  const source: EventSource = calendars ? 'device' : platform.cloud ? 'google' : null;
  const [state, setState] = useState<DeviceDays>({ permission: null, events: [] });
  const load = useCallback(async (): Promise<DeviceDays> => {
    if (source === 'google') {
      // "denied": this copy of Onespace was built without a Google client ID.
      if (!canSignIn(platform, 'calendar')) return { permission: 'denied', events: [] };
      const account = googleCalendar(platform, device);
      if (!google || !account) return { permission: 'prompt', events: [] };
      const all = await account.calendars();
      const shown = shownCalendars(all, google.hidden);
      return { permission: 'granted', events: (await account.events(all.filter((c) => shown.has(c.id)), from, to)).sort(byTime) };
    }
    const permission = calendars ? await calendars.permission() : null;
    if (!calendars || permission !== 'granted') return { permission, events: [] };
    const visible = visibleCalendars(await calendars.calendars(), settings.get('hidden_calendars'));
    return { permission, events: (await calendars.events(from, to)).filter((e) => visible.has(e.calendarId)).sort(byTime) };
  }, [source, platform, device, google, calendars, settings, from, to]);
  useEffect(() => {
    if (!source) return;
    let latest = 0;
    const refresh = () => {
      if (document.visibilityState === 'hidden') return;
      const mine = ++latest;
      load().then(
        (next) => {
          lastProblem = '';
          if (mine === latest) setState(next);
        },
        (error: unknown) => {
          // Google's events stay as they were; the same problem is told once.
          const problem = messageOf(error);
          if (source === 'google' && problem === lastProblem) return;
          lastProblem = problem;
          report(error);
        },
      );
    };
    refresh();
    listeners.add(refresh);
    // Events may have changed in the calendar app meanwhile.
    document.addEventListener('visibilitychange', refresh);
    const every = source === 'google' ? setInterval(refresh, GOOGLE_EVERY) : undefined;
    return () => {
      latest = -1;
      listeners.delete(refresh);
      document.removeEventListener('visibilitychange', refresh);
      clearInterval(every);
    };
  }, [source, load]);
  const allow = source === 'google' ? () => show((close) => <GoogleSignIn close={close} />) : run(async () => {
    await calendars?.requestPermission();
    changed();
  });
  return { ...state, allow, source };
}

/** Waits while the person signs in to Google in their browser. */
function GoogleSignIn({ close }: { close: () => void }) {
  const { platform, device } = useSession();
  const [problem, setProblem] = useState('');
  const [tries, setTries] = useState(1);
  useEffect(() => {
    const stop = new AbortController();
    connectGoogleCalendar(platform, device, stop.signal).then(
      (done) => {
        if (stop.signal.aborted) return;
        close();
        if (done) {
          lastProblem = '';
          changed();
          toast('Connected to Google Calendar');
        }
      },
      (error: unknown) => !stop.signal.aborted && setProblem(messageOf(error)),
    );
    return () => stop.abort();
  }, [platform, device, close, tries]);
  return (
    <Dialog
      title="Connect Google Calendar" onClose={close}
      actions={
        <>
          <Button onClick={close}>Cancel</Button>
          {problem && (
            <Button kind="filled" onClick={() => { setProblem(''); setTries(tries + 1); }}>
              Try again
            </Button>
          )}
        </>
      }
    >
      {problem ? (
        <p role="alert" className="text-error [overflow-wrap:anywhere]">{problem}</p>
      ) : (
        <p role="status">Sign in on the page that opens, then come back here. Onespace only reads your events: it can't change or delete them.</p>
      )}
    </Dialog>
  );
}

/** Google's events open on Google's page; the phone's in its calendar app. */
const openEvent = ({ platform }: Session, e: DeviceEvent): Promise<void> => (isGoogleEvent(e) ? platform.openUrl(e.link) : platform.calendars!.open(e));

function eventMenu(session: Session, e: DeviceEvent): MenuEntry[] {
  const { platform, store } = session;
  return [
    { label: isGoogleEvent(e) ? 'Open in Google Calendar' : 'Open in the calendar app', icon: 'open', onSelect: run(() => openEvent(session, e)) },
    {
      label: 'Count down to this', icon: 'hourglass',
      onSelect: run(async () => {
        await store.write([
          upsert('countdowns', {
            id: newId(), title: e.title, emoji: '📅', colorIndex: 4, targetAt: e.begin, allDay: e.allDay, repeat: 'NONE', notes: e.location,
            remindMinutesBefore: e.allDay ? 24 * 60 : 60, pinned: false, createdAt: Date.now(), holiday: null,
          }),
        ]);
        toast('Added to your countdowns');
      }),
    },
    !isGoogleEvent(e) && {
      label: 'Delete event', icon: 'trash', danger: true,
      onSelect: () =>
        confirm({
          title: `Delete ${e.title || 'this event'}?`, body: "It's deleted from the phone's calendar and everywhere that calendar syncs to. If it repeats, every time goes.", action: 'Delete',
          onConfirm: async () => {
            await platform.calendars!.remove(e);
            changed();
          },
        }),
    },
  ];
}

export function EventRow({ event: e }: { event: DeviceEvent }) {
  const session = useSession();
  const menu = () => eventMenu(session, e);
  return (
    <li className={rowClass()} onContextMenu={contextMenu(menu)}>
      <span aria-hidden className="h-9 w-1 shrink-0 rounded-full" style={{ background: e.color }} />
      <button type="button" onClick={run(() => openEvent(session, e))} className="min-w-0 flex-1 rounded-lg text-left">
        <span className="block truncate font-semibold">{e.title || 'Untitled'}</span>
        <span className="block truncate text-sm text-on-surface-variant">
          {[e.allDay ? 'All day' : e.end > e.begin ? `${formatTime(e.begin)} – ${formatTime(e.end)}` : formatTime(e.begin), e.location].filter(Boolean).join(' · ')}
        </span>
      </button>
      <IconButton icon="more" label={`Actions for ${e.title || 'this event'}`} onClick={menuButton(menu)} className="-my-1" />
    </li>
  );
}

// ---------- A new event

function EventForm({ day, calendars, close }: { day: number; calendars: DeviceCalendar[]; close: () => void }) {
  const { platform } = useSession();
  const [value, setValue] = useState(() => ({
    title: '', location: '', description: '', allDay: false, begin: atMinutes(day, 9 * 60), end: atMinutes(day, 10 * 60), calendarId: (calendars.find((c) => c.primary) ?? calendars[0]!).id,
  }));
  const set = (changes: Partial<typeof value>) => setValue({ ...value, ...changes });
  // The end moves along, so an event keeps its length.
  const startAt = (begin: number) => set({ begin, end: begin + (value.end - value.begin) });
  const save = run(async () => {
    const { allDay, begin, end } = value;
    await platform.calendars!.add({ ...value, title: value.title.trim(), begin: allDay ? startOfDay(begin) : begin, end: allDay ? addDays(Math.max(startOfDay(end), startOfDay(begin)), 1) : end });
    changed();
    close();
  });
  const at = (which: 'begin' | 'end', label: string) => (
    <Pair>
      <DateInput label={label} value={value[which]} onChange={(d) => d !== null && (which === 'begin' ? startAt(atMinutes(d, minutesOf(value.begin))) : set({ end: atMinutes(d, minutesOf(value.end)) }))} />
      {value.allDay ? <span /> : <TimeInput label="Time" at={value[which]} set onChange={(t) => t !== null && (which === 'begin' ? startAt(t) : set({ end: t }))} />}
    </Pair>
  );
  const backwards = value.allDay ? startOfDay(value.end) < startOfDay(value.begin) : value.end < value.begin;
  return (
    <Drawer title={`Event on ${formatDay(day)}`} onClose={close} actions={<><Button onClick={close}>Cancel</Button><Button kind="filled" disabled={!value.title.trim() || backwards} onClick={save}>Add event</Button></>}>
      <Form>
        <TextInput label="Title" value={value.title} autoFocus onChange={(title) => set({ title })} />
        <Toggle label="All day" value={value.allDay} onChange={(allDay) => set({ allDay })} />
        {at('begin', 'Starts')}
        {at('end', 'Ends')}
        {backwards && <p role="alert" className="text-error">It ends before it starts.</p>}
        <Select label="Calendar" value={value.calendarId} options={calendars.map((c) => [c.id, c.account && c.account !== c.name ? `${c.name} (${c.account})` : c.name] as const)} onChange={(calendarId) => set({ calendarId })} />
        <TextInput label="Location" value={value.location} onChange={(location) => set({ location })} />
        <TextArea label="Notes" value={value.description} onChange={(description) => set({ description })} />
      </Form>
    </Drawer>
  );
}

/** From anywhere: asks for the phone's calendars first. Computers only read Google Calendar, so its own form opens in the browser. */
export const addEvent = (session: Session, day: number): void =>
  run(async () => {
    const { calendars } = session.platform;
    if (!calendars) return session.platform.openUrl('https://calendar.google.com/calendar/r/eventedit');
    if ((await calendars.permission()) !== 'granted' && (await calendars.requestPermission()) !== 'granted') throw new Error("Calendar access is turned off for Onespace in this phone's settings.");
    changed();
    newEvent(session, day);
  })();

export const newEvent = ({ platform }: Session, day: number): void =>
  run(async () => {
    const calendars = (await platform.calendars!.calendars()).filter((c) => c.writable);
    if (calendars.length === 0) throw new Error('None of the calendars on this phone can be changed.');
    show((close) => <EventForm day={day} calendars={calendars} close={close} />);
  })();

// ---------- Which calendars show

function CalendarChoices({ all, close }: { all: DeviceCalendar[]; close: () => void }) {
  const { settings } = useSession();
  const [visible, setVisible] = useState(() => visibleCalendars(all, settings.get('hidden_calendars')));
  const turn = (id: string, on: boolean) => {
    const next = new Set(visible);
    if (on) next.add(id);
    else next.delete(id);
    setVisible(next);
    settings.set('hidden_calendars', JSON.stringify(all.filter((c) => !next.has(c.id)).map((c) => c.id))).then(changed, report);
  };
  return (
    <Drawer title="Calendars on this phone" onClose={close}>
      <Form>
        {all.length === 0 && <p className="text-on-surface-variant">There are no calendars on this phone yet.</p>}
        {all.map((c) => (
          <Toggle key={c.id} label={c.name} {...(c.account === c.name ? {} : { detail: c.account })} value={visible.has(c.id)} onChange={(on) => turn(c.id, on)} />
        ))}
      </Form>
    </Drawer>
  );
}

/** Google's calendars, chosen for this computer alone: the phone's choice is about other calendars. */
function GoogleChoices({ all, close }: { all: (DeviceCalendar & { selected: boolean })[]; close: () => void }) {
  const { platform, device } = useSession();
  const config = device.get().googleCalendar;
  const [visible, setVisible] = useState(() => shownCalendars(all, config?.hidden ?? null));
  const turn = (id: string, on: boolean) => {
    const next = new Set(visible);
    if (on) next.add(id);
    else next.delete(id);
    setVisible(next);
    const now = device.get().googleCalendar;
    if (now) device.set({ googleCalendar: { ...now, hidden: all.filter((c) => !next.has(c.id)).map((c) => c.id) } }).then(changed, report);
  };
  const disconnect = () =>
    confirm({
      title: 'Disconnect Google Calendar?', body: 'Its events stop showing on this computer. Nothing is deleted from Google.', action: 'Disconnect',
      onConfirm: async () => {
        await disconnectGoogleCalendar(platform, device);
        close();
        changed();
      },
    });
  return (
    <Drawer title="Google Calendar" onClose={close} actions={<Button onClick={disconnect}>Disconnect</Button>}>
      <Form>
        {config && <p className="text-on-surface-variant [overflow-wrap:anywhere]">Signed in as {config.account}</p>}
        {all.map((c) => (
          <Toggle key={c.id} label={c.name} value={visible.has(c.id)} onChange={(on) => turn(c.id, on)} />
        ))}
      </Form>
    </Drawer>
  );
}

export const chooseCalendars = (session: Session): void =>
  run(async () => {
    const { platform, device } = session;
    if (platform.calendars) {
      const all = await platform.calendars.calendars();
      show((close) => <CalendarChoices all={all} close={close} />);
      return;
    }
    const account = googleCalendar(platform, device);
    // Its calendars can't be listed offline, but it can still be disconnected.
    const all = account ? await account.calendars().catch(() => []) : [];
    show((close) => <GoogleChoices all={all} close={close} />);
  })();

/** Asks for the calendars, or says where to allow them after a no. On computers, offers Google Calendar. */
export const ConnectCalendars = ({ permission, allow, source }: { permission: NotificationPermission | null; allow: () => void; source: EventSource }) =>
  permission === 'prompt' || permission === 'denied' ? (
    <div className="flex items-center gap-3 rounded-card bg-card px-5 py-4">
      <p className="min-w-0 flex-1 text-on-surface-variant">
        {source === 'google'
          ? permission === 'prompt' ? 'See the events from your Google Calendar here.' : "This copy of Onespace has no Google client ID, so it can't connect to Google Calendar."
          : permission === 'prompt' ? "See the events from this phone's calendars, Google's included." : "Calendar access is turned off for Onespace in this phone's settings."}
      </p>
      {permission === 'prompt' && <Button kind="soft" onClick={allow}>Connect</Button>}
    </div>
  ) : null;
