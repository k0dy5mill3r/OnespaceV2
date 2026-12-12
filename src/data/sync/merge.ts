import { stableId } from '../ids';
import { COLUMNS, PART_TABLES, ROW_TABLES, type RowTable, type SyncTable } from './track';

/**
 * Joins what two devices have. Both work it out on their own from the same two states and must get the same
 * answer, so nothing here may depend on the clock, chance, or which side is "local".
 *
 * A newer version replaces the one it was made from. When both sides changed a row, changes to different fields
 * are both kept; for the same field the later one wins and the other goes into the log, where it can be put back.
 * A line of a note changed on both sides is kept twice. An edit beats a deletion.
 */

export type Value = string | number | null;
export type Row = Record<string, Value>;
/** The newest stamp seen from each device. */
export type Versions = Record<string, number>;

export interface Rec {
  vv: Versions;
  stamp: number;
  deletedAt: number | null;
  /** Null when deleted. For ink and items: `{ hash }`. */
  row: Row | null;
  base?: { row: Row; vv: Versions } | null;
  /** Changed here since the last merge. Not sent. */
  dirty?: boolean;
}
export type Tables = Record<SyncTable, Map<string, Rec>>;

export interface Conflict {
  tbl: SyncTable;
  rowId: string;
  title: string;
  /** `fields`: some values lost to later ones. `both`: both were kept. `revived`: deleted on one side, changed on the other. */
  kind: 'fields' | 'both' | 'revived';
  /** What lost, by column. */
  lost: Row;
}

export interface Merged {
  /** Only what differs from the local side. */
  changes: Tables;
  conflicts: Conflict[];
  /** Handwriting or placed items that changed on both sides, to be joined by whoever can read them. */
  unions: { tbl: 'ink' | 'items'; id: string; newer: string; older: string }[];
}

export const emptyTables = (): Tables => Object.fromEntries([...ROW_TABLES, ...PART_TABLES].map((t) => [t, new Map()])) as unknown as Tables;

export const covers = (a: Versions, b: Versions) => Object.entries(b).every(([k, v]) => (a[k] ?? 0) >= v);
const join = (a: Versions, b: Versions): Versions => {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = Math.max(out[k] ?? 0, v);
  return out;
};
const isNew = (vv: Versions) => Object.keys(vv).length === 0;
/** Marks a repair both sides make alike, so a third device sees it as newer. */
const REPAIR = '~';
const repaired = (vv: Versions): Versions => ({ ...vv, [REPAIR]: (vv[REPAIR] ?? 0) + 1 });

const textOf = (row: Row | null) => (row ? JSON.stringify(Object.keys(row).sort().map((k) => row[k])) : '');
const same = (a: Rec, b: Rec) => textOf(a.row) === textOf(b.row);
/** The later of two first. Equal stamps are settled by content. */
const byAge = (a: Rec, b: Rec): [newer: Rec, older: Rec] => (a.stamp > b.stamp || (a.stamp === b.stamp && textOf(a.row) >= textOf(b.row)) ? [a, b] : [b, a]);

/** Columns that only make sense together. */
const GROUPS: Partial<Record<RowTable, string[][]>> = {
  reminders: [['dueAt', 'hasTime', 'repeat'], ['listId', 'projectId', 'parentId']],
  projects: [['status', 'completedAt']],
  countdowns: [['targetAt', 'allDay', 'repeat', 'holiday']],
  assets: [['odometer', 'odometerAt']],
  asset_icons: [['emoji', 'iconPhoto']],
  upkeep_tasks: [['lastDoneAt', 'lastDoneDistance'], ['intervalValue', 'intervalUnit']],
  pages: [['parentId', 'isFolder', 'sortOrder']],
};
/** Not worth telling anyone about. */
const QUIET = new Set(['sortOrder', 'updatedAt', 'createdAt', 'linkedAt', 'isFolder', 'aspect', 'trashedAt']);

