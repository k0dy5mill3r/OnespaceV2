import { useState, type FormEvent } from 'react';
import { addDays, formatTime, startOfDay } from '../../data/dates';
import { PRIORITIES, REMINDER_REPEATS, newId, type Priority, type Reminder, type ReminderRepeat } from '../../data/model';
import { projectTitle } from '../../data/projects';
import {
  completeReminder, deleteReminder, draftReminder, dueLabel, isOverdue, parseQuickAdd, quickAdd, saveReminder, subtasksOf, uncompleteReminder,
} from '../../data/reminders';
import { REMINDER_PHOTOS } from '../../data/startup';
import { insert, remove, update } from '../../data/store';
import { askForAlerts } from '../alerts';
import { getPrefs, setPref, useLayout, usePrefs } from '../layout';
import { pickPictures, Picture, viewPicture } from '../pictures';
import { useAutoForm, useData, useNow, useSession, type Session } from '../session';
import { contextMenu, menuButton, report, run, show, toast, type MenuEntry } from '../ui/host';
import { Icon } from '../ui/Icon';
import { Button, Drawer, IconButton } from '../ui/overlays';
import { accent, Check, DateInput, Form, Pair, Pill, rowClass, Section, Select, TextArea, TextButton, TextInput, TimeInput, Toggle } from '../ui/parts';

