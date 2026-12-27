import type { ReactNode } from 'react';
import { countIn } from '../data/reminders';
import { upkeepItems } from '../data/upkeep';
import { CalendarView } from './calendar/CalendarView';
import { createHere, createLabel, shortcut, toggleInspector, useShortcuts } from './commands';
import { CountdownsView } from './countdowns/CountdownsView';
import { Inspector } from './Inspector';
import { toggleNav, useFullNote, useLayout, usePrefs } from './layout';
import { NotesView } from './notes/NotesView';
import { ProjectsView } from './projects/ProjectsView';
import { RemindersView } from './reminders/RemindersView';
import { hrefFor, TAB_GROUPS, useRoute, VIEW_IDS, VIEWS, type Route, type View } from './router';
import { useData, useNow, useSession } from './session';
import { SettingsView } from './settings/SettingsView';
import { TodayView } from './today/TodayView';
import { contextMenu, type MenuEntry } from './ui/host';
import { Icon, Mark, type IconName } from './ui/Icon';
import { IconButton } from './ui/overlays';
import { UpkeepView } from './upkeep/UpkeepView';

const SCREENS: Record<Route['view'], (props: { id: string | null }) => ReactNode> = {
  today: TodayView, calendar: CalendarView, reminders: RemindersView, projects: ProjectsView, upkeep: UpkeepView, countdowns: CountdownsView, notes: NotesView, settings: SettingsView,
};

/** Navigation, the open view, and on ultrawide windows the side panel. */
export function Shell() {
  const session = useSession();
  const { view, id } = useRoute();
  const { nav, size } = useLayout();
  const { inspector } = usePrefs();
  const full = useFullNote();
  useShortcuts(session);
  const Screen = SCREENS[view];
  const menu = contextMenu((): MenuEntry[] => [
    { label: createLabel(session, { view, id }), icon: 'plus', hint: shortcut(session.platform, 'N') ?? '', onSelect: () => createHere(session) },
    { label: 'Search', icon: 'search', hint: shortcut(session.platform, 'K') ?? '', onSelect: session.search },
    size !== 'phone' && '-',
    size !== 'phone' && { label: full ? 'Exit full screen' : nav === 'sidebar' ? 'Shrink the sidebar' : nav === 'rail' && size === 'tablet' ? 'Hide the sidebar' : 'Show the sidebar', icon: full ? 'shrink' : 'sidebar', hint: shortcut(session.platform, 'B') ?? '', onSelect: toggleNav },
    size === 'wide' && !full && { label: inspector ? 'Hide the side panel' : 'Show the side panel', icon: 'inspector', hint: shortcut(session.platform, 'I') ?? '', onSelect: toggleInspector },
  ]);
  return (
    <div
      className="shell flex h-[calc(100dvh-var(--keyboard,0px))] overflow-hidden max-md:flex-col md:pt-[env(safe-area-inset-top)]"
      // Selected text keeps the system's menu, for copying.
      onContextMenu={(event) => getSelection()?.isCollapsed !== false && menu(event)}
    >
      {nav === 'sidebar' && !full && <Sidebar view={view} />}
      {nav === 'rail' && !full && <Rail view={view} />}
      <main className="flex min-h-0 min-w-0 flex-1">
        <Screen key={view} id={id} />
      </main>
      {size === 'wide' && inspector && !full && view !== 'settings' && <Inspector />}
      {nav === 'tabs' && <Tabs view={view} />}
    </div>
  );
}

/** How many things want attention now. */
function useBadges(): Partial<Record<View, number>> {
  const data = useData();
  const now = useNow();
  return {
    reminders: countIn(data, 'today', now),
    upkeep: upkeepItems(data, now).flatMap((i) => i.tasks).filter((t) => t.status === 'OVERDUE' || t.status === 'TODAY').length,
  };
}

function Sidebar({ view }: { view: Route['view'] }) {
  const session = useSession();
  const route = useRoute();
  const { size } = useLayout();
  const { inspector } = usePrefs();
  const badges = useBadges();
  const hint = (key: string) => shortcut(session.platform, key) ?? '';
  const row = 'flex min-h-10 w-full items-center gap-3 rounded-2xl px-3';
  return (
    <div className="flex w-62 shrink-0 flex-col gap-4 py-3 pr-2 pl-3">
      <div className="flex min-h-10 items-center gap-2.5 pl-2">
        <Mark size={26} />
        <span className="flex-1 text-lg font-semibold tracking-tight">Onespace</span>
        <IconButton icon="sidebar" label="Shrink the sidebar" hint={hint('B')} onClick={toggleNav} />
      </div>
      <div className="space-y-1.5">
        <button type="button" onClick={session.search} className={`${row} bg-card text-on-surface-variant hover:bg-card-hover`}>
          <Icon name="search" size={18} />
          <span className="flex-1 text-left">Search</span>
          <kbd className="font-sans text-[13px]">{hint('K')}</kbd>
        </button>
        <button type="button" onClick={() => createHere(session)} className={`${row} bg-primary font-medium text-on-primary hover:opacity-90`}>
          <Icon name="plus" size={18} />
          <span className="min-w-0 flex-1 truncate text-left">{createLabel(session, route)}</span>
          <kbd className="font-sans text-[13px] font-normal opacity-80">{hint('N')}</kbd>
        </button>
      </div>
      <nav aria-label="Views" className="scroll min-h-0 flex-1 space-y-0.5">
        {VIEW_IDS.map((v, i) => (
          <a key={v} href={hrefFor(v)} title={`${VIEWS[v].label} (${hint(String(i + 1))})`} aria-current={v === view ? 'page' : undefined} className={`${row} ${v === view ? 'bg-primary-soft font-medium' : 'hover:bg-card-hover'}`}>
            <Icon name={VIEWS[v].icon} className={v === view ? 'text-primary' : 'text-on-surface-variant'} />
            <span className="flex-1">{VIEWS[v].label}</span>
            {badges[v] ? <span className="text-sm text-on-surface-variant">{badges[v]}</span> : null}
          </a>
        ))}
      </nav>
      <div className="flex items-center gap-1">
        <a href={hrefFor('settings')} aria-current={view === 'settings' ? 'page' : undefined} className={`${row} ${view === 'settings' ? 'bg-primary-soft font-medium' : 'hover:bg-card-hover'}`}>
          <Icon name="settings" className="text-on-surface-variant" />
          Settings
        </a>
        {size === 'wide' && <IconButton icon="inspector" label={inspector ? 'Hide the side panel' : 'Show the side panel'} hint={hint('I')} active={inspector} onClick={toggleInspector} />}
      </div>
    </div>
  );
}

