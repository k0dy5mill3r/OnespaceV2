/** Everything the shared app may ask of the operating system. UI code depends on these types only. */

export type SqlValue = string | number | boolean | null;
export type SqlRow = Record<string, string | number | null>;
export interface SqlStatement {
  sql: string;
  params?: SqlValue[];
}

/** A path inside Onespace's private storage, with "/" separators, e.g. "files/note_images/a.jpg". */
export type StoragePath = string;

export interface DatabaseAdapter {
  /** Opens onespace.db (creating an empty one) with foreign keys on. Never touches user_version. */
  open(): Promise<void>;
  close(): Promise<void>;
  query<T = SqlRow>(sql: string, params?: SqlValue[]): Promise<T[]>;
  /** Runs the statements in one transaction: all of them apply, or none do. */
  write(statements: SqlStatement[]): Promise<void>;
  /** Copies the whole database, write-ahead log included, to one file in storage. */
  snapshot(to: StoragePath): Promise<void>;
  /**
   * Swaps the live database for the file at `from` (moving its "-wal" too, which some backups
   * have) and reopens it. The old database is put back if the new one doesn't open cleanly.
   */
  replace(from: StoragePath): Promise<void>;
}

export interface PickOptions {
  title: string;
  /** Extensions without the dot, e.g. ["zip"]. */
  extensions: string[];
}

export interface FileAdapter {
  read(path: StoragePath): Promise<Uint8Array>;
  /** Creates parent folders and overwrites. */
  write(path: StoragePath, bytes: Uint8Array): Promise<void>;
  /** File names directly inside a folder; empty when the folder doesn't exist. */
  list(dir: StoragePath): Promise<string[]>;
  /** Size in bytes. */
  size(path: StoragePath): Promise<number>;
  /** Copies one file, replacing whatever is at `to`. */
  copy(from: StoragePath, to: StoragePath): Promise<void>;
  /** Moves a file or folder, replacing whatever is at `to`. */
  move(from: StoragePath, to: StoragePath): Promise<void>;
  /** Deletes a file or a whole folder; does nothing when it's already gone. */
  remove(path: StoragePath): Promise<void>;
  /** An address usable as an <img> src. */
  url(path: StoragePath): Promise<string>;
  /** Lets the person pick a file and copies it to `to`. Returns its name, or null if cancelled. */
  importFile(to: StoragePath, options: PickOptions): Promise<string | null>;
  /** Lets the person pick several files and copies them into `toDir`. Returns their names there; empty if cancelled. */
  importFiles(toDir: StoragePath, options: PickOptions): Promise<string[]>;
  /**
   * Lets the person pick a folder and copies its files with those extensions into `toDir`, skipping hidden
   * ones. Returns their paths there, or null if cancelled. Null itself where apps can't read a folder.
   */
  readonly importFolder: ((toDir: StoragePath, options: PickOptions) => Promise<{ name: string; files: string[] } | null>) | null;
  /** A file piece by piece, so large ones (backups) never sit in memory whole. */
  readChunks(path: StoragePath): AsyncIterable<Uint8Array>;
  /** Creates parent folders and overwrites, piece by piece. */
  writeChunks(path: StoragePath, chunks: AsyncIterable<Uint8Array>): Promise<void>;
  /** Save dialog on desktop, share sheet on phones, download on the web. False if cancelled. */
  exportFile(from: StoragePath, suggestedName: string): Promise<boolean>;
}

export type ArchiveSource = { path: string; text: string } | { path: string; file: StoragePath };

/** .zip files that already sit in storage (see importFile and exportFile). */
export interface ArchiveAdapter {
  create(to: StoragePath, entries: ArchiveSource[]): Promise<void>;
  list(archive: StoragePath): Promise<string[]>;
  /** One entry as UTF-8 text, or null when the archive doesn't have it. */
  readText(archive: StoragePath, entry: string): Promise<string | null>;
  /** Unpacks one entry to a file, whatever its name in the archive is. */
  extractFile(archive: StoragePath, entry: string, to: StoragePath): Promise<void>;
  /** Unpacks everything under `toDir`. Rejects archives whose paths would land outside it. */
  extract(archive: StoragePath, toDir: StoragePath): Promise<void>;
}

export interface TrayItem {
  id: string;
  label: string;
  /** Asked when it's chosen: true for something that doesn't need the window, which then stays as it is. */
  background?: () => boolean;
  onSelect: () => void;
}

export interface TrayOptions {
  tooltip: string;
  /** Shown between Open and Quit. */
  items: TrayItem[];
  /** Asked each time the window is closed: true hides it and keeps running, false quits. */
  keepRunning: () => boolean;
  /** Saves anything unsaved. Runs before hiding and before quitting. */
  beforeLeaving: () => Promise<void>;
  /** Runs after that when quitting, with the window already gone from the screen. */
  beforeQuitting: () => Promise<void>;
}

