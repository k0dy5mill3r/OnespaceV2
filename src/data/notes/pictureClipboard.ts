/**
 * Copying several pictures of a note at once. The system clipboard gets `text/html` with one `<img>` per picture, in order, marked with
 * `data-onespace-pictures` (a list of file names), so pasting into Onespace brings back exactly those files. Elsewhere it's plain `<img>` tags.
 * `internal` is the fallback where the clipboard can't be read (Android's WebView, a refused permission).
 */
export const PICTURES_ATTR = 'data-onespace-pictures';

let internal: string[] = [];
export const rememberPictures = (files: readonly string[]) => {
  internal = [...files];
};
export const rememberedPictures = (): readonly string[] => internal;

/** Toggles one id, keeping the order they were picked in. */
export const toggled = (ids: readonly string[], id: string): string[] => (ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]);

/** The picked picture blocks, in the order they stand in the note, each file once. */
export function pickedFiles(blocks: readonly { id: string; type: string; text: string }[], ids: readonly string[]): string[] {
  const set = new Set(ids);
  return [...new Set(blocks.filter((b) => b.type === 'IMAGE' && set.has(b.id)).map((b) => b.text))];
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export const picturesAsHtml = (files: readonly string[]): string =>
  `<div ${PICTURES_ATTR}="${escape(JSON.stringify(files))}">${files.map((f) => `<img data-onespace-file="${escape(f)}" alt="">`).join('')}</div>`;

/** The file names a copy made by Onespace holds, or null for any other HTML. */
export function picturesFromHtml(html: string): string[] | null {
  const m = new RegExp(`${PICTURES_ATTR}="([^"]*)"`).exec(html);
  if (!m) return null;
  try {
    const list: unknown = JSON.parse(m[1]!.replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
    const files = Array.isArray(list) ? list.filter((f): f is string => typeof f === 'string' && f !== '' && !f.includes('/') && !f.includes('..') && !f.includes('\\')) : [];
    return files.length > 0 ? files : null;
  } catch {
    return null;
  }
}