function joinFields(table: RowTable, a: Rec, b: Rec): { row: Row; lost: Row } {
  const [newer, older] = byAge(a, b);
  const [n, o] = [newer.row!, older.row!];
  const bases = [
    ...(a.base && covers(b.vv, a.base.vv) ? [a.base] : []),
    ...(b.base && covers(a.vv, b.base.vv) ? [b.base] : []),
  ].sort((x, y) => Number(covers(x.vv, y.vv)) - Number(covers(y.vv, x.vv)) || (textOf(x.row) < textOf(y.row) ? -1 : 1));
  const base = bases.at(-1)?.row;
  const row: Row = {};
  const lost: Row = {};
  const grouped = GROUPS[table] ?? [];
  const groups = [...grouped, ...COLUMNS[table].filter((c) => !grouped.flat().includes(c)).map((c) => [c])];
  for (const group of groups) {
    const differs = (x: Row, y: Row) => group.some((c) => x[c] !== y[c]);
    const fromOlder = base !== undefined && differs(n, o) && !differs(n, base);
    const clash = differs(n, o) && !fromOlder && !(base !== undefined && !differs(o, base));
    for (const c of group) {
      row[c] = (fromOlder ? o : n)[c] ?? null;
      if (clash && n[c] !== o[c] && !QUIET.has(c)) lost[c] = o[c] ?? null;
    }
  }
  if ('updatedAt' in row) row.updatedAt = Math.max(Number(n.updatedAt), Number(o.updatedAt));
  if ('createdAt' in row) row.createdAt = Math.min(Number(n.createdAt), Number(o.createdAt));
  if (table === 'pages' && (n.trashedAt === null) !== (o.trashedAt === null)) {
    // Writing on a page after it went to the trash elsewhere takes it out again.
    const [live, trashed] = n.trashedAt === null ? [n, o] : [o, n];
    const wasTrashed = base !== undefined && base.trashedAt !== null;
    row.trashedAt = wasTrashed || Number(live.updatedAt) > Number(trashed.trashedAt) ? null : trashed.trashedAt!;
  }
  return { row, lost };
}

interface Link {
  column: string;
  to: RowTable;
  /** `whole`: what was deleted along with the parent comes back with it. `alone`: only the parent does. `clear`: the link is dropped. */
  when: 'whole' | 'alone' | 'clear';
}
const LINKS: Partial<Record<RowTable, Link[]>> = {
  pages: [{ column: 'parentId', to: 'pages', when: 'alone' }],
  blocks: [{ column: 'pageId', to: 'pages', when: 'whole' }],
  reminders: [
    { column: 'parentId', to: 'reminders', when: 'whole' },
    { column: 'projectId', to: 'projects', when: 'whole' },
    { column: 'listId', to: 'reminder_lists', when: 'alone' },
  ],
  reminder_photos: [{ column: 'reminderId', to: 'reminders', when: 'whole' }],
  project_expenses: [{ column: 'projectId', to: 'projects', when: 'whole' }],
  project_photos: [{ column: 'projectId', to: 'projects', when: 'whole' }],
  project_notes: [{ column: 'projectId', to: 'projects', when: 'whole' }],
  project_ideas: [{ column: 'projectId', to: 'projects', when: 'whole' }],
  asset_icons: [{ column: 'id', to: 'assets', when: 'whole' }],
  upkeep_tasks: [{ column: 'assetId', to: 'assets', when: 'clear' }],
  upkeep_logs: [
    { column: 'assetId', to: 'assets', when: 'clear' },
    { column: 'taskId', to: 'upkeep_tasks', when: 'clear' },
  ],
};
/** Rows deleted this close together went in one step. */
const TOGETHER = 5000;

const nameOf = (row: Row | null | undefined): string => String(row?.title ?? row?.name ?? row?.caption ?? '').trim();

