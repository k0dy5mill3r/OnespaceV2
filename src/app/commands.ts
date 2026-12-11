import { useEffect } from 'react';
import type { Platform } from '../platform';
import { dayFrom } from './calendar/CalendarView';
import { addEvent } from './calendar/deviceEvents';
import { newCountdown } from './countdowns/CountdownsView';
import { setPref, getPrefs, sizeFor, toggleNav, usePrefs, ZOOMS } from './layout';
import { newNote } from './notes/pageMenus';
import { newProject, newProjectTask } from './projects/ProjectsView';
import { newReminder } from './reminders/reminderParts';
import { getRoute, go, VIEW_IDS, VIEWS, type Route, type View } from './router';
import type { Session } from './session';
import { hasOverlay, report } from './ui/host';
import { newTask } from './upkeep/UpkeepView';

// ---------- Shortcut names for this system

const isApple = ({ os }: Platform) => os === 'macos' || os === 'ios' || (os === 'browser' && /Mac|iPhone|iPad/.test(navigator.platform));

/** "Ctrl K" on Windows, "⌘K" on a Mac. Null on phones, which have no such keys. */
export const shortcut = (platform: Platform, key: string): string | null => (platform.kind === 'capacitor' ? null : isApple(platform) ? `⌘${key}` : `Ctrl ${key}`);

// ---------- Making something new

export function create(session: Session, view: View): void {
  const here = getRoute();
  const id = here.view === view ? here.id : null;
  const data = session.store.get();
  switch (view) {
    case 'today':
      newReminder(session, { dueAt: dayFrom(null) });
      break;
    case 'calendar':
      addEvent(session, dayFrom(id));
      break;
    case 'reminders':
      // In an open list, it goes there.
      if (data.reminder_lists.some((l) => l.id === id)) newReminder(session, { listId: id });
      else newReminder(session, { dueAt: dayFrom(null) }, 'New reminder', (added) => go('reminders', added));
      break;
    case 'projects':
      if (data.projects.some((p) => p.id === id)) newProjectTask(session, id!);
      else newProject();
      break;
    case 'upkeep':
      newTask(data.assets.find((a) => a.id === id) ?? null);
      break;
    case 'countdowns':
      newCountdown();
      break;
    case 'notes':
      newNote(session);
  }
}

const viewHere = (route: Route): View => (route.view === 'settings' ? 'today' : route.view);

/** Whatever belongs to the place the person is looking at. */
export const createHere = (session: Session): void => create(session, viewHere(getRoute()));
export function createLabel(session: Session, route: Route): string {
  if (route.view === 'projects' && session.store.get().projects.some((p) => p.id === route.id)) return 'New task';
  const view = viewHere(route);
  return view === 'upkeep' ? 'New task' : VIEWS[view].create;
}

// ---------- Keys

export const toggleInspector = (): void => {
  if (sizeFor(innerWidth) === 'wide') setPref('inspector', !getPrefs().inspector);
};

export function shortcutsFor(platform: Platform): [keys: string, what: string][] {
  const key = (k: string) => shortcut(platform, k) ?? '';
  return [
    [key('K'), 'Search and commands'],
    [key('N'), 'New item for the view you are in'],
    [`${key('1')} to ${key(String(VIEW_IDS.length))}`, 'Go to a view'],
    [key('B'), 'Show or hide the sidebar'],
    [key('I'), 'Show or hide the side panel, on wide windows'],
    [key(','), 'Settings'],
    ...(platform.zoom ? [[`${key('+')} and ${key('-')}`, `Make everything larger or smaller, ${key('0')} for the usual size`] as [string, string]] : []),
    [key('Z'), 'Undo in a note'],
    ['Alt ↑ and Alt ↓', 'Move a line in a note'],
    ['/', 'Insert something in a note'],
    ['Esc', 'Close what is open'],
  ];
}

/** One size larger or smaller, or 0 for the usual size. */
export function stepZoom(step: -1 | 0 | 1): void {
  const now = getPrefs().zoom;
  const nearest = ZOOMS.reduce((best, z, i) => (Math.abs(z - now) < Math.abs(ZOOMS[best]! - now) ? i : best), 0);
  const next = step === 0 ? DEFAULT_ZOOM : ZOOMS[Math.min(Math.max(nearest + step, 0), ZOOMS.length - 1)]!;
  setPref('zoom', next);
}
const DEFAULT_ZOOM = 0.85;

export function useShortcuts(session: Session): void {
  const { zoom } = usePrefs();
  useEffect(() => {
    session.platform.zoom?.(zoom).catch(report);
  }, [session, zoom]);
  useEffect(() => {
    const apple = isApple(session.platform);
    const onKeyDown = (event: KeyboardEvent) => {
      // Ctrl and + also counts with Shift, which most keyboards need for +.
      if (session.platform.zoom && (apple ? event.metaKey : event.ctrlKey) && !event.altKey) {
        const step = event.key === '=' || event.key === '+' ? 1 : event.key === '-' || event.key === '_' ? -1 : event.key === '0' ? 0 : null;
        if (step !== null) {
          event.preventDefault();
          stepZoom(step);
          return;
        }
      }
      if (!(apple ? event.metaKey : event.ctrlKey) || event.altKey || event.shiftKey || (apple ? event.ctrlKey : event.metaKey)) return;
      const key = event.key.toLowerCase();
      const view = VIEW_IDS[Number(key) - 1];
      const action =
        key === 'k' ? session.search
        : key === 'n' ? () => createHere(session)
        : key === 'b' ? toggleNav
        : key === 'i' ? toggleInspector
        : key === ',' ? () => go('settings')
        : view ? () => go(view)
        : null;
      if (!action) return;
      event.preventDefault();
      // A dialog or form keeps the keyboard until it's closed.
      if (!hasOverlay()) action();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [session]);
}
