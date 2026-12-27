import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite';
import type { SQLiteDBConnection } from '@capacitor-community/sqlite';
import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Share } from '@capacitor/share';
import { FilePicker } from '@capawesome/capacitor-file-picker';
import { bindable, cloudAddress, createQueue, hasExtension, nearbyAddress, pageAddress, pageHead, safePath, storedName, webAddress } from './shared';
import type { CloudReply, DeviceCalendar, DeviceEvent, FolderEntry, FolderRef, NewDeviceEvent, NotificationPermission, PenAction, Platform, SqlRow, SqlValue } from './types';
import { readDirectory, readEntry, readEntryText, readSafeDirectory, writeZip } from './zip';

const directory = Directory.Data;
const CHANNEL = 'reminders';
/** Notifications with a "Mark done" button. */
const FINISHABLE = 'finishable';

/** native/onespace-device. iOS has everything but handwriting, googleToken and the Android-only security calls. */
interface DevicePlugin {
  /** `held`: the app could already use it before this pick (Android), so releasing it would take that away too. */
  pickFolder(): Promise<(Partial<FolderRef> & { held?: boolean }) | undefined>;
  /** `folders`: names of the folders inside; older builds of the plugin leave it out. */
  listFolder(o: { folder: string; dir: string }): Promise<{ files: FolderEntry[]; folders?: string[] }>;
  releaseFolder(o: { folder: string }): Promise<void>;
  copyIn(o: { folder: string; path: string; to: string }): Promise<void>;
  copyOut(o: { from: string; folder: string; path: string }): Promise<void>;
  removeFile(o: { folder: string; path: string }): Promise<void>;
  signIn(o: { url: string; scheme: string }): Promise<{ url?: string } | undefined>;
  cancelSignIn(): Promise<void>;
  googleToken(o: { ask: boolean; stale: string | null }): Promise<{ token?: string } | undefined>;
  cloudRequest(o: { method: string; url: string; headers: Record<string, string>; text?: string; file?: string; to?: string }): Promise<CloudReply>;
  checkPermissions(): Promise<{ calendar: string }>;
  requestPermissions(): Promise<{ calendar: string }>;
  calendars(): Promise<{ calendars: DeviceCalendar[] }>;
  events(o: { from: number; to: number }): Promise<{ events: DeviceEvent[] }>;
  addEvent(event: NewDeviceEvent): Promise<void>;
  removeEvent(event: DeviceEvent): Promise<void>;
  openEvent(event: DeviceEvent): Promise<void>;
  handwritingReady(): Promise<{ ready: boolean }>;
  prepareHandwriting(): Promise<void>;
  readHandwriting(o: { strokes: number[][]; width: number; height: number; before: string }): Promise<{ text: string }>;
  // iOS only.
  setPen(o: { on: boolean }): Promise<void>;
  addListener(event: 'penAction', listener: (o: { action: PenAction }) => void): Promise<{ remove(): Promise<void> }>;
  // Android only.
  getSecret(o: { name: string }): Promise<{ value?: string | null }>;
  setSecret(o: { name: string; value: string | null }): Promise<void>;
  biometricAvailable(): Promise<{ available: boolean }>;
  verifyBiometric(o: { reason: string }): Promise<{ verified: boolean }>;
  setSecure(o: { on: boolean }): Promise<void>;
}
const device = registerPlugin<DevicePlugin>('OnespaceDevice');

