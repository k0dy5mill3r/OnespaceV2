import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { newId, type BlockType, type Page, type PaperStyle } from '../../data/model';
import { relativeTime, formatDate } from '../../data/dates';
import { hiddenIn, isClosed, LINK_PENDING, NOTE_IMAGES, spanOf, styleOf } from '../../data/notes/content';
import { isTextual, middleOf, numberAt, openNote, type NoteEditor } from '../../data/notes/editor';
import { boundsOf, HIGHLIGHTER_COLORS, HIGHLIGHTER_WIDTHS, INK_COLORS, inkBottom, inkColor, PEN_WIDTHS, type Stroke } from '../../data/notes/ink';
import type { NoteItem } from '../../data/notes/items';
import { normalizeUrl } from '../../data/notes/links';
import { pickedFiles, picturesAsHtml, picturesFromHtml, rememberedPictures, rememberPictures, toggled } from '../../data/notes/pictureClipboard';
import { createPage, editPage, isContainer, pageTree, titleOf } from '../../data/pages';
import { projectTitle } from '../../data/projects';
import { setFullNote, useDark, useFullNote, useLayout } from '../layout';
import { pickPictures, storePicture } from '../pictures';
import { go, hrefFor } from '../router';
import { keepPending, useAutoForm, useData, useNow, useSession } from '../session';
import { menuButton, openMenu, report, run, show, toast } from '../ui/host';
import { Icon } from '../ui/Icon';
import { Button, Dialog, IconButton } from '../ui/overlays';
import { Bar, pageAccent, TextInput } from '../ui/parts';
import { BlockRow, blockMenu, PageLink, type BlockActions } from './BlockRow';
import { BLOCK_OPTIONS, TEXT_OPTIONS } from './blockStyles';
import type { PenAction } from '../../platform';
import { DEFAULT_TOOLS, InkLayer, type ToolName, type Tools } from './ink';
import { itemMenu, NoteItems, pictureAt } from './NoteItems';
import { toTextDialog } from './ToText';
import { drawingOpened, noteMenu, opensDrawing, trash } from './pageMenus';
import { customizeLook } from './IconColor';
import { savePdf } from './pdf';
import { noteZoom, onNoteZoom, stepNoteZoom, watchZoom } from './zoom';
import { toMarkdown } from '../../data/export/markdown';

// Leaving a note saves it. Opening it again right away must wait for that.
let closing: Promise<unknown> = Promise.resolve();

function useNote(pageId: string): NoteEditor | null {
  const { store, platform } = useSession();
  const [editor, setEditor] = useState<NoteEditor | null>(null);
  useEffect(() => {
    let current = true;
    let close: (() => void) | null = null;
    closing
      .then(() => (current ? openNote(store, platform, pageId, report) : null))
      .then((opened) => {
        if (!opened || !current) return;
        const forget = keepPending(opened.flush);
        close = () => {
          closing = opened.close().catch(report).finally(forget);
        };
        setEditor(opened);
      })
      .catch(report);
    return () => {
      current = false;
      close?.();
    };
  }, [store, platform, pageId]);
  return editor;
}

/** In full screen the page reaches both edges of a tablet, to write on all of it; only wider windows keep a margin. */
const pageWidth = (full: boolean) => (full ? 1400 : 840);

/** A note, open for writing. Give it a key, so another note starts afresh. */
export function NoteView({ page }: { page: Page }) {
  const session = useSession();
  const { store } = session;
  const data = useData();
  const editor = useNote(page.id);
  const [value, set] = useAutoForm(page, (p) => editPage(store, p.id, { title: p.title }));
  const path = pageTree(data.pages).path(page.id).slice(0, -1);
  const project = data.projects.find((p) => p.id === page.projectId);
  const { size } = useLayout();
  const full = useFullNote();

  return (
    <>
      <Bar
        onBack={project ? () => go('projects', project.id) : () => go('notes', path.at(-1) && !isContainer(path.at(-1)!) ? page.parentId : null)}
        title={
          <nav aria-label="Where this note is" className="flex min-w-0 items-center gap-1 text-[15px] font-normal tracking-normal text-on-surface-variant">
            {project && (
              <a href={hrefFor('projects', project.id)} className="truncate rounded-md hover:text-on-surface">
                {projectTitle(project)}
              </a>
            )}
            {path.map((p, i) => (
              <span key={p.id} className="flex min-w-0 shrink items-center gap-1">
                {(i > 0 || project) && <span aria-hidden className="shrink-0">›</span>}
                <a href={hrefFor('notes', p.id)} title={`Open ${titleOf(p)}`} className="truncate rounded-md px-0.5 hover:bg-card-hover hover:text-on-surface">
                  {titleOf(p)}
                </a>
              </span>
            ))}
            {(path.length > 0 || project) && <span aria-hidden className="shrink-0">›</span>}
            <span aria-current="page" className="min-w-0 shrink-[2] truncate font-medium text-on-surface">{titleOf({ ...page, title: value.title })}</span>
          </nav>
        }
      >
        {!project && <IconButton icon="star" label={page.isFavorite ? 'Remove from favorites' : 'Add to favorites'} active={page.isFavorite} onClick={run(() => editPage(store, page.id, { isFavorite: !page.isFavorite }))} />}
        {size !== 'phone' && <IconButton icon={full ? 'shrink' : 'expand'} label={full ? 'Exit full screen' : 'Full screen'} active={full} onClick={() => setFullNote(!full)} />}
        <IconButton icon="more" label="Note actions" onClick={menuButton(() => noteMenu(session, page, () => savePdf(session, page)))} />
      </Bar>
      {editor && (
        <NotePage
          editor={editor} page={page}
          header={(toText) => (
            <Plate page={page}>
              <div className="grow-text flex-1 text-[40px] leading-[48px] font-bold tracking-tight max-md:text-[32px] max-md:leading-10" data-text={value.title || 'Untitled'}>
                <textarea
                  // oxlint-disable-next-line jsx-a11y/no-autofocus -- a new note, not a dialog
                  rows={1} aria-label="Title" placeholder="Untitled" value={value.title} autoFocus={!opensDrawing(page.id) && !page.title && page.updatedAt > Date.now() - 5000} className="placeholder:text-on-surface-variant/50"
                  onChange={(e) => set({ title: e.target.value.replaceAll('\n', ' ') })}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' && (e.key !== 'ArrowDown' || e.currentTarget.selectionStart < value.title.length)) return;
                    e.preventDefault();
                    toText();
                  }}
                />
              </div>
            </Plate>
          )}
        />
      )}
    </>
  );
}

