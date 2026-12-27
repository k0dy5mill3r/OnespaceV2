import { useState } from 'react';
import { ALERT_CHOICES, isPast, landsOn, nearBar, nearnessOf, remaining, REPEAT_LABELS, waited } from '../../data/countdowns';
import { addDays, atMinutes, daysBetween, formatDate, formatDateLong, formatTime, formatWeekdayShort, minutesOf, startOfDay } from '../../data/dates';
import { SUGGESTION_CATEGORIES, upcomingHolidays, type Holiday, type SuggestionCategory } from '../../data/holidays';
import { newId, type Countdown, type Repeat } from '../../data/model';
import { isUS } from '../../data/region';
import { remove, update, upsert } from '../../data/store';
import { askForAlerts } from '../alerts';
import { useLayout } from '../layout';
import { go, hrefFor } from '../router';
import { useAutoForm, useData, useNow, useSession, type Session } from '../session';
import { contextMenu, menuButton, report, run, show, toast, type MenuEntry } from '../ui/host';
import { Icon } from '../ui/Icon';
import { Button, Drawer, IconButton } from '../ui/overlays';
import { accent, Bar, Body, ColorInput, DateInput, EmojiInput, Empty, Form, NearCard, Pair, Panes, Pill, Ring, rowClass, Section, Select, TextArea, TextButton, TextInput, Tile, TimeInput, Toggle } from '../ui/parts';

const draft = (more: Partial<Countdown> = {}): Countdown => ({
  id: newId(), title: '', emoji: '🎉', colorIndex: 0, targetAt: addDays(startOfDay(Date.now()), 7), allDay: true, repeat: 'NONE', notes: '', remindMinutesBefore: 24 * 60,
  pinned: false, createdAt: Date.now(), holiday: null, ...more,
});

const save = async (session: Session, c: Countdown) => {
  await session.store.write([upsert('countdowns', { ...c, title: c.title.trim() })]);
  if (c.remindMinutesBefore !== null) askForAlerts(session);
};

export function countdownMenu({ store }: Session, c: Countdown): MenuEntry[] {
  return [
    { label: 'Open', icon: 'open', onSelect: () => go('countdowns', c.id) },
    { label: c.pinned ? 'Unpin' : 'Pin to the top', icon: 'pin', onSelect: run(() => store.write([update('countdowns', c.id, { pinned: !c.pinned })])) },
    '-',
    {
      label: 'Delete', icon: 'trash', danger: true,
      onSelect: run(async () => {
        await store.write([remove('countdowns', c.id)]);
        toast(`Deleted ${c.title || 'countdown'}`, () => store.write([upsert('countdowns', c)]));
      }),
    },
  ];
}

/** "Today", "12 days", "3 days ago": the number and the word under it. */
function daysLabel(c: Countdown, now: number): [string, string] {
  const days = daysBetween(now, landsOn(c, now));
  if (days === 0) return ['0', c.allDay ? 'today' : isPast(c, now) ? 'passed' : 'today'];
  return [Math.abs(days).toLocaleString(), days < 0 ? (days === -1 ? 'day ago' : 'days ago') : days === 1 ? 'day' : 'days'];
}

/** "Today", "Tomorrow", "12 days", "3 days ago". */
function daysText(c: Countdown, days: number, now: number): string {
  if (days === 0) return c.allDay || !isPast(c, now) ? 'Today' : 'Passed';
  if (days === 1) return 'Tomorrow';
  if (days < 0) return days === -1 ? '1 day ago' : `${(-days).toLocaleString()} days ago`;
  return `${days.toLocaleString()} days`;
}

/** A countdown as one low tile, all the same size: its emoji, title over date and weekday, a pill with the days left, and a thin bar of how near it is. */
export function CountdownCard({ countdown: c, selected = false }: { countdown: Countdown; selected?: boolean }) {
  const session = useSession();
  const now = useNow();
  const day = landsOn(c, now);
  const days = daysBetween(now, day);
  return (
    <NearCard
      href={hrefFor('countdowns', c.id)} selected={selected} onContextMenu={contextMenu(() => countdownMenu(session, c))}
      icon={c.emoji || <Icon name="hourglass" size={20} />} tint={accent(c.colorIndex)} title={c.title || 'Untitled'}
      after={c.pinned && <Icon name="pin" size={13} className="shrink-0 text-on-surface-variant" />}
      line={`${formatDate(day)} · ${formatWeekdayShort(day)}`} pill={daysText(c, days, now)} tone={nearnessOf(Math.max(days, 0))} bar={nearBar(days)}
    />
  );
}

