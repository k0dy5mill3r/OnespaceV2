import { useState } from 'react';
import { nearnessOf } from '../../data/countdowns';
import { daysBetween, formatDate, formatWeekdayShort, startOfDay } from '../../data/dates';
import { EXPENSE_CATEGORIES, newId, PHOTO_KINDS, PROJECT_STATUSES, type Project, type ProjectExpense, type ProjectPhoto } from '../../data/model';
import { pageTree, titleOf } from '../../data/pages';
import {
  deleteProject, deleteProjectPhoto, draftProject, ensureNote, EXPENSE_LABELS, isLate, linkNote, PHOTO_LABELS, PROJECT_PHOTOS, PROJECT_STATUS_COLORS, PROJECT_STATUS_LABELS,
  projectTitle, projectTotals, saveProject, setProjectIcon, timelineLabel, unlinkNote, writeInProject,
} from '../../data/projects';
import { formatMoney, moneyInput, parseMoney } from '../../data/region';
import { insert, remove, upsert } from '../../data/store';
import { IconButtonTile, IconFace } from '../iconPicker';
import { pickNote } from '../notes/pickers';
import { pickPictures, Picture, viewPicture } from '../pictures';
import { newReminder, QuickAdd, ReminderRow } from '../reminders/reminderParts';
import { go, hrefFor } from '../router';
import { useData, useNow, useSession, type Session } from '../session';
import { confirm, contextMenu, menuButton, report, run, show, toast, type MenuEntry } from '../ui/host';
import { Icon } from '../ui/Icon';
import { Button, Drawer, IconButton } from '../ui/overlays';
import { accent, Bar, Body, ColorInput, DateInput, Empty, Field, Form, NearCard, nearGrid, Pair, Panes, Pill, Ring, rowClass, Section, Select, TextArea, TextButton, TextInput, Tile } from '../ui/parts';

// ---------- Forms

function ProjectForm({ project, close }: { project: Project | null; close: () => void }) {
  const { store, platform } = useSession();
  const [p, setP] = useState(() => project ?? draftProject(store));
  const [budget, setBudget] = useState(moneyInput(p.budgetCents));
  const set = (changes: Partial<Project>) => setP((v) => ({ ...v, ...changes }));
  const badBudget = budget.trim() !== '' && parseMoney(budget) === null;
  const ready = p.title.trim() !== '' && !badBudget;
  const original = project?.iconPhoto ?? null;
  /** A photo picked here and not saved. */
  const forget = (file: string | null) => void (file && file !== original && platform.files.remove(`${PROJECT_PHOTOS}/${file}`).catch(report));
  const save = run(async () => {
    await saveProject(store, { ...p, budgetCents: parseMoney(budget), emoji: p.emoji || '🔨' });
    if (original && original !== p.iconPhoto) await platform.files.remove(`${PROJECT_PHOTOS}/${original}`);
    close();
    go('projects', p.id);
  });
  const cancel = () => {
    forget(p.iconPhoto);
    close();
  };
  return (
    <Drawer title={project ? 'Edit project' : 'New project'} onClose={cancel} actions={<><Button onClick={cancel}>Cancel</Button><Button kind="filled" disabled={!ready} onClick={save}>{project ? 'Save' : 'Add project'}</Button></>}>
      <Form>
        <div className="grid grid-cols-[3.5rem_1fr] items-end gap-3">
          <IconButtonTile
            value={p} dir={PROJECT_PHOTOS} label="Choose an icon"
            onPick={(icon) => {
              if (icon.iconPhoto !== p.iconPhoto) forget(p.iconPhoto);
              set(icon);
            }}
          />
          <TextInput label="Name" value={p.title} autoFocus={!project} placeholder="Build a deck" onChange={(title) => set({ title })} />
        </div>
        <Pair>
          <Select label="Stage" value={p.status} options={PROJECT_STATUSES.map((s) => [s, PROJECT_STATUS_LABELS[s]] as const)} onChange={(status) => set({ status })} />
          <TextInput label="Area" value={p.area} placeholder="Backyard" onChange={(area) => set({ area })} />
        </Pair>
        <Pair>
          <DateInput label="Start" value={p.startDate} onChange={(startDate) => set({ startDate })} />
          <DateInput label="Finish by" value={p.targetDate} onChange={(targetDate) => set({ targetDate })} />
        </Pair>
        <Field label="Budget">
          <input className="field" inputMode="decimal" aria-invalid={badBudget} value={budget} onChange={(e) => setBudget(e.target.value)} />
        </Field>
        {badBudget && <p className="text-sm text-error">Enter the budget as a number, like 2500.</p>}
        <ColorInput value={p.colorIndex} onChange={(colorIndex) => set({ colorIndex })} />
        <TextArea label="About this project" value={p.description} onChange={(description) => set({ description })} />
      </Form>
    </Drawer>
  );
}
export const newProject = (): void => show((close) => <ProjectForm project={null} close={close} />);

