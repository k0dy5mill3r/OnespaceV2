import { useId, useRef, type CSSProperties, type KeyboardEvent, type MouseEventHandler, type PointerEvent, type ReactNode } from 'react';
import type { Nearness } from '../../data/countdowns';
import { atMinutes, fromDateInput, fromTimeInput, minutesOf, toDateInput, toTimeInput } from '../../data/dates';
import type { Page } from '../../data/model';
import { colorOf, hexOfColor, isCustomColor } from '../../data/pages';
import { setPref, toggleNav, useFullNote, useLayout, usePrefs } from '../layout';
import { groupOf, hrefFor, useRoute, VIEWS, type Route, type View } from '../router';
import { useSession } from '../session';
import { Icon, type IconName } from './Icon';
import { IconButton } from './overlays';

export const accent = (index: number): string => `var(--color-accent-${((index % 8) + 8) % 8})`;
/** A page's color as CSS, the four newer ones and custom colors included. */
export const colorCss = (color: number): string => (isCustomColor(color) ? hexOfColor(color) : color >= 8 && color < 12 ? `var(--color-accent-${color})` : accent(color));
export const pageAccent = (page: Page): string => colorCss(colorOf(page));

// ---------- Page structure

/** A view's list beside what's open in it, or one at a time where both don't fit. */
export function Panes({ list, detail, open, wideList = false }: { list: ReactNode; detail: ReactNode; open: boolean; wideList?: boolean }) {
  const { twoPane, size } = useLayout();
  const full = useFullNote();
  if (!twoPane && !open) return <div className="flex min-w-0 flex-1 flex-col">{list}</div>;
  // What's open keeps its place here, so turning a tablet or going full screen doesn't start it afresh.
  const alone = !twoPane || full;
  return (
    <>
      {alone ? null : wideList ? <div className="flex min-w-0 flex-1 flex-col">{list}</div> : <ListPane>{list}</ListPane>}
      <div className={wideList && !alone ? 'flex w-[clamp(19rem,36%,26rem)] shrink-0 flex-col' : 'flex min-w-0 flex-1 flex-col'}>
        <Sheet flat={size === 'phone' || full}>{detail}</Sheet>
      </div>
    </>
  );
}

/** The narrowest and widest a list may be dragged to. */
const widthFor = (px: number) => Math.round(Math.min(Math.max(px, 240), Math.max(240, Math.min(640, window.innerWidth * 0.5))));

/** The list, with a handle on its right edge to drag it wider or narrower. Double-click the handle for the usual width. */
function ListPane({ children }: { children: ReactNode }) {
  const { listWidth } = usePrefs();
  const pane = useRef<HTMLDivElement>(null);
  const start = useRef<number | null>(null);
  const widthAt = (x: number) => widthFor(x - pane.current!.getBoundingClientRect().left);
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = e.clientX;
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (start.current !== null) pane.current!.style.width = `${widthAt(e.clientX)}px`;
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (start.current === null) return;
    start.current = null;
    setPref('listWidth', widthAt(e.clientX));
  };
  // The drag stopped some other way: keep the width it reached.
  const lost = () => {
    if (start.current === null) return;
    start.current = null;
    setPref('listWidth', widthFor(pane.current!.getBoundingClientRect().width));
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowLeft' ? -24 : e.key === 'ArrowRight' ? 24 : 0;
    if (step === 0) return;
    e.preventDefault();
    setPref('listWidth', widthFor(pane.current!.getBoundingClientRect().width + step));
  };
  const width = listWidth === null ? undefined : widthFor(listWidth);
  return (
    <div ref={pane} className={`relative flex min-w-0 shrink-0 flex-col ${width === undefined ? 'w-[clamp(20rem,30%,23rem)]' : ''}`} style={width === undefined ? undefined : { width }}>
      {children}
      <div
        role="separator" aria-orientation="vertical" aria-label="Resize the list" aria-valuenow={width ?? 0} tabIndex={0}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onLostPointerCapture={lost} onDoubleClick={() => setPref('listWidth', null)} onKeyDown={key}
        className="group/resize absolute inset-y-2 -right-1.5 z-10 flex w-3 cursor-col-resize touch-none justify-center outline-none"
      >
        <span className="w-0.5 rounded-full group-hover/resize:bg-primary group-focus-visible/resize:bg-primary group-active/resize:bg-primary" />
      </div>
    </div>
  );
}