/** Android and iOS. */
export function createCapacitorPlatform(): Platform {
  const sqlite = new SQLiteConnection(CapacitorSQLite);
  const android = Capacitor.getPlatform() === 'android';
  const queue = createQueue();
  let db: SQLiteDBConnection | null = null;

  // ---------- Database (call these inside the queue)

  const connection = () => {
    if (!db) throw new Error('The database is not open.');
    return db;
  };
  const openDb = async () => {
    if (db) return;
    // A reloaded web view loses its connections while the native side still holds them.
    await sqlite.checkConnectionsConsistency();
    // The version only matters with the plugin's upgrade scripts, which Onespace never registers.
    const next = await sqlite.createConnection('onespace', false, 'no-encryption', 1, false);
    try {
      await next.open();
      // Deleted notes are overwritten, not left readable in free pages; temporary tables never touch the disk.
      // As queries: secure_delete answers with a row, and Android's execute refuses any statement that does.
      await next.query('PRAGMA secure_delete = ON');
      await next.query('PRAGMA temp_store = MEMORY');
    } catch (error) {
      await sqlite.closeConnection('onespace', false);
      throw error;
    }
    db = next;
  };
  const closeDb = async () => {
    if (!db) return;
    db = null;
    await sqlite.closeConnection('onespace', false);
  };
  const select = async (sql: string, params?: SqlValue[]): Promise<SqlRow[]> =>
    (await connection().query(sql, bindable(params))).values ?? [];

  // ---------- Files

  const uriOf = async (path: string) => (await Filesystem.getUri({ path: safePath(path), directory })).uri;
  const uriExists = (uri: string) => Filesystem.stat({ path: uri }).then(() => true, () => false);
  const deleteUri = async (uri: string) => {
    if (await uriExists(uri)) await Filesystem.deleteFile({ path: uri });
  };
  const clearDb = async (uri: string) => {
    for (const suffix of ['', '-wal', '-shm']) await deleteUri(uri + suffix);
  };
  const makeParent = async (path: string) => {
    const dir = safePath(path).split('/').slice(0, -1).join('/');
    if (dir && !(await uriExists(await uriOf(dir)))) await Filesystem.mkdir({ path: dir, directory, recursive: true });
  };
  /** The zip read last, so an import doesn't load it again for every note inside. Anything removed is forgotten. */
  let zip: { path: string; blob: Blob } | null = null;
  const zipBlob = async (path: string) => {
    if (zip?.path !== path) zip = { path, blob: await (await fetchFile(path)).blob() };
    return zip.blob;
  };
  const remove = async (path: string) => {
    if (zip && (zip.path === path || zip.path.startsWith(`${path}/`))) zip = null;
    const info = await Filesystem.stat({ path: safePath(path), directory }).catch(() => null);
    if (info?.type === 'directory') await Filesystem.rmdir({ path, directory, recursive: true });
    else if (info) await Filesystem.deleteFile({ path, directory });
  };
  /** Reads through the web view's own file access, which skips the base64 bridge. */
  const fetchFile = async (path: string) => {
    const response = await fetch(Capacitor.convertFileSrc(await uriOf(path)));
    if (!response.ok) throw new Error(`No such file: ${path}`);
    return response;
  };
  async function* chunksOf(path: string) {
    const reader = (await fetchFile(path)).body!.getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) yield part.value;
  }
  /** Writes a file piece by piece, joining small chunks so each trip over the bridge is worthwhile. */
  const writeChunks = async (path: string, fill: (sink: (chunk: Uint8Array) => Promise<void>) => Promise<void>) => {
    await makeParent(path);
    await remove(path);
    let held: Uint8Array[] = [];
    let size = 0;
    let started = false;
    const flush = async () => {
      const data = await toBase64(held);
      held = [];
      size = 0;
      if (started) await Filesystem.appendFile({ path, directory, data });
      else await Filesystem.writeFile({ path, directory, data });
      started = true;
    };
    await fill(async (chunk) => {
      held.push(chunk);
      size += chunk.length;
      if (size >= 1 << 20) await flush();
    });
    if (size > 0 || !started) await flush();
  };

  /** On Android the picker can only write to the system's cache folder, so move the copy from there. */
  const keepPicked = async (from: string, to: string) => {
    const { uri } = await Filesystem.getUri({ path: 'picked', directory: Directory.Cache });
    await deleteUri(uri);
    await FilePicker.copyFile({ from, to: uri, overwrite: true });
    await makeParent(to);
    await remove(to);
    await Filesystem.rename({ from: uri, to: await uriOf(to) });
  };
  /** Phones filter by media type, which many note exports don't have, so check the name instead. */
  const checkName = (name: string, extensions: string[]) => {
    if (!hasExtension(name, extensions)) throw new Error(`Pick a ${extensions.map((e) => `.${e}`).join(' or ')} file.`);
  };

  return {
    kind: 'capacitor',
    os: Capacitor.getPlatform() === 'ios' ? 'ios' : 'android',
    db: {
      open: () =>
        queue(async () => {
          await openDb();
          const live = (await connection().getUrl()).url!;
          const aside = `${live}.previous`;
          if (!(await uriExists(aside)) || (await select("SELECT 1 FROM sqlite_master WHERE name = 'pages'")).length > 0) return;
          // Onespace stopped halfway through `replace`, and opening made a new, empty database.
          await closeDb();
          await clearDb(live);
          await Filesystem.rename({ from: aside, to: live });
          await openDb();
        }),
      close: () => queue(closeDb),
      query: <T>(sql: string, params?: SqlValue[]) => queue(async () => (await select(sql, params)) as T[]),
      write: (statements) =>
        queue(async () => {
          const conn = connection();
          await conn.beginTransaction();
          try {
            for (const s of statements) await conn.run(s.sql, bindable(s.params), false);
            await conn.commitTransaction();
          } catch (error) {
            await conn.rollbackTransaction();
            throw error;
          }
        }),
      snapshot: (to) =>
        queue(async () => {
          await makeParent(to);
          await remove(to);
          await select('PRAGMA wal_checkpoint(TRUNCATE)');
          await Filesystem.copy({ from: (await connection().getUrl()).url!, to: await uriOf(to) });
        }),
      replace: (from) =>
        queue(async () => {
          const source = await uriOf(from);
          if (!(await uriExists(source))) throw new Error(`No such file: ${from}`);
          await openDb();
          const live = (await connection().getUrl()).url!;
          const aside = `${live}.previous`;
          await select('PRAGMA wal_checkpoint(TRUNCATE)');
          await closeDb();
          await deleteUri(aside);
          await Filesystem.rename({ from: live, to: aside });
          try {
            await clearDb(live);
            await Filesystem.rename({ from: source, to: live });
            if (await uriExists(`${source}-wal`)) await Filesystem.rename({ from: `${source}-wal`, to: `${live}-wal` });
            await openDb();
            const [check] = await select('PRAGMA quick_check');
            if (!check || Object.values(check)[0] !== 'ok') throw new Error('The database is damaged.');
          } catch (error) {
            await closeDb();
            await clearDb(live);
            await Filesystem.rename({ from: aside, to: live });
            await openDb();
            throw error;
          }
          await deleteUri(aside);
        }),
    },
    files: {
      read: async (path) => new Uint8Array(await (await fetchFile(path)).arrayBuffer()),
      write: (path, bytes) => writeChunks(path, (sink) => sink(bytes)),
      async list(dir) {
        if (!(await uriExists(await uriOf(dir)))) return [];
        const { files } = await Filesystem.readdir({ path: dir, directory });
        return files.filter((f) => f.type === 'file').map((f) => f.name);
      },
      size: async (path) => (await Filesystem.stat({ path: safePath(path), directory })).size,
      async copy(from, to) {
        await makeParent(to);
        await remove(to);
        await Filesystem.copy({ from: safePath(from), to, directory, toDirectory: directory });
      },
      async move(from, to) {
        safePath(from);
        await makeParent(to);
        await remove(to);
        zip = null;
        await Filesystem.rename({ from, to, directory, toDirectory: directory });
      },
      remove,
      url: async (path) => Capacitor.convertFileSrc(await uriOf(path)),
      async importFile(to, { extensions }) {
        const picked = await FilePicker.pickFiles({ limit: 1 }).catch(nullIfCancelled);
        const file = picked?.files[0];
        if (!file?.path) return null;
        checkName(file.name, extensions);
        await keepPicked(file.path, to);
        return file.name;
      },
      async importFiles(toDir, { extensions }) {
        // Pictures come from the photo library, where names don't always end in an extension.
        const pictures = extensions.includes('jpg');
        const picked = await (pictures ? FilePicker.pickImages({ limit: 0 }) : FilePicker.pickFiles({ limit: 0 })).catch(nullIfCancelled);
        const files = picked?.files ?? [];
        if (!pictures) files.forEach((f) => checkName(f.name, extensions));
        const names: string[] = [];
        for (const file of files) {
          if (!file.path) continue;
          names.push(storedName(file.name, names));
          await keepPicked(file.path, `${toDir}/${names.at(-1)}`);
        }
        return names;
      },
      async importFolder(toDir, { extensions }) {
        const picked = await device.pickFolder();
        if (!picked?.id) return null;
        const folder = picked.id;
        try {
          const files: string[] = [];
          // `dir` is the folder's own path, `inside` the same one as storage allows it.
          const copyAll = async (dir: string, inside: string) => {
            const { files: found, folders = [] } = await device.listFolder({ folder, dir });
            const clean = (name: string) => name.replace(/[\\:\0]/g, '-');
            for (const { name } of found) {
              if (name.startsWith('.') || !hasExtension(name, extensions)) continue;
              const to = `${toDir}/${inside}${clean(name)}`;
              await makeParent(to);
              await device.copyIn({ folder, path: dir ? `${dir}/${name}` : name, to: await uriOf(to) });
              files.push(inside + clean(name));
            }
            for (const name of folders) if (!name.startsWith('.')) await copyAll(dir ? `${dir}/${name}` : name, `${inside}${clean(name)}/`);
          };
          await copyAll('', '');
          return { name: picked.name ?? 'Imported notes', files };
        } finally {
          if (!picked.held) await device.releaseFolder({ folder }).catch(() => undefined);
        }
      },
      readChunks: (path) => chunksOf(path),
      writeChunks: (path, chunks) =>
        writeChunks(safePath(path), async (sink) => {
          for await (const chunk of chunks) await sink(chunk);
        }),
      async exportFile(from, suggestedName) {
        // The share sheet shows the file's own name and only reads from the cache folder. The app that
        // receives it may still be reading after this returns, so the copy stays until the next export.
        const name = suggestedName.replace(/[\\/:]/g, '-');
        const shared = { path: 'shared', directory: Directory.Cache, recursive: true };
        await Filesystem.rmdir(shared).catch(() => undefined);
        await Filesystem.mkdir(shared);
        const { uri } = await Filesystem.getUri({ path: safePath(`shared/${name}`), directory: Directory.Cache });
        await Filesystem.copy({ from: await uriOf(from), to: uri });
        return (await Share.share({ title: name, files: [uri] }).catch(nullIfCancelled)) !== null;
      },
    },
    archives: {
      create: (to, entries) =>
        writeChunks(to, (sink) =>
          writeZip(
            entries.map((e) => ({
              path: e.path,
              async *chunks() {
                if ('text' in e) yield new TextEncoder().encode(e.text);
                else yield* chunksOf(e.file);
              },
            })),
            sink,
          ),
        ),
      list: async (archive) => (await readDirectory(await zipBlob(archive))).map((e) => e.name),
      readText: async (archive, entry) => readEntryText(await zipBlob(archive), entry),
      async extractFile(archive, name, to) {
        const source = await zipBlob(archive);
        const entry = (await readDirectory(source)).find((e) => e.name === name);
        if (!entry) throw new Error(`${name} is not in the zip file.`);
        await writeChunks(to, (sink) => readEntry(source, entry, sink));
      },
      async extract(archive, toDir) {
        const source = await zipBlob(archive);
        for (const entry of await readSafeDirectory(source)) {
          await writeChunks(`${toDir}/${entry.name}`, (sink) => readEntry(source, entry, sink));
        }
      },
    },
    tray: null,
    zoom: null,
    folders: {
      async pick() {
        const picked = await device.pickFolder();
        return picked?.id ? { id: picked.id, name: picked.name ?? 'Folder', held: picked.held === true } : null;
      },
      list: async (folder, dir) => (await device.listFolder({ folder, dir: dir && safePath(dir) })).files,
      async copyIn(folder, path, to) {
        await makeParent(to);
        await remove(to);
        await device.copyIn({ folder, path: safePath(path), to: await uriOf(to) });
      },
      copyOut: async (from, folder, path) => device.copyOut({ from: await uriOf(from), folder, path: safePath(path) }),
      remove: (folder, path) => device.removeFile({ folder, path: safePath(path) }),
      release: (folder) => device.releaseFolder({ folder }),
    },
    peers: {
      serve: null,
      async request(address, { method, path, auth, body }) {
        const { status, data } = await CapacitorHttp.request({
          url: `http://${nearbyAddress(address)}${path}`, method, disableRedirects: true, responseType: 'arraybuffer', connectTimeout: 5000, readTimeout: 180_000,
          headers: { 'X-Onespace': auth, 'Content-Type': 'application/octet-stream' },
          ...(method === 'GET' ? {} : { dataType: 'file' as const, data: await toBase64([body]) }),
        });
        // Only a good reply comes back as base64.
        return { status, body: status === 200 && typeof data === 'string' ? fromBase64(data) : new Uint8Array() };
      },
    },
    cloud: {
      async signIn(page, signal) {
        const { url, redirect } = page(null);
        const cancel = () => void device.cancelSignIn();
        signal.addEventListener('abort', cancel);
        try {
          return signal.aborted ? null : ((await device.signIn({ url: webAddress(url), scheme: redirect.split(':')[0]! }))?.url ?? null);
        } finally {
          signal.removeEventListener('abort', cancel);
        }
      },
      async request({ method, url, headers, body, to }) {
        if (to !== undefined) {
          await makeParent(to);
          await remove(to);
        }
        return device.cloudRequest({
          method, url: cloudAddress(url), headers,
          ...(typeof body === 'string' ? { text: body } : body ? { file: await uriOf(body.file) } : {}),
          ...(to === undefined ? {} : { to: await uriOf(to) }),
        });
      },
      googleToken: Capacitor.getPlatform() === 'android' ? async (ask, stale) => (await device.googleToken({ ask, stale }))?.token ?? null : null,
    },
    calendars: {
      permission: async () => toPermission((await device.checkPermissions()).calendar),
      requestPermission: async () => toPermission((await device.requestPermissions()).calendar),
      calendars: async () => (await device.calendars()).calendars,
      events: async (from, to) => (await device.events({ from, to })).events,
      add: (event) => device.addEvent(event),
      open: (event) => device.openEvent(event),
      remove: (event) => device.removeEvent(event),
    },
    // Android's Keystore and BiometricPrompt (native/onespace-device, Security.java).
    secrets: android
      ? {
          get: async (name) => (await device.getSecret({ name })).value ?? null,
          set: (name, value) => device.setSecret({ name, value }),
        }
      : null,
    biometric: android
      ? { available: async () => (await device.biometricAvailable()).available, verify: async (reason) => (await device.verifyBiometric({ reason })).verified }
      : null,
    protectScreen: android ? (on) => device.setSecure({ on }) : null,
    handwriting:
      Capacitor.getPlatform() === 'android'
        ? {
            ready: async () => (await device.handwritingReady()).ready,
            prepare: () => device.prepareHandwriting(),
            read: async (strokes, { width, height }, before) => (await device.readHandwriting({ strokes, width, height, before })).text,
          }
        : null,
    pen: android
      ? null
      : {
          write(onAction) {
            const listener = device.addListener('penAction', ({ action }) => onAction(action));
            void device.setPen({ on: true });
            return () => {
              void device.setPen({ on: false });
              void listener.then((l) => l.remove());
            };
          },
        },
    notifications: {
      survivesExit: true,
      permission: async () => toPermission((await LocalNotifications.checkPermissions()).display),
      requestPermission: async () => toPermission((await LocalNotifications.requestPermissions()).display),
      async schedule(notifications) {
        if (notifications.length === 0) return;
        if (Capacitor.getPlatform() === 'android') {
          await LocalNotifications.createChannel({ id: CHANNEL, name: 'Reminders', importance: 4 });
        }
        await LocalNotifications.registerActionTypes({ types: [{ id: FINISHABLE, actions: [{ id: 'done', title: 'Mark done', foreground: true }] }] });
        await LocalNotifications.schedule({
          notifications: notifications.map(({ id, title, body, at, target, canFinish }) => ({
            id,
            title,
            body,
            channelId: CHANNEL,
            extra: { target },
            ...(canFinish ? { actionTypeId: FINISHABLE } : {}),
            schedule: { at, allowWhileIdle: true },
          })),
        });
      },
      async cancel(ids) {
        if (ids.length > 0) await LocalNotifications.cancel({ notifications: ids.map((id) => ({ id })) });
      },
      async onAction(listener) {
        await LocalNotifications.removeAllListeners();
        await LocalNotifications.addListener('localNotificationActionPerformed', ({ actionId, notification }) => {
          const extra = (typeof notification.extra === 'string' ? JSON.parse(notification.extra) : notification.extra) as { target?: string } | undefined;
          if (extra?.target) listener(extra.target, actionId === 'done' ? 'done' : 'open');
        });
      },
    },
    openUrl: async (url) => void window.open(webAddress(url), '_blank'),
    // From outside the web view, so the site's CORS rules don't apply.
    async webPage(url) {
      const address = pageAddress(url);
      if (!address) return null;
      try {
        const { status, data, headers } = await CapacitorHttp.get({ url: address, responseType: 'text', connectTimeout: 8000, readTimeout: 10_000, headers: { Accept: 'text/html' } });
        const type = Object.entries(headers).find(([name]) => name.toLowerCase() === 'content-type')?.[1] ?? '';
        return status < 400 && typeof data === 'string' && (!type || /html/i.test(type)) ? pageHead(data) : null;
      } catch {
        return null;
      }
    },
  };
}

const toPermission = (state: string): NotificationPermission =>
  state === 'granted' || state === 'denied' ? state : 'prompt';

function nullIfCancelled(error: Error): null {
  if (/cancel/i.test(error.message)) return null;
  throw error;
}

const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text.replace(/\s/g, '')), (c) => c.charCodeAt(0));

function toBase64(parts: Uint8Array[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',', 2)[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob(parts as Uint8Array<ArrayBuffer>[]));
  });
}
