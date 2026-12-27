import type { FileAdapter, FolderRef, SecretStore } from '../platform';

/** Choices that belong to this device. They're kept apart from the data, so a restored backup doesn't change them. */

export interface PeerConfig {
  id: string;
  name: string;
  /** "host:port" */
  address: string;
  code: string;
}

export type CloudId = 'google' | 'onedrive';
export interface CloudConfig {
  service: CloudId;
  /** Whose storage it is, as the service puts it. */
  account: string;
  /** Empty where the system keeps the sign-in (Google on Android). */
  refreshToken: string;
}

/** Google Calendar on a computer, read only. Phones show their own calendars instead. */
export interface GoogleCalendarConfig {
  /** The Google account's address. */
  account: string;
  refreshToken: string;
  /** Calendars turned off here; null until the person chooses, when those ticked in Google Calendar show. */
  hidden: string[] | null;
}

export interface DeviceConfig {
  /** What other devices call this one. */
  name: string;
  folder: FolderRef | null;
  /** Where a copy of the notes as Markdown is kept. */
  markdown: FolderRef | null;
  peers: PeerConfig[];
  clouds: CloudConfig[];
  googleCalendar: GoogleCalendarConfig | null;
  /** The Microsoft sign-in for importing from OneNote, kept until the person signs out. */
  oneNote: { refreshToken: string } | null;
  serve: { on: boolean; port: number; code: string };
  paused: boolean;
  /** This device's name in versions when it last ran, and those it had before a restore. */
  replica: string;
  retired: string[];
  backup: {
    daily: boolean;
    onQuit: boolean;
    keep: number;
    /** A second copy goes here. */
    folder: FolderRef | null;
    lastAt: number;
    /** What the last backup covers (see sync_state), to skip one when nothing changed. */
    lastOf: string;
  };
  lock: LockConfig;
}

/** Minutes in the background or without a touch or key before Onespace locks; 0 locks as soon as it's in the background. */
export type LockAfter = 0 | 1 | 5 | 15;
export interface LockConfig {
  on: boolean;
  /** The PIN's salted PBKDF2 verifier (app/lock/pin.ts); "" until one is set. A secret, like the tokens. */
  pin: string;
  biometric: boolean;
  after: LockAfter;
  /** Covers the window in the app switcher and keeps it out of screenshots. */
  hideScreen: boolean;
}

const DEFAULTS: DeviceConfig = {
  name: '', folder: null, markdown: null, peers: [], clouds: [], googleCalendar: null, oneNote: null, serve: { on: false, port: 47600, code: '' }, paused: false, replica: '', retired: [],
  backup: { daily: true, onQuit: false, keep: 7, folder: null, lastAt: 0, lastOf: '' },
  lock: { on: false, pin: '', biometric: false, after: 1, hideScreen: false },
};

const FILE = 'device/config.json';
const NEW_FILE = 'device/config.new.json';

export interface Device {
  get(): DeviceConfig;
  set(changes: Partial<DeviceConfig>): Promise<void>;
  subscribe(listener: () => void): () => void;
}

/**
 * Refresh tokens, pairing codes and the PIN verifier. Where the system has a protected store they're kept there, as one entry,
 * and device/config.json has "" in their place. Older files that still hold them move them there the first time.
 */
interface Secrets {
  clouds: Record<string, string>;
  calendar: string;
  oneNote: string;
  peers: Record<string, string>;
  serve: string;
  pin: string;
}
const SECRETS = 'device-secrets';

export const secretsOf = (c: DeviceConfig): Secrets => ({
  clouds: Object.fromEntries(c.clouds.map((x) => [x.service, x.refreshToken])),
  calendar: c.googleCalendar?.refreshToken ?? '',
  oneNote: c.oneNote?.refreshToken ?? '',
  peers: Object.fromEntries(c.peers.map((x) => [x.id, x.code])),
  serve: c.serve.code,
  pin: c.lock.pin,
});
const hasSecrets = (s: Secrets) => [...Object.values(s.clouds), s.calendar, s.oneNote, ...Object.values(s.peers), s.serve, s.pin].some(Boolean);

