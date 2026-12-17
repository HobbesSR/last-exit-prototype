import type { Side } from '../port-terms.ts';
import { rect } from '../../../shared/shape.ts';
import { rng } from '../random.ts';
import { boxesOverlap, createAccessMask, createFillMask, createRegionMask } from '../geometry.ts';
import { portalEntranceBlocks, portalStands } from '../portals.ts';
import { hunterBlockFits, floodHunterYard } from '../yard.ts';
import { boxesAgainstHints } from '../hints.ts';
import { HOUSE } from '../placeables/house.ts';
import type { HouseDetails } from '../placeables/house.ts';
import { placedElements } from '../placeables/placeable.ts';
import type { Placed } from '../placeables/placeable.ts';
import type { BuildingObserver } from '../building/trace.ts';
import type { BuiltRegion, RegionBrief, RegionElement } from '../types.ts';
import type { BuildingAppearance } from '../../../shared/types.ts';
import { createTieredBuildingAppearance, type TieredAppearanceOptions } from '../building/decay.ts';
import { COVER_EXECUTION, previewedCoverExecution } from './cover.ts';
import { buildOpen } from './open.ts';
import { spareGround } from '../spare-ground.ts';
import { rankParcelFits, type ParcelFit } from '../parcel-fit.ts';
import type { PatchOffer } from '../delegation.ts';
import { delegateYardCandidates, yardDiagnostics, yardExtentBoxes } from '../yard-handoff.ts';
import type { YardDiagnostics } from '../yard-handoff.ts';
import type { BuilderCanvas } from '../canvas.ts';
import { createBuilderCanvas } from '../canvas.ts';
import { executeDelegation, flattenDelegationResult } from '../delegation-execute.ts';
import type { ExecutionContext, ExecutionOptions, ExecutionRegistry } from '../delegation-execute.ts';
import { builtRegion } from '../result.ts';
import { areaLootCount, placeExplicitLoot } from '../loot.ts';

/** The one-space house's box in cells (54, proposed). */
const BOX = 4;
/** A hunter fits a 2 × 2 block of cells, and moving it by one cell sweeps a 2 × 3 rectangle. */
const BODY = 2;
/** Bound composition work in unusually large merged regions; residual yards may still take cover. */
const MAX_HOUSES = 8;
/**
 * The larger designs, tried before the one-space house, largest first (54 `hut`, 56.3 L5). Each
 * names its spaces and the boxes it may take, in cells. Rooms are at least 3 × 3 (56).
 */
const LARGER: ReadonlyArray<{ spaces: number; boxes: ReadonlyArray<readonly [number, number]> }> = [
  { spaces: 3, boxes: [[6, 6], [8, 6], [6, 8], [9, 4], [4, 9]] },
  { spaces: 2, boxes: [[6, 4], [4, 6], [7, 5], [5, 7]] },
];

const SIDES: readonly Side[] = ['N', 'E', 'S', 'W'];
/** A box's house with its door on one side, as `HOUSE` builds it, or nothing where it refuses. */
type House = Placed<HouseDetails>;
/**
 * Authored minimal appearance descriptors for commercial retail storefronts (41.2 Step 5 / #586, #585, 11.1 §5.5).
 * Three visual decay tiers:
 * - `RETAIL_STOREFRONT_INTACT`: Surviving storefront-teal paint, clean coral signage, warm masonry, concrete floor.
 * - `RETAIL_STOREFRONT_WEATHERED`: Weathered coral roof, dusty stucco, faded teal signage, drainage stain, warm masonry floor.
 * - `RETAIL_STOREFRONT_DAMAGED`: Dirty cream roof, old red signage, cool concrete, cracked slate paving, drainage stain, floor stain, and competition scorch mark.
 */
export const RETAIL_STOREFRONT_INTACT: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'concrete',
  wallMaterial: 'warmMasonry',
  roofPaint: 'storefrontTeal',
  roofRim: 'weatheredCoral',
  interiorTrim: 'storefrontTeal',
  roofSign: {
    color: 'weatheredCoral',
    backing: 'structuralVoid',
    stripe: 'dirtyCream',
    dx: 18,
    dy: 14,
    w: 72,
    h: 18,
  },
});

