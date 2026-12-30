import { useState, type PointerEvent } from 'react';
import { NOTE_IMAGES } from '../../data/notes/content';
import type { NoteEditor } from '../../data/notes/editor';
import type { NoteItem } from '../../data/notes/items';
import { Picture, viewPicture } from '../pictures';
import { contextMenu, menuButton, type MenuEntry } from '../ui/host';
import { Icon } from '../ui/Icon';
import { noteZoom } from './zoom';

/** Text boxes and pictures placed anywhere on the page. */
export function NoteItems({ editor, items, locked, onPutInText }: { editor: NoteEditor; items: readonly NoteItem[]; locked: boolean; onPutInText: (item: NoteItem) => void }) {
  return items.map((item) => <Item key={item.id} item={item} editor={editor} locked={locked} onPutInText={onPutInText} />);
}

export function itemMenu(editor: NoteEditor, item: NoteItem, onPutInText: (item: NoteItem) => void): MenuEntry[] {
  const picture = item.kind === 'IMAGE';
  return [
    picture && { label: 'Open', icon: 'open', onSelect: () => viewPicture(`${NOTE_IMAGES}/${item.file}`) },
    picture && { label: 'Put in the text', icon: 'text', onSelect: () => onPutInText(item) },
    { label: picture ? 'Delete picture' : 'Delete text box', icon: 'trash', danger: true, onSelect: () => editor.setItems((editor.get().items ?? []).filter((i) => i.id !== item.id)) },
  ];
}

/**
 * While drawing, placed things let the pen through, so a right-click finds the picture under it here. Null when there's none.
 */
export function pictureAt(items: readonly NoteItem[], x: number, y: number): NoteItem | null {
  return items.findLast((i) => i.kind === 'IMAGE' && x >= i.x && x <= i.x + i.w && y >= i.y && y <= i.y + i.h) ?? null;
}

function Item({ item, editor, locked, onPutInText }: { item: NoteItem; editor: NoteEditor; locked: boolean; onPutInText: (item: NoteItem) => void }) {
  const [drag, setDrag] = useState<{ x: number; y: number; w: number } | null>(null);
  const all = () => editor.get().items ?? [];
  const change = (changes: Partial<NoteItem>) => editor.setItems(all().map((i) => (i.id === item.id ? { ...i, ...changes } : i)));
  const picture = item.kind === 'IMAGE';
  const path = `${NOTE_IMAGES}/${item.file}`;
  const box = { x: item.x, y: item.y, w: item.w, ...drag };
  const height = picture && item.w > 0 ? (item.h / item.w) * box.w : undefined;

  const handle = (resize: boolean) => {
    let start: { px: number; py: number } | null = null;
    const at = (e: PointerEvent) => {
      const dx = (e.clientX - start!.px) / noteZoom();
      const dy = (e.clientY - start!.py) / noteZoom();
      return resize ? { x: item.x, y: item.y, w: Math.max(80, item.w + dx) } : { x: Math.max(0, item.x + dx), y: Math.max(0, item.y + dy), w: item.w };
    };
    return (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const el = event.currentTarget;
      start = { px: event.clientX, py: event.clientY };
      el.setPointerCapture(event.pointerId);
      el.onpointermove = (e) => setDrag(at(e as unknown as PointerEvent));
      el.onpointerup = el.onpointercancel = (e) => {
        el.onpointermove = el.onpointerup = el.onpointercancel = null;
        const to = at(e as unknown as PointerEvent);
        setDrag(null);
        if (e.type === 'pointerup' && (to.x !== item.x || to.y !== item.y || to.w !== item.w)) change({ ...to, ...(picture ? { h: (item.h / item.w) * to.w } : {}) });
      };
    };
  };

  const menu = () => itemMenu(editor, item, onPutInText);
  const grip = 'absolute z-20 grid size-7 touch-none place-items-center rounded-full bg-raised text-on-surface-variant shadow-float pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:group-focus-within:opacity-100';
  return (
    <div
      className={`group absolute rounded-xl ${locked ? 'pointer-events-none' : ''} ${picture ? '' : 'outline-1 outline-transparent focus-within:bg-surface focus-within:outline-line hover:outline-line'}`}
      style={{ left: box.x, top: box.y, width: box.w, height }} onContextMenu={contextMenu(menu)}
    >
      {picture ? (
        <button type="button" aria-label="Open picture" onDoubleClick={() => viewPicture(path)} onPointerDown={handle(false)} className="block h-full w-full cursor-move touch-pan-y">
          <Picture path={path} className="h-full w-full rounded-xl" />
        </button>
      ) : (
        <div className="grow-text p-1.5 text-base leading-6" data-text={item.text}>
          <textarea aria-label="Text box" data-item={item.id} rows={1} value={item.text} onChange={(e) => change({ text: e.target.value })} />
        </div>
      )}
      {!locked && (
        <>
          <span aria-hidden onPointerDown={handle(false)} className={`${grip} -top-3 -left-3 cursor-move`}>
            <Icon name="grip" size={16} />
          </span>
          <button type="button" aria-label="Actions" onClick={menuButton(menu)} className={`${grip} -top-3 -right-3`}>
            <Icon name="more" size={16} />
          </button>
          <span aria-hidden onPointerDown={handle(true)} className={`${grip} -right-3 -bottom-3 cursor-ew-resize`}>
            <Icon name="right" size={14} />
          </span>
        </>
      )}
    </div>
  );
}
