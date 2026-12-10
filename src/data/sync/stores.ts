import type { CloudReply, CloudRequest, Platform, StoragePath } from '../../platform';
import type { CloudId } from '../device';
import { cloudName, type AccessToken } from './auth';

/** Files in someone's Google Drive or OneDrive, for cloud.ts. Both only show Onespace what it put there itself. */

/** Handwriting is named by its hash, photos as "note_images/a.jpg". */
export type CloudKind = 'bundle' | 'parts' | 'photos';
export const BUNDLE = 'onespace-sync.zip';

export interface CloudFile {
  id: string;
  name: string;
  size: number;
  /** Changes with the contents. */
  version: string;
  /** For replacing exactly this version, where the service can check that. */
  tag: string;
}

export interface CloudStore {
  /** Checks that the storage can be used, and says whose it is. */
  account(): Promise<string>;
  /** Google Drive allows several files with one name. */
  list(kind: CloudKind): Promise<CloudFile[]>;
  /** False when it's gone. */
  download(file: CloudFile, to: StoragePath): Promise<boolean>;
  /** Null when the file to replace changed or went since it was listed, as far as the service can tell. */
  upload(from: StoragePath, kind: CloudKind, name: string, replaces: CloudFile | null): Promise<CloudFile | null>;
  /** Does nothing when it's already gone. */
  remove(file: CloudFile): Promise<void>;
}

type Call = (request: Omit<CloudRequest, 'headers'> & { headers?: Record<string, string> }, accept?: number[]) => Promise<CloudReply>;

function caller(platform: Platform, service: CloudId, access: AccessToken): Call {
  const name = cloudName(service);
  return async (request, accept = []) => {
    const send = (token: string) => platform.cloud!.request({ ...request, headers: { ...request.headers, Authorization: `Bearer ${token}` } });
    const token = await access();
    let reply = await send(token);
    if (reply.status === 401) reply = await send(await access(token));
    const { status, text } = reply;
    if ((status >= 200 && status < 300) || accept.includes(status)) return reply;
    if (status === 507 || /storageQuotaExceeded|quotaLimitReached/.test(text)) throw new Error(`Your ${name} is full.`);
    if (status === 429 || status >= 500 || /rateLimitExceeded/i.test(text)) throw new Error(`${name} is busy. It's tried again soon.`);
    let why = '';
    try {
      why = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? '';
    } catch {
      // No explanation then.
    }
    throw new Error(`${name} refused: ${why || `error ${status}`}`);
  };
}

const BYTES = { 'Content-Type': 'application/octet-stream' };

// ---------- Google Drive: a folder "Onespace Sync". Files are found by a property, so it may be moved or renamed.

interface DriveFile {
  id: string;
  name: string;
  size?: string;
  headRevisionId?: string;
}

function googleDrive(call: Call): CloudStore {
  const API = 'https://www.googleapis.com/drive/v3';
  const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
  const FIELDS = 'id,name,size,headRevisionId';
  const headers = { 'Content-Type': 'application/json; charset=UTF-8' };
  const toFile = (f: DriveFile): CloudFile => ({ id: f.id, name: f.name, size: Number(f.size ?? 0), version: f.headRevisionId ?? '', tag: '' });
  const find = async (kind: CloudKind | 'folder') => {
    const out: DriveFile[] = [];
    let next = '';
    do {
      const query = new URLSearchParams({
        q: `properties has { key='onespace' and value='${kind}' } and trashed = false`, fields: `nextPageToken,files(${FIELDS})`, pageSize: '1000', ...(next ? { pageToken: next } : {}),
      });
      const page = JSON.parse((await call({ method: 'GET', url: `${API}/files?${query}` })).text) as { files: DriveFile[]; nextPageToken?: string };
      out.push(...page.files);
      next = page.nextPageToken ?? '';
    } while (next);
    return out;
  };
  const folder = async (): Promise<string> => {
    const [found] = await find('folder');
    if (found) return found.id;
    const body = JSON.stringify({ name: 'Onespace Sync', mimeType: 'application/vnd.google-apps.folder', properties: { onespace: 'folder' } });
    return (JSON.parse((await call({ method: 'POST', url: `${API}/files?fields=id`, headers, body })).text) as DriveFile).id;
  };
  return {
    async account() {
      const { user } = JSON.parse((await call({ method: 'GET', url: `${API}/about?fields=user(displayName,emailAddress)` })).text) as { user?: { displayName?: string; emailAddress?: string } };
      return user?.emailAddress || user?.displayName || '';
    },
    list: async (kind) => (await find(kind)).map(toFile),
    download: async ({ id }, to) => (await call({ method: 'GET', url: `${API}/files/${id}?alt=media`, to }, [404])).status !== 404,
    async upload(from, kind, name, replaces) {
      const query = `?uploadType=resumable&fields=${FIELDS}`;
      const started = replaces
        ? await call({ method: 'PATCH', url: `${UPLOAD}/${replaces.id}${query}`, headers, body: '{}' }, [404])
        : await call({ method: 'POST', url: `${UPLOAD}${query}`, headers, body: JSON.stringify({ name, parents: [await folder()], properties: { onespace: kind } }) });
      if (started.status === 404) return null;
      const sent = JSON.parse((await call({ method: 'PUT', url: started.location, headers: BYTES, body: { file: from } })).text) as DriveFile;
      // The reply needn't have all the fields that were asked for.
      const whole = sent.headRevisionId && sent.size ? sent : (JSON.parse((await call({ method: 'GET', url: `${API}/files/${sent.id}?fields=${FIELDS}` })).text) as DriveFile);
      return toFile(whole);
    },
    remove: async ({ id }) => void (await call({ method: 'DELETE', url: `${API}/files/${id}` }, [404])),
  };
}

