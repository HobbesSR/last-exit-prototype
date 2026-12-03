import { contentById } from '../../shared/simulation/content.ts';

/**
 * Test-only reloading rules (formerly `content-ammo-1`) arranged directly on a base content set.
 * Returns fresh data so callers can mutate the returned content without sharing state.
 */
export function reloadingRules() {
  return {
    weapons: {
      pistol: { family: 'pistol', magazine: 12, reloadTicks: 20 },
      rifle: { family: 'automatic', magazine: 30, reloadTicks: 30 },
      shotgun: { family: 'shotgun', magazine: 6, reloadTicks: 30 },
    },
    reserves: { pistol: 72, automatic: 120, shotgun: 30 },
  };
}

/** Return a fresh clone of `base`, with `reloadingRules()` attached when `enabled` is true. */
export function withReloading(base = contentById('content-7'), enabled = true) {
  const copy = structuredClone(base);
  if (enabled) copy.reloading = reloadingRules();
  return copy;
}
