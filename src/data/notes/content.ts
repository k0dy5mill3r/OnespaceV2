import type { DatabaseAdapter, Platform, SqlStatement } from '../../platform';
import { newId, type Block, type BlockType } from '../model';
import { imageFilesIn } from './items';

export const NOTE_IMAGES = 'files/note_images';

/** Characters per read: one phone database row can't hold a page full of ink. */
const PART = 256 * 1024;

/** A page's handwriting or free items, read in pieces. */
export async function readPart(db: DatabaseAdapter, pageId: string, column: 'ink' | 'items'): Promise<string> {
  const [row] = await db.query<{ length: number }>(`SELECT length(${column}) AS length FROM pages WHERE id = ?`, [pageId]);
  let out = '';
  for (let start = 1; start <= (row?.length ?? 0); start += PART) {
    const [part] = await db.query<{ text: string }>(`SELECT substr(${column}, ?, ?) AS text FROM pages WHERE id = ?`, [start, PART, pageId]);
    out += part?.text ?? '';
  }
  return out;
}

export async function readBlocks(db: DatabaseAdapter, pageId: string): Promise<Block[]> {
  const rows = await db.query<Omit<Block, 'checked'> & { checked: number }>('SELECT * FROM blocks WHERE pageId = ? ORDER BY sortOrder', [pageId]);
  return rows.map((b) => ({ ...b, checked: b.checked === 1 }));
}

export const newBlock = (pageId: string, sortOrder: number, values: Partial<Block> = {}): Block => ({
  id: newId(), pageId, type: 'PARAGRAPH', text: '', checked: false, indent: 0, childPageId: null, sortOrder, ...values,
});

/**
 * A toggle is stored as a bullet with one of these in `childPageId`, and holds the deeper lines right after it. The Kotlin
 * app can't read a block type it doesn't know; this way it shows a plain bullet with its lines, and keeps the mark.
 */
const TOGGLE_OPEN = 'toggle';
const TOGGLE_CLOSED = 'toggle-closed';
/**
 * A link's title, the same way: `childPageId` of a LINK holds "title:" and the page's name; "title:" alone while it's
 * being looked up. The Kotlin app reads `childPageId` of PAGE lines only, and keeps it. A LINK without one is older.
 */
const LINK_TITLE = 'title:';
export const LINK_PENDING = LINK_TITLE;
export const linkTitleMark = (title: string | null): string => LINK_TITLE + (title ?? '');
export const linkTitle = (b: Block): string | null => (b.type === 'LINK' && b.childPageId?.startsWith(LINK_TITLE) && b.childPageId.slice(LINK_TITLE.length).trim()) || null;
/** What a block can be made into: every type, and a toggle. */
export type BlockStyle = BlockType | 'TOGGLE';
export const isClosed = (b: Block): boolean => b.type === 'BULLET' && b.childPageId === TOGGLE_CLOSED;
export const isToggle = (b: Block): boolean => isClosed(b) || (b.type === 'BULLET' && b.childPageId === TOGGLE_OPEN);
export const styleOf = (b: Block): BlockStyle => (isToggle(b) ? 'TOGGLE' : b.type);
export const styled = (style: BlockStyle, closed = false): Pick<Block, 'type' | 'childPageId'> =>
  style === 'TOGGLE' ? { type: 'BULLET', childPageId: closed ? TOGGLE_CLOSED : TOGGLE_OPEN } : { type: style, childPageId: null };

/** How many blocks go along with the one at `index`: a toggle's own lines, and itself. */
export function spanOf(blocks: readonly Block[], index: number): number {
  const b = blocks[index]!;
  let end = index + 1;
  if (isToggle(b)) while (end < blocks.length && blocks[end]!.indent > b.indent) end++;
  return end - index;
}

/** The blocks inside closed toggles, each with the outermost toggle that hides it. */
export function hiddenIn(blocks: readonly Block[]): ReadonlyMap<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i < blocks.length; i++) {
    if (!isClosed(blocks[i]!)) continue;
    const end = i + spanOf(blocks, i);
    for (let j = i + 1; j < end; j++) out.set(blocks[j]!.id, i);
    i = end - 1;
  }
  return out;
}

export const isListType = (type: BlockType): boolean => type === 'BULLET' || type === 'NUMBERED' || type === 'TODO';

export const setPart = (pageId: string, column: 'ink' | 'items', value: string): SqlStatement => ({
  sql: `UPDATE pages SET ${column} = ?, updatedAt = ? WHERE id = ?`,
  params: [value, Date.now(), pageId],
});

/** Every picture a set of pages shows. */
export async function picturesOn(db: DatabaseAdapter, pageIds: readonly string[]): Promise<string[]> {
  const files = new Set<string>();
  for (const id of pageIds) {
    imageFilesIn(await readPart(db, id, 'items')).forEach((f) => files.add(f));
    (await readBlocks(db, id)).filter((b) => b.type === 'IMAGE').forEach((b) => files.add(b.text));
  }
  return [...files];
}

/** Deletes pictures no page shows anymore. Duplicated notes share their files. */
export async function deleteUnusedPictures({ db, files }: Platform, names: readonly string[]): Promise<void> {
  for (const name of names) {
    if (!name || name.includes('/')) continue;
    const [uses] = await db.query<{ n: number }>(
      "SELECT (SELECT count(*) FROM pages WHERE instr(items, ?) > 0) + (SELECT count(*) FROM blocks WHERE type = 'IMAGE' AND text = ?) AS n",
      [name, name],
    );
    if (uses?.n === 0) await files.remove(`${NOTE_IMAGES}/${name}`);
  }
}