/** The raised sheet that holds what's open, on the canvas that holds everything else. */
const Sheet = ({ children, flat = false }: { children: ReactNode; flat?: boolean }) => (
  <div className={`sheet flex min-h-0 flex-1 flex-col overflow-hidden bg-surface ${flat ? '' : 'my-2 mr-2 rounded-card border border-line'}`}>{children}</div>
);

interface BarProps {
  title: ReactNode;
  children?: ReactNode;
  /** Shown only where the list and the open item take turns. */
  onBack?: (() => void) | undefined;
  /** Beside another pane, whose bar already has the way to the rest of the app. */
  inner?: boolean;
  /** A "Search everything" box takes the title's place, as on 1.39.2's Today. */
  searchBox?: boolean;
}

/** The top of a pane: its title, then its actions. With bottom tabs, a tab's views get a segmented switch under it. */
export function Bar({ title, children, onBack, inner = false, searchBox = false }: BarProps) {
  const { twoPane, nav } = useLayout();
  const { search } = useSession();
  const { view } = useRoute();
  const outer = !onBack && !inner;
  const box = outer && searchBox;
  const group = outer && nav === 'tabs' ? groupOf(view) : undefined;
  return (
    <>
      <header className="flex min-h-16 shrink-0 items-center gap-1 px-3 pt-[env(safe-area-inset-top)] md:pt-0">
        {onBack && !twoPane ? <IconButton icon="back" label="Back" onClick={onBack} /> : outer && nav === 'hidden' ? <IconButton icon="sidebar" label="Show the sidebar" onClick={toggleNav} /> : <span className={box ? 'w-1' : 'w-2'} />}
        {box ? (
          <button type="button" onClick={search} className="mr-1 flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-3xl bg-search px-3.5 text-left text-on-surface-variant">
            <Icon name="search" />
            <span className="truncate">Search everything</span>
          </button>
        ) : (
          <div className="min-w-0 flex-1 truncate text-[22px] font-semibold tracking-[-0.2px]">{title}</div>
        )}
        {outer && nav === 'tabs' && !box && <IconButton icon="search" label="Search" onClick={search} />}
        {children}
      </header>
      {group && group.length > 1 && <Segmented views={group} current={view} />}
    </>
  );
}

/** Material's segmented buttons, as 1.39.2 switched between Reminders and Projects, or Calendar and Countdowns. */
const Segmented = ({ views, current }: { views: View[]; current: Route['view'] }) => (
  <nav aria-label="Views in this tab" className="flex shrink-0 px-4 pb-2">
    {views.map((v, i) => (
      <a
        key={v} href={hrefFor(v)} aria-current={v === current ? 'page' : undefined}
        className={`flex h-10 min-w-0 flex-1 items-center justify-center gap-1.5 border border-outline px-2 text-sm font-semibold ${i === 0 ? 'rounded-l-full' : '-ml-px'} ${i === views.length - 1 ? 'rounded-r-full' : ''} ${v === current ? 'bg-indicator text-on-indicator' : 'text-on-surface'}`}
      >
        {v === current && <Icon name="check" size={18} />}
        <span className="truncate">{VIEWS[v].label}</span>
      </a>
    ))}
  </nav>
);

/** The scrolling part of a pane, no wider than is comfortable to read. */
export const Body = ({ children, narrow = false }: { children: ReactNode; narrow?: boolean }) => (
  <div className="scroll min-h-0 flex-1">
    <div className={`mx-auto space-y-6 px-5 pt-1 pb-10 ${narrow ? 'max-w-full' : 'max-w-3xl md:px-8'}`}>{children}</div>
  </div>
);

/** Onespace's section header: accent bar, title, count, action. */
export function Section({ title, count, color, action, children, danger }: { title: string; count?: number | undefined; color?: string; action?: ReactNode; children: ReactNode; danger?: boolean | undefined }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <div className="mb-2 flex min-h-10 items-center gap-2.5">
        <span aria-hidden className="h-[22px] w-1 shrink-0 rounded-full" style={{ background: danger ? 'var(--color-error)' : (color ?? 'var(--color-primary)') }} />
        <h2 id={id} className={`min-w-0 truncate text-[22px] leading-7 font-semibold tracking-[-0.2px] ${danger ? 'text-error' : ''}`}>
          {title}
        </h2>
        {count !== undefined && <span className="text-sm font-semibold text-on-surface-variant">{count}</span>}
        <span className="-mx-2.5 flex-1" />
        {action}
      </div>
      {children}
    </section>
  );
}

