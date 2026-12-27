import type { Platform } from '../../platform';
import type { Device } from '../device';
import { encodeInk, type Stroke } from '../notes/ink';
import { newBlock, NOTE_IMAGES } from '../notes/content';
import { newId } from '../model';
import { pageTree, tidyContainers } from '../pages';
import { nextSort, type Store } from '../store';
import { keepSignedIn, signIn, type AccessToken } from '../sync/auth';
import { IMPORT_DIR, draft, rowsFor, type DraftPage, type ImportResult, type ScalePicture } from './notes';
import { convertOneNoteHtml, graphError, pageParts, parseInkMl, placeOnPage, type KeptPicture } from './onenotePage';

/**
 * Importing from OneNote after signing in to Microsoft, as the Kotlin app's `OneNoteClient.kt` and `OneNoteImporter.kt` do:
 * notebook › section group › section › page › sub-page all become nested pages. Text, lists, to-dos and tables become blocks;
 * pictures and handwriting keep their places relative to each other, below the typed text. Like every import, it only adds
 * a new notebook, written in one step at the end.
 */

const API = 'https://graph.microsoft.com/v1.0/me/onenote';

export interface OnNotebook {
  id: string;
  name: string;
}
/** A section, or a section group, which holds sections and more groups. */
export interface OnPart {
  kind: 'section' | 'group';
  id: string;
  name: string;
}
export interface OnPage {
  id: string;
  title: string;
  /** 0 for a page, 1 for its sub-page, and so on. */
  level: number;
  order: number;
}

export class GraphError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** Ended by the person. */
export const isCancelled = (e: unknown): boolean => e instanceof DOMException && e.name === 'AbortError';

const cancelled = () => new DOMException('Cancelled', 'AbortError');

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(cancelled());
    const done = () => {
      clearTimeout(timer);
      reject(cancelled());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', done);
      resolve();
    }, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

/** Time between requests: OneNote allows only so many a minute. */
const MIN_GAP_MS = 400;
const RETRY = new Set([429, 500, 502, 503, 504]);
/** Seconds to wait after each "slow down" in a row: about 37 minutes in all. */
const BACKOFF_S = [15, 30, 60, 120, 240, 300, 300, 300, 300, 300];

export interface OneNoteClient {
  notebooks(): Promise<OnNotebook[]>;
  /** A notebook's or a group's sections, then its section groups. */
  parts(of: { kind: 'notebook' | 'group'; id: string }): Promise<OnPart[]>;
  /** A section's pages in OneNote's order, with their sub-page level. */
  pages(sectionId: string): Promise<OnPage[]>;
  pageContent(pageId: string): Promise<{ html: string; inkml: string | null }>;
  /** Downloads a picture the page shows into `to`. */
  resource(url: string, to: string): Promise<void>;
}

/**
 * Reads OneNote through Microsoft Graph. Requests are spaced out, and one Microsoft asks to slow down waits (up to about half
 * an hour in all) instead of failing. `onWait` hears how many seconds.
 */
export function oneNoteClient(platform: Platform, access: AccessToken, signal: AbortSignal, onWait: (seconds: number) => void = () => undefined): OneNoteClient {
  const cloud = platform.cloud!;
  let lastAt = 0;
  const request = async (url: string, to?: string): Promise<string> => {
    let attempt = 0;
    let token = await access();
    let renewed = false;
    for (;;) {
      const gap = MIN_GAP_MS - (Date.now() - lastAt);
      if (gap > 0) await wait(gap, signal);
      if (signal.aborted) throw cancelled();
      lastAt = Date.now();
      const reply = await cloud.request({ method: 'GET', url, headers: { Authorization: `Bearer ${token}`, Accept: '*/*' }, ...(to ? { to } : {}) });
      if (signal.aborted) throw cancelled();
      if (reply.status >= 200 && reply.status < 300) return reply.text;
      if (reply.status === 401 && !renewed) {
        renewed = true;
        token = await access(token);
      } else if (RETRY.has(reply.status) && attempt < BACKOFF_S.length) {
        const seconds = BACKOFF_S[attempt++]!;
        if (reply.status === 429) onWait(seconds);
        await wait(seconds * 1000, signal);
      } else throw new GraphError(reply.status, graphError(reply.status, to ? '' : reply.text));
    }
  };
  const list = async <T>(url: string): Promise<T[]> => {
    const out: T[] = [];
    let next: string | undefined = url;
    while (next) {
      const reply = JSON.parse(await request(next)) as { value?: T[]; '@odata.nextLink'?: string };
      out.push(...(reply.value ?? []));
      next = reply['@odata.nextLink'];
    }
    return out;
  };
  const id = encodeURIComponent;
  type Named = { id: string; displayName?: string };
  return {
    notebooks: async () => (await list<Named>(`${API}/notebooks?$select=id,displayName&$orderby=displayName`)).map((n) => ({ id: n.id, name: n.displayName ?? '' })),
    async parts({ kind, id: of }) {
      const at = `${API}/${kind === 'notebook' ? 'notebooks' : 'sectionGroups'}/${id(of)}`;
      const sections = await list<Named>(`${at}/sections?$select=id,displayName`);
      const groups = await list<Named>(`${at}/sectionGroups?$select=id,displayName`);
      return [
        ...sections.map((s) => ({ kind: 'section' as const, id: s.id, name: s.displayName ?? '' })),
        ...groups.map((g) => ({ kind: 'group' as const, id: g.id, name: g.displayName ?? '' })),
      ];
    },
    async pages(sectionId) {
      const listed = await list<{ id: string; title?: string; level?: number; order?: number }>(`${API}/sections/${id(sectionId)}/pages?pagelevel=true&$top=100&$select=id,title`);
      return listed.map((p, i) => ({ id: p.id, title: p.title ?? '', level: p.level ?? 0, order: p.order ?? i })).sort((a, b) => a.order - b.order);
    },
    async pageContent(pageId) {
      let text: string;
      try {
        text = await request(`${API}/pages/${id(pageId)}/content?includeInkML=true`);
      } catch (e) {
        // Some pages won't come with their handwriting; the typed content is still worth having.
        if (!(e instanceof GraphError) || [401, 403, 404, 429].includes(e.status)) throw e;
        text = await request(`${API}/pages/${id(pageId)}/content`);
      }
      return pageParts(text);
    },
    resource: async (url, to) => void (await request(url, to)),
  };
}

