import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import type { Database } from '@sqlite.org/sqlite-wasm';
import { bindable, createRunningScheduler, hasExtension, pageAddress, pageHead, safePath, storedName, webAddress } from './shared';
import type { NotificationPermission, Platform, SqlValue } from './types';
import { readDirectory, readEntry, readEntryText, readSafeDirectory, writeZip } from './zip';

/**
 * The browser adapter, for developing the UI and for tests. Onespace doesn't ship on the web, so
 * the database and files live in memory and are gone after a reload.
 */
export async function createWebPlatform(): Promise<Platform> {
  const sqlite3 = await sqlite3InitModule();
  const { capi, wasm } = sqlite3;
  const storage = new Map<string, Uint8Array>();
  let db: Database | null = null;

  const connection = () => {
    if (!db) throw new Error('The database is not open.');
    return db;
  };
  const load = (bytes?: Uint8Array) => {
    const next = new sqlite3.oo1.DB(':memory:');
    try {
      if (bytes) {
        // An in-memory database can't use a write-ahead log, so mark the copy as a plain one.
        const copy = bytes.slice();
        copy[18] = copy[19] = 1;
        const flags = capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE;
        next.checkRc(
          capi.sqlite3_deserialize(next.pointer!, 'main', wasm.allocFromTypedArray(copy), copy.length, copy.length, flags),
        );
        if (next.selectValue('PRAGMA quick_check') !== 'ok') throw new Error('The database is damaged.');
      }
      next.exec('PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA temp_store = MEMORY');
      return next;
    } catch (error) {
      next.close();
      throw error;
    }
  };
  const bindOption = (params?: SqlValue[]) => (params?.length ? { bind: bindable(params) } : {});
  const read = (path: string) => {
    const bytes = storage.get(safePath(path));
    if (!bytes) throw new Error(`No such file: ${path}`);
    return bytes;
  };
  const blob = (path: string) => new Blob([read(path) as Uint8Array<ArrayBuffer>]);
  const collect = async (fill: (sink: (chunk: Uint8Array) => Promise<void>) => Promise<void>) => {
    const parts: Uint8Array<ArrayBuffer>[] = [];
    await fill(async (chunk) => void parts.push(chunk.slice()));
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  };
  const pick = (extensions: string[], more: { multiple?: boolean; webkitdirectory?: boolean } = {}) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = extensions.map((e) => `.${e}`).join(',');
    input.multiple = more.multiple ?? false;
    input.webkitdirectory = more.webkitdirectory ?? false;
    return new Promise<File[]>((resolve) => {
      input.onchange = () => resolve([...(input.files ?? [])]);
      input.oncancel = () => resolve([]);
      input.click();
    });
  };
  const keep = async (path: string, file: File) => storage.set(safePath(path), new Uint8Array(await file.arrayBuffer()));
  const permission = (): NotificationPermission => {
    if (!('Notification' in globalThis)) return 'denied';
    return Notification.permission === 'default' ? 'prompt' : Notification.permission;
  };

  return {
    kind: 'web',
    os: 'browser',
    db: {
      async open() {
        db ??= load();
      },
      async close() {
        db?.close();
        db = null;
      },
      async query<T>(sql: string, params?: SqlValue[]) {
        return connection().exec({ sql, ...bindOption(params), rowMode: 'object', returnValue: 'resultRows' }) as T[];
      },
      async write(statements) {
        connection().transaction((tx) => {
          for (const { sql, params } of statements) tx.exec({ sql, ...bindOption(params) });
        });
      },
      async snapshot(to) {
        storage.set(safePath(to), capi.sqlite3_js_db_export(connection()));
      },
      async replace(from) {
        if (storage.get(safePath(`${from}-wal`))?.length) {
          throw new Error('The browser preview cannot open a database with a separate log file.');
        }
        const next = load(read(from));
        db?.close();
        db = next;
        storage.delete(from);
      },
    },
    files: {
      read: async (path) => read(path).slice(),
      async write(path, bytes) {
        storage.set(safePath(path), bytes.slice());
      },
      async list(dir) {
        const prefix = `${safePath(dir)}/`;
        return [...storage.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => key.slice(prefix.length))
          .filter((name) => !name.includes('/'));
      },
      size: async (path) => read(path).length,
      async copy(from, to) {
        storage.set(safePath(to), read(from).slice());
      },
      async move(from, to) {
        safePath(to);
        const moving = [...storage].filter(([key]) => key === safePath(from) || key.startsWith(`${from}/`));
        if (moving.length === 0) throw new Error(`No such file: ${from}`);
        for (const key of storage.keys()) if (key === to || key.startsWith(`${to}/`)) storage.delete(key);
        for (const [key, bytes] of moving) {
          storage.delete(key);
          storage.set(to + key.slice(from.length), bytes);
        }
      },
      async remove(path) {
        safePath(path);
        for (const key of storage.keys()) if (key === path || key.startsWith(`${path}/`)) storage.delete(key);
      },
      url: async (path) => URL.createObjectURL(blob(path)),
      async importFile(to, { extensions }) {
        safePath(to);
        const [file] = await pick(extensions);
        if (!file) return null;
        await keep(to, file);
        return file.name;
      },
      async importFiles(toDir, { extensions }) {
        const names: string[] = [];
        for (const file of await pick(extensions, { multiple: true })) {
          names.push(storedName(file.name, names));
          await keep(`${toDir}/${names.at(-1)}`, file);
        }
        return names;
      },
      async importFolder(toDir, { extensions }) {
        const picked = await pick([], { webkitdirectory: true });
        if (picked.length === 0) return null;
        const files: string[] = [];
        for (const file of picked) {
          const path = file.webkitRelativePath.split('/').slice(1).join('/');
          if (!hasExtension(path, extensions) || path.split('/').some((part) => part.startsWith('.'))) continue;
          await keep(`${toDir}/${path}`, file);
          files.push(path);
        }
        return { name: picked[0]!.webkitRelativePath.split('/')[0]!, files };
      },
      async *readChunks(path) {
        const all = read(path);
        for (let at = 0; at < all.length; at += 1 << 20) yield all.slice(at, at + (1 << 20));
      },
      async writeChunks(path, chunks) {
        safePath(path);
        storage.set(path, await collect(async (sink) => {
          for await (const chunk of chunks) await sink(chunk);
        }));
      },
      async exportFile(from, suggestedName) {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob(from));
        link.download = suggestedName;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
        return true;
      },
    },
    archives: {
      async create(to, entries) {
        safePath(to);
        const sources = entries.map((e) => ({
          path: e.path,
          async *chunks() {
            yield 'text' in e ? new TextEncoder().encode(e.text) : read(e.file);
          },
        }));
        storage.set(to, await collect((sink) => writeZip(sources, sink)));
      },
      list: async (archive) => (await readDirectory(blob(archive))).map((e) => e.name),
      readText: async (archive, entry) => readEntryText(blob(archive), entry),
      async extractFile(archive, name, to) {
        const source = blob(archive);
        const entry = (await readDirectory(source)).find((e) => e.name === name);
        if (!entry) throw new Error(`${name} is not in the zip file.`);
        storage.set(safePath(to), await collect((sink) => readEntry(source, entry, sink)));
      },
      async extract(archive, toDir) {
        safePath(toDir);
        const source = blob(archive);
        for (const entry of await readSafeDirectory(source)) {
          storage.set(`${toDir}/${entry.name}`, await collect((sink) => readEntry(source, entry, sink)));
        }
      },
    },
    tray: null,
    zoom: null,
    folders: null,
    peers: null,
    cloud: null,
    calendars: null,
    handwriting: null,
    pen: null,
    secrets: null,
    biometric: null,
    protectScreen: null,
    notifications: {
      survivesExit: false,
      onAction: null,
      permission: async () => permission(),
      async requestPermission() {
        if ('Notification' in globalThis) await Notification.requestPermission();
        return permission();
      },
      ...createRunningScheduler((n) => {
        if (permission() === 'granted') new Notification(n.title, { body: n.body });
      }),
    },
    openUrl: async (url) => void window.open(webAddress(url), '_blank', 'noopener'),
    // Most sites refuse this to other pages (CORS): then the link keeps the name from its address.
    async webPage(url) {
      const address = pageAddress(url);
      if (!address) return null;
      try {
        const reply = await fetch(address, { signal: AbortSignal.timeout(10_000), credentials: 'omit', headers: { Accept: 'text/html' } });
        return reply.ok && /html/i.test(reply.headers.get('content-type') ?? 'html') ? pageHead(await reply.text()) : null;
      } catch {
        return null;
      }
    },
  };
}