export const RETAIL_STOREFRONT_WEATHERED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'warmMasonry',
  wallMaterial: 'dustyStucco',
  roofPaint: 'weatheredCoral',
  roofRim: 'storefrontTeal',
  interiorTrim: 'storefrontTeal',
  roofSign: {
    color: 'storefrontTeal',
    backing: 'structuralVoid',
    stripe: 'awningsYellow',
    dx: 16,
    dy: 14,
    w: 68,
    h: 18,
  },
  neglect: {
    fadedPanel: { dx: 16, dy: 36, w: 48, h: 24 },
    roofDrainStain: { dx: 80, dy: 30, w: 28, h: 20 },
  },
});

export const RETAIL_STOREFRONT_DAMAGED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'slatePaving',
  wallMaterial: 'coolConcrete',
  roofPaint: 'dirtyCream',
  roofRim: 'oldSignRed',
  interiorTrim: 'oldSignRed',
  roofSign: {
    color: 'oldSignRed',
    backing: 'structuralVoid',
    stripe: 'weatheredCoral',
    dx: 20,
    dy: 14,
    w: 64,
    h: 18,
  },
  neglect: {
    fadedPanel: { dx: 20, dy: 34, w: 44, h: 22 },
    roofDrainStain: { dx: 100, dy: 30, w: 26, h: 18 },
    floorStain: { dx: 80, dy: 60, w: 32, h: 22 },
    scorchMark: { dx: 50, dy: 80, w: 48, h: 32 },
  },
});

export const RETAIL_STOREFRONT_PRESETS: readonly [BuildingAppearance, BuildingAppearance, BuildingAppearance] = Object.freeze([
  RETAIL_STOREFRONT_INTACT,
  RETAIL_STOREFRONT_WEATHERED,
  RETAIL_STOREFRONT_DAMAGED,
]);

export type StorefrontAppearanceOptions = TieredAppearanceOptions;

/**
 * Procedural appearance generator for commercial retail storefronts across intact, weathered, and
 * competition-damaged visual decay tiers (11.1 §5.5, 41.2 Step 5, #586 / #585).
 * Generates bounded palette variants and footprint-aware, non-repeating wear and scorch placement.
 */
export function createStorefrontAppearance(options: StorefrontAppearanceOptions = {}): BuildingAppearance {
  return createTieredBuildingAppearance(options, {
    presets: RETAIL_STOREFRONT_PRESETS,
    tierChannel: 'tier',
    subRngChannel: (bw, bh, door) => `${bw}x${bh}:${door}`,
    doorAwarePanel: true,
    damagedSignScale: 0.75,
    weatheredFloorStainChance: 0.6,
  });
}

export function selectStorefrontAppearance(roll: number, footprint?: { w?: number; h?: number; door?: Side }): BuildingAppearance {
  return createStorefrontAppearance({ roll, ...footprint });
}

const houseFor = (w: number, h: number, door: Side, spaces: number, size: number, seed: number, ungated: boolean, appearance: BuildingAppearance): House | undefined => {
  const result = HOUSE.build({ w, h, door, spaces, seed, ungated, appearance }, size);
  return 'refused' in result ? undefined : result;
};

/**
 * The `hut` region type (54): up to eight small buildings with optional yard-to-cover delegation.
 *
 * The builder works in cells, where a hunter is a 2 × 2 block of yard cells. It tries designs
 * largest first: three spaces, then two, then the one-space house in a 4 × 4 box. Each design
 * tries its boxes in a
 * seeded order. It takes the first contained box that:
 * - lies in the reduced fill, so off every portal's clear margin, where its hunter stands are (20.6)
 * - leaves every two portals that the empty region joined still joined through the yard
 * - has a side whose doorstep, the 2 × 2 blocks outside the door, the yard joins to a portal.
 *
 * A larger design's spaces are allocated in its box (`allocateBuilding`), joined by interior
 * doors, with one door outside and windows as guidance. A design whose door or interior doors
 * miss on a side doesn't take that side. The house stands in the box with walls and a roof.
 * It has one door outside, so no route runs through it, and every space is reached through
 * that door. A region with no such box takes the terminal empty path (20.7).
 * Repeat that design search for additional houses, with two-cell inter-house aisles and a
 * complete two-cell exterior access ring. Cumulative floods protect every earlier doorstep
 * as well as the portals. Stop at the first no-fit search or eight houses, then offer unused
 * yard lobes without changing the houses. The hut pilot instead clusters up to three,
 * keeps supplies indoors and passes the ambient cover policy to accepted yards.
 *
 * A hut sites no core elements; any the brief
 * lists are left for the report to name (51 stage 8).
 *
 * `observe`, when given, sees the house's design, allocation and realization (`BuildingTrace`).
 */
