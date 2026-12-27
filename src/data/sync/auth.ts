import type { CloudAdapter, Platform } from '../../platform';
import type { CloudConfig, CloudId } from '../device';
import { CLIENTS } from './clients';

/** Signing in to Google or Microsoft in the browser: OAuth 2.0 with PKCE, so no server of ours takes part. */

const SERVICES = {
  google: {
    name: 'Google Drive', page: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token',
    // Only files Onespace made itself.
    scope: 'https://www.googleapis.com/auth/drive.file', more: { access_type: 'offline', prompt: 'select_account consent' },
  },
  onedrive: {
    name: 'OneDrive', page: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    // Only the folder Apps/Onespace.
    scope: 'Files.ReadWrite.AppFolder offline_access', more: { response_mode: 'query', prompt: 'select_account' },
  },
  /** Not a place to sync: the events of a Google account, read only, for computers (phones read their own calendars). Uses Google's clients. */
  calendar: {
    name: 'Google Calendar', page: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token',
    scope: 'https://www.googleapis.com/auth/calendar.readonly', more: { access_type: 'offline', prompt: 'select_account consent' },
  },
  /** Not a place to sync either: reading OneNote notebooks to import them. Uses the OneDrive client, which needs the delegated permission Notes.Read. */
  onenote: {
    name: 'OneNote', page: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope: 'Notes.Read offline_access', more: { response_mode: 'query', prompt: 'select_account' },
  },
};
/** A service Onespace signs in to. */
export type ServiceId = keyof typeof SERVICES;
export const CLOUD_IDS: CloudId[] = ['google', 'onedrive'];
export const cloudName = (service: ServiceId): string => SERVICES[service].name;

/** Where Microsoft sends phones back to. Its scheme can't have dots there. AndroidManifest.xml and Info.plist have it too. */
const PHONE_REDIRECT = 'onespace://auth';

const isMicrosoft = (service: ServiceId) => service === 'onedrive' || service === 'onenote';

const fromSystem = (cloud: CloudAdapter, service: ServiceId) => (service === 'google' ? cloud.googleToken : null);

function clientOf(os: Platform['os'], service: ServiceId): { id: string; secret: string } {
  if (isMicrosoft(service)) return { id: CLIENTS.onedrive, secret: '' };
  return os === 'ios' ? { id: CLIENTS.google.ios, secret: '' } : CLIENTS.google.desktop;
}
/** False when this copy of Onespace was built without a client ID for it. */
export const canSignIn = ({ cloud, os }: Platform, service: ServiceId): boolean => cloud !== null && (fromSystem(cloud, service) !== null || clientOf(os, service).id !== '');

function redirectFor(service: ServiceId, clientId: string, port: number | null): string {
  // Microsoft ignores the port only for "localhost"; Google prefers the number.
  if (port !== null) return `http://${isMicrosoft(service) ? 'localhost' : '127.0.0.1'}:${port}`;
  return !isMicrosoft(service) ? `${clientId.split('.').reverse().join('.')}:/auth` : PHONE_REDIRECT;
}

const base64Url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const random = () => base64Url(crypto.getRandomValues(new Uint8Array(32)));

interface Tokens {
  access: string;
  until: number;
  /** Microsoft sends a new one each time, Google only the first. */
  refresh: string;
}

const ended = (service: ServiceId) => new Error(`Your ${cloudName(service)} sign-in has ended. Sign in again.`);

async function askTokens(platform: Platform, service: ServiceId, values: Record<string, string>): Promise<Tokens> {
  const { id, secret } = clientOf(platform.os, service);
  const { status, text } = await platform.cloud!.request({
    method: 'POST', url: SERVICES[service].token, headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: id, ...(secret ? { client_secret: secret } : {}), ...values }).toString(),
  });
  let reply: { access_token?: string; expires_in?: number; refresh_token?: string; error?: string; error_description?: string } = {};
  try {
    reply = JSON.parse(text) as typeof reply;
  } catch {
    // Something in between answered.
  }
  if (status === 200 && reply.access_token) return { access: reply.access_token, until: Date.now() + (reply.expires_in ?? 3600) * 1000, refresh: reply.refresh_token ?? '' };
  if (reply.error === 'invalid_grant' || reply.error === 'interaction_required') throw ended(service);
  // Microsoft adds lines of trace numbers.
  throw new Error(`${cloudName(service)} couldn't sign you in: ${reply.error_description?.split(/\r?\n/)[0] || reply.error || `error ${status}`}`);
}

/** Gives a token that works now. Pass the last one if the service turned it down. */
export type AccessToken = (stale?: string) => Promise<string>;

/** Asks the person to sign in. Null if they didn't. */
export async function signIn(platform: Platform, service: ServiceId, signal: AbortSignal): Promise<{ refreshToken: string; access: AccessToken } | null> {
  const cloud = platform.cloud!;
  const system = fromSystem(cloud, service);
  if (system) {
    const token = await system(true, null);
    return token === null || signal.aborted ? null : { refreshToken: '', access: async () => token };
  }
  const { page, scope, more } = SERVICES[service];
  const clientId = clientOf(platform.os, service).id;
  const [verifier, state] = [random(), random()];
  const challenge = base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  let redirect = '';
  const back = await cloud.signIn((port) => {
    redirect = redirectFor(service, clientId, port);
    const query = new URLSearchParams({
      client_id: clientId, response_type: 'code', redirect_uri: redirect, scope, state, code_challenge: challenge, code_challenge_method: 'S256', ...more,
    });
    return { url: `${page}?${query}`, redirect };
  }, signal);
  if (back === null || signal.aborted) return null;
  const answer = new URL(back).searchParams;
  if (answer.get('state') !== state) throw new Error("That sign-in wasn't the one Onespace started. Try again.");
  if (answer.get('error') === 'access_denied') return null;
  const code = answer.get('code');
  if (!code) throw new Error(`${cloudName(service)} couldn't sign you in: ${answer.get('error_description') || answer.get('error') || 'there was no code'}`);
  const tokens = await askTokens(platform, service, { grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier });
  if (signal.aborted) return null;
  if (!tokens.refresh) throw new Error(`${cloudName(service)} didn't let Onespace stay signed in. Try again.`);
  return { refreshToken: tokens.refresh, access: async () => tokens.access };
}

/** Keeps a saved sign-in going. `save` gets each new refresh token, which replaces the old one. */
export function keepSignedIn(platform: Platform, { service, refreshToken }: Pick<CloudConfig, 'refreshToken'> & { service: ServiceId }, save: (refreshToken: string) => Promise<void>): AccessToken {
  const system = fromSystem(platform.cloud!, service);
  let refresh = refreshToken;
  let last: Tokens | null = null;
  return async (stale) => {
    if (system) {
      const token = await system(false, stale ?? null);
      if (token === null) throw ended(service);
      return token;
    }
    if (last && last.access !== stale && Date.now() < last.until - 120_000) return last.access;
    const next = await askTokens(platform, service, { grant_type: 'refresh_token', refresh_token: refresh });
    last = next;
    if (next.refresh && next.refresh !== refresh) {
      refresh = next.refresh;
      await save(refresh);
    }
    return next.access;
  };
}
