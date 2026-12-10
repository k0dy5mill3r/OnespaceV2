import type { Platform, ScheduledNotification } from '../platform';
import { landsOn, leadText, nextOccurrence } from './countdowns';
import { addDays, atMinutes, formatDate, formatTime, startOfDay } from './dates';
import { alertAt } from './reminders';
import type { Snapshot, Store } from './store';
import { nextDue } from './upkeep';

/** iOS keeps 64 pending notifications per app. The rest follow at the next change or start. */
const LIMIT = 60;

/** A positive 32-bit number that stays the same for the same alert. */
function alertId(key: string): number {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  return (hash & 0x7fffffff) || 1;
}

/** Every alert still ahead, soonest first, worded like the Kotlin app's. */
export function upcomingAlerts(data: Snapshot, now = Date.now()): ScheduledNotification[] {
  const out: ScheduledNotification[] = [];
  for (const r of data.reminders) {
    const at = alertAt(r);
    if (r.completedAt !== null || at === null || at <= now) continue;
    const body = [r.hasTime ? formatTime(at) : 'Today', r.notes.split('\n')[0]!.trim()].filter(Boolean).join(': ');
    out.push({ id: alertId(`reminder-${r.id}`), target: `reminder/${r.id}`, canFinish: true, title: (r.flagged ? '🚩 ' : '') + r.title, body, at: new Date(at) });
  }
  for (const c of data.countdowns) {
    if (c.remindMinutesBefore === null) continue;
    const lead = c.remindMinutesBefore * 60_000;
    let target = landsOn(c, now);
    if (target - lead <= now && c.repeat !== 'NONE') target = nextOccurrence(c, target + 1);
    if (target - lead <= now) continue;
    const when = c.allDay ? formatDate(target) : `${formatDate(target)}, ${formatTime(target)}`;
    out.push({ id: alertId(`countdown-${c.id}`), target: 'countdowns', canFinish: false, title: `${c.emoji} ${c.title}`, body: `${c.title} ${leadText(c.remindMinutesBefore)} (${when})`, at: new Date(target - lead) });
  }
  // One upkeep alert at 9 AM on each day something comes due, and tomorrow for anything already late.
  const nine = atMinutes(now, 9 * 60);
  const first = nine > now ? startOfDay(now) : addDays(startOfDay(now), 1);
  const days = new Map<number, string[]>();
  for (const t of [...data.upkeep_tasks].sort((a, b) => nextDue(a) - nextDue(b))) {
    if (!t.remind) continue;
    const day = Math.max(first, startOfDay(nextDue(t)));
    days.set(day, [...(days.get(day) ?? []), t.title]);
  }
  for (const [day, titles] of days) {
    out.push({
      id: alertId(`upkeep-${day}`),
      target: 'upkeep',
      canFinish: false,
      title: titles.length === 1 ? `Upkeep due: ${titles[0]}` : `${titles.length} upkeep tasks are due`,
      body: titles.slice(0, 5).join(', '),
      at: new Date(atMinutes(day, 9 * 60)),
    });
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime()).slice(0, LIMIT);
}

/** Remembered between runs, because phones keep alerts after the app closes. */
const KEY = 'onespace.alerts';

function remembered(): number[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'number') : [];
  } catch {
    return [];
  }
}

/** Keeps the system's alerts matching the data until the returned function is called. Needs permission to do anything. */
export function keepAlertsCurrent(store: Store, { notifications }: Platform, onProblem: (e: unknown) => void): { sync: () => void; stop: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let scheduled = new Map<number, string>();
  let tail = Promise.resolve();
  let stopped = false;
  const run = async () => {
    if (stopped || (await notifications.permission()) !== 'granted') return;
    const wanted = upcomingAlerts(store.get());
    const next = new Map(wanted.map((a) => [a.id, `${a.at.getTime()} ${a.title} ${a.body}`]));
    const gone = [...new Set([...remembered(), ...scheduled.keys()])].filter((id) => !next.has(id));
    if (gone.length > 0) await notifications.cancel(gone);
    const changed = wanted.filter((a) => scheduled.get(a.id) !== next.get(a.id));
    if (changed.length > 0) await notifications.schedule(changed);
    scheduled = next;
    localStorage.setItem(KEY, JSON.stringify([...next.keys()]));
  };
  const sync = () => {
    clearTimeout(timer);
    timer = setTimeout(() => (tail = tail.then(run).catch(onProblem)), 400);
  };
  const unsubscribe = store.subscribe(sync);
  // Repeating countdowns and overdue upkeep need their next alert even when nothing changes.
  const hourly = setInterval(sync, 3_600_000);
  sync();
  return {
    sync,
    stop() {
      stopped = true;
      clearTimeout(timer);
      clearInterval(hourly);
      unsubscribe();
    },
  };
}
