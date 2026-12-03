// 17.8: Corey's lightness-ordered IBM palette, from tier 1 to tier 5.
const tiers = ['#6239DC', '#4873EC', '#FF5EA2', '#FF8E60', '#FFB428'].map((colour, index) => ({
  tier: index + 1,
  colour,
  rgb: Number.parseInt(colour.slice(1), 16),
}));

/** Recorded weapon quality is the tier. Legacy items without quality are tier 1 (14). */
export function weaponTier(item) {
  return item?.kind === 'weapon' ? tiers[(item.quality ?? 1) - 1] : undefined;
}