export function buildHut(brief: RegionBrief, observe?: BuildingObserver): BuiltRegion {
  const result = flattenDelegationResult(buildHutGeneration(brief, observe ? { observe } : {}));
  // Chain saves derive this exact brief from the Layout. Canonical ordering and
  // derived margins belong to the owning execution, not the production adapter.
  return { ...result, brief };
}

/** Detached observations of the optional yard delegation attempt. */
export type HutYardDiagnostics = YardDiagnostics<'no-fill' | 'no-house'>;
export interface HutExecutionOptions extends ExecutionOptions {
  observeYard?: (diagnostics: HutYardDiagnostics) => void;
}
/** Owning generation object for inspection and versioned snapshot recovery (20.7). */
export function buildHutGeneration(brief: RegionBrief, options: HutExecutionOptions = {}) {
  // Cumulative probes recheck earlier children. Share a verdict only for
  // an identical prepared interface during this one generation.
  const { observeYard, ...executionOptions } = options;
  const entrances = new Map<string, string | null>();
  return executeDelegation(brief, {
    ...HUT_EXECUTION_REGISTRY,
    hut: {
      ...HUT_EXECUTION_REGISTRY.hut!,
      build: (b, c, observe) => buildRetainedHut(b, c, observe, observeYard),
      receiving(child) {
        const key = JSON.stringify(child);
        const cached = entrances.get(key);
        if (cached !== undefined) return cached;
        const verdict = acceptsHut(child);
        entrances.set(key, verdict);
        return verdict;
      },
    },
    cover: previewedCoverExecution(),
  }, executionOptions);
}

export const HUT_EXECUTION_REGISTRY: ExecutionRegistry = Object.freeze({
  hut: { version: 'hut-yard-5', build: buildRetainedHut, receiving: acceptsHut },
  open: { version: 'open-yard-1', build: child => buildOpen(child) },
  cover: COVER_EXECUTION,
});

// Test the actual inherited entrance without recursively populating the yard.
function acceptsHut(child: RegionBrief): string | null {
  return planHouses(child, 1).sites.length ? null : 'no reachable hut entrance';
}

