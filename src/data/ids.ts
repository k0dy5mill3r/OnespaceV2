/**
 * An id that follows from its parts. Devices that make the same thing on their own, such as the starter
 * lists or the note a start-up fix adds, then make one thing rather than one each.
 */
export function stableId(...parts: string[]): string {
  const text = parts.join('\0');
  const word = (seed: number) => {
    let h = seed ^ text.length;
    for (let i = 0; i < text.length; i++) {
      h = Math.imul(h ^ text.charCodeAt(i), 0x5bd1e995);
      h = (h << 13) | (h >>> 19);
    }
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0).toString(16).padStart(8, '0');
  };
  const hex = [0x9747b28c, 0x1b873593, 0xe6546b64, 0x38495ab5].map(word).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
}
