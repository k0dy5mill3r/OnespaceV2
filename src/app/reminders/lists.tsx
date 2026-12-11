import { useState } from 'react';
import type { ReminderList } from '../../data/model';
import { clearCompleted, countIn, deleteList, saveList, sectionsFor } from '../../data/reminders';
import { nextSort, update } from '../../data/store';
import { go, hrefFor } from '../router';
import { useData, useNow, useSession, type Session } from '../session';
import { contextMenu, menuButton, run, show, toast, type MenuEntry } from '../ui/host';
import { Icon } from '../ui/Icon';
import { Button, Drawer, IconButton } from '../ui/overlays';
import { accent, Bar, Body, ColorInput, EmojiInput, Empty, Form, Ring, rowClass, Section, TextButton, TextInput, Tile } from '../ui/parts';
import { QuickAdd, ReminderRow } from './reminderParts';

function ListForm({ list, close }: { list: ReminderList | null; close: () => void }) {
  const { store } = useSession();
  const [value, setValue] = useState(() => ({ title: list?.title ?? '', emoji: list?.emoji ?? '📝', colorIndex: list?.colorIndex ?? store.get().reminder_lists.length % 8 }));
  const set = (changes: Partial<typeof value>) => setValue((v) => ({ ...v, ...changes }));
  const ready = value.title.trim() !== '';
  const save = run(async () => {
    const id = await saveList(store, { ...list, ...value, emoji: value.emoji || null });
    close();
    if (!list) go('reminders', id);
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
    finished && { label: 'Clear finished', icon: 'check', onSelect: run(async () => toast('Finished reminders cleared', await clearCompleted(store, list.id))) },
    '-',
    {
      label: 'Delete list', icon: 'trash', danger: true,
      onSelect: run(async () => {
        go('reminders');
        toast(`Deleted ${list.title} and what was in it`, await deleteList(store, list));
      }),
    },
  ];
}

/** The lists, and what's finished, under everything that's still to come. */
export function Lists({ selected }: { selected: string | null }) {
  const session = useSession();
  const data = useData();
  const finished = countIn(data, 'done');
  return (
    <Section title="Lists" count={data.reminder_lists.length} action={<TextButton icon="plus" onClick={newList}>New list</TextButton>}>
      <nav aria-label="Lists" className="-mx-2">
        {data.reminder_lists.map((list) => {
          const inList = data.reminders.filter((r) => r.listId === list.id && r.parentId === null);
          const open = inList.filter((r) => r.completedAt === null).length;
          return (
            <a key={list.id} href={hrefFor('reminders', list.id)} aria-current={selected === list.id ? 'page' : undefined} className={rowClass(selected === list.id)} onContextMenu={contextMenu(() => listMenu(session, list))}>
              <Tile size={36}>{list.emoji || list.title.slice(0, 1)}</Tile>
              <span className="min-w-0 flex-1 truncate font-medium">{list.title}</span>
              <span className="text-on-surface-variant">{open || ''}</span>
              <Ring size={22} width={3} value={inList.length === 0 ? 0 : 1 - open / inList.length} color={accent(list.colorIndex)} />
            </a>
          );
        })}
        <a href={hrefFor('reminders', 'done')} aria-current={selected === 'done' ? 'page' : undefined} className={rowClass(selected === 'done')}>
          <Tile size={36}>
            <Icon name="check" size={18} />
          </Tile>
          <span className="flex-1 font-medium">Finished</span>
          <span className="text-on-surface-variant">{finished || ''}</span>
        </a>
      </nav>
    </Section>
  );
}

/** One list, or everything finished for "done". */
export function ListDetail({ id }: { id: string }) {
  const session = useSession();
  const data = useData();
  const now = useNow();
  const [showDone, setShowDone] = useState(false);
  const list = data.reminder_lists.find((l) => l.id === id);
  const sections = sectionsFor(data, id, now);
  const finished = list ? sections.find((s) => s.title === 'Completed') : undefined;
  const open = sections.filter((s) => s !== finished);
  const clearAll = run(async () => toast('Finished reminders cleared', await clearCompleted(session.store, null)));
  return (
    <>
      <Bar title={list ? `${list.emoji ?? ''} ${list.title}`.trim() : 'Finished'} onBack={() => go('reminders')}>
        {!list && sections.length > 0 && <TextButton onClick={clearAll}>Clear all</TextButton>}
        {list && <IconButton icon="more" label="List actions" onClick={menuButton(() => listMenu(session, list))} />}
      </Bar>
      <Body>
        {list && <QuickAdd placeholder="Add a reminder" defaults={{ listId: id }} />}
        {open.length === 0 && (
          <Empty icon={list ? 'bell' : 'check'} title={list ? 'This list is clear' : 'Nothing finished yet'}>
            {list ? 'Add a reminder above. A day or time in the text sets when.' : 'Finished reminders stay here until you clear them.'}
          </Empty>
        )}
        {open.map((s, i) => {
          const rows = (
            <ul className="-mx-3">
              {s.items.map((r) => (
                <ReminderRow key={r.id} reminder={r} where={!list} />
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
