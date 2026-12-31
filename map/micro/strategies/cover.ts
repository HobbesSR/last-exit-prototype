import {
  attestPortalConnectivity, hazardBeside, placeHazardSites,
  connectedComponents, elementShapes, shapesOverlap, rng, boundaryBoxFilter,
  boxesAgainstHints, hintedCells, ROUTED_PORTAL_LIMIT, liveCord,
  withPerimeterWalls, expectPlaced, placedElements, type BuiltRegion, type Cell, type RegionBrief,
  type RegionElement, type RegionRandom, type ExecutionBuilder, createBuilderCanvas,
  type SitingCanvas, builtRegion, commonGroundLoot, keepSitesClear, guardNear, type ClearSite, type NearCover,
} from '../sdk.ts';
import { compareCells } from '../../kernel/cell.ts';
import { circle, rect } from '../../../shared/shape.ts';
import type { Shape } from '../../../shared/shape.ts';
import type { ElementAppearance, ObstacleAppearance } from '../../../shared/types.ts';
import { CELL_SCALE } from '../../kernel/scale.ts';
import { COVER_PIECE, COVER_PIECES, type CoverPieceName } from '../placeables/cover-piece.ts';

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
export const COVER_EXECUTOR_VERSION = 'cover-receiver-infill-2';

/**
 * Cover as a delegation receiver: a child uses the same ambient pockets
 * and accepts an inherited interface when its build there has a usable placement.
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
    const cached = previews.get(key);
    if (cached) return attestPortalConnectivity(cached);
    const built = buildCover(child);
    previews.set(key, built);
    return built;
  });
}

function coverExecution(build: (brief: RegionBrief) => BuiltRegion): ExecutionBuilder {
  return { version: COVER_EXECUTOR_VERSION, build,
    receiving: brief => build(brief).elements.length ? null : 'cover has no usable placement in the inherited fill' };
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
 * Seed pockets independently on each island of usable fill. A live cord protects
 * hunter routes up to ROUTED_PORTAL_LIMIT portals. Above it, keep a clear boundary
 * aisle instead. Common supplies use the pockets as anchors. Cover sites
 * no core elements; any the brief lists are left for the report to name (51 stage 8).
 */
export function buildCover(brief: RegionBrief): BuiltRegion {
  const pockets = ambientCover(brief);
  const result = withPerimeterWalls(brief, pockets, 'Cover');
  const loot = pocketLoot(brief, result.elements, pockets.elements);
  const filled = { ...result, loot, manifest: { ...result.manifest, loot: loot.length } };
  return attestPortalConnectivity(placeHazardSites(filled, () => ({
    anchors: pocketHazards(pockets.elements, brief.cellSize),
  })));
}

/** The traps to try beside cover pockets. Crates hide what waits behind them. Containers and barriers are posts to fire from. */
export const pocketHazards = (pockets: readonly RegionElement[], cellSize: number) => pockets.flatMap(e =>
  (e.label.startsWith('ambient-crate-') ? ['mine', 'spider'] as const : ['mine', 'turret'] as const).map(kind => hazardBeside(e, cellSize, kind)));

/** Common supplies anchored on the pockets: twice open ground's spread, and none without a pocket. */
const POCKET_CELLS_PER_SITE = 170;
function pocketLoot(brief: RegionBrief, elements: readonly RegionElement[], pockets: readonly RegionElement[]) {
  const shapes = pockets.flatMap(element => elementShapes(element));
  if (!shapes.length) return [];
  const reach = 2 * brief.cellSize;
  return commonGroundLoot(brief, elements, { cellsPerSite: POCKET_CELLS_PER_SITE, requireApproach: true,
    accepts: p => shapes.some(shape => shapesOverlap(circle(p.x, p.y, reach), shape)) });
}

/** Sparse, coordinated pockets that leave broad lanes between neighbouring arrangements. */
function ambientCover(brief: RegionBrief): BuiltRegion {
  const density = densityOf(brief);
  const random = rng(brief.seed, `${brief.id}:ambient-cover`);
  const routed = brief.portals.length <= ROUTED_PORTAL_LIMIT;
  const boundary = boundaryBoxFilter(brief, AISLE);
  const coordinator = routed ? liveCord(brief, 'Cover') : undefined;
  const staged = coordinator?.stage();
  const canvas: SitingCanvas = staged?.canvas ?? createBuilderCanvas(brief);
  coverPockets(canvas, random, density, { allows: box => routed || boundary.fits(box),
    spread: brief.parameters?.regionYards === 'on' && brief.parameters.density === undefined });
  staged?.flush();
  return builtRegion(brief, [...(coordinator ?? canvas).elements], []);
}

