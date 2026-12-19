import { compareCells } from '../kernel/cell.ts';
import { CELL_SCALE } from '../kernel/scale.ts';
import { circle, rect, type Shape } from '../../shared/shape.ts';
import { createBuilderCanvas, commitEach, mergeAssemblies, type BuilderCanvas, type SitingCanvas } from './canvas.ts';
import { elementShapes, findRegionRoute, shapesOverlap } from './geometry.ts';
import { boundaryBoxFilter } from './hints.ts';
import { portalApproaches } from './portals.ts';
import { placedElements, type Placed } from './placeables/placeable.ts';
import { rng } from './random.ts';
import { liveCord, ROUTED_PORTAL_LIMIT } from './strategies/scatter.ts';
import type { BuiltRegion, RegionBrief, RegionElement } from './types.ts';

/*
 * Pieces around a builder's own sites (20.8): its pieces leave each site's standing room clear and
 * keep it reachable, and one guard piece can be added near a site with none. The builder supplies
 * the pieces; cover's lattice and guard crate are one such supply (`strategies/cover.ts`).
 */

/**
 * A sited point that pieces and loot leave clear for `radius` around it. A body of radius
 * `reach`, by default `radius`, must still be able to walk to it.
 */
export interface ClearSite { x: number; y: number; radius: number; reach?: number }

/** The room each site keeps clear, as shapes for loot placement to avoid (`placeExplicitLoot`'s `avoid`). */
export function standingRoom(sites: readonly ClearSite[]): Shape[] {
  return sites.map(site => circle(site.x, site.y, site.radius));
}

/** Clear cells a guard keeps from every other piece: a doorway (52), so a hunter fits each aisle. */
const AISLE = CELL_SCALE.doorway;

/**
 * The canvas a post-filter commits on: portal approaches stay clear, as a live cord's siting did.
 * Taking pieces away from those a cord accepted can't break its cord, so this one has none.
 */
function approachCanvas(brief: RegionBrief, type: string): BuilderCanvas {
  return createBuilderCanvas(brief, brief.portals.length <= ROUTED_PORTAL_LIMIT ? portalApproaches(brief, type) : []);
}

/** Commits each piece as its own assembly. Siting has accepted them, so a refusal is an invariant failure. */
function commitPieces(brief: RegionBrief, canvas: BuilderCanvas, elements: readonly RegionElement[], type: string) {
  for (const element of elements) if (!canvas.commit({ elements: [element] }))
    throw new Error(`Region ${brief.id}: the canvas refused ${type.toLowerCase()} piece ${element.label}, which ${type.toLowerCase()}'s siting accepted.`);
}

/**
 * `elements`, less any that would claim a site's standing room or `keepClear`. A piece that would
 * cut a site's route from `root` is dropped too, so a core element region keeps its sites reachable
 * from its first portal. Dropping pieces can't break a portal route. `type` names the supplier in
 * portal approaches and errors.
 */
export function keepSitesClear(brief: RegionBrief, elements: readonly RegionElement[], sites: readonly ClearSite[],
  { root, keepClear = [], type }: { root?: { x: number; y: number } | undefined; keepClear?: readonly Shape[]; type: string }): RegionElement[] {
  const discs = [...sites.map(site => circle(site.x, site.y, site.radius)), ...keepClear];
  const canvas = approachCanvas(brief, type), blockers: Shape[] = [];
  for (const element of elements) {
    const shapes = elementShapes(element);
    if (shapes.some(shape => discs.some(disc => shapesOverlap(shape, disc)))) continue;
    const next = [...blockers, ...shapes];
    if (root && sites.some(site => !findRegionRoute(canvas.access, next, root, site, site.reach ?? site.radius))) continue;
    commitPieces(brief, canvas, [element], type);
    blockers.push(...shapes);
  }
  return [...canvas.elements];
}

/** Pieces with a count of guards a fresh cord refused to add (`guardNear`). */
export type NearCover = Pick<BuiltRegion, 'elements'> & { readonly guardsSkipped?: number };