export const TextButton = ({ children, onClick, icon }: { children: ReactNode; onClick: (event: React.MouseEvent<HTMLButtonElement>) => void; icon?: IconName }) => (
  <button type="button" onClick={onClick} className="-mr-2 inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-semibold whitespace-nowrap text-primary hover:bg-primary/10">
    {icon && <Icon name={icon} size={16} />}
    {children}
  </button>
);

/** A neutral rounded square behind a symbol. Color stays in pills and progress. */
export const Tile = ({ children, size = 40 }: { children: ReactNode; size?: number }) => (
  <span aria-hidden className="grid shrink-0 place-items-center overflow-hidden rounded-tile bg-tile text-on-surface" style={{ width: size, height: size, fontSize: size * 0.48 }}>
    {children}
  </span>
);

export const Pill = ({ children, color, icon }: { children: ReactNode; color?: string; icon?: IconName }) => (
  <span className="pill" style={color ? ({ '--tone': color } as CSSProperties) : undefined}>
    {icon && <Icon name={icon} size={14} />}
    {children}
  </span>
);

/** The pill's colors for how near a day is: [background, text], light and dark. `late` is past due. */
export const NEAR_COLORS: Record<Nearness | 'late', [string, string]> = {
  late: ['light-dark(#FEF2F2, #4a1d1d)', 'light-dark(#DC2626, #fca5a5)'],
  week: ['light-dark(#EEF2FF, #2e2f6b)', 'light-dark(#6366F1, #a5b4fc)'],
  fortnight: ['light-dark(#ECFDF5, #0d3b2e)', 'light-dark(#059669, #6ee7b7)'],
  month: ['light-dark(#FFF7ED, #47260f)', 'light-dark(#EA580C, #fdba74)'],
  later: ['light-dark(#F1F5F9, #2c3440)', 'light-dark(#64748B, #cbd5e1)'],
};

/** Grid for NearCards: one column on phones and narrow panes, more where they fit. */
export const nearGrid = 'grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-2 sm:gap-3';

/**
 * One low 68px tile, all the same size, as countdowns have: a tinted icon square, title over a line, a pill by nearness and a 3px bar.
 * `bar` is 0–1, or null for none. An `icon` that's a photo fills its square.
 */
export function NearCard({ href, selected = false, onContextMenu, icon, tint, title, after, line, pill, tone, bar }: {
  href: string; selected?: boolean; onContextMenu?: MouseEventHandler; icon: ReactNode; tint: string; title: string; after?: ReactNode;
  line: ReactNode; pill: string | null; tone: Nearness | 'late'; bar: number | null;
}) {
  const [background, color] = NEAR_COLORS[tone];
  return (
    <a
      href={href} aria-current={selected ? 'page' : undefined} onContextMenu={onContextMenu}
      className={`relative flex h-[68px] min-w-0 items-center gap-3 overflow-hidden rounded-2xl px-3 ${selected ? 'bg-primary-soft' : 'bg-card hover:bg-card-hover'}`}
    >
      <span aria-hidden className="grid size-[38px] shrink-0 place-items-center overflow-hidden rounded-xl text-xl leading-none" style={{ background: `color-mix(in srgb, ${tint} 12%, transparent)`, color: tint }}>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1 truncate font-semibold">
          <span className="truncate">{title}</span>
          {after}
        </span>
        <span className="block truncate text-[13px] text-on-surface-variant">{line}</span>
      </span>
      {pill && <span className="shrink-0 rounded-full px-2.5 py-1 text-[13px] font-semibold whitespace-nowrap tabular-nums" style={{ background, color }}>{pill}</span>}
      {bar !== null && (
        <span aria-hidden className="absolute inset-x-0 bottom-0 h-[3px] bg-on-surface/6">
          <span className="block h-full rounded-r-full" style={{ width: `${Math.min(1, Math.max(0, bar)) * 100}%`, background: color }} />
        </span>
      )}
    </a>
  );
}

