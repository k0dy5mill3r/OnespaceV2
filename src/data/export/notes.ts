import type { ArchiveSource, Platform } from '../../platform';
import { formatDate } from '../dates';
import { mdBlock, type MdBlock } from '../import/markdown';
import type { Page } from '../model';
import { NOTE_IMAGES, readBlocks, readPart } from '../notes/content';
import { numberAt } from '../notes/editor';
import { decodeInk, type Stroke } from '../notes/ink';
import { decodeItems } from '../notes/items';
import { isContainer, pageTree, tintOf, titleOf } from '../pages';
import type { Store } from '../store';
import { ACCENTS, toDocx, type DocLine, type DocPart, type DocPicture, type NoteDoc } from './document';
import { encodeUrl, escapeStart, hardBreaks, safeFileName, toMarkdown } from './markdown';

/** Notes as Markdown or Word files. Nothing here changes a note. */

/** What needs a canvas. */
export interface Drawing {
  /** Handwriting on white, as PNG. `shown` is its width on the page. Null when there's none. */
  ink(strokes: readonly Stroke[]): Promise<{ bytes: Uint8Array; width: number; height: number; shown: number } | null>;
  /** A picture's size, and itself as PNG if it's neither PNG nor JPEG. Null when it can't be read. */
  picture(bytes: Uint8Array): Promise<{ width: number; height: number; extension: 'png' | 'jpg'; converted: Uint8Array | null } | null>;
}

const COLOR_NAMES = ['Iris', 'Rose', 'Amber', 'Fern', 'Sky', 'Teal', 'Cocoa', 'Slate'];
const WORK_DIR = 'cache/notes';

export interface PageFile {
  page: Page;
  /** Unique among its neighbors, without an extension. */
  name: string;
  /** The folder it's in: empty, or ending with "/". */
  dir: string;
  children: { page: Page; name: string }[];
}