const REPEATS: Record<ReminderRepeat, string> = { NONE: 'Never', DAILY: 'Every day', WEEKDAYS: 'Every weekday', WEEKLY: 'Every week', MONTHLY: 'Every month', YEARLY: 'Every year' };
const PRIORITY_LABELS: Record<Priority, string> = { NONE: 'None', LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High' };
const PRIORITY_MARKS: Record<Priority, string> = { NONE: '', LOW: '!', MEDIUM: '!!', HIGH: '!!!' };

// ---------- Actions

export function toggleDone({ store }: Session, r: Reminder): void {
  if (r.completedAt !== null) return void uncompleteReminder(store, r).catch(report);
  completeReminder(store, r).then(({ undo, movedTo }) => {
    toast(movedTo === null ? `Done: ${r.title || 'to-do'}` : `Done. Next on ${dueLabel({ dueAt: movedTo, hasTime: false })?.toLowerCase()}`, undo);
  }, report);
}

export function removeReminder({ store }: Session, r: Reminder): void {
  deleteReminder(store, r).then((undo) => toast(`Deleted ${r.title || 'reminder'}`, undo), report);
}

export function reminderMenu(session: Session, r: Reminder): MenuEntry[] {
  const { store } = session;
  const move = (dueAt: number | null) => run(() => saveReminder(store, { ...r, dueAt: dueAt === null || !r.hasTime || r.dueAt === null ? dueAt : dueAt + (r.dueAt - startOfDay(r.dueAt)) }));
  const today = startOfDay(Date.now());
  return [
    { label: r.completedAt === null ? 'Mark done' : 'Mark not done', icon: 'check', onSelect: () => toggleDone(session, r) },
    { label: 'Edit', icon: 'edit', onSelect: () => openReminder(r.id) },
    { label: r.flagged ? 'Remove flag' : 'Flag', icon: 'flag', onSelect: run(() => store.write([update('reminders', r.id, { flagged: !r.flagged, updatedAt: Date.now() })])) },
    '-',
    { label: 'Due today', icon: 'clock', onSelect: move(today) },
    { label: 'Due tomorrow', onSelect: move(addDays(today, 1)), icon: 'clock' },
    { label: 'Due next week', onSelect: move(addDays(today, 7)), icon: 'clock' },
    r.dueAt !== null && { label: 'Remove date', icon: 'close', onSelect: move(null) },
    '-',
    { label: 'Delete', icon: 'trash', danger: true, onSelect: () => removeReminder(session, r) },
  ];
}

// ---------- Rows

/** `where` names the list or project, in places that mix several. */
export function ReminderRow({ reminder: r, onOpen, selected, where = false }: { reminder: Reminder; onOpen?: () => void; selected?: boolean; where?: boolean }) {
  const session = useSession();
  const data = useData();
  const now = useNow();
  const steps = subtasksOf(data.reminders, r.id);
  const due = dueLabel(r, now);
  const late = isOverdue(r, now);
  const list = data.reminder_lists.find((l) => l.id === r.listId);
  const project = data.projects.find((p) => p.id === r.projectId);
  const photos = data.reminder_photos.filter((p) => p.reminderId === r.id).length;
  const done = r.completedAt !== null;
  const menu = () => reminderMenu(session, r);
  // Computers have the room to list the subtasks themselves; phones keep 1.39.2's count. Not under one that's open beside the list, which has them already.
  const { size } = useLayout();
  const { foldedSubtasks } = usePrefs();
  const foldable = size !== 'phone' && !selected && steps.length > 0;
  const folded = foldedSubtasks.includes(r.id);
  const listed = foldable && !folded ? steps : [];
  return (
    <li className={`${rowClass(selected)} ${listed.length > 0 ? 'items-start!' : ''}`} onContextMenu={contextMenu(menu)}>
      <Check done={done} color={list ? accent(list.colorIndex) : project ? accent(project.colorIndex) : undefined} label={`${r.title || 'Untitled'}, done`} onClick={() => toggleDone(session, r)} />
      <div className="min-w-0 flex-1">
      <button type="button" onClick={onOpen ?? (() => openReminder(r.id))} className="-my-2.5 block w-full rounded-lg py-2.5 text-left">
        <span className={`block [overflow-wrap:anywhere] ${done ? 'text-on-surface-variant line-through' : ''}`}>
          {r.priority !== 'NONE' && <span className="mr-1.5 font-bold text-error" aria-label={`${PRIORITY_LABELS[r.priority]} priority`}>{PRIORITY_MARKS[r.priority]}</span>}
          {r.title || 'Untitled'}
        </span>
        {r.notes && <span className="block truncate text-sm text-on-surface-variant">{r.notes}</span>}
        {(due || steps.length > 0 || photos > 0 || where) && (
          <span className="mt-1 flex flex-wrap items-center gap-1.5 empty:hidden">
            {due && (
              <Pill {...(late ? { color: 'var(--color-error)' } : {})} icon={r.repeat === 'NONE' ? 'clock' : 'repeat'}>
                {due}
              </Pill>
            )}
            {steps.length > 0 && <Pill icon="todo">{`${steps.filter((s) => s.completedAt !== null).length} of ${steps.length}`}</Pill>}
            {photos > 0 && <Pill icon="photo">{photos}</Pill>}
            {where && project && <Pill color={accent(project.colorIndex)}>{projectTitle(project)}</Pill>}
            {where && !project && list && <Pill color={accent(list.colorIndex)}>{list.title}</Pill>}
          </span>
        )}
      </button>
      {listed.length > 0 && (
        <ul aria-label={`Subtasks of ${r.title || 'Untitled'}`} className="mt-3 space-y-1">
          {listed.map((st) => (
            <li key={st.id} className="flex items-center gap-2.5">
              <Check
                done={st.completedAt !== null} label={`${st.title || 'Untitled'}, done`}
                onClick={run(() => session.store.write([update('reminders', st.id, { completedAt: st.completedAt === null ? Date.now() : null, updatedAt: Date.now() })]))}
              />
              <span className={`min-w-0 flex-1 text-sm [overflow-wrap:anywhere] ${st.completedAt === null ? '' : 'text-on-surface-variant line-through'}`}>{st.title || 'Untitled'}</span>
            </li>
          ))}
        </ul>
      )}
      </div>
      {r.flagged && <Icon name="flag" size={18} className="text-accent-2" />}
      {foldable && <IconButton icon={folded ? 'right' : 'down'} size={18} label={folded ? 'Show subtasks' : 'Hide subtasks'} onClick={() => foldSubtasks(r.id, !folded)} className="-my-1" />}
      <IconButton icon="more" label={`Actions for ${r.title || 'this'}`} onClick={menuButton(menu)} className="-my-1 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100" />
    </li>
  );
}

/** Folds a reminder's subtasks away in lists, or opens them again. Only the newest 500 choices are kept. */
function foldSubtasks(id: string, fold: boolean): void {
  const rest = getPrefs().foldedSubtasks.filter((f) => f !== id);
  setPref('foldedSubtasks', fold ? [...rest, id].slice(-500) : rest);
}

/** Type and press Enter. Dates, times, !! and #flag are read from the text. */
export function QuickAdd({ defaults, placeholder = 'Add a to-do' }: { defaults: Partial<Reminder>; placeholder?: string }) {
  const session = useSession();
  const [text, setText] = useState('');
  const parsed = text.trim() ? parseQuickAdd(text) : null;
  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    setText('');
    quickAdd(session.store, text, defaults).then(
      (r) => r?.dueAt != null && askForAlerts(session),
      (error) => {
        setText(text);
        report(error);
      },
    );
  };
  return (
    <form onSubmit={add}>
      <div className="flex items-center gap-3 rounded-2xl bg-card px-3 focus-within:bg-raised focus-within:outline-2 focus-within:outline-primary">
        <Icon name="plus" className="text-on-surface-variant" />
        <input
          data-quick-add aria-label={placeholder} placeholder={`${placeholder}, like "Call Sam friday at 3pm"`} enterKeyHint="done" value={text}
          onChange={(e) => setText(e.target.value)} className="min-h-12 min-w-0 flex-1 bg-transparent text-ellipsis outline-none placeholder:text-on-surface-variant/80"
        />
        {text.trim() && (
          <button type="submit" className="rounded-full px-3 py-1.5 font-semibold text-primary hover:bg-primary/10">
            Add
          </button>
        )}
      </div>
      {parsed && (parsed.day !== null || parsed.priority !== 'NONE' || parsed.flagged) && (
        <p className="mt-2 flex flex-wrap items-center gap-1.5 px-3 text-sm text-on-surface-variant">
          <span>{parsed.title}</span>
          {parsed.day !== null && (
            <Pill icon="clock">
              {dueLabel({ dueAt: parsed.day, hasTime: false })}
              {parsed.time !== null && `, ${formatTime(startOfDay(parsed.day) + parsed.time * 60_000)}`}
            </Pill>
          )}
          {parsed.priority !== 'NONE' && <Pill color="var(--color-error)">{PRIORITY_LABELS[parsed.priority]} priority</Pill>}
          {parsed.flagged && <Pill icon="flag">Flagged</Pill>}
        </p>
      )}
    </form>
  );
}

