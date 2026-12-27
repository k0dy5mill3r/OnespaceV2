import type { ScheduledNotification, SqlValue } from './types';

/** SQLite has no booleans; Room stores them as 0 and 1. A missing value, NaN or Infinity is NULL on every system. */
export const bindable = (params: readonly (SqlValue | undefined)[] = []): (string | number | null)[] =>
  params.map((v) => (typeof v === 'boolean' ? Number(v) : v === undefined || (typeof v === 'number' && !Number.isFinite(v)) ? null : v));

/** Rejects paths that could leave Onespace's storage folder. */
export function safePath(path: string): string {
  const bad = /[\\:\0]/.test(path) || path.split('/').some((part) => part === '' || part === '.' || part === '..');
  if (bad) throw new Error(`Unsafe path: ${path}`);
  return path;
}

/** A picked file's name, made safe for storage and different from those already `taken`. */
export function storedName(name: string, taken: readonly string[]): string {
  const safe = name.replace(/[\\/:\0]/g, '-') || 'file';
  const dot = safe.lastIndexOf('.') > 0 ? safe.lastIndexOf('.') : safe.length;
  let unique = safe;
  for (let n = 2; taken.includes(unique); n++) unique = `${safe.slice(0, dot)} (${n})${safe.slice(dot)}`;
  return unique;
}

export const hasExtension = (name: string, extensions: readonly string[]): boolean =>
  extensions.some((e) => name.toLowerCase().endsWith(`.${e}`));

/** Only web addresses: a note could hold any text. */
export function webAddress(url: string): string {
  if (!/^https?:\/\//i.test(url)) throw new Error('Only web addresses can be opened.');
  return url;
}

/** A page whose title may be looked up: on the internet, not this device or the local network. The same rule as `page_address` in cloud.rs. */
export function pageAddress(url: string): string | null {
  if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) return null;
  const { hostname: host, username, password } = new URL(url);
  const v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  const [a, b] = v4 ? [Number(v4[1]), Number(v4[2])] : [-1, -1];
  const local = host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.startsWith('[') || !host.includes('.') ||
    a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  return local || username || password ? null : url;
}
/** At most this much of a page is read for its title. */
export const PAGE_HEAD = 512 << 10;
export const pageHead = (html: string): string => {
  const end = html.search(/<\/head\s*>/i);
  return html.slice(0, Math.min(end >= 0 ? end : html.length, PAGE_HEAD));
};

/** "host:port", if that can only be on the local network or a tailnet. */
export function nearbyAddress(address: string): string {
  const [, name, v6, port] = /^(?:([\w.-]+)|\[([\da-f:]+)\]):(\d{1,5})$/i.exec(address) ?? [];
  const ip = name && /^[\d.]+$/.test(name) ? name.split('.').map(Number) : null;
  const near = ip
    ? ip.length === 4 && ip.every((n) => n < 256) &&
      (ip[0] === 10 || ip[0] === 127 || (ip[0] === 192 && ip[1] === 168) || (ip[0] === 169 && ip[1] === 254) || (ip[0] === 172 && ip[1]! >> 4 === 1) || (ip[0] === 100 && ip[1]! >> 6 === 1))
    : name
      ? !name.includes('.') || /\.(local|lan|home|internal|home\.arpa|ts\.net)$/i.test(name)
      : v6 !== undefined && (v6 === '::1' || /^(f[cd]..|fe[89ab].):/i.test(v6));
  if (!near || Number(port) > 65535 || Number(port) === 0) throw new Error('Use an address on your own network or tailnet, like 192.168.1.20.');
  return address;
}

const CLOUD_HOSTS = ['graph.microsoft.com', 'login.microsoftonline.com', 'oauth2.googleapis.com', 'www.googleapis.com'];
/** Only the cloud services Onespace syncs through. src-tauri/src/cloud.rs has the same rule. */
export function cloudAddress(url: string): string {
  const { protocol, host, username, password } = new URL(url);
  if (protocol !== 'https:' || !CLOUD_HOSTS.includes(host) || username || password) throw new Error("That isn't a cloud service Onespace uses.");
  return url;
}

/** Runs tasks one at a time, so nothing slips between the statements of a transaction. */
export function createQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task);
    tail = run.catch(() => undefined);
    return run;
  };
}

/** Fires notifications while the app runs, for systems that can't schedule them. */
export function createRunningScheduler(show: (n: ScheduledNotification) => void) {
  const pending = new Map<number, ScheduledNotification>();
  let timer: ReturnType<typeof setInterval> | undefined;
  const tick = () => {
    for (const n of pending.values()) {
      if (n.at.getTime() > Date.now()) continue;
      pending.delete(n.id);
      show(n);
    }
    if (pending.size === 0) {
      clearInterval(timer);
      timer = undefined;
    }
  };
  return {
    async schedule(notifications: ScheduledNotification[]) {
      for (const n of notifications) pending.set(n.id, n);
      // Checking the clock, rather than one long timeout each, stays right after the computer sleeps.
      if (pending.size > 0) timer ??= setInterval(tick, 1000);
    },
    async cancel(ids: number[]) {
      for (const id of ids) pending.delete(id);
    },
  };
}
