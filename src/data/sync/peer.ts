import type { PeerReply, PeerRequest, Platform } from '../../platform';
import type { PeerConfig } from '../device';
import { SCHEMA_VERSION } from '../schema';
import { neededPhotos, storedPhotos, type MergeDevice } from './engine';
import { hashOf, isPhotoName, packDevice, partHashes, readDevice, readPartByHash, squeeze, SYNC_FORMAT, unpackDevice, unsqueeze, type DeviceState } from './state';
import { readState } from './track';
import type { SyncOutcome } from './folder';

/**
 * Syncing straight with another device over HTTP:
 *
 *   GET  /sync/manifest             who it is, and which handwriting and photos it has
 *   PUT  /sync/part/<hash>          handwriting or items it lacks
 *   PUT  /sync/photo/<dir>/<name>
 *   POST /sync/merge                everything the caller has; the reply is the result, for the caller to merge
 *   GET  /sync/part/…, /sync/photo/…
 *
 * Both sides know a pairing code, which is never sent. A key made from it encrypts every message, so others on the
 * network can neither read nor change anything. A request also can't be sent twice, or much later.
 */

const DIRS = ['note_images', 'project_photos', 'reminder_photos'];
const PARTS = 'cache/peer-parts';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** How far two clocks may be apart. */
const DRIFT = 15 * 60_000;
const MAX_FILE = 60 << 20;

/** 80 random bits, in groups that are easy to type. */
export function newCode(): string {
  const picked = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => ALPHABET[b % 32]!);
  return [0, 4, 8, 12].map((i) => picked.slice(i, i + 4).join('')).join('-');
}
export const cleanCode = (code: string): string => code.toUpperCase().replace(/[^A-Z\d]/g, '');

const bytesOf = (text: string) => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;
const textOf = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

const keys = new Map<string, Promise<CryptoKey>>();
function keyFor(code: string): Promise<CryptoKey> {
  const clean = cleanCode(code);
  let key = keys.get(clean);
  if (!key) {
    key = (async () => {
      const secret = await crypto.subtle.importKey('raw', bytesOf(clean), 'PBKDF2', false, ['deriveKey']);
      const how = { name: 'PBKDF2', salt: bytesOf('onespace-sync-v1'), iterations: 100_000, hash: 'SHA-256' };
      return crypto.subtle.deriveKey(how, secret, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    })();
    keys.set(clean, key);
  }
  return key;
}

/** `about` isn't sent, but opening fails unless it's the same: a message can't be passed off as another. */
async function seal(key: CryptoKey, data: Uint8Array, about: string): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bytesOf(about) }, key, data as Uint8Array<ArrayBuffer>));
  const out = new Uint8Array(12 + sealed.length);
  out.set(iv);
  out.set(sealed, 12);
  return out;
}
async function unseal(key: CryptoKey, data: Uint8Array, about: string): Promise<Uint8Array> {
  const how = { name: 'AES-GCM', iv: data.slice(0, 12), additionalData: bytesOf(about) };
  return new Uint8Array(await crypto.subtle.decrypt(how, key, data.slice(12)));
}

interface Manifest {
  app: 'Onespace';
  format: number;
  schema: number;
  replica: string;
  name: string;
  /** Changes whenever its data does. */
  version: string;
  parts: string[];
  photos: string[];
}

const photoPath = (dir: string | undefined, name: string | undefined) => (dir && DIRS.includes(dir) && isPhotoName(name) ? `${dir}/${name}` : null);

const version = (state: DeviceState) => hashOf(packDevice({ ...state, writtenAt: 0 }));

async function describe(platform: Platform, name: string): Promise<Manifest> {
  const state = await readDevice(platform.db, name);
  return {
    app: 'Onespace', format: SYNC_FORMAT, schema: SCHEMA_VERSION, replica: state.replica, name, version: await version(state), parts: [...partHashes(state.tables)], photos: [...(await storedPhotos(platform))],
  };
}

export class Busy extends Error {}

// ---------- Answering

export interface Answering {
  platform: Platform;
  code: string;
  name: () => string;
  /** Throws Busy when the data can't change right now. */
  merge: MergeDevice;
  onMerged: (from: string, outcome: { changed: number; conflicts: number }) => void;
}

export function answerPeers({ platform, code, name, merge, onMerged }: Answering): (request: PeerRequest) => Promise<PeerReply> {
  const { db, files } = platform;
  const used = new Map<string, number>();
  const plain = (status: number): PeerReply => ({ status, body: new Uint8Array() });

  return async ({ method, path, auth, body }) => {
    const key = await keyFor(code);
    const now = Date.now();
    let data: Uint8Array;
    try {
      const at = Number(textOf(await unseal(key, fromBase64(auth), `${method} ${path}`)));
      if (!(Math.abs(now - at) < DRIFT)) return plain(408);
      for (const [old, when] of used) if (now - when > 2 * DRIFT) used.delete(old);
      if (used.has(auth)) return plain(401);
      used.set(auth, now);
      data = method === 'GET' ? body : await unseal(key, body, auth);
    } catch {
      return plain(401);
    }
    const reply = async (bytes: Uint8Array): Promise<PeerReply> => ({ status: 200, body: await seal(key, bytes, `reply ${auth}`) });
    const [, , kind, first, second] = path.split('/');
    const hash = /^[\da-f]{64}$/.test(first ?? '') ? first! : null;
    const photo = photoPath(first, second);

    if (method === 'GET' && kind === 'manifest') return reply(bytesOf(JSON.stringify(await describe(platform, name()))));
    if (kind === 'part' && hash) {
      if (method === 'GET') {
        const part = await readPartByHash(db, hash);
        return part === null ? plain(404) : reply(squeeze(part));
      }
      if ((await hashOf(unsqueeze(data))) !== hash) return plain(400);
      await files.write(`${PARTS}/${hash}`, data);
      return reply(new Uint8Array());
    }
    if (kind === 'photo' && photo) {
      const have = (await storedPhotos(platform)).has(photo);
      if (method === 'GET') return have ? reply(await files.read(`files/${photo}`)) : plain(404);
      if (!have) await files.write(`files/${photo}`, data);
      return reply(new Uint8Array());
    }
    if (method === 'POST' && kind === 'merge') {
      let remote;
      try {
        remote = unpackDevice(unsqueeze(data));
      } catch {
        return plain(409);
      }
      const sent = new Set(await files.list(PARTS));
      try {
        const result = await merge(remote, async (h) => (sent.has(h) ? unsqueeze(await files.read(`${PARTS}/${h}`)) : null));
        onMerged(remote.name, result);
      } catch (error) {
        if (error instanceof Busy) return plain(503);
        throw error;
      }
      for (const h of sent) await files.remove(`${PARTS}/${h}`);
      return reply(squeeze(packDevice(await readDevice(db, name()))));
    }
    return plain(404);
  };
}

