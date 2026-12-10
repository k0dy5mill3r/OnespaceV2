import { useState } from 'react';
import type { Page } from '../../data/model';
import { canMove, isContainer, movePage, pageTree, tintOf, titleOf } from '../../data/pages';
import { matchesAll } from '../../data/search';
import { useData, useSession } from '../session';
import { report, show, toast } from '../ui/host';
import { Icon } from '../ui/Icon';
import { Drawer } from '../ui/overlays';
import { accent, rowClass, Tile } from '../ui/parts';

interface Choice {
  id: string | null;
  title: string;
  where: string;
  page: Page | null;
}

/** A page's emoji, or a symbol in its color. No square behind it (kody's call). */
export const PageTile = ({ page, size = 36 }: { page: Page; size?: number }) => (
  <span aria-hidden className="grid shrink-0 place-items-center leading-none" style={{ width: size, height: size, fontSize: size * 0.68, color: accent(tintOf(page)) }}>
    {page.icon || <Icon name={page.parentId === null && page.projectId === null ? 'notebook' : page.isFolder ? 'folder' : 'note'} size={size * 0.6} />}
  </span>
);

function Picker({ title, choices, empty, onPick, close }: { title: string; choices: Choice[]; empty: string; onPick: (id: string | null) => void; close: () => void }) {
  const [query, setQuery] = useState('');
  const found = choices.filter((c) => matchesAll(query, c.title, c.where));
  return (
    <Drawer title={title} onClose={close}>
      <input className="field mb-3" type="search" aria-label="Search" placeholder="Search" data-autofocus value={query} onChange={(e) => setQuery(e.target.value)} />
      {found.length === 0 && <p className="py-4 text-center text-on-surface-variant">{choices.length === 0 ? empty : 'Nothing matches.'}</p>}
      <ul className="-mx-3">
        {found.slice(0, 200).map((c) => (
          <li key={c.id ?? 'top'}>
            <button
              type="button" className={rowClass()}
              onClick={() => {
                close();
                onPick(c.id);
              }}
            >
              {c.page ? <PageTile page={c.page} /> : <Tile size={36}><Icon name="notebook" size={18} /></Tile>}
              <span className="min-w-0">
                <span className="block truncate font-medium">{c.title}</span>
                {c.where && <span className="block truncate text-sm text-on-surface-variant">{c.where}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Drawer>
  );
}

const choicesFrom = (pages: readonly Page[], wanted: (p: Page) => boolean): Choice[] => {
  const tree = pageTree(pages);
  return [...tree.byId.values()].filter(wanted).map((page) => ({ id: page.id, page, title: titleOf(page), where: tree.path(page.id).slice(0, -1).map(titleOf).join(' / ') }));
};

function NotePicker({ title, skip, onPick, close }: { title: string; skip: ReadonlySet<string>; onPick: (id: string) => void; close: () => void }) {
  const { pages } = useData();
  const choices = choicesFrom(pages, (p) => !isContainer(p) && !skip.has(p.id)).sort((a, b) => b.page!.updatedAt - a.page!.updatedAt);
  return <Picker title={title} choices={choices} empty="There are no other notes yet." onPick={(id) => id && onPick(id)} close={close} />;
}
export const pickNote = (title: string, skip: ReadonlySet<string>, onPick: (id: string) => void): void =>
  show((close) => <NotePicker title={title} skip={skip} onPick={onPick} close={close} />);

function MovePicker({ page, close }: { page: Page; close: () => void }) {
  const { store } = useSession();
  const { pages } = useData();
  const inside = choicesFrom(pages, (p) => p.id !== page.parentId && canMove(pages, page, p.id)).sort((a, b) => Number(isContainer(b.page!)) - Number(isContainer(a.page!)));
  const top: Choice[] = isContainer(page) && page.parentId !== null ? [{ id: null, page: null, title: 'Make it a notebook', where: '' }] : [];
  const from = page.parentId;
  const move = (to: string | null) => {
    movePage(store, page, to).then(
      () => toast(`Moved ${titleOf(page)}`, async () => void (await movePage(store, store.get().pages.find((p) => p.id === page.id) ?? page, from))),
      report,
    );
  };
  return <Picker title={`Move ${titleOf(page)} to`} choices={[...top, ...inside]} empty="There's no other notebook or folder yet." onPick={move} close={close} />;
}
export const pickPlaceFor = (page: Page): void => show((close) => <MovePicker page={page} close={close} />);