export interface TrayAdapter {
  /** Shows the tray icon. Calling it again only replaces the options. */
  install(options: TrayOptions): Promise<void>;
  /** What the icon says when pointed at. */
  setTooltip(text: string): Promise<void>;
  /** Hides the window, leaving the tray icon. */
  hide(): Promise<void>;
}

export type NotificationPermission = 'granted' | 'denied' | 'prompt';

export interface ScheduledNotification {
  /** A positive 32-bit integer. Scheduling an id again replaces it. */
  id: number;
  /** Given back when it's tapped: what it's about. */
  target: string;
  /** Whether it gets a "Mark done" button, where the system has buttons. */
  canFinish: boolean;
  title: string;
  body: string;
  at: Date;
}

export interface NotificationAdapter {
  /** False when notifications only fire while Onespace runs; schedule them again at every start. */
  readonly survivesExit: boolean;
  permission(): Promise<NotificationPermission>;
  requestPermission(): Promise<NotificationPermission>;
  schedule(notifications: ScheduledNotification[]): Promise<void>;
  cancel(ids: number[]): Promise<void>;
  /**
   * Tells when a notification is tapped, or its "Mark done" button is, also when that started the app.
   * Null on desktop, where a click only brings up the app.
   */
  readonly onAction: ((listener: (target: string, action: 'open' | 'done') => void) => Promise<void>) | null;
}

/** A folder the person chose outside Onespace's storage, remembered between starts. */
export interface FolderRef {
  id: string;
  name: string;
}
export interface FolderEntry {
  name: string;
  size: number;
  modifiedAt: number;
}

/** Paths inside a folder follow the rules of StoragePath. Everything fails when the folder can't be reached. */
export interface FolderAdapter {
  /** Null if cancelled. `held`: the app could already use it (it's another feature's folder), so `release` would take that away too. */
  pick(title: string): Promise<(FolderRef & { held?: boolean }) | null>;
  /** Files directly inside `dir` ("" for the folder itself); empty when there's no such folder. */
  list(folder: string, dir: string): Promise<FolderEntry[]>;
  copyIn(folder: string, path: string, to: StoragePath): Promise<void>;
  /** Creates the folders above it and overwrites. Other programs never see half a file where the system allows that. */
  copyOut(from: StoragePath, folder: string, path: string): Promise<void>;
  /** Takes folders that end up empty with it. Does nothing when the file is already gone. */
  remove(folder: string, path: string): Promise<void>;
  /** Gives up the lasting access `pick` took, where the system keeps one (phones). The folder can't be used after. */
  release(folder: string): Promise<void>;
}

export interface PeerRequest {
  method: 'GET' | 'POST' | 'PUT';
  /** Starts with "/sync/". */
  path: string;
  /** Proves who's asking. The adapters only pass it on. */
  auth: string;
  body: Uint8Array;
}
export interface PeerReply {
  status: number;
  body: Uint8Array;
}

/** Plain HTTP to other devices, on the local network or a tailnet only. */
export interface PeerAdapter {
  /** Answers other devices until `stop`. Null on phones, which end apps in the background. */
  readonly serve: ((port: number, answer: (request: PeerRequest) => Promise<PeerReply>) => Promise<{ addresses: string[]; stop: () => Promise<void> }>) | null;
  /** `address` is "host:port". */
  request(address: string, request: PeerRequest): Promise<PeerReply>;
}

export interface CloudRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Only the services in `cloudAddress` (shared.ts). */
  url: string;
  headers: Record<string, string>;
  body?: string | { file: StoragePath };
  /** Where the body of a good reply goes, instead of into `text`. After a failure, part of it may be there. */
  to?: StoragePath;
}
export interface CloudReply {
  status: number;
  /** The header of that name, or "". */
  location: string;
  text: string;
}

/** Signing in to cloud storage, and HTTPS to it from outside the web view, from which sign-in services refuse requests. */
export interface CloudAdapter {
  /**
   * Opens a sign-in page in the person's browser and resolves to the address that sent them back, or null if cancelled.
   * `page` gets the port this computer listens on, or null on phones, where `redirect` has a scheme of the app's own.
   */
  signIn(page: (port: number | null) => { url: string; redirect: string }, signal: AbortSignal): Promise<string | null>;
  /** Redirects are followed for GET only, and no headers go to another server. */
  request(request: CloudRequest): Promise<CloudReply>;
  /**
   * An access token for Google Drive from the system, which remembers the account. `stale` is one that stopped working.
   * Null if cancelled, or if the person has to be asked and `ask` is false. Null itself where Google lets apps sign in
   * through the browser: everywhere but Android.
   */
  readonly googleToken: ((ask: boolean, stale: string | null) => Promise<string | null>) | null;
}

