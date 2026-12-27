import { briefShapeErrors } from './brief-validation.ts';
import { withBuilderInvocation } from './attestation.ts';
import { buildCover } from './strategies/cover.ts';
import { buildHut } from './strategies/hut.ts';
import { buildOpen } from './strategies/open.ts';
import { buildRubble } from './strategies/rubble.ts';
import { buildRuins } from './strategies/ruins.ts';
import { buildHall } from './strategies/hall.ts';
import { buildShipyard } from './strategies/shipyard.ts';
import { buildLandmark } from './strategies/landmark.ts';
import { buildDepot } from './strategies/depot.ts';
import { buildPlant } from './strategies/plant.ts';
import { buildCheckpoint } from './strategies/checkpoint.ts';
import { buildJunkyard } from './strategies/junkyard.ts';
import { buildRefuse } from './strategies/refuse.ts';
import { buildLaydown } from './strategies/laydown.ts';
import { buildPark } from './strategies/park.ts';
import { buildCompound } from './strategies/compound.ts';
import { buildBlock } from './strategies/block.ts';
import { buildArrival } from './strategies/arrival.ts';
import { buildDeparture } from './strategies/departure.ts';
import { buildCharging } from './strategies/charging.ts';
import { buildTransit } from './strategies/transit.ts';
import { irregularDistrict, searchLoot } from './strategies/search-loot.ts';
import type { BuildingObserver } from './building/trace.ts';
import type { BuiltRegion, RegionBrief, RegionTypeId } from './types.ts';

/**
 * A region type's strategy: its decomposer, if it has one, and its builders (51 stage 6).
 * One that builds from a building design hands each kept building to `observe`, for tools;
 * the trace is never part of the result (17.2.8 M30).
 */
export type RegionStrategy = (brief: RegionBrief, observe?: BuildingObserver) => BuiltRegion;
export type RegionTypeRegistry = Readonly<Record<RegionTypeId, RegionStrategy>>;

/**
 * The game's region types. Each catalogue type (54) is registered under its own name, with
 * its own strategy in `strategies/`. No current type uses a shared-strategy stand-in.
 */
export const REGION_TYPES: RegionTypeRegistry = Object.freeze({
  open: buildOpen,
  rubble: buildRubble,
  ruins: buildRuins,
  hall: buildHall,
  depot: buildDepot,
  compound: buildCompound,
  block: buildBlock,
  cover: buildCover,
  hut: buildHut,
  arrival: buildArrival,
  departure: buildDeparture,
  charging: buildCharging,
  transit: buildTransit,
  plant: buildPlant,
  checkpoint: buildCheckpoint,
  park: buildPark,
  junkyard: buildJunkyard,
  refuse: buildRefuse,
  laydown: brief => buildLaydown(brief),
  shipyard: buildShipyard,
  landmark: buildLandmark,
});

/**
 * Names the content `REGION_TYPES` builds. Changes to strategy content bump it (51.12 "Saving").
 * Result metadata used solely for presentation is exempt (20.1).
 */
export const REGION_TYPES_VERSION = 'types-76';

/**
 * Dispatch a brief to its region type's strategy (51 stage 6). The brief is checked as
 * input, and the builder must explicitly attest portal connectivity for its final brief
 * and geometry (20.1). `observe` is passed to the strategy, which may report the buildings it made.
 */
export function buildRegion(brief: RegionBrief, registry: RegionTypeRegistry = REGION_TYPES, observe?: BuildingObserver): BuiltRegion {
  const errors = briefErrors(brief);
  if (errors.length) throw new Error(`Invalid brief: ${errors.join(' ')}`);
  if (!Object.hasOwn(registry, brief.type)) throw new Error(`Unknown region type ${brief.type}.`);
  // Check shared game options even when a small lot returns before placing any loot.
  if (registry === REGION_TYPES) {
    irregularDistrict(brief);
    searchLoot(brief);
  }
  const briefClone = structuredClone(brief);
  return withBuilderInvocation(brief.type, brief, () => registry[brief.type]!(briefClone, observe), { omitUndefined: true });
}

/** Direct-dispatch diagnostics; delegation owns its own margin defaults (20.1). */
export function briefErrors(brief: RegionBrief): string[] {
  const errors = briefShapeErrors(brief);
  // Direct dispatch treats omitted fill as ownership for this pre-dispatch check.
  // Delegation instead derives missing fill from clear constraints before execution.
  if (brief?.fillCells === undefined && Array.isArray(brief?.cells) && Array.isArray(brief?.clearCells)) {
    const owned = new Set(brief.cells.filter(c => c).map(c => `${c.x},${c.y}`));
    for (const c of brief.clearCells) if (c && owned.has(`${c.x},${c.y}`))
      errors.push(`Clear cell ${c.x},${c.y} is available for filling.`);
  }
  return errors;
}
