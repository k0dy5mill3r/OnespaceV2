import { describe, expect, it } from 'vitest';
import type { FileAdapter, SecretStore } from '../platform';
import { loadDevice } from './device';

function memory() {
  const data = new Map<string, Uint8Array>();
  const files = {
    list: async (dir: string) => [...data.keys()].filter((k) => k.startsWith(`${dir}/`)).map((k) => k.slice(dir.length + 1)),
    read: async (path: string) => data.get(path)!,
    write: async (path: string, bytes: Uint8Array) => void data.set(path, bytes),
    move: async (from: string, to: string) => {
      data.set(to, data.get(from)!);
      data.delete(from);
    },
  } as unknown as FileAdapter;
  const kept = new Map<string, string>();
  const secrets: SecretStore = { get: async (n) => kept.get(n) ?? null, set: async (n, v) => void (v === null ? kept.delete(n) : kept.set(n, v)) };
  const file = () => JSON.parse(new TextDecoder().decode(data.get('device/config.json'))) as Record<string, unknown>;
  return { data, files, secrets, kept, file };
}

const OLD = {
  name: 'Phone',
  clouds: [{ service: 'onedrive', account: 'k@example.test', refreshToken: 'M.R3_token' }],
  oneNote: { refreshToken: 'onenote-token' },
  peers: [{ id: 'p1', name: 'PC', address: '10.0.0.2:47600', code: 'ABCD-1234' }],
  serve: { on: true, port: 47600, code: 'WXYZ' },
};

describe('device secrets', () => {
  it('moves tokens and codes out of an older config file, keeping them usable', async () => {
    const m = memory();
    m.data.set('device/config.json', new TextEncoder().encode(JSON.stringify(OLD)));
    const device = await loadDevice(m.files, m.secrets);
    expect(device.get().clouds[0]!.refreshToken).toBe('M.R3_token');
    expect(device.get().oneNote?.refreshToken).toBe('onenote-token');
    expect(device.get().peers[0]!.code).toBe('ABCD-1234');
    expect(device.get().serve.code).toBe('WXYZ');
    const text = new TextDecoder().decode(m.data.get('device/config.json'));
    expect(text).not.toMatch(/M\.R3_token|onenote-token|ABCD-1234|WXYZ/);
    expect(m.kept.get('device-secrets')).toContain('M.R3_token');

    // The next start reads them back from the store.
    const again = await loadDevice(m.files, m.secrets);
    expect(again.get().clouds[0]!.refreshToken).toBe('M.R3_token');
    expect(again.get().serve.code).toBe('WXYZ');
  });

  it('saves new secrets, the PIN verifier among them, only to the store', async () => {
    const m = memory();
    const device = await loadDevice(m.files, m.secrets);
    await device.set({ lock: { ...device.get().lock, on: true, pin: 'pbkdf2-sha256$1$AA$BB' }, oneNote: { refreshToken: 'new-token' } });
    expect(m.file()).toMatchObject({ lock: { on: true, pin: '' }, oneNote: { refreshToken: '' } });
    expect(JSON.parse(m.kept.get('device-secrets')!)).toMatchObject({ pin: 'pbkdf2-sha256$1$AA$BB', oneNote: 'new-token' });
    await device.set({ lock: { ...device.get().lock, on: false, pin: '' }, oneNote: null });
    expect(m.kept.has('device-secrets')).toBe(false);
  });

  it('keeps secrets in the file where there is no store, or it fails', async () => {
    const m = memory();
    m.data.set('device/config.json', new TextEncoder().encode(JSON.stringify(OLD)));
    const broken: SecretStore = { get: async () => Promise.reject(new Error('locked')), set: async () => undefined };
    const device = await loadDevice(m.files, broken);
    expect(device.get().clouds[0]!.refreshToken).toBe('M.R3_token');
    await device.set({ name: 'Phone 2' });
    expect(new TextDecoder().decode(m.data.get('device/config.json'))).toContain('M.R3_token');
  });
});
