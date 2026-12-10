import type { FolderRef, Platform } from '../../platform';
import type { CloudId, Device, PeerConfig } from '../device';
import { newId } from '../model';
import type { Store } from '../store';
import { keepSignedIn, signIn } from './auth';
import { forgetCloud, syncCloud } from './cloud';
import { mergeDevice, type MergeDevice } from './engine';
import { syncFolder, type SyncOutcome } from './folder';
import { answerPeers, Busy, cleanCode, newCode, pairWith, syncPeer } from './peer';
import { openCloud, type CloudStore } from './stores';
import { readState, renameReplica } from './track';

/** Decides when to sync, with what, and says how it went. */

export interface SourceStatus {
  /** When it last went through. */
  at: number;
  problem: string;
  waiting: string;
}
export interface SyncStatus {
  running: boolean;
  /** Changes have arrived but a form is open, so they wait. */
  held: boolean;
  lastAt: number;
  /** "folder", a cloud service, or a peer's id. */
  sources: Record<string, SourceStatus>;
  /** This device's addresses while it answers others, and why it can't. */
  addresses: string[];
  serveProblem: string;
  /** Goes up with each merge that changed something or was logged. */
  merges: number;
}

export interface SyncService {
  get(): SyncStatus;
  subscribe(listener: () => void): () => void;
  isOn(): boolean;
  /** Everything at once. Problems end up in the status. */
  syncNow(): Promise<void>;
  setFolder(folder: FolderRef | null): Promise<void>;
  /** Asks the person to sign in, again if they already had. False if they didn't. */
  addCloud(service: CloudId, signal: AbortSignal): Promise<boolean>;
  /** What's in the cloud stays there for the other devices. */
  removeCloud(service: CloudId): Promise<void>;
  addPeer(address: string, code: string): Promise<PeerConfig>;
  removePeer(id: string): Promise<void>;
  serve(on: boolean): Promise<void>;
  /** Devices that used the old code have to be given the new one. */
  changeCode(): Promise<void>;
  resume(): Promise<void>;
  /** Runs something that replaces the data, with no merge before it's done. */
  exclusively<T>(work: () => Promise<T>): Promise<T>;
  stop(): Promise<void>;
}

export interface SyncHooks {
  /** Saves what's being typed. */
  flush: () => Promise<void>;
  /** False while something is open that a merge could pull the data from under. */
  canApply: () => boolean;
  onProblem: (error: unknown) => void;
}

const AFTER_EDIT = 5000;
/** Cloud services count requests, and each upload holds everything. */
const AFTER_EDIT_CLOUD = 10_000;
/** Going back and forth between windows doesn't start a round each time. */
const BETWEEN_LOOKS = 10_000;
const POLL = 60_000;
const DEFAULT_PORT = 47600;

const textOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Adds the usual port to an address that has none. */
export function withPort(address: string, port = DEFAULT_PORT): string {
  const clean = address.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  if (/^[\da-f]*:[\da-f:]*:[\da-f:]*$/i.test(clean)) return `[${clean}]:${port}`;
  return /:\d+$/.test(clean) ? clean : `${clean}:${port}`;
}

export function deviceName({ os }: Platform, device: Device): string {
  return device.get().name.trim() || { windows: 'Windows PC', macos: 'Mac', android: 'Android phone', ios: 'iPhone', browser: 'Browser' }[os];
}

