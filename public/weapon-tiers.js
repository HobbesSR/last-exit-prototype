// 17.8: Corey's lightness-ordered IBM palette, from tier 1 to tier 5, plus pipless dark-grey tier 0 (#1826).
export const COMMON_TIER = Object.freeze({ tier: 0, colour: '#505050', rgb: 0x505050 });

const tiers = ['#6239DC', '#4873EC', '#FF5EA2', '#FF8E60', '#FFB428'].map((colour, index) => ({
  tier: index + 1,
  colour,
  rgb: Number.parseInt(colour.slice(1), 16),
}));

/** Recorded weapon quality is the tier. Legacy items without quality are tier 1 (14). Explicit 0 is common tier 0. */
export function weaponTier(item) {
  if (item?.kind !== 'weapon') return undefined;
  const quality = item.quality ?? 1;
  return quality === 0 ? COMMON_TIER : tiers[quality - 1];
}

/** Display tier for a ground or carried item: explicit tier/quality 0 is common tier 0, weapons follow quality 1..5. */
export function itemTier(item) {
  if (!item) return undefined;
  if (item.tier === 0 || item.quality === 0) return COMMON_TIER;
  return weaponTier(item);
}
