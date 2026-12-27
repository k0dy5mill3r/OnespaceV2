import { memo, useId, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import type { Block, Page } from '../../data/model';
import { isToggle, LINK_PENDING, NOTE_IMAGES, styleOf, type BlockStyle } from '../../data/notes/content';
import { isTextual, MAX_INDENT, type NoteEditor } from '../../data/notes/editor';
import { picturesFromHtml } from '../../data/notes/pictureClipboard';
import { titleOf } from '../../data/pages';
import { Picture, viewPicture } from '../pictures';
import { hrefFor } from '../router';
import { contextMenu, menuButton, openMenu, type MenuEntry } from '../ui/host';
import { Icon } from '../ui/Icon';
import { BLOCK_OPTIONS, boxClass, Break, LinkText, Marker, rowPadding, TEXT_OPTIONS, textClass } from './blockStyles';
import { PageTile } from './pickers';

export interface BlockActions {
  /** Puts a new thing after a block, asking for a picture or address when it needs one. */
  insert: (afterId: string | null, type: BlockStyle) => void;
  /** Whether pages can go inside this one. */
  nests: boolean;
  fold: (block: Block) => void;
  trashPage: (page: Page) => void;
  focused: (id: string) => void;
  /** Moves the cursor where the editor wants it now. */
  applyFocus: () => void;
  pastePictures: (afterId: string, files: File[]) => void;
  letFloat: (block: Block) => void;
  /** Several pictures at once: the ones picked (ids), toggling, copy, paste and delete. */
  picked: () => readonly string[];
  togglePicture: (id: string) => void;
  clearPictures: () => void;
  copyPictures: (block: Block) => void;
  deletePictures: () => void;
  paste: (afterId: string | null) => void;
  pasteFiles: (afterId: string, files: readonly string[]) => void;
}

/** The insert menu can open below the edge of the screen. */
const bringIntoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest' });

/** Choices beside each other in the insert menu. */
const COLUMNS = 3;

const PLACEHOLDERS: Partial<Record<BlockStyle, string>> = {
  TOGGLE: 'Toggle',
  H1: 'Heading 1', H2: 'Heading 2', H3: 'Heading 3', TODO: 'Something to do', BULLET: 'List item', NUMBERED: 'List item',
  QUOTE: 'Words worth quoting', CALLOUT: 'Something worth noticing', CODE: 'Code',
};

export function blockMenu(editor: NoteEditor, b: Block, actions: BlockActions, child?: Page): MenuEntry[] {
  const { blocks } = editor.get();
  const index = blocks.findIndex((o) => o.id === b.id);
  const textual = isTextual(b);
  const picked = actions.picked();
  const mine = b.type === 'IMAGE' && picked.includes(b.id);
  const count = mine ? picked.length : 1;
  return [
    b.type === 'IMAGE' && { label: mine ? 'Deselect picture' : 'Select picture', icon: 'check', hint: 'Ctrl click', onSelect: () => actions.togglePicture(b.id) },
    b.type === 'IMAGE' && { label: count > 1 ? `Copy images (${count})` : 'Copy picture', icon: 'copy', hint: 'Ctrl C', onSelect: () => actions.copyPictures(b) },
    { label: 'Paste', icon: 'down', hint: 'Ctrl V', onSelect: () => actions.paste(b.id) },
    '-',
    b.type === 'IMAGE' && { label: 'Open picture', icon: 'open', onSelect: () => viewPicture(`${NOTE_IMAGES}/${b.text}`) },
    b.type === 'IMAGE' && { label: 'Let it float', icon: 'move', onSelect: () => actions.letFloat(b) },
    b.type === 'LINK' && { label: 'Show as text', icon: 'text', onSelect: () => editor.change(b.id, { type: 'PARAGRAPH' }) },
    ...(textual ? TEXT_OPTIONS.map((o): MenuEntry => ({ label: o.label, checked: o.type === styleOf(b), onSelect: () => editor.change(b.id, { type: o.type }) })) : []),
    textual && '-',
    textual && b.indent < MAX_INDENT && { label: 'Indent', icon: 'indent', hint: 'Tab', onSelect: () => editor.indent(b.id, 1) },
    textual && b.indent > 0 && { label: 'Outdent', icon: 'outdent', hint: 'Shift Tab', onSelect: () => editor.indent(b.id, -1) },
    index > 0 && { label: 'Move up', icon: 'up', hint: 'Alt ↑', onSelect: () => editor.move(b.id, -1) },
    index < blocks.length - 1 && { label: 'Move down', icon: 'arrowDown', hint: 'Alt ↓', onSelect: () => editor.move(b.id, 1) },
    '-',
    // The line stays, unseen, so a page that's restored is back in its place.
    child?.parentId === b.pageId
      ? { label: 'Move page to trash', icon: 'trash', danger: true, onSelect: () => actions.trashPage(child) }
      : mine && picked.length > 1
        ? { label: `Delete selected images (${picked.length})`, icon: 'trash', danger: true, hint: 'Delete', onSelect: actions.deletePictures }
        : { label: b.type === 'IMAGE' ? 'Delete picture' : 'Delete', icon: 'trash', danger: true, onSelect: () => editor.remove(b.id) },
  ];
}

interface Props {
  editor: NoteEditor;
  block: Block;
  number: number;
  /** The page a PAGE block links to. */
  child: Page | undefined;
  /** The only line of an empty note says how to start. */
  alone: boolean;
  /** Inside a closed toggle. It stays on the page, so its pictures have their size once it opens. */
  hidden?: boolean;
  /** One of the whole lines picked together, to delete or copy. */
  picked?: boolean;
  /** A picture chosen with Ctrl/Cmd+click, to copy or delete with the others. */
  pictureOn?: boolean;
  actions: BlockActions;
}

export const PageLink = ({ page }: { page: Page }) => (
  <a href={hrefFor('notes', page.id)} className="flex items-center gap-3 rounded-2xl bg-card px-2.5 py-2 hover:bg-card-hover">
    <PageTile page={page} size={34} />
    <span className="min-w-0 flex-1 truncate font-medium">{titleOf(page)}</span>
    <Icon name="right" size={18} className="text-on-surface-variant" />
  </a>
);

export const BlockRow = memo(function BlockRow({ editor, block: b, number, child, alone, hidden = false, picked = false, pictureOn = false, actions }: Props) {
  if (b.type === 'PAGE' && !child) return <div data-block={b.id} hidden={hidden} />;
  const menu = () => blockMenu(editor, b, actions, child);
  return (
    <div data-block={b.id} hidden={hidden} className={`group/block relative ${picked ? 'bg-primary/15' : ''}`} style={rowPadding(b)} onContextMenu={contextMenu(menu)}>
      <button
        type="button" tabIndex={-1} aria-label="Line actions" onClick={menuButton(menu)}
        className="absolute top-0 grid h-full max-h-9 w-5 place-items-center rounded-md text-on-surface-variant opacity-0 group-hover/block:opacity-60 hover:bg-card-hover hover:opacity-100 pointer-coarse:hidden"
        style={{ left: b.indent * 24 + 2 }}
      >
        <Icon name="grip" size={16} />
      </button>
      {b.type === 'DIVIDER' ? (
        <Break />
      ) : b.type === 'IMAGE' ? (
        <button
          type="button" aria-label="Picture" aria-pressed={pictureOn}
          onClick={(e) => {
            if (e.ctrlKey || e.metaKey) return actions.togglePicture(b.id);
            actions.clearPictures();
            openMenu({ x: e.clientX, y: e.clientY }, menu());
          }}
          className={`block max-w-full overflow-hidden rounded-2xl ${pictureOn ? 'outline-3 outline-offset-2 outline-primary' : ''}`}
        >
          <Picture path={`${NOTE_IMAGES}/${b.text}`} className="max-w-full" />
        </button>
      ) : b.type === 'LINK' ? (
        <LinkText block={b} onTitle={b.childPageId === LINK_PENDING ? (title) => editor.nameLink(b.id, title) : undefined} />
      ) : child ? (
        <PageLink page={child} />
      ) : (
        <div className={`flex ${boxClass(b.type)}`}>
          <Marker block={b} number={number} onCheck={() => editor.change(b.id, { checked: !b.checked })} onFold={() => actions.fold(b)} />
          <BlockText editor={editor} block={b} alone={alone} actions={actions} />
        </div>
      )}
    </div>
  );
});

function BlockText({ editor, block: b, alone, actions }: Pick<Props, 'editor' | 'block' | 'alone' | 'actions'>) {
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [choice, setChoice] = useState(0);
  const listId = useId();
  const query = focused && !dismissed && b.type !== 'CODE' && /^\/\S*$/.test(b.text) ? b.text.slice(1).toLowerCase() : null;
  const options = query === null ? [] : BLOCK_OPTIONS.filter((o) => (o.type !== 'PAGE' || actions.nests) && `${o.label} ${o.hint}`.toLowerCase().includes(query));
  const pick = (type: BlockStyle) => {
    editor.change(b.id, { text: '' });
    actions.insert(b.id, type);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    const field = event.currentTarget;
    const { key } = event;
    const handled = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLUMNS, ArrowDown: COLUMNS }[key];
    if (options.length > 0 && step) {
      handled();
      return setChoice((c) => (options[c + step] ? c + step : c));
    }
    if (options.length > 0 && (key === 'Enter' || key === 'Tab')) {
      handled();
      return pick(options[Math.min(choice, options.length - 1)]!.type);
    }
    if (key === 'Escape') {
      handled();
      return query === null ? field.blur() : setDismissed(true);
    }
    const { selectionStart: start, selectionEnd: end } = field;
    if (key === 'Backspace' && start === 0 && end === 0) {
      if (editor.backspace(b.id)) handled();
    } else if (key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) {
      handled();
      editor.indent(b.id, event.shiftKey ? -1 : 1);
    } else if (key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      handled();
      if (b.type === 'TODO') editor.change(b.id, { checked: !b.checked });
      else if (isToggle(b)) actions.fold(b);
    } else if ((key === 'ArrowUp' || key === 'ArrowDown') && event.altKey) {
      handled();
      editor.move(b.id, key === 'ArrowUp' ? -1 : 1);
    } else if ((key === 'ArrowUp' || key === 'ArrowDown') && !event.shiftKey && start === end) {
      const oneLine = field.clientHeight < parseFloat(getComputedStyle(field).lineHeight) * 1.5;
      const up = key === 'ArrowUp';
      if ((oneLine || start === (up ? 0 : b.text.length)) && editor.focusNext(b.id, up ? -1 : 1)) {
        handled();
        actions.applyFocus();
      }
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const { clipboardData: data, currentTarget: field } = event;
    const plain = data.getData('text/plain');
    const own = picturesFromHtml(data.getData('text/html'));
    if (own) {
      event.preventDefault();
      return actions.pasteFiles(b.id, own);
    }
    const pictures = [...data.files].filter((f) => f.type.startsWith('image/'));
    // Copying from a document often brings a picture of the text too. The text wins.
    if (pictures.length > 0 && !plain.trim()) {
      event.preventDefault();
      actions.pastePictures(b.id, pictures);
    } else if (editor.paste(b.id, field.selectionStart, field.selectionEnd, plain, data.getData('text/html'))) event.preventDefault();
  };

  const placeholder = PLACEHOLDERS[styleOf(b)] ?? (focused || alone ? 'Write, or type / to insert' : '');
  return (
    <div className="relative min-w-0 flex-1">
      <div className={`grow-text ${textClass(b)}`} data-text={b.text || placeholder}>
        <textarea
          rows={1} value={b.text} placeholder={placeholder} aria-label={BLOCK_OPTIONS.find((o) => o.type === styleOf(b))?.label} spellCheck={b.type !== 'CODE'} autoCapitalize="sentences"
          aria-autocomplete="list" aria-controls={query === null ? undefined : listId} aria-activedescendant={options[choice] && `${listId}-${choice}`} className="placeholder:text-current placeholder:opacity-35"
          onChange={(e) => {
            setDismissed(false);
            setChoice(0);
            editor.type(b.id, e.target.value, e.target.selectionStart);
          }}
          onKeyDown={onKeyDown} onPaste={onPaste} onBlur={() => setFocused(false)}
          onFocus={() => {
            setFocused(true);
            actions.focused(b.id);
          }}
        />
      </div>
      {query !== null && (
        <div id={listId} ref={bringIntoView} role="listbox" aria-label="Insert" className="scroll absolute top-full left-0 z-30 mt-1 grid max-h-80 w-[300px] max-w-[calc(100vw-4rem)] grid-cols-3 gap-1 rounded-card bg-raised p-2 shadow-float" onMouseDown={(e) => e.preventDefault()}>
          <p role="presentation" className="col-span-3 px-2 pt-1 text-sm font-semibold text-on-surface-variant">{options.length === 0 ? `Nothing matches “${query}”` : 'Insert'}</p>
          {options.map((o, i) => (
            <button
              key={o.type} id={`${listId}-${i}`} type="button" role="option" aria-selected={i === choice} title={o.hint} tabIndex={-1} onPointerMove={() => setChoice(i)} onClick={() => pick(o.type)}
              ref={i === choice ? (el) => el?.scrollIntoView({ block: 'nearest' }) : null}
              className={`flex min-w-0 flex-col items-center gap-1 rounded-2xl px-1 py-2 ${i === choice ? 'bg-card-hover' : ''}`}
            >
              <span aria-hidden className="grid size-[42px] shrink-0 place-items-center rounded-[13px] bg-on-surface/12 text-[15px] font-bold">{o.icon ? <Icon name={o.icon} size={22} /> : o.badge}</span>
              <span className="max-w-full truncate text-xs font-semibold">{o.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
