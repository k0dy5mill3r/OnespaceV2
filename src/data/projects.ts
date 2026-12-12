import type { Platform, SqlStatement } from '../platform';
import { daysBetween, shortDate } from './dates';
import { stableId } from './ids';
import { newId, type ExpenseCategory, type PhotoKind, type Project, type ProjectPhoto, type ProjectStatus } from './model';
import { newBlock, NOTE_IMAGES, readBlocks } from './notes/content';
import { pageRows, withDescendants } from './pages';
import { insert, nextSort, remove, update, upsert, type Snapshot, type Store } from './store';

export const PROJECT_PHOTOS = 'files/project_photos';

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = { IDEA: 'Idea', PLANNING: 'Planning', IN_PROGRESS: 'In progress', ON_HOLD: 'On hold', DONE: 'Done' };
export const PROJECT_STATUS_COLORS: Record<ProjectStatus, number> = { IDEA: 7, PLANNING: 4, IN_PROGRESS: 2, ON_HOLD: 6, DONE: 3 };
export const EXPENSE_LABELS: Record<ExpenseCategory, string> = {
  MATERIALS: 'Materials', LABOR: 'Labor', TOOLS: 'Tools', PERMITS: 'Permits', DELIVERY: 'Delivery', OTHER: 'Other',
};
export const PHOTO_LABELS: Record<PhotoKind, string> = {
  BEFORE: 'Before', PROGRESS: 'Progress', PURCHASED: 'Purchased', RECEIPT: 'Receipt', AFTER: 'After', NONE: 'No tag',
};

export const projectTitle = (p: Project): string => p.title.trim() || 'Untitled project';

export function timelineLabel(p: Project, now = Date.now()): string | null {
  if (p.status === 'DONE') return p.completedAt === null ? 'Finished' : `Finished ${shortDate(p.completedAt, now)}`;
  if (p.targetDate !== null) {
    const days = daysBetween(now, p.targetDate);
    if (days < -1) return `${-days} days past target`;
    if (days === -1) return '1 day past target';
    if (days === 0) return 'Due today';
    if (days === 1) return 'Due tomorrow';
    return days <= 30 ? `Due in ${days} days` : `Due ${shortDate(p.targetDate, now)}`;
  }
  if (p.startDate === null) return null;
  return `${daysBetween(now, p.startDate) > 0 ? 'Starts' : 'Started'} ${shortDate(p.startDate, now)}`;
}

export const isLate = (p: Project, now = Date.now()): boolean => p.status !== 'DONE' && p.targetDate !== null && daysBetween(now, p.targetDate) < 0;

export interface ProjectTotals {
  tasks: number;
  done: number;
  spent: number;
}

export function projectTotals(data: Pick<Snapshot, 'reminders' | 'project_expenses'>, id: string): ProjectTotals {
  const tasks = data.reminders.filter((r) => r.projectId === id && r.parentId === null);
  return {
    tasks: tasks.length,
    done: tasks.filter((t) => t.completedAt !== null).length,
    spent: data.project_expenses.reduce((sum, e) => sum + (e.projectId === id ? e.amountCents : 0), 0),
  };
}

export function draftProject(store: Store): Project {
  const now = Date.now();
  return {
    id: newId(), title: '', emoji: '🔨', colorIndex: 0, status: 'PLANNING', area: '', description: '', startDate: null, targetDate: null, budgetCents: null,
    completedAt: null, sortOrder: nextSort(store.get().projects), createdAt: now, updatedAt: now, pageId: null, iconPhoto: null,
  };
}

/** Saves a project and notes when it was finished. A form opened before the project got its note keeps the link. */
export function saveProject(store: Store, p: Project): Promise<void> {
  const old = store.get().projects.find((o) => o.id === p.id);
  const completedAt = p.status !== 'DONE' ? null : old?.status === 'DONE' ? old.completedAt : Date.now();
  return store.write([upsert('projects', { ...p, title: p.title.trim(), completedAt, updatedAt: Date.now(), pageId: p.pageId ?? old?.pageId ?? null })]);
}

/** Marks the project as changed along with whatever changed in it. */
export const writeInProject = (store: Store, projectId: string, statements: SqlStatement[]): Promise<void> =>
  store.write([...statements, update('projects', projectId, { updatedAt: Date.now() })]);

/** Deletes a project with its tasks, costs and photos. Linked notes stay, and its own note goes to the Notes trash. */
export async function deleteProject(store: Store, { files }: Platform, p: Project): Promise<void> {
  const { pages, project_photos } = store.get();
  const ideas = await store.db.query<{ file: string | null }>('SELECT file FROM project_ideas WHERE projectId = ?', [p.id]);
  const doomed = [...project_photos.filter((f) => f.projectId === p.id).map((f) => f.file), ...ideas.map((i) => i.file), p.iconPhoto];
  const now = Date.now();
  await store.write([
    { sql: 'DELETE FROM reminders WHERE projectId = ?', params: [p.id] },
    { sql: 'DELETE FROM reminders WHERE parentId IS NOT NULL AND parentId NOT IN (SELECT id FROM reminders)' },
    remove('projects', p.id),
    ...(p.pageId === null ? [] : withDescendants(pages, p.pageId).map((id) => update('pages', id, { trashedAt: now }))),
  ]);
  for (const file of doomed) if (file) await files.remove(`${PROJECT_PHOTOS}/${file}`);
}