// ---------- OneDrive: the folder Apps/Onespace, which Microsoft makes. Files are known by their path.

interface DriveItem {
  name: string;
  size?: number;
  cTag?: string;
  eTag?: string;
  file?: object;
}

function oneDrive(call: Call): CloudStore {
  const ROOT = 'https://graph.microsoft.com/v1.0/me/drive/special/approot';
  const SELECT = '$select=id,name,size,cTag,eTag,file';
  const at = (path: string) => `${ROOT}:/${path.split('/').map(encodeURIComponent).join('/')}`;
  const toFile = (path: string, name: string, f: DriveItem): CloudFile => ({ id: path, name, size: f.size ?? 0, version: f.cTag ?? f.eTag ?? '', tag: f.eTag ?? '' });
  /** Empty when there's no such folder yet. */
  const children = async (dir: string, prefix = '') => {
    const out: CloudFile[] = [];
    for (let url: string | undefined = `${at(dir)}:/children?${SELECT}&$top=200`; url; ) {
      const { status, text } = await call({ method: 'GET', url }, [404]);
      const page = (status === 404 ? { value: [] } : JSON.parse(text)) as { value: DriveItem[]; '@odata.nextLink'?: string };
      for (const f of page.value) if (f.file) out.push(toFile(`${dir}/${f.name}`, prefix + f.name, f));
      url = page['@odata.nextLink'];
    }
    return out;
  };
  return {
    async account() {
      const { createdBy } = JSON.parse((await call({ method: 'GET', url: ROOT })).text) as { createdBy?: { user?: { email?: string; displayName?: string } } };
      return createdBy?.user?.email || createdBy?.user?.displayName || '';
    },
    async list(kind) {
      if (kind === 'parts') return children('parts');
      if (kind === 'photos') return (await Promise.all(['note_images', 'project_photos', 'reminder_photos'].map((dir) => children(`photos/${dir}`, `${dir}/`)))).flat();
      const { status, text } = await call({ method: 'GET', url: `${at(BUNDLE)}?${SELECT}` }, [404]);
      return status === 404 ? [] : [toFile(BUNDLE, BUNDLE, JSON.parse(text) as DriveItem)];
    },
    download: async ({ id }, to) => (await call({ method: 'GET', url: `${at(id)}:/content`, to }, [404])).status !== 404,
    async upload(from, kind, name, replaces) {
      const path = kind === 'bundle' ? name : `${kind}/${name}`;
      const { status, text } = await call({ method: 'PUT', url: `${at(path)}:/content`, headers: { ...BYTES, ...(replaces?.tag ? { 'If-Match': replaces.tag } : {}) }, body: { file: from } }, [409, 412]);
      return status === 409 || status === 412 ? null : toFile(path, name, JSON.parse(text) as DriveItem);
    },
    remove: async ({ id }) => void (await call({ method: 'DELETE', url: at(id) }, [404])),
  };
}

export const openCloud = (platform: Platform, service: CloudId, access: AccessToken): CloudStore => (service === 'google' ? googleDrive : oneDrive)(caller(platform, service, access));