// ---------- Editing

function Fields({ value: r, set, isNew = false }: { value: Reminder; set: (changes: Partial<Reminder>) => void; isNew?: boolean }) {
  const { reminder_lists: lists, projects } = useData();
  const home = r.projectId ? `p:${r.projectId}` : r.listId ? `l:${r.listId}` : '';
  return (
    <Form>
      <TextInput label="Title" value={r.title} autoFocus={isNew} onChange={(title) => set({ title })} />
      <Pair>
        <DateInput label="Date" value={r.dueAt} onChange={(day) => set(day === null ? { dueAt: null, hasTime: false, repeat: 'NONE' } : { dueAt: r.hasTime && r.dueAt ? day + (r.dueAt - startOfDay(r.dueAt)) : day })} />
        <TimeInput
          label="Time" at={r.dueAt ?? startOfDay(Date.now())} set={r.hasTime && r.dueAt !== null}
          onChange={(at) => set(at === null ? { hasTime: false, dueAt: r.dueAt === null ? null : startOfDay(r.dueAt) } : { hasTime: true, dueAt: at })}
        />
      </Pair>
      <Pair>
        <Select label="Repeat" value={r.repeat} options={REMINDER_REPEATS.map((v) => [v, REPEATS[v]] as const)} onChange={(repeat) => set({ repeat, ...(repeat !== 'NONE' && r.dueAt === null ? { dueAt: startOfDay(Date.now()) } : {}) })} />
        <Select label="Priority" value={r.priority} options={PRIORITIES.map((v) => [v, PRIORITY_LABELS[v]] as const)} onChange={(priority) => set({ priority })} />
      </Pair>
      <Select
        label="List or project" value={home}
        options={[
          ...(home === '' || !lists.some((l) => `l:${l.id}` === home) ? ([['', 'None']] as const) : []),
          ...lists.map((l) => [`l:${l.id}`, `${l.emoji ?? ''} ${l.title}`.trim()] as const),
          ...projects.filter((p) => p.status !== 'DONE' || p.id === r.projectId).map((p) => [`p:${p.id}`, `${p.emoji} ${projectTitle(p)}`] as const),
        ]}
        onChange={(to) => set({ listId: to.startsWith('l:') ? to.slice(2) : null, projectId: to.startsWith('p:') ? to.slice(2) : null })}
      />
      <Toggle label="Flagged" value={r.flagged} onChange={(flagged) => set({ flagged })} />
      <TextArea label="Details" value={r.notes} onChange={(notes) => set({ notes })} />
    </Form>
  );
}