/**
 * The top of a note, like a Notion page: a large icon on a line of its own, a big title, and when it was started and last edited.
 * Adding an icon and choosing the page's color sit above the title, shown on hover where there's a mouse.
 */
function Plate({ page, children }: { page: Page; children: ReactNode }) {
  const { pages } = useData();
  const now = useNow();
  const tint = pageAccent(page);
  const inside = pages.filter((p) => p.parentId === page.id && p.trashedAt === null).length;
  const quiet = 'flex min-h-8 items-center gap-1.5 rounded-md px-2 text-sm text-on-surface-variant hover:bg-card-hover hover:text-on-surface';
  return (
    <div className={`group/plate w-full px-5 pt-8 pb-4`}>
      {page.icon && (
        <button type="button" aria-label="Change icon & color" onClick={() => customizeLook(page)} className="-ml-1 grid size-[78px] place-items-center rounded-tile text-[64px] leading-none hover:bg-card-hover">
          {page.icon}
        </button>
      )}
      <div className="flex flex-wrap gap-1 py-1 pointer-fine:opacity-0 pointer-fine:group-hover/plate:opacity-100 pointer-fine:focus-within:opacity-100">
        {!page.icon && (
          <button type="button" onClick={() => customizeLook(page)} className={quiet}>
            <Icon name="star" size={16} />
            Add icon
          </button>
        )}
        <button type="button" onClick={() => customizeLook(page)} className={quiet}>
          <span aria-hidden className="size-3.5 rounded-full" style={{ background: tint }} />
          Color
        </button>
      </div>
      <div className="flex px-1">{children}</div>
      <p className="mt-1 truncate px-1 text-sm text-on-surface-variant">
        {[`Started ${formatDate(page.createdAt)}`, `edited ${relativeTime(page.updatedAt, now)}`, inside > 0 && `${inside} ${inside === 1 ? 'page' : 'pages'} inside`].filter(Boolean).join('  ·  ')}
      </p>
    </div>
  );
}

/** Ruled paper's red line, from the left edge of the page, and how far the writing moves over to leave a margin beside it. */
const RED_LINE = 48;
const MARGIN = 32;
/** Zoomed out, lines stay a pixel wide on the screen, or they'd vanish. */
const thick = (width: number) => `max(${width}px, ${width}px / var(--zoom))`;
const PAPER: Record<PaperStyle, CSSProperties> = {
  BLANK: {},
  // The lines are where the Kotlin app has them, so handwriting stays on them. The first would go through the first line of text, so paper covers it.
  RULED: {
    backgroundImage: `linear-gradient(var(--color-paper), var(--color-paper)), linear-gradient(var(--color-rule) ${thick(1)}, transparent 0)`,
    backgroundSize: '100% 40px, 100% 32px', backgroundPosition: '0 0, 0 24px', backgroundRepeat: 'no-repeat, repeat',
  },
  GRID: { backgroundImage: 'linear-gradient(var(--color-line) 1px, transparent 1px), linear-gradient(90deg, var(--color-line) 1px, transparent 1px)', backgroundSize: '24px 24px' },
  DOTS: { backgroundImage: 'radial-gradient(circle, var(--color-tile) 1.3px, transparent 1.6px)', backgroundSize: '24px 24px', backgroundPosition: '12px 12px' },
};

/** The part of a toolbar that scrolls sideways where it doesn't fit, or wraps where there may be no finger to slide it. Undo and Done stay put. */
const SLIDING = 'flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] md:flex-wrap md:overflow-visible';

/** Lines on the page, without those in closed toggles. */
const SHOWN = '[data-block]:not([hidden])';

/** A stored picture as a PNG, the one image kind every clipboard takes. Null when it can't be decoded. */
async function toPng(bytes: Uint8Array): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]));
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
    bitmap.close();
    return await new Promise((done) => canvas.toBlob(done, 'image/png'));
  } catch {
    return null;
  }
}

// Kept from note to note.
let lastTools = DEFAULT_TOOLS;
/** The tool used before this one, for the pen's double tap. */
let toolBefore: ToolName = 'ERASER';
const NO_STROKES: readonly Stroke[] = [];

