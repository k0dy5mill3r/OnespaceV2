import { describe, expect, it } from 'vitest';
import type { FileAdapter } from '../platform';
import { decryptBackup, encryptBackup, isEncryptedBackup } from './backupCrypto';

/** Files in memory, read back in odd-sized chunks so the pieces never line up. */
function memoryFiles(): FileAdapter & { data: Map<string, Uint8Array> } {
  const data = new Map<string, Uint8Array>();
  const files = {
    data,
    async *readChunks(path: string) {
      const all = data.get(path);
      if (!all) throw new Error(`No such file: ${path}`);
      for (let at = 0; at < all.length; at += 70_001) yield all.slice(at, at + 70_001);
    },
    async writeChunks(path: string, chunks: AsyncIterable<Uint8Array>) {
      const parts: Uint8Array[] = [];
      for await (const c of chunks) parts.push(c.slice());
      const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) {
        out.set(p, at);
        at += p.length;
      }
      data.set(path, out);
    },
    async remove(path: string) {
      data.delete(path);
    },
  };
  return files as unknown as FileAdapter & { data: Map<string, Uint8Array> };
}

const random = (n: number) => {
  const out = new Uint8Array(n);
  for (let at = 0; at < n; at += 65_536) crypto.getRandomValues(out.subarray(at, Math.min(n, at + 65_536)));
  return out;
};

describe('encrypted backups', () => {
  it('round-trips a backup over several pieces', async () => {
    const files = memoryFiles();
    const zip = random((5 << 20) / 2 + 123);
    zip.set([0x50, 0x4b, 3, 4]);
    files.data.set('backup.zip', zip);
    await encryptBackup(files, 'backup.zip', 'backup.zip.enc', 'correct horse', 1000);
    const sealed = files.data.get('backup.zip.enc')!;
    expect(sealed.length).toBe(32 + zip.length + 3 * 28);
    expect(await isEncryptedBackup(files, 'backup.zip.enc')).toBe(true);
    expect(await isEncryptedBackup(files, 'backup.zip')).toBe(false);
    await decryptBackup(files, 'backup.zip.enc', 'opened.zip', 'correct horse');
    expect(files.data.get('opened.zip')).toEqual(zip);
  });

  it('round-trips empty files and exact multiples of a piece', async () => {
    for (const size of [0, 1 << 20]) {
      const files = memoryFiles();
      files.data.set('a', random(size));
      await encryptBackup(files, 'a', 'b', 'pw', 1000);
      await decryptBackup(files, 'b', 'c', 'pw');
      expect(files.data.get('c')).toEqual(files.data.get('a'));
    }
  });

  it('refuses a wrong password, a changed byte and a cut-off file, leaving nothing behind', async () => {
    const files = memoryFiles();
    files.data.set('a', random(3 << 20));
    await encryptBackup(files, 'a', 'b', 'right', 1000);
    await expect(decryptBackup(files, 'b', 'c', 'wrong')).rejects.toThrow(/Wrong password/);
    expect(files.data.has('c')).toBe(false);

    const sealed = files.data.get('b')!;
    const changed = sealed.slice();
    changed[sealed.length - 100]! ^= 1;
    files.data.set('changed', changed);
    await expect(decryptBackup(files, 'changed', 'c', 'right')).rejects.toThrow(/Wrong password/);

    // Without its last piece, the one before isn't marked as the last.
    files.data.set('cut', sealed.slice(0, 32 + 2 * (12 + (1 << 20) + 16)));
    await expect(decryptBackup(files, 'cut', 'c', 'right')).rejects.toThrow(/Wrong password/);
    expect(files.data.has('c')).toBe(false);
  });

  it('refuses files that aren’t encrypted backups', async () => {
    const files = memoryFiles();
    files.data.set('zip', new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    await expect(decryptBackup(files, 'zip', 'c', 'pw')).rejects.toThrow(/isn.t an Onespace backup/);
  });
});