/**
 * Site cover's pockets over a canvas's open ground, an aisle apart from each other and from whatever already stands.
 * `allows` may refuse a piece's box of cells, and `spread` keeps pockets apart while there is room. For any builder whose ground should carry on its neighbours' cover.
 */
export function coverPockets(canvas: SitingCanvas, random: RegionRandom, density: number,
  { allows = () => true, spread = false }: { allows?: (box: { x: number; y: number; w: number; h: number }) => boolean; spread?: boolean } = {}): void {
  const size = canvas.fill.cellSize;
  const layouts: readonly (readonly { piece: CoverPieceName; x: number; y: number; turned: boolean }[])[] = [
    [{ piece: 'container', x: 0, y: 0, turned: false }, { piece: 'crate', x: 3, y: 2, turned: false }],
    [{ piece: 'barrier', x: 0, y: 0, turned: false }, { piece: 'barrier', x: 3, y: 2, turned: true }],
    [{ piece: 'crate', x: 0, y: 0, turned: false }, { piece: 'container', x: 2, y: 3, turned: true }],
  ];
  // Give each usable island its own anchors. A global lattice regularly misses
  // the small L-shaped scraps between buildings or on either side of a clear run.
  for (const island of connectedComponents(canvas.fill.cells)) {
    const target = Math.ceil(island.length * density / 23);
    const anchors: Cell[] = [];
    const slots = random.shuffle(island);
    for (let i = 0; i < slots.length && anchors.length < target; i++) {
      const slot = slots[i]!;
      // Give each arm a chance before a cluster takes a second pocket. Revisit
      // skipped cells once if the more distant anchors don't fit.
      if (spread && i < island.length && anchors.some(p => Math.abs(p.x - slot.x) < PERIOD && Math.abs(p.y - slot.y) < PERIOD)) {
        slots.push(slot);
        continue;
      }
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
        if (!allows({ x, y, w, h }) || !canvas.fits(box) || !canvas.spaced(box, AISLE * size)) break;
        const elements = placedElements(placed, `ambient-${part.piece}-${canvas.elements.length + 1}`, x, y, size);
        if (!canvas.commit({ elements })) break;
        started = true;
      }
      if (started) anchors.push(slot);
    }
  }
}

/**
 * Lattice cover for builders that filter pieces around their own sites. Distinct from
 * the ambient pockets used on open ground (#1965).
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

export interface CoverFacilityOptions {
  /** Facility-authored cover already sited on its cord, in place of the lattice. */
  pieces?: readonly RegionElement[] | undefined;
  pieceAppearance?: ((piece: RegionElement, index: number) => ObstacleAppearance | undefined) | undefined;
  firstElementAppearance?: ((piece: RegionElement) => ElementAppearance | undefined) | undefined;
  guardAppearance?: ObstacleAppearance | undefined;
  guardElementAppearance?: ((piece: RegionElement) => ElementAppearance | undefined) | undefined;
  /** Further ground no piece may claim, such as starter tools and their walk from the spawn. */
  keepClear?: readonly Shape[] | undefined;
}

/**
 * `sitedCover`'s lattice pieces around a builder's sites (`keepSitesClear`), dressed with the
 * facility's appearances.
 */
export function coverAround(brief: RegionBrief, sites: readonly ClearSite[], root?: { x: number; y: number },
  facility?: CoverFacilityOptions): Pick<BuiltRegion, 'elements'> {
  const pieces = facility?.pieces ?? sitedCover(brief).region.elements;
  const kept = keepSitesClear(brief, pieces, sites, { root, keepClear: facility?.keepClear ?? [], type: 'Cover' });
  const elements = kept.map((element, index) => {
    const obsApp = facility?.pieces ? undefined : facility?.pieceAppearance?.(element, index);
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

/** Guards `site` with one industrial crate (`guardNear`) when no cover stands within `within` of it. */
export function coverNear(brief: RegionBrief, cover: NearCover, site: ClearSite, within: number,
  root?: { x: number; y: number }, facility?: Pick<CoverFacilityOptions, 'guardAppearance' | 'guardElementAppearance'>): NearCover {
  const size = brief.cellSize, dressing = facility?.guardElementAppearance;
  return guardNear(brief, cover, site, within, root, {
    type: 'Cover', label: 'cover-guard',
    guard: turned => expectPlaced(COVER_PIECE.build({
      piece: 'container', turned, length: 1, offset: 0.5,
      appearance: facility?.guardAppearance ?? COVER_CONTAINER_APPEARANCE,
    }, size)),
    dress: dressing && (element => {
      const elemApp = dressing(element);
      return elemApp ? { ...element, template: { ...element.template, appearance: { ...element.template.appearance, ...elemApp } } } : element;
    }),
  });
}