function planHouses(brief: RegionBrief, limit: number, observe?: BuildingObserver) {
  const size = brief.cellSize, mask = createFillMask(brief), accessMask = createAccessMask(brief);
  const canvas = createBuilderCanvas(brief), sites: Site[] = [];
  // A bounded primary composition pass, before any yard is offered to cover.
  // Preserve the original first-house channels; each later house has its own.
  const pilot = brief.parameters?.hutPilot === true;
  if (!mask.cells.length) return { sites, canvas, noFill: true };
  for (let index = 0; index < limit; index++) {
    const suffix = index ? `:house-${index}` : '';
    const seed = Math.floor(rng(brief.seed, `${brief.id}:hut-design${suffix}`).next() * 2 ** 31);
    const appearanceSeed = Math.floor(rng(brief.seed, `${brief.id}:hut-appearance${suffix}`).next() * 2 ** 31);
    const ungated = pilot && rng(brief.seed, `${brief.id}:hut-entry${suffix}`).next() < 1 / 3;
    let site: Site | undefined;
    for (const { spaces, boxes } of LARGER) {
      const houses = new Map<string, House | null>();
      const cached = (w: number, h: number, side: Side) => {
        const key = `${w},${h},${side}`;
        if (!houses.has(key)) {
          const app = createStorefrontAppearance({
            seed: appearanceSeed,
            w: w * size,
            h: h * size,
            door: side,
          });
          houses.set(key, houseFor(w, h, side, spaces, size, seed, ungated, app) ?? null);
        }
        return houses.get(key) ?? undefined;
      };
      site = siteHut(brief, mask, accessMask, boxes, `${brief.id}:hut-site-${spaces}${suffix}`, cached, sites, canvas);
      if (site) break;
    }
    const smallBoxes: ReadonlyArray<readonly [number, number]> = [[BOX, BOX], [BOX, 3], [3, BOX], [3, 3]];
    site ??= siteHut(brief, mask, accessMask, smallBoxes, `${brief.id}:hut-site${suffix}`,
      (w, h, side) => {
        const app = createStorefrontAppearance({
          seed: appearanceSeed,
          w: w * size,
          h: h * size,
          door: side,
        });
        return houseFor(w, h, side, 1, size, seed, ungated, app);
      }, sites, canvas);
    if (!site) break;
    const { design, allocation, realization } = site.house.details;
    const label = index ? `hut-building-${index + 1}` : 'hut-building';
    const [element] = placedElements(site.house, label, site.x, site.y, size) as [RegionElement];
    const access = site.steps.map(step => {
      const [x, y] = step.split(',').map(Number) as [number, number];
      return rect(x * size, y * size, BODY * size, BODY * size);
    });
    if (!canvas.commit({ elements: [element], access })) throw new Error('Hut placement failed its canvas commit.');
    sites.push(site);
    observe?.({ label, origin: { x: element.x, y: element.y }, cellSize: size, design, allocation, realization });
  }
  return { sites, canvas, noFill: false };
}

function buildRetainedHut(brief: RegionBrief, context: ExecutionContext, observe?: BuildingObserver, observeYard?: HutExecutionOptions['observeYard']): BuiltRegion {
  const pilot = brief.parameters?.hutPilot === true;
  const { sites, canvas, noFill } = planHouses(brief, pilot ? 3 : MAX_HOUSES, observe);
  if (noFill) {
    observeYard?.(yardDiagnostics(brief.id, 'no-fill'));
    return context.empty('hut has no usable fill');
  }
  if (!sites.length) {
    observeYard?.(yardDiagnostics(brief.id, 'no-house'));
    return context.empty('hut has no house with a reachable doorstep');
  }
  const elements = [...canvas.elements];
  delegateYard(brief, sites, elements, context, observeYard);
  brief = context.brief;
  if (pilot) {
    // One search per retained roof. Never spend the yard's area on another case.
    const loot = placeExplicitLoot(brief, elements, elements.map((house, index) => ({
      id: 'supply',
      table: rng(brief.seed, `${brief.id}:hut-supply-${index}`).next() < 0.2 ? 'general' : 'starter',
      labels: ['consumable', 'weapon'],
      spots: ['structure-centre', 'alcove', 'cover'],
      accepts: point => point.underRoof && point.x > house.x && point.x < house.x + house.template.w
        && point.y > house.y && point.y < house.y + house.template.h,
    })), { liveAccess: true });
    return builtRegion(brief, elements, loot);
  }
  const multiRoom = sites.some(s => s.house.details.design.spaces.length > 1);
  const loot = placeExplicitLoot(brief, elements, [
    ...(multiRoom ? [{ id: 'starred', table: 'general' as const, labels: ['weapon', 'battery', 'consumable'], container: 'starred-case' as const, spots: ['structure-centre', 'alcove'] as const, count: 1 }] : []),
    { id: 'case', table: 'general', labels: ['weapon'], container: 'gun-case', spots: ['structure-centre', 'alcove'], count: multiRoom ? areaLootCount(brief.cells.length, 450, 1, 3) : Math.max(1, Math.min(sites.length, areaLootCount(brief.cells.length, 240, 1, 3))) },
    { id: 'supply', table: 'general', labels: ['consumable', 'weapon'], spots: ['alcove', 'structure-centre', 'cover'], count: areaLootCount(brief.cells.length, 180, 1, 6) },
    { id: 'loose-ammo', table: 'starter', labels: ['ammo'], spots: ['alcove', 'structure-centre', 'cover'] },
  ]);
  return builtRegion(brief, elements, loot);
}

