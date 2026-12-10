import type { FileAdapter, FolderRef } from '../platform';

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
}

const DEFAULTS: DeviceConfig = {
  name: '', folder: null, markdown: null, peers: [], clouds: [], googleCalendar: null, serve: { on: false, port: 47600, code: '' }, paused: false, replica: '', retired: [],
  backup: { daily: true, onQuit: false, keep: 7, folder: null, lastAt: 0, lastOf: '' },
};

const FILE = 'device/config.json';
const NEW_FILE = 'device/config.new.json';

export interface Device {
  get(): DeviceConfig;
  set(changes: Partial<DeviceConfig>): Promise<void>;
  subscribe(listener: () => void): () => void;
}

export async function loadDevice(files: FileAdapter): Promise<Device> {
  const names = await files.list('device');
  let config = DEFAULTS;
  // The new file only stands alone if the app stopped while replacing the old one.
  const file = [FILE, NEW_FILE].find((f) => names.includes(f.split('/')[1]!));
  if (file) {
    try {
      const saved = JSON.parse(new TextDecoder().decode(await files.read(file))) as Partial<DeviceConfig>;
      config = { ...DEFAULTS, ...saved, serve: { ...DEFAULTS.serve, ...saved.serve }, backup: { ...DEFAULTS.backup, ...saved.backup } };
    } catch {
      // Damaged. Syncing then has to be set up again, but no data is at risk.
    }
  }
  const listeners = new Set<() => void>();
  let saving: Promise<void> = Promise.resolve();
  return {
    get: () => config,
    set(changes) {
      config = { ...config, ...changes };
      const bytes = new TextEncoder().encode(JSON.stringify(config));
      listeners.forEach((l) => l());
      const save = saving.then(async () => {
        await files.write(NEW_FILE, bytes);
        await files.move(NEW_FILE, FILE);
      });
      saving = save.catch(() => undefined);
      return save;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
