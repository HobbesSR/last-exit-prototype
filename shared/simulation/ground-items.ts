import type { Game, GroundItem, ItemId, ItemKey, Vec2 } from '../types.ts';
import { publishedListText } from './published-list-text.ts';

// A game's ground before its match starts, when the room crate takes it over. A map payload holds a published `s.items` and
// its records by reference, so both are frozen when published, and a change after that replaces what it touches instead of
// editing it. Map setup, before the first publication, may still edit records in place.

/** Positions by item id, per list. Built on demand and carried across a copy that only replaces records. */
const indexes = new WeakMap<readonly GroundItem[], Map<ItemId, number>>();
/** Records by id, independent of positions: removing a pickup need not rebuild the ground for body ownership checks. */
const records = new WeakMap<readonly GroundItem[], Map<ItemId, GroundItem>>();
/** Lists a payload holds. Marked, not frozen: V8 walks a frozen array more slowly in `filter` and `JSON.stringify`. */
const published = new WeakSet<readonly object[]>();

/**
 * Records by coarse cell, so a rule that reaches a few units looks at a few cells instead of the whole map (#641).
 * Two cell sizes: fine cells serve a short reach, wide cells one that would cover thousands of fine ones. A record sits in one cell of each size.
 * `order` restores list order: the list only ever appends, removes and replaces in place, so a sequence number
 * given on entry, and kept by a replacement, sorts exactly as positions do. A grid belongs to one list and moves
 * to the copy when that list is copied, so a published list never sees a later change.
 * Only a frozen record sits in a cell, since nothing can move it there. One not yet published may still be
 * edited in place, so it waits in `loose`, which every query reads, until it is.
 */
interface Entry { order: number; buckets: GroundItem[][] }
interface Level { size: number; cells: Map<number, GroundItem[]> }
interface Grid { levels: Level[]; loose: GroundItem[]; entries: Map<GroundItem, Entry>; next: number }
const grids = new WeakMap<readonly GroundItem[], Grid>();
const SIZES = [64, 256], SPAN = 1 << 15;
/** A query box wider than this many fine cells reads wide cells instead. */
const FINE_SPAN = 8;

/** A cell's key, or undefined for a position no cell holds (non-finite or far off the map). */
function cellKey(size: number, x: number, y: number): number | undefined {
  const cx = Math.floor(x / size), cy = Math.floor(y / size);
  return Math.abs(cx) < SPAN && Math.abs(cy) < SPAN ? (cx + SPAN) * 2 * SPAN + cy + SPAN : undefined;
}

const cellable = (item: GroundItem) => Object.isFrozen(item) && cellKey(SIZES[0]!, item.x, item.y) !== undefined;

function enter(grid: Grid, item: GroundItem, order = grid.next++): void {
  const buckets: GroundItem[][] = [];
  if (!cellable(item)) buckets.push(grid.loose);
  else for (const level of grid.levels) {
    const key = cellKey(level.size, item.x, item.y)!;
    let bucket = level.cells.get(key);
    if (!bucket) level.cells.set(key, bucket = []);
    buckets.push(bucket);
  }
  for (const bucket of buckets) bucket.push(item);
  grid.entries.set(item, { order, buckets });
}

function unlink(bucket: GroundItem[], item: GroundItem): void {
  bucket[bucket.indexOf(item)] = bucket[bucket.length - 1]!; bucket.pop();
}

/** Take `item` out of its list's grid; its sequence number, for a replacement to keep. A grid that never held it is dropped. */
function leave(list: readonly GroundItem[], item: GroundItem): number | undefined {
  const grid = grids.get(list), entry = grid?.entries.get(item);
  if (!entry) { grids.delete(list); return undefined; }
  for (const bucket of entry.buckets) unlink(bucket, item);
  grid!.entries.delete(item);
  return entry.order;
}

