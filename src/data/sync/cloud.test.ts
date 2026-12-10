import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openData } from '..';
import type { CloudAdapter, CloudReply, CloudRequest, Platform } from '../../platform';
import { cloudAddress } from '../../platform/shared';
import { createWebPlatform } from '../../platform/web';
import { exportArchive } from '../backup';
import { loadDevice, type CloudId, type Device } from '../device';
import { newBlock, readPart, setPart } from '../notes/content';
import { decodeInk, encodeInk } from '../notes/ink';
import { createPage } from '../pages';
import { quickAdd } from '../reminders';
import { restoreBackup } from '../restore';
import { startStore } from '../startup';
import type { Store } from '../store';
import { readLog } from './engine';
import { startSync, type SyncService } from './service';
import { listCopies } from './snapshots';

vi.mock('./clients', () => ({ CLIENTS: { onedrive: 'ms-client', google: { desktop: { id: 'desk.apps.googleusercontent.com', secret: 'not-secret' }, ios: 'ios.apps.googleusercontent.com' } } }));

// ---------- Google and Microsoft, as far as Onespace uses them

interface Stored {
  id: string;
  name: string;
  kind: string;
  bytes: Uint8Array;
  version: number;
}
class FakeCloud {
  files: Stored[] = [];
  log: string[] = [];
  /** Pages the browser was sent to. */
  pages: URL[] = [];
  access = new Map<string, 'google' | 'onedrive'>();
  refresh = new Set<string>();
  offline = false;
  /** Runs once, just before the next request whose log line matches. */
  before: { what: RegExp; run: () => Promise<void> } | null = null;
  private count = 0;
  private uploads = new Map<string, { file: Stored | null; meta: { name: string; properties: { onespace: string } } }>();
  private challenges = new Map<string, { challenge: string; redirect: string }>();

  next = () => ++this.count;
  named = (name: string) => this.files.filter((f) => f.name.endsWith(name));
  writes = () => this.log.filter((l) => /^(PUT|POST|PATCH|DELETE)/.test(l) && !l.includes('/token'));

  for(files: Platform['files'], port: number | null): CloudAdapter {
    return {
      signIn: async (page) => {
        const { url, redirect } = page(port);
        const asked = new URL(url);
        this.pages.push(asked);
        const code = `code${this.next()}`;
        this.challenges.set(code, { challenge: asked.searchParams.get('code_challenge')!, redirect });
        return `${redirect}${redirect.endsWith('/auth') || redirect.endsWith('//auth') ? '' : '/'}?code=${code}&state=${asked.searchParams.get('state')}`;
      },
      googleToken: null,
      request: async (request) => {
        const url = new URL(cloudAddress(request.url));
        const line = `${request.method} ${decodeURIComponent(url.pathname)}`;
        if (this.before?.what.test(line)) {
          const { run } = this.before;
          this.before = null;
          await run();
        }
        this.log.push(line);
        if (this.offline) throw new Error("The cloud can't be reached.");
        const body = typeof request.body === 'object' ? await files.read(request.body.file) : new TextEncoder().encode(request.body ?? '');
        const { status, json, bytes, location } = await this.answer(request, url, body);
        if (bytes && request.to) await files.write(request.to, bytes);
        return { status, location: location ?? '', text: json === undefined ? '' : JSON.stringify(json) } satisfies CloudReply;
      },
    };
  }