function NotePage({ editor, page, header }: { editor: NoteEditor; page: Page; header: (toText: () => void) => ReactNode }) {
  const session = useSession();
  const { platform, settings, theme, store } = session;
  const { pages } = useData();
  const content = useSyncExternalStore(editor.subscribe, editor.get);
  const { blocks, strokes, items } = content;
  const dark = useDark(theme);
  const phone = useLayout().size === 'phone';
  const full = useFullNote();
  const scroller = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  /** Only to start with: from then on zooming sets it without drawing React again. */
  const [startZoom] = useState(noteZoom);
  useEffect(() => watchZoom({ scroller: scroller.current!, page: paper.current!, sheet: sheet.current! }), []);
  const list = useRef<HTMLDivElement>(null);
  const [drawing, setDrawing] = useState(() => opensDrawing(page.id));
  useEffect(drawingOpened, []);
  const [tools, setToolsState] = useState(lastTools);
  const [finger, setFinger] = useState(settings.get('finger_drawing') ?? true);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  /**
   * Whole lines picked, from one to another, to delete, cut or copy together: by Ctrl+A twice, or by dragging the mouse across lines.
   * Each line is its own text field, so the browser can't select across them.
   */
  const [lines, setLines] = useState<{ from: string; to: string } | null>(null);
  const setTools = (next: Tools) => {
    if (next.tool !== lastTools.tool) toolBefore = lastTools.tool;
    lastTools = next;
    if (next.tool !== 'LASSO') setSelected(new Set());
    setToolsState(next);
  };

  const applyFocus = useCallback(() => {
    const id = editor.wantsFocus();
    const field = id && sheet.current?.querySelector<HTMLTextAreaElement>(`[data-block="${CSS.escape(id)}"] textarea`);
    if (!field) return;
    const cursor = editor.takeFocus(id) ?? 0;
    field.focus();
    field.setSelectionRange(cursor, cursor);
  }, [editor]);

  // Handwriting follows the text, so lines are measured after every change and whenever the text reflows.
  const hasFree = (strokes?.length ?? 0) + (items?.length ?? 0) > 0;
  const measure = useCallback(() => {
    const tops = new Map<string, number>();
    sheet.current?.querySelectorAll<HTMLElement>(SHOWN).forEach((el) => tops.set(el.dataset.block!, el.offsetTop));
    editor.laidOut(tops);
  }, [editor]);
  useLayoutEffect(() => {
    applyFocus();
    if (hasFree) measure();
  }, [content, applyFocus, measure, hasFree]);
  useEffect(() => {
    if (!hasFree || !list.current) return;
    const observer = new ResizeObserver(measure);
    observer.observe(list.current);
    return () => observer.disconnect();
  }, [hasFree, measure]);

  const nests = page.projectId === null;
  /** Pictures picked with Ctrl/Cmd+click (block ids). The ref lets the stable `actions` read the current ones. */
  const [pics, setPicsState] = useState<string[]>([]);
  const picsRef = useRef<string[]>([]);
  const setPics = useCallback((next: string[]) => {
    picsRef.current = next;
    setPicsState(next);
  }, []);
  const actions = useMemo<BlockActions>(() => {
    const addPictures = (afterId: string | null, files: readonly string[]) => {
      let after = afterId;
      // Each insert after the previous one keeps the order. `placed` stops a file already added here from being matched again.
      const placed = new Set<string>();
      for (const file of files) {
        editor.insert(after, 'IMAGE', file);
        const blocks = editor.get().blocks;
        const start = after === null ? -1 : blocks.findIndex((b) => b.id === after);
        const made = blocks.slice(start + 1).find((b) => b.type === 'IMAGE' && b.text === file && !placed.has(b.id));
        if (made) placed.add(made.id);
        after = made?.id ?? after;
      }
    };
    /** Only files that are still stored, so a paste never leaves a broken picture. */
    const stored = async (files: readonly string[]) => {
      const there = new Set(await platform.files.list(NOTE_IMAGES));
      return files.filter((f) => there.has(f));
    };
    const pasteFiles = (afterId: string | null, files: readonly string[]) =>
      stored(files).then((ok) => {
        if (ok.length === 0) return toast('Those pictures are no longer here.');
        addPictures(afterId, ok);
        toast(ok.length === 1 ? 'Pasted the picture' : `Pasted ${ok.length} pictures`);
      }, report);
    const pickedBlocks = () => {
      const ids = new Set(picsRef.current);
      return editor.get().blocks.filter((b) => b.type === 'IMAGE' && ids.has(b.id));
    };
    return {
      picked: () => pickedBlocks().map((b) => b.id),
      togglePicture: (id) => setPics(toggled(picsRef.current, id)),
      clearPictures: () => picsRef.current.length > 0 && setPics([]),
      copyPictures(block) {
        const all = editor.get().blocks;
        const files = pickedFiles(all, picsRef.current.includes(block.id) ? pickedBlocks().map((b) => b.id) : [block.id]);
        if (files.length === 0) return;
        rememberPictures(files);
        const toast_ = () => toast(files.length === 1 ? 'Copied the picture' : `Copied ${files.length} pictures`);
        (async () => {
          const html = new Blob([picturesAsHtml(files)], { type: 'text/html' });
          const plain = new Blob([`${files.length} picture${files.length === 1 ? '' : 's'}`], { type: 'text/plain' });
          // The first picture goes along as a real image for other apps.
          const png = await platform.files.read(`${NOTE_IMAGES}/${files[0]}`).then((bytes) => toPng(bytes), () => null);
          try {
            await navigator.clipboard.write([new ClipboardItem(png ? { 'text/html': html, 'text/plain': plain, 'image/png': png } : { 'text/html': html, 'text/plain': plain })]);
          } catch {
            // A system that won't take both: the pictures still paste into Onespace from its own memory.
            await navigator.clipboard.write([new ClipboardItem({ 'text/html': html, 'text/plain': plain })]).catch(() => undefined);
          }
        })().then(toast_, toast_);
      },
      deletePictures() {
        const ids = pickedBlocks().map((b) => b.id);
        setPics([]);
        if (ids.length > 0) editor.removeLines(new Set(ids));
      },
      pasteFiles,
      paste(afterId) {
        (async () => {
          let items: ClipboardItems | null = null;
          try {
            items = await navigator.clipboard.read();
          } catch {
            // Where the clipboard can't be read, what Onespace copied last is still here.
            const mine = rememberedPictures();
            if (mine.length > 0) return pasteFiles(afterId, mine);
            const text = await navigator.clipboard.readText().catch(() => '');
            return text.trim() ? editor.insertText(afterId, text) : toast('Nothing to paste');
          }
          for (const item of items) {
            if (!item.types.includes('text/html')) continue;
            const own = picturesFromHtml(await (await item.getType('text/html')).text());
            if (own) return pasteFiles(afterId, own);
          }
          const bytes: Uint8Array[] = [];
          for (const item of items) {
            const kind = item.types.find((t) => t.startsWith('image/'));
            if (kind) bytes.push(new Uint8Array(await (await item.getType(kind)).arrayBuffer()));
          }
          if (bytes.length > 0) {
            const added: string[] = [];
            for (const b of bytes) {
              const picture = await storePicture(platform, b, NOTE_IMAGES);
              if (picture) added.push(picture.file);
            }
            return addPictures(afterId, added);
          }
          for (const item of items) {
            if (!item.types.includes('text/plain')) continue;
            const text = await (await item.getType('text/plain')).text();
            if (text.trim()) return editor.insertText(afterId, text);
          }
          toast('Nothing to paste');
        })().catch(report);
      },
      focused: setFocusedId,
      applyFocus,
      insert(afterId, type) {
        if (type === 'IMAGE') pickPictures(platform, NOTE_IMAGES).then((added) => addPictures(afterId, added.map((p) => p.file))).catch(report);
        else if (type === 'LINK') show((close) => <LinkDialog close={close} onAdd={(url) => editor.insert(afterId, 'LINK', url, LINK_PENDING)} />);
        else if (type === 'PAGE') {
          run(async () => {
            const id = newId();
            await createPage(store, { id, parentId: editor.pageId, linked: false });
            editor.insert(afterId, 'PAGE', '', id);
            go('notes', id);
          })();
        } else editor.insert(afterId, type);
      },
      nests,
      trashPage: (inner) => trash(session, inner)(),
      fold(block) {
        const { blocks: all, strokes: drawn, items: placed } = editor.get();
        const index = all.findIndex((b) => b.id === block.id);
        const rows = all.slice(index + 1, index + spanOf(all, index)).flatMap((b) => sheet.current?.querySelector<HTMLElement>(`[data-block="${CSS.escape(b.id)}"]:not([hidden])`) ?? []);
        const [first, last] = [rows[0], rows.at(-1)];
        // Handwriting lies on the page, not in a line, so it would end up over other text.
        const beside = (y: number) => first !== undefined && y >= first.offsetTop && y < last!.offsetTop + last!.offsetHeight;
        if (!isClosed(block) && (drawn?.some((s) => beside(middleOf(s))) || placed?.some((i) => beside(i.y)))) return toast("This can't close: there's handwriting or something placed beside its lines.");
        editor.fold(block.id);
      },
      pastePictures(afterId, files) {
        (async () => {
          const added: string[] = [];
          for (const file of files) {
            const picture = await storePicture(platform, new Uint8Array(await file.arrayBuffer()), NOTE_IMAGES);
            if (picture) added.push(picture.file);
          }
          addPictures(afterId, added);
        })().catch(report);
      },
      letFloat(block) {
        const image = sheet.current?.querySelector<HTMLImageElement>(`[data-block="${CSS.escape(block.id)}"] img`);
        const free = editor.get().items;
        if (!image?.naturalWidth || !free) return;
        const box = image.getBoundingClientRect();
        const origin = sheet.current!.getBoundingClientRect();
        // The picture first, so its file is always in use.
        editor.setItems([
          ...free,
          { id: newId(), kind: 'IMAGE', x: (box.left - origin.left) / noteZoom(), y: (box.top - origin.top) / noteZoom(), w: image.offsetWidth, h: (image.offsetWidth * image.naturalHeight) / image.naturalWidth, text: '', file: block.text },
        ]);
        editor.remove(block.id);
      },
    };
  }, [editor, platform, applyFocus, session, store, nests, setPics]);
  const shownPics = pics.filter((id) => blocks.some((b) => b.id === id));

  const addTextBox = () => {
    if (!items || !sheet.current || !scroller.current) return;
    const id = newId();
    const seen = scroller.current.getBoundingClientRect();
    const page = sheet.current.getBoundingClientRect();
    const [left, top] = [(seen.left - page.left) / noteZoom(), (seen.top - page.top) / noteZoom()];
    editor.setItems([...items, { id, kind: 'TEXT', x: Math.max(0, left) + 24, y: Math.max(0, top) + 60, w: Math.min(320, sheet.current.clientWidth - 48), h: 0, text: '', file: '' }]);
    requestAnimationFrame(() => sheet.current?.querySelector<HTMLElement>(`[data-item="${id}"]`)?.focus());
  };
  const putInText = (item: NoteItem) => {
    const before = [...(sheet.current?.querySelectorAll<HTMLElement>(SHOWN) ?? [])].findLast((el) => el.offsetTop <= item.y);
    editor.insert(before?.dataset.block ?? null, 'IMAGE', item.file);
    editor.setItems((editor.get().items ?? []).filter((i) => i.id !== item.id));
  };
  const stopDrawing = () => {
    setDrawing(false);
    setSelected(new Set());
  };
  // The toolbar comes along, to show which tool the pen has now.
  const onPen = useEffectEvent((action: PenAction) => {
    if (action === 'tools' && drawing) return stopDrawing();
    setDrawing(true);
    if (action !== 'tools') setTools({ ...lastTools, tool: action === 'eraser' && lastTools.tool !== 'ERASER' ? 'ERASER' : toolBefore });
  });
  const writable = strokes !== null;
  useEffect(() => (writable ? platform.pen?.write((action) => onPen(action)) : undefined), [platform, writable]);
  const picked = (strokes ?? []).filter((s) => selected.has(s.id));
  const without = (gone: readonly { id: string }[]) => {
    const ids = new Set(gone.map((s) => s.id));
    editor.setStrokes((editor.get().strokes ?? []).filter((s) => !ids.has(s.id)));
    setSelected(new Set());
  };
  const { handwriting } = platform;
  const toText = () =>
    toTextDialog({
      handwriting: handwriting!, strokes: picked, width: sheet.current?.clientWidth ?? 0,
      onAdd(text, keep) {
        const top = boundsOf(picked)?.top ?? 0;
        const before = [...(sheet.current?.querySelectorAll<HTMLElement>(SHOWN) ?? [])].findLast((el) => el.offsetTop <= top);
        if (!keep) without(picked);
        editor.insertText(before?.dataset.block ?? null, text);
      },
    });
  const pickedLines = (() => {
    if (!lines) return [];
    const a = blocks.findIndex((b) => b.id === lines.from);
    const z = blocks.findIndex((b) => b.id === lines.to);
    return a < 0 || z < 0 ? [] : blocks.slice(Math.min(a, z), Math.max(a, z) + 1);
  })();
  const picking = pickedLines.length > 0;
  const pickedIds = new Set(pickedLines.map((b) => b.id));
  const letGo = () => setLines(null);
  const copyLines = () => navigator.clipboard.writeText(linesAsMarkdown(pickedLines));
  /** Dragging from one line onto another picks whole lines, as far as the mouse goes. */
  const startDrag = (event: React.PointerEvent) => {
    if (event.pointerType !== 'mouse' || event.button !== 0 || drawing) return;
    const from = (event.target as HTMLElement).closest<HTMLElement>('[data-block]')?.dataset.block;
    setLines(null);
    if (!from) return;
    const move = (e: PointerEvent) => {
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-block]');
      const to = over && list.current?.contains(over) ? over.dataset.block : undefined;
      if (!to || (to === from && !picked)) return;
      if (!picked) {
        picked = true;
        // From here on it picks lines, not letters.
        getSelection()?.removeAllRanges();
        const field = document.activeElement;
        if (field instanceof HTMLTextAreaElement) field.setSelectionRange(field.selectionStart, field.selectionStart);
        list.current?.focus({ preventScroll: true });
      }
      setLines({ from, to });
    };
    let picked = false;
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  };
  /** The line shown above or below, past those folded away in toggles. */
  const lineBeside = (id: string, delta: -1 | 1): string | undefined => {
    const shown = blocks.filter((b) => !hidden.has(b.id));
    const at = shown.findIndex((b) => b.id === id);
    return at < 0 ? undefined : shown[at + delta]?.id;
  };
  const shiftArrow = (event: KeyboardEvent): -1 | 1 | 0 =>
    event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey ? (event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0) : 0;
  const onLinesKey = (event: KeyboardEvent) => {
    const command = (event.ctrlKey || event.metaKey) && !event.altKey ? event.key.toLowerCase() : '';
    const grow = shiftArrow(event);
    if (grow !== 0) {
      // Shift+arrows move the far end, a line at a time.
      event.preventDefault();
      const to = lineBeside(lines!.to, grow);
      if (to) setLines({ ...lines!, to });
      return;
    }
    if (event.key === 'Backspace' || event.key === 'Delete' || command === 'x') {
      event.preventDefault();
      const cut = command === 'x' ? copyLines() : Promise.resolve();
      cut.then(() => {
        letGo();
        editor.removeLines(pickedIds);
        applyFocus();
      }, report);
    } else if (command === 'c') {
      event.preventDefault();
      copyLines().then(() => toast(pickedLines.length === 1 ? 'Copied the line' : `Copied ${pickedLines.length} lines`), report);
    } else if (command === 'a') {
      event.preventDefault();
      setLines({ from: blocks[0]!.id, to: blocks.at(-1)!.id });
    } else if (!['Shift', 'Control', 'Meta', 'Alt'].includes(event.key)) {
      // Anything else lets go, and Esc goes no further.
      if (event.key === 'Escape') event.preventDefault();
      letGo();
      list.current?.querySelector<HTMLElement>(`[data-block="${CSS.escape(pickedLines[0]!.id)}"] textarea`)?.focus();
    }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (shownPics.length > 0 && !drawing && !picking) {
      const command = (event.ctrlKey || event.metaKey) && !event.altKey ? event.key.toLowerCase() : '';
      const typing = event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement;
      const anchor = blocks.find((b) => b.id === shownPics[0]);
      if (event.key === 'Escape') {
        event.preventDefault();
        return setPics([]);
      }
      if (!typing && anchor) {
        if (event.key === 'Delete' || event.key === 'Backspace') {
          event.preventDefault();
          return actions.deletePictures();
        }
        if (command === 'c') {
          event.preventDefault();
          return actions.copyPictures(anchor);
        }
      }
    }
    if (picking) return onLinesKey(event);
    // Shift+arrows past the start or end of a line's text go on to pick whole lines, as a drag across them does.
    const grow = shiftArrow(event);
    if (grow !== 0 && !drawing && event.target instanceof HTMLTextAreaElement && list.current?.contains(event.target)) {
      const field = event.target;
      const from = field.closest<HTMLElement>('[data-block]')?.dataset.block;
      const edge = grow < 0 ? field.selectionStart === 0 : field.selectionEnd === field.value.length;
      const to = from && edge ? lineBeside(from, grow) : undefined;
      if (from && to) {
        event.preventDefault();
        field.setSelectionRange(field.selectionStart, field.selectionStart);
        setLines({ from, to });
        list.current.focus({ preventScroll: true });
        return;
      }
    }
    // Ctrl+A selects the line; again, or on an empty line, every line.
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'a' && !drawing && event.target instanceof HTMLTextAreaElement && list.current?.contains(event.target)) {
      const field = event.target;
      if (field.selectionStart === 0 && field.selectionEnd === field.value.length) {
        event.preventDefault();
        setLines({ from: blocks[0]!.id, to: blocks.at(-1)!.id });
        list.current.focus();
        return;
      }
    }
    if (event.key === 'Escape' && selected.size > 0) return setSelected(new Set());
    if (event.key === 'Escape' && drawing) return stopDrawing();
    if (event.key === 'Delete' && picked.length > 0) return without(picked);
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    const redo = key === 'y' || (key === 'z' && event.shiftKey);
    if (!redo && key !== 'z') return;
    event.preventDefault();
    if (redo) editor.redo();
    else editor.undo();
  };
  const toWriting = () => {
    const first = blocks.find(isTextual);
    if (first) sheet.current?.querySelector<HTMLElement>(`[data-block="${CSS.escape(first.id)}"] textarea`)?.focus();
    else continueAtEnd();
  };
  const continueAtEnd = () => {
    editor.focusEnd();
    applyFocus();
  };

  const bottom = Math.max(inkBottom(strokes ?? []), ...(items ?? []).map((i) => i.y + Math.max(i.h, 40)));
  const drawn = useMemo(() => boundsOf(strokes ?? NO_STROKES), [strokes]);
  const right = Math.max(0, drawn?.right ?? 0, ...(items ?? []).map((i) => i.x + i.w));
  // Nothing scrolls to what's left of the page, so the page moves over for it.
  const left = Math.max(page.paper === 'RULED' ? MARGIN : 0, Math.ceil(-(drawn?.left ?? 0)));
  /**
   * The page has no end: there's always room below and to the right of what's on it. The text keeps its width whatever the zoom,
   * or its lines would break elsewhere than the handwriting beside them. Blank pages are centered; paper starts at the left.
   */
  const shape = {
    '--zoom': startZoom,
    '--column': `min(100cqw - ${left}px, ${pageWidth(full)}px)`,
    '--left': page.paper === 'BLANK' ? `max(${left}px, (100cqw / var(--zoom) - var(--column)) / 2)` : `${left}px`,
    '--page': `max(100cqw / var(--zoom), var(--left) + var(--column), ${right > 0 ? `var(--left) + ${Math.ceil(right)}px + 50cqw / var(--zoom)` : '0px'})`,
    width: 'var(--page)', minHeight: 'calc(100% / var(--zoom))', transform: 'scale(var(--zoom))',
  } as CSSProperties;
  const focused = blocks.find((b) => b.id === focusedId);
  const hidden = hiddenIn(blocks);
  const line = focused && isTextual(focused) && !hidden.has(focused.id) ? focused : undefined;
  // Pages inside whose line was taken out, by an undo for example.
  const linked = new Set(blocks.map((b) => b.childPageId));
  const loose = nests ? pages.filter((p) => p.parentId === page.id && p.trashedAt === null && !linked.has(p.id)) : [];

  return (
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      {/* Buttons here act on the line being written, so they mustn't take the cursor from it. */}
      <div
        role="toolbar" aria-label={drawing ? 'Drawing' : 'Writing'} onMouseDown={(e) => e.preventDefault()}
        className="flex min-h-12 shrink-0 items-center gap-0.5 border-b border-line px-3 pb-1"
      >
        {drawing ? (
          <DrawBar
            editor={editor} tools={tools} setTools={setTools} dark={dark} finger={finger} onDone={stopDrawing}
            selection={picked.length > 0 ? { remove: () => without(picked), toText: handwriting && toText } : null}
            setFinger={(on) => {
              setFinger(on);
              settings.set('finger_drawing', on).catch(report);
            }}
          />
        ) : (
          <>
            <div className={SLIDING}>
              <IconButton icon="pen" label="Draw" disabled={strokes === null} onClick={() => setDrawing(true)} />
              <button
                type="button" disabled={!line} onClick={line && menuButton(() => blockMenu(editor, line, actions))}
                className="flex min-h-10 shrink-0 items-center gap-1 rounded-full px-3.5 font-medium enabled:hover:bg-card-hover disabled:opacity-40"
              >
                {TEXT_OPTIONS.find((o) => line && o.type === styleOf(line))?.label ?? 'Text'}
                <Icon name="down" size={16} />
              </button>
              <IconButton icon="todo" label="To-do" active={line?.type === 'TODO'} disabled={!line} onClick={() => editor.change(line!.id, { type: line!.type === 'TODO' ? 'PARAGRAPH' : 'TODO' })} />
              <IconButton icon="bullets" label="Bullets" active={line && styleOf(line) === 'BULLET'} disabled={!line} onClick={() => editor.change(line!.id, { type: styleOf(line!) === 'BULLET' ? 'PARAGRAPH' : 'BULLET' })} />
              {phone && <IconButton icon="outdent" label="Outdent" disabled={!line || line.indent === 0} onClick={() => editor.indent(line!.id, -1)} />}
              {phone && <IconButton icon="indent" label="Indent" disabled={!line} onClick={() => editor.indent(line!.id, 1)} />}
              <IconButton
                icon="plus" label="Insert"
                onClick={menuButton(() => [
                  ...BLOCK_OPTIONS.filter((o) => !TEXT_OPTIONS.includes(o) && (o.type !== 'PAGE' || nests)).map((o) => ({ label: o.label, icon: o.icon!, onSelect: () => actions.insert(focusedId, o.type) })),
                  items !== null && { label: 'Text box', icon: 'text', onSelect: addTextBox },
                ])}
              />
            </div>
            <History editor={editor} />
            {shownPics.length > 0 && (
              <div className="ml-auto flex shrink-0 items-center gap-0.5" role="group" aria-label="Selected pictures">
                <span className="rounded-full bg-primary/15 px-3 py-1 text-sm font-semibold">{shownPics.length} selected</span>
                <IconButton icon="copy" label={`Copy images (${shownPics.length})`} onClick={() => actions.copyPictures(blocks.find((b) => b.id === shownPics[0])!)} />
                <IconButton icon="trash" label={`Delete selected images (${shownPics.length})`} onClick={actions.deletePictures} />
              </div>
            )}
          </>
        )}
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div ref={scroller} className={`scroll @container min-h-0 flex-1 overflow-x-auto ${page.paper === 'RULED' ? 'bg-paper' : ''}`}>
          <div ref={paper} className="absolute top-0 left-0 flex origin-top-left flex-col" style={shape}>
            <div className="relative ml-(--left) w-(--column) shrink-0">{header(toWriting)}</div>
            {strokes === null && <p className="relative mb-3 ml-[calc(var(--left)+24px)] w-[calc(var(--column)-48px)] shrink-0 rounded-2xl bg-card px-4 py-3 text-on-surface-variant">This note has handwriting this version can't show. It's kept as it is.</p>}
            <div
              ref={sheet} data-sheet className={`relative isolate ml-(--left) w-(--column) shrink-0 grow pt-3 ${drawing ? 'cursor-crosshair select-none [&_textarea]:pointer-events-none' : ''}`}
              style={{ minHeight: `calc(${bottom}px + 90vh / var(--zoom))`, touchAction: drawing && finger ? 'none' : 'pan-x pan-y' }}
              onContextMenuCapture={(e) => {
                const box = e.currentTarget.getBoundingClientRect();
                const hit = drawing && items ? pictureAt(items, (e.clientX - box.left) / noteZoom(), (e.clientY - box.top) / noteZoom()) : null;
                if (!hit) {
                  // Away from any line: the page itself offers Paste, after the line being written (or the last).
                  const target = e.target as HTMLElement;
                  if (drawing || target.closest('[data-block],[data-item],textarea')) return;
                  e.preventDefault();
                  e.stopPropagation();
                  openMenu({ x: e.clientX, y: e.clientY }, [{ label: 'Paste', icon: 'down', hint: 'Ctrl V', onSelect: () => actions.paste(focusedId ?? blocks.at(-1)?.id ?? null) }]);
                  return;
                }
                e.preventDefault();
                e.stopPropagation();
                openMenu({ x: e.clientX, y: e.clientY }, itemMenu(editor, hit, putInText));
              }}
            >
              {/* The paper goes on past the text on both sides, and the pen writes on all of it. */}
              <div
                className="absolute inset-y-0 left-[calc(-1*var(--left))] -z-10 w-(--page)" style={PAPER[page.paper]}
                onClick={(e) => !drawing && list.current && e.clientY > list.current.getBoundingClientRect().bottom && continueAtEnd()}
              />
              {/* From above the title down: nothing scrolls past the top of the page. */}
              {page.paper === 'RULED' && <span aria-hidden className="pointer-events-none absolute -top-[9999px] bottom-0 -z-10 bg-red-line" style={{ left: RED_LINE - MARGIN, width: thick(1.5) }} />}
              <div
                ref={list} tabIndex={-1} aria-label={picking ? `${pickedLines.length} lines selected: Delete removes them, Ctrl+C copies them` : undefined}
                onBlur={(e) => picking && !e.currentTarget.contains(e.relatedTarget) && letGo()} onPointerDown={startDrag}
                className={`outline-none ${picking ? 'select-none [&_textarea]:caret-transparent' : ''}`}
              >
                {blocks.map((b, i) => (
                  <BlockRow
                    key={b.id} editor={editor} block={b} actions={actions} hidden={hidden.has(b.id)} picked={pickedIds.has(b.id)} pictureOn={pics.includes(b.id)} number={b.type === 'NUMBERED' ? numberAt(blocks, i) : 0} alone={blocks.length === 1 && !hasFree}
                    child={b.childPageId === null ? undefined : pages.find((p) => p.id === b.childPageId && p.trashedAt === null)}
                  />
                ))}
                {loose.map((p) => (
                  <div key={p.id} className="py-0.5 pr-5 pl-6"><PageLink page={p} /></div>
                ))}
              </div>
              {/* Clicking below the writing goes on from its end. */}
              <div className="h-60 cursor-text" onClick={() => !drawing && continueAtEnd()} />
              {items && <NoteItems editor={editor} items={items} locked={drawing} onPutInText={putInText} />}
              <InkLayer page={sheet} scroller={scroller} editor={editor} strokes={strokes ?? NO_STROKES} tools={tools} active={drawing} finger={finger} dark={dark} selected={selected} setSelected={setSelected} />
            </div>
          </div>
        </div>
        <ZoomControl phone={phone} />
      </div>
    </div>
  );
}

