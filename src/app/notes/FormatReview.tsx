import { useEffect, useState } from 'react';
import type { Block, Page } from '../../data/model';
import { applyFixes, FIX_LABELS, readForFixes, suggestFixes, type FixKind, type FormatFix } from '../../data/notes/formatFixes';
import { isContainer, titleOf, withDescendants } from '../../data/pages';
import type { Store } from '../../data/store';
import { flushAll, useSession } from '../session';
import { report, run, show, toast } from '../ui/host';
import { Icon } from '../ui/Icon';
import { Button, Drawer } from '../ui/overlays';

interface NoteFixes {
  page: Page;
  blocks: Block[];
  fixes: FormatFix[];
}

/** The notes in these pages: a note itself, or every note inside a notebook or folder. */
export function notesIn(pages: readonly Page[], ids: readonly string[]): Page[] {
  const inside = new Set(ids.flatMap((id) => withDescendants(pages, id)));
  return pages.filter((p) => inside.has(p.id) && p.trashedAt === null && !isContainer(p));
}

async function scan(store: Store, notes: readonly Page[]): Promise<NoteFixes[]> {
  const out: NoteFixes[] = [];
  for (const page of notes) {
    const { blocks, keepLines } = await readForFixes(store, page.id);
    const fixes = suggestFixes(blocks, keepLines);
    if (fixes.length > 0) out.push({ page, blocks, fixes });
  }
  return out;
}

/** How many lines the suggestions would change in these pages. */
export async function countFixes(store: Store, ids: readonly string[]): Promise<number> {
  return (await scan(store, notesIn(store.get().pages, ids))).reduce((n, f) => n + f.fixes.length, 0);
}

const group = (pageId: string, kind: FixKind) => `${pageId}:${kind}`;
const lines = (n: number) => `${n} line${n === 1 ? '' : 's'}`;

function FormatReview({ ids, close }: { ids: readonly string[]; close: () => void }) {
  const { store } = useSession();
  const [notes, setNotes] = useState<NoteFixes[] | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    // What's being typed counts as it is.
    void flushAll()
      .then(() => scan(store, notesIn(store.get().pages, ids)))
      .then((found) => current && setNotes(found), report);
    return () => {
      current = false;
    };
  }, [store, ids]);

  const chosen = (notes ?? []).map((n) => ({ pageId: n.page.id, blocks: n.blocks, fixes: n.fixes.filter((f) => !off.has(group(n.page.id, f.kind))) }));
  const total = chosen.reduce((n, c) => n + c.fixes.length, 0);
  const apply = run(async () => {
    const undo = await applyFixes(store, chosen);
    close();
    toast(`Fixed ${lines(total)}`, undo);
  });
  const flip = (key: string) => {
    const next = new Set(off);
    if (!next.delete(key)) next.add(key);
    setOff(next);
  };

  return (
    <Drawer
      title="Formatting suggestions" onClose={close}
      actions={
        <>
          <Button onClick={close}>{notes?.length === 0 ? 'Close' : 'Not now'}</Button>
          {notes && notes.length > 0 && <Button kind="filled" onClick={apply} disabled={total === 0}>{`Fix ${lines(total)}`}</Button>}
        </>
      }
    >
      {notes === null && <p className="text-on-surface-variant">Reading the notes…</p>}
      {notes?.length === 0 && <p className="text-on-surface-variant">Nothing to fix: these notes line up.</p>}
      {notes && notes.length > 0 && (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-on-surface-variant">Imports can bring lists, headings and indents in as plain typed text. Untick anything that should stay as it is.</p>
          {notes.map((n) => {
            const kinds = [...new Set(n.fixes.map((f) => f.kind))];
            return (
              <section key={n.page.id} className="rounded-card bg-card p-3">
                <h3 className="mb-1 truncate font-medium">{n.page.icon} {titleOf(n.page)}</h3>
                {kinds.map((kind) => {
                  const key = group(n.page.id, kind);
                  const list = n.fixes.filter((f) => f.kind === kind);
                  return (
                    <div key={kind}>
                      <div className="flex min-h-10 items-center gap-3">
                        <input type="checkbox" checked={!off.has(key)} onChange={() => flip(key)} aria-label={`${FIX_LABELS[kind]} in ${titleOf(n.page)}`} className="size-5 shrink-0 accent-[var(--color-primary)]" />
                        <span className="min-w-0 flex-1 text-sm">{FIX_LABELS[kind]}</span>
                        <button type="button" onClick={() => setShown(shown === key ? null : key)} aria-expanded={shown === key} className="flex items-center gap-1 rounded-full px-2 py-1 text-sm text-on-surface-variant hover:bg-card-hover">
                          {lines(list.length)}
                          <Icon name="right" size={14} className={`transition-transform ${shown === key ? 'rotate-90' : ''}`} />
                        </button>
                      </div>
                      {shown === key && (
                        <ul className="mb-2 ml-8 flex flex-col gap-1.5 text-xs">
                          {list.slice(0, 20).map((f) => (
                            <li key={f.blockId} className="rounded-xl bg-surface p-2">
                              <span className="block truncate whitespace-pre text-on-surface-variant line-through">{f.before.replaceAll('⏎', ' ⏎ ')}</span>
                              {f.after && <span className="block truncate whitespace-pre">{f.after}</span>}
                            </li>
                          ))}
                          {list.length > 20 && <li className="text-on-surface-variant">and {list.length - 20} more</li>}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </section>
            );
          })}
        </div>
      )}
    </Drawer>
  );
}

/** Suggests fixes for the notes in these pages, to take or leave. */
export const reviewFormatting = (ids: readonly string[]): void => show((close) => <FormatReview ids={ids} close={close} />);
