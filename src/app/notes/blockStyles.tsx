import { useEffect, useRef, useState } from 'react';
import type { Block, BlockType } from '../../data/model';
import { numberAt } from '../../data/notes/editor';
import { isClosed, isToggle, linkTitle as savedLinkTitle, NOTE_IMAGES, readBlocks, type BlockStyle } from '../../data/notes/content';
import { lookUpTitle, titleFromUrl } from '../../data/notes/links';
import { titleOf } from '../../data/pages';
import { Picture } from '../pictures';
import { useData, useSession } from '../session';
import { report } from '../ui/host';
import { Icon, type IconName } from '../ui/Icon';

export interface BlockOption {
  type: BlockStyle;
  label: string;
  hint: string;
  icon?: IconName;
  badge?: string;
}

export const BLOCK_OPTIONS: BlockOption[] = [
  { type: 'PARAGRAPH', label: 'Text', hint: 'Plain writing', badge: 'Aa' },
  { type: 'H1', label: 'Heading 1', hint: 'Big section heading', badge: 'H1' },
  { type: 'H2', label: 'Heading 2', hint: 'Medium heading', badge: 'H2' },
  { type: 'H3', label: 'Heading 3', hint: 'Small heading', badge: 'H3' },
  { type: 'TODO', label: 'To-do', hint: 'A checklist, to track tasks', icon: 'todo' },
  { type: 'BULLET', label: 'Bullets', hint: 'A bulleted list', icon: 'bullets' },
  { type: 'NUMBERED', label: 'Numbers', hint: 'A numbered list', badge: '1.' },
  { type: 'TOGGLE', label: 'Toggle', hint: 'Lines that fold away. Collapsible list', icon: 'right' },
  { type: 'QUOTE', label: 'Quote', hint: 'Capture a quote', badge: '“' },
  { type: 'CALLOUT', label: 'Callout', hint: 'Make it stand out', icon: 'bulb' },
  { type: 'CODE', label: 'Code', hint: 'Monospaced snippet', badge: '{ }' },
  { type: 'DIVIDER', label: 'Break', hint: 'A divider between sections', icon: 'more' },
  { type: 'IMAGE', label: 'Picture', hint: 'A photo in line with your text', icon: 'photo' },
  { type: 'LINK', label: 'Link', hint: 'A web page, by its title', icon: 'link' },
  { type: 'PAGE', label: 'Page', hint: 'A sub-page inside this one', icon: 'note' },
];
/** Styles a line of text can have. */
export const TEXT_OPTIONS = BLOCK_OPTIONS.slice(0, 11);

/** Sizes match the Kotlin app's, since handwriting sits beside the text. */
const TEXT: Partial<Record<BlockType, string>> = {
  H1: 'text-[28px] leading-9 font-semibold tracking-tight',
  H2: 'text-2xl leading-8 font-semibold tracking-tight',
  H3: 'text-[22px] leading-7 font-semibold',
  QUOTE: 'font-serif text-[19px] leading-7 italic',
  CODE: 'font-mono text-sm leading-[22px] [tab-size:2]',
};
export const textClass = (b: Pick<Block, 'type' | 'checked'>): string => `${TEXT[b.type] ?? 'text-base leading-6'} ${b.type === 'TODO' && b.checked ? 'line-through opacity-50' : ''}`;

const TOP: Partial<Record<BlockType, number>> = { H1: 20, H2: 14, H3: 10, CALLOUT: 6, CODE: 6, QUOTE: 6, IMAGE: 6, LINK: 6 };
export const rowPadding = (b: Block) => ({ paddingTop: TOP[b.type] ?? 2, paddingBottom: b.type === 'IMAGE' || b.type === 'LINK' ? 6 : 2, paddingLeft: 24 + b.indent * 24, paddingRight: 20 });

export const boxClass = (type: BlockType): string =>
  type === 'CALLOUT' ? 'rounded-2xl bg-on-surface/8 py-3 pr-3 pl-4 shadow-[inset_4px_0_0_var(--color-on-surface)]' : type === 'CODE' ? 'rounded-[14px] bg-[#1e1c27] p-3.5 text-[#e9e6f2]' : '';