export async function deleteProjectPhoto(store: Store, { files }: Platform, photo: ProjectPhoto): Promise<void> {
  await writeInProject(store, photo.projectId, [remove('project_photos', photo.id)]);
  await files.remove(`${PROJECT_PHOTOS}/${photo.file}`);
}

export const linkNote = (store: Store, projectId: string, pageId: string): Promise<void> =>
  writeInProject(store, projectId, [
    { sql: 'INSERT INTO project_notes (projectId, pageId, linkedAt) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', params: [projectId, pageId, Date.now()] },
  ]);

export const unlinkNote = (store: Store, projectId: string, pageId: string): Promise<void> =>
  writeInProject(store, projectId, [{ sql: 'DELETE FROM project_notes WHERE projectId = ? AND pageId = ?', params: [projectId, pageId] }]);

interface OldIdea {
  id: string;
  kind: string;
  text: string;
  url: string | null;
  file: string | null;
}

/**
 * The project's own note, made the first time it's opened. It lives inside the project and stays out of Notes.
 * Ideas that version 1.27 kept in the project move into it.
 */
export async function ensureNote(store: Store, { files }: Platform, project: Project): Promise<string> {
  const { pages } = store.get();
  const existing = pages.find((p) => p.id === project.pageId && p.trashedAt === null);
  const ideas = await store.db.query<OldIdea>('SELECT id, kind, text, url, file FROM project_ideas WHERE projectId = ? ORDER BY createdAt', [project.id]);
  if (existing && ideas.length === 0) return existing.id;

  const statements: SqlStatement[] = [];
  let id = existing?.id;
  let last = 0;
  if (id === undefined) {
    // The same id on every device, so two that open it before syncing don't end up with a note each.
    const fixed = stableId('project-note', project.id);
    const made = pageRows(pages, { id: pages.some((p) => p.id === fixed) ? newId() : fixed, parentId: null, title: 'Project Notes', icon: project.emoji, coverColor: project.colorIndex });
    const line = (n: number) => ({ id: stableId('project-line', made.id, String(n)) });
    id = made.id;
    last = 4;
    statements.push(
      insert('pages', { ...made.row, projectId: project.id }),
      insert('blocks', newBlock(id, 1, { ...line(1), type: 'H2', text: 'Ideas' })),
      insert('blocks', newBlock(id, 2, line(2))),
      insert('blocks', newBlock(id, 3, { ...line(3), type: 'H2', text: 'Notes' })),
      insert('blocks', newBlock(id, 4, line(4))),
      update('projects', project.id, { pageId: id }),
    );
  } else {
    last = (await readBlocks(store.db, id)).at(-1)?.sortOrder ?? 0;
  }
  const moved: string[] = [];
  for (const idea of ideas) {
    if (idea.kind === 'PHOTO' && idea.file) {
      try {
        await files.write(`${NOTE_IMAGES}/${idea.file}`, await files.read(`${PROJECT_PHOTOS}/${idea.file}`));
      } catch {
        continue; // The picture can't be copied now; the idea stays for next time.
      }
      moved.push(idea.file);
      statements.push(insert('blocks', newBlock(id, ++last, { type: 'IMAGE', text: idea.file })));
    } else if (idea.kind === 'LINK' && idea.url) {
      statements.push(insert('blocks', newBlock(id, ++last, { type: 'LINK', text: idea.url })));
    }
    for (const line of idea.text.split('\n')) if (line.trim()) statements.push(insert('blocks', newBlock(id, ++last, { text: line.trim() })));
    statements.push({ sql: 'DELETE FROM project_ideas WHERE id = ?', params: [idea.id] });
  }
  if (ideas.length > 0) statements.push(insert('blocks', newBlock(id, ++last)));
  await store.write(statements);
  for (const file of moved) await files.remove(`${PROJECT_PHOTOS}/${file}`);
  return id;
}

/** Gives a project an emoji or a photo, and removes the photo it no longer shows. The emoji stays under a photo, for the Kotlin app. */
export async function setProjectIcon(store: Store, { files }: Platform, p: Project, icon: { emoji: string; iconPhoto: string | null }): Promise<void> {
  await writeInProject(store, p.id, [update('projects', p.id, { emoji: icon.emoji || p.emoji, iconPhoto: icon.iconPhoto })]);
  if (p.iconPhoto && p.iconPhoto !== icon.iconPhoto) await files.remove(`${PROJECT_PHOTOS}/${p.iconPhoto}`);
}
