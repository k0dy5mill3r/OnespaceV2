import { useState } from 'react';
import type { Page } from '../../data/model';
import { findIcons } from '../../data/pageIcons';
import { colorOf, customColor, editPage, hexOfColor, isCustomColor, PAGE_COLORS, titleOf } from '../../data/pages';
import { useData, useSession } from '../session';
import { run, show } from '../ui/host';
import { Icon } from '../ui/Icon';
import { Button, Drawer } from '../ui/overlays';
import { colorCss, EmojiInput } from '../ui/parts';
import { PageTile } from './pickers';

type Look = Pick<Page, 'icon' | 'coverColor'>;

const dot = (css: string) => `linear-gradient(140deg, color-mix(in srgb, ${css} 55%, white), ${css})`;
const swatchClass = 'block size-8 rounded-full outline-2 outline-offset-2 outline-transparent peer-checked:outline-on-surface peer-focus-visible:outline-primary';

/** "Customize icon & color": 11 colors and a custom one, the curated icons by group, any emoji, and back to the default. */
function IconColor({ page: initial, close }: { page: Page; close: () => void }) {
  const { store } = useSession();
  const page = useData().pages.find((p) => p.id === initial.id) ?? initial;
  const [look, setLook] = useState<Look>({ icon: page.icon, coverColor: page.coverColor });
  const [query, setQuery] = useState('');
  const [typed, setTyped] = useState('');
  const color = colorOf({ ...page, ...look });
  const custom = isCustomColor(color) ? hexOfColor(color) : '#7c6df0';
  const save = run(async () => {
    await editPage(store, page.id, look);
    close();
  });
  const groups = findIcons(query);
  return (
    <Drawer
      title="Customize icon & color" onClose={close}
      actions={<><Button onClick={() => setLook({ icon: null, coverColor: null })}>Reset to default</Button><Button onClick={close}>Cancel</Button><Button kind="filled" onClick={save}>Save</Button></>}
    >
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <PageTile page={page} look={look} size={56} />
          <span className="min-w-0 truncate text-lg font-semibold">{titleOf(page)}</span>
        </div>
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-on-surface-variant">Color accent</legend>
          <div className="flex flex-wrap gap-2.5">
            {PAGE_COLORS.map(([name, c]) => (
              <label key={name} title={name} className="cursor-pointer">
                <input type="radio" name="page-color" aria-label={name} className="peer sr-only" checked={color === c} onChange={() => setLook({ ...look, coverColor: c })} />
                <span className={swatchClass} style={{ background: dot(colorCss(c)) }} />
              </label>
            ))}
            <label title="Custom color" className="relative cursor-pointer">
              <input type="color" aria-label="Custom color" className="peer absolute inset-0 size-full cursor-pointer opacity-0" value={custom} onChange={(e) => setLook({ ...look, coverColor: customColor(e.target.value) })} />
              <span
                className={`grid ${swatchClass} place-items-center text-on-surface-variant ${isCustomColor(color) ? 'outline-on-surface' : 'border-2 border-dashed border-outline'}`}
                style={isCustomColor(color) ? { background: dot(custom) } : undefined}
              >
                {!isCustomColor(color) && <Icon name="plus" size={16} />}
              </span>
            </label>
          </div>
        </fieldset>
        <input className="field" type="search" aria-label="Search icons" placeholder="Search icons" data-autofocus value={query} onChange={(e) => setQuery(e.target.value)} />
        {groups.length === 0 && <p className="text-center text-on-surface-variant">No icon by that name. Type any emoji below.</p>}
        {groups.map(([group, icons]) => (
          <section key={group}>
            <h3 className="mb-1.5 text-sm font-medium text-on-surface-variant">{group}</h3>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(48px,1fr))] gap-1.5" role="group" aria-label={group}>
              {icons.map((i) => {
                const chosen = look.icon === i.icon && (i.color === undefined || color === i.color);
                return (
                  <button
                    key={i.name} type="button" title={i.name} aria-label={i.name} aria-pressed={chosen}
                    onClick={() => setLook({ icon: i.icon, coverColor: i.color ?? look.coverColor })}
                    className="grid place-items-center rounded-2xl p-1 hover:bg-card-hover aria-pressed:bg-primary-soft"
                  >
                    <PageTile page={page} look={{ icon: i.icon, coverColor: i.color ?? look.coverColor }} size={40} />
                  </button>
                );
              })}
            </div>
          </section>
        ))}
        <div className="flex items-end gap-3">
          <EmojiInput value={typed} onChange={setTyped} />
          <Button kind="soft" disabled={typed === ''} onClick={() => setLook({ ...look, icon: typed })}>Use this emoji</Button>
        </div>
        <p className="text-sm text-on-surface-variant">Any emoji works: the keyboard's emoji key on a phone, Windows + . on Windows, Control + Command + Space on a Mac.</p>
      </div>
    </Drawer>
  );
}

export const customizeLook = (page: Page): void => show((close) => <IconColor page={page} close={close} />);