/** How large the page is; tapping it goes back to the usual size. On phones, where two fingers zoom, it only shows once they have. */
function ZoomControl({ phone }: { phone: boolean }) {
  const percent = Math.round(useSyncExternalStore(onNoteZoom, noteZoom) * 100);
  if (phone && percent === 100) return null;
  const part = 'grid min-h-9 min-w-9 place-items-center rounded-full text-sm font-medium hover:bg-card-hover';
  return (
    <div role="group" aria-label="Zoom" className="absolute right-4 bottom-4 z-20 flex items-center rounded-full bg-raised text-on-surface-variant shadow-float">
      {!phone && <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => stepNoteZoom(-1)} className={part}>−</button>}
      <button type="button" aria-label={`${percent}%, back to the usual size`} title="Back to 100%" onClick={() => stepNoteZoom(0)} className={`${part} px-2`}>{percent}%</button>
      {!phone && <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => stepNoteZoom(1)} className={part}>+</button>}
    </div>
  );
}

const History = ({ editor }: { editor: NoteEditor }) => (
  <>
    <IconButton icon="undo" label="Undo" disabled={!editor.canUndo()} onClick={editor.undo} />
    <IconButton icon="redo" label="Redo" disabled={!editor.canRedo()} onClick={editor.redo} />
  </>
);