function ExpenseForm({ projectId, expense, close }: { projectId: string; expense: ProjectExpense | null; close: () => void }) {
  const { store } = useSession();
  const [e, setE] = useState<ProjectExpense>(() => expense ?? { id: newId(), projectId, title: '', amountCents: 0, category: 'MATERIALS', vendor: '', date: startOfDay(Date.now()), notes: '' });
  const [amount, setAmount] = useState(expense ? moneyInput(expense.amountCents) : '');
  const set = (changes: Partial<ProjectExpense>) => setE((v) => ({ ...v, ...changes }));
  const cents = parseMoney(amount);
  const save = run(async () => {
    await writeInProject(store, projectId, [upsert('project_expenses', { ...e, title: e.title.trim(), amountCents: cents! })]);
    close();
  });
  return (
    <Drawer title={expense ? 'Edit cost' : 'Add a cost'} onClose={close} actions={<><Button onClick={close}>Cancel</Button><Button kind="filled" disabled={cents === null || e.title.trim() === ''} onClick={save}>{expense ? 'Save' : 'Add cost'}</Button></>}>
      <Form>
        <TextInput label="What for" value={e.title} autoFocus={!expense} onChange={(title) => set({ title })} />
        <Pair>
          <TextInput label="Amount" inputMode="decimal" value={amount} onChange={setAmount} />
          <DateInput label="Date" value={e.date} onChange={(date) => date !== null && set({ date })} />
        </Pair>
        <Pair>
          <Select label="Kind" value={e.category} options={EXPENSE_CATEGORIES.map((c) => [c, EXPENSE_LABELS[c]] as const)} onChange={(category) => set({ category })} />
          <TextInput label="Store or person" value={e.vendor} onChange={(vendor) => set({ vendor })} />
        </Pair>
        <TextArea label="Details" value={e.notes} onChange={(notes) => set({ notes })} />
      </Form>
    </Drawer>
  );
}

function PhotoForm({ photo, close }: { photo: ProjectPhoto; close: () => void }) {
  const { store } = useSession();
  const [p, setP] = useState(photo);
  const save = run(async () => {
    await store.write([upsert('project_photos', p)]);
    close();
  });
  return (
    <Drawer title="Edit photo" onClose={close} actions={<><Button onClick={close}>Cancel</Button><Button kind="filled" onClick={save}>Save</Button></>}>
      <Form>
        <TextInput label="Caption" value={p.caption} autoFocus onChange={(caption) => setP({ ...p, caption })} />
        <Select label="Tag" value={p.kind} options={PHOTO_KINDS.map((k) => [k, PHOTO_LABELS[k]] as const)} onChange={(kind) => setP({ ...p, kind })} />
      </Form>
    </Drawer>
  );
}

// ---------- Actions

export function projectMenu({ store, platform }: Session, p: Project): MenuEntry[] {
  return [
    { label: 'Edit project', icon: 'edit', onSelect: () => show((close) => <ProjectForm project={p} close={close} />) },
    '-',
    ...PROJECT_STATUSES.map((s): MenuEntry => ({ label: PROJECT_STATUS_LABELS[s], checked: p.status === s, onSelect: run(() => saveProject(store, { ...p, status: s })) })),
    '-',
    {
      label: 'Delete project', icon: 'trash', danger: true,
      onSelect: () =>
        confirm({
          title: `Delete ${projectTitle(p)}?`, action: 'Delete project',
          body: "Its tasks, costs and photos are deleted and can't be brought back. Its own note moves to the trash in Notes, and linked notes stay.",
          onConfirm: async () => {
            go('projects');
            await deleteProject(store, platform, p);
          },
        }),
    },
  ];
}

