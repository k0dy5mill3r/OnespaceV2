import { useEffect, useState } from 'react';
import { isPast, landsOn } from '../data/countdowns';
import type { Countdown, Page, UpkeepLog } from '../data/model';
import { isContainer, titleOf } from '../data/pages';
import { projectTitle } from '../data/projects';
import { searchNotes } from '../data/search';
import type { Snapshot } from '../data/store';
import { upkeepItems, type DueTask } from '../data/upkeep';
import { CountdownCard } from './countdowns/CountdownsView';
import { NotePreview } from './notes/blockStyles';
import { PageTile } from './notes/pickers';
import { setPref } from './layout';
import { go, useRoute, type Route } from './router';
import { useData, useNow, useSession } from './session';
import { report } from './ui/host';
import { Button, IconButton } from './ui/overlays';
import { Bar, Body, Choices, rowClass, Section } from './ui/parts';
import { LogRow, TaskRow } from './upkeep/UpkeepView';

type Tab = 'notes' | 'upkeep' | 'countdowns';
const TABS = [['notes', 'Notes'], ['upkeep', 'Upkeep'], ['countdowns', 'Countdowns']] as const;
const RECENT = 8;

/** The name of what's open, which other things may mention. */
function subjectOf(data: Snapshot, { view, id }: Route): string | null {
  const name = (
    view === 'projects' ? data.projects.find((p) => p.id === id)?.title
    : view === 'upkeep' ? data.assets.find((a) => a.id === id)?.name
    : view === 'countdowns' ? data.countdowns.find((c) => c.id === id)?.title
    : view === 'notes' ? data.pages.find((p) => p.id === id)?.title
    : view === 'reminders' ? data.reminders.find((r) => r.id === id)?.title
    : undefined
  )?.trim();
  return name && name.length > 2 ? name : null;
}

/** Either names the other, so "Deck" finds "Stain the deck" and the other way round. */
function mentions(subject: string | null, ...names: string[]): boolean {
  if (!subject) return false;
  const a = subject.toLowerCase();
  return names.some((name) => {
    const b = name.trim().toLowerCase();
    return b.length > 2 && (a.includes(b) || b.includes(a));
  });
}

/** Notes linked to what's open, through a project. */
function linkedNotes(data: Snapshot, { view, id }: Route): Set<string> {
  const projects = view === 'projects' ? [id] : view === 'notes' ? [...data.project_notes.filter((n) => n.pageId === id).map((n) => n.projectId), ...data.projects.filter((p) => p.pageId === id).map((p) => p.id)] : [];
  return new Set([
    ...data.project_notes.filter((n) => projects.includes(n.projectId)).map((n) => n.pageId),
    ...data.projects.flatMap((p) => (projects.includes(p.id) && p.pageId ? [p.pageId] : [])),
  ]);
}

/** The third column on ultrawide windows: notes, upkeep and countdowns beside whatever is open. */
export function Inspector() {
  const route = useRoute();
  const [tab, setTab] = useState<Tab>('notes');
  const [noteId, setNoteId] = useState<string | null>(null);
  const data = useData();
  const note = data.pages.find((p) => p.id === noteId && p.trashedAt === null && p.id !== route.id);
  // Looking at a view again in the side panel would only repeat it.
  const shown = tab === route.view && route.id === null ? (tab === 'notes' ? 'upkeep' : 'notes') : tab;
  return (
    <aside aria-label="Side panel" className="sheet my-2 mr-2 flex w-[21.5rem] shrink-0 flex-col overflow-hidden rounded-card border border-line bg-surface">
      {note ? (
        <>
          <Bar
            inner
            title={
              <span className="flex items-center gap-1">
                <IconButton icon="back" label="Back to the side panel" onClick={() => setNoteId(null)} className="-ml-2" />
                <span className="truncate">{titleOf(note)}</span>
              </span>
            }
          >
            <IconButton icon="open" label="Open this note" onClick={() => go('notes', note.id)} />
          </Bar>
          <Body narrow>
            <NotePreview key={note.id} pageId={note.id} />
          </Body>
        </>
      ) : (
        <>
          <Bar inner title="Alongside">
            <IconButton icon="close" label="Close the side panel" onClick={() => setPref('inspector', false)} />
          </Bar>
          <Body narrow>
            <Choices label="Show" value={shown} options={TABS} onChange={setTab} />
            {shown === 'notes' ? <NotesTab route={route} onOpen={setNoteId} /> : shown === 'upkeep' ? <UpkeepTab route={route} /> : <CountdownsTab route={route} />}
          </Body>
        </>
      )}
    </aside>
  );
}

const Nothing = ({ children, action }: { children: string; action: () => void }) => (
  <div className="space-y-2 text-center text-on-surface-variant">
    <p>{children}</p>
    <Button onClick={action}>Open</Button>
  </div>
);

