import { useState } from 'react';
import { daysBetween, formatDate, startOfDay } from '../../data/dates';
import { ASSET_CATEGORIES, INTERVAL_UNITS, LOG_KINDS, newId, type Asset, type AssetCategory, type AssetIcon, type IntervalUnit, type UpkeepLog, type UpkeepTask } from '../../data/model';
import { distanceUnit, formatDistance, formatMoney, moneyInput, parseMoney } from '../../data/region';
import { remove, update, upsert } from '../../data/store';
import {
  ASSET_PHOTOS, CATEGORY_LABELS, completeTask, countdownText, draftTask, dueDateText, GENERAL_ID, intervalLabel, itemLine, LOG_COLORS, LOG_LABELS, quickTasks, saveLog, setAssetIcon, upkeepItems,
  type DueStatus, type DueTask, type UpkeepItem,
} from '../../data/upkeep';
import { askForAlerts } from '../alerts';
import { IconButtonTile, IconTile, type IconChoice } from '../iconPicker';
import { useLayout } from '../layout';
import { go, hrefFor } from '../router';
import { useData, useNow, useSession, type Session } from '../session';
import { confirm, contextMenu, menuButton, report, run, show, toast, type MenuEntry } from '../ui/host';
import { Icon, type IconName } from '../ui/Icon';
import { Button, Drawer, IconButton } from '../ui/overlays';
import { accent, Bar, Body, Choices, DateInput, Empty, Field, Form, NumberInput, Pair, Panes, Pill, Ring, rowClass, Section, Select, TextArea, TextButton, TextInput, Tile, Toggle } from '../ui/parts';

export const STATUS_COLORS: Record<DueStatus, string> = { OVERDUE: 'var(--color-error)', TODAY: accent(2), SOON: accent(2), LATER: accent(3) };
const ICONS: Record<AssetCategory, string> = { APPLIANCE: '🧺', HVAC: '🌡️', PLUMBING: '🚰', ELECTRICAL: '💡', ROOF_EXTERIOR: '🏠', YARD: '🌳', VEHICLE: '🚗', SAFETY: '🧯', OTHER: '📦' };
/** The item's chosen emoji or photo, else its kind's emoji. */
const iconOf = (icons: readonly AssetIcon[], asset: Asset | null): IconChoice => {
  const own = asset && icons.find((i) => i.id === asset.id);
  return { emoji: own?.emoji || (asset ? ICONS[asset.category] : '🏡'), iconPhoto: own?.iconPhoto ?? null };
};
const UNITS: Record<IntervalUnit, string> = { DAYS: 'days', WEEKS: 'weeks', MONTHS: 'months', YEARS: 'years' };

// ---------- Forms: these save with a button, since several fields belong together

function useDraft<T>(initial: T | (() => T)): [T, (changes: Partial<T>) => void] {
  const [value, setValue] = useState(initial);
  return [value, (changes) => setValue((v) => ({ ...v, ...changes }))];
}

const SaveBar = ({ close, ready, save, label }: { close: () => void; ready: boolean; save: () => void; label: string }) => (
  <>
    <Button onClick={close}>Cancel</Button>
    <Button kind="filled" disabled={!ready} onClick={save}>
      {label}
    </Button>
  </>
);