/** An existing reminder. Changes save themselves. */
export function ReminderEditor({ reminder }: { reminder: Reminder }) {
  const session = useSession();
  const { store, platform } = session;
  const data = useData();
  const [value, set] = useAutoForm(reminder, async (r) => {
    await saveReminder(store, r);
    if (r.dueAt !== null && r.dueAt !== reminder.dueAt) askForAlerts(session);
  });
  const steps = subtasksOf(data.reminders, reminder.id);
  const photos = data.reminder_photos.filter((p) => p.reminderId === reminder.id);
  const [step, setStep] = useState('');
  const addPhotos = async () => {
    for (const { file, aspect } of await pickPictures(platform, REMINDER_PHOTOS)) {
      await store.write([insert('reminder_photos', { id: newId(), reminderId: reminder.id, file, aspect, createdAt: Date.now() })]);
    }
  };
  return (
    <div className="space-y-6">
      <Fields value={value} set={set} />
      <Section title="Subtasks" count={steps.length || undefined}>
        <ul>
          {steps.map((s) => (
            <li key={s.id} className={rowClass()}>
              <Check done={s.completedAt !== null} label={`${s.title}, done`} onClick={run(() => store.write([update('reminders', s.id, { completedAt: s.completedAt === null ? Date.now() : null, updatedAt: Date.now() })]))} />
              <span className={`flex-1 [overflow-wrap:anywhere] ${s.completedAt === null ? '' : 'text-on-surface-variant line-through'}`}>{s.title}</span>
              <IconButton icon="close" size={16} label={`Delete subtask ${s.title}`} onClick={() => removeReminder(session, s)} className="-my-2" />
            </li>
          ))}
        </ul>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!step.trim()) return;
            setStep('');
            saveReminder(store, draftReminder(store, { title: step, parentId: reminder.id })).catch(report);
          }}
        >
          <input className="field" aria-label="Add a subtask" placeholder="Add a subtask" enterKeyHint="done" value={step} onChange={(e) => setStep(e.target.value)} />
        </form>
      </Section>
      <Section title="Photos" count={photos.length || undefined} action={<TextButton icon="plus" onClick={run(addPhotos)}>Add photos</TextButton>}>
        {photos.length > 0 && (
          <div className="grid grid-cols-3 gap-2">
            {photos.map((p) => {
              const menu = (): MenuEntry[] => [
                { label: 'Open', icon: 'open', onSelect: () => viewPicture(`${REMINDER_PHOTOS}/${p.file}`) },
                { label: 'Remove photo', icon: 'trash', danger: true, onSelect: run(async () => {
                  await store.write([remove('reminder_photos', p.id)]);
                  toast('Photo removed', () => store.write([insert('reminder_photos', p)]));
                }) },
              ];
              return (
                <div key={p.id} className="relative" onContextMenu={contextMenu(menu)}>
                  <button type="button" aria-label="Open photo" onClick={() => viewPicture(`${REMINDER_PHOTOS}/${p.file}`)} className="block w-full overflow-hidden rounded-2xl">
                    <Picture path={`${REMINDER_PHOTOS}/${p.file}`} className="aspect-square w-full object-cover" />
                  </button>
                  <IconButton icon="more" label="Photo actions" onClick={menuButton(menu)} className="absolute top-1 right-1 size-8 bg-raised/85" />
                </div>
              );
            })}
          </div>
        )}
      </Section>
    </div>
  );
}

function ReminderDrawer({ id, close }: { id: string; close: () => void }) {
  const session = useSession();
  const reminder = useData().reminders.find((r) => r.id === id);
  if (!reminder) return null;
  return (
    <Drawer
      title={reminder.dueAt === null ? 'To-do' : 'Reminder'} onClose={close}
      actions={
        <>
          <Button
            onClick={() => {
              close();
              removeReminder(session, reminder);
            }}
          >
            Delete
          </Button>
          <Button kind="filled" onClick={close}>Done</Button>
        </>
      }
    >
      <ReminderEditor reminder={reminder} />
    </Drawer>
  );
}
export const openReminder = (id: string): void => show((close) => <ReminderDrawer id={id} close={close} />);

function NewReminder({ title, defaults, onAdded, close }: { title: string; defaults: Partial<Reminder>; onAdded?: ((id: string) => void) | undefined; close: () => void }) {
  const session = useSession();
  const [value, setValue] = useState(() => draftReminder(session.store, defaults));
  const ready = value.title.trim() !== '';
  const add = () => {
    if (!ready) return;
    saveReminder(session.store, value).then(() => {
      close();
      if (value.dueAt !== null) askForAlerts(session);
      onAdded?.(value.id);
    }, report);
  };
  return (
    <Drawer title={title} onClose={close} actions={<><Button onClick={close}>Cancel</Button><Button kind="filled" disabled={!ready} onClick={add}>Add</Button></>}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <Fields value={value} set={(changes) => setValue((v) => ({ ...v, ...changes }))} isNew />
        {/* Lets Enter in the title add it. */}
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
      </form>
    </Drawer>
  );
}

/** Opens a form for a new reminder. Without a list or project it goes in the first list. */
export function newReminder({ store }: Session, defaults: Partial<Reminder> = {}, title = 'New reminder', onAdded?: (id: string) => void): void {
  const listId = defaults.projectId ? null : (defaults.listId ?? store.get().reminder_lists[0]?.id ?? null);
  show((close) => <NewReminder title={title} defaults={{ ...defaults, listId }} onAdded={onAdded} close={close} />);
}
