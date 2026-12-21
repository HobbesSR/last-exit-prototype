import type { DiscoveryMemory, GroundItem, ItemId, Vec2 } from '../types.ts';

/** A remembered item with the order it was first remembered in, which a scan of the memory would meet it in. */
interface Held { seq: number; item: GroundItem; bucket: Held[] | null }
/**
 * Loot is found by coarse cell. A bot reaches about 210 units, so a few cells answer a query. This follows the ground
 * grid's pattern (`ground-items.ts`, #641) but is not that grid: the ground grid indexes a published list and
 * places only frozen records (anything else waits as loose and is read by every query), while a bot's memory is a
 * keyed `Map` of unfrozen copies, each replaced under its id on every sighting. Reusing it would leave every remembered item
 * loose, which is the scan this removes.
 */
const BUCKET = 256, SPAN = 1 << 15;

function bucketKey(x: number, y: number): number | undefined {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  const cx = Math.floor(x / BUCKET), cy = Math.floor(y / BUCKET);
  return Math.abs(cx) < SPAN && Math.abs(cy) < SPAN ? (cx + SPAN) * 2 * SPAN + cy + SPAN : undefined;
}

/**
 * Items as a bot last saw them (`DiscoveryMemory.items`), in insertion order, with the two questions a bot asks of
 * them answered without a scan: the power cells (a few, kept apart) and the other items near a point (kept in a grid).
 * A record is never edited in place once remembered; replacing it under its id keeps its place, as a `Map` does.
 */
export class ItemMemory extends Map<ItemId, GroundItem> {
  #held = new Map<ItemId, Held>();
  #cells = new Map<ItemId, Held>();
  #grid = new Map<number, Held[]>();
  /** Items with no usable position are offered to every query, as a position that compares as nothing is by `itemsNear`. */
  #loose: Held[] = [];
  #next = 0;

  static from(items: Iterable<readonly [ItemId, GroundItem]>): ItemMemory {
    const memory = new ItemMemory();
    for (const [id, item] of items) memory.set(id, item);
    return memory;
  }

  override set(id: ItemId, item: GroundItem): this {
    const held = this.#held.get(id);
    super.set(id, item);
    if (held) this.#unlink(id, held);
    const entry: Held = { seq: held ? held.seq : this.#next++, item, bucket: null };
    this.#held.set(id, entry);
    if (item.kind === 'cell') this.#cells.set(id, entry);
    else {
      const key = bucketKey(item.x, item.y);
      let bucket = key === undefined ? this.#loose : this.#grid.get(key);
      if (!bucket) this.#grid.set(key!, bucket = []);
      bucket.push(entry); entry.bucket = bucket;
    }
    return this;
  }

  override delete(id: ItemId): boolean {
    const held = this.#held.get(id);
    if (held) { this.#unlink(id, held); this.#held.delete(id); }
    return super.delete(id);
  }

  override clear(): void {
    super.clear();
    this.#held.clear(); this.#cells.clear(); this.#grid.clear(); this.#loose = [];
  }

  #unlink(id: ItemId, held: Held): void {
    if (held.item.kind === 'cell') { this.#cells.delete(id); return; }
    const bucket = held.bucket!, at = bucket.indexOf(held);
    bucket[at] = bucket[bucket.length - 1]!; bucket.pop();
    if (!bucket.length && bucket !== this.#loose) this.#grid.delete(bucketKey(held.item.x, held.item.y)!);
  }

  /** The power cells, in the order they were remembered, which an id that changes kind keeps. */
  cellItems(): GroundItem[] { return [...this.#cells.values()].sort((a, b) => a.seq - b.seq).map(held => held.item); }

  /**
   * The items that are not power cells and could be within `reach` of `at`, in the order they were remembered: a
   * superset, never a ruling, so the caller's own distance test decides.
   */
  near(at: Vec2, reach: number): GroundItem[] {
    const found: Held[] = [];
    // One unit past the reach, so a rounding difference between this bound and the caller's distance cannot exclude.
    const x0 = Math.floor((at.x - reach - 1) / BUCKET), x1 = Math.floor((at.x + reach + 1) / BUCKET);
    const y0 = Math.floor((at.y - reach - 1) / BUCKET), y1 = Math.floor((at.y + reach + 1) / BUCKET);
    if (!(Number.isFinite(x0) && Number.isFinite(x1) && Number.isFinite(y0) && Number.isFinite(y1))) {
      for (const held of this.#held.values()) if (held.item.kind !== 'cell') found.push(held);
    } else {
      found.push(...this.#loose);
      for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
        const bucket = Math.abs(cx) < SPAN && Math.abs(cy) < SPAN ? this.#grid.get((cx + SPAN) * 2 * SPAN + cy + SPAN) : undefined;
        if (bucket) for (const held of bucket) found.push(held);
      }
    }
    return found.sort((a, b) => a.seq - b.seq).map(held => held.item);
  }
}

/**
 * The indexed form of a bot's remembered items, or undefined when it has none. Memory made by `discover` is indexed
 * already; a plain `Map` put there by a scenario is replaced by an indexed copy, once.
 */
export function rememberedItems(memory: DiscoveryMemory): ItemMemory | undefined {
  const items = memory.items;
  if (!items || items instanceof ItemMemory) return items;
  return memory.items = ItemMemory.from(items);
}
