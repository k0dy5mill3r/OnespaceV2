import type { Platform } from '../../platform';
import { newId, type Block } from '../model';
import { removeWhere, update, upsert, type Store } from '../store';
import { deleteUnusedPictures, hiddenIn, isClosed, isListType, isToggle, LINK_PENDING, linkTitleMark, newBlock, readBlocks, readPart, setPart, spanOf, styled, type BlockStyle } from './content';
import { decodeInk, encodeInk, type Stroke } from './ink';
import { decodeItems, encodeItems, unstackImages, type NoteItem } from './items';
import { anchorTitle, normalizeUrl } from './links';
import { fromPlain, parsePaste } from './paste';

/** An open note: its rules for typing, undo and saving, as in the Kotlin app. The screen only draws it. */

const SHORTCUTS: [string, BlockStyle][] = [
  ['### ', 'H3'], ['## ', 'H2'], ['# ', 'H1'], ['- ', 'BULLET'], ['* ', 'BULLET'], ['+ ', 'TOGGLE'], ['1. ', 'NUMBERED'],
  ['[] ', 'TODO'], ['[ ] ', 'TODO'], ['> ', 'QUOTE'], ['! ', 'CALLOUT'], ['```', 'CODE'],
];
const PASTED = 'paste-';
const pastedId = () => PASTED + newId();

const SAVE_AFTER = 400;
/** Typing runs together into one undo step until a pause this long. */
const STEP_AFTER = 700;
const MAX_STEPS = 200;
export const MAX_INDENT = 4;

export const isTextual = (b: Block): boolean => b.type !== 'DIVIDER' && b.type !== 'PAGE' && b.type !== 'LINK' && b.type !== 'IMAGE';

export interface Content {
  readonly blocks: readonly Block[];
  /** Null when the stored handwriting can't be read. It's left as it is, then. */
  readonly strokes: readonly Stroke[] | null;
  readonly items: readonly NoteItem[] | null;
}

export interface FocusTarget {
  id: string;
  cursor: number;
}

export interface NoteEditor {
  readonly pageId: string;
  get(): Content;
  subscribe(listener: () => void): () => void;
  /** The block the cursor should go to next, if it has to move. */
  wantsFocus(): string | null;
  /** Where in that block. Reading it clears it. */
  takeFocus(id: string): number | null;
  canUndo(): boolean;
  canRedo(): boolean;
  undo(): void;
  redo(): void;
  /** The text field of a block changed. */
  type(id: string, text: string, cursor: number): void;
  /** True when the paste was turned into blocks; otherwise the text field handles it. */
  paste(id: string, start: number, end: number, plain: string, html: string): boolean;
  /** Backspace with the cursor at the start of a block. False when there's nothing to do. */
  backspace(id: string): boolean;
  change(id: string, changes: Partial<Pick<Block, 'checked' | 'text'>> & { type?: BlockStyle }): void;
  /** Gives a link that's waiting for its page's name that name. Not an undo step of its own. */
  nameLink(id: string, title: string): void;
  /** Closes an open toggle or opens a closed one. */
  fold(id: string): void;
  indent(id: string, delta: -1 | 1): void;
  move(id: string, delta: -1 | 1): void;
  remove(id: string): void;
  /** Deletes every line, in one undo step, leaving one empty line. Handwriting and placed pictures stay. */
  clear(): void;
  /** Deletes these lines in one undo step; a closed toggle takes the lines inside it. */
  removeLines(ids: ReadonlySet<string>): void;
  /** Puts something on a new line after `id`, or in place of it when that's an empty line. A PAGE needs its page. */
  insert(id: string | null, type: BlockStyle, text?: string, childPageId?: string): void;
  /** Puts lines of plain text after `id` (null: before everything), reading marks like "- " as a paste would. */
  insertText(id: string | null, text: string): void;
  /** Deletes parts of the text of lines and text boxes, in one undo step with the handwriting erased along with them. What ends up empty goes too. */
  eraseText(cuts: ReadonlyMap<string, readonly (readonly [start: number, end: number])[]>): void;
  focusEnd(): void;
  focusNext(id: string, delta: -1 | 1): boolean;
  setStrokes(strokes: readonly Stroke[]): void;
  setItems(items: readonly NoteItem[]): void;
  /** Tells where each block's top is now, so handwriting can follow the text it's beside. */
  laidOut(tops: ReadonlyMap<string, number>): void;
  flush(): Promise<void>;
  /** Saves, then deletes pictures that were taken out. */
  close(): Promise<void>;
}

