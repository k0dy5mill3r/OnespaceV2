import { useEffect, useId, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { landsOn } from '../data/countdowns';
import { formatDate } from '../data/dates';
import { pageTree, titleOf } from '../data/pages';
import { PROJECT_STATUS_LABELS, projectTitle } from '../data/projects';
import { dueLabel, quickAdd } from '../data/reminders';
import { matchesAll, searchNotes, type NoteHit } from '../data/search';
import { GENERAL_ID } from '../data/upkeep';
import { askForAlerts } from './alerts';
import { create, shortcut, toggleInspector } from './commands';
import { toggleNav, useLayout } from './layout';
import { openTransfer } from './notes/NotesTransfer';
import { newNotebook } from './notes/pageMenus';
import { openReminder } from './reminders/reminderParts';
import { go, VIEW_IDS, VIEWS } from './router';
import { useData, useDebounced, useSession } from './session';
import { newList } from './reminders/lists';
import { report, run, show, toast } from './ui/host';
import { Icon, type IconName } from './ui/Icon';
import { Modal } from './ui/overlays';
import { newAsset } from './upkeep/UpkeepView';

interface Result {
  key: string;
  icon: ReactNode;
  title: string;
  detail?: string | undefined;
  hint?: string | null;
  run: () => void;
}
type Group = [title: string, results: Result[]];

const PER_GROUP = 6;

function Palette({ close }: { close: () => void }) {
  const session = useSession();
  const { platform, store } = session;
  const data = useData();
  const { size } = useLayout();
  const listId = useId();
  const [query, setQuery] = useState('');
  const [choice, setChoice] = useState(0);
  const [notes, setNotes] = useState<NoteHit[]>([]);
  const text = query.trim();
  const settled = useDebounced(text, 120);

  useEffect(() => {
    let current = true;
    searchNotes(store, settled, PER_GROUP).then((hits) => current && setNotes(hits), report);
    return () => {
      current = false;
    };
  }, [store, settled]);

  const groups = useMemo((): Group[] => {
    const icon = (name: IconName) => <Icon name={name} size={18} />;
    const command = (title: string, name: IconName, action: () => void, hint: string | null = null): Result => ({ key: title, icon: icon(name), title, hint, run: action });
    const commands = [
      ...VIEW_IDS.filter((view) => view !== 'calendar' && view !== 'today').map((view) => command(VIEWS[view].create, 'plus', () => create(session, view))),
      ...VIEW_IDS.map((view, i) => command(`Go to ${VIEWS[view].label}`, VIEWS[view].icon, () => go(view), shortcut(platform, String(i + 1)))),
      command('New list', 'plus', newList),
      command('New notebook', 'plus', newNotebook),
      command('New upkeep item', 'plus', newAsset),
      command('Import & export notes', 'import', openTransfer),
      command('Settings', 'settings', () => go('settings'), shortcut(platform, ',')),
      command('Sync, backup and restore', 'repeat', () => go('settings', 'sync')),
      ...(size === 'phone' ? [] : [command('Show or hide the sidebar', 'sidebar', toggleNav, shortcut(platform, 'B'))]),
      ...(size === 'wide' ? [command('Show or hide the side panel', 'inspector', toggleInspector, shortcut(platform, 'I'))] : []),
      command('Use light colors', 'bulb', () => session.setTheme('LIGHT')),
      command('Use dark colors', 'bulb', () => session.setTheme('DARK')),
      command("Use this device's colors", 'bulb', () => session.setTheme('SYSTEM')),
    ];
    if (!text) return [['Commands', commands.slice(0, VIEW_IDS.length - 2 + VIEW_IDS.length)]];

    const found = (...fields: (string | null | undefined)[]) => matchesAll(text, ...fields);
    const tree = pageTree(data.pages);
    const where = (id: string) => tree.path(id).slice(0, -1).map(titleOf).join(' / ');
    const all: Group[] = [
      ['Notes', notes.map(({ page, line }) => ({ key: page.id, icon: page.icon || icon('note'), title: titleOf(page), detail: line ?? where(page.id), run: () => go('notes', page.id) }))],
      [
        'Reminders',
        data.reminders
          .filter((r) => found(r.title, r.notes))
          .sort((a, b) => Number(a.completedAt !== null) - Number(b.completedAt !== null) || b.updatedAt - a.updatedAt)
          .map((r) => ({
            key: r.id, icon: icon(r.completedAt === null ? (r.dueAt === null ? 'todo' : 'bell') : 'check'), title: r.title || 'Untitled',
            detail: r.completedAt === null ? (dueLabel(r) ?? undefined) : 'Finished', run: () => openReminder(r.parentId ?? r.id),
          })),
      ],
      ['Lists', data.reminder_lists.filter((l) => found(l.title)).map((l) => ({ key: l.id, icon: l.emoji || icon('todo'), title: l.title, run: () => go('reminders', l.id) }))],
      ['Projects', data.projects.filter((p) => found(p.title, p.description, p.area)).map((p) => ({ key: p.id, icon: p.emoji, title: projectTitle(p), detail: PROJECT_STATUS_LABELS[p.status], run: () => go('projects', p.id) }))],
      ['Countdowns', data.countdowns.filter((c) => found(c.title, c.notes)).map((c) => ({ key: c.id, icon: c.emoji, title: c.title, detail: formatDate(landsOn(c)), run: () => go('countdowns', c.id) }))],
      [
        'Upkeep',
        [
          ...data.assets.filter((a) => found(a.name, a.brand, a.model, a.serial, a.location, a.plate, a.notes)).map((a) => ({ key: a.id, icon: icon('wrench'), title: a.name, detail: [a.brand, a.model].filter(Boolean).join(' ') || undefined, run: () => go('upkeep', a.id) })),
          ...data.upkeep_tasks.filter((t) => found(t.title, t.notes)).map((t) => ({ key: t.id, icon: icon('repeat'), title: t.title, detail: data.assets.find((a) => a.id === t.assetId)?.name ?? 'Around the house', run: () => go('upkeep', t.assetId ?? GENERAL_ID) })),
          ...data.upkeep_logs.filter((l) => found(l.title, l.provider, l.notes)).map((l) => ({ key: l.id, icon: icon('clock'), title: l.title, detail: `Done ${formatDate(l.doneAt)}`, run: () => go('upkeep', l.assetId ?? GENERAL_ID) })),
        ],
      ],
      ['Commands', commands.filter((c) => found(c.title))],
      [
        'Add',
        [{
          key: 'add', icon: icon('plus'), title: `Add “${text}” as a reminder`, detail: 'A day or time in the text sets when',
          run: run(async () => {
            const added = await quickAdd(store, text, { listId: store.get().reminder_lists[0]?.id ?? null });
            if (!added) return;
            toast(`Added ${added.title}`);
            if (added.dueAt !== null) askForAlerts(session);
          }),
        }],
      ],
    ];
    return all.map(([title, results]): Group => [title, results.slice(0, PER_GROUP)]).filter(([, results]) => results.length > 0);
  }, [session, platform, store, data, size, text, notes]);

  const flat = groups.flatMap(([, results]) => results);
  const at = Math.min(choice, flat.length - 1);
  const pick = (result: Result | undefined) => {
    if (!result) return;
    close();
    result.run();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const to = { ArrowDown: at + 1, ArrowUp: at - 1 + flat.length }[event.key];
    if (to !== undefined) {
      event.preventDefault();
      setChoice(to % flat.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      pick(flat[at]);
    } else if (event.key.toLowerCase() === 'k' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      close();
    }
  };

  let index = -1;
  return (
    <Modal className="overlay-palette" label="Search and commands" onClose={close} lightDismiss onKeyDown={onKeyDown}>
      <div className="flex max-h-[min(34rem,calc(74dvh-var(--keyboard,0px)))] flex-col">
        <div className="flex items-center gap-3 border-b border-line px-5">
          <Icon name="search" className="text-on-surface-variant" />
          <input
            data-autofocus role="combobox" aria-expanded aria-controls={listId} aria-activedescendant={`${listId}-${at}`} aria-label="Search everything or type a command" placeholder="Search everything or type a command"
            value={query} className="min-h-14 min-w-0 flex-1 bg-transparent text-[17px] outline-none placeholder:text-on-surface-variant/80"
            onChange={(e) => {
              setQuery(e.target.value);
              setChoice(0);
            }}
          />
        </div>
        <div id={listId} role="listbox" aria-label="Results" className="scroll min-h-0 flex-1 p-2">
          {groups.map(([title, results]) => (
            <div key={title} role="group" aria-label={title}>
              <p aria-hidden className="px-3 pt-2.5 pb-1 text-sm font-medium text-on-surface-variant">
                {title}
              </p>
              {results.map((r) => {
                const i = ++index;
                return (
                  <div
                    key={r.key} id={`${listId}-${i}`} role="option" aria-selected={i === at} onClick={() => pick(r)} onPointerMove={() => i !== at && setChoice(i)}
                    ref={i === at ? (el) => el?.scrollIntoView({ block: 'nearest' }) : null}
                    className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 py-1.5 ${i === at ? 'bg-primary-soft' : ''}`}
                  >
                    <span aria-hidden className="grid w-6 shrink-0 place-items-center">{r.icon}</span>
                    <span className="min-w-0 flex-1 truncate">
                      {r.title}
                      {r.detail && <span className="ml-2.5 text-sm text-on-surface-variant">{r.detail}</span>}
                    </span>
                    {r.hint && <kbd className="font-sans text-[13px] text-on-surface-variant">{r.hint}</kbd>}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}

export const openPalette = (): void => show((close) => <Palette close={close} />);