const TOOLS: [ToolName, 'pen' | 'highlighter' | 'eraser' | 'lasso', string][] = [['PEN', 'pen', 'Pen'], ['HIGHLIGHTER', 'highlighter', 'Highlighter'], ['ERASER', 'eraser', 'Eraser'], ['LASSO', 'lasso', 'Select handwriting']];
const COLOR_NAMES = ['Black', 'Blue', 'Red', 'Green', 'Purple', 'Orange', 'Brown', 'Pink'];
const HIGHLIGHTER_NAMES = ['Yellow', 'Green', 'Blue', 'Pink', 'Orange'];

interface DrawBarProps {
  editor: NoteEditor;
  tools: Tools;
  setTools: (tools: Tools) => void;
  dark: boolean;
  finger: boolean;
  setFinger: (on: boolean) => void;
  onDone: () => void;
  /** What can be done with the selected handwriting. */
  selection: { remove: () => void; toText: (() => void) | null } | null;
}

function DrawBar({ editor, tools, setTools, dark, finger, setFinger, onDone, selection }: DrawBarProps) {
  const highlighter = tools.tool === 'HIGHLIGHTER';
  const style = highlighter ? tools.highlighter : tools.pen;
  const setStyle = (changes: Partial<typeof style>) => setTools({ ...tools, [highlighter ? 'highlighter' : 'pen']: { ...style, ...changes } });
  const choice = (on: boolean) => `grid size-9 shrink-0 place-items-center rounded-full ${on ? 'bg-primary-soft' : 'hover:bg-card-hover'}`;
  return (
    <>
      <div className={SLIDING}>
        {TOOLS.map(([tool, icon, label]) => (
          <IconButton key={tool} icon={icon} label={label} active={tools.tool === tool} onClick={() => setTools({ ...tools, tool })} />
        ))}
        {tools.tool === 'LASSO' && (
          <span className="flex shrink-0 items-center gap-1 pl-3 text-on-surface-variant">
            {selection ? (
              <>
                {selection.toText && <Button onClick={selection.toText}>Turn into text</Button>}
                <IconButton icon="trash" label="Delete handwriting" onClick={selection.remove} />
                Drag to move
              </>
            ) : (
              'Circle some handwriting'
            )}
          </span>
        )}
        {(tools.tool === 'PEN' || highlighter) && (
          <>
            <span className="mx-1.5 h-6 w-px shrink-0 bg-line" />
            {(highlighter ? HIGHLIGHTER_COLORS : INK_COLORS).map((color, i) => (
              <button key={color} type="button" aria-label={(highlighter ? HIGHLIGHTER_NAMES : COLOR_NAMES)[i]} aria-pressed={style.color === color} onClick={() => setStyle({ color })} className={choice(style.color === color)}>
                <span className="size-5 rounded-full" style={{ background: inkColor(color, dark) }} />
              </button>
            ))}
            <span className="mx-1.5 h-6 w-px shrink-0 bg-line" />
            {(highlighter ? HIGHLIGHTER_WIDTHS : PEN_WIDTHS).map((width, i) => (
              <button key={width} type="button" aria-label={`Thickness ${i + 1}`} aria-pressed={style.width === width} onClick={() => setStyle({ width })} className={choice(style.width === width)}>
                <span className="w-5 rounded-full bg-on-surface" style={{ height: highlighter ? width / 2 : width }} />
              </button>
            ))}
          </>
        )}
        {matchMedia('(any-pointer: coarse)').matches && (
          <button type="button" aria-pressed={finger} onClick={() => setFinger(!finger)} className={`ml-1 min-h-9 shrink-0 rounded-full px-3 text-sm font-medium ${finger ? 'bg-primary-soft' : 'hover:bg-card-hover'}`}>
            Draw with finger
          </button>
        )}
      </div>
      <History editor={editor} />
      <Button onClick={onDone}>Done</Button>
    </>
  );
}

function LinkDialog({ close, onAdd }: { close: () => void; onAdd: (url: string) => void }) {
  const [text, setText] = useState('');
  const url = normalizeUrl(text);
  const add = () => {
    if (!url) return;
    close();
    onAdd(url);
  };
  return (
    <Dialog title="Add a link" onClose={close} actions={<><Button onClick={close}>Cancel</Button><Button kind="filled" disabled={!url} onClick={add}>Add link</Button></>}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <TextInput label="Web address" value={text} autoFocus placeholder="example.com" onChange={setText} />
      </form>
    </Dialog>
  );
}

/** The note's lines as Markdown, which pastes back into a note with its lists and headings. */
const linesAsMarkdown = (blocks: readonly { type: BlockType; text: string; checked: boolean; indent: number }[]): string =>
  toMarkdown(blocks.map((b) => ({ type: b.type, text: b.text, checked: b.checked, indent: b.indent, childRef: null }))).trimEnd();
