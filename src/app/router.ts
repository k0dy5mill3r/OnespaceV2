import { useSyncExternalStore } from 'react';
import type { IconName } from './ui/Icon';

export const VIEWS = {
  today: { label: 'Today', icon: 'sun', create: 'New to-do' },
  todo: { label: 'To-Do', icon: 'todo', create: 'New to-do' },
  calendar: { label: 'Calendar', icon: 'calendar', create: 'New reminder' },
  reminders: { label: 'Reminders', icon: 'bell', create: 'New reminder' },
  projects: { label: 'Projects', icon: 'hammer', create: 'New project' },
  upkeep: { label: 'Upkeep', icon: 'wrench', create: 'New upkeep task' },
  countdowns: { label: 'Countdowns', icon: 'hourglass', create: 'New countdown' },
  notes: { label: 'Notes', icon: 'notebook', create: 'New note' },
} satisfies Record<string, { label: string; icon: IconName; create: string }>;

export type View = keyof typeof VIEWS;
export const VIEW_IDS = Object.keys(VIEWS) as View[];

/** 1.39.2's phone tabs: Plan holds to-dos, reminders and projects, Calendar holds countdowns. */
export const TAB_GROUPS: Record<'today' | 'notes' | 'calendar' | 'plan' | 'upkeep', View[]> = {
  today: ['today'],
  notes: ['notes'],
  calendar: ['calendar', 'countdowns'],
  plan: ['todo', 'reminders', 'projects'],
  upkeep: ['upkeep'],
};
export const groupOf = (view: Route['view']): View[] | undefined => Object.values(TAB_GROUPS).find((g) => g.includes(view as View));

export interface Route {
  view: View | 'settings';
  /** What's open in the view: a list, a day, a project… */
  id: string | null;
}

function parse(hash: string): Route {
  const [, view = '', id = ''] = hash.split('/');
  const known = view === 'settings' || Object.hasOwn(VIEWS, view);
  return { view: known ? (view as Route['view']) : 'today', id: id ? decodeURIComponent(id) : null };
}

let route = parse(location.hash);
const listeners = new Set<() => void>();
window.addEventListener('hashchange', () => {
  route = parse(location.hash);
  listeners.forEach((l) => l());
});

export const getRoute = (): Route => route;
export const onRoute = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useRoute = (): Route => useSyncExternalStore(onRoute, getRoute);

export const hrefFor = (view: Route['view'], id?: string | null): string => `#/${view}${id ? `/${encodeURIComponent(id)}` : ''}`;

export function go(view: Route['view'], id?: string | null): void {
  location.hash = hrefFor(view, id);
}
