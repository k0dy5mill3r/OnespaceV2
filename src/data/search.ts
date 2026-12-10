import { titleOf } from './pages';
import type { Page } from './model';
import type { Store } from './store';

const wordsOf = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean);

/** True when every word of the query appears somewhere in the fields. */
export function matchesAll(query: string, ...fields: (string | null | undefined)[]): boolean {
  const text = fields.filter(Boolean).join(' \0 ').toLowerCase();
  return wordsOf(query).every((w) => text.includes(w));
}

export interface NoteHit {
  page: Page;
  /** The first line that matched, unless only the title did. */
  line: string | null;
}

/** Notes, folders and notebooks by title and by everything typed in them, title matches first. */
export async function searchNotes(store: Store, query: string, limit = 50): Promise<NoteHit[]> {
  const words = wordsOf(query);
  if (words.length === 0) return [];
  const longest = words.reduce((a, b) => (b.length > a.length ? b : a));
  // The database finds the longest word; the others must be in the title or text too.
  const found = await store.db.query<{ pageId: string }>(
    `SELECT DISTINCT blocks.pageId AS pageId FROM blocks JOIN pages ON pages.id = blocks.pageId
     WHERE pages.trashedAt IS NULL AND pages.projectId IS NULL AND blocks.type != 'IMAGE' AND blocks.text LIKE ? ESCAPE '\\'
     ORDER BY pages.updatedAt DESC LIMIT 200`,
    [`%${longest.replace(/[\\%_]/g, '\\$&')}%`],
  );
  const pages = store.get().pages.filter((p) => p.trashedAt === null && p.projectId === null);
  const byTitle = pages.filter((p) => matchesAll(longest, titleOf(p)));
  const candidates = new Set([...byTitle.map((p) => p.id), ...found.map((f) => f.pageId)]);
  const text = new Map<string, string[]>();
  const list = [...candidates];
  for (let i = 0; i < list.length; i += 500) {
    const part = list.slice(i, i + 500);
    const rows = await store.db.query<{ pageId: string; text: string }>(
      `SELECT pageId, text FROM blocks WHERE type != 'IMAGE' AND text != '' AND pageId IN (${part.map(() => '?').join(', ')}) ORDER BY sortOrder`,
      part,
    );
    for (const r of rows) text.set(r.pageId, [...(text.get(r.pageId) ?? []), r.text]);
  }
  return pages
    .filter((p) => candidates.has(p.id) && matchesAll(query, p.title, ...(text.get(p.id) ?? [])))
    .map((page) => ({ page, line: text.get(page.id)?.find((l) => words.some((w) => l.toLowerCase().includes(w))) ?? null, inTitle: matchesAll(query, page.title) }))
    .sort((a, b) => Number(b.inTitle) - Number(a.inTitle) || b.page.updatedAt - a.page.updatedAt)
    .slice(0, limit)
    .map(({ page, line }) => ({ page, line }));
}