export interface DeviceCalendar {
  id: string;
  name: string;
  account: string;
  isGoogle: boolean;
  /** CSS color. */
  color: string;
  writable: boolean;
  primary: boolean;
}
export interface DeviceEvent {
  id: string;
  calendarId: string;
  title: string;
  /** All-day events start and end at local midnight; `end` is the day after the last one. */
  begin: number;
  end: number;
  allDay: boolean;
  location: string;
  description: string;
  color: string;
}
export type NewDeviceEvent = Omit<DeviceEvent, 'id' | 'color'>;

/** The calendars already on the phone, Google's included. */
export interface CalendarAdapter {
  permission(): Promise<NotificationPermission>;
  requestPermission(): Promise<NotificationPermission>;
  calendars(): Promise<DeviceCalendar[]>;
  /** One entry for each time a repeating event happens. */
  events(from: number, to: number): Promise<DeviceEvent[]>;
  add(event: NewDeviceEvent): Promise<void>;
  /** Opens the event in the phone's calendar app, where it can be changed. */
  open(event: DeviceEvent): Promise<void>;
  remove(event: DeviceEvent): Promise<void>;
}

/** Turns handwriting into text without sending it anywhere. */
export interface HandwritingAdapter {
  /** False until the language has been downloaded, once. */
  ready(): Promise<boolean>;
  prepare(): Promise<void>;
  /** One line of writing: each stroke as x, y, x, y, … `before` is the text it follows. */
  read(strokes: number[][], area: { width: number; height: number }, before: string): Promise<string>;
}

/** What a double tap on the pen, or squeezing it, asks for: the eraser and back, the tool before this one, or the tools. */
export type PenAction = 'eraser' | 'previous' | 'tools';
export interface PenAdapter {
  /** Call while a note is open: the pen then draws on it, where the system would turn its strokes into typing. Ends with what it returns. */
  write(onAction: (action: PenAction) => void): () => void;
}

/** Small secrets (refresh tokens, pairing codes, the lock's PIN verifier) in the system's protected store, never in a file. */
export interface SecretStore {
  /** Null when there is none, or it can no longer be read. */
  get(name: string): Promise<string | null>;
  /** Null removes it. */
  set(name: string, value: string | null): Promise<void>;
}

/** Face, fingerprint or Windows Hello. */
export interface BiometricAdapter {
  /** False when the device has none set up. */
  available(): Promise<boolean>;
  /** False when the person cancels or picks the PIN instead. */
  verify(reason: string): Promise<boolean>;
}

export interface Platform {
  readonly kind: 'tauri' | 'capacitor' | 'web';
  readonly os: 'windows' | 'macos' | 'android' | 'ios' | 'browser';
  readonly db: DatabaseAdapter;
  readonly files: FileAdapter;
  readonly archives: ArchiveAdapter;
  /** Null where the system has no tray (phones, browsers). */
  readonly tray: TrayAdapter | null;
  /** Makes everything in the window larger or smaller, 1 being the system's size. Null where the system or browser zooms by itself (phones, browsers). */
  readonly zoom: ((factor: number) => Promise<void>) | null;
  readonly notifications: NotificationAdapter;
  /** Null where apps can't keep access to a chosen folder (browsers). */
  readonly folders: FolderAdapter | null;
  /** Null in browsers. */
  readonly peers: PeerAdapter | null;
  /** Null in browsers. */
  readonly cloud: CloudAdapter | null;
  /** Null where Onespace can't read the system's calendars (desktop, browsers). */
  readonly calendars: CalendarAdapter | null;
  /** Null where the system has no handwriting recognition Onespace can use (everything but Android). */
  readonly handwriting: HandwritingAdapter | null;
  /** Null where the pen needs nothing from the system but its events (everything but iOS). */
  readonly pen: PenAdapter | null;
  /** Null where the system has no protected store Onespace can use (iOS, browsers); secrets then stay in device/config.json. */
  readonly secrets: SecretStore | null;
  /** Null where Onespace can't ask for it (macOS, iOS, browsers): the lock then takes the PIN only. */
  readonly biometric: BiometricAdapter | null;
  /** Keeps the window out of screenshots, recordings and the app switcher's thumbnail. Null where the system has no way to (iOS, browsers). */
  readonly protectScreen: ((on: boolean) => Promise<void>) | null;
  /** Opens a web address in the person's browser. */
  openUrl(url: string): Promise<void>;
  /**
   * The start of a web page's HTML (its head, at most 512 KB), to read its title. Null when it can't be had: offline, not
   * HTML, a local address, or, in browsers, a site that doesn't allow it (CORS). Desktop and phones ask outside the web view.
   */
  webPage(url: string): Promise<string | null>;
}