/** A card's pill, as short as a countdown's: "Today", "Tomorrow", "7 days", "3 days late", "Finished". */
function nearPill(p: Project, days: number | null): string | null {
  if (p.status === 'DONE') return 'Finished';
  if (days === null) return null;
  if (days < 0) return days === -1 ? '1 day late' : `${-days} days late`;
  return days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `${days.toLocaleString()} days`;
}

// ---------- The view

const GROUPS: [string, Project['status'][]][] = [['Under way', ['IN_PROGRESS']], ['Planned', ['PLANNING', 'IDEA']], ['On hold', ['ON_HOLD']], ['Finished', ['DONE']]];

export function ProjectsView({ id }: { id: string | null }) {
  const session = useSession();
  const data = useData();
  const now = useNow();
  const open = data.projects.find((p) => p.id === id);
  return (
    <Panes
      open={open !== undefined}
      list={
        <>
          <Bar title="Projects">
            <IconButton icon="plus" label="New project" onClick={newProject} />
          </Bar>
          <Body narrow>
            {data.projects.length === 0 && (
              <Empty icon="hammer" title="Plan your first project" action={<Button kind="filled" onClick={newProject}>New project</Button>}>
                Keep its tasks, costs, photos and notes together, from first idea to finished.
              </Empty>
            )}
            {GROUPS.map(([title, statuses]) => {
              const projects = data.projects.filter((p) => statuses.includes(p.status));
              if (projects.length === 0) return null;
              return (
                <Section key={title} title={title} count={projects.length} color={accent(PROJECT_STATUS_COLORS[statuses[0]!])}>
                  <nav aria-label={title} className={nearGrid}>
                    {projects.map((p) => {
                      const { tasks, done } = projectTotals(data, p.id);
                      // The pill tells how near its target is; the bar how many of its tasks are done.
                      const days = p.targetDate === null ? null : daysBetween(now, p.targetDate);
                      const tone = p.status === 'DONE' || days === null ? 'later' : isLate(p, now) ? 'late' : nearnessOf(days);
                      const line = [p.targetDate === null ? '' : `${formatDate(p.targetDate)} · ${formatWeekdayShort(p.targetDate)}`, tasks > 0 ? `${done} of ${tasks} tasks` : p.area || PROJECT_STATUS_LABELS[p.status]];
                      return (
                        <NearCard
                          key={p.id} href={hrefFor('projects', p.id)} selected={p === open} onContextMenu={contextMenu(() => projectMenu(session, p))}
                          icon={<IconFace icon={p} dir={PROJECT_PHOTOS} />} tint={accent(p.colorIndex)} title={projectTitle(p)}
                          line={line.filter(Boolean).join(' · ')} pill={nearPill(p, days)} tone={tone} bar={tasks > 0 ? done / tasks : null}
                        />
                      );
                    })}
                  </nav>
                </Section>
              );
            })}
          </Body>
        </>
      }
      detail={open ? <ProjectDetail key={open.id} project={open} /> : <Empty icon="hammer" title="Pick a project to see it here" action={<Button kind="soft" onClick={newProject}>New project</Button>} />}
    />
  );
}

