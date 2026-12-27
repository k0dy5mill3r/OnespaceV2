import type { BlockType } from '../model';
import { mdBlock, type MdBlock } from './markdown';
import { sanitizeHtml } from './sanitize';

const TAG = /<(\/?)([a-zA-Z0-9:-]+)([^>]*)>|<!--.*?-->|<!\[CDATA\[|]]>|<\?[^>]*\?>|<!DOCTYPE[^>]*>/gs;
const HEADINGS: Record<string, BlockType> = { h1: 'H1', h2: 'H2', h3: 'H3', h4: 'H3', h5: 'H3', h6: 'H3' };
const MARKS: Record<string, string> = { b: '**', strong: '**', i: '*', em: '*', s: '~~', strike: '~~', del: '~~' };

/** Turns simple note HTML (Evernote, Google Keep, saved pages) into blocks, as the Kotlin app does. */
export function parseHtml(dirty: string): MdBlock[] {
  const html = sanitizeHtml(dirty);
  const out: MdBlock[] = [];
  const lists: string[] = [];
  let text = '';
  let type: BlockType = 'PARAGRAPH';
  let checked = false;
  let pre = false;
  let hidden = 0; // inside <title>, <style> or <script>

  const append = (raw: string) => {
    if (hidden === 0) text += pre ? raw : raw.replace(/\s+/g, ' ');
  };
  const flush = () => {
    const decoded = decodeEntities(text);
    const t = pre
      ? decoded.replace(/^[\n\r ]+|[\n\r ]+$/g, '')
      : decoded.replace(/[ \t\v\f\r ]+/g, ' ').split('\n').map((l) => l.trim()).join('\n').replace(/^[\n ]+|[\n ]+$/g, '');
    if (t) out.push(mdBlock(type, t, { checked, indent: Math.min(4, Math.max(0, lists.length - 1)) }));
    text = '';
    type = 'PARAGRAPH';
    checked = false;
  };

  let pos = 0;
  for (const m of html.matchAll(TAG)) {
    append(html.slice(pos, m.index));
    pos = m.index + m[0].length;
    const close = m[1] === '/';
    const name = (m[2] ?? '').toLowerCase();
    const attrs = (m[3] ?? '').toLowerCase();
    const start = (next: BlockType) => {
      flush();
      if (!close) type = next;
    };
    // OneNote marks to-dos on any paragraph.
    const readTag = () => {
      const tag = /data-tag\s*=\s*"([^"]*)"/.exec(attrs)?.[1] ?? '';
      if (close || !tag.includes('to-do')) return;
      type = 'TODO';
      checked = tag.includes('to-do:completed');
    };
    if (Object.hasOwn(HEADINGS, name)) {
      start(HEADINGS[name]!);
      readTag();
    } else if (Object.hasOwn(MARKS, name)) {
      if (hidden === 0) text += MARKS[name];
    } else {
      switch (name) {
        case 'br':
          text += '\n';
          break;
        case 'p':
        case 'div':
          if (pre) break;
          if (close || text.trim()) flush();
          readTag();
          break;
        case 'ul':
        case 'ol':
          flush();
          if (close) lists.pop();
          else lists.push(name);
          break;
        case 'li':
          start(lists.at(-1) === 'ol' ? 'NUMBERED' : 'BULLET');
          if (!close && attrs.includes('checked') && !attrs.includes('data-checked="false"')) {
            type = 'TODO';
            checked = true;
          }
          readTag();
          break;
        case 'en-todo':
          if (close) break;
          type = 'TODO';
          checked = /checked\s*=\s*"true"/.test(attrs);
          break;
        case 'blockquote':
          start('QUOTE');
          break;
        case 'pre':
          start('CODE');
          pre = !close;
          break;
        case 'hr':
          flush();
          out.push(mdBlock('DIVIDER', ''));
          break;
        case 'input':
          if (!attrs.includes('checkbox')) break;
          type = 'TODO';
          checked = attrs.replace('checkbox', '').includes('checked');
          break;
        case 'code':
          if (!pre) text += '`';
          break;
        case 'td':
        case 'th':
          if (close) text += ' | ';
          break;
        case 'tr':
          if (close) text += '\n';
          break;
        case 'style':
        case 'script':
        case 'title':
          if (close) hidden = Math.max(0, hidden - 1);
          else if (!attrs.trimEnd().endsWith('/')) hidden++;
          break;
      }
    }
  }
  append(html.slice(pos));
  flush();
  // Stray CSS such as "@media …" isn't writing.
  return out.filter((b) => !(b.type === 'PARAGRAPH' && b.text.startsWith('@')));
}

const ENTITIES: Record<string, string> = {
  nbsp: ' ', lt: '<', gt: '>', quot: '"', apos: "'", amp: '&', bull: '•', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“',
};

export const decodeEntities = (s: string): string =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (!name.startsWith('#')) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name]! : whole;
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

export interface EnexNote {
  title: string;
  blocks: MdBlock[];
}

/** The notes in an Evernote .enex export. */
export const parseEnex = (xml: string): EnexNote[] =>
  [...xml.matchAll(/<note>(.*?)<\/note>/gs)].map(([, body = '']) => {
    const content = /<content>(.*?)<\/content>/s.exec(body)?.[1] ?? '';
    return {
      title: decodeEntities(/<title>(.*?)<\/title>/s.exec(body)?.[1] ?? '').trim() || 'Untitled',
      blocks: parseHtml(content.replace(/^.*?<!\[CDATA\[/s, '').replace(/]]>(?!.*]]>).*$/s, '')),
    };
  });