type Site = { x: number; y: number; house: House; steps: string[] };

/** Let the coordinator move yard cords around each proposed transfer. */
function delegateYard(brief: RegionBrief, sites: Site[], elements: RegionElement[], context: ExecutionContext, observe?: HutExecutionOptions['observeYard']): void {
  const pilot = brief.parameters?.hutPilot === true;
  delegateYardCandidates<'no-fill' | 'no-house'>(brief, context, {
    retainedBoxes: sites.map(site => ({ x: site.x, y: site.y, ...site.house.demand.body })),
    steps: sites.flatMap(site => site.steps.map(step => step.split(',').map(Number) as [number, number])), elements, label: 'hut',
    ...(pilot ? { replanBudget: 8 } : {}),
    offersFor: (reserved, diagnostics, accepted) => pilot
      ? neighborhoodOffers(brief, sites, reserved, diagnostics, accepted)
      : peripheralOffers(brief, reserved, diagnostics),
    observe,
  });
}

// Long strips stay clear, ordinary pockets take ambient cover, and a broad
// yard can support another independent group of houses across a lane.
const NEIGHBORS: ParcelFit[] = [
  { type: 'hut', minimum: [9, 12], preferred: [14, 20] },
  { type: 'cover', minimum: [3, 4], preferred: [6, 9] },
  { type: 'open', minimum: [3, 8], preferred: [3, 16], maximum: [5, 64] },
];

function neighborhoodOffers(brief: RegionBrief, sites: Site[], reserved: Set<string>, diagnostics: HutYardDiagnostics,
  accepted: readonly PatchOffer[]): PatchOffer[] {
  const clear = new Set(reserved);
  // Keep a two-cell approach on the inside of every retained seam.
  for (const portal of brief.portals) {
    for (let i = 0; i < portal.length; i++) for (let j = -BODY; j < BODY; j++) {
      const x = portal.x + (portal.axis === 'h' ? i : j);
      const y = portal.y + (portal.axis === 'h' ? j : i);
      clear.add(`${x},${y}`);
    }
  }
  // Reserve planned circulation too. A child building must not close the lane between clusters.
  function reserveLane({ x, y, w, h }: { x: number; y: number; w: number; h: number }) {
    for (let j = y - BODY; j < y + h + BODY; j++)
      for (let i = x - BODY; i < x + w + BODY; i++) clear.add(`${i},${j}`);
  }
  for (const { x, y, house } of sites) reserveLane({ x, y, ...house.demand.body });
  // All offers here are rectangles. Protect a hut whether it comes first or last.
  const siblings = accepted.map(({ cells, type }) => {
    const box = createRegionMask({ cells, cellSize: 1 }).bounds;
    if (type === 'hut') reserveLane(box);
    return box;
  });
  const offers: PatchOffer[] = [];
  const parcels = spareGround(brief.cells, clear, 3);
  // A compact lot can still take small cover beside a wall inside the setback
  // reserved for neighboring buildings. Keep the original hard exclusions.
  if (!parcels.length && !diagnostics.accepted) return peripheralOffers(brief, reserved, diagnostics);
  for (const { box, cells } of parcels) {
    // A full-span box can sever the retained yard. Try a bypass along each
    // side in order of area retained by the prospective child.
    const { x, y, w, h } = box;
    const candidates = [
      box, { x, y, w: w - BODY, h }, { x: x + BODY, y, w: w - BODY, h },
      { x, y, w, h: h - BODY }, { x, y: y + BODY, w, h: h - BODY },
    ].sort((a, b) => b.w * b.h - a.w * a.h);
    for (const candidate of candidates) {
      const { x, y, w, h } = candidate;
      const [choice] = rankParcelFits(candidate, NEIGHBORS);
      if (!choice || w * h >= brief.cells.length) continue;
      if (choice.type === 'hut' && siblings.some(box => boxesOverlap(box,
        { x: x - BODY, y: y - BODY, w: w + 2 * BODY, h: h + 2 * BODY }))) continue;
      const patch = cells.filter(c => c.x >= x && c.x < x + w && c.y >= y && c.y < y + h);
      diagnostics.considered++;
      offers.push({ key: `yard:${x},${y},${w},${h}:${choice.type}`, type: choice.type, cells: patch,
        parameters: choice.type === 'hut' ? { hutPilot: true } : { connectorPilot: true },
        reasonTags: ['unused-yard-lobe'] });
    }
  }
  return offers;
}

