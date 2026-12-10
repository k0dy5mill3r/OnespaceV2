import type { BlockType } from '../model';

/** Reads Markdown from Obsidian, Notion, Logseq, Bear, Joplin and Onespace itself, as the Kotlin app does. */

export interface MdBlock {
  type: BlockType;
  text: string;
  checked: boolean;
  indent: number;
  /** Set on a link to another note's file. */
  childRef: string | null;
}

export interface MdNote {
  blocks: MdBlock[];
  /** Paths of pictures, also in `blocks` when they stand on a line of their own. */
  images: string[];
  frontMatter: Record<string, string>;
}

export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'bmp'];
export const extensionOf = (path: string): string => /\.([^./]*)$/.exec(path)?.[1]?.toLowerCase() ?? '';

export const mdBlock = (type: BlockType, text: string, more: Partial<MdBlock> = {}): MdBlock => ({ type, text, checked: false, indent: 0, childRef: null, ...more });

const HEADING = /^(#{1,6})\s+(.*)$/;
const TODO = /^[-*+]\s+\[([ xX])]\s?(.*)$/;
const BULLET = /^[-*+]\s+(.*)$/;
const NUMBERED = /^\d+[.)]\s+(.*)$/;
const DIVIDER = /^(\*\s*){3,}$|^(-\s*){3,}$|^(_\s*){3,}$/;
const LINK_LINE = /^<?https?:\/\/[^\s<>]+>?$/i;
const CALLOUT = /^\[!(\w+)][+-]?\s*(.*)$/;
const IMAGE_ONLY = /^!\[([^\]]*)]\(([^)\s]+)(?:\s+"[^"]*")?\)$/;
const OBSIDIAN_IMAGE = /^!\[\[([^\]|]+)(?:\|[^\]]*)?]]$/;
const LINK_ONLY = /^\[([^\]]+)]\(([^)\s]+)\)$/;

/** Plain lines that only look like Markdown are written as "\# 1 priority" or "1\. not a list". */
const unescapeStart = (text: string): string =>
  text
    .split('\n')
    .map((line) => (/^\\[#\-*+>`~_[]/.test(line) ? line.slice(1) : /^\d+\\[.)]/.test(line) ? line.replace('\\', '') : line))
    .join('\n');

export function parseMarkdown(source: string): MdNote {
  let lines = source.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  const frontMatter: Record<string, string> = {};
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
    if (end > 0) {
      for (const l of lines.slice(1, end)) {
        const colon = l.indexOf(':');
        if (colon > 0) frontMatter[l.slice(0, colon).trim()] = l.slice(colon + 1).trim().replace(/^["']+|["']+$/g, '');
      }
      lines = lines.slice(end + 1);
    }
  }

  const blocks: MdBlock[] = [];
  const images: string[] = [];
  let paragraph: string[] = [];
  const add = (block: MdBlock) => {
    flush();
    blocks.push(block);
  };
  const flush = () => {
    if (paragraph.length > 0) blocks.push(mdBlock('PARAGRAPH', unescapeStart(paragraph.join('\n').trimEnd())));
    paragraph = [];
  };
  const addImage = (path: string) => {
    add(mdBlock('IMAGE', path));
    images.push(path);
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const line = raw.trimEnd();
    const trimmed = line.trimStart();
    const tabs = /^\t*/.exec(raw)![0].length;
    const level = Math.floor((tabs > 0 ? tabs * 2 : line.length - trimmed.length) / 2);
    const indent = Math.min(level, 4);
    let m: RegExpExecArray | null;
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      const fence = trimmed.slice(0, 3);
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i]!.trimStart().startsWith(fence); i++) code.push(lines[i]!);
      add(mdBlock('CODE', code.join('\n')));
    } else if (!trimmed) {
      flush();
    } else if (DIVIDER.test(trimmed)) {
      add(mdBlock('DIVIDER', ''));
    } else if (level === 0 && LINK_LINE.test(trimmed)) {
      add(mdBlock('LINK', trimmed.replace(/^<(.*)>$/, '$1')));
    } else if ((m = HEADING.exec(trimmed))) {
      add(mdBlock(m[1]!.length === 1 ? 'H1' : m[1]!.length === 2 ? 'H2' : 'H3', m[2]!.trim().replace(/#+$/, '').trim()));
    } else if ((m = TODO.exec(trimmed))) {
      add(mdBlock('TODO', m[2]!, { checked: m[1] !== ' ', indent }));
    } else if ((m = BULLET.exec(trimmed))) {
      add(mdBlock('BULLET', m[1]!, { indent }));
    } else if ((m = NUMBERED.exec(trimmed))) {
      add(mdBlock('NUMBERED', m[1]!, { indent }));
    } else if (trimmed.startsWith('>')) {
      const quote: string[] = [];
      for (; i < lines.length && lines[i]!.trimStart().startsWith('>'); i++) quote.push(unescapeStart(lines[i]!.trimStart().replace(/^> ?/, '').trimEnd()));
      i--;
      const callout = CALLOUT.exec(quote[0]!.trim());
      add(callout ? mdBlock('CALLOUT', [callout[2]!, ...quote.slice(1)].filter((l) => l.trim()).join('\n')) : mdBlock('QUOTE', quote.join('\n')));
    } else if ((m = IMAGE_ONLY.exec(trimmed))) {
      addImage(decodePath(m[2]!));
    } else if ((m = OBSIDIAN_IMAGE.exec(trimmed)) && IMAGE_EXTENSIONS.includes(extensionOf(m[1]!))) {
      addImage(m[1]!);
    } else if ((m = LINK_ONLY.exec(trimmed)) && m[2]!.split('#')[0]!.toLowerCase().endsWith('.md')) {
      // Notion and Onespace exports link sub-pages like this.
      add(mdBlock('PAGE', m[1]!, { childRef: decodePath(m[2]!.split('#')[0]!) }));
    } else {
      paragraph.push(line.trim());
    }
  }
  flush();
  return { blocks, images, frontMatter };
}

export function decodePath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** Percent-encodes what breaks a Markdown link, keeping slashes. */
export const encodePath = (path: string): string => path.replace(/[ ()#%]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** A file or folder name as a title, without the id Notion adds ("Trip plan 1a2b…"). */
export function cleanImportedTitle(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return (
    name
      .replace(/\.[^.]{0,5}$/, '')
      .replace(/\s+[0-9a-f]{32}$/, '')
      .replace(/\s+[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, '')
      .trim() || 'Untitled'
  );
}
