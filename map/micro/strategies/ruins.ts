import { compareCells } from '../../kernel/cell.ts';
import {
  attestPortalConnectivity,
  lowPile, pileHull, OUTSIDE, unfilledRegion, fraction, liveCord, portalApproaches, draw, rng,
  createAccessMask, createFillMask, elementShapes, commitPerimeterWalls, perimeterWalls, commitEach,
  mergeAssemblies, type CanvasAssembly, createTieredBuildingAppearance, type TieredAppearanceOptions,
  type BuiltRegion, type RegionBrief, type RegionElement, type RegionMask, builtRegion,
  areaLootCount, placeExplicitLoot, infillCrates as placeInfillCrates,
} from '../sdk.ts';
import { rect } from '../../../shared/shape.ts';
import { HOUSE, type HouseParams } from '../placeables/house.ts';
import { disjoint } from '../../../shared/shape-construction.ts';
import type { Shape } from '../../../shared/shape.ts';
import type { Box, BuildingAppearance, ObstacleAppearance } from '../../../shared/types.ts';
import { CELL_SCALE } from '../../kernel/scale.ts';

/**
 * Authored minimal appearance descriptors for ruined masonry rooms (`ruins`) (11.1 §5.5, 54).
 * Ruin wall obstacles use high-value `dirtyCream` and `dustyStucco` masonry so Tier 2 ruin blockers
 * stay clearly separated (`>= 1.50` contrast) from dark asphalt, street, and floor surfaces across all palettes.
 */
export const RUIN_WALL_INTACT: ObstacleAppearance = Object.freeze<ObstacleAppearance>({
  material: 'dirtyCream',
  focalRim: { side: 'N' as const, color: 'weatheredCoral' },
});

export const RUIN_WALL_WEATHERED: ObstacleAppearance = Object.freeze<ObstacleAppearance>({
  material: 'dustyStucco',
  weathered: true,
  focalRim: { side: 'N' as const, color: 'sodiumAmber' },
});

export const RUIN_WALL_DAMAGED: ObstacleAppearance = Object.freeze<ObstacleAppearance>({
  material: 'dirtyCream',
  weathered: true,
  focalRim: { side: 'S' as const, color: 'oldSignRed' },
});

export const RUINS_BUILDING_INTACT: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'warmMasonry',
  wallMaterial: 'dirtyCream',
  roofPaint: 'dustyStucco',
  roofRim: 'weatheredCoral',
  interiorTrim: 'weatheredCoral',
});

export const RUINS_BUILDING_WEATHERED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'warmMasonry',
  wallMaterial: 'dustyStucco',
  roofPaint: 'dirtyCream',
  roofRim: 'sodiumAmber',
  interiorTrim: 'oldSignRed',
  neglect: {
    fadedPanel: { dx: 18, dy: 24, w: 42, h: 20 },
    roofDrainStain: { dx: 54, dy: 20, w: 28, h: 18 },
  },
});

export const RUINS_BUILDING_DAMAGED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'slatePaving',
  wallMaterial: 'dirtyCream',
  roofPaint: 'coolConcrete',
  roofRim: 'oldSignRed',
  interiorTrim: 'oldSignRed',
  neglect: {
    fadedPanel: { dx: 16, dy: 22, w: 38, h: 18 },
    roofDrainStain: { dx: 50, dy: 18, w: 26, h: 18 },
    floorStain: { dx: 40, dy: 34, w: 32, h: 22 },
    scorchMark: { dx: 32, dy: 38, w: 44, h: 28 },
  },
});

export const RUINS_BUILDING_PRESETS: readonly [BuildingAppearance, BuildingAppearance, BuildingAppearance] = Object.freeze([
  RUINS_BUILDING_INTACT,
  RUINS_BUILDING_WEATHERED,
  RUINS_BUILDING_DAMAGED,
]);

export function selectRuinWallAppearance(roll: number): ObstacleAppearance {
  return roll < 0.35 ? RUIN_WALL_INTACT : roll < 0.75 ? RUIN_WALL_WEATHERED : RUIN_WALL_DAMAGED;
}

