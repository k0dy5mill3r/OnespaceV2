import { defaultWindowIcon } from '@tauri-apps/api/app';
import { Channel, convertFileSrc, invoke } from '@tauri-apps/api/core';
import { Menu } from '@tauri-apps/api/menu';
import { appLocalDataDir, join } from '@tauri-apps/api/path';
import { TrayIcon } from '@tauri-apps/api/tray';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open, save } from '@tauri-apps/plugin-dialog';
import { BaseDirectory, copyFile, exists, mkdir, open as openFile, readDir, readFile, remove, rename, stat, writeFile } from '@tauri-apps/plugin-fs';
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';
import { openUrl } from '@tauri-apps/plugin-opener';
import { bindable, cloudAddress, createRunningScheduler, hasExtension, nearbyAddress, pageAddress, safePath, storedName, webAddress } from './shared';
import type { CloudReply, PeerReply, PeerRequest, Platform, TrayOptions } from './types';

/** Windows and macOS. SQLite and zip work happens in Rust (src-tauri/src/db.rs and archive.rs). */
export function createTauriPlatform(): Platform {
  const base = { baseDir: BaseDirectory.AppLocalData };
  const makeParent = async (path: string) => {
    const dir = safePath(path).split('/').slice(0, -1).join('/');
    await mkdir(dir, { ...base, recursive: true });
  };
  const removeIfThere = async (path: string) => {
    if (await exists(safePath(path), base)) await remove(path, { ...base, recursive: true });
  };
  const nameOf = (path: string) => path.split(/[\\/]/).pop() || path;
  const copyIn = async (from: string, to: string) => {
    await makeParent(to);
    await copyFile(from, to, { toPathBaseDir: BaseDirectory.AppLocalData });
  };
  let tray: Promise<void> | null = null;
  let trayOptions: TrayOptions | null = null;
  const hide = async () => {
    await trayOptions?.beforeLeaving();
    await getCurrentWindow().hide();
  };
  const quit = async () => {
    // Failing to save must not make the app impossible to quit.
    await trayOptions?.beforeLeaving().catch(console.error);
    await getCurrentWindow().hide();
    await trayOptions?.beforeQuitting().catch(console.error);
    await getCurrentWindow().destroy();
  };

  return {
    kind: 'tauri',
    os: navigator.userAgent.includes('Mac') ? 'macos' : 'windows',
    db: {
      open: () => invoke('db_open'),
      close: () => invoke('db_close'),
      query: (sql, params) => invoke('db_query', { sql, params: bindable(params) }),
      write: (statements) =>
        invoke('db_write', { statements: statements.map((s) => ({ sql: s.sql, params: bindable(s.params) })) }),
      snapshot: (to) => invoke('db_snapshot', { to }),
      replace: (from) => invoke('db_replace', { from }),
    },
    files: {
      read: async (path) => readFile(safePath(path), base),
      async write(path, bytes) {
        await makeParent(path);
        await writeFile(path, bytes, base);
      },
      async list(dir) {
        if (!(await exists(safePath(dir), base))) return [];
        return (await readDir(dir, base)).filter((e) => e.isFile).map((e) => e.name);
      },
      size: async (path) => (await stat(safePath(path), base)).size,
      async copy(from, to) {
        await makeParent(to);
        await copyFile(safePath(from), to, { fromPathBaseDir: BaseDirectory.AppLocalData, toPathBaseDir: BaseDirectory.AppLocalData });
      },
      async move(from, to) {
        safePath(from);
        await makeParent(to);
        await removeIfThere(to);
        await rename(from, to, { oldPathBaseDir: BaseDirectory.AppLocalData, newPathBaseDir: BaseDirectory.AppLocalData });
      },
      remove: removeIfThere,
      url: async (path) => convertFileSrc(await join(await appLocalDataDir(), safePath(path))),
      async importFile(to, { title, extensions }) {
        const picked = await open({ title, multiple: false, directory: false, filters: [{ name: title, extensions }] });
        if (!picked) return null;
        await copyIn(picked, to);
        return nameOf(picked);
      },
      async importFiles(toDir, { title, extensions }) {
        const names: string[] = [];
        for (const file of (await open({ title, multiple: true, directory: false, filters: [{ name: title, extensions }] })) ?? []) {
          names.push(storedName(nameOf(file), names));
          await copyIn(file, `${toDir}/${names.at(-1)}`);
        }
        return names;
      },
      async importFolder(toDir, { title, extensions }) {
        const root = await open({ title, directory: true, recursive: true });
        if (!root) return null;
        const files: string[] = [];
        const copyAll = async (dir: string, inside: string) => {
          for (const entry of await readDir(dir)) {
            // macOS allows ":" in names, which storage doesn't.
            const path = inside + entry.name.replace(/[\\:]/g, '-');
            if (entry.name.startsWith('.')) continue;
            if (entry.isDirectory) await copyAll(await join(dir, entry.name), `${path}/`);
            else if (entry.isFile && hasExtension(entry.name, extensions)) {
              await copyIn(await join(dir, entry.name), `${toDir}/${path}`);
              files.push(path);
            }
          }
        };
        await copyAll(root, '');
        return { name: nameOf(root), files };
      },
      async *readChunks(path) {
        const file = await openFile(safePath(path), { ...base, read: true });
        try {
          for (;;) {
            const buffer = new Uint8Array(1 << 20);
            const count = await file.read(buffer);
            if (!count) return;
            yield buffer.subarray(0, count);
          }
        } finally {
          await file.close();
        }
      },
      async writeChunks(path, chunks) {
        await makeParent(path);
        const file = await openFile(path, { ...base, write: true, create: true, truncate: true });
        try {
          for await (const chunk of chunks) {
            for (let done = 0; done < chunk.length; ) done += await file.write(chunk.subarray(done));
          }
        } finally {
          await file.close();
        }
      },
      async exportFile(from, suggestedName) {
        const target = await save({ defaultPath: suggestedName });
        if (!target) return false;
        await copyFile(safePath(from), target, { fromPathBaseDir: BaseDirectory.AppLocalData });
        return true;
      },
    },
    archives: {
      create: (to, entries) => invoke('archive_create', { to, entries }),
      list: (archive) => invoke('archive_list', { archive }),
      readText: (archive, entry) => invoke('archive_read_text', { archive, entry }),
      extractFile: (archive, entry, to) => invoke('archive_extract_file', { archive, entry, to }),
      extract: (archive, toDir) => invoke('archive_extract', { archive, toDir }),
    },
    zoom: (factor) => getCurrentWebview().setZoom(factor),
    tray: {
      hide,
      async setTooltip(text) {
        await tray;
        await (await TrayIcon.getById('onespace'))?.setTooltip(text);
      },
      install(options) {
        trayOptions = options;
        tray ??= (async () => {
          const window = getCurrentWindow();
          const show = async () => {
            await window.show();
            await window.unminimize();
            await window.setFocus();
          };
          const menu = await Menu.new({
            items: [
              { id: 'open', text: 'Open Onespace', action: () => void show() },
              ...options.items.map((i) => ({ id: i.id, text: i.label, action: () => void (i.background?.() ? i.onSelect() : show().then(i.onSelect)) })),
              { item: 'Separator' },
              { id: 'quit', text: 'Quit', action: () => void quit() },
            ],
          });
          const icon = await defaultWindowIcon();
          // A reloaded page finds the icon it made before.
          if (await TrayIcon.getById('onespace')) await TrayIcon.removeById('onespace');
          await TrayIcon.new({
            id: 'onespace',
            tooltip: options.tooltip,
            menu,
            ...(icon ? { icon } : {}),
            showMenuOnLeftClick: false,
            action: (event) => {
              if (event.type === 'Click' && event.button === 'Left' && event.buttonState === 'Up') void show();
            },
          });
          await window.onCloseRequested(async (event) => {
            event.preventDefault();
            await (trayOptions?.keepRunning() ? hide() : quit());
          });
        })();
        return tray;
      },
    },
    folders: {
      pick: (title) => invoke('folder_pick', { title }),
      list: (folder, dir) => invoke('folder_list', { folder, dir }),
      copyIn: (folder, path, to) => invoke('folder_copy_in', { folder, path, to }),
      copyOut: (from, folder, path) => invoke('folder_copy_out', { from, folder, path }),
      remove: (folder, path) => invoke('folder_remove', { folder, path }),
      // A path: there's no access to give up.
      release: async () => undefined,
    },
    peers: {
      async serve(port, answer) {
        const requests = new Channel<{ id: number } & Omit<PeerRequest, 'body'>>();
        requests.onmessage = async ({ id, ...request }) => {
          const reply = await invoke<ArrayBuffer>('peer_body', { id })
            .then((body) => answer({ ...request, body: new Uint8Array(body) }))
            .catch((error): PeerReply => {
              console.error(error);
              return { status: 500, body: new Uint8Array() };
            });
          await invoke('peer_reply', reply.body, { headers: { 'x-id': String(id), 'x-status': String(reply.status) } });
        };
        return { addresses: await invoke<string[]>('peer_serve', { port, requests }), stop: () => invoke('peer_stop') };
      },
      async request(address, { method, path, auth, body }) {
        const headers = { 'x-address': nearbyAddress(address), 'x-method': method, 'x-path': path, 'x-auth': auth };
        const reply = new Uint8Array(await invoke<ArrayBuffer>('peer_request', body, { headers }));
        return { status: reply[0]! * 256 + reply[1]!, body: reply.subarray(2) };
      },
    },
    cloud: {
      async signIn(page, signal) {
        const port = await invoke<number>('sign_in_listen');
        const cancel = () => void invoke('sign_in_cancel');
        signal.addEventListener('abort', cancel);
        try {
          if (signal.aborted) return null;
          await openUrl(webAddress(page(port).url));
          const path = await invoke<string | null>('sign_in_wait');
          return path === null ? null : `http://127.0.0.1:${port}${path}`;
        } finally {
          signal.removeEventListener('abort', cancel);
          cancel();
        }
      },
      request: ({ method, url, headers, body, to }) =>
        invoke<CloudReply>('cloud_request', {
          request: { method, url: cloudAddress(url), headers, text: typeof body === 'string' ? body : null, file: typeof body === 'object' ? body.file : null, to: to ?? null },
        }),
      googleToken: null,
    },
    calendars: null,
    handwriting: null,
    pen: null,
    // Windows Credential Manager, the macOS Keychain (src-tauri/src/security.rs).
    secrets: {
      get: (name) => invoke<string | null>('secret_get', { name }),
      set: (name, value) => invoke('secret_set', { name, value }),
    },
    biometric: navigator.userAgent.includes('Mac')
      ? null
      : { available: () => invoke<boolean>('hello_available'), verify: (reason) => invoke<boolean>('hello_verify', { reason }) },
    // Windows leaves the window out of captures (WDA_EXCLUDEFROMCAPTURE), macOS out of screen sharing.
    protectScreen: (on) => getCurrentWindow().setContentProtected(on),
    notifications: {
      survivesExit: false,
      onAction: null,
      permission: async () => ((await isPermissionGranted()) ? 'granted' : 'prompt'),
      async requestPermission() {
        const answer = await requestPermission();
        return answer === 'default' ? 'prompt' : answer;
      },
      ...createRunningScheduler((n) => sendNotification({ id: n.id, title: n.title, body: n.body })),
    },
    openUrl: (url) => openUrl(webAddress(url)),
    // Rust asks for it, so the site's CORS rules don't apply.
    webPage: async (url) => {
      const address = pageAddress(url);
      return address ? invoke<string | null>('web_page', { url: address }).catch(() => null) : null;
    },
  };
}
