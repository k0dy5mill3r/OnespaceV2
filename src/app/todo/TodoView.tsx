import { useState } from 'react';
import { startOfDay } from '../../data/dates';
import type { Reminder, ReminderList } from '../../data/model';
import { clearCompleted, countIn, deleteList, isSmart, saveList, sectionsFor, SMART_LISTS, type SmartList } from '../../data/reminders';
import { nextSort, update } from '../../data/store';
import { useLayout } from '../layout';
import { go, hrefFor } from '../router';
import { useData, useNow, useSession, type Session } from '../session';
import { contextMenu, menuButton, run, show, toast, type MenuEntry } from '../ui/host';
import { Icon, type IconName } from '../ui/Icon';
import { Button, Drawer, IconButton } from '../ui/overlays';
import { accent, Bar, Body, ColorInput, EmojiInput, Empty, Form, Panes, Ring, rowClass, Section, TextButton, TextInput, Tile } from '../ui/parts';
import { QuickAdd, ReminderRow } from '../reminders/reminderParts';

/** Dated things have their own view, so "Scheduled" isn't repeated here. */
const SMART: [SmartList, IconName][] = [['today', 'clock'], ['flagged', 'flag'], ['all', 'menu'], ['done', 'check']];

const EMPTY: Record<SmartList, [title: string, body: string]> = {
  today: ["That's everything for today", 'To-dos due today and anything left over from before show here.'],
  scheduled: ['Nothing scheduled', ''],
  flagged: ['Nothing flagged', 'Flag what matters most and it shows here, whichever list it is in.'],
  all: ['No open to-dos', 'Everything from every list and project shows here.'],
  done: ['Nothing finished yet', 'Finished to-dos stay here until you clear them.'],
};

/** What a new to-do gets when it's added while this list is open. */
export function defaultsFor(data: { reminder_lists: readonly ReminderList[] }, id: string): Partial<Reminder> {
  const first = data.reminder_lists[0]?.id ?? null;
  if (!isSmart(id)) return { listId: data.reminder_lists.some((l) => l.id === id) ? id : first };
  return { listId: first, ...(id === 'today' ? { dueAt: startOfDay(Date.now()) } : {}), ...(id === 'flagged' ? { flagged: true } : {}) };
}

function ListForm({ list, close }: { list: ReminderList | null; close: () => void }) {
  const { store } = useSession();
  const [value, setValue] = useState(() => ({ title: list?.title ?? '', emoji: list?.emoji ?? '📝', colorIndex: list?.colorIndex ?? store.get().reminder_lists.length % 8 }));
  const set = (changes: Partial<typeof value>) => setValue((v) => ({ ...v, ...changes }));
  const ready = value.title.trim() !== '';
  const save = run(async () => {
    const id = await saveList(store, { ...list, ...value, emoji: value.emoji || null });
    close();
    if (!list) go('todo', id);
  });
  return (
    <Drawer title={list ? 'Edit list' : 'New list'} onClose={close} actions={<><Button onClick={close}>Cancel</Button><Button kind="filled" disabled={!ready} onClick={save}>{list ? 'Save' : 'Add list'}</Button></>}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) save();
        }}
      >
        <Form>
          <TextInput label="Name" value={value.title} autoFocus onChange={(title) => set({ title })} />
          <EmojiInput value={value.emoji} onChange={(emoji) => set({ emoji })} />
          <ColorInput value={value.colorIndex} onChange={(colorIndex) => set({ colorIndex })} />
        </Form>
      </form>
    </Drawer>
  );
}
export const newList = (): void => show((close) => <ListForm list={null} close={close} />);

function listMenu({ store }: Session, list: ReminderList): MenuEntry[] {
  const { reminder_lists: lists, reminders } = store.get();
  const at = lists.findIndex((l) => l.id === list.id);
  const swap = (other: ReminderList | undefined) =>
    other && run(() => store.write([update('reminder_lists', list.id, { sortOrder: other.sortOrder }), update('reminder_lists', other.id, { sortOrder: list.sortOrder === other.sortOrder ? nextSort(lists) : list.sortOrder })]));
  const up = swap(lists[at - 1]);
  const down = swap(lists[at + 1]);
  const finished = reminders.some((r) => r.listId === list.id && r.completedAt !== null);
  return [
    { label: 'Edit list', icon: 'edit', onSelect: () => show((close) => <ListForm list={list} close={close} />) },
    Boolean(up) && { label: 'Move up', icon: 'up', onSelect: up! },
    Boolean(down) && { label: 'Move down', icon: 'arrowDown', onSelect: down! },
    finished && { label: 'Clear finished', icon: 'check', onSelect: run(async () => toast('Finished to-dos cleared', await clearCompleted(store, list.id))) },
    '-',
    {
      label: 'Delete list', icon: 'trash', danger: true,
      onSelect: run(async () => {
        go('todo');
        toast(`Deleted ${list.title} and what was in it`, await deleteList(store, list));
      }),
    },
  ];
}

