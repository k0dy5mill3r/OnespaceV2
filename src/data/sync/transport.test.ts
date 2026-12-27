import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openData } from '..';
import type { FolderAdapter, PeerAdapter, PeerReply, PeerRequest, Platform } from '../../platform';
import { nearbyAddress } from '../../platform/shared';
import { createWebPlatform } from '../../platform/web';
import { loadDevice, type Device } from '../device';
import { newBlock, readPart, setPart } from '../notes/content';
import { encodeInk } from '../notes/ink';
import { createPage } from '../pages';
import { listBackups, startBackups, tooMany } from '../autobackup';
import { exportArchive } from '../backup';
import { quickAdd } from '../reminders';
import { restoreBackup } from '../restore';
import { startStore } from '../startup';
import type { Store } from '../store';
import { startSync, withPort, type SyncService } from './service';

/** A folder every device sees, as if OneDrive were instant. */
type Shared = Map<string, { bytes: Uint8Array; modifiedAt: number }>;
let clock = 1;
const folderOn = (shared: Shared, files: Platform['files']): FolderAdapter => ({
  pick: async () => ({ id: '1', name: 'OneDrive' }),
  release: async () => undefined,
  async list(_, dir) {
    const prefix = dir && `${dir}/`;
    return [...shared].filter(([k]) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/')).map(([k, v]) => ({ name: k.slice(prefix.length), size: v.bytes.length, modifiedAt: v.modifiedAt }));
  },
  async copyIn(_, path, to) {
    if (!shared.has(path)) throw new Error(`No such file: ${path}`);
    await files.write(to, shared.get(path)!.bytes);
  },
  copyOut: async (from, _, path) => void shared.set(path, { bytes: await files.read(from), modifiedAt: clock++ }),
  remove: async (_, path) => void shared.delete(path),
});

/** Servers by address. */
let network: Map<string, (r: PeerRequest) => Promise<PeerReply>>;
let traffic: PeerRequest[];
const peersAt = (host: string): PeerAdapter => ({
  async serve(port, answer) {
    network.set(`${host}:${port}`, answer);
    return { addresses: [host], stop: async () => void network.delete(`${host}:${port}`) };
  },
  async request(address, request) {
    const answer = network.get(nearbyAddress(address));
    if (!answer) throw new Error('No answer.');
    traffic.push(request);
    return answer(request);
  },
});

interface Running {
  platform: Platform;
  store: Store;
  device: Device;
  sync: SyncService;
}
let all: Running[];
let canApply: boolean;
async function start(platform: Platform): Promise<Running> {
  await openData(platform);
  const store = await startStore(platform);
  const device = await loadDevice(platform.files);
  const sync = await startSync(store, platform, device, { flush: async () => undefined, canApply: () => canApply, onProblem: (e) => { throw e; } });
  const running = { platform, store, device, sync };
  all.push(running);
  return running;
}
async function make(shared: Shared, host: string): Promise<Running> {
  const web = await createWebPlatform();
  return start({ ...web, folders: folderOn(shared, web.files), peers: peersAt(host) });
}
const titles = (d: Running) => d.store.get().reminders.map((r) => r.title).sort();
const problems = (d: Running) => Object.values(d.sync.get().sources).map((s) => s.problem + s.waiting).join();
const ink = (id: number) => encodeInk([{ id: String(id), tool: 'PEN', color: 1, width: 1, points: [1, 2, 1] }]);
async function writeNote(d: Running) {
  await d.platform.files.write('files/note_images/cat.jpg', new Uint8Array([1, 2, 3]));
  const book = await createPage(d.store, { parentId: null, title: 'Book' });
  const note = await createPage(d.store, { parentId: book, title: 'Note' }, (id) => [newBlock(id, 1, { type: 'IMAGE', text: 'cat.jpg' })]);
  await d.store.write([setPart(note, 'ink', ink(1))]);
  return note;
}

beforeEach(() => {
  network = new Map();
  traffic = [];
  all = [];
  canApply = true;
});
afterEach(() => all.forEach((d) => d.sync.stop()));

describe('through a folder', () => {
  it('brings notes, handwriting and photos over, then stays quiet', async () => {
    const shared: Shared = new Map();
    const [a, b] = [await make(shared, '10.0.0.1'), await make(shared, '10.0.0.2')];
    const note = await writeNote(a);
    await quickAdd(b.store, 'From B');
    for (const d of [a, b]) await d.device.set({ folder: { id: '1', name: 'OneDrive' } });
    for (const d of [a, b, a, b]) await d.sync.syncNow();
    expect(titles(a)).toEqual(['From B']);
    expect(await readPart(b.platform.db, note, 'ink')).toBe(ink(1));
    expect(await b.platform.files.read('files/note_images/cat.jpg')).toEqual(new Uint8Array([1, 2, 3]));
    expect(problems(a) + problems(b)).toBe('');
    const written = clock;
    for (const d of [a, b, a, b]) await d.sync.syncNow();
    expect(clock).toBe(written);

    // Only the new handwriting stays, and only the writer's copy of it.
    await b.store.write([setPart(note, 'ink', ink(2))]);
    for (const d of [b, a, b]) await d.sync.syncNow();
    expect(await readPart(a.platform.db, note, 'ink')).toBe(ink(2));
    expect([...shared.keys()].filter((k) => k.includes('/parts/')).length).toBe(2);
  });

  it('waits for files that are missing or cut short', async () => {
    const shared: Shared = new Map();
    const [a, b] = [await make(shared, '10.0.0.1'), await make(shared, '10.0.0.2')];
    const note = await writeNote(a);
    for (const d of [a, b]) await d.device.set({ folder: { id: '1', name: 'OneDrive' } });
    await a.sync.syncNow();
    const complete = new Map(shared);
    for (const [k, v] of complete) {
      if (k.includes('/devices/')) shared.set(k, { bytes: v.bytes.slice(0, 40), modifiedAt: clock++ });
      else shared.delete(k);
    }
    await b.sync.syncNow();
    expect(problems(b)).toContain('still arriving');
    for (const [k, v] of complete) if (k.includes('/devices/')) shared.set(k, v);
    await b.sync.syncNow();
    expect(await readPart(b.platform.db, note, 'ink')).toBe('');
    expect(problems(b)).toContain('still arriving');
    for (const [k, v] of complete) if (!k.includes('/devices/')) shared.set(k, v);
    await b.sync.syncNow();
    expect(await readPart(b.platform.db, note, 'ink')).toBe(ink(1));
    expect(await b.platform.files.list('files/note_images')).toEqual(['cat.jpg']);
    expect(problems(b)).toBe('');
  });

  it('pauses after a restore, then merges the newer data back when asked', async () => {
    const shared: Shared = new Map();
    const a = await make(shared, '10.0.0.1');
    await a.device.set({ folder: { id: '1', name: 'OneDrive' } });
    await quickAdd(a.store, 'Old');
    await exportArchive(a.platform, '2.0.0', 'cache/b.zip');
    await quickAdd(a.store, 'New');
    await a.sync.syncNow();
    await restoreBackup(a.platform, 'cache/b.zip');
    a.sync.stop();
    const again = await start(a.platform);
    await again.sync.syncNow();
    expect(again.device.get().paused).toBe(true);
    expect(titles(again)).toEqual(['Old']);
    await again.sync.resume();
    await again.sync.syncNow();
    await again.sync.syncNow();
    expect(titles(again)).toEqual(['New', 'Old']);
    expect([...shared.keys()].filter((k) => k.includes('/devices/')).length).toBe(1);
    expect(again.device.get().retired).toEqual([]);
  });
});

describe('directly between devices', () => {
  it('syncs both ways, and stops early when nothing changed', async () => {
    const [a, b] = [await make(new Map(), '192.168.1.2'), await make(new Map(), '192.168.1.3')];
    const note = await writeNote(a);
    await quickAdd(b.store, 'From B');
    await b.sync.serve(true);
    const { code } = b.device.get().serve;
    await a.sync.addPeer('192.168.1.3', code.toLowerCase());
    await a.sync.syncNow();
    expect(titles(a)).toEqual(['From B']);
    expect(await readPart(b.platform.db, note, 'ink')).toBe(ink(1));
    expect(await b.platform.files.list('files/note_images')).toEqual(['cat.jpg']);
    await b.store.write([setPart(note, 'ink', ink(5))]);
    await a.sync.syncNow();
    expect(await readPart(a.platform.db, note, 'ink')).toBe(ink(5));
    await a.sync.syncNow();
    traffic = [];
    await a.sync.syncNow();
    expect(traffic.map((t) => t.path)).toEqual(['/sync/manifest']);
    expect(problems(a)).toBe('');
  });

  it('turns away wrong codes, repeated and changed messages, and odd paths', async () => {
    const [a, b] = [await make(new Map(), '192.168.1.2'), await make(new Map(), '192.168.1.3')];
    await b.sync.serve(true);
    await expect(a.sync.addPeer('192.168.1.3', 'AAAA-BBBB-CCCC-DDDD')).rejects.toThrow("code doesn't match");
    await a.sync.addPeer('192.168.1.3', b.device.get().serve.code);
    await quickAdd(a.store, 'Secret');
    await a.sync.syncNow();
    const answer = network.get('192.168.1.3:47600')!;
    const sent = traffic.find((t) => t.path === '/sync/merge')!;
    expect((await answer(sent)).status).toBe(401);
    expect((await answer({ ...sent, path: '/sync/manifest', method: 'GET' })).status).toBe(401);
    expect((await answer({ method: 'GET', path: '/sync/manifest', auth: '', body: new Uint8Array() })).status).toBe(401);
    expect(traffic.some((t) => new TextDecoder().decode(t.body).includes('Secret'))).toBe(false);
  });

  it('holds back while a form is open, and changing the code locks others out', async () => {
    const [a, b] = [await make(new Map(), '192.168.1.2'), await make(new Map(), '192.168.1.3')];
    await b.sync.serve(true);
    await a.sync.addPeer('192.168.1.3', b.device.get().serve.code);
    await a.sync.syncNow();
    await quickAdd(a.store, 'Later');
    canApply = false;
    await a.sync.syncNow();
    expect(titles(b)).toEqual([]);
    expect(a.sync.get().held).toBe(true);
    canApply = true;
    await a.sync.syncNow();
    expect(titles(b)).toEqual(['Later']);
    await b.sync.changeCode();
    await a.sync.syncNow();
    expect(problems(a)).toContain("code doesn't match");
  });

  it('only talks to addresses on a private network', () => {
    for (const ok of ['192.168.1.2:1', '10.1.2.3:80', '100.101.1.1:5', 'laptop:5', 'laptop.tail1234.ts.net:5', 'mac.local:5', '[fd7a::1]:5']) expect(nearbyAddress(ok)).toBe(ok);
    for (const bad of ['8.8.8.8:80', '172.32.0.1:1', '100.128.1.1:5', 'example.com:80', 'laptop', 'a@laptop:5', 'laptop:5/x', '[2606::1]:5', '192.168.1.2:99999']) expect(() => nearbyAddress(bad)).toThrow();
    expect([withPort(' http://laptop/ '), withPort('10.0.0.1:5'), withPort('fd7a::1')]).toEqual(['laptop:47600', '10.0.0.1:5', '[fd7a::1]:47600']);
  });
});

describe('automatic backups', () => {
  it('keeps the newest few here and in a folder, and skips quitting without changes', async () => {
    const shared: Shared = new Map();
    const a = await make(shared, '10.0.0.1');
    await a.device.set({ backup: { ...a.device.get().backup, keep: 2, onQuit: true, folder: { id: '1', name: 'OneDrive' } } });
    for (const name of ['Onespace backup 2026-01-01 0900.zip', 'Onespace backup 2026-01-02 0900.zip']) await a.platform.files.write(`backups/${name}`, new Uint8Array(1));
    shared.set('Onespace Backups/Pc/other.zip', { bytes: new Uint8Array(1), modifiedAt: 1 });
    const backups = startBackups(a.platform, a.device, { version: '2', deviceName: () => 'Pc', flush: async () => undefined, exclusively: a.sync.exclusively, onProblem: (e) => { throw e; } });
    await quickAdd(a.store, 'One');
    await backups.beforeQuitting();
    backups.stop();
    const kept = await listBackups(a.platform);
    expect(kept.map((b) => b.size > 1)).toEqual([true, false]);
    expect([...shared.keys()]).toEqual(['Onespace Backups/Pc/other.zip', `Onespace Backups/Pc/${kept[0]!.name}`]);
    const { lastAt } = a.device.get().backup;
    await backups.beforeQuitting();
    expect(a.device.get().backup.lastAt).toBe(lastAt);
    await restoreBackup(a.platform, `backups/${kept[0]!.name}`);
    expect(await a.platform.db.query('SELECT title FROM reminders')).toEqual([{ title: 'One' }]);
  });

  it('picks the oldest beyond the limit, and never files that only look alike', () => {
    const backup = (day: string) => `Onespace backup ${day} 0900.zip`;
    const names = [backup('2026-02-01'), backup('2025-12-31'), backup('2026-01-31'), 'Onespace backup 2025-01-01 0900 (1).zip', 'Onespace backup 2025-01-01 0900.zip.part', 'photos.zip'];
    expect(tooMany(names, 2)).toEqual([backup('2025-12-31')]);
    expect(tooMany(names, 7)).toEqual([]);
    // The last one is never thrown away, whatever the setting says.
    for (const keep of [0, -3, 1]) expect(tooMany(names, keep)).toEqual([backup('2026-01-31'), backup('2025-12-31')]);
  });

  it('keeps the backup it just made when older ones have later dates, and all of them when it fails', async () => {
    const a = await make(new Map(), '10.0.0.1');
    await a.device.set({ backup: { ...a.device.get().backup, keep: 2 } });
    const future = ['Onespace backup 2099-01-01 0900.zip', 'Onespace backup 2099-01-02 0900.zip'];
    for (const name of future) await a.platform.files.write(`backups/${name}`, new Uint8Array(1));
    const hooks = { version: '2', deviceName: () => 'Pc', flush: async () => undefined, exclusively: a.sync.exclusively, onProblem: (e: unknown) => { throw e; } };
    const broken = { ...a.platform, archives: { ...a.platform.archives, create: async () => { throw new Error('The disk is full.'); } } };
    const failing = startBackups(broken, a.device, hooks);
    await expect(failing.backUpNow()).rejects.toThrow('full');
    failing.stop();
    expect(await a.platform.files.list('backups')).toEqual(future);
    expect(a.device.get().backup.lastAt).toBe(0);

    const backups = startBackups(a.platform, a.device, hooks);
    await backups.backUpNow();
    backups.stop();
    const kept = await listBackups(a.platform);
    expect(kept.map((b) => b.size > 1)).toEqual([false, true]);
    expect(kept[0]!.name).toBe(future[1]);
  });
});