export function mergeTables(local: Tables, remote: Tables): Merged {
  const changes = emptyTables();
  const conflicts: Conflict[] = [];
  const unions: Merged['unions'] = [];
  const now = (t: SyncTable, id: string): Rec | undefined => changes[t].get(id) ?? local[t].get(id);
  const live = (t: SyncTable, id: unknown): boolean => typeof id === 'string' && now(t, id)?.row != null;
  const ids = (t: SyncTable) => new Set([...local[t].keys(), ...changes[t].keys()]);
  const log = (tbl: SyncTable, rowId: string, kind: Conflict['kind'], row: Row | null, lost: Row = {}) => {
    const page = tbl === 'blocks' ? now('pages', String(row?.pageId)) ?? remote.pages.get(String(row?.pageId)) : tbl === 'ink' || tbl === 'items' ? now('pages', rowId) : undefined;
    conflicts.push({ tbl, rowId, kind, title: nameOf(page?.row ?? row), lost });
  };
  const put = (t: SyncTable, id: string, rec: Omit<Rec, 'base' | 'dirty'>) => changes[t].set(id, { ...rec, base: null, dirty: false });

  // ---------- Lines of an older copy of a page, from before changes were tracked: the newer page's lines are the right ones

  const outdated = (side: Tables, other: Tables, rec: Rec): boolean => {
    if (!isNew(rec.vv) || !rec.row) return false;
    const mine = side.pages.get(String(rec.row.pageId));
    const theirs = other.pages.get(String(rec.row.pageId));
    return Boolean(mine?.row && theirs?.row && isNew(mine.vv) && Number(theirs.row.updatedAt) > Number(mine.row.updatedAt));
  };

  // ---------- Row by row

  for (const t of [...ROW_TABLES, ...PART_TABLES] as SyncTable[]) {
    for (const [id, theirs] of remote[t]) {
      const mine = local[t].get(id);
      if (!mine) {
        if (t === 'blocks' && outdated(remote, local, theirs)) continue;
        put(t, id, theirs);
        continue;
      }
      const vv = join(mine.vv, theirs.vv);
      const stamp = Math.max(mine.stamp, theirs.stamp);
      const [iCover, theyCover] = [covers(mine.vv, theirs.vv), covers(theirs.vv, mine.vv)];
      if (same(mine, theirs)) {
        if (!iCover || (theyCover && (mine.dirty || mine.base))) put(t, id, { ...mine, vv, stamp, deletedAt: mine.deletedAt === null ? null : Math.min(mine.deletedAt, theirs.deletedAt ?? Infinity) });
      } else if (iCover && !theyCover) {
        // They have an older version of mine, which is now the last one we both know.
        const { base } = mine;
        if (mine.row && theirs.row && t !== 'ink' && t !== 'items' && (!base || (covers(theirs.vv, base.vv) && !covers(base.vv, theirs.vv)))) {
          changes[t].set(id, { ...mine, base: { row: theirs.row, vv: theirs.vv } });
        }
      } else if (theyCover && !iCover) put(t, id, theirs);
      else if (!mine.row || !theirs.row) {
        const kept = mine.row ? mine : theirs;
        put(t, id, { ...kept, vv, stamp, deletedAt: null });
        if (t !== 'blocks') log(t, id, 'revived', kept.row);
      } else if (isNew(vv)) put(t, id, byAge(mine, theirs)[0]);
      else if (t === 'ink' || t === 'items') {
        const [newer, older] = byAge(mine, theirs);
        const [n, o] = [String(newer.row!.hash), String(older.row!.hash)];
        // Nothing on one side leaves nothing to join.
        put(t, id, { ...newer, row: { hash: n || o }, vv, stamp });
        if (n && o) unions.push({ tbl: t, id, newer: n, older: o });
      } else {
        const { row, lost } = joinFields(t, mine, theirs);
        if (t === 'blocks' && typeof lost.text === 'string' && lost.text.trim() && !String(row.text).includes(lost.text)) {
          const copy = stableId('both', id, lost.text);
          const older = byAge(mine, theirs)[1].row!;
          put('blocks', copy, { vv: { [REPAIR]: 1 }, stamp, deletedAt: null, row: { ...older, id: copy, pageId: row.pageId!, sortOrder: Number(row.sortOrder) + 1e-4 } });
          log(t, id, 'both', row, { text: lost.text });
        } else if (t !== 'blocks' && Object.keys(lost).length > 0) log(t, id, 'fields', row, lost);
        put(t, id, { row, vv, stamp, deletedAt: null });
      }
    }
  }
  for (const [id, mine] of local.blocks) {
    if (!remote.blocks.has(id) && outdated(local, remote, mine)) put('blocks', id, { vv: {}, stamp: mine.stamp, deletedAt: mine.stamp, row: null });
  }

  // ---------- Nothing may point at something that's gone

  const kill = (t: SyncTable, id: string) => {
    const rec = now(t, id)!;
    put(t, id, { vv: repaired(rec.vv), stamp: rec.stamp, deletedAt: rec.stamp, row: null });
  };
  const revive = (t: RowTable, id: string, whole: boolean): boolean => {
    const [mine, theirs] = [local[t].get(id), remote[t].get(id)];
    const kept = mine?.row ? mine : theirs?.row ? theirs : null;
    if (!kept) return false;
    const gone = mine?.row ? theirs : mine;
    const rejoin = (a: Rec | undefined, b: Rec | undefined) => repaired(join(a?.vv ?? {}, b?.vv ?? {}));
    put(t, id, { ...kept, vv: rejoin(mine, theirs), stamp: Math.max(mine?.stamp ?? 0, theirs?.stamp ?? 0), deletedAt: null });
    if (t === 'pages') for (const p of PART_TABLES) {
      const part = local[p].get(id) ?? remote[p].get(id);
      if (part && !now(p, id)) put(p, id, part);
    }
    log(t, id, 'revived', kept.row);
    if (whole) comeBack(t, id, gone?.deletedAt ?? null);
    return true;
  };
  /** What was deleted along with a parent that's staying after all. */
  const comeBack = (parent: RowTable, id: string, at: number | null) => {
    if (at === null) return;
    for (const t of ROW_TABLES) {
      for (const { column } of (LINKS[t] ?? []).filter((l) => l.to === parent && l.when === 'whole')) {
        for (const child of new Set([...local[t].keys(), ...remote[t].keys()])) {
          if (now(t, child)?.row) continue;
          const [mine, theirs] = [local[t].get(child), remote[t].get(child)];
          const kept = mine?.row ? mine : theirs?.row ? theirs : null;
          const gone = mine?.row ? theirs : mine;
          if (!kept || kept.row![column] !== id || Math.abs((gone?.deletedAt ?? 0) - at) > TOGETHER) continue;
          put(t, child, { ...kept, vv: repaired(join(mine?.vv ?? {}, theirs?.vv ?? {})), stamp: Math.max(mine?.stamp ?? 0, theirs?.stamp ?? 0), deletedAt: null });
          if (t === 'reminders') comeBack(t, child, gone?.deletedAt ?? null);
        }
      }
    }
  };
  // Rows an edit already saved from a deletion bring back what went with them.
  for (const c of conflicts.filter((x) => x.kind === 'revived')) {
    const t = c.tbl as RowTable;
    comeBack(t, c.rowId, local[t].get(c.rowId)?.deletedAt ?? remote[t].get(c.rowId)?.deletedAt ?? null);
  }
  for (let again = true; again; ) {
    again = false;
    for (const t of ROW_TABLES) {
      for (const { column, to, when } of LINKS[t] ?? []) {
        for (const id of ids(t)) {
          const rec = now(t, id);
          const target = rec?.row?.[column];
          if (!rec?.row || target == null || live(to, target)) continue;
          again = true;
          if (when !== 'clear' && revive(to, String(target), when === 'whole')) {
            const parent = now(to, String(target))!;
            if (t === 'pages' && rec.row.trashedAt === null) put(to, String(target), { ...parent, row: { ...parent.row!, trashedAt: null } });
            continue;
          }
          // Neither side has the parent anymore. A to-do can stand on its own; a line or a photo can't.
          if (when !== 'clear' && t !== 'reminders' && t !== 'pages') kill(t, id);
          else put(t, id, { ...rec, vv: repaired(rec.vv), row: { ...rec.row, [column]: null } });
        }
      }
    }
  }
  for (const p of PART_TABLES) for (const id of changes[p].keys()) if (!live('pages', id)) changes[p].delete(id);

  tidyPages({ ids, now, live, put, kill });
  foldTwins({ ids, now, live, put, kill });

  const changed = unions.filter((u) => live('pages', u.id));
  for (const u of changed) log(u.tbl, u.id, 'both', null);
  return { changes, conflicts, unions: changed };
}

