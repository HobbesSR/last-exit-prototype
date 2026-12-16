import { connectedComponents } from '../decomposition/analysis.ts';
import { compareCells } from '../../kernel/cell.ts';
import { circle, rect } from '../../../shared/shape.ts';
import type { Shape } from '../../../shared/shape.ts';
import type { ElementAppearance, ObstacleAppearance } from '../../../shared/types.ts';
import { elementShapes, findRegionRoute, shapesOverlap } from '../geometry.ts';
import { draw, rng } from '../random.ts';
import { boundaryBoxFilter, boxesAgainstHints, hintedCells } from '../hints.ts';
import { ROUTED_PORTAL_LIMIT, liveCord, portalApproaches, sitePiecesPerCell, withPerimeterWalls } from './scatter.ts';
import { areaLootCount, placeExplicitLoot } from '../loot.ts';
import { CELL_SCALE } from '../../kernel/scale.ts';
import { COVER_PIECE, COVER_PIECES, type CoverPieceName } from '../placeables/cover-piece.ts';
import { expectPlaced, placedElements } from '../placeables/placeable.ts';
import type { BuiltRegion, RegionBrief, RegionElement } from '../types.ts';
import type { ExecutionBuilder } from '../delegation-execute.ts';
import { commitEach, createBuilderCanvas, mergeAssemblies } from '../canvas.ts';
import type { BuilderCanvas, SitingCanvas } from '../canvas.ts';
import { builtRegion } from '../result.ts';
import { commonGroundLoot } from '../common-ground.ts';

/**
 * Authored minimal appearance descriptors for tactical cover pockets (`cover`, 11.1 §5.5, 54).
 * Crates, low masonry barriers, and industrial crates carry distinct material and wear identities.
 */
export const COVER_CRATE_APPEARANCE: ObstacleAppearance = Object.freeze<ObstacleAppearance>({
  material: 'awningsYellow',
  weathered: true,
});

export const COVER_BARRIER_APPEARANCE: ObstacleAppearance = Object.freeze<ObstacleAppearance>({
  material: 'dirtyCream',
  weathered: true,
  focalRim: { side: 'N' as const, color: 'weatheredCoral' },
});

export const COVER_CONTAINER_APPEARANCE: ObstacleAppearance = Object.freeze<ObstacleAppearance>({
  material: 'storefrontTeal',
  weathered: true,
  focalRim: { side: 'N' as const, color: 'sodiumAmber' },
});

export function selectCoverPieceAppearance(piece: CoverPieceName, roll = 0): ObstacleAppearance {
  if (piece === 'barrier') {
    return roll < 0.5
      ? COVER_BARRIER_APPEARANCE
      : { material: 'dustyStucco', weathered: true, focalRim: { side: 'S', color: 'sodiumAmber' } };
  }
  if (piece === 'container') {
    return roll < 0.5
      ? COVER_CONTAINER_APPEARANCE
      : { material: 'oxidizedMetal', weathered: true, focalRim: { side: 'E', color: 'weatheredCoral' } };
  }
  return roll < 0.34
    ? COVER_CRATE_APPEARANCE
    : roll < 0.67
      ? { material: 'storefrontTeal', weathered: true }
      : { material: 'oldSignRed', weathered: true };
}

/**
 * The cover receiver implementation (20.7); bump it when receiver output changes. The aggregate
 * `REGION_TYPES_VERSION` tracks a separate contract and does not move this.
 */
export const COVER_EXECUTOR_VERSION = 'cover-receiver-infill-1';

/**
 * Cover as a delegation receiver: a child's cover is `buildCover`'s, small-region fallback
 * included, and it accepts an inherited interface when its build there has a usable placement.
 * Registries name this entry for direct snapshot recovery.
 */
export const COVER_EXECUTION: ExecutionBuilder = Object.freeze(coverExecution(buildCover));

/**
 * The same receiver for one adopter invocation. Its receiving check and child build share
 * one preview per exact serialized child interface; a fresh entry starts with no previews.
 */
export function previewedCoverExecution(): ExecutionBuilder {
  const previews = new Map<string, BuiltRegion>();
  return coverExecution(child => {
    const key = JSON.stringify(child);
    if (!previews.has(key)) previews.set(key, buildCover(child));
    return previews.get(key)!;
  });
}