// ---------- The sign-in, kept in device/config.json

let opened: { refreshToken: string; access: AccessToken } | null = null;

/** The saved sign-in, or null. */
export function oneNoteAccess(platform: Platform, device: Device): AccessToken | null {
  const saved = device.get().oneNote;
  if (!saved || !platform.cloud) return null;
  if (opened?.refreshToken !== saved.refreshToken) {
    const access = keepSignedIn(platform, { service: 'onenote', refreshToken: saved.refreshToken }, async (refreshToken) => {
      // Signed out meanwhile: nothing to save.
      if (device.get().oneNote) {
        opened = { refreshToken, access };
        await device.set({ oneNote: { refreshToken } });
      }
    });
    opened = { refreshToken: saved.refreshToken, access };
  }
  return opened!.access;
}

/** Asks the person to sign in, and remembers it on this device. Null if they didn't. */
export async function connectOneNote(platform: Platform, device: Device, signal: AbortSignal): Promise<AccessToken | null> {
  const signedIn = await signIn(platform, 'onenote', signal);
  if (!signedIn || signal.aborted) return null;
  opened = null;
  await device.set({ oneNote: { refreshToken: signedIn.refreshToken } });
  return oneNoteAccess(platform, device);
}

/** Forgets the sign-in. Microsoft has no way to end it from here; the token simply isn't kept. */
export async function disconnectOneNote(device: Device): Promise<void> {
  opened = null;
  await device.set({ oneNote: null });
}

// ---------- Importing

/** A notebook to import: all of it, or only some of its sections and section groups. */
export interface OneNotePick {
  notebook: OnNotebook;
  parts: OnPart[] | null;
}

/** How far an import has got. `total` is 0 while it's still finding the pages. */
export interface OneNoteProgress {
  label: string;
  done: number;
  total: number;
}

export interface OneNoteResult extends ImportResult {
  /** Pages that came in as titles only, because OneNote didn't send their contents. */
  pagesMissed: number;
  picturesMissed: number;
  /** Why the first of those failed. */
  error: string | null;
}

