import type { SqlStatement } from '../../platform';
import type { Block, BlockType } from '../model';
import { insert, update, type Store } from '../store';
import { readBlocks, readPart } from './content';
import { MAX_INDENT } from './editor';
import { decodeInk } from './ink';
import { decodeItems } from './items';

/**
 * Suggestions for notes whose lines came in looking different from the app they were written in: bullets, numbers,
 * checkboxes, headings and dividers that arrived as typed characters, indents made of spaces or that jump levels,
 * stray spaces, lines a wrap broke in two, and runs of blank lines. Each suggestion is a list of line changes that
 * nothing else touches, so any of them can be taken or left. Nothing changes until they're applied.
 */

export type FixKind = 'bullet' | 'numbered' | 'todo' | 'heading' | 'quote' | 'divider' | 'indent' | 'spacing' | 'join' | 'blank';

export const FIX_LABELS: Record<FixKind, string> = {
  bullet: 'Make typed bullets a bulleted list',
  numbered: 'Make typed numbers a numbered list',
  todo: 'Make typed checkboxes a checklist',
  heading: 'Make # lines headings',
  quote: 'Make > lines quotes',
  divider: 'Make lines of dashes dividers',
  indent: 'Line up indents',
  spacing: 'Remove stray spaces',
  join: 'Join lines a wrap broke in two',
  blank: 'Remove extra blank lines',
};

type Change = Pick<Block, 'type' | 'text' | 'indent' | 'checked'>;

export interface FormatFix {
  kind: FixKind;
  /** The line as it is, and as it would be. Empty `after` with `remove` takes the line out. */
  blockId: string;
  before: string;
  after: string;
  set?: Change;
  /** Lines this one takes out: blank lines, or the second half of a broken line. */
  remove?: string[];
}

const HEADINGS: BlockType[] = ['H1', 'H2', 'H3'];
const LISTS: BlockType[] = ['BULLET', 'NUMBERED', 'TODO'];
const SPACES = /[   　]/g;
const INVISIBLE = /[​-‍⁠﻿]/g;