function NotesTab({ route, onOpen }: { route: Route; onOpen: (id: string) => void }) {
  const { store } = useSession();
  const data = useData();
  const subject = subjectOf(data, route);
  const [mentioned, setMentioned] = useState<string[]>([]);
  useEffect(() => {
    let current = true;
    (subject ? searchNotes(store, subject, RECENT) : Promise.resolve([])).then((hits) => current && setMentioned(hits.map((h) => h.page.id)), report);
    return () => {
      current = false;
    };
  }, [store, subject]);
  const linked = new Set([...linkedNotes(data, route), ...mentioned]);
  const notes = data.pages.filter((p) => p.trashedAt === null && !isContainer(p) && p.id !== route.id).sort((a, b) => b.updatedAt - a.updatedAt);
  const related = notes.filter((p) => linked.has(p.id));
  const recent = notes.filter((p) => !linked.has(p.id) && p.projectId === null).slice(0, RECENT);
  const rows = (list: Page[]) => (
    <div className="-mx-2">
      {list.map((p) => {
        const project = data.projects.find((o) => o.id === p.projectId);
        return (
          <button key={p.id} type="button" onClick={() => onOpen(p.id)} className={rowClass()}>
            <PageTile page={p} />
            <span className="min-w-0 flex-1 truncate font-medium">{project ? `${projectTitle(project)} notes` : titleOf(p)}</span>
          </button>
        );
      })}
    </div>
  );
  return (
    <>
      {related.length > 0 && <Section title="Related">{rows(related)}</Section>}
      {recent.length > 0 && <Section title="Recent">{rows(recent)}</Section>}
      {notes.length === 0 && <Nothing action={() => go('notes')}>Your notes show here to read beside your work.</Nothing>}
    </>
  );
}

function UpkeepTab({ route }: { route: Route }) {
  const data = useData();
  const now = useNow();
  const subject = subjectOf(data, route);
  const items = upkeepItems(data, now);
  const related = items.filter((i) => (route.view === 'upkeep' ? i.id === route.id : i.asset && mentions(subject, i.name)));
  const ids = new Set(related.map((i) => i.id));
  const tasks = (list: DueTask[]) => (
    <ul className="-mx-3">
      {list.map((t) => (
        <TaskRow key={t.task.id} due={t} where />
      ))}
    </ul>
  );
  const logs = (list: readonly UpkeepLog[]) => (
    <ul className="-mx-3">
      {list.map((l) => (
        <LogRow key={l.id} log={l} asset={data.assets.find((a) => a.id === l.assetId) ?? null} />
      ))}
    </ul>
  );
  const relatedLogs = related.flatMap((i) => i.logs);
  const relatedTasks = related.flatMap((i) => i.tasks);
  const others = items.filter((i) => !ids.has(i.id));
  const due = others.flatMap((i) => i.tasks).sort((a, b) => a.due - b.due).slice(0, 5);
  const recent = data.upkeep_logs.filter((l) => !relatedLogs.includes(l)).slice(0, RECENT);
  return (
    <>
      {relatedLogs.length > 0 && <Section title="Related work">{logs(relatedLogs.slice(0, RECENT))}</Section>}
      {relatedTasks.length > 0 && route.view !== 'upkeep' && <Section title="Related tasks">{tasks(relatedTasks)}</Section>}
      {due.length > 0 && <Section title="Next up">{tasks(due)}</Section>}
      {recent.length > 0 && <Section title="Recent work">{logs(recent)}</Section>}
      {items.length === 0 && <Nothing action={() => go('upkeep')}>Upkeep tasks and their history show here.</Nothing>}
    </>
  );
}

function CountdownsTab({ route }: { route: Route }) {
  const data = useData();
  const now = useNow();
  const subject = subjectOf(data, route);
  const ahead = data.countdowns.filter((c) => !isPast(c, now) && !(route.view === 'countdowns' && c.id === route.id)).sort((a, b) => landsOn(a, now) - landsOn(b, now));
  const related = ahead.filter((c) => mentions(subject, c.title));
  const others = ahead.filter((c) => !related.includes(c)).slice(0, RECENT);
  const grid = (list: Countdown[]) => (
    <div className="grid grid-cols-2 gap-3">
      {list.map((c) => (
        <CountdownCard key={c.id} countdown={c} />
      ))}
    </div>
  );
  return (
    <>
      {related.length > 0 && <Section title="Related">{grid(related)}</Section>}
      {others.length > 0 && <Section title="Coming up">{grid(others)}</Section>}
      {ahead.length === 0 && <Nothing action={() => go('countdowns')}>Countdowns show here as they get nearer.</Nothing>}
    </>
  );
}
