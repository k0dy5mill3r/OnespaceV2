import { useEffect, useRef, useState } from 'react';
import { IMPORT_DIR } from '../../data/import/notes';
import {
  connectOneNote, disconnectOneNote, importOneNote, isCancelled, oneNoteAccess, oneNoteClient, oneNoteSummary,
  type OneNoteClient, type OneNotePick, type OneNoteProgress, type OnNotebook, type OnPart,
} from '../../data/import/onenoteAccount';
import { messageOf } from '../messageOf';
import { scaleTo } from '../pictures';
import { useSession } from '../session';
import { Icon } from '../ui/Icon';
import { Button, Dialog } from '../ui/overlays';

/** "Sign in to Microsoft" in Import notes: pick OneNote notebooks or sections, and watch them come in. */

type Step =
  | { kind: 'signing' }
  | { kind: 'loading' }
  | { kind: 'pick'; notebooks: OnNotebook[] }
  | { kind: 'importing'; progress: OneNoteProgress }
  | { kind: 'failed'; title: string; message: string };

export interface OneNoteDone {
  title: string;
  body: string;
  notebookId: string | null;
}

const waitText = (seconds: number) => (seconds >= 90 ? `${Math.round(seconds / 60)} minutes` : `${seconds} seconds`);

export function OneNoteFlow({ back, finish }: { back: () => void; finish: (done: OneNoteDone) => void }) {
  const { store, platform, device } = useSession();
  const [step, setStep] = useState<Step>({ kind: 'loading' });
  const work = useRef<AbortController | null>(null);
  const client = useRef<OneNoteClient | null>(null);
  const started = useRef(false);

  const stop = () => work.current?.abort();
  const fresh = () => {
    stop();
    work.current = new AbortController();
    return work.current.signal;
  };

  const open = async (signIn: boolean) => {
    const signal = fresh();
    try {
      let access = signIn ? null : oneNoteAccess(platform, device);
      if (!access) {
        setStep({ kind: 'signing' });
        access = await connectOneNote(platform, device, signal);
        if (!access) return back();
      }
      setStep({ kind: 'loading' });
      client.current = oneNoteClient(platform, access, signal);
      const notebooks = await client.current.notebooks();
      setStep(
        notebooks.length > 0
          ? { kind: 'pick', notebooks }
          : { kind: 'failed', title: 'No notebooks found', message: "This Microsoft account doesn't have any OneNote notebooks. If yours are in a different account, sign out and try again." },
      );
    } catch (error) {
      if (!isCancelled(error)) setStep({ kind: 'failed', title: "Couldn't read OneNote", message: messageOf(error) });
    }
  };

  const first = useRef(open);
  useEffect(() => {
    // Once, even where React runs effects twice: signing in opens the browser.
    if (started.current) return;
    started.current = true;
    void first.current(false);
  }, []);

  const run = async (picks: readonly OneNotePick[]) => {
    const signal = fresh();
    const access = oneNoteAccess(platform, device);
    if (!access) return void open(true);
    setStep({ kind: 'importing', progress: { label: 'Starting…', done: 0, total: 0 } });
    let progress: OneNoteProgress = { label: '', done: 0, total: 0 };
    const importer = oneNoteClient(platform, access, signal, (seconds) =>
      setStep({ kind: 'importing', progress: { ...progress, label: `Microsoft asked Onespace to slow down. Continuing in ${waitText(seconds)}…` } }),
    );
    try {
      await platform.files.remove(IMPORT_DIR);
      const result = await importOneNote(store, platform, importer, picks, scaleTo(2048), (p) => {
        progress = p;
        setStep({ kind: 'importing', progress: p });
      }, signal);
      finish({ title: result.pagesMissed > 0 ? 'Import finished, with gaps' : 'Imported', body: oneNoteSummary(result), notebookId: result.notebookId });
    } catch (error) {
      if (isCancelled(error)) finish({ title: 'Import cancelled', body: 'Nothing was added.', notebookId: null });
      else setStep({ kind: 'failed', title: 'Import stopped', message: `${messageOf(error)} Nothing was added.` });
    } finally {
      await platform.files.remove(IMPORT_DIR).catch(() => undefined);
    }
  };

  const cancel = () => {
    stop();
    back();
  };
  const signOut = async () => {
    stop();
    await disconnectOneNote(device);
    back();
  };

  switch (step.kind) {
    case 'signing':
    case 'loading':
      return (
        <Dialog key={step.kind} title="Import from OneNote" onClose={cancel} actions={<Button onClick={cancel}>Cancel</Button>}>
          <p>{step.kind === 'signing' ? 'Finish signing in to Microsoft in your browser…' : 'Finding your notebooks…'}</p>
        </Dialog>
      );
    case 'failed':
      return (
        <Dialog
          key="failed" title={step.title} onClose={cancel}
          actions={
            <>
              <Button onClick={cancel}>Back</Button>
              <Button kind="filled" onClick={() => void open(true)}>Sign in again</Button>
            </>
          }
        >
          <p>{step.message}</p>
        </Dialog>
      );
    case 'importing': {
      const { label, done, total } = step.progress;
      return (
        <Dialog key="importing" title="Importing from OneNote" actions={<Button onClick={stop}>Cancel</Button>}>
          {total > 0 && (
            <>
              <div className="h-1.5 overflow-hidden rounded-full bg-card" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
                <div className="h-full bg-primary" style={{ width: `${(100 * done) / total}%` }} />
              </div>
              <p className="font-medium text-on-surface">Page {done} of {total}</p>
            </>
          )}
          <p className="line-clamp-3">{label}</p>
          <p className="text-sm">Microsoft limits how fast OneNote can be read, so big notebooks take a while. Keep Onespace open until it's done.</p>
        </Dialog>
      );
    }
    case 'pick':
      return <Picker notebooks={step.notebooks} client={client.current!} onCancel={cancel} onSignOut={() => void signOut()} onImport={(picks) => void run(picks)} />;
  }
}