export function TodoView({ id }: { id: string | null }) {
  const session = useSession();
  const data = useData();
  const now = useNow();
  const { twoPane } = useLayout();
  const known = id !== null && (isSmart(id) || data.reminder_lists.some((l) => l.id === id));
  const current = known ? id : 'today';
  const selected = known || twoPane ? current : null;

  return (
    <Panes
      open={known}
      list={
        <>
          <Bar title="To-Do">
            <IconButton icon="plus" label="New list" onClick={newList} />
          </Bar>
          <Body narrow>
            <nav aria-label="Smart lists" className="-mx-2">
              {SMART.map(([smart, icon]) => (
                <a key={smart} href={hrefFor('todo', smart)} aria-current={selected === smart ? 'page' : undefined} className={rowClass(selected === smart)}>
                  <Tile size={36}>
                    <Icon name={icon} size={18} />
                  </Tile>
                  <span className="flex-1 font-medium">{SMART_LISTS[smart]}</span>
                  <span className="text-on-surface-variant">{countIn(data, smart, now) || ''}</span>
                </a>
              ))}
            </nav>
            <Section title="Lists" count={data.reminder_lists.length} action={<TextButton icon="plus" onClick={newList}>New list</TextButton>}>
              <nav aria-label="Lists" className="-mx-2">
                {data.reminder_lists.map((list) => {
                  const inList = data.reminders.filter((r) => r.listId === list.id && r.parentId === null);
                  const open = inList.filter((r) => r.completedAt === null).length;
                  return (
                    <a key={list.id} href={hrefFor('todo', list.id)} aria-current={selected === list.id ? 'page' : undefined} className={rowClass(selected === list.id)} onContextMenu={contextMenu(() => listMenu(session, list))}>
                      <Tile size={36}>{list.emoji || list.title.slice(0, 1)}</Tile>
                      <span className="min-w-0 flex-1 truncate font-medium">{list.title}</span>
                      <span className="text-on-surface-variant">{open || ''}</span>
                      <Ring size={22} width={3} value={inList.length === 0 ? 0 : 1 - open / inList.length} color={accent(list.colorIndex)} />
                    </a>
                  );
                })}
              </nav>
            </Section>
          </Body>
        </>
      }
      detail={<ListDetail key={current} id={current} />}
    />
  );
}

function ListDetail({ id }: { id: string }) {
  const session = useSession();
  const data = useData();
  const now = useNow();
  const [showDone, setShowDone] = useState(false);
  const list = data.reminder_lists.find((l) => l.id === id);
  const sections = sectionsFor(data, id, now);
  const finished = list ? sections.find((s) => s.title === 'Completed') : undefined;
  const open = sections.filter((s) => s !== finished);
  const smart = isSmart(id);
  const [emptyTitle, emptyBody] = smart ? EMPTY[id] : ['This list is clear', 'Add a to-do above. A day or time in the text becomes its reminder.'];
  const clearAll = run(async () => toast('Finished to-dos cleared', await clearCompleted(session.store, null)));
  return (
    <>
      <Bar title={list ? `${list.emoji ?? ''} ${list.title}`.trim() : SMART_LISTS[id as SmartList]} onBack={() => go('todo')}>
        {id === 'done' && sections.length > 0 && <TextButton onClick={clearAll}>Clear all</TextButton>}
        {list && <IconButton icon="more" label="List actions" onClick={menuButton(() => listMenu(session, list))} />}
      </Bar>
      <Body>
        {id !== 'done' && <QuickAdd defaults={defaultsFor(data, id)} />}
        {open.length === 0 && (
          <Empty icon={smart ? SMART.find(([s]) => s === id)![1] : 'todo'} title={emptyTitle}>
            {emptyBody}
          </Empty>
        )}
        {open.map((s, i) => {
          const rows = (
            <ul className="-mx-3">
              {s.items.map((r) => (
                <ReminderRow key={r.id} reminder={r} where={smart && id !== 'all'} />
              ))}
            </ul>
          );
          return s.title === null ? (
            <div key={i}>{rows}</div>
          ) : (
            <Section key={s.title} title={s.title} count={s.items.length} danger={s.danger}>
              {rows}
            </Section>
          );
        })}
        {finished && (
          <Section title="Finished" count={finished.items.length} color="var(--color-tile)" action={<TextButton onClick={() => setShowDone(!showDone)}>{showDone ? 'Hide' : 'Show'}</TextButton>}>
            {showDone && (
              <ul className="-mx-3">
                {finished.items.map((r) => (
                  <ReminderRow key={r.id} reminder={r} />
                ))}
              </ul>
            )}
          </Section>
        )}
      </Body>
    </>
  );
}

/** Puts the cursor in the open list's quick add. False when there's none on screen. */
export function focusQuickAdd(): boolean {
  const input = document.querySelector<HTMLInputElement>('[data-quick-add]');
  input?.focus();
  return input !== null;
}
