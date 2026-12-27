import { discoverCordWitness, SCATTER_CORD_BUDGET } from './cord-witness.ts';
import { elementShapes } from './geometry.ts';
import { sealedShapes } from './sealed.ts';
import { validateFillConstraints } from './margins.ts';
import { validatePortalReach, type PortalReachResult } from './portals.ts';
import type { Shape } from '../../shared/shape.ts';
import type { BuiltMap, BuiltRegion, RegionElement } from './types.ts';

/** A region whose geometry doesn't keep its portal promise, with what the check found. */
export interface BrokenPromise { region: string; errors: string[] }

/**
 * What a builder's promise check finds in one region's own geometry (`diagnoseBuiltMap`),
 * empty when it keeps its promise. It reads the region alone, so a replay of one region
 * type's briefs (53.2) can run it without a map.
 *
 * The search is thorough (20.10): a grid miss is retried on a free-space mesh with every
 * segment swept, the proof cord adopters (hut, compound, park) keep while they place. A
 * grid-only check named routes between trees as broken that a hunter can walk (#750).
 */
export function diagnoseRegion({ brief, elements, sealed }: Pick<BuiltRegion, 'brief' | 'elements' | 'sealed'>): string[] {
  // Doors don't block a hunter, but they are geometry, so they must stay in the fill.
  const blockers = [...elements.flatMap(element => elementShapes(element)), ...sealedShapes({ brief, ...(sealed ? { sealed } : {}) })];
  const placed = elements.flatMap(element => elementShapes(element, true));
  const fill = validateFillConstraints(brief, placed);
  const { reach, cordWitnessRecovered } = diagnosePortals(brief, blockers);
  return reach.valid || cordWitnessRecovered ? fill : [...fill, ...reach.errors];
}

/** Only a route miss can be answered by a stronger search. */
export function onlyRouteMisses(reach: PortalReachResult): boolean {
  return !reach.valid && reach.failures.length === reach.errors.length
    && reach.failures.every(f => f.reason === 'unreachable');
}

/** Keep the thorough search evidence even when a separate swept witness recovers the route. */
export function diagnosePortals(brief: BuiltRegion['brief'], blockers: Shape[]) {
  const reach = validatePortalReach({ ...brief, blockers }, { search: 'thorough' });
  return { reach, cordWitnessRecovered: onlyRouteMisses(reach) && recoverCord(brief, blockers) };
}

function recoverCord(brief: BuiltRegion['brief'], blockers: Shape[]): boolean {
  // A pile can change mesh triangulation without blocking the original turn (#1836).
  // Recover the empty lot's paths independently and re-sweep them against every
  // final obstacle. Only a complete witness for all stands answers a route miss.
  const budget = SCATTER_CORD_BUDGET;
  let cord = discoverCordWitness(brief, [], [], undefined, budget);
  if (!cord.ok) return false;
  if (discoverCordWitness(brief, blockers, [], cord.witness, budget).ok) return true;
  // A final perimeter wall can hide a turn even on a tiny lot. Try up to
  // eight prefixes, keeping the established batches for dense yards (#1965).
  // Every reused path is swept against the full prefix, including the last.
  const stride = Math.max(blockers.length > 64 ? 64 : 1, Math.ceil(blockers.length / 8));
  if (blockers.length <= stride) return false;
  for (let start = 0; start < blockers.length; start += stride) {
    cord = discoverCordWitness(brief, blockers.slice(0, start + stride), [], cord.witness, budget);
    if (!cord.ok) return false;
  }
  return true;
}

/**
 * A diagnostic for a built map (51 stage 8): run the elective portal check
 * (`validatePortalReach`) on every region's own geometry, and name each region whose
 * builder broke its promise. It checks each region against its own brief, never the whole
 * map, because reachability is inferred (51 principle 8). So a sealed pocket inside a
 * region is the builder's business, and is never named.
 *
 * It locates defects; it never rejects or repairs a map. A route it finds is swept, but a
 * miss is not proof: a region it names may still be passable.
 */
export function diagnoseBuiltMap(map: BuiltMap<RegionElement>): BrokenPromise[] {
  return map.regions.flatMap((region) => {
    const errors = diagnoseRegion(region);
    return errors.length ? [{ region: region.brief.id, errors }] : [];
  });
}
