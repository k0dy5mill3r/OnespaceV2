import { decodeEntities } from '../import/html';
import type { BlockType } from '../model';
import { isListType } from './content';

/** Turns pasted content into blocks, so headings, lists and line breaks survive. Matches the Kotlin app's PasteParser. */

export interface PastedBlock {
  type: BlockType;
  text: string;
  indent: number;
  checked: boolean;
}
const pasted = (type: BlockType, text: string, indent = 0, checked = false): PastedBlock => ({ type, text, indent, checked });

export function parsePaste(plain: string, html: string): PastedBlock[] {
  const rich = html.trim() ? fromHtml(html) : [];
  // Only trust the formatted copy when it holds the same words as the plain one.
  return rich.length > 0 && sameWords(rich.map((b) => b.text).join(' '), withoutAddresses(plain)) ? rich : fromPlain(plain);
}

/** Markdown links and bare addresses, which the formatted copy keeps out of sight. */
const withoutAddresses = (plain: string) => plain.replace(/\]\([^)\s]*\)/g, ']').replace(/https?:\/\/\S+/g, ' ');

/**
 * Markdown's inline marks, as AI chats copy them: notes have no bold or italic, and no links inside a line, so **bold**,
 * *italic*, `code` and [text](address) keep only their words, as a formatted copy would.
 */
export const unmark = (s: string): string =>
  s
    .replace(/\[([^\]]+)\]\((?:https?:|mailto:|www\.)[^)\s]*\)/g, '$1')
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '$2')
    .replace(/(?<![\w*])\*(?=[^\s*])([^*\n]+?)(?<=[^\s*])\*(?![\w*])/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1');

// ---------- Plain text

const BULLET = /^([•●○◦▪▫■□‣⁃∙·\-*+–—])\s+/;
const NUMBER = /^\d{1,3}[.)]\s+/;
const TODO = /^(?:[-*]\s+)?(\[( |x|X)?]|☐|☑|☒|✓|✔)\s+/;
const HEADING = /^(#{1,6})\s+/;

export function fromPlain(text: string): PastedBlock[] {
  const blocks: PastedBlock[] = [];
  const gapAfter: boolean[] = [];
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (!line.trim()) {
      if (gapAfter.length > 0) gapAfter[gapAfter.length - 1] = true;
      continue;
    }
    const width = [.../^[ \t ]*/.exec(line)![0]].reduce((n, c) => n + (c === '\t' ? 4 : 1), 0);
    blocks.push(lineBlock(line.trim(), Math.min(4, Math.floor(width / 2))));
    gapAfter.push(false);
  }
  // Plain text loses heading styles: a short line above a list, or a very short one set off by a gap, is a small heading.
  return blocks.map((b, i) => {
    const next = blocks[i + 1];
    if (!next || b.type !== 'PARAGRAPH' || !looksLikeTitle(b.text)) return b;
    const setOff = (gapAfter[i] || gapAfter[i - 1]) && b.text.split(' ').length <= 5 && !b.text.includes(',');
    return isListType(next.type) || (setOff && next.text.length > b.text.length) ? { ...b, type: 'H3' } : b;
  });
}

function lineBlock(line: string, indent = 0): PastedBlock {
  let m: RegExpExecArray | null;
  const rest = () => unmark(line.slice(m![0].length).trim());
  if ((m = HEADING.exec(line))) return pasted(m[1]!.length === 1 ? 'H1' : m[1]!.length === 2 ? 'H2' : 'H3', rest());
  if ((m = TODO.exec(line))) return pasted('TODO', rest(), indent, /[x☑☒✓✔]/i.test(m[1]!));
  if ((m = BULLET.exec(line))) return pasted('BULLET', rest(), indent);
  if ((m = NUMBER.exec(line))) return pasted('NUMBERED', rest(), indent);
  if (line.startsWith('> ')) return pasted('QUOTE', unmark(line.slice(2).trim()));
  // A short line that's all bold is a heading, as in a formatted copy.
  const bold = /^(\*\*|__)(.+)\1$/.exec(line);
  return bold && looksLikeTitle(bold[2]!) ? pasted('H3', unmark(bold[2]!)) : pasted('PARAGRAPH', unmark(line));
}

const looksLikeTitle = (s: string) => s.length >= 2 && s.length <= 70 && !/[.,;!?]$/.test(s) && s.split(' ').length <= 10;

// ---------- HTML

