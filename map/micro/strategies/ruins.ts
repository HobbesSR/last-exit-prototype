import { compareCells } from '../../kernel/cell.ts';
import { lowPile, pileHull } from './pile.ts';
import { polygon, rect } from '../../../shared/shape.ts';
import { OUTSIDE } from '../building/design.ts';
import { HOUSE, type HouseParams } from '../placeables/house.ts';
import { FALLEN_SLAB } from '../placeables/fallen-slab.ts';
import { runStretch } from '../authored-run.ts';
import { expectPlaced } from '../placeables/placeable.ts';
import { unfilledRegion, fraction, liveCord, portalApproaches } from './scatter.ts';
import { draw, rng } from '../random.ts';
import { createAccessMask, createFillMask, elementShapes } from '../geometry.ts';
import { commitPerimeterWalls, perimeterWalls } from '../perimeter-reach.ts';
import { commitEach, mergeAssemblies, type CanvasAssembly } from '../canvas.ts';
import { disjoint } from '../../../shared/shape-construction.ts';
import type { Shape } from '../../../shared/shape.ts';
import type { Box, BuildingAppearance, ObstacleAppearance } from '../../../shared/types.ts';
import { createTieredBuildingAppearance, type TieredAppearanceOptions } from '../building/decay.ts';
import type { BuiltRegion, RegionBrief, RegionElement, RegionMask } from '../types.ts';
import { builtRegion } from '../result.ts';
import { areaLootCount, placeExplicitLoot } from '../loot.ts';
import { infillCrates as placeInfillCrates } from './infill.ts';
import { CELL_SCALE } from '../../kernel/scale.ts';

/**
 * Authored minimal appearance descriptors for ruined masonry rooms (`ruins`) and collapsed slabs (11.1 §5.5, 54).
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

export const FALLEN_SLAB_APPEARANCE: ObstacleAppearance = Object.freeze<ObstacleAppearance>({
  material: 'dustyStucco',
  weathered: true,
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
/** Cells between room slots. A room is 3 or 4 cells, so at least a doorway-wide alley (52) parts two rooms. */
const PERIOD = 6;
/** A wall is a quarter cell thick, as `hut`'s are. */
const WALL = 0.25;
/** The catalogue's proposed shape need (54). */
const MIN_CELLS = 24;

/** Per-cell draw channels, so no choice shifts another. */
const CHANNEL = { slot: 1, width: 2, height: 3, door: 4, doorAt: 5, loot: 6, phase: 7, span: 10, debris: 20, angle: 30, size: 40,
  infill: 100, infillLength: 101, infillOffset: 102 };