  private async answer({ method, headers }: CloudRequest, url: URL, body: Uint8Array): Promise<{ status: number; json?: unknown; bytes?: Uint8Array; location?: string }> {
    const text = new TextDecoder().decode(body);
    if (url.pathname.endsWith('/token')) {
      const form = new URLSearchParams(text);
      const service = url.host === 'oauth2.googleapis.com' ? 'google' : 'onedrive';
      if (form.get('client_id')!.startsWith('desk') && form.get('client_secret') !== 'not-secret') return { status: 400, json: { error: 'invalid_request', error_description: 'client_secret is missing.' } };
      if (form.get('grant_type') === 'authorization_code') {
        const started = this.challenges.get(form.get('code')!);
        const digest = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(form.get('code_verifier')!))).toString('base64url');
        if (started?.challenge !== digest || started.redirect !== form.get('redirect_uri')) return { status: 400, json: { error: 'invalid_grant' } };
      } else if (!this.refresh.has(form.get('refresh_token')!)) return { status: 400, json: { error: 'invalid_grant' } };
      const access = `access${this.next()}`;
      this.access.set(access, service);
      // Microsoft gives a new one each time, Google only at first.
      const refresh = service === 'onedrive' || form.has('code') ? `refresh${this.next()}` : undefined;
      if (refresh) {
        if (service === 'onedrive') this.refresh.delete(form.get('refresh_token') ?? '');
        this.refresh.add(refresh);
      }
      return { status: 200, json: { access_token: access, expires_in: 3600, refresh_token: refresh } };
    }
    const service = this.access.get((headers.Authorization ?? '').replace('Bearer ', ''));
    if (!service) return { status: 401, json: { error: { message: 'Expired' } } };
    return service === 'google' ? this.google(method, url, body) : this.microsoft(method, url, body, headers['If-Match']);
  }

  private google(method: string, url: URL, body: Uint8Array) {
    const show = (f: Stored) => ({ id: f.id, name: f.name, size: String(f.bytes.length), headRevisionId: `r${f.version}` });
    const json = () => JSON.parse(new TextDecoder().decode(body));
    const id = /\/files\/([^/]+)$/.exec(url.pathname)?.[1];
    const file = this.files.find((f) => f.id === id);
    const session = url.searchParams.get('upload_id');
    if (url.pathname.endsWith('/about')) return { status: 200, json: { user: { emailAddress: 'me@example.com' } } };
    if (session) {
      const { file: old, meta } = this.uploads.get(session)!;
      const now = old ?? { id: `g${String(this.next()).padStart(5, '0')}`, name: meta.name, kind: meta.properties.onespace, bytes: body, version: 0 };
      Object.assign(now, { bytes: body, version: this.next() });
      if (!old) this.files.push(now);
      // Without what `fields` asked for, which Google doesn't promise here.
      return { status: 200, json: { id: now.id, name: now.name } };
    }
    if (id && !file) return { status: 404, json: {} };
    if (url.pathname.startsWith('/upload/')) {
      const upload = `u${this.next()}`;
      this.uploads.set(upload, { file: file ?? null, meta: json() });
      return { status: 200, location: `https://www.googleapis.com/upload/drive/v3/files?upload_id=${upload}` };
    }
    if (method === 'POST') {
      const { name, properties } = json();
      const made = { id: `f${this.next()}`, name, kind: properties.onespace, bytes: new Uint8Array(), version: 1 };
      this.files.push(made);
      return { status: 200, json: { id: made.id } };
    }
    if (method === 'DELETE') {
      this.files = this.files.filter((f) => f !== file);
      return { status: 204 };
    }
    if (file) return url.searchParams.get('alt') === 'media' ? { status: 200, bytes: file.bytes } : { status: 200, json: show(file) };
    const kind = /value='(\w+)'/.exec(url.searchParams.get('q')!)![1];
    const all = this.files.filter((f) => f.kind === kind);
    // Two to a page.
    const from = Number(url.searchParams.get('pageToken') ?? 0);
    return { status: 200, json: { files: all.slice(from, from + 2).map(show), ...(all.length > from + 2 ? { nextPageToken: String(from + 2) } : {}) } };
  }

  private microsoft(method: string, url: URL, body: Uint8Array, match: string | undefined) {
    const show = (f: Stored) => ({ name: f.name.split('/').at(-1), size: f.bytes.length, cTag: `c${f.version}`, eTag: `e${f.version}`, file: {} });
    const [, path, action] = /approot(?::\/([^:]+)(?::\/(\w+))?)?$/.exec(decodeURIComponent(url.pathname))!;
    if (!path) return { status: 200, json: { createdBy: { user: { displayName: 'Me' } } } };
    const file = this.files.find((f) => f.name === path);
    if (action === 'children') {
      const all = this.files.filter((f) => f.name.startsWith(`${path}/`) && !f.name.slice(path.length + 1).includes('/'));
      const from = Number(url.searchParams.get('skip') ?? 0);
      if (all.length === 0) return { status: 404, json: {} };
      const next = new URL(url);
      next.searchParams.set('skip', String(from + 2));
      return { status: 200, json: { value: all.slice(from, from + 2).map(show), ...(all.length > from + 2 ? { '@odata.nextLink': next.toString() } : {}) } };
    }
    if (method === 'PUT') {
      if (match !== undefined && match !== `e${file?.version}`) return { status: 412, json: {} };
      const now = file ?? { id: path, name: path, kind: '', bytes: body, version: 0 };
      Object.assign(now, { bytes: body, version: this.next() });
      if (!file) this.files.push(now);
      return { status: 200, json: show(now) };
    }
    if (!file) return { status: 404, json: {} };
    if (method === 'DELETE') {
      this.files = this.files.filter((f) => f !== file);
      return { status: 204 };
    }
    return action === 'content' ? { status: 200, bytes: file.bytes } : { status: 200, json: show(file) };
  }
}