/** A page's sub-pages go in a folder named like it, beside its own file: the layout Notion and Obsidian use. */
export function filesFor(pages: readonly Page[]): PageFile[] {
  const live = pages.filter((p) => p.trashedAt === null).sort((a, b) => a.sortOrder - b.sortOrder);
  const out: PageFile[] = [];
  const place = (parentId: string | null, dir: string): PageFile['children'] => {
    const used = new Set<string>();
    const named = live
      .filter((p) => p.parentId === parentId)
      .map((page) => {
        const base = safeFileName(page.title);
        let name = base;
        for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} (${i})`;
        used.add(name.toLowerCase());
        return { page, name };
      });
    for (const n of named) out.push({ ...n, dir, children: place(n.page.id, `${dir}${n.name}/`) });
    return named;
  };
  place(null, '');
  return out;
}

const isName = (file: string) => file !== '' && !file.includes('/');

/** The names of all pictures in storage. */
export const storedPictures = async ({ files }: Platform): Promise<Set<string>> => new Set(await files.list(NOTE_IMAGES));

/** One page's .md file, then the pictures it shows. Handwriting becomes a picture, kept under `work` until it's used. */
export async function markdownFiles(
  store: Store, { files }: Platform, draw: Drawing, { page, name, dir, children }: PageFile, stored: ReadonlySet<string>, work: string,
): Promise<[{ path: string; text: string }, ...ArchiveSource[]]> {
  // By path, since a page can show the same picture twice.
  const attached = new Map<string, ArchiveSource>();
  const attach = (file: string): string | null => {
    if (!isName(file) || !stored.has(file)) return null;
    const path = `${dir}attachments/${file}`;
    attached.set(path, { path, file: `${NOTE_IMAGES}/${file}` });
    return `attachments/${file}`;
  };
  const linkTo = (child: PageFile['children'][number]) => mdBlock('PAGE', titleOf(child.page), { childRef: `${name}/${child.name}.md` });
  const linked = new Set<string>();
  const blocks: MdBlock[] = [];
  for (const b of await readBlocks(store.db, page.id)) {
    if (b.type === 'PAGE') {
      const child = children.find((c) => c.page.id === b.childPageId);
      if (!child) continue;
      linked.add(child.page.id);
      blocks.push(linkTo(child));
    } else if (b.type === 'IMAGE') {
      const file = attach(b.text);
      if (file) blocks.push(mdBlock('IMAGE', file));
    } else blocks.push(mdBlock(b.type, b.text, { checked: b.checked, indent: b.indent }));
  }
  blocks.push(...children.filter((c) => !linked.has(c.page.id)).map(linkTo));

  const extra: string[] = [];
  for (const item of (decodeItems(await readPart(store.db, page.id, 'items')) ?? []).sort((a, b) => a.y - b.y)) {
    const file = item.kind === 'IMAGE' && attach(item.file);
    if (file) extra.push(`![](${encodeUrl(file)})`);
    else if (item.kind === 'TEXT' && item.text.trim()) extra.push(hardBreaks(escapeStart(item.text)));
  }
  const ink = await draw.ink(decodeInk(await readPart(store.db, page.id, 'ink')) ?? []);
  if (ink) {
    const file = `${[...name].slice(0, 40).join('').trim()}-handwriting-${page.id.slice(0, 6)}.png`;
    const path = `${dir}attachments/${file}`;
    await files.write(`${work}/${page.id}.png`, ink.bytes);
    attached.set(path, { path, file: `${work}/${page.id}.png` });
    extra.push(`![Handwriting](attachments/${encodeUrl(file)})`);
  }

  const front: Record<string, string> = { title: page.title, created: new Date(page.createdAt).toISOString(), updated: new Date(page.updatedAt).toISOString() };
  if (page.icon) front.icon = page.icon;
  const color = page.coverColor === null ? undefined : COLOR_NAMES[page.coverColor];
  if (color) front.color = color;
  if (page.isFavorite) front.pinned = 'true';
  front['onespace-id'] = page.id;
  return [{ path: `${dir}${name}.md`, text: toMarkdown(blocks, front, extra) }, ...attached.values()];
}

/** A note with its styling. Without `work`, pictures and handwriting are left out. */
export async function noteDoc(store: Store, { files }: Platform, draw: Drawing, page: Page, work: string | null): Promise<NoteDoc> {
  const { byId, path } = pageTree(store.get().pages);
  const picture = async (file: string, shown: number): Promise<DocPart[]> => {
    if (!work || !isName(file)) return [];
    const source = `${NOTE_IMAGES}/${file}`;
    const bytes = await files.read(source).catch(() => null);
    const found = bytes && (await draw.picture(bytes));
    if (!found) return [];
    const { converted, ...size } = found;
    if (!converted) return [{ kind: 'picture', picture: { ...size, shown, file: source } }];
    await files.write(`${work}/${file}.png`, converted);
    return [{ kind: 'picture', picture: { ...size, shown, file: `${work}/${file}.png` } }];
  };
  const line = (type: MdBlock['type'], text: string, more: Partial<DocLine> = {}): DocLine => ({ kind: 'line', type, text, checked: false, indent: 0, number: 0, colored: false, ...more });

  const blocks = await readBlocks(store.db, page.id);
  const parts: DocPart[] = [];
  for (const [i, b] of blocks.entries()) {
    // Lines a project keeps up to date show its color.
    const colored = b.id.startsWith('psync-');
    if (b.type === 'IMAGE') parts.push(...(await picture(b.text, 360)));
    else if (b.type === 'LINK') parts.push({ kind: 'link', url: b.text });
    else if (b.type === 'PAGE') {
      const child = b.childPageId === null ? undefined : byId.get(b.childPageId);
      if (child) parts.push(line('PAGE', titleOf(child), { colored }));
    } else parts.push(line(b.type, b.text, { checked: b.checked, indent: b.indent, number: b.type === 'NUMBERED' ? numberAt(blocks, i) : 0, colored }));
  }
  const extras: DocPart[] = [];
  for (const item of (decodeItems(await readPart(store.db, page.id, 'items')) ?? []).sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (item.kind === 'IMAGE') extras.push(...(await picture(item.file, item.w)));
    else if (item.text.trim()) extras.push(line('PARAGRAPH', item.text));
  }
  const ink = work ? await draw.ink(decodeInk(await readPart(store.db, page.id, 'ink')) ?? []) : null;
  let handwriting: DocPicture | null = null;
  if (ink) {
    const { bytes, ...size } = ink;
    handwriting = { ...size, extension: 'png', file: `${work}/${page.id}.png` };
    await files.write(handwriting.file, bytes);
  }
  const where = path(page.id).slice(0, -1).map(titleOf).join(' › ');
  return {
    title: page.title, icon: page.icon, tint: ACCENTS[tintOf(page)] ?? ACCENTS[0]!, about: [where, `Edited ${formatDate(page.updatedAt)}`].filter(Boolean).join('  ·  '),
    parts, extras, handwriting,
  };
}

// ---------- Handing files over

/** Makes a file in a work folder and hands it to the person. False if they cancelled. */
async function handOver({ files }: Platform, make: (work: string) => Promise<{ path: string; name: string }>): Promise<boolean> {
  await files.remove(WORK_DIR);
  try {
    const { path, name } = await make(WORK_DIR);
    return await files.exportFile(path, name);
  } finally {
    await files.remove(WORK_DIR);
  }
}

const shareName = (page: Page): string => [...safeFileName(titleOf(page))].slice(0, 60).join('').trim();

/** One note as .md, or as a .zip when it has pictures. */
export const exportNoteMarkdown = (store: Store, platform: Platform, draw: Drawing, page: Page): Promise<boolean> =>
  handOver(platform, async (work) => {
    const name = shareName(page);
    const entries = await markdownFiles(store, platform, draw, { page, name, dir: '', children: [] }, await storedPictures(platform), work);
    const path = `${work}/result`;
    if (entries.length === 1) {
      await platform.files.write(path, new TextEncoder().encode(entries[0].text));
      return { path, name: `${name}.md` };
    }
    await platform.archives.create(path, entries);
    return { path, name: `${name}.zip` };
  });

export const exportNoteWord = (store: Store, platform: Platform, draw: Drawing, page: Page): Promise<boolean> =>
  handOver(platform, async (work) => {
    const path = `${work}/result`;
    await platform.archives.create(path, toDocx(await noteDoc(store, platform, draw, page, work)));
    return { path, name: `${shareName(page)}.docx` };
  });

export const exportNotePdf = (platform: Platform, page: Page, pdf: Uint8Array): Promise<boolean> =>
  handOver(platform, async (work) => {
    const path = `${work}/result`;
    await platform.files.write(path, pdf);
    return { path, name: `${shareName(page)}.pdf` };
  });

/** Every note outside the trash, in folders like the notebooks. Returns how many pages (Markdown) or notes (Word), null if cancelled. */
export async function exportAllNotes(store: Store, platform: Platform, draw: Drawing, format: 'markdown' | 'word', onProgress: (done: number, of: number) => void): Promise<number | null> {
  const all = filesFor(store.get().pages);
  const wanted = format === 'word' ? all.filter((f) => !isContainer(f.page)) : all;
  const saved = await handOver(platform, async (work) => {
    const stored = await storedPictures(platform);
    const entries = new Map<string, ArchiveSource>();
    for (const [i, file] of wanted.entries()) {
      onProgress(i, wanted.length);
      if (format === 'markdown') (await markdownFiles(store, platform, draw, file, stored, work)).forEach((e) => entries.set(e.path, e));
      else {
        const parts = `${work}/parts`;
        const made = `${work}/${file.page.id}.docx`;
        await platform.archives.create(made, toDocx(await noteDoc(store, platform, draw, file.page, parts)));
        await platform.files.remove(parts);
        entries.set(made, { path: `${file.dir}${file.name}.docx`, file: made });
      }
    }
    const path = `${work}/result.zip`;
    await platform.archives.create(path, [...entries.values()]);
    return { path, name: `Onespace notes (${format === 'word' ? 'Word' : 'Markdown'}).zip` };
  });
  return saved ? wanted.length : null;
}

export const EXPORT_FOLDER = 'Onespace Export';

/** The Markdown files of `exportAllNotes`, written into an "Onespace Export" folder inside `folder`. Files already there stay. Returns how many pages. */
export async function exportNotesToFolder(store: Store, platform: Platform, draw: Drawing, folder: string, onProgress: (done: number, of: number) => void): Promise<number> {
  const { files, folders } = platform;
  if (!folders) throw new Error("This system can't write to a folder.");
  const all = filesFor(store.get().pages);
  await files.remove(WORK_DIR);
  try {
    const stored = await storedPictures(platform);
    const text = `${WORK_DIR}/page.md`;
    for (const [i, file] of all.entries()) {
      onProgress(i, all.length);
      for (const entry of await markdownFiles(store, platform, draw, file, stored, WORK_DIR)) {
        const to = `${EXPORT_FOLDER}/${entry.path}`;
        if ('file' in entry) await folders.copyOut(entry.file, folder, to);
        else {
          await files.write(text, new TextEncoder().encode(entry.text));
          await folders.copyOut(text, folder, to);
        }
      }
    }
    return all.length;
  } finally {
    await files.remove(WORK_DIR);
  }
}