function gridOf(list: readonly GroundItem[]): Grid {
  let grid = grids.get(list);
  // A list edited without these functions (a test arranging a scenario) is gridded again.
  if (!grid || grid.entries.size !== list.length) {
    grid = { levels: SIZES.map(size => ({ size, cells: new Map() })), loose: [], entries: new Map(), next: 0 };
    for (const item of list) enter(grid, item);
    grids.set(list, grid);
  } else if (grid.loose.length) {
    // Records frozen since they entered move to their cells; the rest stay loose.
    for (const item of grid.loose.slice()) if (cellable(item)) {
      const { order } = grid.entries.get(item)!;
      unlink(grid.loose, item); enter(grid, item, order);
    }
  }
  return grid;
}

/** Build the initial published ground's spatial index without doing a pickup.
 * The caller owns publication; mutable scenario records retain the lazy path. */
export async function prepareGroundItems(list: readonly GroundItem[], yieldControl: () => Promise<void>): Promise<void> {
  const grid: Grid = { levels: SIZES.map(size => ({ size, cells: new Map() })), loose: [], entries: new Map(), next: 0 };
  for (let i = 0; i < list.length; i++) {
    enter(grid, list[i]!);
    if (i % 128 === 127) await yieldControl();
  }
  grids.set(list, grid);
}

/** The records of `grid` that could be within `reach` of `at`, unordered: the loose ones and those in cells the reach overlaps. */
function candidates(grid: Grid, at: Vec2, reach: number): GroundItem[] {
  const found = grid.loose.slice();
  // One unit past the reach, so a rounding difference between this bound and the caller's distance cannot exclude.
  const [fine, wide] = grid.levels as [Level, Level];
  const level = 2 * (reach + 1) > FINE_SPAN * fine.size ? wide : fine, { size } = level;
  const x0 = Math.floor((at.x - reach - 1) / size), x1 = Math.floor((at.x + reach + 1) / size);
  const y0 = Math.floor((at.y - reach - 1) / size), y1 = Math.floor((at.y + reach + 1) / size);
  for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
    const key = cellKey(size, cx * size, cy * size), bucket = key === undefined ? undefined : level.cells.get(key);
    if (bucket) for (const item of bucket) found.push(item);
  }
  return found;
}

/** `items` in list order, by their sequence numbers in `grid`. */
function inOrder(grid: Grid, items: GroundItem[]): GroundItem[] {
  if (items.length < 2) return items;
  const keyed = items.map(item => ({ order: grid.entries.get(item)!.order, item }));
  keyed.sort((a, b) => a.order - b.order);
  return keyed.map(k => k.item);
}

function writable(s: Game): GroundItem[] {
  const list = s.items;
  if (records.get(list)?.size !== list.length) records.delete(list);
  if (!published.has(list)) return list;
  const copy = list.slice(), index = indexes.get(list), grid = grids.get(list), byId = records.get(list);
  if (index) indexes.set(copy, index);
  if (grid) { grids.delete(list); grids.set(copy, grid); }
  if (byId) { records.delete(list); records.set(copy, byId); }
  return s.items = copy;
}

/**
 * The ground list to edit freely. A published list is copied first, pointers only; the indexes are rebuilt on next use.
 * Use this before any arbitrary in-place scenario edits, including same-length replacements or a push followed by a
 * removal. Length checks catch raw appends/removals only when the resulting length differs; equal-length edits can
 * otherwise leave the ID-to-record cache stale.
 */
export function groundList(s: Game): GroundItem[] {
  const list = writable(s);
  indexes.delete(list); grids.delete(list); records.delete(list);
  return list;
}

/** Put records on the ground, after everything already there. */
export function addItems(s: Game, ...items: GroundItem[]): void {
  const list = writable(s), grid = grids.get(list), index = indexes.get(list);
  if (index) for (let i = 0; i < items.length; i++) index.set(items[i]!.id, list.length + i);
  list.push(...items);
  const byId = records.get(list);
  if (byId) for (const item of items) byId.set(item.id, item);
  if (grid) for (const item of items) enter(grid, item);
}