/**
 * Candidate rectangles start flush against each extent corner or edge. Several
 * scales allow a smaller useful box when a larger lobe meets a portal or house.
 * Require a complete owned rectangle and at least a 3-by-3 pocket for cover;
 * refusals and narrow remnants remain with the hut. The fixed candidate cap
 * limits the number of expensive probes, not their cost: preparation and routing
 * still grow with region geometry and the accepted batch.
 */
function peripheralOffers(brief: RegionBrief, reserved: Set<string>, diagnostics: HutYardDiagnostics): PatchOffer[] {
  const owned = createRegionMask(brief), cells = owned.cells;
  const { boxes } = yardExtentBoxes(cells);
  const seen = new Set<string>(), offers: PatchOffer[] = [];
  for (const { x, y, w, h } of boxes) {
    const id = `${x},${y},${w},${h}`;
    if (seen.has(id)) continue;
    seen.add(id);
    if (w * h > cells.length) continue;
    const patch = [];
    let complete = true;
    for (let j = y; j < y + h && complete; j++) for (let i = x; i < x + w; i++) {
      if (!owned.has(i, j)) { complete = false; break; }
      patch.push({ x: i, y: j });
    }
    if (!complete) continue;
    diagnostics.considered++;
    if (patch.some(c => reserved.has(`${c.x},${c.y}`))) { diagnostics.filtered++; continue; }
    offers.push({ key: `yard:${id}`, cells: patch, type: 'cover', reasonTags: ['unused-yard-lobe'],
      ...(brief.parameters?.hutPilot === true ? { parameters: { connectorPilot: true } } : {}) });
    if (offers.length === 36) break;
  }
  return offers;
}

/**
 * The first box of `boxes` that keeps the region's promise, with its house, or nothing. Sizes
 * and then each size's boxes go in a seeded order on `channel`. `built` gives the box's house
 * with its door on a side, or nothing where that side can't take it.
 */
