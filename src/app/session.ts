import { createContext, use, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { BackupService } from '../data/autobackup';
import type { Device } from '../data/device';
import type { Mirror } from '../data/export/mirror';
import type { Settings } from '../data/settings';
import type { Snapshot, Store } from '../data/store';
import type { SyncService } from '../data/sync/service';
import type { Platform } from '../platform';
import { report } from './ui/host';

/** What's open now. Replaced as a whole after a restore. */
export interface Session {
  platform: Platform;
  store: Store;
  /** Opens search and commands. */
  search: () => void;
  settings: Settings;
  device: Device;
  sync: SyncService;
  backups: BackupService;
  /** The Markdown copy of the notes in a folder. */
  markdown: Mirror;
  /** Schedules alerts again, after permission was given. */
  syncAlerts: () => void;
  theme: string;
  setTheme: (theme: string) => void;
  onRestored: () => Promise<void>;
}

export const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = use(SessionContext);
  if (!session) throw new Error('useSession needs a SessionContext above it.');
  return session;
}

export function useData(): Snapshot {
  const { store } = useSession();
  return useSyncExternalStore(store.subscribe, store.get);
}

/** The current time, updated every `every` milliseconds, on the beat. */
export function useNow(every = 60_000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(Date.now());
      timer = setTimeout(tick, every - (Date.now() % every));
    };
    timer = setTimeout(tick, every - (Date.now() % every));
    // Timers stop while a phone or laptop sleeps.
    const wake = () => document.visibilityState === 'visible' && setNow(Date.now());
    document.addEventListener('visibilitychange', wake);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [every]);
  return now;
}

/** A value once it has stopped changing for `wait` milliseconds. */
export function useDebounced<T>(value: T, wait: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), wait);
    return () => clearTimeout(timer);
  }, [value, wait]);
  return settled;
}

// ---------- Unsaved typing

const pending = new Set<() => Promise<void>>();

/** Saves whatever is still waiting: before quitting, hiding, or making a backup. */
export async function flushAll(): Promise<void> {
  await Promise.all([...pending].map((flush) => flush()));
}

export function keepPending(flush: () => Promise<void>): () => void {
  pending.add(flush);
  return () => pending.delete(flush);
}

/**
 * A form over a saved row that saves itself shortly after each change. Only the changed fields are written, on
 * top of the row as it is by then, so a change made elsewhere meanwhile isn't undone.
 */
export function useAutoForm<T extends { id: string }>(row: T, save: (row: T) => Promise<void>): [T, (changes: Partial<T>) => void] {
  const [changes, setChanges] = useState<Partial<T>>({});
  const latest = useRef({ row, save, changes: {} as Partial<T>, timer: 0 });
  latest.current.row = row;
  latest.current.save = save;

  const [flush] = useState(() => async () => {
    const l = latest.current;
    clearTimeout(l.timer);
    const unsaved = l.changes;
    if (Object.keys(unsaved).length === 0) return;
    l.changes = {};
    try {
      await l.save({ ...l.row, ...unsaved });
    } catch (error) {
      l.changes = { ...unsaved, ...l.changes };
      throw error;
    }
    // Anything typed while saving is in l.changes and stays.
    setChanges(l.changes);
  });
  useEffect(() => {
    const forget = keepPending(flush);
    return () => {
      forget();
      flush().catch(report);
    };
  }, [flush]);

  return [
    { ...row, ...changes },
    (more) => {
      const l = latest.current;
      l.changes = { ...l.changes, ...more };
      setChanges((c) => ({ ...c, ...more }));
      clearTimeout(l.timer);
      l.timer = window.setTimeout(() => void flush().catch(report), 500);
    },
  ];
}
