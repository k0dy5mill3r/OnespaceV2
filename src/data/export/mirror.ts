import type { FolderRef, Platform } from '../../platform';
import type { Device } from '../device';
import type { Store } from '../store';
import { filesFor, markdownFiles, storedPictures, type Drawing, type PageFile } from './notes';

/**
 * Keeps a chosen folder of Markdown files in step with the notes, so other apps can always read them. Obsidian can
 * open it as a vault. It's a copy in one direction: files changed there aren't read back.
 */

const ROOT = 'Onespace Notes';
const MEMORY = 'device/markdown.json';
const WORK_DIR = 'cache/markdown';

interface Memory {
  folder: string;
  /** What each page was like when it was written, and the files that made. */
  pages: Record<string, { of: string; files: string[] }>;
}

export interface MirrorStatus {
  running: boolean;
  problem: string | null;
}

export interface Mirror {
  get(): MirrorStatus;
  subscribe(listener: () => void): () => void;
  setFolder(folder: FolderRef | null): Promise<void>;
  /** Writes every file again, whatever happened to the folder. */
  writeNow(): Promise<void>;
  stop(): Promise<void>;
}

interface Hooks {
  draw: Drawing;
  flush: () => Promise<void>;
  /** How long after a start or an edit it writes. */
  wait?: number;
}

export function startMirror(store: Store, platform: Platform, device: Device, { draw, flush, wait = 15_000 }: Hooks): Mirror {
  const { files, folders } = platform;
  const listeners = new Set<() => void>();
  let status: MirrorStatus = { running: false, problem: null };
  const tell = (changes: Partial<MirrorStatus>) => {
    status = { ...status, ...changes };
    listeners.forEach((l) => l());
  };
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const started = Date.now();
  /** A merge can change a note without making it newer, so merges count too. */
  const stateOf = ({ page, name, dir, children }: PageFile) =>
    JSON.stringify([page.updatedAt, store.merges(page.id) && `${started} ${store.merges(page.id)}`, dir, name, page.title, page.icon, page.coverColor, page.isFavorite, children.map((c) => [c.page.id, c.name, c.page.title])]);

  const write = async (folder: FolderRef, everything: boolean) => {
    await flush();
    let memory: Memory = { folder: folder.id, pages: {} };
    if ((await files.list('device')).includes('markdown.json')) {
      try {
        const saved = JSON.parse(new TextDecoder().decode(await files.read(MEMORY))) as Memory;
        if (saved.folder === folder.id) memory = saved;
      } catch {
        // Damaged: everything is written again.
      }
    }
    const before = memory.pages;
    const after: Memory['pages'] = {};
    const all = filesFor(store.get().pages);
    const stale = all.filter((f) => everything || before[f.page.id]?.of !== stateOf(f));
    const live = new Set(all.map((f) => f.page.id));
    if (stale.length === 0 && Object.keys(before).every((id) => live.has(id))) return;
    const unfinished = new Set<string>();
    await files.remove(WORK_DIR);
    try {
      const stored = await storedPictures(platform);
      const isStale = new Set(stale);
      for (const file of all) {
        const { id } = file.page;
        const known = before[id];
        if (!isStale.has(file) && known) {
          after[id] = known;
          continue;
        }
        if (stopped) return;
        const of = stateOf(file);
        const entries = await markdownFiles(store, platform, draw, file, stored, WORK_DIR);
        known?.files.forEach((f) => unfinished.add(f));
        const had = new Set(everything ? [] : known?.files);
        for (const entry of entries) {
          const path = `${ROOT}/${entry.path}`;
          unfinished.add(entry.path);
          if ('file' in entry) {
            // Stored pictures never change; handwriting does.
            if (!had.has(entry.path) || entry.file.startsWith(WORK_DIR)) await folders!.copyOut(entry.file, folder.id, path);
          } else {
            await files.write(`${WORK_DIR}/page.md`, new TextEncoder().encode(entry.text));
            await folders!.copyOut(`${WORK_DIR}/page.md`, folder.id, path);
          }
        }
        after[id] = { of, files: entries.map((e) => e.path) };
      }
      // Only files written from here go, and names that differ in case only are the same file on most systems.
      const wanted = new Set(Object.values(after).flatMap((p) => p.files.map((f) => f.toLowerCase())));
      const old = new Set([...Object.values(before).flatMap((p) => p.files), ...unfinished]);
      for (const file of old) if (!wanted.has(file.toLowerCase())) await folders!.remove(folder.id, `${ROOT}/${file}`);
      unfinished.clear();
      memory = { folder: folder.id, pages: after };
    } finally {
      // Stopped half way, every file is remembered, and whatever wasn't reached is written next time.
      if (unfinished.size > 0) memory = { folder: folder.id, pages: { ...before, ...after, '': { of: '', files: [...unfinished] } } };
      await files.write(MEMORY, new TextEncoder().encode(JSON.stringify(memory)));
      await files.remove(WORK_DIR);
    }
  };

  let writing: Promise<void> = Promise.resolve();
  const start = (everything: boolean) => {
    clearTimeout(timer);
    const next = writing.then(async () => {
      const folder = device.get().markdown;
      if (!folder || !folders || stopped) return;
      tell({ running: true });
      try {
        await write(folder, everything);
        tell({ running: false, problem: null });
      } catch (error) {
        tell({ running: false, problem: error instanceof Error ? error.message : String(error) });
      }
    });
    writing = next;
    return next;
  };
  const soon = (after: number) => {
    clearTimeout(timer);
    if (device.get().markdown && !stopped) timer = setTimeout(() => void start(false), after);
  };
  let seen = store.get().pages;
  const unsubscribe = store.subscribe(() => {
    const { pages } = store.get();
    if (pages !== seen) soon(wait);
    seen = pages;
  });
  soon(wait);
  // Phones may end the app soon after it's put away; on computers another app opening the files is the moment it matters.
  const leaving = () => document.visibilityState === 'hidden' && soon(0);
  const blurred = () => soon(0);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', leaving);
  if (typeof window !== 'undefined') window.addEventListener('blur', blurred);

  return {
    get: () => status,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async setFolder(folder) {
      await device.set({ markdown: folder });
      tell({ problem: null });
      if (folder) await start(true);
    },
    writeNow: () => start(true),
    stop() {
      stopped = true;
      clearTimeout(timer);
      unsubscribe();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', leaving);
      if (typeof window !== 'undefined') window.removeEventListener('blur', blurred);
      return writing;
    },
  };
}
