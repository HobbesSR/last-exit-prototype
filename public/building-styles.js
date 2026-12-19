// Shared building styles, client side (#2013, 11.2.3 "Share roof styles across buildings").
// The styles are data in `shared/config/building-styles.json`: each names a roof finish and its
// paints. Map data names a style and a wear level; this module fills in the names, and
// `public/appearance.js` stays the only place a name becomes a colour (29.4.2).

import { BUILDING_STYLES } from '../shared/building-styles.ts';

/** Roof constructions: rib pitch as a multiple of the roof binding's, and the ridge's cream mix. */
export const ROOF_FINISHES = Object.freeze({
  'folded-metal': Object.freeze({ pitch: 1, highlight: 0.12 }),
  'broad-panel': Object.freeze({ pitch: 2, highlight: 0.08 }),
});

/**
 * A building descriptor with its style's finish and paints filled in. The descriptor keeps its
 * sign placement, neglect marks and wear. A style without a sign draws none. A descriptor
 * without a known style keeps only its wear and placement data.
 */
export function expandBuildingStyle(desc) {
  if (!desc) return desc;
  const { floorMaterial, wallMaterial, roofPaint, roofRim, interiorTrim, finish, roofSign: sign, ...placement } = desc;
  const found = desc?.style && Object.hasOwn(BUILDING_STYLES, desc.style) ? BUILDING_STYLES[desc.style] : undefined;
  const signPlacement = sign && { dx: sign.dx, dy: sign.dy, w: sign.w, h: sign.h };
  if (!found) return { ...placement, roofSign: signPlacement };
  const { roofSign, ...paints } = found;
  return {
    ...placement,
    ...paints,
    roofSign: roofSign && signPlacement ? { ...roofSign, ...signPlacement } : undefined,
  };
}