// ---------- Devices

interface Running {
  platform: Platform;
  store: Store;
  device: Device;
  sync: SyncService;
}
let cloud: FakeCloud;
let all: Running[];
let canApply: boolean;
async function start(platform: Platform): Promise<Running> {
  await openData(platform);
  const store = await startStore(platform);
  const device = await loadDevice(platform.files);
  const sync = await startSync(store, platform, device, { flush: async () => undefined, canApply: () => canApply, onProblem: (e) => { throw e; } });
  all.push({ platform, store, device, sync });
  return all.at(-1)!;
}
async function make(service: CloudId, port: number | null = 5000): Promise<Running> {
  const web = await createWebPlatform();
  const running = await start({ ...web, os: port === null ? 'ios' : 'windows', cloud: cloud.for(web.files, port) });
  expect(await running.sync.addCloud(service, new AbortController().signal)).toBe(true);
  return running;
}
const rounds = async (...devices: Running[]) => {
  for (const d of devices) await d.sync.syncNow();
};
const titles = (d: Running) => d.store.get().reminders.map((r) => r.title).sort();
const problems = (d: Running) => Object.values(d.sync.get().sources).map((s) => s.problem + s.waiting).join();
const stroke = (id: string) => ({ id, tool: 'PEN' as const, color: 1, width: 1, points: [1, 2, 1] });
async function writeNote(d: Running) {
  await d.platform.files.write('files/note_images/cat.jpg', new Uint8Array([1, 2, 3]));
  const book = await createPage(d.store, { parentId: null, title: 'Book' });
  const note = await createPage(d.store, { parentId: book, title: 'Note' }, (id) => [newBlock(id, 1, { type: 'IMAGE', text: 'cat.jpg' })]);
  await d.store.write([setPart(note, 'ink', encodeInk([stroke('1')]))]);
  return note;
}
const rename = (d: Running, from: string, to: string) => d.store.write([{ sql: 'UPDATE reminders SET title = ? WHERE title = ?', params: [to, from] }]);
const strokes = async (d: Running, note: string) => decodeInk(await readPart(d.platform.db, note, 'ink'))!.map((s) => s.id).sort();

beforeEach(() => {
  cloud = new FakeCloud();
  all = [];
  canApply = true;
});
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(all.map((d) => d.sync.stop()));
});