const TOKEN = /<!--.*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|([^<]+)/gs;
const SKIP = new Set(['head', 'style', 'script', 'title', 'meta', 'xml']);
const BLOCKS = new Set(['p', 'div', 'blockquote', 'pre', 'tr', 'section', 'article', 'header', 'footer', 'dt', 'dd', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const EMPTY = new Set(['br', 'hr', 'input', 'img', 'link']);
const HEADINGS: Record<string, BlockType> = { h1: 'H1', h2: 'H2', h3: 'H3', h4: 'H3', h5: 'H3', h6: 'H3' };

export function fromHtml(html: string): PastedBlock[] {
  const out: PastedBlock[] = [];
  const lists: string[] = [];
  const open: { tag: string; bold: boolean }[] = [];
  let skipping = 0;
  let type: BlockType = 'PARAGRAPH';
  let indent = 0;
  let checked: boolean | null = null;
  let text = '';
  let boldChars = 0;
  let pre = false;

  const inside = (tag: string) => open.some((o) => o.tag === tag);
  const outer = (): BlockType => (inside('blockquote') ? 'QUOTE' : 'PARAGRAPH');
  const flush = () => {
    const t = pre ? text.replace(/^\n+|\n+$/g, '') : text.replace(/\s+/g, ' ').trim();
    if (t) {
      let b = checked !== null ? pasted('TODO', t, indent, checked) : type === 'PARAGRAPH' ? lineBlock(t, indent) : pasted(type, t, isListType(type) ? indent : 0);
      // A short paragraph that's all bold is a heading written by hand.
      if (b.type === 'PARAGRAPH' && boldChars >= t.replace(/\s/g, '').length && looksLikeTitle(t)) b = { ...b, type: 'H3' };
      out.push(b);
    }
    text = '';
    boldChars = 0;
    checked = null;
  };
  const start = (next: BlockType, level = 0) => {
    flush();
    type = next;
    indent = level;
  };

  for (const m of html.matchAll(TOKEN)) {
    if (m[0].startsWith('<!--')) continue;
    const closing = m[1] === '/';
    const tag = (m[2] ?? '').toLowerCase();
    const attrs = (m[3] ?? '').toLowerCase();
    const selfClosed = attrs.trimEnd().endsWith('/');
    if (SKIP.has(tag)) {
      // <meta> has no end tag, so it can't start something to skip.
      if (!selfClosed && tag !== 'meta') skipping = Math.max(0, skipping + (closing ? -1 : 1));
      continue;
    }
    if (skipping > 0) continue;
    if (!tag) {
      const s = decodeEntities(m[4] ?? '');
      text += s;
      if (open.some((o) => o.bold)) boldChars += s.replace(/\s/g, '').length;
      continue;
    }
    if (!closing) {
      if (tag === 'br') {
        if (pre) text += '\n';
        else {
          flush();
          if (type !== 'BULLET' && type !== 'NUMBERED') type = outer();
        }
      } else if (tag === 'hr') {
        flush();
        out.push(pasted('DIVIDER', ''));
        type = 'PARAGRAPH';
      } else if (tag === 'ul' || tag === 'ol') {
        flush();
        lists.push(tag);
      } else if (tag === 'li') start(lists.at(-1) === 'ol' ? 'NUMBERED' : 'BULLET', Math.min(4, Math.max(0, lists.length - 1)));
      else if (HEADINGS[tag]) start(HEADINGS[tag]);
      else if (tag === 'blockquote') start('QUOTE');
      else if (tag === 'pre') {
        start('CODE');
        pre = true;
      } else if (tag === 'input') {
        if (attrs.includes('checkbox')) checked = attrs.replace('checkbox', '').includes('checked');
      } else if (tag === 'td' || tag === 'th') {
        if (text) text += '  ';
      } else if (BLOCKS.has(tag) && !pre) {
        // A paragraph inside a list item continues that item.
        if ((type === 'BULLET' || type === 'NUMBERED') && inside('li')) flush();
        else start(outer());
      }
      if (!EMPTY.has(tag) && !selfClosed) open.push({ tag, bold: tag === 'b' || tag === 'strong' ? !/font-weight\s*:\s*normal/.test(attrs) : /font-weight\s*:\s*(bold|[6-9]00)/.test(attrs) });
      continue;
    }
    const at = open.findLastIndex((o) => o.tag === tag);
    if (at >= 0) open.length = at;
    if (tag === 'ul' || tag === 'ol' || tag === 'li') {
      flush();
      if (tag !== 'li') lists.pop();
      if (lists.length === 0) type = 'PARAGRAPH';
    } else if (tag === 'pre') {
      flush();
      pre = false;
      type = 'PARAGRAPH';
    } else if (BLOCKS.has(tag) && !pre) {
      flush();
      if (!inside('li')) type = outer();
    }
  }
  flush();
  return out;
}

const wordsIn = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

function sameWords(rich: string, plain: string): boolean {
  const a = wordsIn(rich);
  const b = wordsIn(plain);
  const known = new Set(a);
  const unique = [...new Set(b)];
  // Small differences, such as a bullet the plain copy spells out, are fine.
  return b.length > 0 && unique.filter((w) => known.has(w)).length >= unique.length * 0.9 && a.length <= b.length * 1.3 + 3;
}