const AssetSelect = ({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) => (
  <Select label="For" value={value ?? ''} options={[['', 'Around the house'], ...useData().assets.map((a) => [a.id, a.name || 'Untitled item'] as const)]} onChange={(id) => onChange(id || null)} />
);

function AssetForm({ asset, close }: { asset: Asset | null; close: () => void }) {
  const { store, platform } = useSession();
  const saved = store.get().asset_icons.find((i) => i.id === asset?.id) ?? null;
  // Unset, the icon follows the kind.
  const [own, setOwn] = useState({ emoji: saved?.emoji ?? null, iconPhoto: saved?.iconPhoto ?? null });
  /** A photo picked here and not saved. */
  const forget = (file: string | null) => void (file && file !== saved?.iconPhoto && platform.files.remove(`${ASSET_PHOTOS}/${file}`).catch(report));
  const cancel = () => {
    forget(own.iconPhoto);
    close();
  };
  const [a, set] = useDraft<Asset>(
    () => asset ?? {
      id: newId(), name: '', category: 'APPLIANCE', location: '', brand: '', model: '', serial: '', purchasedAt: null, warrantyUntil: null, notes: '', createdAt: Date.now(),
      year: null, plate: '', odometer: null, odometerAt: null,
    },
  );
  const vehicle = a.category === 'VEHICLE';
  const save = run(async () => {
    await store.write([upsert('assets', { ...a, name: a.name.trim(), odometerAt: a.odometer === asset?.odometer ? a.odometerAt : a.odometer === null ? null : Date.now() })]);
    if (own.emoji !== (saved?.emoji ?? null) || own.iconPhoto !== (saved?.iconPhoto ?? null)) await setAssetIcon(store, platform, a.id, own);
    close();
    go('upkeep', a.id);
  });
  return (
    <Drawer title={asset ? 'Edit item' : 'New item'} onClose={cancel} actions={<SaveBar close={cancel} ready={a.name.trim() !== ''} save={save} label={asset ? 'Save' : 'Add item'} />}>
      <Form>
        <div className="grid grid-cols-[3.5rem_1fr] items-end gap-3">
          <IconButtonTile
            value={{ emoji: own.emoji || ICONS[a.category], iconPhoto: own.iconPhoto }} dir={ASSET_PHOTOS} label="Choose an icon"
            onPick={(icon) => {
              if (icon.iconPhoto !== own.iconPhoto) forget(own.iconPhoto);
              // The kind's own emoji isn't a choice of its own: it follows the kind.
              setOwn({ emoji: icon.emoji === ICONS[a.category] ? null : icon.emoji, iconPhoto: icon.iconPhoto });
            }}
          />
          <TextInput label="Name" value={a.name} autoFocus={!asset} placeholder="Furnace, dishwasher, truck…" onChange={(name) => set({ name })} />
        </div>
        <Select label="Kind" value={a.category} options={ASSET_CATEGORIES.map((c) => [c, CATEGORY_LABELS[c]] as const)} onChange={(category) => set({ category })} />
        {!vehicle && <TextInput label="Where it is" value={a.location} onChange={(location) => set({ location })} />}
        <Pair>
          <TextInput label={vehicle ? 'Make' : 'Brand'} value={a.brand} onChange={(brand) => set({ brand })} />
          <TextInput label="Model" value={a.model} onChange={(model) => set({ model })} />
        </Pair>
        {vehicle && (
          <>
            <Pair>
              <NumberInput label="Year" value={a.year} onChange={(year) => set({ year })} />
              <TextInput label="Plate" value={a.plate} onChange={(plate) => set({ plate })} />
            </Pair>
            <NumberInput label={`Odometer (${distanceUnit()})`} value={a.odometer} onChange={(odometer) => set({ odometer })} />
          </>
        )}
        <TextInput label={vehicle ? 'VIN' : 'Serial number'} value={a.serial} onChange={(serial) => set({ serial })} />
        <Pair>
          <DateInput label="Bought" value={a.purchasedAt} onChange={(purchasedAt) => set({ purchasedAt })} />
          <DateInput label="Warranty until" value={a.warrantyUntil} onChange={(warrantyUntil) => set({ warrantyUntil })} />
        </Pair>
        <TextArea label="Details" value={a.notes} onChange={(notes) => set({ notes })} />
      </Form>
    </Drawer>
  );
}
export const newAsset = (): void => show((close) => <AssetForm asset={null} close={close} />);

function TaskForm({ task, asset, close }: { task: UpkeepTask | null; asset: Asset | null; close: () => void }) {
  const session = useSession();
  const { assets, upkeep_tasks } = useData();
  const [t, set] = useDraft<UpkeepTask>(() => task ?? draftTask(asset));
  const owner = assets.find((a) => a.id === t.assetId) ?? null;
  const vehicle = owner?.category === 'VEHICLE';
  const have = new Set(upkeep_tasks.filter((o) => o.assetId === t.assetId).map((o) => o.title.toLowerCase()));
  const ideas = task ? [] : quickTasks(vehicle).filter((q) => !have.has(q.title.toLowerCase()));
  const save = run(async () => {
    await session.store.write([upsert('upkeep_tasks', { ...t, title: t.title.trim() })]);
    close();
    if (t.remind) askForAlerts(session);
    go('upkeep', t.assetId ?? GENERAL_ID);
  });
  return (
    <Drawer title={task ? 'Edit task' : 'New upkeep task'} onClose={close} actions={<SaveBar close={close} ready={t.title.trim() !== ''} save={save} label={task ? 'Save' : 'Add task'} />}>
      <Form>
        <TextInput label="What needs doing" value={t.title} autoFocus={!task} onChange={(title) => set({ title })} />
        {ideas.length > 0 && !t.title.trim() && (
          <div className="flex flex-wrap gap-1.5">
            {ideas.map((q) => (
              <button
                key={q.title} type="button" className="min-h-9 rounded-full bg-card px-3.5 text-sm hover:bg-card-hover"
                onClick={() => set({ title: q.title, intervalValue: q.value, intervalUnit: q.unit, intervalDistance: q.distance ?? null, lastDoneDistance: q.distance ? (owner?.odometer ?? null) : null })}
              >
                {q.title}
              </button>
            ))}
          </div>
        )}
        <AssetSelect value={t.assetId} onChange={(assetId) => set({ assetId })} />
        <Pair>
          <NumberInput label="Every" min={1} value={t.intervalValue} onChange={(n) => set({ intervalValue: n ?? 1 })} />
          <Select label="Unit" value={t.intervalUnit} options={INTERVAL_UNITS.map((u) => [u, UNITS[u]] as const)} onChange={(intervalUnit) => set({ intervalUnit })} />
        </Pair>
        {(vehicle || t.intervalDistance !== null) && (
          <Pair>
            <NumberInput label={`Or every (${distanceUnit()})`} value={t.intervalDistance} onChange={(intervalDistance) => set({ intervalDistance, lastDoneDistance: t.lastDoneDistance ?? owner?.odometer ?? null })} />
            <NumberInput label={`Last done at (${distanceUnit()})`} value={t.lastDoneDistance} onChange={(lastDoneDistance) => set({ lastDoneDistance })} />
          </Pair>
        )}
        <Pair>
          <DateInput label="Last done" value={t.lastDoneAt} onChange={(lastDoneAt) => set({ lastDoneAt })} />
          {t.lastDoneAt === null && <DateInput label="First due" value={t.startAt} onChange={(day) => day !== null && set({ startAt: day })} />}
        </Pair>
        <Toggle label="Remind me" detail="At 9 in the morning on the day it's due" value={t.remind} onChange={(remind) => set({ remind })} />
        <TextArea label="Details" value={t.notes} onChange={(notes) => set({ notes })} />
      </Form>
    </Drawer>
  );
}
export const newTask = (asset: Asset | null): void => show((close) => <TaskForm task={null} asset={asset} close={close} />);

function LogForm({ log, asset, close }: { log: UpkeepLog | null; asset: Asset | null; close: () => void }) {
  const { store } = useSession();
  const { assets } = useData();
  const [l, set] = useDraft<UpkeepLog>(
    () => log ?? { id: newId(), assetId: asset?.id ?? null, taskId: null, title: '', kind: 'REPAIR', doneAt: startOfDay(Date.now()), costCents: null, provider: '', notes: '', mileage: null },
  );
  const [cost, setCost] = useState(moneyInput(l.costCents));
  const vehicle = assets.find((a) => a.id === l.assetId)?.category === 'VEHICLE';
  const badCost = cost.trim() !== '' && parseMoney(cost) === null;
  const save = run(async () => {
    await saveLog(store, { ...l, title: l.title.trim(), costCents: parseMoney(cost) });
    close();
  });
  return (
    <Drawer title={log ? 'Edit history' : 'Log work'} onClose={close} actions={<SaveBar close={close} ready={l.title.trim() !== '' && !badCost} save={save} label={log ? 'Save' : 'Add to history'} />}>
      <Form>
        <TextInput label="What was done" value={l.title} autoFocus={!log} onChange={(title) => set({ title })} />
        <AssetSelect value={l.assetId} onChange={(assetId) => set({ assetId })} />
        <Pair>
          <Select label="Kind" value={l.kind} options={LOG_KINDS.map((k) => [k, LOG_LABELS[k]] as const)} onChange={(kind) => set({ kind })} />
          <DateInput label="Date" value={l.doneAt} onChange={(day) => day !== null && set({ doneAt: day })} />
        </Pair>
        <Pair>
          <Field label="Cost">
            <input className="field" inputMode="decimal" aria-invalid={badCost} value={cost} onChange={(e) => setCost(e.target.value)} />
          </Field>
          <TextInput label="Who did it" value={l.provider} onChange={(provider) => set({ provider })} />
        </Pair>
        {badCost && <p className="text-sm text-error">Enter the cost as a number, like 49.99.</p>}
        {(vehicle || l.mileage !== null) && <NumberInput label={`Odometer (${distanceUnit()})`} value={l.mileage} onChange={(mileage) => set({ mileage })} />}
        <TextArea label="Details" value={l.notes} onChange={(notes) => set({ notes })} />
      </Form>
    </Drawer>
  );
}

export const newRepair = (): void => show((close) => <LogForm log={null} asset={null} close={close} />);

/** For tasks tracked by mileage, finishing one asks for the reading. */
function ReadingForm({ task, asset, close }: { task: UpkeepTask; asset: Asset; close: () => void }) {
  const { store } = useSession();
  const [reading, setReading] = useState(asset.odometer);
  const save = run(async () => {
    const undo = await completeTask(store, task, reading);
    close();
    toast(`Done: ${task.title}`, undo);
  });
  return (
    <Drawer title={task.title} onClose={close} actions={<SaveBar close={close} ready={reading !== null} save={save} label="Mark done" />}>
      <NumberInput label={`Odometer now (${distanceUnit()})`} value={reading} onChange={setReading} />
      <p className="mt-2 text-sm text-on-surface-variant">The next one is due {formatDistance(task.intervalDistance ?? 0)} after this reading, or by date, whichever comes first.</p>
    </Drawer>
  );
}

// ---------- Actions

export function finishTask({ store }: Session, { task, asset }: DueTask): void {
  if (asset && task.intervalDistance) show((close) => <ReadingForm task={task} asset={asset} close={close} />);
  else run(async () => toast(`Done: ${task.title}`, await completeTask(store, task)))();
}

export function taskMenu(session: Session, due: DueTask): MenuEntry[] {
  const { store } = session;
  const { task } = due;
  return [
    { label: 'Mark done', icon: 'check', onSelect: () => finishTask(session, due) },
    { label: 'Edit', icon: 'edit', onSelect: () => show((close) => <TaskForm task={task} asset={due.asset} close={close} />) },
    { label: task.remind ? 'Stop reminding' : 'Remind me', icon: 'bell', onSelect: run(() => store.write([update('upkeep_tasks', task.id, { remind: !task.remind })])) },
    '-',
    {
      label: 'Delete', icon: 'trash', danger: true,
      onSelect: run(async () => {
        const logs = store.get().upkeep_logs.filter((l) => l.taskId === task.id);
        await store.write([remove('upkeep_tasks', task.id)]);
        toast(`Deleted ${task.title}. Its history stays.`, () => store.write([upsert('upkeep_tasks', task), ...logs.map((l) => upsert('upkeep_logs', l))]));
      }),
    },
  ];
}

function logMenu({ store }: Session, log: UpkeepLog, asset: Asset | null): MenuEntry[] {
  return [
    { label: 'Edit', icon: 'edit', onSelect: () => show((close) => <LogForm log={log} asset={asset} close={close} />) },
    {
      label: 'Delete', icon: 'trash', danger: true,
      onSelect: run(async () => {
        await store.write([remove('upkeep_logs', log.id)]);
        toast(`Deleted ${log.title}`, () => store.write([upsert('upkeep_logs', log)]));
      }),
    },
  ];
}

function itemMenu({ store }: Session, item: UpkeepItem): MenuEntry[] {
  const { asset } = item;
  return [
    { label: 'Add a task', icon: 'plus', onSelect: () => newTask(asset) },
    { label: 'Log work', icon: 'edit', onSelect: () => show((close) => <LogForm log={null} asset={asset} close={close} />) },
    asset && { label: 'Edit item', icon: 'settings', onSelect: () => show((close) => <AssetForm asset={asset} close={close} />) },
    asset && '-',
    asset && {
      label: 'Delete item', icon: 'trash', danger: true,
      onSelect: () =>
        confirm({
          title: `Delete ${item.name}?`, body: 'Its upkeep tasks go too. Its history is kept under Around the house.', action: 'Delete item',
          onConfirm: async () => {
            const tasks = item.tasks.map((t) => t.task);
            const logs = item.logs;
            // Its icon goes with it (the photo stays, for undo).
            const icon = store.get().asset_icons.find((i) => i.id === asset.id);
            await store.write([...tasks.map((t) => remove('upkeep_tasks', t.id)), remove('assets', asset.id)]);
            go('upkeep');
            toast(`Deleted ${item.name}`, () => store.write([upsert('assets', asset), ...tasks.map((t) => upsert('upkeep_tasks', t)), ...logs.map((l) => upsert('upkeep_logs', l)), ...(icon ? [upsert('asset_icons', icon)] : [])]));
          },
        }),
    },
  ];
}

// ---------- Rows

export function TaskRow({ due, where = false }: { due: DueTask; where?: boolean }) {
  const session = useSession();
  const { task, asset, status } = due;
  const below = useLayout().size === 'phone' || where;
  const pill = <Pill color={STATUS_COLORS[status]}>{countdownText(due)}</Pill>;
  const menu = () => taskMenu(session, due);
  return (
    <li className={rowClass()} onContextMenu={contextMenu(menu)}>
      <button type="button" aria-label={`Mark ${task.title} done`} title="Mark done" onClick={() => finishTask(session, due)} className="group/done rounded-full">
        <Ring size={40} value={due.elapsed} color={STATUS_COLORS[status]}>
          <Icon name="check" size={16} className="text-on-surface-variant pointer-fine:opacity-0 pointer-fine:group-hover/done:opacity-100" />
        </Ring>
      </button>
      <button type="button" className="min-w-0 flex-1 rounded-lg text-left" onClick={() => show((close) => <TaskForm task={task} asset={asset} close={close} />)}>
        <span className="block font-medium [overflow-wrap:anywhere]">{task.title}</span>
        <span className="block text-sm text-on-surface-variant">{dueDateText(due)} · {where ? (asset?.name ?? 'Around the house') : intervalLabel(task)}</span>
        {below && <span className="mt-1 block">{pill}</span>}
      </button>
      {!below && pill}
      <IconButton icon="more" label={`Actions for ${task.title}`} onClick={menuButton(menu)} className="-my-1 pointer-fine:hidden pointer-fine:group-hover:grid pointer-fine:group-focus-within:grid" />
    </li>
  );
}

export function LogRow({ log, asset }: { log: UpkeepLog; asset: Asset | null }) {
  const session = useSession();
  const menu = () => logMenu(session, log, asset);
  const line = [formatDate(log.doneAt), log.provider, log.mileage === null ? '' : formatDistance(log.mileage)].filter(Boolean).join(', ');
  return (
    <li className={rowClass()} onContextMenu={contextMenu(menu)}>
      <button type="button" className="min-w-0 flex-1 rounded-lg text-left" onClick={() => show((close) => <LogForm log={log} asset={asset} close={close} />)}>
        <span className="block font-medium [overflow-wrap:anywhere]">{log.title}</span>
        <span className="block text-sm text-on-surface-variant">{line}</span>
        {log.notes && <span className="mt-0.5 line-clamp-2 text-sm text-on-surface-variant">{log.notes}</span>}
      </button>
      {log.costCents !== null && <span className="font-medium">{formatMoney(log.costCents)}</span>}
      <Pill color={accent(LOG_COLORS[log.kind])}>{LOG_LABELS[log.kind]}</Pill>
      <IconButton icon="more" label={`Actions for ${log.title}`} onClick={menuButton(menu)} className="-my-1 pointer-fine:hidden pointer-fine:group-hover:grid pointer-fine:group-focus-within:grid" />
    </li>
  );
}

// ---------- The view

type Scope = 'ALL' | 'HOME' | 'VEHICLES';

export function UpkeepView({ id }: { id: string | null }) {
  const session = useSession();
  const data = useData();
  const icons = data.asset_icons;
  const now = useNow();
  const { twoPane } = useLayout();
  const [scope, setScope] = useState<Scope>('ALL');
  const all = upkeepItems(data, now);
  const hasBoth = data.assets.some((a) => a.category === 'VEHICLE') && all.some((i) => i.asset?.category !== 'VEHICLE');
  const items = all.filter((i) => !hasBoth || scope === 'ALL' || (scope === 'VEHICLES') === (i.asset?.category === 'VEHICLE'));
  const item = all.find((i) => i.id === id);
  const attention = items.flatMap((i) => i.tasks).filter((t) => t.status !== 'LATER').sort((a, b) => a.due - b.due);

  return (
    <Panes
      open={item !== undefined}
      list={
        <>
          <Bar title="Upkeep">
            <IconButton icon="plus" label="Add" onClick={menuButton(() => [
              { label: 'New upkeep task', icon: 'wrench', onSelect: () => newTask(item?.asset ?? null) },
              { label: 'New item', icon: 'plus', onSelect: newAsset },
              { label: 'Log work', icon: 'edit', onSelect: () => show((close) => <LogForm log={null} asset={item?.asset ?? null} close={close} />) },
            ])} />
          </Bar>
          <Body narrow>
            {hasBoth && <Choices label="Show" value={scope} options={[['ALL', 'All'], ['HOME', 'Home'], ['VEHICLES', 'Vehicles']]} onChange={setScope} />}
            {!twoPane && attention.length > 0 && <Attention tasks={attention} />}
            {all.length === 0 ? (
              <Empty icon="wrench" title="Nothing to look after yet" action={<div className="flex flex-wrap justify-center gap-2"><Button kind="filled" onClick={newAsset}>Add an item</Button><Button kind="soft" onClick={() => newTask(null)}>Add a task</Button></div>}>
                Add your furnace, car or gutters. Onespace keeps the schedule and remembers what was done.
              </Empty>
            ) : (
              <Section title="Items" count={items.length} action={<TextButton icon="plus" onClick={newAsset}>New item</TextButton>}>
                <nav aria-label="Items" className="-mx-2">
                  {items.map((i) => {
                    // The most urgent one. The rest are counted, so none is a surprise.
                    const [next, ...others] = i.tasks;
                    return (
                    <a key={i.id} href={hrefFor('upkeep', i.id)} aria-current={i === item ? 'page' : undefined} className={rowClass(i === item)} onContextMenu={contextMenu(() => itemMenu(session, i))}>
                      <IconTile icon={iconOf(icons, i.asset)} dir={ASSET_PHOTOS} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{i.name}</span>
                        <span className="block truncate text-sm text-on-surface-variant">{itemLine(i)}</span>
                        {next && (
                          <span className="mt-1 block text-sm">
                            <span className="font-medium">{dueDateText(next)}</span>
                            <span className="block truncate text-on-surface-variant">
                              {next.task.title}
                              {others.length > 0 && `, then ${others.length} more`}
                            </span>
                          </span>
                        )}
                      </span>
                      {next && <Pill color={STATUS_COLORS[next.status]}>{countdownText(next)}</Pill>}
                    </a>
                    );
                  })}
                </nav>
              </Section>
            )}
          </Body>
        </>
      }
      detail={
        item ? (
          <ItemDetail key={item.id} item={item} />
        ) : (
          <>
            <Bar inner title="What's due" />
            <Body>
              {attention.length > 0 ? <Attention tasks={attention} /> : <Empty icon="wrench" title={all.length > 0 ? 'All caught up' : 'Upkeep shows here'}>{all.length > 0 ? 'Nothing is due in the next week.' : undefined}</Empty>}
              <RecentLogs />
            </Body>
          </>
        )
      }
    />
  );
}

const Attention = ({ tasks }: { tasks: DueTask[] }) => (
  <Section title="Needs attention" count={tasks.length} color={accent(2)}>
    <ul className="-mx-3">
      {tasks.map((t) => (
        <TaskRow key={t.task.id} due={t} where />
      ))}
    </ul>
  </Section>
);

function RecentLogs() {
  const { upkeep_logs, assets } = useData();
  if (upkeep_logs.length === 0) return null;
  return (
    <Section title="Recent work">
      <ul className="-mx-3">
        {upkeep_logs.slice(0, 8).map((l) => (
          <LogRow key={l.id} log={l} asset={assets.find((a) => a.id === l.assetId) ?? null} />
        ))}
      </ul>
    </Section>
  );
}

function ItemDetail({ item }: { item: UpkeepItem }) {
  const session = useSession();
  const icons = useData().asset_icons;
  const now = useNow();
  const { asset } = item;
  const facts: [IconName, string][] = [];
  if (asset?.warrantyUntil) facts.push(['star', daysBetween(now, asset.warrantyUntil) >= 0 ? `Under warranty until ${formatDate(asset.warrantyUntil)}` : `Warranty ended ${formatDate(asset.warrantyUntil)}`]);
  if (asset?.purchasedAt) facts.push(['calendar', `Bought ${formatDate(asset.purchasedAt)}`]);
  if (asset?.serial) facts.push(['text', `${asset.category === 'VEHICLE' ? 'VIN' : 'Serial'} ${asset.serial}`]);
  return (
    <>
      <Bar title={item.name} onBack={() => go('upkeep')}>
        <IconButton icon="more" label="Item actions" onClick={menuButton(() => itemMenu(session, item))} />
      </Bar>
      <Body>
        <div className="flex items-center gap-4 rounded-card bg-card p-5">
          {asset ? (
            <IconButtonTile
              value={iconOf(icons, asset)} dir={ASSET_PHOTOS} label="Change icon"
              onPick={(icon) => void setAssetIcon(session.store, session.platform, asset.id, { emoji: icon.emoji === ICONS[asset.category] ? null : icon.emoji, iconPhoto: icon.iconPhoto }).catch(report)}
            />
          ) : (
            <Tile size={56}>{iconOf(icons, null).emoji}</Tile>
          )}
          <div className="min-w-0 flex-1">
            <p className="font-medium">{itemLine(item)}</p>
            {facts.map(([icon, text]) => (
              <p key={text} className="mt-0.5 flex items-center gap-1.5 text-sm text-on-surface-variant select-text">
                <Icon name={icon} size={14} />
                {text}
              </p>
            ))}
          </div>
          {item.spent > 0 && (
            <p className="text-right">
              <span className="block text-xl font-semibold tracking-tight">{formatMoney(item.spent)}</span>
              <span className="text-sm text-on-surface-variant">spent</span>
            </p>
          )}
        </div>
        {asset?.notes && <p className="whitespace-pre-wrap text-on-surface-variant select-text">{asset.notes}</p>}
        <Section title="Schedule" count={item.tasks.length} action={<TextButton icon="plus" onClick={() => newTask(asset)}>Add task</TextButton>}>
          {item.tasks.length === 0 ? (
            <p className="text-on-surface-variant">Nothing scheduled. Add a task and Onespace says when it's due.</p>
          ) : (
            <ul className="-mx-3">
              {item.tasks.map((t) => (
                <TaskRow key={t.task.id} due={t} />
              ))}
            </ul>
          )}
        </Section>
        <Section title="History" count={item.logs.length} action={<TextButton icon="plus" onClick={() => show((close) => <LogForm log={null} asset={asset} close={close} />)}>Log work</TextButton>}>
          {item.logs.length === 0 ? (
            <p className="text-on-surface-variant">Finished tasks and repairs are recorded here with their cost.</p>
          ) : (
            <ul className="-mx-3">
              {item.logs.map((l) => (
                <LogRow key={l.id} log={l} asset={asset} />
              ))}
            </ul>
          )}
        </Section>
      </Body>
    </>
  );
}