/**
 * How far things at a given height should move after an edit. Each block's stretch of page moves as far as that
 * block did. A deleted block's stretch follows the next block that's still there, or stays when there's none.
 */
export function shiftsFor(before: ReadonlyMap<string, number>, after: ReadonlyMap<string, number>): ((y: number) => number) | null {
  const order = [...before].sort((a, b) => a[1] - b[1]);
  const deltas: number[] = [];
  let below = 0;
  for (let i = order.length - 1; i >= 0; i--) {
    const [id, top] = order[i]!;
    const now = after.get(id);
    if (now !== undefined) below = now - top;
    deltas[i] = Math.abs(below) < 0.5 ? 0 : below;
  }
  if (deltas.every((d) => d === 0)) return null;
  return (y) => deltas[order.findLastIndex(([, top]) => top <= y)] ?? 0;
}

export const middleOf = (s: Stroke): number => {
  let [top, bottom] = [Infinity, -Infinity];
  for (let i = 1; i < s.points.length; i += 3) {
    top = Math.min(top, s.points[i]!);
    bottom = Math.max(bottom, s.points[i]!);
  }
  return (top + bottom) / 2;
};

/** The number shown for a numbered item: its place in the run of items at the same depth. */
export function numberAt(blocks: readonly Block[], index: number): number {
  const { indent } = blocks[index]!;
  let n = 1;
  for (let i = index - 1; i >= 0; i--) {
    const b = blocks[i]!;
    if (b.indent > indent) continue;
    if (b.indent !== indent || b.type !== 'NUMBERED') break;
    n++;
  }
  return n;
}

const picturesIn = ({ blocks, items }: Content): string[] => [
  ...blocks.filter((b) => b.type === 'IMAGE').map((b) => b.text),
  ...(items ?? []).filter((i) => i.kind === 'IMAGE').map((i) => i.file),
];

const sameValue = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** `fresh`, with whatever `mine` did to `saved` done to it too. An edit beats a deletion. */
function redoOn<T extends { id: string }>(saved: readonly T[], mine: readonly T[], fresh: readonly T[]): readonly T[] {
  if (mine === saved) return fresh;
  const [was, now, there] = [saved, mine, fresh].map((list) => new Map(list.map((x) => [x.id, x]))) as [Map<string, T>, Map<string, T>, Map<string, T>];
  return [
    ...fresh.flatMap((x) => {
      const m = now.get(x.id);
      return m ? [m === was.get(x.id) ? x : m] : was.has(x.id) ? [] : [x];
    }),
    ...mine.filter((m) => !there.has(m.id) && m !== was.get(m.id)),
  ];
}

export function rebase(saved: Content, mine: Content, fresh: Content): Content {
  // The empty line shown on an empty note isn't something anyone wrote.
  const [only, second] = mine.blocks;
  const blank = saved.blocks.length === 0 && only && !second && only.type === 'PARAGRAPH' && !only.text && fresh.blocks.length > 0;
  return {
    blocks: blank ? fresh.blocks : [...redoOn(saved.blocks, mine.blocks, fresh.blocks)].sort((a, b) => a.sortOrder - b.sortOrder),
    strokes: saved.strokes && mine.strokes && fresh.strokes && redoOn(saved.strokes, mine.strokes, fresh.strokes),
    items: saved.items && mine.items && fresh.items && redoOn(saved.items, mine.items, fresh.items),
  };
}

