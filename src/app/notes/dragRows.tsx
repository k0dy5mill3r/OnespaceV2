import type { DragEvent, MouseEvent } from 'react';
import type { Page } from '../../data/model';
import { canMove, placePages, titleOf } from '../../data/pages';
import { getRoute } from '../router';
import { useSession, type Session } from '../session';
import { run } from '../ui/host';
import { aim, chosenWith, clearSelection, dropAt, dropsInside, endDrag, organizeState, setSort, startDrag, toggleSelected, useOrganize, type DropTarget } from './organize';
import { groupAndName } from './pageMenus';

const dragged = (session: Session): Page[] => {
  const { pages } = session.store.get();
  return organizeState().dragging.flatMap((id) => pages.filter((p) => p.id === id && p.trashedAt === null));
};

/** Puts what's dragged where it was dropped on `row`, in the list `siblings` (as shown) of `parentId`. */
function drop(session: Session, row: Page, siblings: readonly Page[], parentId: string | null, where: DropTarget['where']): void {
  const list = dragged(session);
  clearSelection();
  if (list.length === 0) return;
  if (where === 'into') {
    if (dropsInside(session.store.get().pages, list, row)) run(() => placePages(session.store, list, row.id, null))();
    else groupAndName(session, row, list);
    return;
  }
  const ids = new Set(list.map((p) => p.id));
  const rest = siblings.filter((p) => !ids.has(p.id));
  const beforeId = where === 'before' ? row.id : (rest[rest.findIndex((p) => p.id === row.id) + 1]?.id ?? null);
  const { sort } = organizeState();
  const reorder = list.some((p) => p.parentId === parentId);
  run(async () => {
    const moved = await placePages(session.store, list, parentId, beforeId, sort === 'custom' ? undefined : siblings.map((p) => p.id));
    // Dragging up or down is choosing the order.
    if (moved > 0 && reorder && sort !== 'custom') setSort('custom');
  })();
}

/**
 * A row that can be picked with Ctrl or Cmd and a click, dragged, and dropped on. `siblings` is the list it's in, as shown,
 * and `parentId` that list's parent.
 */
export function useRowDrag(page: Page, siblings: readonly Page[], parentId: string | null) {
  const session = useSession();
  const { selected, target, dragging } = useOrganize();
  const props = {
    draggable: page.projectId === null,
    onClickCapture(e: MouseEvent<HTMLElement>) {
      if (e.button === 0 && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        e.stopPropagation();
        const route = getRoute();
        toggleSelected(session.store.get().pages, page.id, route.view === 'notes' ? route.id : null);
      } else if ((e.target as Element).closest('a')) clearSelection();
    },
    onDragStart(e: DragEvent<HTMLElement>) {
      e.stopPropagation();
      const list = chosenWith(session.store.get().pages, page);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', list.map(titleOf).join('\n'));
      startDrag(list.map((p) => p.id));
    },
    onDragOver(e: DragEvent<HTMLElement>) {
      const list = dragged(session);
      if (list.length === 0) return;
      const box = e.currentTarget.getBoundingClientRect();
      const where = dropAt(session.store.get().pages, list, page, parentId, box.height > 0 ? (e.clientY - box.top) / box.height : 0.5);
      if (!where) return aim(null);
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      aim({ id: page.id, where });
    },
    onDragLeave(e: DragEvent<HTMLElement>) {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null) && organizeState().target?.id === page.id) aim(null);
    },
    onDrop(e: DragEvent<HTMLElement>) {
      e.preventDefault();
      e.stopPropagation();
      const at = organizeState().target;
      if (at?.id === page.id) drop(session, page, siblings, parentId, at.where);
      endDrag();
    },
    onDragEnd: endDrag,
  };
  return { props, picked: selected.has(page.id), aimed: target?.id === page.id ? target.where : null, lifted: dragging.includes(page.id) };
}

/** Rings on a picked row or one that would take the drop. */
export const rowRing = (picked: boolean, aimed: DropTarget['where'] | null, lifted: boolean): string =>
  `${aimed === 'into' ? 'ring-2 ring-inset ring-primary bg-primary-soft' : picked ? 'ring-2 ring-inset ring-primary/70 bg-primary-soft' : ''} ${lifted ? 'opacity-50' : ''}`;

/** The line where a drop beside `page`'s row lands, and the label when a drop into it would make a folder. */
export function DropMark({ aimed, page }: { aimed: DropTarget['where'] | null; page: Page }) {
  const session = useSession();
  if (aimed === 'into')
    return !dropsInside(session.store.get().pages, dragged(session), page) ? <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-on-primary">New folder</span> : null;
  if (!aimed) return null;
  return <span aria-hidden className={`pointer-events-none absolute inset-x-2 h-0.5 rounded-full bg-primary ${aimed === 'before' ? '-top-px' : '-bottom-px'}`} />;
}

/** While something's dragged in a notebook or folder: a place to drop it to move it out, into `parent`. */
export function DropOut({ parent }: { parent: Page }) {
  const session = useSession();
  const { dragging, target } = useOrganize();
  if (dragging.length === 0) return null;
  const aimed = target?.id === `out:${parent.id}`;
  return (
    <div
      onDragOver={(e) => {
        const list = dragged(session);
        const { pages } = session.store.get();
        if (!list.some((p) => p.parentId !== parent.id && canMove(pages, p, parent.id))) return;
        e.preventDefault();
        aim({ id: `out:${parent.id}`, where: 'into' });
      }}
      onDragLeave={() => aimed && aim(null)}
      onDrop={(e) => {
        e.preventDefault();
        const list = dragged(session);
        endDrag();
        clearSelection();
        run(() => placePages(session.store, list, parent.id, null))();
      }}
      className={`mb-2 flex h-11 items-center justify-center rounded-2xl border-2 border-dashed text-sm ${aimed ? 'border-primary bg-primary-soft text-on-primary-soft' : 'border-line text-on-surface-variant'}`}
    >
      Move out to {titleOf(parent)}
    </div>
  );
}