function ProjectDetail({ project: p }: { project: Project }) {
  const session = useSession();
  const { store, platform } = session;
  const data = useData();
  const now = useNow();
  const [showDone, setShowDone] = useState(false);
  const { tasks, done, spent } = projectTotals(data, p.id);
  const reminders = data.reminders.filter((r) => r.projectId === p.id && r.parentId === null);
  const visible = reminders.filter((r) => r.completedAt === null || showDone);
  const expenses = data.project_expenses.filter((e) => e.projectId === p.id);
  const photos = data.project_photos.filter((f) => f.projectId === p.id);
  const tree = pageTree(data.pages);
  const linked = data.project_notes.filter((n) => n.projectId === p.id).flatMap((n) => tree.byId.get(n.pageId) ?? []);
  const timeline = timelineLabel(p, now);

  const addPhotos = async () => {
    for (const { file, aspect } of await pickPictures(platform, PROJECT_PHOTOS, 2400)) {
      await writeInProject(store, p.id, [insert('project_photos', { id: newId(), projectId: p.id, file, aspect, caption: '', kind: p.status === 'DONE' ? 'AFTER' : 'PROGRESS', takenAt: Date.now() })]);
    }
  };
  const openNote = async () => go('notes', await ensureNote(store, platform, p));
  const addExpense = () => show((close) => <ExpenseForm projectId={p.id} expense={null} close={close} />);

  return (
    <>
      <Bar title={projectTitle(p)} onBack={() => go('projects')}>
        <IconButton icon="more" label="Project actions" onClick={menuButton(() => projectMenu(session, p))} />
      </Bar>
      <Body>
        <div className="rounded-card bg-card p-5">
          <div className="flex items-center gap-5">
            <Ring size={84} width={7} value={tasks === 0 ? (p.status === 'DONE' ? 1 : 0) : done / tasks} color={accent(p.colorIndex)}>
              <IconButtonTile value={p} dir={PROJECT_PHOTOS} size={52} label="Change icon" onPick={(icon) => void setProjectIcon(store, platform, p, icon).catch(report)} />
            </Ring>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap gap-1.5">
                <Pill color={accent(PROJECT_STATUS_COLORS[p.status])}>{PROJECT_STATUS_LABELS[p.status]}</Pill>
                {timeline && <Pill icon="calendar" {...(isLate(p, now) ? { color: 'var(--color-error)' } : {})}>{timeline}</Pill>}
                {p.area && <Pill>{p.area}</Pill>}
              </div>
              <p className="mt-2 text-on-surface-variant">{tasks === 0 ? 'No tasks yet' : `${done} of ${tasks} tasks done`}</p>
            </div>
          </div>
          {p.description && <p className="mt-4 whitespace-pre-wrap select-text">{p.description}</p>}
        </div>

        <Section title="Tasks" count={tasks - done} action={done > 0 && <TextButton onClick={() => setShowDone(!showDone)}>{showDone ? 'Hide finished' : `Show ${done} finished`}</TextButton>}>
          <QuickAdd placeholder="Add a task" defaults={{ projectId: p.id }} />
          <ul className="-mx-3 mt-2">
            {visible.map((r) => (
              <ReminderRow key={r.id} reminder={r} />
            ))}
          </ul>
        </Section>

        <Section title="Costs" count={expenses.length} action={<TextButton icon="plus" onClick={addExpense}>Add cost</TextButton>}>
          {(spent > 0 || p.budgetCents !== null) && <Budget spent={spent} budget={p.budgetCents} color={accent(p.colorIndex)} />}
          <ul className="-mx-3 mt-1">
            {expenses.map((e) => {
              const edit = () => show((close) => <ExpenseForm projectId={p.id} expense={e} close={close} />);
              const menu = (): MenuEntry[] => [
                { label: 'Edit', icon: 'edit', onSelect: edit },
                { label: 'Delete', icon: 'trash', danger: true, onSelect: run(async () => {
                  await writeInProject(store, p.id, [remove('project_expenses', e.id)]);
                  toast(`Deleted ${e.title}`, () => writeInProject(store, p.id, [upsert('project_expenses', e)]));
                }) },
              ];
              return (
                <li key={e.id} className={rowClass()} onContextMenu={contextMenu(menu)}>
                  <button type="button" onClick={edit} className="min-w-0 flex-1 rounded-lg text-left">
                    <span className="block truncate font-medium">{e.title}</span>
                    <span className="block truncate text-sm text-on-surface-variant">{[formatDate(e.date), e.vendor].filter(Boolean).join(', ')}</span>
                  </button>
                  <Pill>{EXPENSE_LABELS[e.category]}</Pill>
                  <span className="min-w-16 text-right font-medium">{formatMoney(e.amountCents)}</span>
                  <IconButton icon="more" label={`Actions for ${e.title}`} onClick={menuButton(menu)} className="-my-1 pointer-fine:hidden pointer-fine:group-hover:grid pointer-fine:group-focus-within:grid" />
                </li>
              );
            })}
          </ul>
        </Section>

        <Section title="Photos" count={photos.length} action={<TextButton icon="plus" onClick={run(addPhotos)}>Add photos</TextButton>}>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2.5">
            {photos.map((f) => {
              const path = `${PROJECT_PHOTOS}/${f.file}`;
              const menu = (): MenuEntry[] => [
                { label: 'Open', icon: 'open', onSelect: () => viewPicture(path, f.caption || 'Project photo') },
                { label: 'Caption and tag', icon: 'edit', onSelect: () => show((close) => <PhotoForm photo={f} close={close} />) },
                { label: 'Delete', icon: 'trash', danger: true, onSelect: () => confirm({ title: 'Delete this photo?', body: "It can't be brought back.", action: 'Delete photo', onConfirm: () => deleteProjectPhoto(store, platform, f) }) },
              ];
              return (
                <figure key={f.id} className="relative" onContextMenu={contextMenu(menu)}>
                  <button type="button" onClick={() => viewPicture(path, f.caption || 'Project photo')} aria-label={`Open ${f.caption || 'photo'}`} className="block w-full overflow-hidden rounded-2xl">
                    <Picture path={path} className="aspect-square w-full object-cover" />
                  </button>
                  <IconButton icon="more" label="Photo actions" onClick={menuButton(menu)} className="absolute top-1.5 right-1.5 size-8 bg-raised/85" />
                  <figcaption className="mt-1 truncate text-sm text-on-surface-variant">{f.caption || (f.kind === 'NONE' ? formatDate(f.takenAt) : PHOTO_LABELS[f.kind])}</figcaption>
                </figure>
              );
            })}
          </div>
          {photos.length === 0 && <p className="text-on-surface-variant">Before, during and after. Receipts fit here too.</p>}
        </Section>

        <Section title="Notes" count={linked.length + 1} action={<TextButton icon="link" onClick={() => pickNote('Link a note', new Set(linked.map((n) => n.id)), run2((pageId) => linkNote(store, p.id, pageId)))}>Link a note</TextButton>}>
          <div className="-mx-2">
            <button type="button" onClick={run(openNote)} className={rowClass()}>
              <Tile size={36}>
                <Icon name="note" size={18} />
              </Tile>
              <span className="flex-1 font-medium">Project notes</span>
              <Icon name="right" size={18} className="text-on-surface-variant" />
            </button>
            {linked.map((n) => {
              const menu = (): MenuEntry[] => [
                { label: 'Open', icon: 'open', onSelect: () => go('notes', n.id) },
                { label: 'Remove link', icon: 'close', onSelect: run(() => unlinkNote(store, p.id, n.id)) },
              ];
              return (
                <a key={n.id} href={hrefFor('notes', n.id)} className={rowClass()} onContextMenu={contextMenu(menu)}>
                  <Tile size={36}>{n.icon ?? <Icon name="link" size={18} />}</Tile>
                  <span className="min-w-0 flex-1 truncate font-medium">{titleOf(n)}</span>
                  <IconButton icon="more" label={`Actions for ${titleOf(n)}`} onClick={menuButton(menu)} className="-my-1" />
                </a>
              );
            })}
          </div>
        </Section>
      </Body>
    </>
  );
}

const run2 = (work: (value: string) => Promise<unknown>) => (value: string) => run(() => work(value))();

function Budget({ spent, budget, color }: { spent: number; budget: number | null; color: string }) {
  const over = budget !== null && spent > budget;
  return (
    <div className="rounded-card bg-card px-5 py-4">
      <p className="flex items-baseline justify-between gap-3">
        <span className="text-2xl font-semibold tracking-tight">{formatMoney(spent)}</span>
        {budget !== null && <span className={over ? 'font-medium text-error' : 'text-on-surface-variant'}>{over ? `${formatMoney(spent - budget)} over budget` : `${formatMoney(budget - spent)} left of ${formatMoney(budget)}`}</span>}
      </p>
      {budget !== null && budget > 0 && (
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-tile" role="meter" aria-label="Budget used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round((spent / budget) * 100))}>
          <div className="h-full rounded-full" style={{ width: `${Math.min(100, (spent / budget) * 100)}%`, background: over ? 'var(--color-error)' : color }} />
        </div>
      )}
    </div>
  );
}

export const newProjectTask = (session: Session, projectId: string): void => newReminder(session, { projectId }, 'New project task');
