import { itemRoll, qualityFromWeights, spatialMix, virtualZone } from '../loot-tiers.ts';
import type { GameMap, Vec2 } from '../types.ts';
import type { ItemDefinition } from './item-catalogue.ts';

export type TierWeights = readonly [number, number, number, number, number];
type TierTable = readonly [TierWeights, TierWeights, TierWeights, TierWeights, TierWeights];

const starterWeights = [1, 0, 0, 0, 0] as const;

/** Rows follow spatial mixes 1–5. Columns give weights for item tiers 1–5. */
export const LOOT_TIER_TABLES = {
  general: [
    [70, 25, 5, 0, 0],
    [35, 45, 18, 2, 0],
    [10, 30, 40, 18, 2],
    [0, 10, 30, 45, 15],
    [0, 0, 10, 40, 50],
  ],
  starter: [starterWeights, starterWeights, starterWeights, starterWeights, starterWeights],
} as const satisfies Record<string, TierTable>;

export type LootTableName = keyof typeof LOOT_TIER_TABLES;

export interface LootSite extends Vec2 {
  /** Stable within the map, available before any item gets an instance ID. */
  id: string;
  table: LootTableName;
  labels: readonly string[];
}

/** Resolve one loot draw from the selected content catalogue, which has unique definition IDs. */
export function rollLoot(
  catalogue: readonly ItemDefinition[], map: Pick<GameMap, 'width' | 'height'>, seed: number, site: LootSite,
): ItemDefinition | undefined {
  return drawLoot(catalogue, seed, site.id, siteWeights(map, site), site.labels);
}

/** The named table's tier weights at a site's position: the row for its 5×5 spatial mix (LR6). */
export function siteWeights(map: Pick<GameMap, 'width' | 'height'>, site: Vec2 & Pick<LootSite, 'table'>): TierWeights {
  if (!Object.hasOwn(LOOT_TIER_TABLES, site.table)) throw new RangeError(`Unknown loot tier table: ${site.table}`);
  return LOOT_TIER_TABLES[site.table][spatialMix(virtualZone(map, site)) - 1]!;
}

/**
 * Draw one item for a site from its tier weights and labels, keyed by seed and site ID. The Rust core holds a
 * bit-equal copy for containers rolled when opened (`rust/core/src/tick/loot.rs`; 27's two-copies table).
 */
export function drawLoot(
  catalogue: readonly ItemDefinition[], seed: number, id: string, weights: readonly number[], siteLabels: readonly string[],
): ItemDefinition | undefined {
  const site = { id };
  const labels = new Set(siteLabels);
  const pools = new Map<number, ItemDefinition[]>();
  for (const item of catalogue) {
    if (!item.labels.some(label => labels.has(label))) continue;
    const pool = pools.get(item.tier);
    if (pool) pool.push(item);
    else pools.set(item.tier, [item]);
  }

  const availableWeights = weights.map((weight, index) => pools.has(index + 1) ? weight : 0);
  let tier = 0;
  if (availableWeights.some(weight => weight > 0)) {
    tier = qualityFromWeights(availableWeights, itemRoll(seed, JSON.stringify([site.id, 'tier'])));
  } else {
    // Fall back below the row's tier range when the matching catalogue is sparse.
    const firstWeightedIndex = weights.findIndex(weight => weight > 0);
    tier = weights.findLastIndex((_, index) => index < firstWeightedIndex && pools.has(index + 1)) + 1;
  }
  if (tier === 0) return undefined;
  const pool = pools.get(tier)!;
  // The shotgun keeps its original sort position so the rename does not change a site's draw.
  const sortId = (id: string) => id === 'shotgun' ? 'scattergun' : id;
  const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  pool.sort((a, b) => compare(sortId(a.id), sortId(b.id)) || compare(a.id, b.id));
  const itemIndex = Math.floor(itemRoll(seed, JSON.stringify([site.id, 'item'])) * pool.length);
  return pool[itemIndex];
}