describe.each(['google', 'onedrive'] as const)('through %s', (service) => {
  it('brings everything over, then only asks whether the bundle changed', async () => {
    const [a, b] = [await make(service), await make(service)];
    const note = await writeNote(a);
    await quickAdd(b.store, 'From B');
    await rounds(a, b, a, b, a, b);
    expect(titles(a)).toEqual(['From B']);
    expect(await strokes(b, note)).toEqual(['1']);
    expect(await b.platform.files.read('files/note_images/cat.jpg')).toEqual(new Uint8Array([1, 2, 3]));
    expect(problems(a) + problems(b)).toBe('');
    expect(cloud.named('onespace-sync.zip')).toHaveLength(1);
    expect(await a.platform.files.list('cache/cloud')).toEqual([]);

    cloud.log = [];
    await rounds(a, b, a, b);
    expect(cloud.writes()).toEqual([]);
    expect(cloud.log).toHaveLength(4);
  });

  it('keeps both sides of a conflict, logs what lost, and makes a safety copy first', async () => {
    const [a, b] = [await make(service), await make(service)];
    const note = await writeNote(a);
    await quickAdd(a.store, 'Milk');
    await rounds(a, b, a, b);
    const copies = (await listCopies(b.platform)).length;
    await rename(a, 'Milk', 'Oat milk');
    await a.store.write([setPart(note, 'ink', encodeInk([stroke('1'), stroke('a')]))]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await rename(b, 'Milk', 'Soy milk');
    await b.store.write([setPart(note, 'ink', encodeInk([stroke('1'), stroke('b')]))]);
    await rounds(a, b, a, b);
    for (const d of [a, b]) {
      expect(titles(d)).toEqual(['Soy milk']);
      expect(await strokes(d, note)).toEqual(['1', 'a', 'b']);
    }
    expect((await readLog(b.store)).find((l) => l.kind === 'fields')!.detail).toContain('Oat milk');
    expect((await listCopies(b.platform)).length).toBeGreaterThan(copies);
    cloud.log = [];
    await rounds(a, b);
    expect(cloud.writes()).toEqual([]);
  });

  it('loses nothing when two devices write at the same moment', async () => {
    const [a, b] = [await make(service), await make(service)];
    await rounds(a, b, a);
    await quickAdd(a.store, 'A');
    await quickAdd(b.store, 'B');
    // B has checked that nothing changed, and now A is faster.
    cloud.before = { what: service === 'google' ? /^PATCH/ : /^PUT.*onespace-sync/, run: () => a.sync.syncNow() };
    await b.sync.syncNow();
    expect(cloud.before).toBeNull();
    await rounds(a, b, a);
    expect([titles(a), titles(b)]).toEqual([['A', 'B'], ['A', 'B']]);

    // A device that joins later gets all of it from the one bundle.
    const c = await make(service);
    await c.sync.syncNow();
    expect(titles(c)).toEqual(['A', 'B']);
  });

  it('works while handwriting is missing, and never replaces it with an older version', async () => {
    const [a, b] = [await make(service), await make(service)];
    const note = await writeNote(a);
    await rounds(a, b, a);
    await a.store.write([setPart(note, 'ink', encodeInk([stroke('new')]))]);
    await a.sync.syncNow();
    cloud.files = cloud.files.filter((f) => !f.name.endsWith('.json'));
    await quickAdd(b.store, 'Meanwhile');
    await b.sync.syncNow();
    expect(problems(b)).toContain('still arriving');
    expect(await strokes(b, note)).toEqual(['1']);
    // A sees a bundle it didn't write, and that the file is gone.
    await rounds(a, b);
    expect(titles(a)).toEqual(['Meanwhile']);
    expect(await strokes(a, note)).toEqual(['new']);
    expect(await strokes(b, note)).toEqual(['new']);
    expect(problems(b)).toBe('');
  });

  it('replaces a damaged bundle, and one that was deleted', async () => {
    const [a, b] = [await make(service), await make(service)];
    await quickAdd(a.store, 'Kept');
    await a.sync.syncNow();
    const [bundle] = cloud.named('onespace-sync.zip');
    Object.assign(bundle!, { bytes: new Uint8Array(50), version: cloud.next() });
    await rounds(b, a, b);
    expect(titles(b)).toEqual(['Kept']);
    cloud.files = [];
    await a.sync.syncNow();
    expect(cloud.named('onespace-sync.zip')).toHaveLength(1);
  });

  it('asks to sign in again once the sign-in has ended, and goes on after that', async () => {
    const a = await make(service);
    await a.sync.syncNow();
    // An access token that runs out early is renewed without anyone noticing.
    cloud.access.clear();
    await quickAdd(a.store, 'One');
    await a.sync.syncNow();
    expect(problems(a)).toBe('');
    expect(cloud.refresh.has(a.device.get().clouds[0]!.refreshToken)).toBe(true);
    cloud.access.clear();
    cloud.refresh.clear();
    await a.sync.syncNow();
    expect(problems(a)).toContain('Sign in again');
    await a.sync.addCloud(service, new AbortController().signal);
    await a.sync.syncNow();
    expect(problems(a)).toBe('');
    expect(a.device.get().clouds).toHaveLength(1);
  });
});

describe('cloud sync', () => {
  it('makes one of two bundles that were added to Google Drive at once', async () => {
    const [a, b] = [await make('google'), await make('google')];
    await quickAdd(a.store, 'A');
    await quickAdd(b.store, 'B');
    cloud.before = { what: /^POST \/upload/, run: () => a.sync.syncNow() };
    await b.sync.syncNow();
    expect(cloud.named('onespace-sync.zip')).toHaveLength(2);
    await rounds(a, b, a);
    expect(cloud.named('onespace-sync.zip')).toHaveLength(1);
    expect([titles(a), titles(b)]).toEqual([['A', 'B'], ['A', 'B']]);
  });

  it('waits while a form is open, without writing over what it has not merged', async () => {
    const [a, b] = [await make('onedrive'), await make('onedrive')];
    await quickAdd(a.store, 'A');
    await a.sync.syncNow();
    await quickAdd(b.store, 'B');
    canApply = false;
    cloud.log = [];
    await b.sync.syncNow();
    expect(b.sync.get().held).toBe(true);
    expect(cloud.writes()).toEqual([]);
    canApply = true;
    await rounds(b, a);
    expect(titles(a)).toEqual(['A', 'B']);
  });

  it('brings newer data back after a restore only when asked', async () => {
    const a = await make('onedrive');
    await quickAdd(a.store, 'Old');
    await exportArchive(a.platform, '2.0.0', 'cache/b.zip');
    await quickAdd(a.store, 'New');
    await a.sync.syncNow();
    const { version } = cloud.named('onespace-sync.zip')[0]!;
    await restoreBackup(a.platform, 'cache/b.zip');
    // A round that comes between the restore and the restart must not send the old data.
    await a.sync.syncNow();
    await a.sync.stop();
    const again = await start(a.platform);
    await again.sync.syncNow();
    expect([again.device.get().paused, titles(again)]).toEqual([true, ['Old']]);
    expect(cloud.named('onespace-sync.zip')[0]!.version).toBe(version);
    await again.sync.resume();
    await again.sync.syncNow();
    expect(titles(again)).toEqual(['New', 'Old']);
  });

  it('shows a lost connection and recovers', async () => {
    const a = await make('google');
    await a.sync.syncNow();
    cloud.offline = true;
    await quickAdd(a.store, 'Offline');
    await a.sync.syncNow();
    expect(problems(a)).toContain("can't be reached");
    cloud.offline = false;
    const b = await make('google');
    await rounds(a, b);
    expect(problems(a)).toBe('');
    expect(titles(b)).toEqual(['Offline']);
  });

  it('syncs at start, when shown, and 10 seconds after the last edit', async () => {
    const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const view = new EventTarget();
    vi.stubGlobal('document', page);
    vi.stubGlobal('window', view);
    try {
      const { platform, sync } = await make('onedrive');
      await sync.stop();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
      const a = await start(platform);
      const ran = async () => {
        // Lets a round that began finish.
        for (let i = 0; i < 400; i++) await new Promise((resolve) => setImmediate(resolve));
        const count = cloud.log.length;
        cloud.log = [];
        return count > 0;
      };
      await ran();
      await vi.advanceTimersByTimeAsync(1600);
      expect(await ran()).toBe(true);

      await quickAdd(a.store, 'One');
      await ran();
      await vi.advanceTimersByTimeAsync(8000);
      await quickAdd(a.store, 'Two');
      await ran();
      await vi.advanceTimersByTimeAsync(8000);
      expect(await ran()).toBe(false);
      await vi.advanceTimersByTimeAsync(2100);
      expect(await ran()).toBe(true);

      // Not again right after a round.
      view.dispatchEvent(new Event('focus'));
      expect(await ran()).toBe(false);
      await vi.advanceTimersByTimeAsync(11_000);
      expect(await ran()).toBe(false);
      view.dispatchEvent(new Event('focus'));
      page.dispatchEvent(new Event('visibilitychange'));
      expect(await ran()).toBe(true);

      // Leaving the app sends an edit without waiting.
      await quickAdd(a.store, 'Three');
      await ran();
      page.visibilityState = 'hidden';
      page.dispatchEvent(new Event('visibilitychange'));
      expect(await ran()).toBe(true);
      await a.sync.stop();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('signs in with PKCE, the smallest scope and the right way back', async () => {
    await make('google');
    await make('google', null);
    await make('onedrive');
    await make('onedrive', null);
    const asked = cloud.pages.map((p) => Object.fromEntries(p.searchParams));
    expect(asked.map((p) => p.redirect_uri)).toEqual(['http://127.0.0.1:5000', 'com.googleusercontent.apps.ios:/auth', 'http://localhost:5000', 'onespace://auth']);
    expect(asked.map((p) => p.scope)).toEqual([...Array(2).fill('https://www.googleapis.com/auth/drive.file'), ...Array(2).fill('Files.ReadWrite.AppFolder offline_access')]);
    expect(asked.every((p) => p.code_challenge_method === 'S256' && p.code_challenge!.length === 43)).toBe(true);
  });

  it('turns away an answer to another sign-in, and saves nothing when cancelled', async () => {
    const web = await createWebPlatform();
    const adapter = cloud.for(web.files, 5000);
    let back: string | null = 'http://127.0.0.1:5000/?code=stolen&state=other';
    const a = await start({ ...web, os: 'windows', cloud: { ...adapter, signIn: async (page) => (page(5000), back) } });
    await expect(a.sync.addCloud('google', new AbortController().signal)).rejects.toThrow("wasn't the one");
    back = null;
    expect(await a.sync.addCloud('google', new AbortController().signal)).toBe(false);
    expect(a.device.get().clouds).toEqual([]);
    expect(cloud.log).toEqual([]);
  });

  it('uses the sign-in Android keeps, and renews a token that stopped working', async () => {
    const web = await createWebPlatform();
    const asked: [boolean, string | null][] = [];
    let token = 'android1';
    cloud.access.set(token, 'google');
    const googleToken = async (ask: boolean, stale: string | null) => {
      asked.push([ask, stale]);
      if (stale === token) cloud.access.set((token = 'android2'), 'google');
      return token;
    };
    const a = await start({ ...web, os: 'android', cloud: { ...cloud.for(web.files, null), googleToken } });
    await a.sync.addCloud('google', new AbortController().signal);
    expect(a.device.get().clouds).toEqual([{ service: 'google', account: 'me@example.com', refreshToken: '' }]);
    cloud.access.delete('android1');
    await a.sync.syncNow();
    expect(problems(a)).toBe('');
    expect(asked[0]).toEqual([true, null]);
    expect(asked.slice(1).every(([ask]) => !ask)).toBe(true);
    expect(asked).toContainEqual([false, 'android1']);
  });

  it('only talks to the services it knows', () => {
    for (const ok of ['https://graph.microsoft.com/v1.0/me', 'https://www.googleapis.com/drive/v3/files']) expect(cloudAddress(ok)).toBe(ok);
    for (const bad of ['http://www.googleapis.com/', 'https://www.googleapis.com:8443/', 'https://www.googleapis.com.example.com/', 'https://graph.microsoft.com@example.com/', 'https://me@graph.microsoft.com/', 'file:///a']) {
      expect(() => cloudAddress(bad), bad).toThrow();
    }
  });
});