export function createRuinAppearance(options: TieredAppearanceOptions = {}): BuildingAppearance {
  return createTieredBuildingAppearance(options, {
    presets: RUINS_BUILDING_PRESETS,
    thresholds: [0.25, 0.65],
    tierChannel: 'ruin-tier',
  });
}

const DEFAULT_DENSITY = 0.7;
const DEFAULT_DECAY = 0.35;
/** A wall is a quarter cell thick, as `hut`'s are. */
const WALL = 0.25;
/** The catalogue's proposed shape need (54). */
const MIN_CELLS = 24;

/** Per-cell draw channels, so no choice shifts another. */
const CHANNEL = { slot: 1, infill: 100, infillLength: 101, infillOffset: 102 };

/** Try the small hut plans in both orientations. Reserve the same two-cell alleys even
 * beside a plot skipped by density, so a change of density never moves another house. */
function* shellPlots(mask: RegionMask, access: RegionMask, seed: number) {
  const occupied = new Set<string>();
  const order = rng(seed, 'ruins:plots').shuffle([...mask.cells].sort(compareCells));
  const fits = (x: number, y: number, w: number, h: number) => {
    for (let i = x; i < x + w; i++) for (let j = y; j < y + h; j++)
      if (!mask.has(i, j) || occupied.has(`${i},${j}`)) return false;
    return true;
  };
  // The footprint already excludes every earlier body by two cells. A strip
  // up to two deep can share that alley or a clear frontage margin.
  const apronFits = (x: number, y: number, w: number, h: number) => {
    for (let i = x; i < x + w; i++) for (let j = y; j < y + h; j++)
      if (!access.has(i, j)) return false;
    return true;
  };
  for (const { x, y } of order) {
    if (!fits(x, y, 3, 3)) continue;
    const random = rng(seed, `ruins:plot:${x}:${y}`);
    const boxes = random.shuffle([[6, 4], [4, 6]] as const);
    for (const [w, h] of [...boxes, [4, 4] as const, [3, 3] as const]) {
      if (!fits(x, y, w, h)) continue;
      // A shell spanning a strip between two voids can seal the yard behind it.
      // Keep a bypass on each axis. The other side may still follow the boundary.
      if (!fits(x - 1, y, 1, h) && !fits(x + w, y, 1, h)) continue;
      if (!fits(x, y - 1, w, 1) && !fits(x, y + h, w, 1)) continue;
      const sides = random.shuffle<HouseParams['door']>(['N', 'E', 'S', 'W']);
      const door = sides.find(side => {
        if (side === 'N') return apronFits(x, y - 2, w, 2);
        if (side === 'S') return apronFits(x, y + h, w, 2);
        if (side === 'W') return apronFits(x - 2, y, 2, h);
        return apronFits(x + w, y, 2, h);
      });
      if (!door) continue;
      for (let i = x - 2; i < x + w + 2; i++) for (let j = y - 2; j < y + h + 2; j++)
        occupied.add(`${i},${j}`);
      yield { x, y, w, h, door, spaces: w * h === 24 ? 2 : 1 };
      break;
    }
  }
}

function cornerReturn(elements: RegionElement[]): CanvasAssembly | null {
  if (elements.length !== 2) return null;
  const shapes = elements.flatMap(element => elementShapes(element));
  const top = shapes.find(s => s.kind === 'rect' && s.w > s.h);
  const side = shapes.find(s => s.kind === 'rect' && s.h > s.w);
  if (top?.kind !== 'rect' || side?.kind !== 'rect') return null;
  if (top.y + top.h !== side.y && side.y + side.h !== top.y) return null;
  if (top.x !== side.x && top.x + top.w !== side.x + side.w) return null;
  return { elements, areas: disjoint(shapes), extents: shapes };
}

