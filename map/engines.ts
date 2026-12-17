/** The game's region strategies supplied to macro's stages of the generation chain (50, 51). */
import type { RegionBrief } from './kernel/contract.ts';
import type { MapEngines } from './macro/src/chain/types.ts';
import { composeRegions } from './micro/compose.ts';
import { buildRegion, REGION_TYPES, REGION_TYPES_VERSION } from './micro/region-types.ts';
import type { RegionElement } from './micro/types.ts';
import { SCALE } from '../shared/config/scale.ts';

/** The version names the strategies used to build a saved map. */
export const GAME_ENGINES: MapEngines<RegionElement> = Object.freeze({
  version: REGION_TYPES_VERSION,
  // Wrapped, so macro's single argument never reaches the registry parameter.
  build: (brief: RegionBrief) => buildRegion(brief),
  compose: composeRegions,
});

/** Region types to which library classes may bind. */
export const GAME_REGION_TYPES: ReadonlySet<string> = new Set(Object.keys(REGION_TYPES));

/** Default brief cell size in world units: a live map's, from `shared/config/scale.json`. */
export const DEFAULT_CELL_SIZE = SCALE.worldUnitsPerCell;