function Fields({ value: c, set, isNew = false }: { value: Countdown; set: (changes: Partial<Countdown>) => void; isNew?: boolean }) {
  return (
    <Form>
      <div className="grid grid-cols-[4rem_1fr] gap-3">
        <EmojiInput value={c.emoji} onChange={(emoji) => set({ emoji })} />
        <TextInput label="Title" value={c.title} autoFocus={isNew} onChange={(title) => set({ title })} />
      </div>
      <Pair>
        {/* Choosing another day means it no longer follows the holiday's date. */}
        <DateInput label="Date" value={c.targetAt} onChange={(day) => day !== null && set({ targetAt: c.allDay ? day : atMinutes(day, minutesOf(c.targetAt)), holiday: null })} />
        <TimeInput label="Time" at={c.targetAt} set={!c.allDay} onChange={(at) => set(at === null ? { allDay: true, targetAt: startOfDay(c.targetAt) } : { allDay: false, targetAt: at })} />
      </Pair>
      <Pair>
        <Select label="Repeat" value={c.repeat} options={Object.entries(REPEAT_LABELS) as [Repeat, string][]} onChange={(repeat) => set({ repeat })} />
        <Select
          label="Alert" value={String(c.remindMinutesBefore ?? '')}
          options={[
            ...ALERT_CHOICES.map(([minutes, text]) => [String(minutes ?? ''), text] as const),
            ...(ALERT_CHOICES.some(([minutes]) => minutes === c.remindMinutesBefore) ? [] : [[String(c.remindMinutesBefore), `${c.remindMinutesBefore} minutes before`] as const]),
          ]}
          onChange={(v) => set({ remindMinutesBefore: v === '' ? null : Number(v) })}
        />
      </Pair>
      <ColorInput value={c.colorIndex} onChange={(colorIndex) => set({ colorIndex })} />
      <Toggle label="Pin to the top" value={c.pinned} onChange={(pinned) => set({ pinned })} />
      <TextArea label="Details" value={c.notes} onChange={(notes) => set({ notes })} />
    </Form>
  );
}

function NewCountdown({ close, initial }: { close: () => void; initial: Countdown }) {
  const session = useSession();
  const [value, setValue] = useState(initial);
  const ready = value.title.trim() !== '';
  const add = run(async () => {
    await save(session, value);
    close();
    go('countdowns', value.id);
  });
  return (
    <Drawer title="New countdown" onClose={close} actions={<><Button onClick={close}>Cancel</Button><Button kind="filled" disabled={!ready} onClick={add}>Add</Button></>}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) add();
        }}
      >
        <Fields value={value} set={(changes) => setValue((v) => ({ ...v, ...changes }))} isNew />
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
      </form>
    </Drawer>
  );
}
export const newCountdown = (day?: number): void => show((close) => <NewCountdown close={close} initial={draft(day === undefined ? {} : { targetAt: day })} />);

function Suggestions({ close }: { close: () => void }) {
  const session = useSession();
  const { countdowns } = useData();
  const today = startOfDay(useNow());
  const [category, setCategory] = useState<SuggestionCategory>('HOLIDAYS');
  const taken = new Set(countdowns.flatMap((c) => (c.holiday ? [c.holiday] : [])));
  const add = (h: Holiday) =>
    save(session, draft({ title: h.name, emoji: h.emoji, colorIndex: h.color, targetAt: h.date, repeat: 'YEARLY', holiday: h.id, notes: h.note })).then(() => toast(`Added ${h.name}`), report);
  return (
    <Drawer title="Days to count down to" onClose={close}>
      <div className="mb-3 flex flex-wrap gap-1.5">
        {(Object.entries(SUGGESTION_CATEGORIES) as [SuggestionCategory, string][]).map(([id, label]) => (
          <button
            key={id} type="button" aria-pressed={id === category} onClick={() => setCategory(id)}
            className={`min-h-9 rounded-full px-3.5 text-sm font-medium ${id === category ? 'bg-primary text-on-primary' : 'bg-card hover:bg-card-hover'}`}
          >
            {label}
          </button>
        ))}
      </div>
      <ul className="-mx-3">
        {upcomingHolidays(today, isUS()).filter((h) => h.category === category).map((h) => (
          <li key={h.id} className={rowClass()}>
            <Tile>{h.emoji}</Tile>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{h.label}</span>
              <span className="block text-sm text-on-surface-variant">
                {formatDate(h.date)}, in {daysBetween(today, h.date)} days
              </span>
            </span>
            {taken.has(h.id) ? <Pill icon="check">Added</Pill> : <IconButton icon="plus" label={`Add ${h.name}`} onClick={() => void add(h)} />}
          </li>
        ))}
      </ul>
    </Drawer>
  );
}
export const openSuggestions = (): void => show((close) => <Suggestions close={close} />);