interface Hands {
  ids: (t: SyncTable) => Set<string>;
  now: (t: SyncTable, id: string) => Rec | undefined;
  live: (t: SyncTable, id: unknown) => boolean;
  put: (t: SyncTable, id: string, rec: Omit<Rec, 'base' | 'dirty'>) => void;
  kill: (t: SyncTable, id: string) => void;
}
const change = ({ now, put }: Hands, t: SyncTable, id: string, values: Row) => {
  const rec = now(t, id)!;
  put(t, id, { ...rec, vv: repaired(rec.vv), row: { ...rec.row!, ...values } });
};

/** Moves made on two devices can put folders inside each other, or leave two links to one page. */
function tidyPages(hands: Hands): void {
  const { ids, now, kill } = hands;
  const pages = [...ids('pages')].filter((id) => now('pages', id)?.row).sort();
  const parent = (id: string) => (now('pages', id)?.row?.parentId ?? null) as string | null;
  for (const start of pages) {
    const seen = [start];
    for (let at = parent(start); at !== null && now('pages', at)?.row; at = parent(at)) {
      if (at === start) {
        // Pages are in order, so every device opens the circle at the same one.
        change(hands, 'pages', start, { parentId: null, isFolder: 0 });
        break;
      }
      if (seen.includes(at)) break;
      seen.push(at);
    }
  }
  const links = new Set<string>();
  for (const id of [...ids('blocks')].sort()) {
    const row = now('blocks', id)?.row;
    if (row?.type !== 'PAGE' || row.childPageId === null) continue;
    const holder = now('pages', String(row.pageId))?.row;
    const child = now('pages', String(row.childPageId))?.row;
    const container = holder && (holder.parentId === null || holder.isFolder === 1);
    const key = `${row.pageId} ${row.childPageId}`;
    if (links.has(key) || (container && child && child.parentId !== row.pageId)) kill('blocks', id);
    links.add(key);
  }
  for (const id of pages) {
    const row = now('pages', id)!.row!;
    const project = row.projectId === null ? null : now('projects', String(row.projectId))?.row;
    // Both devices started the project's note. The one it doesn't use becomes a notebook, so it can be seen.
    if (project && project.pageId !== id && row.trashedAt === null && project.pageId !== null && now('pages', String(project.pageId))?.row) change(hands, 'pages', id, { projectId: null, parentId: null, isFolder: 0 });
  }
}