// Spill inward from one missing exterior span, never into the bypass or
// beyond a jamb. Reserve both ends so the pile cannot complete a wall.
function collapse(seed: number, x: number, y: number, size: number, lost: Box[]): CanvasAssembly | null {
  if (!lost.length) return null;
  const random = rng(seed, `ruins:collapse:${x}:${y}`);
  if (random.next() >= .65) return null;
  const wall = lost[random.int(0, lost.length - 1)]!;
  const horizontal = wall.w > wall.h;
  const span = Math.max(wall.w, wall.h);
  const length = Math.min(span * random.int(4, 5) / 8, size * 1.75);
  const depth = size * random.int(4, 6) / 8;
  const along = (span - length) * random.int(1, 3) / 4;
  const box = {
    x: x * size + wall.x + (horizontal ? along : wall.x === 0 ? 0 : wall.w - depth),
    y: y * size + wall.y + (horizontal ? wall.y === 0 ? 0 : wall.h - depth : along),
    w: horizontal ? length : depth, h: horizontal ? depth : length,
  };
  const pile = lowPile(`ruins-house-${x}-${y}-debris`, box, pileHull(random, box.w, box.h));
  return { elements: [pile] };
}

/** Recheck the two jambs after damage and on each subset the portal cord tries. */
function supportedPane(pane: Shape, walls: readonly Shape[]): boolean {
  if (pane.kind !== 'rect') return false;
  const horizontal = pane.w > pane.h;
  const ends = horizontal ? [pane.x, pane.x + pane.w] : [pane.y, pane.y + pane.h];
  return ends.every((end, index) => walls.some(piece => {
    if (piece.kind !== 'rect') return false;
    return horizontal
      ? piece.y === pane.y && piece.h === pane.h && piece.x + (index ? 0 : piece.w) === end
      : piece.x === pane.x && piece.w === pane.w && piece.y + (index ? 0 : piece.h) === end;
  }));
}

/**
 * The `ruins` region type (54): roofless house plans with a breached corner and low masonry (20.3.3).
 *
 * Portal approaches stay clear, and nothing else is reserved between portals: pieces commit
 * through a live cord (20.10), which keeps a hunter cord to every portal stand. The rooms are
 * tried as one commit; if the cord refuses them, each room keeps the most of its spans that
 * leave a cord, and the rest are left out as broken wall (#787). Then plain walls stand along
 * every hinted run where no piece or approach is (`perimeterWalls`), each passed over if the cord
 * refuses it. So the region keeps the portal promise whenever its shape does. A region smaller than
 * `MIN_CELLS`, or with no owned 3 × 3 box for a room, goes to `open` (17 M24).
 *
 * Residual crates keep two cells from every eligible room slot, including density-skipped
 * slots, plus existing extents. They are sited on a draft and committed as far as the cord
 * allows. Each needs a fully owned two-cell
 * bypass ring; room interiors and door approaches remain clear.
 *
 * Place explicit loot against final geometry. Ruins site no core elements.
 */