/** What stands before the text: a bullet, a number, a check. */
export function Marker({ block: b, number, onCheck, onFold }: { block: Block; number: number; onCheck?: () => void; onFold?: () => void }) {
  if (isToggle(b)) {
    const closed = isClosed(b) && onFold !== undefined;
    return (
      <button type="button" aria-expanded={!closed} aria-label={`${closed ? 'Open' : 'Close'} ${b.text || 'toggle'}`} disabled={!onFold} onClick={onFold} className="relative mr-0.5 -ml-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-md after:absolute after:-inset-2 enabled:hover:bg-card-hover">
        <Icon name="right" size={18} className={`transition-transform ${closed ? '' : 'rotate-90'}`} />
      </button>
    );
  }
  switch (b.type) {
    case 'H1':
      return <span aria-hidden className="mt-1.5 mr-3 h-6 w-[5px] shrink-0 rounded-full bg-on-surface/30" />;
    case 'BULLET':
      return <span aria-hidden className={`mt-[9px] mr-[13px] ml-1 size-[7px] shrink-0 rounded-full ${b.indent % 2 === 0 ? 'bg-on-surface' : 'border-[1.6px] border-on-surface'}`} />;
    case 'NUMBERED':
      return <span className="min-w-6 shrink-0 pr-1.5 text-base leading-6 font-semibold">{number}</span>;
    case 'TODO':
      return (
        <button
          type="button" role="checkbox" aria-checked={b.checked} aria-label={b.text || 'To-do'} disabled={!onCheck} onClick={onCheck}
          className={`mt-[1.5px] mr-2.5 grid size-[21px] shrink-0 place-items-center rounded-full border-[1.8px] ${b.checked ? 'border-on-surface bg-on-surface text-surface' : 'border-on-surface-variant'}`}
        >
          {b.checked && <Icon name="check" size={14} />}
        </button>
      );
    case 'QUOTE':
      return <span aria-hidden className="-mt-1 mr-2.5 h-7 w-6 shrink-0 font-serif text-[44px] leading-[44px] font-bold">“</span>;
    case 'CALLOUT':
      return <Icon name="bulb" className="mt-0.5 mr-2.5" />;
    default:
      return null;
  }
}

export const Break = () => (
  <span role="separator" className="flex justify-center gap-3 py-4">
    {[0, 1, 2].map((i) => (
      <span key={i} className="size-1.5 rounded-full bg-on-surface/70" />
    ))}
  </span>
);

/**
 * A link as OneNote shows one: its page's title, blue and underlined, in the text. While the title is unknown it shows
 * words from the address and asks the page; `onTitle` keeps what it finds (only for a link pasted to wait for it).
 */
export function LinkText({ block, onTitle }: { block: Block; onTitle?: (title: string) => void }) {
  const { platform } = useSession();
  const url = block.text;
  const saved = savedLinkTitle(block);
  const [found, setFound] = useState<{ url: string; title: string } | null>(null);
  const keep = useRef(onTitle);
  keep.current = onTitle;
  useEffect(() => {
    if (saved) return;
    let current = true;
    void lookUpTitle((u) => platform.webPage(u), url).then((title) => {
      if (!current || !title) return;
      setFound({ url, title });
      keep.current?.(title);
    });
    return () => {
      current = false;
    };
  }, [platform, url, saved]);
  const title = saved ?? (found?.url === url ? found.title : null) ?? titleFromUrl(url);
  return (
    <a
      href={url} target="_blank" rel="noopener noreferrer" title={url}
      onClick={(e) => {
        e.preventDefault();
        void platform.openUrl(url).catch(report);
      }}
      className="text-primary underline decoration-1 underline-offset-2 [overflow-wrap:anywhere] hover:decoration-2"
    >
      {title}
    </a>
  );
}

/** A note's writing, to read beside something else. */
export function NotePreview({ pageId }: { pageId: string }) {
  const { store } = useSession();
  const { pages } = useData();
  const page = pages.find((p) => p.id === pageId);
  const [content, setContent] = useState<{ blocks: Block[]; hasInk: boolean } | null>(null);
  const changed = page?.updatedAt;
  useEffect(() => {
    let current = true;
    void (async () => {
      const blocks = await readBlocks(store.db, pageId);
      const [row] = await store.db.query<{ length: number }>('SELECT length(ink) + length(items) AS length FROM pages WHERE id = ?', [pageId]);
      if (current) setContent({ blocks, hasInk: (row?.length ?? 0) > 0 });
    })().catch(report);
    return () => {
      current = false;
    };
  }, [store, pageId, changed]);
  if (!content) return null;
  const { blocks, hasInk } = content;
  const empty = blocks.every((b) => b.type === 'PARAGRAPH' && !b.text.trim());
  return (
    <div className="-mx-5 select-text [zoom:0.9]">
      {blocks.map((b, i) => (
        <div key={b.id} style={rowPadding(b)}>
          {b.type === 'DIVIDER' ? (
            <Break />
          ) : b.type === 'IMAGE' ? (
            <Picture path={`${NOTE_IMAGES}/${b.text}`} className="max-w-full rounded-2xl" />
          ) : b.type === 'LINK' ? (
            <LinkText block={b} />
          ) : b.type === 'PAGE' ? (
            <span className="font-medium">{pages.filter((p) => p.id === b.childPageId).map(titleOf)}</span>
          ) : (
            <div className={`flex ${boxClass(b.type)}`}>
              <Marker block={b} number={b.type === 'NUMBERED' ? numberAt(blocks, i) : 0} />
              <p className={`min-h-6 min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere] ${textClass(b)}`}>{b.text}</p>
            </div>
          )}
        </div>
      ))}
      {empty && !hasInk && <p className="px-6 text-on-surface-variant">This note is empty.</p>}
      {hasInk && <p className="px-6 pt-3 text-on-surface-variant">Open the note to see its handwriting and floating pictures.</p>}
    </div>
  );
}
