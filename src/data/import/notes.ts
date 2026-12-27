import type { Platform, SqlStatement } from '../../platform';
import { formatDate } from '../dates';
import { newId, type Block } from '../model';
import { newBlock, NOTE_IMAGES } from '../notes/content';
import { encodeItems, type NoteItem } from '../notes/items';
import { pageTree, tidyContainers } from '../pages';
import { insert, nextSort, type Store } from '../store';
import { parseEnex, parseHtml } from './html';
import { cleanImportedTitle, decodePath, encodePath, extensionOf, IMAGE_EXTENSIONS, mdBlock, parseMarkdown, type MdBlock, type MdNote } from './markdown';
import { sanitizeHtml } from './sanitize';
import { dataPicture, decodeHtml, isOneNote, openMht, savedPages, type SavedPage } from './onenote';

const NOTE_EXTENSIONS = ['md', 'markdown', 'txt', 'html', 'htm'];
const MHT_EXTENSIONS = ['mht', 'mhtml'];
const KNOWN = [...NOTE_EXTENSIONS, ...MHT_EXTENSIONS, ...IMAGE_EXTENSIONS, 'json', 'enex', 'zip'];
export const IMPORT_EXTENSIONS = ['zip', 'md', 'markdown', 'txt', 'html', 'htm', 'mht', 'mhtml', 'enex', 'json'];
export const FOLDER_EXTENSIONS = KNOWN;

/** Where picked files wait while they're read. Emptied before and after every import. */
export const IMPORT_DIR = 'import';

/** Makes a picture small enough to keep, or null when it can't be read. */
export type ScalePicture = (bytes: Uint8Array) => Promise<{ bytes: Uint8Array; extension: 'jpg' | 'png'; aspect: number } | null>;

export interface SourceFile {
  path: string;
  text: () => Promise<string>;
  bytes: () => Promise<Uint8Array>;
}

export interface ImportResult {
  notes: number;
  pictures: number;
  /** Notes that couldn't be read. */
  skipped: number;
  /** The new notebook, or null when there was nothing to import. */
  notebookId: string | null;
}

/** The files in IMPORT_DIR, with zips opened. Notion puts a second zip inside the first. */
export async function readSources({ files, archives }: Platform, names: readonly string[]): Promise<SourceFile[]> {
  const out: SourceFile[] = [];
  const openZip = async (archive: string) => {
    for (const entry of await archives.list(archive)) {
      const path = entry.replace(/\\/g, '/').replace(/^\/+/, '');
      const extension = extensionOf(path);
      if (entry.endsWith('/') || !KNOWN.includes(extension) || path.split('/').some((s) => s.startsWith('.') || s === '__MACOSX')) continue;
      const unpack = async () => {
        const to = `${IMPORT_DIR}/unpacked/${newId()}.${extension}`;
        await archives.extractFile(archive, entry, to);
        return to;
      };
      if (extension === 'zip') await openZip(await unpack());
      else {
        out.push({
          path,
          text: async () => (await archives.readText(archive, entry)) ?? '',
          bytes: async () => {
            const at = await unpack();
            const bytes = await files.read(at);
            await files.remove(at);
            return bytes;
          },
        });
      }
    }
  };
  for (const name of names) {
    const at = `${IMPORT_DIR}/${name}`;
    if (extensionOf(name) === 'zip') await openZip(at);
    else out.push({ path: name, text: async () => new TextDecoder().decode(await files.read(at)), bytes: () => files.read(at) });
  }
  return out;
}

const dirOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/** Joins a link to the folder of the note it's in, resolving "./" and "../". */
export function resolvePath(dir: string, link: string): string {
  const parts = link.startsWith('/') ? [] : dir.split('/').filter(Boolean);
  for (const part of (link.includes('%') ? decodePath(link) : link).split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

function commonFolder(paths: string[]): string {
  let common = dirOf(paths[0]!).split('/').filter(Boolean);
  for (const path of paths) {
    const parts = dirOf(path).split('/').filter(Boolean);
    const differs = common.findIndex((p, i) => p !== parts[i]);
    if (differs >= 0) common = common.slice(0, differs);
  }
  return common.join('/');
}

/** A name for the notebook that holds an import, from where its files came from. */
export function importLabel(names: readonly string[], now = Date.now()): string {
  const lower = names.map((n) => n.toLowerCase());
  const has = (...words: string[]) => lower.some((n) => words.some((w) => n.includes(w)));
  const source =
    lower.some((n) => n.endsWith('.enex')) ? 'Evernote'
    : has('onenote') ? 'OneNote'
    : has('takeout', 'keep') ? 'Google Keep'
    : has('notion') || lower.some((n) => /^export-[0-9a-f-]{8,}.*\.zip$/.test(n)) ? 'Notion'
    : has('bear') ? 'Bear'
    : has('joplin') ? 'Joplin'
    : has('obsidian') ? 'Obsidian'
    : lower.length === 1 && lower[0]!.endsWith('.zip') ? cleanImportedTitle(names[0]!)
    : null;
  return source ? `${source} import` : `Imported ${formatDate(now)}`;
}

interface KeepNote {
  title: string;
  blocks: MdBlock[];
  images: string[];
}

/** A note from a Google Keep export, or null for other JSON and for notes in Keep's trash. */
export function parseKeep(json: string): KeepNote | null {
  let note: {
    title?: string; textContent?: string; isTrashed?: boolean;
    listContent?: { text?: string; isChecked?: boolean }[]; attachments?: { filePath?: string }[];
  } | null;
  try {
    note = JSON.parse(json);
  } catch {
    return null;
  }
  if (!note || typeof note !== 'object' || !('textContent' in note || 'listContent' in note) || note.isTrashed === true) return null;
  return {
    title: (note.title ?? '').trim(),
    blocks: [
      ...parseMarkdown(note.textContent ?? '').blocks,
      ...(note.listContent ?? []).map((i) => mdBlock('TODO', i.text ?? '', { checked: i.isChecked === true })),
    ],
    images: (note.attachments ?? []).flatMap((a) => a.filePath ?? []),
  };
}

const htmlNote = (dirty: string): MdNote => {
  const html = sanitizeHtml(dirty);
  return { blocks: parseHtml(html), images: [...html.matchAll(/<img[^>]+src="([^"]+)"/g)].map((m) => decodePath(m[1]!)), frontMatter: {} };
};

/** The colors' names in front matter that Onespace wrote. */
const COLOR_NAMES = ['iris', 'rose', 'amber', 'fern', 'sky', 'teal', 'cocoa', 'slate'];

/** A page an import will make. */
export interface DraftPage {
  id: string;
  title: string;
  icon: string | null;
  folder: boolean;
  children: DraftPage[];
  blocks: Block[];
  items: NoteItem[];
  /** Handwriting, as stored in `pages.ink`. */
  ink: string;
  coverColor: number | null;
  isFavorite: boolean;
}
export const draft = (title: string, more: Partial<DraftPage> = {}): DraftPage => ({
  id: newId(), title, icon: null, folder: false, children: [], blocks: [], items: [], ink: '', coverColor: null, isFavorite: false, ...more,
});

/**
 * Puts everything in a new notebook, keeping folders. It's saved in one step at the end, so an import that
 * fails leaves nothing behind. Existing pages are never changed.
 */
export async function importNotes(store: Store, platform: Platform, sources: readonly SourceFile[], label: string, scale: ScalePicture): Promise<ImportResult> {
  const result: ImportResult = { notes: 0, pictures: 0, skipped: 0, notebookId: null };
  if (sources.length === 0) return result;
  const common = commonFolder(sources.map((s) => s.path));
  const files = sources.map((s) => ({ ...s, path: common ? s.path.slice(common.length + 1) : s.path }));
  const byPath = new Map(files.map((f) => [f.path, f]));
  const byName = new Map([...files].reverse().map((f) => [f.path.slice(f.path.lastIndexOf('/') + 1).toLowerCase(), f]));
  const ofType = (...extensions: string[]) => files.filter((f) => extensions.includes(extensionOf(f.path)));

  const stored = new Map<string, { file: string; aspect: number } | null>();
  const written: string[] = [];
  const picture = async (link: string, notePath: string) => {
    if (/^(https?|data):/i.test(link)) return null;
    // Obsidian links pictures by name alone.
    const source = byPath.get(resolvePath(dirOf(notePath), link)) ?? byName.get(link.slice(link.lastIndexOf('/') + 1).toLowerCase());
    if (!source || !IMAGE_EXTENSIONS.includes(extensionOf(source.path))) return null;
    return keepPicture(source.path, source.bytes);
  };
  const keepPicture = async (key: string, bytes: () => Promise<Uint8Array> | Uint8Array) => {
    if (!stored.has(key)) {
      const scaled = await scale(await bytes());
      const file = scaled && `${newId()}.${scaled.extension}`;
      if (file) {
        written.push(file);
        await platform.files.write(`${NOTE_IMAGES}/${file}`, scaled.bytes);
        result.pictures++;
      }
      stored.set(key, file ? { file, aspect: scaled.aspect } : null);
    }
    return stored.get(key)!;
  };
  /** Pages saved from OneNote. Several in one file are a section, which becomes a folder. */
  const saved = async (path: string, pages: SavedPage[], find: (link: string) => ReturnType<typeof picture>): Promise<DraftPage> => {
    const made: DraftPage[] = [];
    for (const p of pages) {
      const page = draft(p.title);
      const blocks = p.blocks[0]?.type === 'H1' && p.blocks[0].text.trim().toLowerCase() === p.title.toLowerCase() ? p.blocks.slice(1) : p.blocks;
      for (const b of blocks) {
        const data = b.type === 'IMAGE' ? dataPicture(b.text) : null;
        const found = data ? await keepPicture(b.text, () => data) : b.type === 'IMAGE' ? await find(b.text) : null;
        if (b.type === 'IMAGE' && !found) continue;
        page.blocks.push(newBlock(page.id, page.blocks.length + 1, { type: b.type, text: found?.file ?? b.text, checked: b.checked, indent: b.indent }));
      }
      made.push(page);
    }
    return made.length === 1 ? made[0]! : draft(cleanImportedTitle(path), { icon: '📁', folder: true, children: made });
  };
  /** Pictures without a place in the text go below it, at a readable width. */
  const placed = async (links: string[], notePath: string, blockCount: number): Promise<NoteItem[]> => {
    const items: NoteItem[] = [];
    let y = 90 + blockCount * 34;
    for (const link of links) {
      const found = await picture(link, notePath);
      if (!found) continue;
      const h = 300 * found.aspect;
      items.push({ id: newId(), kind: 'IMAGE', x: 24, y, w: 300, h, text: '', file: found.file });
      y += h + 16;
    }
    return items;
  };
  const plainBlocks = (page: DraftPage, blocks: MdBlock[]) =>
    blocks
      .filter((b) => b.type !== 'IMAGE')
      .map((b, i) => newBlock(page.id, i + 1, { type: b.type === 'PAGE' ? 'PARAGRAPH' : b.type, text: b.text, checked: b.checked, indent: b.indent }));

  const root = draft(label, { icon: '📥', folder: true });
  try {
    for (const f of ofType('enex')) {
      const notes = parseEnex(await f.text());
      if (notes.length === 0) {
        result.skipped++;
        continue;
      }
      const book = draft(cleanImportedTitle(f.path), { icon: '🐘', folder: true });
      root.children.push(book);
      for (const n of notes) {
        const page = draft(n.title);
        page.blocks = plainBlocks(page, n.blocks);
        book.children.push(page);
      }
    }

    const keep = draft('Google Keep', { icon: '💡', folder: true });
    const keepPaths = new Set<string>();
    for (const f of ofType('json')) {
      const n = parseKeep(await f.text());
      if (!n) continue;
      const page = draft(n.title || cleanImportedTitle(f.path));
      page.blocks = plainBlocks(page, n.blocks);
      page.items = await placed(n.images, f.path, n.blocks.length);
      keep.children.push(page);
      keepPaths.add(f.path.replace(/\.json$/i, '.html').toLowerCase());
    }
    if (keep.children.length > 0) root.children.push(keep);

    // Every page first, so links between them can be resolved. Takeout has each Keep note twice, as .json and .html.
    const noteFiles: typeof files = [];
    const sections: [path: string, DraftPage][] = [];
    for (const f of ofType(...MHT_EXTENSIONS, ...NOTE_EXTENSIONS)) {
      if (keepPaths.has(f.path.toLowerCase())) continue;
      if (MHT_EXTENSIONS.includes(extensionOf(f.path))) {
        const inside = openMht(await f.bytes());
        if (!inside) {
          result.skipped++;
          continue;
        }
        const find = async (link: string) => {
          const part = inside.find(link);
          return part && keepPicture(`${f.path} ${part.names[0]}`, part.bytes);
        };
        sections.push([f.path, await saved(f.path, savedPages(inside.html, cleanImportedTitle(f.path)), find)]);
        continue;
      }
      const html = extensionOf(f.path).startsWith('htm') ? decodeHtml(await f.bytes()) : '';
      if (isOneNote(html)) sections.push([f.path, await saved(f.path, savedPages(html, cleanImportedTitle(f.path)), (link) => picture(decodePath(link), f.path))]);
      else noteFiles.push(f);
    }
    const order = (a: string, b: string) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1);
    noteFiles.sort((a, b) => order(a.path, b.path));
    const pages = new Map<string, DraftPage>();
    const folders = new Map<string, DraftPage>([['', root]]);
    const inDir = new Map<string, DraftPage[]>();
    for (const f of noteFiles) {
      const page = draft(cleanImportedTitle(f.path));
      pages.set(f.path, page);
      inDir.set(dirOf(f.path), [...(inDir.get(dirOf(f.path)) ?? []), page]);
    }
    const folderFor = (dir: string): DraftPage => {
      const known = folders.get(dir);
      if (known) return known;
      const parent = folderFor(dirOf(dir));
      const title = cleanImportedTitle(dir);
      // "Page.md" beside "Page/" (Notion, Onespace) means the folder holds that page's sub-pages.
      let page = inDir.get(dirOf(dir))?.find((p) => p.title.toLowerCase() === title.toLowerCase());
      if (!page) {
        page = draft(title, { icon: '📁', folder: true });
        parent.children.push(page);
      }
      folders.set(dir, page);
      return page;
    };
    const dirs = [...inDir.keys()].sort(order);
    for (const dir of dirs) folderFor(dir).children.unshift(...inDir.get(dir)!);
    for (const [path, page] of sections.sort((a, b) => order(a[0], b[0]))) folderFor(dirOf(path)).children.push(page);

    for (const f of noteFiles) {
      const page = pages.get(f.path)!;
      let note: MdNote;
      try {
        note = extensionOf(f.path).startsWith('htm') ? htmlNote(decodeHtml(await f.bytes())) : parseMarkdown(await f.text());
      } catch {
        result.skipped++;
        continue;
      }
      const blocks = [...note.blocks];
      if (blocks[0]?.type === 'H1' && blocks[0].text.trim().toLowerCase() === page.title.toLowerCase()) blocks.shift();
      const linked = new Set<DraftPage>();
      for (const b of blocks) {
        const sortOrder = page.blocks.length + 1;
        if (b.type === 'PAGE') {
          const target = pages.get(resolvePath(dirOf(f.path), b.childRef ?? ''));
          if (target && !linked.has(target)) {
            linked.add(target);
            page.blocks.push(newBlock(page.id, sortOrder, { type: 'PAGE', childPageId: target.id }));
          } else page.blocks.push(newBlock(page.id, sortOrder, { text: `[${b.text}](${encodePath(b.childRef ?? '')})` }));
        } else if (b.type === 'IMAGE') {
          const found = await picture(b.text, f.path);
          if (found) page.blocks.push(newBlock(page.id, sortOrder, { type: 'IMAGE', text: found.file }));
        } else page.blocks.push(newBlock(page.id, sortOrder, { type: b.type, text: b.text, checked: b.checked, indent: b.indent }));
      }
      const inline = new Set(blocks.filter((b) => b.type === 'IMAGE').map((b) => b.text));
      page.items = await placed(note.images.filter((i) => !inline.has(i)), f.path, page.blocks.length);
      const { icon, color, pinned } = note.frontMatter;
      if (icon && icon.length <= 16) page.icon = icon;
      const colorIndex = COLOR_NAMES.indexOf((color ?? '').toLowerCase());
      if (colorIndex >= 0) page.coverColor = colorIndex;
      page.isFavorite = pinned === 'true';
    }

    if (root.children.length === 0) return result;
    await store.write(rowsFor(root, nextSort(pageTree(store.get().pages).roots), result));
  } catch (e) {
    for (const file of written) await platform.files.remove(`${NOTE_IMAGES}/${file}`);
    throw e;
  }
  // A page with nothing but other pages in it becomes a folder.
  await tidyContainers(store);
  return { ...result, notebookId: root.id };
}

/** The rows for a new notebook, its pages, and the links to them. `result` counts the notes. */
export function rowsFor(root: DraftPage, sortOrder: number, result: ImportResult): SqlStatement[] {
  const out: SqlStatement[] = [];
  const links: SqlStatement[] = [];
  const now = Date.now();
  const add = (page: DraftPage, parentId: string | null, sort: number) => {
    if (!page.folder) result.notes++;
    out.push(
      insert('pages', {
        id: page.id, folderId: null, parentId, title: page.title, icon: page.icon, coverColor: page.coverColor, isFavorite: page.isFavorite, trashedAt: null,
        sortOrder: sort, createdAt: now, updatedAt: now, ink: page.ink, paper: 'BLANK', items: encodeItems(page.items), isFolder: page.folder && parentId !== null, projectId: null,
      }),
    );
    const linked = new Set(page.blocks.map((b) => b.childPageId));
    const blocks = page.blocks.length > 0 || page.folder ? page.blocks : [newBlock(page.id, 1)];
    const missing = page.children.filter((c) => !linked.has(c.id)).map((c, i) => newBlock(page.id, blocks.length + i + 1, { type: 'PAGE', childPageId: c.id }));
    links.push(...[...blocks, ...missing].map((b) => insert('blocks', b)));
    page.children.forEach((c, i) => add(c, page.id, i + 1));
  };
  add(root, null, sortOrder);
  return [...out, ...links];
}