function siteHut(brief: RegionBrief, mask: ReturnType<typeof createRegionMask>, accessMask: ReturnType<typeof createRegionMask>, boxes: ReadonlyArray<readonly [number, number]>, channel: string,
  built: (w: number, h: number, side: Side) => House | undefined, sites: Site[], canvas: BuilderCanvas): Site | undefined {
  const xs = mask.cells.map(c => c.x), ys = mask.cells.map(c => c.y);
  const width = Math.max(...xs) - Math.min(...xs) + 1, height = Math.max(...ys) - Math.min(...ys) + 1;
  const key = (x: number, y: number) => `${x},${y}`;
  const occupied = (x: number, y: number) => sites.some(site => x >= site.x && y >= site.y
    && x < site.x + site.house.demand.body.w && y < site.y + site.house.demand.body.h);
  const fits = (inBox: (x: number, y: number) => boolean) => hunterBlockFits(
    (x, y) => accessMask.has(x, y) && !occupied(x, y) && !inBox(x, y));
  // Access-cell order and prior reached-block counts define the component ids.
  const label = (inBox: (x: number, y: number) => boolean) => {
    const labels = new Map<string, number>(), allowed = fits(inBox);
    for (const start of accessMask.cells) {
      if (labels.has(key(start.x, start.y)) || !allowed(start.x, start.y)) continue;
      floodHunterYard(allowed, [start], labels);
    }
    return labels;
  };

  // Hut needs only the first fitting entrance block of each portal.
  const entrances: string[] = [];
  const emptyFits = fits(() => false);
  for (const { portal } of portalStands(brief)) {
    const entrance = portalEntranceBlocks(portal).find(block => emptyFits(block.x, block.y));
    if (entrance) entrances.push(key(entrance.x, entrance.y));
  }

  let empty: Map<string, number> | undefined;
  const random = rng(brief.seed, channel);
  for (const [w, h] of random.shuffle(boxes)) {
    if (width < w || height < h) continue;
    empty ??= label(() => false);
    const hinted = boxesAgainstHints(brief, w, h);
    const seen = new Set(hinted.map(box => key(box.x, box.y)));
    let places = [...random.shuffle(hinted), ...random.shuffle(mask.rectangles(w, h))
      .map(box => ({ x: Math.round(box.x / mask.cellSize), y: Math.round(box.y / mask.cellSize) }))
      .filter(box => !seen.has(key(box.x, box.y)))];
    // Keep the group around the first shop, even when a distant arm fits a larger house.
    // Prefer facing walls across a two-cell lane. Seeded order breaks equal scores.
    const anchor = brief.parameters?.hutPilot === true ? sites[0] : undefined;
    if (anchor) {
      const { w: aw, h: ah } = anchor.house.demand.body;
      const distance = ({ x, y }: { x: number; y: number }) =>
        Math.max(0, anchor.x - x - w, x - anchor.x - aw) + Math.max(0, anchor.y - y - h, y - anchor.y - ah);
      const nearby = places.filter(place => distance(place) <= 2 * BODY);
      nearby.sort((a, b) => distance(a) - distance(b));
      places = nearby;
    }
    for (const { x, y } of places) {
      let inFill = true;
      for (let j = y; j < y + h && inFill; j++) for (let i = x; i < x + w; i++) if (!mask.has(i, j)) { inFill = false; break; }
      if (!inFill) continue;
      const footprint = rect(x * mask.cellSize, y * mask.cellSize, w * mask.cellSize, h * mask.cellSize);
      if (!canvas.fits(footprint) || !canvas.spaced(footprint, BODY * mask.cellSize)) continue;
      const sides = random.shuffle(SIDES);
      if (anchor) {
        const { w: aw, h: ah } = anchor.house.demand.body;
        const facing = { N: y >= anchor.y + ah, S: y + h <= anchor.y, E: x + w <= anchor.x, W: x >= anchor.x + aw };
        sides.sort((a, b) => Number(facing[b]) - Number(facing[a]));
      }
      const inBox = (i: number, j: number) => i >= x && i < x + w && j >= y && j < y + h;
      // A convex box with a clear ring a hunter wide can't divide the yard: a route through it goes round.
      let ring = true;
      for (let j = y - BODY; j < y + h + BODY && ring; j++) for (let i = x - BODY; i < x + w + BODY && ring; i++) ring = accessMask.has(i, j);
      // Additional houses need a complete exterior bypass, including in unported lobes.
      if (sites.length && !ring) continue;
      const shortcut = ring && !sites.length;
      const yard = shortcut ? empty : label(inBox);
      // Entrances stay in the yard, since the box is in the fill and off every margin. Those the empty region joined must stay joined.
      const joined = new Map<number, number | undefined>();
      let divided = false;
      for (const e of shortcut ? [] : entrances) {
        const before = empty.get(e)!;
        if (!joined.has(before)) joined.set(before, yard.get(e));
        else divided ||= joined.get(before) !== yard.get(e);
      }
      if (divided) continue;
      const reached = new Set(entrances.map(e => yard.get(e)));
      // Each doorstep block must be yard that a portal reaches.
      const clear = (step: string) => yard.has(step) && (!entrances.length || reached.has(yard.get(step)));
      if (!sites.every(site => site.steps.every(clear))) continue;
      for (const side of sides) {
        const house = built(w, h, side);
        if (!house) continue;
        const steps = house.details.steps.map(t => side === 'N' ? key(x + t, y - BODY) : side === 'S' ? key(x + t, y + h)
          : side === 'W' ? key(x - BODY, y + t) : key(x + w, y + t));
        if (steps.every(clear)) return { x, y, house, steps };
      }
    }
  }
  return undefined;
}