const RailLink = ({ view, icon, label, current, badge }: { view: Route['view']; icon: IconName; label: string; current: boolean; badge?: number | undefined }) => (
  <a href={hrefFor(view)} aria-label={label} title={label} aria-current={current ? 'page' : undefined} className={`relative grid size-12 shrink-0 place-items-center rounded-2xl ${current ? 'bg-primary-soft text-primary' : 'text-on-surface-variant hover:bg-card-hover hover:text-on-surface'}`}>
    <Icon name={icon} size={22} />
    {badge ? <span className="absolute top-1.5 right-1 min-w-4 rounded-full bg-primary px-1 text-center text-[11px] leading-4 font-semibold text-on-primary">{badge}</span> : null}
  </a>
);

function Rail({ view }: { view: Route['view'] }) {
  const session = useSession();
  const { size } = useLayout();
  const { inspector } = usePrefs();
  const route = useRoute();
  const badges = useBadges();
  const hint = (key: string) => shortcut(session.platform, key) ?? '';
  return (
    <div className="scroll flex w-18 shrink-0 flex-col items-center gap-1 pt-3 pb-3 [scrollbar-width:none]">
      <IconButton icon="sidebar" label={size === 'tablet' ? 'Hide the sidebar' : 'Expand the sidebar'} hint={hint('B')} onClick={toggleNav} className="size-12" />
      <IconButton icon="search" label="Search" hint={hint('K')} onClick={session.search} className="size-12" />
      <button type="button" aria-label={createLabel(session, route)} title={`${createLabel(session, route)} (${hint('N')})`} onClick={() => createHere(session)} className="my-1 grid size-12 shrink-0 place-items-center rounded-2xl bg-primary text-on-primary hover:opacity-90">
        <Icon name="plus" size={22} />
      </button>
      <nav aria-label="Views" className="flex flex-col gap-1">
        {VIEW_IDS.map((v) => (
          <RailLink key={v} view={v} icon={VIEWS[v].icon} label={VIEWS[v].label} current={v === view} badge={badges[v]} />
        ))}
      </nav>
      <span className="flex-1" />
      {size === 'wide' && <IconButton icon="inspector" label={inspector ? 'Hide the side panel' : 'Show the side panel'} hint={hint('I')} active={inspector} onClick={toggleInspector} />}
      <RailLink view="settings" icon="settings" label="Settings" current={view === 'settings'} />
    </div>
  );
}

/** 1.39.2's navigation bar: five tabs, Material 3's container and pill indicator. Settings opens from Today's bar. */
const TABS: { label: string; icon: IconName; views: View[] }[] = [
  { label: 'Today', icon: 'sun', views: TAB_GROUPS.today },
  { label: 'Notes', icon: 'notebook', views: TAB_GROUPS.notes },
  { label: 'Calendar', icon: 'calendar', views: TAB_GROUPS.calendar },
  { label: 'Plan', icon: 'todo', views: TAB_GROUPS.plan },
  { label: 'Upkeep', icon: 'wrench', views: TAB_GROUPS.upkeep },
];

function Tabs({ view }: { view: Route['view'] }) {
  const badges = useBadges();
  return (
    <nav aria-label="Views" className="tabs flex shrink-0 bg-bar px-2 pb-[env(safe-area-inset-bottom)]">
      {TABS.map((t) => {
        const current = t.views.includes(view as View);
        const badge = t.views.reduce((n, v) => n + (badges[v] ?? 0), 0);
        return (
          <a key={t.label} href={hrefFor(t.views[0]!)} aria-current={current ? 'page' : undefined} className={`flex h-20 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[12px] font-medium tracking-[0.5px] ${current ? 'text-on-surface' : 'text-on-surface-variant'}`}>
            <span className={`relative grid h-8 w-16 place-items-center rounded-full ${current ? 'bg-indicator text-on-indicator' : ''}`}>
              <Icon name={t.icon} size={24} />
              {badge ? <span className="absolute top-0 right-3 min-w-4 rounded-full bg-error px-1 text-center text-[11px] leading-4 font-medium text-on-error">{badge}</span> : null}
            </span>
            {t.label}
          </a>
        );
      })}
    </nav>
  );
}