export interface GuardOptions {
  /** The guard, built at the origin, either way round. */
  guard: (turned: boolean) => Placed<unknown>;
  label: string;
  /** Dresses a sited guard, such as with an element appearance, before its shapes are read. */
  dress?: ((element: RegionElement) => RegionElement) | undefined;
  /** Names the supplier in portal approaches, the seeded pick's stream and errors. */
  type: string;
}

/**
 * Makes sure some piece stands within `within` of `site`'s clear disc: if none of `cover`'s
 * does, one guard is added there, if the region has room. It keeps `AISLE` clear cells from every
 * other piece and leaves portal approaches clear. It never cuts `site`'s route from `root`, and up
 * to `ROUTED_PORTAL_LIMIT` portals it stands only where a live cord still joins every portal stand
 * (20.10, #787). The pick among places that qualify is seeded.
 *
 * It only adds: if a fresh cord now refuses any of the given pieces (the search's own
 * non-monotonicity), they are returned unchanged and `guardsSkipped` counts it, which callers
 * put in the manifest so a sweep shows it (#787).
 */
export function guardNear(brief: RegionBrief, cover: NearCover, site: ClearSite, within: number,
  root: { x: number; y: number } | undefined, { guard, label, dress, type }: GuardOptions): NearCover {
  const size = brief.cellSize, disc = circle(site.x, site.y, site.radius), near = circle(site.x, site.y, site.radius + within);
  const blockers = cover.elements.flatMap(element => elementShapes(element));
  if (blockers.some(shape => shapesOverlap(shape, near))) return cover;

  const boundary = boundaryBoxFilter(brief, AISLE), routed = brief.portals.length <= ROUTED_PORTAL_LIMIT;
  let canvas: SitingCanvas;
  if (routed) {
    // The pieces already stood on a cord, so they commit as one. This only adds a guard: if the
    // search now refuses any of them (its own non-monotonicity), they are returned as given.
    const coordinator = liveCord(brief, type), pieces = cover.elements.map(element => ({ elements: [element] }));
    if (pieces.length && !coordinator.commit(mergeAssemblies(pieces)) && !commitEach(coordinator, pieces).every(Boolean))
      return { ...cover, guardsSkipped: (cover.guardsSkipped ?? 0) + 1 };
    canvas = coordinator;
  } else {
    const builder = createBuilderCanvas(brief);
    commitPieces(brief, builder, cover.elements, type);
    canvas = builder;
  }
  const fill = canvas.fill.cells;
  const clear = (x: number, y: number, w: number, h: number) => {
    const box = rect(x * size, y * size, w * size, h * size);
    return (routed || boundary.fits({ x, y, w, h })) && canvas.fits(box) && canvas.spaced(box, AISLE * size);
  };
  const places: RegionElement[] = [];
  for (const cell of [...fill].sort(compareCells)) for (const turned of [false, true]) {
    const placed = guard(turned), { w, h } = placed.demand.body;
    if (!clear(cell.x, cell.y, w, h)) continue;
    const [element] = placedElements(placed, label, cell.x, cell.y, size) as [RegionElement];
    const styled = dress ? dress(element) : element;
    const shapes = elementShapes(styled);
    if (shapes.some(shape => shapesOverlap(shape, near)) && !shapes.some(shape => shapesOverlap(shape, disc))) places.push(styled);
  }
  for (const element of rng(brief.seed, `${brief.id}:${type.toLowerCase()}-near`).shuffle(places)) {
    const shapes = elementShapes(element);
    if (root && !findRegionRoute(canvas.access, [...blockers, ...shapes], root, site, site.reach ?? site.radius)) continue;
    // On the cord a refusal means the guard would leave a portal without a cord; it is passed over.
    if (!canvas.commit({ elements: [element] })) {
      if (routed) continue;
      throw new Error(`Region ${brief.id}: the canvas refused ${type.toLowerCase()}'s guard, which its siting accepted.`);
    }
    return { ...cover, elements: [...cover.elements, element] };
  }
  return cover;
}