function coverExecution(build: (brief: RegionBrief) => BuiltRegion): ExecutionBuilder {
  return { version: COVER_EXECUTOR_VERSION, build,
    receiving: brief => build(brief).elements.length ? null : 'cover has no usable placement in the inherited fill' };
}

/**
 * Single pieces sited cell by cell (`sitePiecesPerCell`), when the lattice placed none. A failed
 * large piece can give way to a crate at the same site. Every demand is checked in full; a
 * fractional remnant of a barrier or container is never placed. Loot keeps its standing room.
 */
function fallbackCover(brief: RegionBrief, lattice: BuiltRegion, density: number): BuiltRegion {
  // Above this limit the lattice's boundary policy bounds route work, so there is no fallback.
  if (lattice.elements.length || density === 0 || brief.portals.length > ROUTED_PORTAL_LIMIT) return lattice;
  const size = brief.cellSize;
  // Sited on a draft of a live cord, and committed as far as the cord allows (#787).
  const coordinator = liveCord(brief, 'Cover'), staged = coordinator.stage();
  sitePiecesPerCell(staged.canvas, rng(brief.seed, `${brief.id}:cover-receiver-infill`), density, AISLE, 'cover', random => {
    const pick = random.next(), turned = random.next() < 0.5, length = random.next(), offset = random.next();
    let first = PIECES[0]!;
    for (let sum = 0, i = 0; i < PIECES.length; i++) if (pick < (sum += PIECES[i]!.weight)) { first = PIECES[i]!; break; }
    return [first, ...PIECES.filter(other => other !== first)].map(piece => ({ name: piece.name,
      place: () => expectPlaced(COVER_PIECE.build({ piece: piece.name, turned, length, offset, appearance: selectCoverPieceAppearance(piece.name, pick) }, size)) }));
  });
  staged.flush();
  const canvas = coordinator;
  if (!canvas.elements.length) return lattice;
  const loot = lattice.loot.filter(site => {
    const x = Math.floor(site.x / size), y = Math.floor(site.y / size);
    const stand = rect((x - 1) * size, (y - 1) * size, 3 * size, 3 * size);
    return canvas.elements.every(element => !shapesOverlap(stand, rect(element.x, element.y, element.template.w, element.template.h)));
  });
  return builtRegion(brief, [...canvas.elements], loot);
}

/** Cells between slots, one tile, so pieces read as sited rather than strewn. */
const PERIOD = 6;
/**
 * Clear cells between clusters: a doorway (52), so a hunter fits each aisle.
 */
const AISLE = CELL_SCALE.doorway;
const DENSITY = 0.55;
/** The most pieces in one slot's cluster. */
const CLUSTER = 3;
const CHANNEL = { loot: 701 };

/** The pieces a cluster draws from (`COVER_PIECE`), with their footprints in cells and their chance. */
const PIECES = ([['crate', 0.5], ['barrier', 0.35], ['container', 0.15]] as const)
  .map(([name, weight]) => ({ name, weight, w: COVER_PIECES[name].w, h: COVER_PIECES[name].h }));

function densityOf(brief: RegionBrief): number {
  const density = brief.parameters?.density ?? DENSITY;
  if (typeof density !== 'number' || !(density >= 0 && density <= 1)) throw new Error(`Region ${brief.id}: cover's density must be a number from 0 to 1.`);
  return density;
}

/**
 * The `cover` region type (54): small cover scattered on open ground, with no decomposer.
 *
 * Slots lie on a lattice `PERIOD` cells apart. A slot is taken with chance `density`, by a
 * cluster of up to `CLUSTER` crates, barriers and the odd industrial crate, at jittered spots in it.
 * Neighbouring slots keep an aisle between clusters. Candidate boxes stay owned and clear
 * of portal approaches. Up to `ROUTED_PORTAL_LIMIT` portals nothing else is reserved between them: clusters are
 * sited on a draft of a live cord (20.10), which commits as many pieces as keep a hunter cord
 * to every portal stand, and a refused piece is passed over (#787). Past that, boxes keep an
 * aisle from the boundary instead. Hinted runs guide
 * the first piece in each eligible slot. When the lattice places nothing, as in a one-tile
 * region, single pieces are sited cell by cell instead (#717). A region too small for a piece stays clear.
 *
 * Cover sites
 * no core elements; any the brief lists are left for the report to name (51 stage 8).
 */