/** Each one the file leaves empty comes from `kept`. */
export const withSecrets = (c: DeviceConfig, kept: Partial<Secrets>): DeviceConfig => ({
  ...c,
  clouds: c.clouds.map((x) => ({ ...x, refreshToken: x.refreshToken || (kept.clouds?.[x.service] ?? '') })),
  googleCalendar: c.googleCalendar && { ...c.googleCalendar, refreshToken: c.googleCalendar.refreshToken || (kept.calendar ?? '') },
  oneNote: c.oneNote && { refreshToken: c.oneNote.refreshToken || (kept.oneNote ?? '') },
  peers: c.peers.map((x) => ({ ...x, code: x.code || (kept.peers?.[x.id] ?? '') })),
  serve: { ...c.serve, code: c.serve.code || (kept.serve ?? '') },
  lock: { ...c.lock, pin: c.lock.pin || (kept.pin ?? '') },
});

export const withoutSecrets = (c: DeviceConfig): DeviceConfig => ({
  ...c,
  clouds: c.clouds.map((x) => ({ ...x, refreshToken: '' })),
  googleCalendar: c.googleCalendar && { ...c.googleCalendar, refreshToken: '' },
  oneNote: c.oneNote && { refreshToken: '' },
  peers: c.peers.map((x) => ({ ...x, code: '' })),
  serve: { ...c.serve, code: '' },
  lock: { ...c.lock, pin: '' },
});

export async function loadDevice(files: FileAdapter, secrets: SecretStore | null = null): Promise<Device> {
  const names = await files.list('device');
  let config = DEFAULTS;
  // The new file only stands alone if the app stopped while replacing the old one.
  const file = [FILE, NEW_FILE].find((f) => names.includes(f.split('/')[1]!));
  if (file) {
    try {
      const saved = JSON.parse(new TextDecoder().decode(await files.read(file))) as Partial<DeviceConfig>;
      config = { ...DEFAULTS, ...saved, serve: { ...DEFAULTS.serve, ...saved.serve }, backup: { ...DEFAULTS.backup, ...saved.backup }, lock: { ...DEFAULTS.lock, ...saved.lock } };
    } catch {
      // Damaged. Syncing then has to be set up again, but no data is at risk.
    }
  }
  let vault = secrets;
  /** What the protected store holds, to write it only when that changes. */
  let stored = '';
  if (vault) {
    try {
      const text = await vault.get(SECRETS);
      stored = text ?? '';
      const inFile = hasSecrets(secretsOf(config));
      config = withSecrets(config, text ? (JSON.parse(text) as Partial<Secrets>) : {});
      if (inFile) await keep(config);
    } catch (error) {
      // The store can't be used here: secrets stay in the file, as before, rather than be lost.
      console.error(error);
      vault = null;
    }
  }
  /** Secrets first, so stopping in between leaves them in both places, never in neither. */
  async function keep(c: DeviceConfig) {
    if (vault) {
      const text = JSON.stringify(secretsOf(c));
      if (text !== stored) {
        await vault.set(SECRETS, hasSecrets(secretsOf(c)) ? text : null);
        stored = text;
      }
    }
    await files.write(NEW_FILE, new TextEncoder().encode(JSON.stringify(vault ? withoutSecrets(c) : c)));
    await files.move(NEW_FILE, FILE);
  }
  const listeners = new Set<() => void>();
  let saving: Promise<void> = Promise.resolve();
  return {
    get: () => config,
    set(changes) {
      config = { ...config, ...changes };
      const next = config;
      listeners.forEach((l) => l());
      const save = saving.then(() => keep(next));
      saving = save.catch(() => undefined);
      return save;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
