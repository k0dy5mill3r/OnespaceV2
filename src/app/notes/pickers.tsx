import { useEffect, useId, useState } from 'react';
import type { Page } from '../../data/model';
import { canMove, glyphOf, iconOf, INKED_SQL, type PageGlyph, isContainer, movePage, pageTree, titleOf } from '../../data/pages';
import { matchesAll } from '../../data/search';
import { useData, useSession } from '../session';
import { report, show, toast } from '../ui/host';
import { Icon } from '../ui/Icon';
import { Drawer } from '../ui/overlays';
import { pageAccent, rowClass, Tile } from '../ui/parts';

interface Choice {
  id: string | null;
  title: string;
  where: string;
  page: Page | null;
}

/** Notes with handwriting, asked once for each state of the data. */
const inkedFor = new WeakMap<readonly Page[], Promise<ReadonlySet<string>>>();
let lastInked: ReadonlySet<string> = new Set();
function useInked(): ReadonlySet<string> {
  const { store } = useSession();
  const { pages } = useData();
  const [ids, setIds] = useState(lastInked);
  useEffect(() => {
    let current = true;
    let found = inkedFor.get(pages);
    if (!found) {
      found = store.db.query<{ id: string }>(INKED_SQL).then((rows) => new Set(rows.map((r) => r.id)));
      inkedFor.set(pages, found);
    }
    found.then((set) => {
      lastInked = set;
      if (current) setIds(set);
    }, report);
    return () => {
      current = false;
    };
  }, [store, pages]);
  return ids;
}

/** A page's icon on its own, with no plate; the folder symbol takes the page's color. `look` shows a choice before it's saved. */
export function PageTile({ page, size = 36, look }: { page: Page; size?: number; look?: Pick<Page, 'icon' | 'coverColor'> }) {
  const inked = useInked().has(page.id);
  const shown = look ? { ...page, ...look } : page;
  const glyph = glyphOf(shown, inked);
  const tint = pageAccent(shown);
  return (
    <span aria-hidden className="grid shrink-0 place-items-center leading-none" style={{ width: size, height: size, fontSize: size * 0.72, color: tint }}>
      {glyph ? <Glyph glyph={glyph} color={tint} size={Math.round(size * 0.86)} /> : iconOf(shown, inked)}
    </span>
  );
}

const HONEY: [string, string] = ['#FCD34D', '#FB923C'];
const SKY = 'light-dark(#7DD3FC, #38BDF8)';

/** The soft-gradient journal, folder or note sheet (`glyphOf`), drawn in the page's color; the gold folder is always honey. */
function Glyph({ glyph, color, size }: { glyph: PageGlyph; color: string; size: number }) {
  const id = `glyph${useId().replace(/[^\w-]/g, '')}`;
  const [from, to] = glyph === 'gold-folder' ? HONEY : [`color-mix(in srgb, ${color} 50%, white)`, color];
  const fill = `url(#${id})`;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0" style={{ stopColor: from }} />
          <stop offset="1" style={{ stopColor: to }} />
        </linearGradient>
      </defs>
      {glyph === 'notebook' && (
        <>
          <rect x="4.5" y="2.5" width="15" height="19" rx="3" fill={fill} />
          <rect x="4.5" y="2.5" width="4" height="19" rx="2" style={{ fill: to }} opacity="0.55" />
          <rect x="11" y="7" width="6" height="2.2" rx="1.1" fill="white" opacity="0.85" />
        </>
      )}
      {(glyph === 'folder' || glyph === 'gold-folder') && (
        <>
          <path d="M2.5 6.5a2.5 2.5 0 0 1 2.5-2.5h4.2l2.2 2.2H19a2.5 2.5 0 0 1 2.5 2.5v1H2.5z" style={{ fill: to }} opacity="0.75" />
          <rect x="2.5" y="8" width="19" height="12" rx="2.6" fill={fill} />
        </>
      )}
      {(glyph === 'note' || glyph === 'inked') && (
        <>
          <path d="M6.5 2.5h8l4.5 4.5v12a2.5 2.5 0 0 1-2.5 2.5h-10A2.5 2.5 0 0 1 4 19V5a2.5 2.5 0 0 1 2.5-2.5z" style={{ fill: 'light-dark(#ffffff, #e8eef5)', stroke: 'light-dark(#cbd5e1, #94a3b8)' }} strokeWidth="1" />
          <path d="M14.5 2.5V5.5a1.5 1.5 0 0 0 1.5 1.5h3z" style={{ fill: 'light-dark(#e2e8f0, #b6c2d1)' }} />
          {[10.5, 13.5, 16.5].map((y, i) => <rect key={y} x="7" y={y} width={i === 2 ? 5 : 9} height="1.5" rx="0.75" style={{ fill: SKY }} />)}
          {glyph === 'inked' && (
            <>
              <circle cx="18" cy="18" r="5" style={{ fill: color }} />
              <path d="M15.8 20.2l.5-1.9 2.9-2.9 1.4 1.4-2.9 2.9z" fill="white" />
            </>
          )}
        </>
      )}
    </svg>
  );
}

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
