import { useState, type ReactNode } from 'react';
import { isPast, landsOn } from '../../data/countdowns';
import { addDays, formatDay, startOfDay } from '../../data/dates';
import { isContainer, titleOf } from '../../data/pages';
import { sectionsFor } from '../../data/reminders';
import { decodeToday, encodeToday, greeting, TODAY_SECTIONS, type TodaySection, type TodaySlot } from '../../data/today';
import { dueTask } from '../../data/upkeep';
import { ConnectCalendars, EventRow, useDeviceEvents } from '../calendar/deviceEvents';
import { create } from '../commands';
import { CountdownCard } from '../countdowns/CountdownsView';
import { menuFor } from '../notes/pageMenus';
import { PageTile } from '../notes/pickers';
import { ReminderRow } from '../reminders/reminderParts';
import { useLayout } from '../layout';
import { go, hrefFor, VIEWS, type View } from '../router';
import { useData, useNow, useSession } from '../session';
import { contextMenu, report, show } from '../ui/host';
import { Icon } from '../ui/Icon';
import { Button, Drawer, IconButton } from '../ui/overlays';
import { Bar, Body, Section, TextButton, TextInput } from '../ui/parts';
import { TaskRow } from '../upkeep/UpkeepView';
import { WeatherCard } from './WeatherCard';
import type { Page } from '../../data/model';

const QUICK: View[] = ['notes', 'todo', 'countdowns', 'projects', 'upkeep'];

const PageCards = ({ pages }: { pages: Page[] }) => {
  const session = useSession();
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-2">
      {pages.map((p) => (
        <a key={p.id} href={hrefFor('notes', p.id)} onContextMenu={contextMenu(() => menuFor(session, p))} className="flex items-center gap-3 rounded-card bg-card px-4 py-3 hover:bg-card-hover">
          <PageTile page={p} />
          <span className="min-w-0 flex-1 truncate font-medium">{titleOf(p)}</span>
        </a>
      ))}
    </div>
  );
};

/** The day at a glance. Each section can be hidden or moved. */
export function TodayView() {
  const session = useSession();
  const { settings } = session;
  const data = useData();
  const now = useNow();
  const { nav } = useLayout();
  const today = startOfDay(now);
  // Settings aren't watched, so a change made here draws the view again.
  const [, redraw] = useState(0);
  const changed = () => redraw((n) => n + 1);
  const schedule = useDeviceEvents(today, addDays(today, 1));
  const slots = decodeToday(settings.get('today_layout')).filter((s) => s.visible);

  const all = (view: View) => <TextButton onClick={() => go(view)}>Show all</TextButton>;
  const render = (section: TodaySection): ReactNode => {
    switch (section) {
      case 'WEATHER':
        return <WeatherCard onChange={changed} />;
      case 'QUICK_ACTIONS':
        return (
          <div className="flex flex-wrap gap-2">
            {QUICK.map((view) => (
              <button key={view} type="button" onClick={() => create(session, view)} className="flex min-h-11 items-center gap-2 rounded-full bg-card pr-4 pl-3.5 font-medium hover:bg-card-hover">
                <Icon name={VIEWS[view].icon} size={18} className="text-on-surface-variant" />
                {VIEWS[view].create}
              </button>
            ))}
          </div>
        );
      case 'PINNED_NOTES': {
        const pinned = data.pages.filter((p) => p.isFavorite && p.trashedAt === null).sort((a, b) => titleOf(a).localeCompare(titleOf(b)));
        return pinned.length > 0 && <Section title="Pinned notes" count={pinned.length}><PageCards pages={pinned} /></Section>;
      }
      case 'SCHEDULE': {
        if (schedule.source === null || schedule.permission === null) return null;
        const left = schedule.events.filter((e) => e.allDay || e.end > now);
        return (
          <Section title="Today's schedule" count={schedule.permission === 'granted' ? left.length : undefined} action={all('calendar')}>
            <ConnectCalendars {...schedule} />
            {schedule.permission === 'granted' && left.length === 0 && <p className="text-on-surface-variant">Nothing more on your calendars today.</p>}
            <ul className="-mx-3">
              {left.slice(0, 5).map((e) => (
                <EventRow key={`${e.id} ${e.begin}`} event={e} />
              ))}
            </ul>
            {left.length > 5 && <TextButton onClick={() => go('calendar')}>{`${left.length - 5} more`}</TextButton>}
          </Section>
        );
      }
      case 'REMINDERS': {
        const due = sectionsFor(data, 'today', now).flatMap((s) => s.items);
        return (
          <Section title="Reminders" count={due.length} action={all('reminders')}>
            {due.length === 0 && <p className="text-on-surface-variant">Nothing is due today.</p>}
            <ul className="-mx-3">
              {due.slice(0, 6).map((r) => (
                <ReminderRow key={r.id} reminder={r} where />
              ))}
            </ul>
            {due.length > 6 && <TextButton onClick={() => go('todo', 'today')}>{`${due.length - 6} more`}</TextButton>}
          </Section>
        );
      }
      case 'COUNTDOWNS': {
        const next = data.countdowns.filter((c) => !isPast(c, now)).sort((a, b) => Number(b.pinned) - Number(a.pinned) || landsOn(a, now) - landsOn(b, now));
        return (
          next.length > 0 && (
            <Section title="Coming up" count={next.length} action={all('countdowns')}>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
                {next.slice(0, 8).map((c) => (
                  <CountdownCard key={c.id} countdown={c} />
                ))}
              </div>
            </Section>
          )
        );
      }
      case 'UPKEEP': {
        const due = data.upkeep_tasks.map((t) => dueTask(t, data.assets.find((a) => a.id === t.assetId) ?? null, now)).filter((t) => t.status !== 'LATER').sort((a, b) => a.due - b.due);
        return (
          due.length > 0 && (
            <Section title="Upkeep" count={due.length} action={all('upkeep')}>
              <ul className="-mx-3">
                {due.slice(0, 4).map((t) => (
                  <TaskRow key={t.task.id} due={t} where />
                ))}
              </ul>
            </Section>
          )
        );
      }
      case 'RECENT_NOTES': {
        const recent = data.pages.filter((p) => !isContainer(p) && p.trashedAt === null).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 8);
        return recent.length > 0 && <Section title="Recent notes" action={all('notes')}><PageCards pages={recent} /></Section>;
      }
    }
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <Bar title="Today" searchBox>
        <IconButton icon="settings" label="Change what Today shows" onClick={() => show((close) => <Customize close={close} onChange={changed} />)} />
        {nav === 'tabs' && <IconButton icon="gear" label="Settings" onClick={() => go('settings')} />}
      </Bar>
      <Body>
        <div>
          <p className="text-sm font-semibold tracking-[0.1px] text-primary uppercase">{formatDay(now)}</p>
          <h1 className="text-[36px] leading-[44px] font-semibold tracking-[-0.5px] text-balance">{greeting(now, settings.get('user_name') ?? '')}</h1>
        </div>
        {slots.map((s) => {
          const content = render(s.section);
          return content ? <div key={s.section}>{content}</div> : null;
        })}
      </Body>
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