export function buildCover(brief: RegionBrief): BuiltRegion {
  // Walls go last, so the fallback still runs when the lattice placed nothing (#852).
  if (brief.parameters?.connectorPilot === true) {
    const pockets = ambientCover(brief);
    const result = withPerimeterWalls(brief, pockets, 'Cover');
    const loot = commonGroundLoot(brief, result.elements, pockets.elements);
    return { ...result, loot, manifest: { ...result.manifest, loot: loot.length } };
  }
  const result = withPerimeterWalls(brief, fallbackCover(brief, sitedCover(brief).region, densityOf(brief)), 'Cover');
  const loot = placeExplicitLoot(brief, result.elements, [
    ...(brief.cells.length >= 72
      ? [{ id: 'case', table: 'general' as const, labels: ['weapon'], container: 'gun-case' as const, spots: ['alcove'] as const, minEnclosure: 2, count: areaLootCount(brief.cells.length, 450, 1, 3) }]
      : []),
    ...(brief.cells.length >= 144 || (brief.cells.length >= 24 && draw(brief.seed, 0, 0, CHANNEL.loot) < 0.35)
      ? [{ id: 'supply', table: 'general' as const, labels: ['weapon', 'consumable', 'battery'], spots: ['alcove', 'cover'] as const, minEnclosure: 1, count: areaLootCount(brief.cells.length, 220, 1, 5) },
        { id: 'loose-ammo', table: 'starter' as const, labels: ['ammo'], spots: ['alcove', 'cover'] as const, minEnclosure: 1 }]
      : []),
  ]);
  return { ...result, loot, manifest: { ...result.manifest, loot: loot.length } };
}

/** Sparse, coordinated pockets that leave broad lanes between neighbouring arrangements. */
function ambientCover(brief: RegionBrief): BuiltRegion {
  const size = brief.cellSize, density = densityOf(brief);
  const random = rng(brief.seed, `${brief.id}:ambient-cover`);
  const routed = brief.portals.length <= ROUTED_PORTAL_LIMIT;
  const boundary = boundaryBoxFilter(brief, AISLE);
  const coordinator = routed ? liveCord(brief, 'Cover') : undefined;
  const staged = coordinator?.stage();
  const canvas: SitingCanvas = staged?.canvas ?? createBuilderCanvas(brief);
  const layouts: readonly (readonly { piece: CoverPieceName; x: number; y: number; turned: boolean }[])[] = [
    [{ piece: 'container', x: 0, y: 0, turned: false }, { piece: 'crate', x: 3, y: 2, turned: false }],
    [{ piece: 'barrier', x: 0, y: 0, turned: false }, { piece: 'barrier', x: 3, y: 2, turned: true }],
    [{ piece: 'crate', x: 0, y: 0, turned: false }, { piece: 'container', x: 2, y: 3, turned: true }],
  ];
  // Give each usable island its own anchors. A global lattice regularly misses
  // the small L-shaped scraps between buildings or on either side of a clear run.
  for (const island of connectedComponents(canvas.fill.cells)) {
    const target = Math.ceil(island.length * density / 23);
    let pockets = 0;
    for (const slot of random.shuffle(island)) {
      if (pockets >= target) break;
      const layout = layouts[random.int(0, layouts.length - 1)]!;
      const rotate = random.next() < 0.5;
      const dx = random.next() < 0.5 ? -1 : 1;
      const dy = random.next() < 0.5 ? -1 : 1;
      let started = false;
      for (const part of layout) {
        const placed = expectPlaced(COVER_PIECE.build({
          piece: part.piece, turned: rotate ? !part.turned : part.turned,
          length: random.next(), offset: random.next(), appearance: selectCoverPieceAppearance(part.piece, random.next()),
        }, size));
        const x = slot.x + dx * (rotate ? part.y : part.x);
        const y = slot.y + dy * (rotate ? part.x : part.y);
        const { w, h } = placed.demand.body;
        const box = rect(x * size, y * size, w * size, h * size);
        if ((!routed && !boundary.fits({ x, y, w, h })) || !canvas.fits(box) || !canvas.spaced(box, AISLE * size)) break;
        const elements = placedElements(placed, `ambient-${part.piece}-${canvas.elements.length + 1}`, x, y, size);
        if (!canvas.commit({ elements })) break;
        started = true;
      }
      if (started) pockets++;
    }
  }
  staged?.flush();
  return builtRegion(brief, [...(coordinator ?? canvas).elements], []);
}