// ---------- Asking

const PROBLEMS: Record<number, string> = {
  401: "The pairing code doesn't match.",
  408: 'The clocks of the two devices are too far apart.',
  409: 'The two devices have different versions of Onespace. Update both.',
};

async function ask({ peers }: Platform, peer: PeerConfig, method: PeerRequest['method'], path: string, data: Uint8Array = new Uint8Array()): Promise<Uint8Array | null> {
  const key = await keyFor(peer.code);
  const auth = toBase64(await seal(key, bytesOf(String(Date.now())), `${method} ${path}`));
  const body = method === 'GET' ? data : await seal(key, data, auth);
  const reply = await peers!.request(peer.address, { method, path, auth, body });
  if (reply.status === 404 && path !== '/sync/manifest') return null;
  if (reply.status === 503) throw new Busy(`${peer.name || 'The other device'} is busy.`);
  if (reply.status !== 200) throw new Error(PROBLEMS[reply.status] ?? `${peer.name || 'The other device'} couldn't answer (${reply.status}).`);
  return unseal(key, reply.body, `reply ${auth}`);
}

async function meet(platform: Platform, peer: PeerConfig): Promise<Manifest> {
  const theirs = JSON.parse(textOf((await ask(platform, peer, 'GET', '/sync/manifest'))!)) as Manifest;
  if (theirs.app !== 'Onespace' || theirs.format !== SYNC_FORMAT || theirs.schema !== SCHEMA_VERSION) throw new Error(PROBLEMS[409]);
  return theirs;
}

/** Checks the address and code, and says what the device is called. */
export async function pairWith(platform: Platform, peer: PeerConfig): Promise<string> {
  const theirs = await meet(platform, peer);
  if (theirs.replica === (await readState(platform.db)).replica) throw new Error("That's this device.");
  return theirs.name;
}

/** By peer: both sides' versions after the last complete sync, to stop early when neither has changed. */
const settled = new Map<string, string>();

export async function syncPeer(platform: Platform, peer: PeerConfig, name: string, merge: MergeDevice): Promise<SyncOutcome> {
  const { db, files } = platform;
  const theirs = await meet(platform, peer);
  const mine = await readDevice(db, name);
  if (theirs.replica === mine.replica) throw new Error("That's this device.");
  const out: SyncOutcome = { changed: 0, conflicts: 0, waiting: '', devices: [{ name: theirs.name, writtenAt: Date.now() }] };
  if (settled.get(peer.id) === `${await version(mine)} ${theirs.version}`) return out;

  const theirParts = new Set(theirs.parts);
  for (const hash of partHashes(mine.tables)) {
    const part = theirParts.has(hash) ? null : await readPartByHash(db, hash);
    if (part !== null) await ask(platform, peer, 'PUT', `/sync/part/${hash}`, squeeze(part));
  }
  const [needed, theirPhotos] = [await neededPhotos(platform), new Set(theirs.photos)];
  let stored = await storedPhotos(platform);
  let large = 0;
  for (const photo of needed) {
    if (theirPhotos.has(photo) || !stored.has(photo)) continue;
    if ((await files.size(`files/${photo}`)) > MAX_FILE) large++;
    else await ask(platform, peer, 'PUT', `/sync/photo/${photo}`, await files.read(`files/${photo}`));
  }
  const merged = unpackDevice(unsqueeze((await ask(platform, peer, 'POST', '/sync/merge', squeeze(packDevice(mine))))!));
  const result = await merge(merged, async (hash) => {
    const part = await ask(platform, peer, 'GET', `/sync/part/${hash}`);
    return part && unsqueeze(part);
  });
  stored = await storedPhotos(platform);
  let missing = 0;
  for (const photo of await neededPhotos(platform)) {
    if (stored.has(photo)) continue;
    const bytes = theirPhotos.has(photo) ? await ask(platform, peer, 'GET', `/sync/photo/${photo}`) : null;
    if (bytes) await files.write(`files/${photo}`, bytes);
    else missing++;
  }
  out.changed = result.changed;
  out.conflicts = result.conflicts;
  if (result.incomplete) out.waiting = 'Something changed meanwhile and follows next time.';
  else if (large > 0) out.waiting = `${large === 1 ? 'A photo is' : `${large} photos are`} too large to send directly.`;
  else if (missing > 0) out.waiting = `${missing === 1 ? 'A photo is' : `${missing} photos are`} on another device that hasn't synced yet.`;
  const after = await readDevice(db, name);
  // Edits made meanwhile haven't been sent.
  if (!result.incomplete && after.seq === mine.seq) settled.set(peer.id, `${await version(after)} ${await version(merged)}`);
  return out;
}