/** What a line typed with a marker should be, without the marker. */
function marked(text: string): Pick<Change, 'type' | 'text' | 'checked'> | null {
  let m: RegExpExecArray | null;
  if ((m = /^(#{1,3})\s+(\S.*)$/.exec(text))) return { type: HEADINGS[m[1]!.length - 1]!, text: m[2]!, checked: false };
  if ((m = /^(?:[-*•]\s+)?\[([ xX])\]\s+(\S.*)$/.exec(text))) return { type: 'TODO', text: m[2]!, checked: m[1] !== ' ' };
  if ((m = /^([☐□❑❏])\s*(\S.*)$/.exec(text))) return { type: 'TODO', text: m[2]!, checked: false };
  if ((m = /^([☑☒✓✔✅])\s*(\S.*)$/.exec(text))) return { type: 'TODO', text: m[2]!, checked: true };
  if ((m = /^[•●◦○▪▫■‣⁃∙·*–—-]\s+(\S.*)$/.exec(text))) return { type: 'BULLET', text: m[1]!, checked: false };
  if ((m = /^(?:\d{1,3}|[a-z])[.)]\s+(\S.*)$/.exec(text))) return { type: 'NUMBERED', text: m[1]!, checked: false };
  if ((m = /^>\s?(\S.*)$/.exec(text))) return { type: 'QUOTE', text: m[1]!, checked: false };
  if (/^([-*_—–=])(\s*\1){2,}$/.test(text)) return { type: 'DIVIDER', text: '', checked: false };
  return null;
}

const tidy = (text: string) => text.replace(INVISIBLE, '').replace(SPACES, ' ').trim();
const shown = (type: BlockType, text: string, indent: number, checked: boolean) => {
  const mark = type === 'BULLET' ? '• ' : type === 'NUMBERED' ? '1. ' : type === 'TODO' ? (checked ? '☑ ' : '☐ ') : type === 'QUOTE' ? '│ ' : HEADINGS.includes(type) ? `${type} · ` : '';
  return `${'  '.repeat(indent)}${type === 'DIVIDER' ? '───' : mark + text}`;
};
const plain = (b: Block) => b.type === 'PARAGRAPH' && b.childPageId === null;

/**
 * The suggestions for one note's lines, in order. `keepLines` (a note with handwriting or placed items) leaves the
 * number of lines alone, since those are placed by the lines' height.
 */
export function suggestFixes(lines: readonly Block[], keepLines = false): FormatFix[] {
  const blocks = [...lines];
  // Leading spaces count by the smallest step this note uses, a tab as one step.
  const steps = blocks.filter(plain).map((b) => /^ +/.exec(b.text.replace(SPACES, ' '))?.[0].length ?? 0).filter((n) => n > 0);
  const step = Math.max(2, Math.min(4, ...steps));
  const fixes = new Map<string, FormatFix>();
  const next: Change[] = blocks.map((b) => ({ type: b.type, text: b.text, indent: b.indent, checked: b.checked }));

  blocks.forEach((b, i) => {
    if (b.type === 'CODE' || b.type === 'IMAGE' || b.type === 'PAGE' || b.type === 'LINK' || b.type === 'DIVIDER') return;
    const raw = b.text.replace(INVISIBLE, '').replace(SPACES, ' ');
    const lead = plain(b) ? (/^[ \t]*/.exec(raw)?.[0] ?? '') : '';
    const depth = [...lead].reduce((n, c) => n + (c === '\t' ? step : 1), 0);
    const indent = Math.min(MAX_INDENT, b.indent + Math.floor(depth / step));
    // A list line can come in with its bullet typed again in front.
    const typed = plain(b) || (LISTS.includes(b.type) && b.childPageId === null) ? marked(tidy(raw)) : null;
    const to = typed && (plain(b) || LISTS.includes(typed.type)) ? typed : null;
    if (to) {
      const kind: FixKind = to.type === 'BULLET' ? 'bullet' : to.type === 'NUMBERED' ? 'numbered' : to.type === 'TODO' ? 'todo' : to.type === 'QUOTE' ? 'quote' : to.type === 'DIVIDER' ? 'divider' : 'heading';
      next[i] = { ...to, checked: to.type === 'TODO' && !plain(b) && b.type === 'TODO' ? to.checked || b.checked : to.checked, indent: HEADINGS.includes(to.type) || to.type === 'DIVIDER' ? 0 : indent };
      fixes.set(b.id, { kind, blockId: b.id, before: b.text, after: '', set: next[i] });
    } else if (tidy(raw) !== b.text || indent !== b.indent) {
      next[i] = { ...next[i]!, text: tidy(raw), indent };
      fixes.set(b.id, { kind: indent !== b.indent ? 'indent' : 'spacing', blockId: b.id, before: b.text, after: '', set: next[i] });
    }
  });

  // Headings sit at the left; a list line is at most one step deeper than the line above it.
  next.forEach((c, i) => {
    const prev = next[i - 1];
    const want = HEADINGS.includes(c.type) ? 0 : LISTS.includes(c.type) ? Math.min(c.indent, prev && LISTS.includes(prev.type) ? prev.indent + 1 : 0) : c.indent;
    if (want === c.indent) return;
    const b = blocks[i]!;
    next[i] = { ...c, indent: want };
    const had = fixes.get(b.id);
    fixes.set(b.id, { ...(had ?? { kind: 'indent', blockId: b.id, before: b.text, after: '' }), set: next[i] });
  });

  if (!keepLines) {
    // A line that stops mid-sentence and one that goes on in lower case were one line before a wrap broke it.
    for (let i = 0; i + 1 < blocks.length; i++) {
      const [a, b] = [blocks[i]!, blocks[i + 1]!];
      const [ca, cb] = [next[i]!, next[i + 1]!];
      if (!plain(a) || !plain(b) || ca.type !== 'PARAGRAPH' || cb.type !== 'PARAGRAPH' || ca.indent !== cb.indent || fixes.has(b.id)) continue;
      if (ca.text.length < 20 || /[.!?:;"”'’)\]…]$/.test(ca.text) || !/^\p{Ll}/u.test(cb.text)) continue;
      next[i] = { ...ca, text: `${ca.text} ${cb.text}` };
      const had = fixes.get(a.id);
      fixes.set(a.id, { ...(had ?? { blockId: a.id, before: a.text, after: '' }), kind: 'join', before: `${had?.before ?? a.text}⏎${b.text}`, set: next[i], remove: [...(had?.remove ?? []), b.id] });
      fixes.delete(b.id);
      blocks.splice(i + 1, 1);
      next.splice(i + 1, 1);
      i--;
    }
    // Blank lines after a blank line, and at the end.
    const blank = (i: number) => plain(blocks[i]!) && next[i]!.type === 'PARAGRAPH' && next[i]!.text === '' && !fixes.has(blocks[i]!.id);
    let i = 0;
    while (i < blocks.length) {
      if (!blank(i)) {
        i++;
        continue;
      }
      let end = i + 1;
      while (end < blocks.length && blank(end)) end++;
      const last = end === blocks.length && i > 0;
      const extra = blocks.slice(last ? i : i + 1, end).map((b) => b.id);
      if (extra.length > 0) fixes.set(extra[0]!, { kind: 'blank', blockId: extra[0]!, before: `${extra.length} blank line${extra.length === 1 ? '' : 's'}`, after: '', remove: extra });
      i = end;
    }
  }

  const at = new Map(lines.map((b, i) => [b.id, i]));
  return [...fixes.values()].sort((a, b) => at.get(a.blockId)! - at.get(b.blockId)!).map((f) => ({ ...f, after: f.kind === 'blank' ? '' : f.set ? shown(f.set.type, f.set.text, f.set.indent, f.set.checked) : '' }));
}

/** A note's lines and whether lines must stay where they are, from the database. */
export async function readForFixes(store: Store, pageId: string): Promise<{ blocks: Block[]; keepLines: boolean }> {
  const [blocks, ink, items] = await Promise.all([readBlocks(store.db, pageId), readPart(store.db, pageId, 'ink'), readPart(store.db, pageId, 'items')]);
  // Ink or items this app can't read still count.
  return { blocks, keepLines: decodeInk(ink)?.length !== 0 || decodeItems(items)?.length !== 0 };
}

const setBlock = (id: string, c: Change): SqlStatement => ({ sql: 'UPDATE blocks SET type = ?, text = ?, indent = ?, checked = ? WHERE id = ?', params: [c.type, c.text, c.indent, c.checked ? 1 : 0, id] });

/**
 * Applies the fixes to their notes in one write, which an open note reads. Resolves to a function that puts the lines back
 * as they were.
 */
export async function applyFixes(store: Store, notes: readonly { pageId: string; blocks: readonly Block[]; fixes: readonly FormatFix[] }[]): Promise<() => Promise<void>> {
  const now = Date.now();
  const touched = notes.filter((n) => n.fixes.length > 0);
  const out: SqlStatement[] = [];
  const back: SqlStatement[] = [];
  for (const { pageId, blocks, fixes } of touched) {
    const byId = new Map(blocks.map((b) => [b.id, b]));
    for (const f of fixes) {
      const was = byId.get(f.blockId);
      if (f.set && was) {
        out.push(setBlock(f.blockId, f.set));
        back.push(setBlock(was.id, was));
      }
      for (const id of f.remove ?? []) {
        const gone = byId.get(id);
        if (!gone) continue;
        out.push({ sql: 'DELETE FROM blocks WHERE id = ?', params: [id] });
        back.push(insert('blocks', { ...gone, checked: gone.checked ? 1 : 0 }));
      }
    }
    out.push(update('pages', pageId, { updatedAt: now }));
  }
  const pages = touched.map((n) => n.pageId);
  await store.merge(out, pages);
  return () => store.merge(back, pages);
}
