/** The app lock's PIN, kept only as a salted PBKDF2-SHA-256 verifier: "pbkdf2-sha256$<iterations>$<salt>$<hash>", base64. */

const ITERATIONS = 310_000;
const PREFIX = 'pbkdf2-sha256';

export const isPin = (pin: string): boolean => /^\d{4,6}$/.test(pin);

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as Uint8Array<ArrayBuffer>, iterations }, key, 256));
}

export async function hashPin(pin: string, iterations = ITERATIONS): Promise<string> {
  if (!isPin(pin)) throw new Error('A PIN is 4 to 6 digits.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return [PREFIX, iterations, toBase64(salt), toBase64(await derive(pin, salt, iterations))].join('$');
}

/** False for a wrong PIN and for a verifier that isn't one. */
export async function verifyPin(pin: string, verifier: string): Promise<boolean> {
  const [prefix, rounds, salt, hash] = verifier.split('$');
  const iterations = Number(rounds);
  if (prefix !== PREFIX || !salt || !hash || !Number.isInteger(iterations) || iterations < 1 || !isPin(pin)) return false;
  const expected = fromBase64(hash);
  const actual = await derive(pin, fromBase64(salt), iterations);
  // Every byte is compared, so the time taken says nothing about how much matched.
  let difference = expected.length ^ actual.length;
  for (let i = 0; i < actual.length; i++) difference |= actual[i]! ^ (expected[i] ?? 0);
  return difference === 0;
}

/** How long to wait after `failures` wrong PINs in a row: nothing for the first 4, then 30 seconds, doubling to 15 minutes. */
export const waitAfter = (failures: number): number => (failures < 5 ? 0 : Math.min(15 * 60_000, 30_000 * 2 ** (failures - 5)));