/** Take a record off the ground; later records keep their order. Returns where it was, which is now where the next one is. */
export function removeItem(s: Game, item: GroundItem): number {
  const list = writable(s), hinted = indexes.get(list)?.get(item.id);
  const at = hinted !== undefined && list[hinted] === item ? hinted : list.indexOf(item);
  if (at < 0) throw new Error(`ground item ${item.id} is not on the ground`);
  indexes.delete(list);
  list.splice(at, 1);
  records.get(list)?.delete(item.id);
  leave(list, item);
  return at;
}

/**
 * Every ground record that could be within `reach` of `at`, in list order: a superset, never a ruling.
 * The caller's own test decides; a record whose position compares as nothing (NaN) is always offered.
 */
export function itemsNear(target: Pick<Game, 'items'> | readonly GroundItem[], at: Vec2, reach: number): GroundItem[] {
  const list = Array.isArray(target) ? target : (target as Pick<Game, 'items'>).items;
  if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) return list.slice();
  const grid = gridOf(list);
  return inOrder(grid, candidates(grid, at, reach));
}

function positions(list: readonly GroundItem[]): Map<ItemId, number> {
  let index = indexes.get(list);
  if (!index) { index = new Map(list.map((item, i) => [item.id, i])); indexes.set(list, index); }
  return index;
}

/** Where the ground record with this id sits in `s.items`, without scanning the list on every call. */
export function groundPosition(s: Game, id: ItemId): number | undefined {
  const list = s.items;
  let index = positions(list), at = index.get(id);
  // A list edited in place without groundList (a test arranging a scenario) is indexed again.
  if (index.size !== list.length || at !== undefined && list[at]?.id !== id) {
    indexes.delete(list); records.delete(list); index = positions(list); at = index.get(id);
  }
  return at;
}

/**
 * The ground record with this id, without rebuilding positions after a removal. Helpers maintain the lookup;
 * raw length changes rebuild it, and an existing positional index still detects stale requested positions.
 * Arbitrary same-length scenario edits must use groundList to invalidate every cache.
 */
export function groundItem(s: Game, id: ItemId): GroundItem | undefined {
  const list = s.items, index = indexes.get(list), at = index?.get(id);
  if (index && (index.size !== list.length || at !== undefined && list[at]?.id !== id)) groundPosition(s, id);
  let byId = records.get(list);
  if (!byId || byId.size !== list.length) {
    byId = new Map(list.map(item => [item.id, item])); records.set(list, byId);
  }
  // A scenario may replace a record in place while retaining its id and an existing positional index.
  const position = indexes.get(list)?.get(id);
  if (position !== undefined && byId.get(id) !== list[position]) byId.set(id, list[position]!);
  return byId.get(id);
}

/** Put `next` where `item` is on the ground. The id stays: the position index is carried across. */
export function replaceItem(s: Game, item: GroundItem, next: GroundItem): void {
  if (next.id !== item.id) throw new Error(`replacing ground item ${item.id} with ${next.id}`);
  const list = writable(s), hinted = indexes.get(list)?.get(item.id);
  const at = hinted !== undefined && list[hinted] === item ? hinted : list.indexOf(item);
  if (at < 0) throw new Error(`ground item ${item.id} is not on the ground`);
  list[at] = next;
  records.get(list)?.set(next.id, next);
  const order = leave(list, item);
  if (order !== undefined) enter(grids.get(list)!, next, order);
}

/** Freeze the ground list and its new records for payloads to share. Free when nothing changed since the last time. */
export function publishItems(s: Game): readonly GroundItem[] {
  const list = s.items;
  if (!published.has(list)) {
    for (const item of list) if (!Object.isFrozen(item)) Object.freeze(item);
    published.add(list);
  }
  return list;
}

/**
 * `JSON.stringify(list)`, kept per published list and per frozen record, since neither is edited once published.
 * Any other list is serialized whole.
 */
export function itemsJson(list: readonly GroundItem<ItemKey>[]): string {
  return published.has(list) ? publishedListText(list) : JSON.stringify(list);
}