function Picker({ notebooks, client, onCancel, onSignOut, onImport }: {
  notebooks: OnNotebook[];
  client: OneNoteClient;
  onCancel: () => void;
  onSignOut: () => void;
  onImport: (picks: OneNotePick[]) => void;
}) {
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set());
  const [chosen, setChosen] = useState<ReadonlyMap<string, ReadonlySet<string>>>(new Map());
  const [parts, setParts] = useState<ReadonlyMap<string, OnPart[] | 'loading' | { error: string }>>(new Map());
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());

  const flipNotebook = (id: string) => {
    const next = new Set(whole);
    if (!next.delete(id)) next.add(id);
    setWhole(next);
    setChosen(new Map([...chosen].filter(([nb]) => nb !== id)));
  };
  const flipPart = (nb: string, part: string) => {
    const list = parts.get(nb);
    const all = Array.isArray(list) ? list.map((p) => p.id) : [];
    const now = new Set(whole.has(nb) ? all : (chosen.get(nb) ?? []));
    if (!now.delete(part)) now.add(part);
    const rest = new Set(whole);
    rest.delete(nb);
    // Every section ticked is the whole notebook, groups and sections added later included.
    if (all.length > 0 && all.every((p) => now.has(p))) {
      rest.add(nb);
      now.clear();
    }
    setWhole(rest);
    setChosen(new Map([...chosen].filter(([id]) => id !== nb)).set(nb, now));
  };
  const unfold = async (nb: string) => {
    const next = new Set(shown);
    if (!next.delete(nb)) next.add(nb);
    setShown(next);
    const known = parts.get(nb);
    if (known === 'loading' || Array.isArray(known)) return;
    setParts((m) => new Map(m).set(nb, 'loading'));
    try {
      const list = await client.parts({ kind: 'notebook', id: nb });
      setParts((m) => new Map(m).set(nb, list));
    } catch (error) {
      if (!isCancelled(error)) setParts((m) => new Map(m).set(nb, { error: messageOf(error) }));
    }
  };

  const picks = notebooks.flatMap((notebook): OneNotePick[] => {
    if (whole.has(notebook.id)) return [{ notebook, parts: null }];
    const list = parts.get(notebook.id);
    const ids = chosen.get(notebook.id);
    const some = Array.isArray(list) && ids ? list.filter((p) => ids.has(p.id)) : [];
    return some.length > 0 ? [{ notebook, parts: some }] : [];
  });
  const box = 'size-5 shrink-0 accent-[var(--color-primary)]';

  return (
    <Dialog
      key="pick" title="Import from OneNote" onClose={onCancel}
      actions={
        <>
          <Button onClick={onSignOut}>Sign out</Button>
          <Button onClick={onCancel}>Cancel</Button>
          <Button kind="filled" disabled={picks.length === 0} onClick={() => onImport(picks)}>Import</Button>
        </>
      }
    >
      <p>Choose whole notebooks, or open one to choose its sections. They come in as a new notebook, with OneNote's sections and sub-pages.</p>
      <div className="scroll max-h-[50dvh] space-y-1">
        {notebooks.map((nb) => {
          const list = parts.get(nb.id);
          const open = shown.has(nb.id);
          return (
            <div key={nb.id}>
              <div className="flex min-h-11 items-center gap-3">
                <input type="checkbox" checked={whole.has(nb.id)} onChange={() => flipNotebook(nb.id)} aria-label={nb.name || 'Untitled notebook'} className={box} />
                <span className="min-w-0 flex-1 truncate text-on-surface">📓 {nb.name || 'Untitled notebook'}</span>
                <button type="button" onClick={() => void unfold(nb.id)} aria-expanded={open} className="flex items-center gap-1 rounded-full px-2 py-1 text-sm hover:bg-card-hover">
                  Sections
                  <Icon name="right" size={14} className={`transition-transform ${open ? 'rotate-90' : ''}`} />
                </button>
              </div>
              {open && (
                <div className="ml-8">
                  {list === 'loading' || list === undefined ? (
                    <p className="py-2 text-sm">Finding its sections…</p>
                  ) : 'error' in list ? (
                    <p className="py-2 text-sm">{list.error}</p>
                  ) : list.length === 0 ? (
                    <p className="py-2 text-sm">No sections.</p>
                  ) : (
                    list.map((part) => (
                      <label key={part.id} className="flex min-h-10 items-center gap-3">
                        <input type="checkbox" checked={whole.has(nb.id) || chosen.get(nb.id)?.has(part.id) === true} onChange={() => flipPart(nb.id, part.id)} className={box} />
                        <span className="min-w-0 flex-1 truncate">{part.kind === 'group' ? '📁' : '📑'} {part.name || 'Untitled section'}</span>
                      </label>
                    ))
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Dialog>
  );
}