export const rowClass = (selected = false): string =>
  `group flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left ${selected ? 'bg-primary-soft' : 'hover:bg-card-hover'}`;

// ---------- The orbit: an open ring that closes as something completes

export function Ring({ value, size = 44, color = 'var(--color-primary)', width = 4, children }: { value: number; size?: number; color?: string; width?: number; children?: ReactNode }) {
  const r = (size - width) / 2 - 1;
  const length = 2 * Math.PI * r;
  const part = Math.min(1, Math.max(0, value));
  const angle = part * 2 * Math.PI;
  const center = size / 2;
  return (
    <span className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} aria-hidden className="absolute inset-0">
        <circle cx={center} cy={center} r={r} fill="none" stroke="var(--color-tile)" strokeWidth={width} />
        <circle
          cx={center} cy={center} r={r} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" className="ring-value"
          strokeDasharray={length} strokeDashoffset={length * (1 - part)} transform={`rotate(-90 ${center} ${center})`} opacity={part === 0 ? 0 : 1}
        />
        {part > 0 && part < 1 && size >= 60 && (
          <circle cx={center + r * Math.sin(angle)} cy={center - r * Math.cos(angle)} r={width * 0.95} fill={color} stroke="var(--color-surface)" strokeWidth="2" />
        )}
      </svg>
      <span className="relative text-center leading-none">{children}</span>
    </span>
  );
}

/** Round check button. Filling it in is the same gesture everywhere. */
export const Check = ({ done, label, color, onClick }: { done: boolean; label: string; color?: string | undefined; onClick: () => void }) => (
  <button
    type="button" role="checkbox" aria-checked={done} aria-label={label}
    onClick={(event) => {
      event.stopPropagation();
      onClick();
    }}
    className="group/check -m-2 grid size-10 shrink-0 place-items-center rounded-full"
  >
    <span
      className={`grid size-[22px] place-items-center rounded-full border-2 transition-colors ${done ? 'border-transparent text-surface' : 'text-transparent group-hover/check:text-on-surface-variant'}`}
      style={done ? { background: color ?? 'var(--color-primary)' } : { borderColor: color ?? 'color-mix(in srgb, var(--color-on-surface-variant) 70%, transparent)' }}
    >
      <Icon name="check" size={14} />
    </span>
  </button>
);

/** Each view's symbol, what it's for, and the way to start. */
export function Empty({ icon, title, children, action }: { icon: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center px-4 py-12 text-center">
      <span className="grid size-[88px] place-items-center rounded-full bg-primary-soft text-on-primary-soft">
        <Icon name={icon} size={40} />
      </span>
      <h2 className="mt-5 text-xl font-semibold text-balance">{title}</h2>
      {children && <p className="mt-1.5 text-pretty text-on-surface-variant">{children}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

// ---------- Form fields

export const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="block">
    <span className="mb-1 block text-sm font-medium text-on-surface-variant">{label}</span>
    {children}
  </label>
);
export const Form = ({ children }: { children: ReactNode }) => <div className="space-y-4">{children}</div>;
export const Pair = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-2 gap-3">{children}</div>;

export const TextInput = ({ label, value, onChange, placeholder, autoFocus, inputMode, secret }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string; autoFocus?: boolean; inputMode?: 'decimal' | 'numeric'; secret?: boolean }) => (
  <Field label={label}>
    <input className="field" type={secret ? 'password' : 'text'} autoComplete={secret ? 'new-password' : undefined} value={value} placeholder={placeholder} data-autofocus={autoFocus || undefined} inputMode={inputMode} onChange={(e) => onChange(e.target.value)} />
  </Field>
);

export const TextArea = ({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) => (
  <Field label={label}>
    <textarea className="field field-sizing-content min-h-20" value={value} onChange={(e) => onChange(e.target.value)} />
  </Field>
);

/** A whole number, or null when empty. Keeps the old value while what's typed isn't a number. */
export const NumberInput = ({ label, value, onChange, min = 0 }: { label: string; value: number | null; onChange: (value: number | null) => void; min?: number }) => (
  <Field label={label}>
    <input
      className="field" inputMode="numeric" value={value ?? ''}
      onChange={(e) => {
        const digits = e.target.value.replace(/\D/g, '').slice(0, 9);
        onChange(digits === '' ? null : Math.max(min, Number(digits)));
      }}
    />
  </Field>
);

export const Select = <T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void }) => (
  <Field label={label}>
    <select className="field" value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map(([v, text]) => (
        <option key={v} value={v}>
          {text}
        </option>
      ))}
    </select>
  </Field>
);