export async function startSync(store: Store, platform: Platform, device: Device, hooks: SyncHooks): Promise<SyncService> {
  const { db } = platform;
  let status: SyncStatus = { running: false, held: false, lastAt: 0, sources: {}, addresses: [], serveProblem: '', merges: 0 };
  const listeners = new Set<() => void>();
  const set = (changes: Partial<SyncStatus>) => {
    status = { ...status, ...changes };
    listeners.forEach((l) => l());
  };
  const note = (id: string, changes: Partial<SourceStatus>) =>
    set({ sources: { ...status.sources, [id]: { at: 0, problem: '', waiting: '', ...status.sources[id], ...changes } } });
  const name = () => deviceName(platform, device);
  const hasSource = () => device.get().folder !== null || device.get().clouds.length > 0 || device.get().peers.length > 0;
  let stopped = false;

  // ---------- Who this device is

  const before = device.get().replica;
  // Data that came along without this device's own file was copied from another device, which still has that name.
  if (!before) await renameReplica(db);
  const { replica } = await readState(db);
  if (before !== replica) {
    const restored = before !== '' && (hasSource() || device.get().serve.on);
    // After a restore, syncing would bring the newer data straight back. That has to be asked for.
    await device.set({ replica, ...(restored ? { paused: true, retired: [...device.get().retired, before] } : {}) });
  }

  /** A backup was restored, and this service is about to be started anew, paused. */
  const replaced = async () => (await readState(db)).replica !== replica;

  // ---------- One merge at a time

  let tail: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const run = tail.then(work);
    tail = run.catch(() => undefined);
    return run;
  };
  const merge: MergeDevice = (remote, fetchPart) =>
    inTurn(async () => {
      if (stopped || device.get().paused || !hooks.canApply()) throw new Busy('Waiting until the open window is closed.');
      if (await replaced()) throw new Busy('The data was just restored.');
      await hooks.flush();
      const result = await mergeDevice(store, platform, remote, fetchPart);
      if (result.changed > 0 || result.conflicts > 0) set({ merges: status.merges + 1 });
      return result;
    });

  // ---------- Cloud storage, opened once so that a sign-in is only renewed when it runs out

  const opened = new Map<CloudId, CloudStore>();
  const cloudStore = (service: CloudId): CloudStore => {
    const config = device.get().clouds.find((c) => c.service === service)!;
    const store =
      opened.get(service) ??
      openCloud(
        platform, service,
        // Nothing is saved once they've signed out, or in again, meanwhile.
        keepSignedIn(platform, config, async (refreshToken) => {
          if (opened.get(service) === store) await device.set({ clouds: device.get().clouds.map((c) => (c.service === service ? { ...c, refreshToken } : c)) });
        }),
      );
    opened.set(service, store);
    return store;
  };

  // ---------- Asking others

  let running: Promise<void> | null = null;
  let again = false;
  let syncedSeq = -1;
  let startedAt = 0;
  const round = async () => {
    if (await replaced()) return;
    startedAt = Date.now();
    set({ running: true });
    await hooks.flush();
    const { seq } = await readState(db);
    let held = false;
    const attempt = async (id: string, work: () => Promise<SyncOutcome>) => {
      try {
        const { waiting } = await work();
        note(id, { at: Date.now(), problem: '', waiting });
      } catch (error) {
        if (error instanceof Busy) held = true;
        note(id, error instanceof Busy ? { problem: '', waiting: error.message } : { problem: textOf(error), waiting: '' });
      }
    };
    const { folder, clouds, peers, retired } = device.get();
    if (folder && platform.folders) {
      const onRetired = (old: string) => device.set({ retired: device.get().retired.filter((r) => r !== old) });
      await attempt('folder', () => syncFolder({ platform, folder, name: name(), retired, merge, onRetired }));
    }
    for (const { service } of clouds) {
      // Signing out takes effect between two of them.
      if (platform.cloud && device.get().clouds.some((c) => c.service === service)) await attempt(service, () => syncCloud({ platform, service, store: cloudStore(service), name: name(), merge }));
    }
    for (const peer of peers) if (platform.peers) await attempt(peer.id, () => syncPeer(platform, peer, name(), merge));
    syncedSeq = seq;
    const worked = Object.values(status.sources).map((s) => s.at);
    set({ running: false, held, lastAt: Math.max(0, ...worked) });
    if (held) later(AFTER_EDIT);
  };
  const syncNow = (): Promise<void> => {
    if (stopped || device.get().paused || !hasSource()) return Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    clearTimeout(timer);
    edited = false;
    running = (async () => {
      do {
        again = false;
        await round();
      } while (again && !stopped);
    })().finally(() => {
      running = null;
      if (status.running) set({ running: false });
    });
    return running;
  };
  const auto = () => void syncNow().catch(hooks.onProblem);

  // ---------- When

  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The timer is waiting for more edits. */
  let edited = false;
  const later = (wait: number) => {
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(auto, wait);
  };
  const unsubscribe = store.subscribe(() => {
    if (!hasSource() || device.get().paused) return;
    void readState(db)
      .then(({ seq }) => {
        if (seq === syncedSeq) return;
        edited = true;
        later(device.get().clouds.length > 0 ? AFTER_EDIT_CLOUD : AFTER_EDIT);
      })
      // The database is being replaced.
      .catch(() => undefined);
  });
  const poll = setInterval(auto, POLL);
  const onFocus = () => {
    if (Date.now() - startedAt > BETWEEN_LOOKS) auto();
  };
  const onVisible = () => {
    if (document.visibilityState === 'visible') onFocus();
    // Phones may stop the app before the wait is over.
    else if (edited) auto();
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
  }

  // ---------- Answering others

  let server: { stop: () => Promise<void> } | null = null;
  const applyServing = async () => {
    await server?.stop();
    server = null;
    const { serve, paused } = device.get();
    if (stopped || paused || !serve.on || !platform.peers?.serve) return set({ addresses: [], serveProblem: '' });
    try {
      const answer = answerPeers({ platform, code: serve.code, name, merge, onMerged: () => set({ lastAt: Date.now() }) });
      const started = await platform.peers.serve(serve.port, answer);
      server = started;
      set({ addresses: started.addresses.map((a) => `${a}${serve.port === DEFAULT_PORT ? '' : `:${serve.port}`}`), serveProblem: '' });
    } catch (error) {
      set({ addresses: [], serveProblem: textOf(error) });
    }
  };
  await applyServing();
  later(1500);

  const forget = (id: string) => {
    const { [id]: _, ...sources } = status.sources;
    set({ sources, lastAt: Math.max(0, ...Object.values(sources).map((s) => s.at)) });
  };
  return {
    get: () => status,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    isOn: hasSource,
    syncNow,
    async setFolder(folder) {
      await device.set({ folder });
      forget('folder');
      auto();
    },
    async addCloud(service, signal) {
      const signedIn = await signIn(platform, service, signal);
      if (!signedIn) return false;
      const account = await openCloud(platform, service, signedIn.access).account();
      if (signal.aborted) return false;
      await forgetCloud(platform, service);
      opened.delete(service);
      const { clouds } = device.get();
      const config = { service, account, refreshToken: signedIn.refreshToken };
      await device.set({ clouds: [...clouds.filter((c) => c.service !== service), config] });
      forget(service);
      // Once the window that asked for it has closed.
      later(500);
      return true;
    },
    async removeCloud(service) {
      opened.delete(service);
      await device.set({ clouds: device.get().clouds.filter((c) => c.service !== service) });
      await forgetCloud(platform, service);
      forget(service);
    },
    async addPeer(address, code) {
      if (cleanCode(code).length !== 16) throw new Error('The pairing code has 16 letters and numbers.');
      const peer: PeerConfig = { id: newId(), name: '', address: withPort(address), code: cleanCode(code) };
      peer.name = await pairWith(platform, peer);
      await device.set({ peers: [...device.get().peers.filter((p) => p.address !== peer.address), peer] });
      // Once the form that asked for it has closed.
      later(500);
      return peer;
    },
    async removePeer(id) {
      await device.set({ peers: device.get().peers.filter((p) => p.id !== id) });
      forget(id);
    },
    async serve(on) {
      const { serve } = device.get();
      await device.set({ serve: { ...serve, on, code: serve.code || newCode() } });
      await applyServing();
    },
    async changeCode() {
      await device.set({ serve: { ...device.get().serve, code: newCode() } });
      await applyServing();
    },
    async resume() {
      await device.set({ paused: false });
      await applyServing();
      auto();
    },
    exclusively: inTurn,
    async stop() {
      stopped = true;
      clearTimeout(timer);
      clearInterval(poll);
      unsubscribe();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('focus', onFocus);
      }
      await server?.stop().catch(hooks.onProblem);
      server = null;
      // A merge or backup that's under way finishes with the data it started with.
      await tail;
    },
  };
}
