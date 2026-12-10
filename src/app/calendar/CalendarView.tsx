import { useMemo } from 'react';
import { occursOn } from '../../data/calendars';
import { occurrences } from '../../data/countdowns';
import { addDays, addMonths, dayOf, daysBetween, formatDay, formatMonth, formatTime, fromDateInput, gridStart, startOfDay, toDateInput } from '../../data/dates';
import type { Countdown, Project, Reminder } from '../../data/model';
import { projectTitle } from '../../data/projects';
import type { Snapshot } from '../../data/store';
import type { DeviceEvent } from '../../platform';
import { dueTask, type DueTask } from '../../data/upkeep';
import { CountdownCard, newCountdown } from '../countdowns/CountdownsView';
import { useLayout } from '../layout';
import { newReminder, ReminderRow } from '../reminders/reminderParts';
import { go, hrefFor } from '../router';
import { useData, useNow, useSession } from '../session';
import { contextMenu, menuButton, type MenuEntry } from '../ui/host';
import { Button, IconButton } from '../ui/overlays';
import { accent, Bar, Body, Empty, rowClass, Section, Tile } from '../ui/parts';
import { STATUS_COLORS, TaskRow } from '../upkeep/UpkeepView';
import { chooseCalendars, ConnectCalendars, EventRow, newEvent, useDeviceEvents } from './deviceEvents';

interface Day {
  events: DeviceEvent[];
  reminders: Reminder[];
  countdowns: Countdown[];
  projects: Project[];
  upkeep: DueTask[];
}
const NOTHING: Day = { events: [], reminders: [], countdowns: [], projects: [], upkeep: [] };

/** What falls on each day of a stretch: the phone's events, dated to-dos, countdowns, project targets and upkeep. */
function daysFrom(data: Snapshot, events: readonly DeviceEvent[], from: number, to: number, now: number): Map<number, Day> {
  const days = new Map<number, Day>();
  const on = (at: number): Day => {
    const key = startOfDay(at);
    const day = days.get(key) ?? { events: [], reminders: [], countdowns: [], projects: [], upkeep: [] };
    days.set(key, day);
    return day;
  };
  const inside = (at: number | null): at is number => at !== null && at >= from && at < to;
  if (events.length > 0) for (let at = from; at < to; at = addDays(at, 1)) events.filter((e) => occursOn(e, at)).forEach((e) => on(at).events.push(e));
  for (const r of data.reminders) if (r.parentId === null && inside(r.dueAt)) on(r.dueAt).reminders.push(r);
  for (const c of data.countdowns) for (const at of occurrences(c, from, to)) on(at).countdowns.push(c);
  for (const p of data.projects) if (p.status !== 'DONE' && inside(p.targetDate)) on(p.targetDate).projects.push(p);
  for (const t of data.upkeep_tasks) {
    const due = dueTask(t, data.assets.find((a) => a.id === t.assetId) ?? null, now);
    if (inside(due.due)) on(due.due).upkeep.push(due);
  }
  // Whole-day things first, then by time.
  for (const day of days.values()) day.reminders.sort((a, b) => Number(a.hasTime) - Number(b.hasTime) || a.dueAt! - b.dueAt!);
  return days;
}

interface Entry {
  key: string;
  text: string;
  color: string;
  done?: boolean;
}

const entriesFor = (day: Day, data: Snapshot): Entry[] => [
  ...day.events.map((e) => ({ key: `${e.id} ${e.begin}`, text: e.allDay ? e.title : `${formatTime(e.begin)} ${e.title}`, color: e.color })),
  ...day.countdowns.map((c) => ({ key: c.id, text: `${c.emoji} ${c.title}`, color: accent(c.colorIndex) })),
  ...day.projects.map((p) => ({ key: p.id, text: `${p.emoji} ${projectTitle(p)}`, color: accent(p.colorIndex) })),
  ...day.upkeep.map((u) => ({ key: u.task.id, text: u.task.title, color: STATUS_COLORS[u.status] })),
  ...day.reminders.map((r) => ({
    key: r.id, text: r.hasTime ? `${formatTime(r.dueAt!)} ${r.title}` : r.title, done: r.completedAt !== null,
    color: accent(data.reminder_lists.find((l) => l.id === r.listId)?.colorIndex ?? data.projects.find((p) => p.id === r.projectId)?.colorIndex ?? 7),
  })),
];

/** The day a calendar address points at, or today. */
export const dayFrom = (id: string | null): number => fromDateInput(id ?? '') ?? startOfDay(Date.now());
const select = (day: number) => go('calendar', toDateInput(day));