/** The starter lists (see seedLists) as each device made them before they had fixed ids. */
const STARTERS = new Set(['Reminders📌0', 'Home🏠3', 'Groceries🛒2']);

/** Things every device makes for itself become one. */
function foldTwins(hands: Hands): void {
  const { ids, now, kill } = hands;
  const fold = (t: 'reminder_lists' | 'pages', keyOf: (row: Row) => string | null, move: (from: string, to: string) => void) => {
    const first = new Map<string, string>();
    for (const id of [...ids(t)].sort()) {
      const row = now(t, id)?.row;
      const key = row && keyOf(row);
      if (!key) continue;
      const kept = first.get(key);
      if (kept === undefined) first.set(key, id);
      else {
        move(id, kept);
        kill(t, id);
      }
    }
  };
  const repoint = (t: RowTable, column: string, from: string, to: string) => {
    for (const id of ids(t)) if (now(t, id)?.row?.[column] === from) change(hands, t, id, { [column]: to });
  };
  fold(
    'reminder_lists',
    (r) => (STARTERS.has(`${r.title}${r.emoji}${r.colorIndex}`) ? String(r.title) : null),
    (from, to) => repoint('reminders', 'listId', from, to),
  );
  fold(
    'pages',
    (r) => (r.parentId === null && r.projectId === null && r.trashedAt === null && r.title === 'Quick notes' && r.icon === '⚡' ? 'quick' : null),
    (from, to) => {
      repoint('pages', 'parentId', from, to);
      repoint('blocks', 'pageId', from, to);
    },
  );
}
