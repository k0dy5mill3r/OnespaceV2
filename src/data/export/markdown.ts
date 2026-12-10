import type { MdBlock } from '../import/markdown';
import { isListType } from '../notes/content';

/** Writes Markdown as the Kotlin app does. `parseMarkdown` reads back exactly what went in. */

const STARTS_LIKE_MARKUP = /^(#{1,6}(\s|$)|[-*+](\s|$)|>|\d+[.)](\s|$)|```|~~~|\[!|(\*\s*){3,}$|(-\s*){3,}$|(_\s*){3,}$)/;

/** Keeps a plain line that happens to start like Markdown ("# 1 priority", "- not a list") as plain text. */
export const escapeStart = (text: string): string =>
  text
    .split('\n')
    .map((line) => {
      const t = line.trimStart();
      if (!STARTS_LIKE_MARKUP.test(t)) return line;
      return /^\d/.test(t) ? t.replace(/^\d+/, '$&\\') : `\\${t}`;
    })
    .join('\n');

/** Lines inside one block stay separate lines in other apps: two spaces at the end are a line break. */
export const hardBreaks = (text: string): string => text.split('\n').join('  \n');

const quoted = (text: string): string =>
  escapeStart(text)
    .split('\n')
    .map((line, i, all) => (line.trim() ? `> ${line}${i < all.length - 1 ? '  ' : ''}` : '>'))
    .join('\n');

/** Percent-encodes the characters that break Markdown links, keeping slashes. */
export const encodeUrl = (path: string): string => path.replace(/[ ()#%]/g, (ch) => `%${ch.charCodeAt(0).toString(16)}`);

const yamlValue = (v: string) => (/[:#{}[\],&*!|>'"%@`]/.test(v) || !v.trim() ? `"${v.replaceAll('"', '\\"')}"` : v);

/** Windows can't hold files with these names, whatever their extension. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

/** A name that's safe for a file or folder on any system. */
export function safeFileName(title: string): string {
  const clean = title.replace(/[\\/:*?"<>|\p{Cc}]/gu, '-').trim().replace(/^\.+/, '');
  const name = [...clean].slice(0, 80).join('').replace(/[. ]+$/, '');
  return RESERVED.test(name) ? `${name}_` : name || 'Untitled';
}

function numberOf(blocks: readonly MdBlock[], index: number): number {
  let n = 1;
  for (let i = index - 1; i >= 0; i--) {
    if (blocks[i]!.indent > blocks[index]!.indent) continue;
    if (blocks[i]!.indent !== blocks[index]!.indent || blocks[i]!.type !== 'NUMBERED') break;
    n++;
  }
  return n;
}

function linesFor(blocks: readonly MdBlock[], index: number): string[] {
  const b = blocks[index]!;
  // A tab for each level nests lists under both "-" and "1." in every Markdown app.
  const pad = '\t'.repeat(b.indent);
  switch (b.type) {
    case 'H1':
      return [`# ${b.text}`];
    case 'H2':
      return [`## ${b.text}`];
    case 'H3':
      return [`### ${b.text}`];
    case 'BULLET':
      return [`${pad}- ${hardBreaks(b.text)}`];
    case 'NUMBERED':
      return [`${pad}${numberOf(blocks, index)}. ${hardBreaks(b.text)}`];
    case 'TODO':
      return [`${pad}- [${b.checked ? 'x' : ' '}] ${hardBreaks(b.text)}`];
    case 'QUOTE':
      return [quoted(b.text)];
    case 'CALLOUT':
      return ['> [!NOTE]', quoted(b.text)];
    case 'CODE': {
      const fence = b.text.includes('```') ? '~~~~' : '```';
      return [fence, b.text, fence];
    }
    case 'DIVIDER':
      return ['---'];
    case 'LINK':
      return [b.text];
    case 'IMAGE':
      return [`![](${encodeUrl(b.text)})`];
    case 'PAGE':
      return b.childRef ? [`[${b.text}](${encodeUrl(b.childRef)})`] : [];
    default:
      return [hardBreaks(escapeStart(b.text))];
  }
}

export function toMarkdown(blocks: readonly MdBlock[], frontMatter: Record<string, string> = {}, extra: readonly string[] = []): string {
  const out: string[] = [];
  const front = Object.entries(frontMatter);
  if (front.length > 0) out.push('---', ...front.map(([key, value]) => `${key}: ${yamlValue(value)}`), '---', '');
  blocks.forEach((b, i) => {
    // Lists stay tight. Everything else gets an empty line between blocks.
    if (i > 0 && !(isListType(b.type) && isListType(blocks[i - 1]!.type))) out.push('');
    out.push(...linesFor(blocks, i));
  });
  extra.forEach((e) => out.push('', e));
  return `${out.join('\n')}\n`;
}