/** Local midnight of the chosen day, or null when cleared. */
export const DateInput = ({ label, value, onChange }: { label: string; value: number | null; onChange: (day: number | null) => void }) => (
  <Field label={label}>
    <input type="date" className="field" value={toDateInput(value)} onChange={(e) => onChange(fromDateInput(e.target.value))} />
  </Field>
);

/** A time on the day `at` falls on. */
export const TimeInput = ({ label, at, set, onChange }: { label: string; at: number; set: boolean; onChange: (at: number | null) => void }) => (
  <Field label={label}>
    <input
      type="time" className="field" value={set ? toTimeInput(minutesOf(at)) : ''}
      onChange={(e) => {
        const minutes = fromTimeInput(e.target.value);
        onChange(minutes === null ? null : atMinutes(at, minutes));
      }}
    />
  </Field>
);

export const Toggle = ({ label, detail, value, onChange }: { label: string; detail?: string; value: boolean; onChange: (value: boolean) => void }) => (
  <label className="flex min-h-11 cursor-pointer items-center gap-4">
    <span className="flex-1">
      <span className="block font-medium">{label}</span>
      {detail && <span className="block text-sm text-on-surface-variant">{detail}</span>}
    </span>
    {/* oxlint-disable-next-line jsx-a11y/role-has-required-aria-props -- a checkbox tells its own state */}
    <input type="checkbox" role="switch" className="peer sr-only" checked={value} onChange={(e) => onChange(e.target.checked)} />
    <span
      aria-hidden
      className="relative h-7 w-12 shrink-0 rounded-full bg-tile transition-colors peer-checked:bg-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary after:absolute after:top-1 after:left-1 after:size-5 after:rounded-full after:bg-raised after:transition-transform peer-checked:after:translate-x-5"
    />
  </label>
);

export function Choices<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void }) {
  const name = useId();
  return (
    <fieldset className="flex flex-wrap gap-1 rounded-2xl bg-card p-1">
      <legend className="sr-only">{label}</legend>
      {options.map(([v, text]) => (
        <label key={v} className="flex-1 cursor-pointer">
          <input type="radio" name={name} className="peer sr-only" checked={v === value} onChange={() => onChange(v)} />
          <span className="block rounded-xl px-3 py-2 text-center text-sm font-medium whitespace-nowrap text-on-surface-variant peer-checked:bg-primary-soft peer-checked:text-on-surface peer-focus-visible:outline-2 peer-focus-visible:outline-primary hover:text-on-surface">
            {text}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

const COLOR_NAMES = ['Iris', 'Rose', 'Amber', 'Fern', 'Sky', 'Teal', 'Cocoa', 'Slate'];

/** The 8 accents, or `colors` (a page's 11, `PAGE_COLORS`). */
export function ColorInput({ value, onChange, colors }: { value: number; onChange: (index: number) => void; colors?: readonly (readonly [string, number])[] }) {
  const name = useId();
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-medium text-on-surface-variant">Color</legend>
      <div className="-mx-1 flex flex-wrap">
        {(colors ?? COLOR_NAMES.map((color, i) => [color, i] as const)).map(([color, i]) => (
          <label key={color} title={color} className="cursor-pointer p-1">
            <input type="radio" name={name} aria-label={color} className="peer sr-only" checked={i === value} onChange={() => onChange(i)} />
            <span className="block size-7 rounded-full border-3 border-raised outline-2 outline-transparent peer-checked:outline-on-surface peer-focus-visible:outline-primary" style={{ background: colorCss(i) }} />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** One emoji. Typing another replaces it. */
export const EmojiInput = ({ value, onChange }: { value: string; onChange: (emoji: string) => void }) => (
  <Field label="Emoji">
    <input
      className="field w-16 text-center text-xl" value={value}
      onFocus={(e) => e.target.select()}
      onChange={(e) => onChange([...graphemes.segment(e.target.value.trim())].at(-1)?.segment ?? '')}
    />
  </Field>
);