export async function openNote(store: Store, platform: Platform, pageId: string, onProblem: (error: unknown) => void): Promise<NoteEditor> {
  let merges = store.merges(pageId);
  const items = decodeItems(await readPart(store.db, pageId, 'items'));
  let saved: Content = {
    blocks: await readBlocks(store.db, pageId),
    strokes: decodeInk(await readPart(store.db, pageId, 'ink')),
    items,
  };
  const spread = items && unstackImages(items);
  const isSpread = spread?.some((item, i) => item !== items![i]) ?? false;
  let content: Content = {
    ...saved,
    items: isSpread ? spread : items,
    // Early OneNote imports left the page source's line breaks inside lines. Typed text never has them.
    blocks: saved.blocks.map((b) => (isTextual(b) && b.type !== 'CODE' && b.text.includes('\r') ? { ...b, text: b.text.replace(/\s+/g, ' ').trim() } : b)),
  };
  if (content.blocks.length === 0) content = { ...content, blocks: [newBlock(pageId, 1)] };

  const listeners = new Set<() => void>();
  const pictures = new Set(picturesIn(content));
  let focus: FocusTarget | null = null;

  // ---------- Saving: whatever differs from what was last saved

  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let saving: Promise<void> = Promise.resolve();
  /** Takes in what syncing changed, keeping what isn't saved yet. */
  const catchUp = async () => {
    while (store.merges(pageId) !== merges) {
      const seen = store.merges(pageId);
      const kept = <T extends { id: string }>(list: readonly T[], old: readonly T[] | null) => {
        const before = new Map(old?.map((x) => [x.id, x]));
        return list.map((x) => (sameValue(before.get(x.id), x) ? before.get(x.id)! : x));
      };
      const [blocks, ink, placed] = [await readBlocks(store.db, pageId), decodeInk(await readPart(store.db, pageId, 'ink')), decodeItems(await readPart(store.db, pageId, 'items'))];
      const fresh: Content = { blocks: kept(blocks, saved.blocks), strokes: ink && kept(ink, saved.strokes), items: placed && kept(placed, saved.items) };
      const move = (c: Content) => {
        const next = rebase(saved, c, fresh);
        return next.blocks.length > 0 ? next : { ...next, blocks: [newBlock(pageId, 1)] };
      };
      const same = content === committed;
      const next = move(content);
      committed = same ? next : move(committed);
      undoSteps = undoSteps.map(move);
      redoSteps = redoSteps.map(move);
      content = next;
      saved = fresh;
      merges = seen;
      // Handwriting arrives already in its place.
      tops = null;
      picturesIn(content).forEach((p) => pictures.add(p));
      tell();
    }
  };
  const statementsFor = (now: Content) => {
    const old = new Map(saved.blocks.map((b) => [b.id, b]));
    const kept = new Set(now.blocks.map((b) => b.id));
    return [
      ...removeWhere('blocks', 'id', saved.blocks.filter((b) => !kept.has(b.id)).map((b) => b.id)),
      ...now.blocks.filter((b) => old.get(b.id) !== b).map((b) => upsert('blocks', b)),
      ...(now.strokes && now.strokes !== saved.strokes ? [setPart(pageId, 'ink', encodeInk(now.strokes))] : []),
      ...(now.items && now.items !== saved.items ? [setPart(pageId, 'items', encodeItems(now.items))] : []),
    ];
  };
  const save = async () => {
    for (let done = false; !done; ) {
      await catchUp();
      let now = content;
      await store.write(() => {
        done = store.merges(pageId) === merges;
        now = content;
        // Deleted for good elsewhere.
        if (!done || !store.get().pages.some((p) => p.id === pageId)) return [];
        const statements = statementsFor(now);
        return statements.length > 0 ? [...statements, update('pages', pageId, { updatedAt: Date.now() })] : [];
      });
      if (done) saved = now;
    }
  };
  const flush = () => {
    clearTimeout(saveTimer);
    const next = saving.then(save);
    saving = next.catch(() => undefined);
    return next;
  };

  // ---------- Undo: whole contents, which share everything that didn't change

  // Repairs made above are saved with the next edit, so only looking at a note never changes it.
  let committed = content;
  let undoSteps: Content[] = [];
  let redoSteps: Content[] = [];
  let stepTimer: ReturnType<typeof setTimeout> | undefined;
  const tell = () => listeners.forEach((l) => l());
  const commit = () => {
    clearTimeout(stepTimer);
    if (content === committed) return;
    undoSteps = [...undoSteps.slice(1 - MAX_STEPS), committed];
    redoSteps = [];
    committed = content;
  };

  let tops: ReadonlyMap<string, number> | null = null;
  let editedAt = 0;

  const set = (next: Content) => {
    content = next;
    picturesIn(content).forEach((p) => pictures.add(p));
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void flush().catch(onProblem), SAVE_AFTER);
    tell();
  };
  const edit = (changes: Partial<Content>) => {
    if (changes.blocks) editedAt = Date.now();
    clearTimeout(stepTimer);
    stepTimer = setTimeout(commit, STEP_AFTER);
    set({ ...content, ...changes });
  };
  const go = (to: Content) => {
    const before = new Map(content.blocks.map((b) => [b.id, b]));
    const touched = to.blocks.find((b) => before.get(b.id) !== b && isTextual(b));
    if (touched) focus = { id: touched.id, cursor: touched.text.length };
    committed = to;
    // The step has its own handwriting positions, so the text moving back mustn't shift them again.
    tops = null;
    set(to);
  };

  // ---------- Blocks

  const indexOf = (id: string | null) => content.blocks.findIndex((b) => b.id === id);
  /** Only closing a toggle hides lines. One that an edit puts inside a closed toggle opens it. */
  const kept = (blocks: readonly Block[]): readonly Block[] => {
    const before = hiddenIn(content.blocks);
    let out = blocks;
    for (;;) {
      const found = [...hiddenIn(out)].find(([id]) => !before.has(id));
      if (!found) return out;
      out = out.with(found[1], { ...out[found[1]]!, ...styled('TOGGLE') });
    }
  };
  const setBlocks = (blocks: readonly Block[]) => edit({ blocks: blocks.length > 0 ? kept(blocks) : [newBlock(pageId, 1)] });
  /** The block itself, or the closed toggle it's hidden in. */
  const shownAt = (index: number) => hiddenIn(content.blocks).get(content.blocks[index]?.id ?? '') ?? index;
  /** The innermost toggle a block is in, or -1. */
  const toggleOver = (index: number) => content.blocks.findLastIndex((b, i) => i < index && isToggle(b) && i + spanOf(content.blocks, i) > index);
  /** Where a new line after `index` goes: inside an open toggle, past a closed one. */
  const after = (index: number): { at: number; indent: number } => {
    const b = content.blocks[index];
    if (!b) return { at: index, indent: 0 };
    if (isClosed(b)) return { at: index + spanOf(content.blocks, index) - 1, indent: b.indent };
    return { at: index, indent: isToggle(b) ? Math.min(MAX_INDENT, b.indent + 1) : b.indent };
  };
  /** How much deeper pasted lines go, so they stay in the toggle they're pasted in. */
  const depthFor = (index: number) => (content.blocks[index] && (isToggle(content.blocks[index]) || toggleOver(index) >= 0) ? after(index).indent : 0);
  const deeper = <T extends { indent: number }>(p: T, by: number): T => ({ ...p, indent: Math.min(MAX_INDENT, p.indent + by) });
  const focusOn = (b: Block, cursor = b.text.length) => {
    focus = { id: b.id, cursor };
  };
  const replaced = (index: number, ...by: Block[]) => content.blocks.toSpliced(index, 1, ...by);

  /** Gives blocks placed after `index` their order between the neighbors, renumbering when there's no room left. */
  const withInserted = (list: readonly Block[], index: number, added: Block[]): Block[] => {
    const low = list[index]?.sortOrder ?? (list[0]?.sortOrder ?? 1) - 1;
    const high = list[index + 1]?.sortOrder ?? low + added.length + 1;
    const step = (high - low) / (added.length + 1);
    const out = list.toSpliced(index + 1, 0, ...added.map((b, i) => ({ ...b, sortOrder: low + step * (i + 1) })));
    return step > 1e-7 ? out : out.map((b, i) => (b.sortOrder === i + 1 ? b : { ...b, sortOrder: i + 1 }));
  };
  const line = (values: Partial<Block> = {}) => newBlock(pageId, 0, values);

  /** Makes the block something that isn't text, with the cursor on an empty line under it. */
  const placeObject = (index: number, changes: Partial<Block>) => {
    const indent = toggleOver(index) >= 0 ? content.blocks[index]!.indent : 0;
    const object = { ...content.blocks[index]!, checked: false, indent, childPageId: null, ...changes };
    let blocks: readonly Block[] = replaced(index, object);
    let next = blocks[index + 1];
    if (!next || next.type !== 'PARAGRAPH' || next.text !== '') {
      next = line({ indent });
      blocks = withInserted(blocks, index, [next]);
    }
    focusOn(next, 0);
    setBlocks(blocks);
  };

  const stopWatching = store.subscribe(() => {
    if (store.merges(pageId) !== merges) void flush().catch(onProblem);
  });

  const editor: NoteEditor = {
    pageId,
    get: () => content,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    wantsFocus: () => focus?.id ?? null,
    takeFocus(id) {
      if (focus?.id !== id) return null;
      const { cursor } = focus;
      focus = null;
      return cursor;
    },
    canUndo: () => undoSteps.length > 0 || content !== committed,
    canRedo: () => redoSteps.length > 0 && content === committed,
    undo() {
      commit();
      const step = undoSteps.pop();
      if (!step) return;
      redoSteps.push(content);
      go(step);
    },
    redo() {
      commit();
      const step = redoSteps.pop();
      if (!step) return;
      undoSteps.push(content);
      go(step);
    },

    type(id, text, cursor) {
      const index = indexOf(id);
      const b = content.blocks[index];
      if (!b || b.text === text) return;
      if (b.type === 'CODE') {
        // Two empty lines at the end leave the code.
        if (!text.endsWith('\n\n\n')) return setBlocks(replaced(index, { ...b, text }));
        const next = line({ indent: b.indent });
        focusOn(next);
        return setBlocks(withInserted(replaced(index, { ...b, text: text.slice(0, -3) }), index, [next]));
      }

      const at = text.indexOf('\n');
      if (at >= 0) {
        const before = text.slice(0, at);
        const rest = text.slice(at + 1).replaceAll('\n', ' ');
        if (!before && !rest && (isListType(b.type) || b.type === 'QUOTE' || b.type === 'CALLOUT')) {
          // Enter on an empty item ends the list.
          const ended: Block = b.indent > 0 ? { ...b, text: '', indent: b.indent - 1 } : { ...b, text: '', ...styled('PARAGRAPH') };
          focusOn(ended);
          return setBlocks(replaced(index, ended));
        }
        const over = toggleOver(index);
        if (!before && !rest && b.type === 'PARAGRAPH' && over >= 0 && index === over + spanOf(content.blocks, over) - 1) {
          // Enter on an empty last line leaves the toggle.
          const out = { ...b, text: '', indent: content.blocks[over]!.indent };
          focusOn(out);
          return setBlocks(replaced(index, out));
        }
        if (isToggle(b) && !before) {
          // A new line above, so the toggle keeps its lines.
          focusOn(b, 0);
          return setBlocks(withInserted(replaced(index, { ...b, text: rest }), index - 1, [line({ indent: b.indent })]));
        }
        const url = b.type === 'PARAGRAPH' && !rest && /^http/i.test(before) ? normalizeUrl(before) : null;
        if (url) return placeObject(index, { type: 'LINK', text: url, childPageId: LINK_PENDING });
        const place = after(index);
        const style = isClosed(b) ? 'TOGGLE' : isListType(b.type) && !isToggle(b) ? b.type : 'PARAGRAPH';
        const next = line({ ...styled(style), text: rest, indent: place.indent, ...(b.id.startsWith(PASTED) && rest ? { id: pastedId() } : {}) });
        focusOn(next, 0);
        return setBlocks(withInserted(replaced(index, { ...b, text: before }), place.at, [next]));
      }

      if (b.type === 'PARAGRAPH') {
        const shortcut = SHORTCUTS.find(([prefix]) => text.startsWith(prefix) && cursor === prefix.length);
        if (shortcut) {
          const changed = { ...b, ...styled(shortcut[1]), text: text.slice(shortcut[0].length) };
          focusOn(changed, 0);
          return setBlocks(replaced(index, changed));
        }
        if (text === '---') return placeObject(index, { type: 'DIVIDER', text: '' });
      }
      setBlocks(replaced(index, { ...b, text }));
    },

    paste(id, start, end, plain, html) {
      const index = indexOf(id);
      const b = content.blocks[index];
      if (!b || b.type === 'CODE') return false;
      const url = b.type === 'PARAGRAPH' && !b.text && /^\s*(https?:|www\.)/i.test(plain) ? normalizeUrl(plain) : null;
      if (url) {
        commit();
        // A copy from a browser's address bar or a page's link has the title: no need to look it up.
        placeObject(index, { type: 'LINK', text: url, childPageId: linkTitleMark(anchorTitle(html, url)) });
        commit();
        return true;
      }
      // One line stays the browser's paste, unless the formatted copy has more: some sites (Gemini) copy a list as one line of plain text.
      const oneLine = !plain.trim().includes('\n');
      if (oneLine && !html.trim()) return false;
      const parsed = parsePaste(plain, html).filter((p) => p.type === 'DIVIDER' || p.text.trim());
      if (parsed.length === 0 || (oneLine && parsed.length === 1)) return false;
      // What was typed before is one step, and the paste another.
      commit();
      const prefix = b.text.slice(0, start);
      const suffix = b.text.slice(end);
      const place = after(index);
      const [first, ...others] = parsed.map((p) => deeper(p, depthFor(index)));
      const joins = first!.type !== 'DIVIDER';
      const fresh = joins && !prefix.trim() && b.type === 'PARAGRAPH';
      const here: Block = fresh
        ? { ...b, ...first!, id: b.id.startsWith(PASTED) ? b.id : pastedId(), text: prefix + first!.text }
        : { ...b, text: joins ? prefix + first!.text : prefix };
      const added = (joins ? others : [first!, ...others]).map((p) => line({ ...p, id: pastedId() }));
      if (added.length > 0 ? !isTextual(added.at(-1)!) : !isTextual(here)) added.push(line({ indent: depthFor(index) }));
      const last = added.at(-1) ?? here;
      const ended = { ...last, text: last.text + suffix };
      focusOn(ended, last.text.length);
      setBlocks(added.length > 0 ? withInserted(replaced(index, here), place.at, [...added.slice(0, -1), ended]) : replaced(index, ended));
      commit();
      return true;
    },

    backspace(id) {
      const index = indexOf(id);
      const b = content.blocks[index];
      if (!b) return false;
      const at = shownAt(index - 1);
      const previous = content.blocks[at];
      const over = toggleOver(index);
      // Moving a line out of the middle of a toggle would take the ones below it along.
      const amid = over >= 0 && index < over + spanOf(content.blocks, over) - 1;
      if (b.type !== 'PARAGRAPH') setBlocks(replaced(index, { ...b, ...styled('PARAGRAPH') }));
      else if (b.indent > 0 && !amid) setBlocks(replaced(index, { ...b, indent: b.indent - 1 }));
      else if (!previous) return false;
      else if (previous.type === 'DIVIDER') setBlocks(content.blocks.toSpliced(index - 1, 1));
      else if (!isTextual(previous)) {
        if (b.text || !content.blocks[index + 1]) return false;
        const near = content.blocks[index + 1]!;
        if (isTextual(near)) focusOn(near, 0);
        setBlocks(content.blocks.toSpliced(index, 1));
      } else {
        focusOn(previous);
        setBlocks(content.blocks.toSpliced(index, 1).with(at, { ...previous, text: previous.text + b.text }));
      }
      return true;
    },

    change(id, { type, ...changes }) {
      const index = indexOf(id);
      if (index >= 0) setBlocks(replaced(index, { ...content.blocks[index]!, ...changes, ...(type ? styled(type) : {}) }));
    },
    nameLink(id, title) {
      const index = indexOf(id);
      const b = content.blocks[index];
      if (b?.type !== 'LINK' || b.childPageId !== LINK_PENDING || !title.trim()) return;
      const settled = content === committed;
      set({ ...content, blocks: replaced(index, { ...b, childPageId: linkTitleMark(title.trim()) }) });
      if (settled) committed = content;
    },
    fold(id) {
      const index = indexOf(id);
      const b = content.blocks[index];
      if (!b || !isToggle(b)) return;
      commit();
      const blocks = replaced(index, { ...b, ...styled('TOGGLE', !isClosed(b)) });
      // With a line after it, whatever is drawn below moves as the toggle opens and closes.
      const last = index + spanOf(blocks, index) === blocks.length;
      edit({ blocks: last ? withInserted(blocks, blocks.length - 1, [line()]) : blocks });
      commit();
    },
    indent(id, delta) {
      const index = indexOf(id);
      const b = content.blocks[index];
      if (!b || b.indent + delta < 0) return;
      const group = content.blocks.slice(index, index + spanOf(content.blocks, index));
      if (group.some((g) => g.indent + delta > MAX_INDENT)) return;
      setBlocks(content.blocks.toSpliced(index, group.length, ...group.map((g) => ({ ...g, indent: g.indent + delta }))));
    },
    move(id, delta) {
      const index = indexOf(id);
      const { blocks } = content;
      const b = blocks[index];
      if (!b) return;
      const end = index + spanOf(blocks, index);
      const beside = delta < 0 ? index - 1 : end;
      if (!blocks[beside]) return;
      // Past a whole toggle, unless the line is deep enough to be in it.
      const above = delta < 0 ? blocks.findIndex((t, i) => i < beside && isToggle(t) && t.indent >= b.indent && i + spanOf(blocks, i) > beside) : -1;
      const from = delta > 0 ? index : above >= 0 ? above : beside;
      const to = delta < 0 ? end : end + (blocks[end]!.indent >= b.indent ? spanOf(blocks, end) : 1);
      const turned = delta < 0 ? [...blocks.slice(index, end), ...blocks.slice(from, index)] : [...blocks.slice(end, to), ...blocks.slice(index, end)];
      setBlocks(blocks.toSpliced(from, to - from, ...turned.map((t, i) => ({ ...t, sortOrder: blocks[from + i]!.sortOrder }))));
    },
    remove(id) {
      const index = indexOf(id);
      if (index < 0) return;
      // A closed toggle goes with the lines in it, as nothing else shows them.
      const count = isClosed(content.blocks[index]!) ? spanOf(content.blocks, index) : 1;
      const near = content.blocks[shownAt(index - 1)] ?? content.blocks[index + count];
      if (near && isTextual(near)) focusOn(near);
      commit();
      setBlocks(content.blocks.toSpliced(index, count));
      commit();
    },

    clear() {
      const [only, ...more] = content.blocks;
      if (only && more.length === 0 && only.type === 'PARAGRAPH' && !only.text && only.indent === 0) return;
      commit();
      const empty = line({ sortOrder: 1 });
      focusOn(empty, 0);
      setBlocks([empty]);
      commit();
    },

    removeLines(ids) {
      const { blocks } = content;
      const doomed = new Set<string>();
      blocks.forEach((b, i) => {
        if (ids.has(b.id)) blocks.slice(i, i + (isClosed(b) ? spanOf(blocks, i) : 1)).forEach((x) => doomed.add(x.id));
      });
      const left = blocks.filter((b) => !doomed.has(b.id));
      if (left.length === 0) return editor.clear();
      if (left.length === blocks.length) return;
      const first = blocks.findIndex((b) => doomed.has(b.id));
      const before = blocks[shownAt(first - 1)];
      const near = before && !doomed.has(before.id) && isTextual(before) ? before : (blocks.slice(first).find((b) => !doomed.has(b.id) && isTextual(b)) ?? left.findLast(isTextual));
      commit();
      if (near) focusOn(near);
      setBlocks(left);
      commit();
    },

    insert(id, type, text = '', childPageId) {
      let index = indexOf(id);
      index = shownAt(index < 0 ? content.blocks.length - 1 : index);
      commit();
      const b = content.blocks[index]!;
      if (b.type !== 'PARAGRAPH' || b.text) {
        const place = after(index);
        content = { ...content, blocks: withInserted(content.blocks, place.at, [line({ indent: place.indent })]) };
        index = place.at + 1;
      }
      const target = { ...content.blocks[index]!, ...styled(type), text };
      if (isTextual(target)) {
        focusOn(target);
        setBlocks(replaced(index, target));
      } else placeObject(index, { type: target.type, text, childPageId: childPageId ?? null });
      commit();
    },

    insertText(id, text) {
      let parsed = fromPlain(text).filter((p) => p.text.trim());
      if (parsed.length === 0) return;
      commit();
      const index = indexOf(id);
      const here = content.blocks[index];
      parsed = parsed.map((p) => deeper(p, depthFor(index)));
      let { blocks } = content;
      // An empty line there takes the first line of text.
      if (here?.type === 'PARAGRAPH' && !here.text) {
        blocks = replaced(index, { ...here, ...parsed[0]! });
        parsed = parsed.slice(1);
      }
      setBlocks(parsed.length > 0 ? withInserted(blocks, after(index).at, parsed.map((p) => line(p))) : blocks);
      commit();
    },

    eraseText(cuts) {
      const left = (id: string, text: string) => [...(cuts.get(id) ?? [])].sort((a, b) => b[0] - a[0]).reduce((t, [start, end]) => t.slice(0, start) + t.slice(end), text);
      const blocks = content.blocks.flatMap((b) => {
        if (!cuts.has(b.id) || !isTextual(b)) return [b];
        const text = left(b.id, b.text);
        // A toggle stays for the lines in it.
        return text.trim() || isToggle(b) ? [{ ...b, text }] : [];
      });
      const items = content.items?.flatMap((i) => {
        if (!cuts.has(i.id) || i.kind !== 'TEXT') return [i];
        const text = left(i.id, i.text);
        return text.trim() ? [{ ...i, text }] : [];
      });
      const lines = content.blocks.some((b) => cuts.has(b.id));
      const boxes = content.items?.some((i) => cuts.has(i.id)) ?? false;
      if (!lines && !boxes) return;
      edit({ ...(lines ? { blocks: blocks.length > 0 ? kept(blocks) : [newBlock(pageId, 1)] } : {}), ...(boxes && items ? { items } : {}) });
      commit();
    },

    focusEnd() {
      const last = content.blocks.at(-1)!;
      if (last.type === 'PARAGRAPH' && !last.text && toggleOver(content.blocks.length - 1) < 0) {
        focusOn(last);
        return tell();
      }
      const next = line();
      focusOn(next);
      setBlocks(withInserted(content.blocks, content.blocks.length - 1, [next]));
    },
    focusNext(id, delta) {
      const hidden = hiddenIn(content.blocks);
      for (let i = indexOf(id) + delta; i >= 0 && i < content.blocks.length; i += delta) {
        const b = content.blocks[i]!;
        if (!isTextual(b) || hidden.has(b.id)) continue;
        focusOn(b, delta < 0 ? b.text.length : 0);
        tell();
        return true;
      }
      return false;
    },

    setStrokes: (strokes) => content.strokes && edit({ strokes }),
    setItems: (next) => content.items && edit({ items: next }),

    laidOut(now) {
      const before = tops;
      tops = now;
      // Text also moves when the window changes size or a picture loads. Only an edit takes handwriting along.
      if (!before || Date.now() - editedAt > 1000) return;
      const shift = shiftsFor(before, now);
      if (!shift) return;
      const strokes = content.strokes?.map((s) => {
        const dy = shift(middleOf(s));
        return dy === 0 ? s : { ...s, points: s.points.map((v, i) => (i % 3 === 1 ? v + dy : v)) };
      });
      const moved = content.items?.map((item) => {
        const dy = shift(item.y);
        return dy === 0 ? item : { ...item, y: Math.max(0, item.y + dy) };
      });
      const changes: Partial<Content> = {
        ...(strokes?.some((s, i) => s !== content.strokes![i]) ? { strokes } : {}),
        ...(moved?.some((item, i) => item !== content.items![i]) ? { items: moved } : {}),
      };
      if (Object.keys(changes).length === 0) return;
      // It belongs to the edit that caused it, not to a step of its own.
      const next = { ...content, ...changes };
      if (content === committed) committed = next;
      set(next);
    },

    flush,
    async close() {
      stopWatching();
      commit();
      await flush();
      const shown = new Set(picturesIn(content));
      await deleteUnusedPictures(platform, [...pictures].filter((p) => !shown.has(p)));
    },
  };
  return editor;
}