interface Outline {
  part: OnPart;
  pages: OnPage[];
  inner: Outline[];
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export async function importOneNote(
  store: Store, platform: Platform, client: OneNoteClient, picks: readonly OneNotePick[], scale: ScalePicture,
  onProgress: (p: OneNoteProgress) => void, signal: AbortSignal,
): Promise<OneNoteResult> {
  const result: OneNoteResult = { notes: 0, pictures: 0, skipped: 0, notebookId: null, pagesMissed: 0, picturesMissed: 0, error: null };
  if (picks.length === 0) return result;
  onProgress({ label: 'Reading your notebooks…', done: 0, total: 0 });
  // First the outline, so progress can count pages.
  // One request at a time: they're spaced out anyway.
  const outlines = async (parts: readonly OnPart[]): Promise<Outline[]> => {
    const out: Outline[] = [];
    for (const part of parts) {
      out.push(part.kind === 'section' ? { part, pages: await client.pages(part.id), inner: [] } : { part, pages: [], inner: await outlines(await client.parts({ kind: 'group', id: part.id })) });
    }
    return out;
  };
  const books: [OnNotebook, Outline[]][] = [];
  for (const { notebook, parts } of picks) {
    onProgress({ label: `Reading "${notebook.name}"…`, done: 0, total: 0 });
    books.push([notebook, await outlines(parts ?? (await client.parts({ kind: 'notebook', id: notebook.id })))]);
  }
  const pagesIn = (o: Outline): number => o.pages.length + o.inner.reduce((n, i) => n + pagesIn(i), 0);
  const total = books.reduce((n, [, inner]) => n + inner.reduce((m, o) => m + pagesIn(o), 0), 0);

  const written: string[] = [];
  const failed: { page: DraftPage; id: string }[] = [];
  let done = 0;
  const fill = async (page: DraftPage, oneNoteId: string) => {
    const content = await client.pageContent(oneNoteId);
    const converted = convertOneNoteHtml(content.html);
    // The title is the page's own.
    const first = converted.blocks.findIndex((b) => b.text.trim() !== page.title.trim());
    const blocks = first < 0 ? [] : converted.blocks.slice(first);
    let strokes: Stroke[] = [];
    try {
      strokes = content.inkml ? parseInkMl(content.inkml) : [];
    } catch {
      // Handwriting that can't be read; the rest still comes in.
    }
    const kept: KeptPicture[] = [];
    for (const image of converted.images) {
      const file = await picture(image.url);
      if (file) kept.push({ image, ...file });
      else result.picturesMissed++;
    }
    const { items, ink } = placeOnPage(converted.images, kept, strokes, blocks.length);
    page.blocks = blocks.map((b, i) => newBlock(page.id, i + 1, { type: b.type === 'PAGE' ? 'PARAGRAPH' : b.type, text: b.text, checked: b.checked, indent: b.indent }));
    page.items = items;
    page.ink = encodeInk(ink);
  };
  const picture = async (url: string): Promise<{ file: string; aspect: number } | null> => {
    const at = `${IMPORT_DIR}/onenote-${newId()}`;
    try {
      await client.resource(url, at);
      const scaled = await scale(await platform.files.read(at));
      if (!scaled) return null;
      const file = `${newId()}.${scaled.extension}`;
      written.push(file);
      await platform.files.write(`${NOTE_IMAGES}/${file}`, scaled.bytes);
      result.pictures++;
      return { file, aspect: scaled.aspect };
    } catch (e) {
      if (isCancelled(e) || (e instanceof GraphError && e.status === 401)) throw e;
      return null;
    } finally {
      await platform.files.remove(at).catch(() => undefined);
    }
  };
  /** Reads a page; on failure remembers it to try again. Signing out (401) and cancelling stop the import. */
  const tryFill = async (page: DraftPage, id: string) => {
    try {
      await fill(page, id);
    } catch (e) {
      if (isCancelled(e) || (e instanceof GraphError && e.status === 401)) throw e;
      failed.push({ page, id });
      result.error ??= e instanceof Error ? e.message : String(e);
    }
  };
  const write = async (o: Outline): Promise<DraftPage> => {
    const folder = draft(o.part.name || 'Untitled section', { icon: o.part.kind === 'section' ? '📑' : '📁', folder: true });
    for (const inner of o.inner) folder.children.push(await write(inner));
    // OneNote's sub-pages go inside the page above them.
    const above: DraftPage[] = [];
    for (const p of o.pages) {
      const page = draft(p.title.trim() || 'Untitled page');
      const level = Math.max(0, Math.min(p.level, above.length));
      (above[level - 1] ?? folder).children.push(page);
      above.length = level;
      above.push(page);
      await tryFill(page, p.id);
      onProgress({ label: page.title, done: ++done, total });
    }
    return folder;
  };

  try {
    const single = books.length === 1;
    const root = draft(single ? books[0]![0].name || 'OneNote' : 'OneNote import', { icon: single ? '📓' : '📥', folder: true });
    for (const [notebook, inner] of books) {
      const home = single ? root : draft(notebook.name || 'Untitled notebook', { icon: '📓', folder: true });
      for (const o of inner) home.children.push(await write(o));
      if (!single) root.children.push(home);
    }
    // One more pass over pages that failed, after a pause, since most failures are Microsoft's rate limit.
    if (failed.length > 0) {
      const again = failed.splice(0);
      onProgress({ label: `Waiting a minute, then trying ${count(again.length, 'page')} again…`, done: 0, total: 0 });
      await wait(60_000, signal);
      for (const [i, { page, id }] of again.entries()) {
        onProgress({ label: `Trying again: ${page.title}`, done: i, total: again.length });
        await tryFill(page, id);
      }
    }
    result.pagesMissed = failed.length;
    if (signal.aborted) throw cancelled();
    await store.write(rowsFor(root, nextSort(pageTree(store.get().pages).roots), result));
    result.notebookId = root.id;
  } catch (e) {
    for (const file of written) await platform.files.remove(`${NOTE_IMAGES}/${file}`).catch(() => undefined);
    throw e;
  }
  // A page with nothing but other pages in it becomes a folder.
  await tidyContainers(store);
  return result;
}

/** What an import did, in words. */
export function oneNoteSummary(r: OneNoteResult): string {
  let text = `Brought in ${count(r.notes, 'page')}${r.pictures > 0 ? ` and ${count(r.pictures, 'picture')}` : ''}, with the same notebooks, sections and sub-pages as in OneNote.`;
  if (r.pagesMissed > 0) text += ` ${count(r.pagesMissed, 'page')} came in as titles only, because OneNote didn't send their contents${r.error ? ` ("${r.error.replace(/\.$/, '')}")` : ''}. Import that section again later to get them.`;
  if (r.picturesMissed > 0) text += ` ${count(r.picturesMissed, 'picture')} couldn't be downloaded.`;
  return text;
}