/**
 * `buildCover`'s region before its fallback. Exported for tools that tell lattice cover from
 * fallback cover (#749).
 */
export function sitedCover(brief: RegionBrief): { region: BuiltRegion } {
  const density = densityOf(brief), size = brief.cellSize;
  const cells = [...brief.cells].sort(compareCells);
  // Up to `ROUTED_PORTAL_LIMIT` portals a live cord joins them (20.10); past that, keeping it is too dear, and
  // boxes keep an aisle from the boundary instead.
  const boundary = boundaryBoxFilter(brief, AISLE), routed = brief.portals.length <= ROUTED_PORTAL_LIMIT;

  const hinted = new Map<string, { x: number; y: number }[]>();
  for (const piece of PIECES) for (const [w, h] of [[piece.w, piece.h], [piece.h, piece.w]])
    hinted.set(`${w},${h}`, boxesAgainstHints(brief, w, h));
  const slots = rng(brief.seed, `${brief.id}:cover-slots`), phase = { x: slots.int(0, PERIOD - 1), y: slots.int(0, PERIOD - 1) };
  const firstHint = hintedCells(brief)[0];
  if (firstHint) { phase.x = ((firstHint.x % PERIOD) + PERIOD) % PERIOD; phase.y = ((firstHint.y % PERIOD) + PERIOD) % PERIOD; }
  const onLattice = (value: number, offset: number) => ((value - offset) % PERIOD + PERIOD) % PERIOD === 0;
  const coordinator = routed ? liveCord(brief, 'Cover') : undefined, staged = coordinator?.stage();
  const canvas: SitingCanvas = staged?.canvas ?? createBuilderCanvas(brief);
  const cellBox = (x: number, y: number, w: number, h: number) => rect(x * size, y * size, w * size, h * size);
  const clear = (x: number, y: number, w: number, h: number) => (routed || boundary.fits({ x, y, w, h })) && canvas.fits(cellBox(x, y, w, h));
  for (const slot of cells) {
    if (!onLattice(slot.x, phase.x) || !onLattice(slot.y, phase.y)) continue;
    // Every slot draws the same numbers whether or not it is taken, so one slot's fate never shifts another's.
    const taken = slots.next() < density, wanted = 1 + Math.floor(slots.next() * CLUSTER);
    const draws = Array.from({ length: CLUSTER }, () => ({ pick: slots.next(), turned: slots.next() < 0.5, jx: slots.next(), jy: slots.next(), length: slots.next(), offset: slots.next() }));
    if (!taken) continue;
    // A cluster stays inside the slot's first PERIOD - AISLE cells, so neighbouring clusters keep the aisle.
    // Its bounding box stays owned and clear of portal approaches as it grows.
    let box: { x0: number; y0: number; x1: number; y1: number } | undefined;
    for (const { pick, turned, jx, jy, length, offset } of draws.slice(0, wanted)) {
      let piece = PIECES[0]!;
      for (let sum = 0, i = 0; i < PIECES.length; i++) if (pick < (sum += PIECES[i]!.weight)) { piece = PIECES[i]!; break; }
      const w = turned ? piece.h : piece.w, h = turned ? piece.w : piece.h;
      const hint = box ? undefined : hinted.get(`${w},${h}`)?.find(candidate => candidate.x >= slot.x && candidate.y >= slot.y
        && candidate.x + w <= slot.x + PERIOD - AISLE && candidate.y + h <= slot.y + PERIOD - AISLE);
      const x = hint?.x ?? slot.x + Math.floor(jx * (PERIOD - AISLE - w + 1));
      const y = hint?.y ?? slot.y + Math.floor(jy * (PERIOD - AISLE - h + 1));
      const grown = box ? { x0: Math.min(box.x0, x), y0: Math.min(box.y0, y), x1: Math.max(box.x1, x + w), y1: Math.max(box.y1, y + h) } : { x0: x, y0: y, x1: x + w, y1: y + h };
      if (!canvas.spaced(cellBox(x, y, w, h)) || !clear(grown.x0, grown.y0, grown.x1 - grown.x0, grown.y1 - grown.y0)) continue;
      const assembly = placedElements(expectPlaced(COVER_PIECE.build({ piece: piece.name, turned, length, offset, appearance: selectCoverPieceAppearance(piece.name, jx) }, size)), `cover-${piece.name}-${canvas.elements.length + 1}`, x, y, size);
      if (!canvas.commit({ elements: assembly })) continue;
      box = grown;
    }
  }
  staged?.flush();
  // The result reads what the cord kept.
  const placed: SitingCanvas = coordinator ?? canvas;

  const elements = [...placed.elements];
  return { region: builtRegion(brief, elements, []) };
}

