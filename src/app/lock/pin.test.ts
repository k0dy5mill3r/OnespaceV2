import { describe, expect, it } from 'vitest';
import { hashPin, isPin, verifyPin, waitAfter } from './pin';

describe('PIN', () => {
  it('accepts 4 to 6 digits only', () => {
    expect(['1234', '123456'].every(isPin)).toBe(true);
    expect(['123', '1234567', '12a4', '', ' 1234'].some(isPin)).toBe(false);
  });

  it('keeps a salted verifier that checks the PIN', async () => {
    const verifier = await hashPin('2580', 1000);
    expect(verifier).toMatch(/^pbkdf2-sha256\$1000\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(verifier).not.toContain('2580');
    expect(await verifyPin('2580', verifier)).toBe(true);
    expect(await verifyPin('2581', verifier)).toBe(false);
    expect(await verifyPin('25800', verifier)).toBe(false);
    // Salted: the same PIN twice gives two verifiers.
    expect(await hashPin('2580', 1000)).not.toBe(verifier);
  });

  it('refuses bad PINs and verifiers that aren’t one', async () => {
    await expect(hashPin('12')).rejects.toThrow();
    expect(await verifyPin('1234', '')).toBe(false);
    expect(await verifyPin('1234', 'sha1$1$a$b')).toBe(false);
    expect(await verifyPin('1234', 'pbkdf2-sha256$0$AAAA$AAAA')).toBe(false);
  });

  it('waits longer after each wrong PIN past the fourth', () => {
    expect([0, 1, 4].map(waitAfter)).toEqual([0, 0, 0]);
    expect(waitAfter(5)).toBe(30_000);
    expect(waitAfter(6)).toBe(60_000);
    expect(waitAfter(30)).toBe(15 * 60_000);
  });
});