const weekdayNames = (length: 'short' | 'narrow') =>
  Array.from({ length: 7 }, (_, i) => new Date(gridStart(dayOf(2026, 1, 1)) + i * 86_400_000 + 43_200_000).toLocaleDateString(undefined, { weekday: length }));

export function CalendarView({ id }: { id: string | null }) {
  const session = useSession();
  const data = useData();
  const now = useNow();
  const today = startOfDay(now);
  const { size, twoPane } = useLayout();
  const day = dayFrom(id);
  const month = dayOf(new Date(day).getFullYear(), new Date(day).getMonth() + 1, 1);
  const start = gridStart(month);
  // As many weeks as the month touches, so short months don't end in a row of other days.
  const weeks = Math.ceil(daysBetween(start, addMonths(month, 1)) / 7);
  const phone = useDeviceEvents(start, addDays(start, weeks * 7));
  const days = useMemo(() => daysFrom(data, phone.events, start, addDays(start, weeks * 7), now), [data, phone.events, start, weeks, now]);
  const compact = size === 'phone' || !twoPane;

  const addMenu = (on: number) => (): MenuEntry[] => [
    phone.source === 'device' && phone.permission === 'granted' && { label: 'New event', icon: 'calendar', onSelect: () => newEvent(session, on) },
    { label: 'New reminder', icon: 'bell', onSelect: () => newReminder(session, { dueAt: on }, `Reminder for ${formatDay(on)}`) },
    { label: 'New countdown', icon: 'hourglass', onSelect: () => newCountdown(on) },
  ];

  const grid = (
    // On big windows the month stays a phone-like size instead of filling the screen: days no taller than 7.5rem, the month no wider than 70rem.
    <div className={`flex flex-col ${compact ? '' : 'mx-auto min-h-0 w-full max-w-[70rem] flex-1 px-3 pb-4'}`}>
      <div className="grid grid-cols-7 text-center text-sm text-on-surface-variant" aria-hidden>
        {weekdayNames(compact ? 'narrow' : 'short').map((name, i) => (
          <span key={i} className="pb-2">
            {name}
          </span>
        ))}
      </div>
      <div
        role="grid" aria-label={formatMonth(month)} className={`grid grid-cols-7 ${compact ? 'gap-y-1' : 'min-h-0 flex-1 gap-1'}`}
        style={compact ? undefined : { gridTemplateRows: `repeat(${weeks}, minmax(0, 1fr))`, maxHeight: `calc(${weeks} * 7.5rem)` }}
        onKeyDown={(event) => {
          const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
          if (step === undefined && event.key !== 'PageUp' && event.key !== 'PageDown') return;
          event.preventDefault();
          select(step === undefined ? addMonths(day, event.key === 'PageUp' ? -1 : 1) : addDays(day, step));
          requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-day][tabindex="0"]')?.focus());
        }}
      >
        {Array.from({ length: weeks * 7 }, (_, i) => {
          const at = addDays(start, i);
          const entries = entriesFor(days.get(at) ?? NOTHING, data);
          const chosen = at === day;
          const number = new Date(at).getDate();
          const faded = new Date(at).getMonth() !== new Date(month).getMonth();
          return (
            <button
              key={at} type="button" data-day role="gridcell" tabIndex={chosen ? 0 : -1} aria-selected={chosen} aria-current={at === today ? 'date' : undefined}
              aria-label={`${formatDay(at)}, ${entries.length === 0 ? 'nothing' : entries.length === 1 ? '1 thing' : `${entries.length} things`}`}
              onClick={() => select(at)} onDoubleClick={() => newReminder(session, { dueAt: at }, `Reminder for ${formatDay(at)}`)} onContextMenu={contextMenu(addMenu(at))}
              className={compact ? 'flex h-12 flex-col items-center rounded-2xl' : `flex min-w-0 flex-col items-stretch gap-0.5 overflow-hidden rounded-2xl p-1.5 text-left ${chosen ? 'bg-primary-soft' : 'bg-card hover:bg-card-hover'}`}
            >
              <span
                className={`grid size-8 shrink-0 place-items-center rounded-full ${at === today ? 'bg-primary font-semibold text-on-primary' : compact && chosen ? 'bg-primary-soft font-semibold' : ''} ${faded && at !== today ? 'text-on-surface-variant/60' : ''}`}
              >
                {number}
              </span>
              {compact ? (
                <span className="mt-1 flex h-1.5 gap-0.5">
                  {entries.slice(0, 3).map((e) => (
                    <span key={e.key} className="size-1.5 rounded-full" style={{ background: e.color }} />
                  ))}
                </span>
              ) : (
                <>
                  {entries.slice(0, entries.length > 3 ? 2 : 3).map((e) => (
                    <span key={e.key} className={`flex items-center gap-1.5 px-1 text-[13px] leading-5 ${e.done ? 'text-on-surface-variant line-through' : ''}`}>
                      <span className="size-1.5 shrink-0 rounded-full" style={{ background: e.color }} />
                      <span className="truncate">{e.text}</span>
                    </span>
                  ))}
                  {entries.length > 3 && <span className="px-1 text-[13px] text-on-surface-variant">{entries.length - 2} more</span>}
                </>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );

  const bar = (
    <Bar title={size === 'phone' ? new Date(month).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) : formatMonth(month)}>
      {day !== today && (
        <button type="button" onClick={() => select(today)} className="min-h-9 rounded-full px-3.5 text-sm font-semibold text-primary hover:bg-primary/10">
          Today
        </button>
      )}
      {phone.permission === 'granted' && <IconButton icon="settings" label={phone.source === 'google' ? 'Google Calendar' : 'Calendars on this phone'} onClick={() => chooseCalendars(session)} />}
      <IconButton icon="back" label="Previous month" onClick={() => select(addMonths(day, -1))} />
      <IconButton icon="right" label="Next month" onClick={() => select(addMonths(day, 1))} />
      <IconButton icon="plus" label="Add" onClick={menuButton(addMenu(day))} />
    </Bar>
  );
  const agenda = (
    <>
      <ConnectCalendars {...phone} />
      <Agenda day={day} today={today} content={days.get(day) ?? NOTHING} />
    </>
  );

  if (compact) {
    return (
      <div className="flex min-w-0 flex-1 flex-col">
        {bar}
        <Body narrow>
          {grid}
          {agenda}
        </Body>
      </div>
    );
  }
  return (
    <>
      <div className="flex min-w-0 flex-1 flex-col">
        {bar}
        {grid}
      </div>
      <div className="my-2 mr-2 flex w-[clamp(18rem,30%,24rem)] shrink-0 sheet flex-col overflow-hidden rounded-card border border-line bg-surface">
        <Bar inner title={day === today ? 'Today' : formatDay(day)} />
        <Body narrow>{agenda}</Body>
      </div>
    </>
  );
}

function Agenda({ day, today, content }: { day: number; today: number; content: Day }) {
  const session = useSession();
  const { twoPane } = useLayout();
  const { events, reminders, countdowns, projects, upkeep } = content;
  const label = day === today ? 'Today' : formatDay(day);
  if (events.length + reminders.length + countdowns.length + projects.length + upkeep.length === 0) {
    return (
      <Empty icon="calendar" title={`${label} is open`} action={<Button kind="soft" onClick={() => newReminder(session, { dueAt: day }, `Reminder for ${formatDay(day)}`)}>Add a reminder</Button>} />
    );
  }
  return (
    <>
      {!twoPane && <h2 className="text-lg font-semibold">{label}</h2>}
      {events.length > 0 && (
        <Section title="Events" count={events.length}>
          <ul className="-mx-3">
            {events.map((e) => (
              <EventRow key={`${e.id} ${e.begin}`} event={e} />
            ))}
          </ul>
        </Section>
      )}
      {reminders.length > 0 && (
        <Section title="Reminders" count={reminders.length}>
          <ul className="-mx-3">
            {reminders.map((r) => (
              <ReminderRow key={r.id} reminder={r} />
            ))}
          </ul>
        </Section>
      )}
      {upkeep.length > 0 && (
        <Section title="Upkeep due" count={upkeep.length}>
          <ul className="-mx-3">
            {upkeep.map((u) => (
              <TaskRow key={u.task.id} due={u} where />
            ))}
          </ul>
        </Section>
      )}
      {projects.length > 0 && (
        <Section title="Projects to finish" count={projects.length}>
          <div className="-mx-2">
            {projects.map((p) => (
              <a key={p.id} href={hrefFor('projects', p.id)} className={rowClass()}>
                <Tile>{p.emoji}</Tile>
                <span className="min-w-0 flex-1 truncate font-medium">{projectTitle(p)}</span>
              </a>
            ))}
          </div>
        </Section>
      )}
      {countdowns.length > 0 && (
        <Section title="Countdowns" count={countdowns.length}>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
            {countdowns.map((c) => (
              <CountdownCard key={c.id} countdown={c} />
            ))}
          </div>
        </Section>
      )}
    </>
  );
}