/**
 * The canvas a post-filter commits on: portal approaches stay clear, as `sitedCover`'s did. Taking
 * pieces away from cover the cord accepted can't break its cord, so this one has none.
 */
function approachCanvas(brief: RegionBrief): BuilderCanvas {
  return createBuilderCanvas(brief, brief.portals.length <= ROUTED_PORTAL_LIMIT ? portalApproaches(brief, 'Cover') : []);
}

/** Commits each piece as its own assembly, as `buildCover` did. Siting has accepted them, so a refusal is an invariant failure. */
function commitPieces(brief: RegionBrief, canvas: BuilderCanvas, elements: readonly RegionElement[]) {
  for (const element of elements) if (!canvas.commit({ elements: [element] }))
    throw new Error(`Region ${brief.id}: the canvas refused cover piece ${element.label}, which cover's siting accepted.`);
}

/**
 * A sited point that cover and loot leave clear for `radius` around it. A body of radius
 * `reach`, by default `radius`, must still be able to walk to it.
 */
export interface ClearSite { x: number; y: number; radius: number; reach?: number }

/** The room each site keeps clear, as shapes for loot placement to avoid (`placeExplicitLoot`'s `avoid`). */
export function standingRoom(sites: readonly ClearSite[]): Shape[] {
  return sites.map(site => circle(site.x, site.y, site.radius));
}

export interface CoverFacilityOptions {
  pieceAppearance?: ((piece: RegionElement, index: number) => ObstacleAppearance | undefined) | undefined;
  firstElementAppearance?: ((piece: RegionElement) => ElementAppearance | undefined) | undefined;
  guardAppearance?: ObstacleAppearance | undefined;
  guardElementAppearance?: ((piece: RegionElement) => ElementAppearance | undefined) | undefined;
}

/**
 * `buildCover`'s pieces, less any that would claim a site's standing room. A piece
 * that would cut a site's route from `root` is dropped too, so a core element region keeps
 * its sites reachable from its first portal. Dropping cover can't break a portal route.
 */
export function coverAround(brief: RegionBrief, sites: readonly ClearSite[], root?: { x: number; y: number },
  facility?: CoverFacilityOptions): Pick<BuiltRegion, 'elements'> {
  const discs = sites.map(site => circle(site.x, site.y, site.radius));
  const { region: cover } = sitedCover(brief);
  const canvas = approachCanvas(brief), blockers: Shape[] = [];
  for (const element of cover.elements) {
    const shapes = elementShapes(element);
    if (shapes.some(shape => discs.some(disc => shapesOverlap(shape, disc)))) continue;
    const next = [...blockers, ...shapes];
    if (root && sites.some(site => !findRegionRoute(canvas.access, next, root, site, site.reach ?? site.radius))) continue;
    commitPieces(brief, canvas, [element]);
    blockers.push(...shapes);
  }
  const elements = [...canvas.elements].map((element, index) => {
    const obsApp = facility?.pieceAppearance?.(element, index);
    const elemApp = index === 0 ? facility?.firstElementAppearance?.(element) : undefined;
    if (!obsApp && !elemApp) return element;
    return {
      ...element,
      template: {
        ...element.template,
        ...(elemApp ? { appearance: { ...element.template.appearance, ...elemApp } } : {}),
        ...(obsApp ? { parts: element.template.parts.map(p => p.part === 'obstacle' ? { ...p, appearance: obsApp } : p) } : {}),
      },
    };
  });
  return { elements };
}

