import { useState, type ReactNode } from 'react';
import { isPast, landsOn } from '../../data/countdowns';
import { addDays, daysBetween, formatDateLong, relativeTime, startOfDay } from '../../data/dates';
import type { Countdown, Page } from '../../data/model';
import { isContainer, tintOf, titleOf } from '../../data/pages';
import { sectionsFor } from '../../data/reminders';
import { decodeToday, encodeToday, greeting, summaryLine, TODAY_SECTIONS, type TodaySection, type TodaySlot } from '../../data/today';
import { dueTask, dueText } from '../../data/upkeep';
import { addEvent, ConnectCalendars, EventRow, useDeviceEvents } from '../calendar/deviceEvents';
import { create } from '../commands';
import { countdownMenu, newCountdown } from '../countdowns/CountdownsView';
import { handwrite, menuFor, newNote } from '../notes/pageMenus';
import { PageTile } from '../notes/pickers';
import { newProject } from '../projects/ProjectsView';
import { ReminderRow } from '../reminders/reminderParts';
import { go, hrefFor, type View } from '../router';
import { useData, useNow, useSession } from '../session';
import { contextMenu, report, show } from '../ui/host';
import { Icon, type IconName } from '../ui/Icon';
import { Button, Drawer, IconButton } from '../ui/overlays';
import { accent, Bar, Section, TextInput, Tile } from '../ui/parts';
import { newRepair, TaskRow } from '../upkeep/UpkeepView';
import { WeatherCard } from './WeatherCard';

/** These get the whole width where other sections sit side by side: their cards spread out by themselves. */
const FULL: readonly TodaySection[] = ['WEATHER', 'QUICK_ACTIONS', 'COUNTDOWNS', 'RECENT_NOTES'];
/** A list whose rows are each a card of their own. */
const CARDS = 'space-y-2 [&>li]:rounded-card [&>li]:bg-card [&>li]:px-4 [&>li]:py-3 [&>li]:hover:bg-card-hover';

const More = ({ to, children }: { to: View; children: string }) => (
  <a href={hrefFor(to)} className="-mr-2 inline-flex min-h-9 shrink-0 items-center gap-0.5 rounded-full pr-1.5 pl-3 text-sm font-semibold text-primary hover:bg-primary/10">
    {children}
    <Icon name="right" size={16} />
  </a>
);

const MoreBelow = ({ to, count }: { to: View; count: number }) => (
  <a href={hrefFor(to)} className="mt-1 inline-block rounded-full px-3 py-1.5 text-sm font-semibold text-primary hover:bg-primary/10">{`+${count} more`}</a>
);

/** One line in a card that says how things stand, and leads to the rest. */
const Notice = ({ to, icon, color, title, detail }: { to: View; icon: IconName; color: string; title: string; detail?: string }) => (
  <a href={hrefFor(to)} className="flex items-center gap-3.5 rounded-card bg-card px-4 py-3.5 hover:bg-card-hover">
    <Tile>
      <span style={{ color }}>
        <Icon name={icon} size={22} />
      </span>
    </Tile>
    <span className="min-w-0 flex-1">
      <span className="block font-semibold">{title}</span>
      {detail && <span className="block text-sm text-on-surface-variant">{detail}</span>}
    </span>
  </a>
);