/** The four sides of a room, in the order their channels are offset by. */
const SIDES = ['north', 'east', 'south', 'west'] as const;
type Side = typeof SIDES[number];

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
 * The `ruins` region type (54): roofless rooms with broken walls, and their fallen spans as
 * rotated debris. It has no decomposer.
 *
 * With ruinShells, use the shared house plans and breach a corner (20.3.3).
 * By default, room slots lie on a lattice `PERIOD` cells apart, at a seeded phase. A slot is taken with
 * chance `density` by a room of 3 or 4 cells a side, wholly on owned cells. Its walls are
 * laid a cell at a time along the inside of its box. One side, where the cells beyond are
 * owned, has a doorway two cells wide, so nothing inside is sealed off. Every other span
 * falls with chance `decay`: half of those lie as a rotated slab of debris on their cell,
 * and the rest are gone.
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
  const shells = brief.parameters?.ruinShells;
  if (shells !== undefined && typeof shells !== 'boolean') throw new TypeError('ruinShells must be true or false.');
  const density = fraction(brief, 'Ruins', 'density', DEFAULT_DENSITY);
  const decay = fraction(brief, 'Ruins', 'decay', DEFAULT_DECAY);
  const mask = createFillMask(brief), size = brief.cellSize;
  if (mask.cells.length < MIN_CELLS || !mask.rectangles(3, 3).length) return unfilledRegion(brief);

  const approaches = portalApproaches(brief, 'Ruins'), canvas = liveCord(brief, 'Ruins');
  const phase = { x: Math.floor(draw(brief.seed, 0, 0, CHANNEL.phase) * PERIOD), y: Math.floor(draw(brief.seed, 1, 0, CHANNEL.phase) * PERIOD) };
  const onLattice = (value: number, offset: number) => ((value - offset) % PERIOD + PERIOD) % PERIOD === 0;
  const owns = (x: number, y: number, w: number, h: number) => {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (!mask.has(i, j)) return false;
    return true;
  };

  // A room's laid spans and their shapes, committed together once all rooms are sited: spans meet at its corners.
  let room: RegionElement[] = [], roomShapes: Shape[] = [];
  const sited: {
    elements: RegionElement[]; shapes: Shape[];
    corner?: CanvasAssembly | null; pile?: CanvasAssembly | null;
  }[] = [];
  const reserved: { x: number; y: number; w: number; h: number }[] = [];
  let rooms = 0;
  const lay = (label: string, shape: Shape, appearance: ObstacleAppearance) => {
    if (!canvas.fits(shape)) return false;
    room.push({ label, x: 0, y: 0, template: { w: mask.bounds.w, h: mask.bounds.h,
      parts: [{ part: 'obstacle', shape, kind: 'ruin-wall', appearance }] } });
    roomShapes.push(shape);
    return true;
  };

  const access = createAccessMask(brief);
  if (shells) for (const plot of shellPlots(mask, access, brief.seed)) {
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
      sited.push({ elements: sections.map(s => s.element), shapes: sections.map(s => s.shape),
        corner: cornerReturn(corner), pile: collapse(brief.seed, x, y, size, lost) });
    }
  } else for (const slot of [...mask.cells].sort(compareCells)) {
    if (!onLattice(slot.x, phase.x) || !onLattice(slot.y, phase.y)) continue;
    const w = 3 + Math.floor(draw(brief.seed, slot.x, slot.y, CHANNEL.width) * 2);
    const h = 3 + Math.floor(draw(brief.seed, slot.x, slot.y, CHANNEL.height) * 2);
    if (!owns(slot.x, slot.y, w, h)) continue;
    // The doorway's side must open onto owned cells, two deep, or the room could be sealed.
    const beyond: Record<Side, boolean> = {
      north: owns(slot.x, slot.y - 2, w, 2), east: owns(slot.x + w, slot.y, 2, h),
      south: owns(slot.x, slot.y + h, w, 2), west: owns(slot.x - 2, slot.y, 2, h),
    };
    const open = SIDES.filter(side => beyond[side]);
    if (!open.length) continue;
    // Reserve every eligible slot, including density-skipped rooms.
    reserved.push({ x: slot.x, y: slot.y, w, h });
    if (draw(brief.seed, slot.x, slot.y, CHANNEL.slot) >= density) continue;
    const door = open[Math.floor(draw(brief.seed, slot.x, slot.y, CHANNEL.door) * open.length)]!;
    rooms++;
    room = []; roomShapes = [];
    const doorLength = door === 'north' || door === 'south' ? w : h;
    const doorAt = Math.floor(draw(brief.seed, slot.x, slot.y, CHANNEL.doorAt) * (doorLength - 1));
    // The doorway's two spans, and the end span of a side it meets at a corner, so the gap stays two cells wide.
    const gaps = new Set([`${door}:${doorAt}`, `${door}:${doorAt + 1}`]);
    const [before, after] = door === 'north' || door === 'south' ? ['west', 'east'] : ['north', 'south'];
    const end = door === 'north' || door === 'west' ? 0 : (door === 'south' ? h : w) - 1;
    if (doorAt === 0) gaps.add(`${before}:${end}`);
    if (doorAt + 2 === doorLength) gaps.add(`${after}:${end}`);
    for (const [s, side] of SIDES.entries()) {
      const across = side === 'north' || side === 'south', length = across ? w : h;
      for (let i = 0; i < length; i++) {
        if (gaps.has(`${side}:${i}`)) continue;
        const cx = across ? slot.x + i : side === 'west' ? slot.x : slot.x + w - 1;
        const cy = across ? (side === 'north' ? slot.y : slot.y + h - 1) : slot.y + i;
        const label = `ruins-${side}-${cx}-${cy}`;
        if (draw(brief.seed, cx, cy, CHANNEL.span + s) >= decay) {
          const wallApp = selectRuinWallAppearance(rng(brief.seed, `${brief.id}:ruin-wall:${cx}:${cy}:${side}`).next());
          // Each cell can decay or be refused by the cord independently, even at a corner.
          const start = { x: side === 'east' ? cx + 1 : cx, y: side === 'south' ? cy + 1 : cy };
          const inward = side === 'east' || side === 'south' ? 'low' : 'high';
          const { shape } = runStretch({ start, sx: across ? 1 : 0, sy: across ? 0 : 1 }, 0, 1, WALL, size, inward);
          lay(`${label}-wall`, shape, wallApp);
        } else if (draw(brief.seed, cx, cy, CHANNEL.debris + s) < .5)
          lay(`${label}-debris`, slab(cx, cy, size, draw(brief.seed, cx, cy, CHANNEL.angle + s), draw(brief.seed, cx, cy, CHANNEL.size + s)), FALLEN_SLAB_APPEARANCE);
      }
    }
    if (room.length) sited.push({ elements: room, shapes: roomShapes });
  }
  // Only surviving sections occupy ground. The cord can pass through a breach.
  const assembly = (elements: readonly RegionElement[], shapes: readonly Shape[]): CanvasAssembly => {
    if (shells) {
      const masonry = elements.map(element => {
        const part = element.template.parts[0]!;
        return part.part === 'obstacle' && part.kind === 'ruin-wall';
      });
      const jambs = shapes.filter((_, i) => masonry[i]);
      const keep = shapes.map((shape, i) => masonry[i] || supportedPane(shape, jambs));
      elements = elements.filter((_, i) => keep[i]);
      shapes = shapes.filter((_, i) => keep[i]);
    }
    return { elements, areas: disjoint(shapes), extents: shapes };
  };
  const all = mergeAssemblies(sited.map(r => assembly(r.elements, r.shapes)));
  if (sited.length && !canvas.commit(all)) for (const r of sited) {
    const kept = canvas.commitWhile(r.elements.length, kept => kept.some(Boolean)
      ? assembly(r.elements.filter((_, i) => kept[i]), r.shapes.filter((_, i) => kept[i])) : null);
    // Masonry comes first and a pane alone can never be supported.
    if (!kept.some(Boolean)) r.corner = r.pile = null;
  }
  // Main walls and supported glazing first, then intact Ls, then loose stone.
  if (shells) {
    commitEach(canvas, sited.flatMap(r => r.corner ?? []));
    commitEach(canvas, sited.flatMap(r => r.pile ?? []));
  }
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
  const loot = placeExplicitLoot(brief, elements, [
    { id: 'case', table: 'general', labels: ['weapon'], container: 'gun-case', spots: ['alcove', 'hallway-end', 'cover'], count: areaLootCount(brief.cells.length, 320, Math.min(2, Math.max(1, rooms)), 4) },
    { id: 'supply', table: 'general', labels: ['consumable', 'battery'], spots: ['alcove', 'cover'], count: areaLootCount(brief.cells.length, 200, 1, 6) },
    { id: 'ammo-canister', table: 'starter', labels: ['ammo'], container: 'ammo-canister', spots: ['alcove', 'hallway-end', 'cover'] },
    { id: 'loose-ammo', table: 'starter', labels: ['ammo'], spots: ['alcove', 'cover'] },
  ]);
  return builtRegion(brief, elements, loot, [], { rooms, walls, debris, hintWalls: hinted.shapes.length, infillCrates });
}

/** Adapt a locally built slab to the legacy world-absolute element record. */
function slab(cx: number, cy: number, size: number, turn: number, length: number): Shape {
  const built = expectPlaced(FALLEN_SLAB.build({ turn, length }, size));
  const local = (built.elements[0]!.template.parts[0] as { shape: Shape }).shape;
  if (local.kind !== 'polygon') throw new Error('A fallen slab must be a polygon.');
  return polygon((cx + .5) * size, (cy + .5) * size, local.points);
}