/**
 * Makes sure some cover stands within `within` of `site`'s clear disc: if none of `elements`
 * does, one industrial crate is added there, if the region has room. Like `buildCover`'s clusters,
 * it keeps `AISLE` clear cells from every other piece and leaves portal approaches clear. It never cuts `site`'s route from `root`,
 * and up to `ROUTED_PORTAL_LIMIT` portals it stands only where a live cord still joins every portal stand (20.10, #787).
 * The pick among places that qualify is seeded.
 *
 * It only adds: if a fresh cord now refuses any of the given cover (the search's own
 * non-monotonicity), the cover is returned unchanged and `guardsSkipped` counts it, which
 * callers put in the manifest so a sweep shows it (#787).
 */
export type NearCover = Pick<BuiltRegion, 'elements'> & { readonly guardsSkipped?: number };
export function coverNear(brief: RegionBrief, cover: NearCover, site: ClearSite, within: number,
  root?: { x: number; y: number }, facility?: Pick<CoverFacilityOptions, 'guardAppearance' | 'guardElementAppearance'>): NearCover {
  const size = brief.cellSize, disc = circle(site.x, site.y, site.radius), near = circle(site.x, site.y, site.radius + within);
  const blockers = cover.elements.flatMap(element => elementShapes(element));
  if (blockers.some(shape => shapesOverlap(shape, near))) return cover;

  const boundary = boundaryBoxFilter(brief, AISLE), routed = brief.portals.length <= ROUTED_PORTAL_LIMIT;
  let canvas: SitingCanvas;
  if (routed) {
    // The cover already stood on a cord, so it commits as one. This only adds a guard: if the
    // search now refuses any of the cover (its own non-monotonicity), the cover is returned as given.
    const coordinator = liveCord(brief, 'Cover'), pieces = cover.elements.map(element => ({ elements: [element] }));
    if (pieces.length && !coordinator.commit(mergeAssemblies(pieces)) && !commitEach(coordinator, pieces).every(Boolean))
      return { ...cover, guardsSkipped: (cover.guardsSkipped ?? 0) + 1 };
    canvas = coordinator;
  } else {
    const builder = createBuilderCanvas(brief);
    commitPieces(brief, builder, cover.elements);
    canvas = builder;
  }
  const fill = canvas.fill.cells;
  const clear = (x: number, y: number, w: number, h: number) => {
    const box = rect(x * size, y * size, w * size, h * size);
    return (routed || boundary.fits({ x, y, w, h })) && canvas.fits(box) && canvas.spaced(box, AISLE * size);
  };
  const places: RegionElement[] = [];
  for (const cell of [...fill].sort(compareCells)) for (const turned of [false, true]) {
    const guard = expectPlaced(COVER_PIECE.build({
      piece: 'container', turned, length: 1, offset: 0.5,
      appearance: facility?.guardAppearance ?? COVER_CONTAINER_APPEARANCE,
    }, size)), { w, h } = guard.demand.body;
    if (!clear(cell.x, cell.y, w, h)) continue;
    const [element] = placedElements(guard, 'cover-guard', cell.x, cell.y, size) as [RegionElement];
    const elemApp = facility?.guardElementAppearance?.(element);
    const styled = elemApp ? { ...element, template: { ...element.template, appearance: { ...element.template.appearance, ...elemApp } } } : element;
    const shapes = elementShapes(styled);
    if (shapes.some(shape => shapesOverlap(shape, near)) && !shapes.some(shape => shapesOverlap(shape, disc))) places.push(styled);
  }
  for (const element of rng(brief.seed, `${brief.id}:cover-near`).shuffle(places)) {
    const shapes = elementShapes(element);
    if (root && !findRegionRoute(canvas.access, [...blockers, ...shapes], root, site, site.reach ?? site.radius)) continue;
    // On the cord a refusal means the guard would leave a portal without a cord; it is passed over.
    if (!canvas.commit({ elements: [element] })) {
      if (routed) continue;
      throw new Error(`Region ${brief.id}: the canvas refused cover's guard, which its siting accepted.`);
    }
    return { ...cover, elements: [...cover.elements, element] };
  }
  return cover;
}