const QuickTile = ({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) => (
  <button type="button" onClick={onClick} className="flex min-w-0 flex-col items-center gap-1 rounded-2xl bg-card px-1 py-3 hover:bg-card-hover">
    <Icon name={icon} size={24} className="text-primary" />
    <span className="max-w-full truncate text-xs font-semibold">{label}</span>
  </button>
);

function CountdownTile({ countdown: c, days }: { countdown: Countdown; days: number }) {
  const session = useSession();
  return (
    <a href={hrefFor('countdowns', c.id)} onContextMenu={contextMenu(() => countdownMenu(session, c))} className="flex min-w-0 items-center gap-2.5 rounded-card bg-card px-3 py-2.5 hover:bg-card-hover">
      <Tile size={36}>{c.emoji || <Icon name="hourglass" size={18} />}</Tile>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{c.title || 'Untitled'}</span>
        <span className="block truncate text-[13px] text-on-surface-variant">{days <= 0 ? 'Today' : days === 1 ? 'Tomorrow' : `${days} days`}</span>
      </span>
    </a>
  );
}

/** Notes as small cards: a row to slide on phones, side by side where there's room. Pinned ones wear their color. */
function NoteCards({ pages, pinned = false }: { pages: Page[]; pinned?: boolean }) {
  const session = useSession();
  const now = useNow();
  return (
    <div className="-mx-4 flex gap-3 overflow-x-auto px-4 [scrollbar-width:none] @2xl:mx-0 @2xl:flex-wrap @2xl:px-0">
      {pages.map((p) => (
        <a
          key={p.id} href={hrefFor('notes', p.id)} onContextMenu={contextMenu(() => menuFor(session, p))}
          className={`flex h-[120px] w-[156px] shrink-0 flex-col rounded-[20px] p-3.5 ${pinned ? 'hover:brightness-95' : 'bg-card hover:bg-card-hover'}`}
          style={pinned ? { background: `color-mix(in srgb, ${accent(tintOf(p))} 16%, var(--color-surface))` } : undefined}
        >
          <span className="flex items-start justify-between">
            <PageTile page={p} size={34} />
            {pinned && <Icon name="pin" size={16} className="text-primary" />}
          </span>
          <span className="flex-1" />
          <span className="line-clamp-2 text-sm leading-[18px] font-semibold [overflow-wrap:anywhere]">{titleOf(p)}</span>
          <span className="truncate text-xs text-on-surface-variant">{relativeTime(p.updatedAt, now)}</span>
        </a>
      ))}
    </div>
  );
}

/** The day at a glance, laid out as in 1.39.2. Each section can be hidden or moved. */
export function TodayView() {
  const session = useSession();
  const { settings } = session;
  const data = useData();
  const now = useNow();
  const today = startOfDay(now);
  // Settings aren't watched, so a change made here draws the view again.
  const [, redraw] = useState(0);
  const changed = () => redraw((n) => n + 1);
  const schedule = useDeviceEvents(today, addDays(today, 1));
  const slots = decodeToday(settings.get('today_layout')).filter((s) => s.visible);

  const events = schedule.events.filter((e) => e.allDay || e.end > now);
  const reminders = sectionsFor(data, 'today', now).flatMap((s) => s.items);
  const countdowns = data.countdowns.filter((c) => !isPast(c, now)).map((c) => ({ c, at: landsOn(c, now) })).sort((a, b) => a.at - b.at).map(({ c, at }) => ({ c, days: daysBetween(now, at) }));
  const tasks = data.upkeep_tasks.map((t) => dueTask(t, data.assets.find((a) => a.id === t.assetId) ?? null, now)).sort((a, b) => a.due - b.due);
  const dueTasks = tasks.filter((t) => t.status !== 'LATER');
  const first = countdowns[0];
  const summary = summaryLine({
    events: events.filter((e) => !e.allDay).length, reminders: reminders.length, upkeep: dueTasks, next: first ? { title: first.c.title || 'Untitled', days: first.days } : null,
  });
  const customize = () => show((close) => <Customize close={close} onChange={changed} />);

  const render = (section: TodaySection): ReactNode => {
    switch (section) {
      case 'WEATHER':
        return <WeatherCard onChange={changed} />;
      case 'QUICK_ACTIONS':
        return (
          <div className="grid grid-cols-4 gap-2 @2xl:grid-cols-7">
            <QuickTile icon="note" label="New note" onClick={() => newNote(session)} />
            <QuickTile icon="pen" label="Handwrite" onClick={() => handwrite(session)} />
            <QuickTile icon="bell" label="Reminder" onClick={() => create(session, 'today')} />
            <QuickTile icon="hourglass" label="Countdown" onClick={() => newCountdown()} />
            <QuickTile icon="wrench" label="Repair" onClick={newRepair} />
            <QuickTile icon="hammer" label="Project" onClick={newProject} />
            <QuickTile icon="calendar" label="Event" onClick={() => addEvent(session, today)} />
          </div>
        );
      case 'SCHEDULE':
        if (schedule.source === null || schedule.permission === null) return null;
        return (
          <Section title="Today's schedule" action={<More to="calendar">Calendar</More>}>
            <ConnectCalendars {...schedule} />
            {schedule.permission === 'granted' && events.length === 0 && <Notice to="calendar" icon="calendar" color={accent(4)} title="Nothing else on the calendar today" />}
            {events.length > 0 && (
              <ul className={CARDS}>
                {events.slice(0, 5).map((e) => (
                  <EventRow key={`${e.id} ${e.begin}`} event={e} />
                ))}
              </ul>
            )}
            {events.length > 5 && <MoreBelow to="calendar" count={events.length - 5} />}
          </Section>
        );
      case 'REMINDERS':
        return (
          <Section title="Reminders" action={<More to="reminders">All</More>}>
            {reminders.length === 0 ? (
              <Notice to="reminders" icon="check" color={accent(3)} title="Nothing due today" />
            ) : (
              <ul className="rounded-card bg-card p-1.5">
                {reminders.slice(0, 6).map((r) => (
                  <ReminderRow key={r.id} reminder={r} where={r.projectId !== null} />
                ))}
              </ul>
            )}
            {reminders.length > 6 && <MoreBelow to="reminders" count={reminders.length - 6} />}
          </Section>
        );
      case 'COUNTDOWNS':
        return (
          <Section title="Coming up" action={<More to="countdowns">All</More>}>
            {countdowns.length === 0 ? (
              <Notice to="countdowns" icon="hourglass" color={accent(0)} title="Add something to look forward to" detail="Birthdays, trips and big days." />
            ) : (
              <div className="grid grid-cols-2 gap-2.5 @2xl:grid-cols-3 @4xl:grid-cols-4">
                {countdowns.slice(0, 8).map(({ c, days }) => (
                  <CountdownTile key={c.id} countdown={c} days={days} />
                ))}
              </div>
            )}
          </Section>
        );
      case 'UPKEEP': {
        const next = tasks[0];
        return (
          <Section title="Upkeep" action={<More to="upkeep">All</More>}>
            {dueTasks.length === 0 ? (
              <Notice
                to="upkeep" icon="check" color={accent(3)} title="All caught up"
                detail={next ? `Next: ${next.task.title}, ${dueText(next).replace(/^D/, 'd')}` : 'Add recurring chores and Onespace will remind you.'}
              />
            ) : (
              <ul className={CARDS}>
                {dueTasks.slice(0, 4).map((t) => (
                  <TaskRow key={t.task.id} due={t} where />
                ))}
              </ul>
            )}
            {dueTasks.length > 4 && <MoreBelow to="upkeep" count={dueTasks.length - 4} />}
          </Section>
        );
      }
      case 'PINNED_NOTES': {
        const pinned = data.pages.filter((p) => p.isFavorite && p.trashedAt === null).sort((a, b) => titleOf(a).localeCompare(titleOf(b)));
        return (
          <Section title="Pinned notes" action={<More to="notes">Notes</More>}>
            {pinned.length > 0 ? <NoteCards pages={pinned} pinned /> : <Notice to="notes" icon="pin" color="var(--color-primary)" title="Keep your go-to notes here" detail="Add a note to your favorites and it shows here." />}
          </Section>
        );
      }
      case 'RECENT_NOTES': {
        const recent = data.pages.filter((p) => !isContainer(p) && p.trashedAt === null).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 8);
        return recent.length > 0 && <Section title="Recent notes" action={<More to="notes">Notes</More>}><NoteCards pages={recent} /></Section>;
      }
    }
  };

  // Weather can sit above the greeting. Everything else comes after it.
  const weatherFirst = slots[0]?.section === 'WEATHER';
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <Bar title="Today" searchBox>
        <IconButton icon="settings" label="Customize Today" onClick={customize} />
        <IconButton icon="gear" label="Settings" onClick={() => go('settings')} />
      </Bar>
      <div className="scroll min-h-0 flex-1">
        <div className="mx-auto max-w-[1160px] px-4 pt-1 pb-12 md:px-6">
          <div className="@container">
            <div className={`grid items-center gap-4 ${weatherFirst ? '@3xl:grid-cols-2 @3xl:gap-8' : ''}`}>
              {weatherFirst && render('WEATHER')}
              <div className="px-1">
                <p className="text-sm font-semibold tracking-[0.1px] text-primary uppercase">{formatDateLong(now)}</p>
                <h1 className="text-[36px] leading-[44px] font-semibold tracking-[-0.5px] text-balance">{greeting(now, settings.get('user_name') ?? '')}</h1>
                <p className="mt-1 text-on-surface-variant">{summary}</p>
              </div>
            </div>
            <div className="mt-4 grid items-start gap-x-6 gap-y-5 @3xl:grid-flow-dense @3xl:grid-cols-2">
              {slots.slice(weatherFirst ? 1 : 0).map((s) => {
                const content = render(s.section);
                return content ? <div key={s.section} className={`min-w-0 ${FULL.includes(s.section) ? 'col-span-full' : ''}`}>{content}</div> : null;
              })}
            </div>
            <div className="mt-8 flex justify-center">
              <button type="button" onClick={customize} className="inline-flex min-h-10 items-center gap-2 rounded-full border border-outline px-6 text-sm font-semibold text-primary hover:bg-primary/10">
                <Icon name="settings" size={18} />
                Customize Today
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Customize({ close, onChange }: { close: () => void; onChange: () => void }) {
  const { settings, platform } = useSession();
  const [name, setName] = useState(settings.get('user_name') ?? '');
  const [slots, setSlots] = useState(() => decodeToday(settings.get('today_layout')));
  const save = (next: TodaySlot[]) => {
    setSlots(next);
    settings.set('today_layout', encodeToday(next)).then(onChange, report);
  };
  // This system may not have calendars to show.
  const shown = slots.filter((s) => s.section !== 'SCHEDULE' || platform.calendars || platform.cloud);
  const move = (slot: TodaySlot, by: -1 | 1) => {
    const other = shown[shown.indexOf(slot) + by];
    if (other) save(slots.map((s) => (s === slot ? other : s === other ? slot : s)));
  };
  return (
    <Drawer title="Today" onClose={close} actions={<Button kind="filled" onClick={close}>Done</Button>}>
      <div className="space-y-5">
        <TextInput
          label="Your name, for the greeting" value={name}
          onChange={(next) => {
            setName(next);
            settings.set('user_name', next).then(onChange, report);
          }}
        />
        <ul className="-mx-2 space-y-1">
          {shown.map((s, i) => {
            const [label, detail] = TODAY_SECTIONS[s.section];
            return (
              <li key={s.section} className="flex items-center gap-1 rounded-2xl px-2 py-1">
                <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3">
                  <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={s.visible} onChange={(e) => save(slots.map((x) => (x === s ? { ...s, visible: e.target.checked } : x)))} />
                  <span className="min-w-0">
                    <span className="block font-medium">{label}</span>
                    <span className="block truncate text-sm text-on-surface-variant">{detail}</span>
                  </span>
                </label>
                <IconButton icon="up" label={`Move ${label} up`} disabled={i === 0} onClick={() => move(s, -1)} />
                <IconButton icon="arrowDown" label={`Move ${label} down`} disabled={i === shown.length - 1} onClick={() => move(s, 1)} />
              </li>
            );
          })}
        </ul>
      </div>
    </Drawer>
  );
}