export function CountdownsView({ id }: { id: string | null }) {
  const session = useSession();
  const { countdowns } = useData();
  const now = useNow();
  const { twoPane } = useLayout();
  const byDate = [...countdowns].sort((a, b) => Number(b.pinned) - Number(a.pinned) || landsOn(a, now) - landsOn(b, now));
  const ahead = byDate.filter((c) => !isPast(c, now));
  const past = byDate.filter((c) => isPast(c, now)).sort((a, b) => b.targetAt - a.targetAt);
  const open = countdowns.find((c) => c.id === id) ?? (twoPane && id === null ? (ahead[0] ?? past[0]) : undefined);
  const grid = (list: Countdown[]) => (
    <div className="grid max-w-[1100px] grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-2 sm:gap-3">
      {list.map((c) => (
        <CountdownCard key={c.id} countdown={c} selected={c === open} />
      ))}
    </div>
  );
  return (
    <Panes
      wideList
      open={id !== null && open !== undefined}
      list={
        <>
          <Bar title="Countdowns">
            <TextButton icon="calendar" onClick={openSuggestions}>Ideas</TextButton>
            <IconButton icon="plus" label="New countdown" onClick={() => newCountdown()} className="ml-2" />
          </Bar>
          <Body>
            {countdowns.length === 0 && (
              <Empty
                icon="hourglass" title="What are you looking forward to?"
                action={<div className="flex flex-wrap justify-center gap-2"><Button kind="filled" onClick={() => newCountdown()}>New countdown</Button><Button kind="soft" onClick={openSuggestions}>See holidays</Button></div>}
              >
                Trips, birthdays, the last day of school. The bar fills as the day gets nearer.
              </Empty>
            )}
            {ahead.length > 0 && <Section title="Coming up" count={ahead.length}>{grid(ahead)}</Section>}
            {past.length > 0 && <Section title="Past" count={past.length} color="var(--color-tile)">{grid(past)}</Section>}
          </Body>
        </>
      }
      detail={
        open ? (
          <>
            <Bar title={open.title || 'Untitled'} onBack={() => go('countdowns')}>
              <IconButton icon="more" label="Countdown actions" onClick={menuButton(() => countdownMenu(session, open).slice(1))} />
            </Bar>
            <Body narrow>
              <CountdownDetail key={open.id} countdown={open} />
            </Body>
          </>
        ) : (
          <Empty icon="hourglass" title="Your countdown shows here" />
        )
      }
    />
  );
}

function CountdownDetail({ countdown }: { countdown: Countdown }) {
  const session = useSession();
  const now = useNow(1000);
  const [value, set] = useAutoForm(countdown, (c) => save(session, c));
  const target = landsOn(value, now);
  const past = isPast(value, now);
  const left = remaining(target, now);
  const here = value.allDay && daysBetween(now, target) === 0;
  const [number, unit] = daysLabel(value, now);
  return (
    <div className="space-y-6">
      <div className="flex flex-col items-center gap-4 pt-2 pb-4 text-center">
        <Ring size={208} width={10} value={past || here ? 1 : waited(value, now)} color={accent(value.colorIndex)}>
          <span className="block text-4xl">{value.emoji}</span>
          <span className="mt-2 block text-5xl font-semibold tracking-tighter">{here ? 'Today' : number}</span>
          {!here && <span className="mt-2 block text-on-surface-variant">{unit}</span>}
        </Ring>
        {!here && !past && (
          <p className="text-lg" role="timer" aria-live="off">
            {left.days > 0 && `${left.days.toLocaleString()} ${left.days === 1 ? 'day' : 'days'} `}
            {left.hours} h {String(left.minutes).padStart(2, '0')} min {String(left.seconds).padStart(2, '0')} s
          </p>
        )}
        <p className="text-on-surface-variant">
          {formatDateLong(target)}
          {!value.allDay && ` at ${formatTime(target)}`}
        </p>
      </div>
      <Fields value={value} set={set} />
    </div>
  );
}