export function buildRuins(brief: RegionBrief): BuiltRegion {
  const density = fraction(brief, 'Ruins', 'density', DEFAULT_DENSITY);
  const decay = fraction(brief, 'Ruins', 'decay', DEFAULT_DECAY);
  const mask = createFillMask(brief), size = brief.cellSize;
  if (mask.cells.length < MIN_CELLS || !mask.rectangles(3, 3).length) return unfilledRegion(brief);

  const approaches = portalApproaches(brief, 'Ruins'), canvas = liveCord(brief, 'Ruins');
  const sited: {
    box: { x: number; y: number; w: number; h: number };
    elements: RegionElement[]; shapes: Shape[];
    corner?: CanvasAssembly | null; pile?: CanvasAssembly | null;
    kept?: boolean;
  }[] = [];
  const reserved: { x: number; y: number; w: number; h: number }[] = [];
  let rooms = 0;
  const access = createAccessMask(brief);
  for (const plot of shellPlots(mask, access, brief.seed)) {
    const { x, y, w, h, door, spaces } = plot;
    reserved.push({ x, y, w, h });
    if (draw(brief.seed, x, y, CHANNEL.slot) >= density) continue;
    const seed = rng(brief.seed, `ruins:house:${x}:${y}`).int(0, 2 ** 31 - 1);
    const house = HOUSE.build({ w, h, door, spaces, seed }, size);
    if ('refused' in house) continue;
    rooms += spaces;
    const masonry: { element: RegionElement; shape: Shape }[] = [];
    const panes: typeof masonry = [];
    const corner: RegionElement[] = [];
    const lost: Box[] = [];
    const damage = rng(brief.seed, `ruins:damage:${x}:${y}`);
    const fromEast = damage.next() < .5, fromSouth = damage.next() < .5;
    const finish = rng(brief.seed, `ruins:finish:${x}:${y}`);
    // Advance one breach from a seeded corner. Rank sections by their midpoint
    // in the normalized footprint so a long facade and a short return age together.
    const { template } = house.elements[0]!;
    for (const [index, part] of template.parts.entries()) {
      if (part.part !== 'obstacle') continue;
      const { a, b } = house.details.realization.owners![index]!;
      const interior = a !== OUTSIDE && b !== OUTSIDE;
      const wall = part.shape;
      if (wall.kind !== 'rect') throw new Error('Expected a rectangular house run.');
      const u = (wall.x + wall.w / 2) / template.w, v = (wall.y + wall.h / 2) / template.h;
      const distance = ((fromEast ? 1 - u : u) + (fromSouth ? 1 - v : v)) / 2;
      const broken = distance < (interior ? decay * decay : decay);
      if (broken) {
        if (!interior && part.kind !== 'window' && Math.max(wall.w, wall.h) >= 1.5 * size) lost.push(wall);
        // Only two-room houses with short jambs wholly inside the broken
        // corner cell can leave an L. Deeper damage takes the corner too.
        const dx = fromEast ? template.w - wall.x : wall.x + wall.w;
        const dy = fromSouth ? template.h - wall.y : wall.y + wall.h;
        if (spaces !== 2 || decay >= .5 || interior || part.kind === 'window' || dx > size || dy > size) continue;
      }
      const obstacle = part.kind === 'window' ? part : {
        ...part, kind: 'ruin-wall' as const,
        appearance: broken ? RUIN_WALL_DAMAGED : selectRuinWallAppearance(finish.next()),
      };
      const section = broken ? `return-${index}` : index;
      const element = { label: `ruins-house-${x}-${y}-${section}-wall`, x: x * size, y: y * size,
        template: { w: template.w, h: template.h, parts: [obstacle] } };
      if (broken) {
        corner.push(element);
        continue;
      }
      const [shape] = elementShapes(element);
      if (!canvas.fits(shape!)) continue;
      const sections = part.kind === 'window' ? panes : masonry;
      sections.push({ element, shape: shape! });
    }
    // commitWhile favours earlier sections. Decide both jambs before the
    // pane so opening a cord through the glass never costs a supporting wall.
    if (masonry.length) {
      const sections = [...masonry, ...panes];
      sited.push({ box: { x, y, w, h }, elements: sections.map(s => s.element), shapes: sections.map(s => s.shape),
        corner: cornerReturn(corner), pile: collapse(brief.seed, x, y, size, lost) });
    }
  }
  // Only surviving sections occupy ground. The cord can pass through a breach.
  const assembly = (elements: readonly RegionElement[], shapes: readonly Shape[]): CanvasAssembly => {
    const masonry = elements.map(element => {
      const part = element.template.parts[0]!;
      return part.part === 'obstacle' && part.kind === 'ruin-wall';
    });
    const jambs = shapes.filter((_, i) => masonry[i]);
    const keep = shapes.map((shape, i) => masonry[i] || supportedPane(shape, jambs));
    elements = elements.filter((_, i) => keep[i]);
    shapes = shapes.filter((_, i) => keep[i]);
    return { elements, areas: disjoint(shapes), extents: shapes };
  };
  const all = mergeAssemblies(sited.map(r => assembly(r.elements, r.shapes)));
  if (sited.length && canvas.commit(all)) {
    for (const r of sited) r.kept = true;
  } else if (sited.length) {
    for (const r of sited) {
      const kept = canvas.commitWhile(r.elements.length, kept => kept.some(Boolean)
        ? assembly(r.elements.filter((_, i) => kept[i]), r.shapes.filter((_, i) => kept[i])) : null);
      // Masonry comes first and a pane alone can never be supported.
      r.kept = kept.some(Boolean);
      if (!r.kept) r.corner = r.pile = null;
    }
  }
  // Main walls and supported glazing first, then intact Ls, then loose stone.
  commitEach(canvas, sited.flatMap(r => r.corner ?? []));
  commitEach(canvas, sited.flatMap(r => r.pile ?? []));
  const laid = canvas.elements, pieces = laid.flatMap(e => elementShapes(e));
  const walls = laid.filter(e => e.label.endsWith('-wall')).length, debris = laid.filter(e => e.label.endsWith('-debris')).length;

  const hinted = commitPerimeterWalls(canvas, perimeterWalls(brief, { label: 'hint-wall', kind: 'ruin-wall', thickness: WALL, avoid: [...approaches, ...pieces], appearance: RUIN_WALL_WEATHERED }), { passOver: true });
  const aisle = CELL_SCALE.doorway;
  const crates = canvas.stage();
  placeInfillCrates({ brief, canvas: crates.canvas, chance: density * 0.5, channels: CHANNEL,
    label: 'ruins-infill-crate',
    site: cell => {
      const shape = rect(cell.x * size, cell.y * size, size, size);
      return reserved.every(box => Math.max(box.x - cell.x - 1, cell.x - box.x - box.w,
        box.y - cell.y - 1, cell.y - box.y - box.h) >= aisle)
        && access.contains(rect((cell.x - aisle) * size, (cell.y - aisle) * size,
          (1 + 2 * aisle) * size, (1 + 2 * aisle) * size))
        && crates.canvas.fits(shape) && crates.canvas.spaced(shape, aisle * size);
    },
    commitError: label => `Ruins placement ${label} failed its canvas commit.`,
  });
  const infillCrates = crates.flush().filter(Boolean).length;
  const elements = [...canvas.elements];
  const lootRules = brief.parameters?.lootRules === true;
  const builtRooms = sited.filter(r => r.kept).map(r => r.box);
  const inRoom = (point: { x: number; y: number }) =>
    builtRooms.some(box => point.x >= box.x * size && point.x <= (box.x + box.w) * size
      && point.y >= box.y * size && point.y <= (box.y + box.h) * size);
  const loot = placeExplicitLoot(brief, elements, lootRules
    ? [
        // #1826 / 17.8: ruins place containers and naked spawns inside rooms, generally lower tier, with an occasional unguaranteed star crate.
        ...(builtRooms.length > 0 && draw(brief.seed, 0, 0, 15) < 0.3
          ? [{ id: 'starred', table: 'general' as const, labels: ['weapon', 'battery', 'consumable'], container: 'starred-case' as const, spots: ['alcove', 'hallway-end', 'cover'] as const, accepts: inRoom, count: 1 }]
          : []),
        { id: 'case', table: 'starter', labels: ['weapon'], container: 'gun-case', spots: ['alcove', 'hallway-end', 'cover'], accepts: inRoom, count: areaLootCount(brief.cells.length, 360, Math.min(2, Math.max(1, rooms)), 3) },
        { id: 'supply', table: 'starter', labels: ['consumable', 'battery'], spots: ['alcove', 'cover'], accepts: inRoom, count: areaLootCount(brief.cells.length, 240, 1, 4) },
        { id: 'ammo-canister', table: 'starter', labels: ['ammo'], container: 'ammo-canister', spots: ['alcove', 'hallway-end', 'cover'], accepts: inRoom },
        { id: 'loose-ammo', table: 'starter', labels: ['ammo'], spots: ['alcove', 'cover'], accepts: inRoom },
      ]
    : [
        { id: 'case', table: 'general', labels: ['weapon'], container: 'gun-case', spots: ['alcove', 'hallway-end', 'cover'], count: areaLootCount(brief.cells.length, 320, Math.min(2, Math.max(1, rooms)), 4) },
        { id: 'supply', table: 'general', labels: ['consumable', 'battery'], spots: ['alcove', 'cover'], count: areaLootCount(brief.cells.length, 200, 1, 6) },
        { id: 'ammo-canister', table: 'starter', labels: ['ammo'], container: 'ammo-canister', spots: ['alcove', 'hallway-end', 'cover'] },
        { id: 'loose-ammo', table: 'starter', labels: ['ammo'], spots: ['alcove', 'cover'] },
      ]);
  return attestPortalConnectivity(
    builtRegion(brief, elements, loot, [], { rooms, walls, debris, hintWalls: hinted.shapes.length, infillCrates }),
  );
}
