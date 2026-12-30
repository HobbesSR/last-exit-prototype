import { moodLights, openingSpill, type MoodLight } from '../mood.ts';
import { rect } from '../../../shared/shape.ts';
import type { ElementTemplate } from '../../../shared/map/element.ts';
import type { ColourName } from '../../../shared/appearance-names.ts';
import type { BuildingAppearance } from '../../../shared/types.ts';
import { BUILDING_STYLES } from '../../../shared/building-styles.ts';
import { sealedCells } from '../../kernel/sealed.ts';
import { cellKey, type Cell } from '../../kernel/cell.ts';
import {
  OUTSIDE, builtRegion, expectPlaced, placedElements, createBuilderCanvas, createFillMask, largestRectangle, reachableRoofGroups,
  realizeBuilding, rng, splitBuilding, placeHazardSites, vacantGround,
  type BuildingConnection, type BuildingObserver, type BuiltRegion, type RegionBrief, type RegionElement, type Side,
} from '../sdk.ts';
import { classStyles, createTieredBuildingAppearance } from '../building/appearance.ts';
import { openingDecals } from '../building/decals.ts';
import { deriveContiguousRoofs } from '../building/realize.ts';
import { RETAIL_STOREFRONT_MARKS } from '../building/wear-geometry.ts';
import { CAR_BODY, CAR_FORMS, CAR_PAINTS, DERELICT_CAR } from '../placeables/derelict-car.ts';
import { JOIN, blockGrid, planCityBlock, BLOCK, STREET, type CityBlock, type CityRoom, type Use } from './block-city-plan.ts';
import { depths } from './compound-complex.ts';
import { dressOutside, furnishRooms, lootFloor, openingGround, placeRoomLoot, type Job } from './compound-dressing.ts';
import { bays, cellsOf, shared, type CellBox, type Random } from './compound-plan.ts';
import { searchedVehicle } from './roadside.ts';

/*
 * The city `block` (#1835, 54.3, 20.3.5 "City blocks"): square buildings of one standard size in a grid of streets. Shops,
 * offices, stores and flats stand round the edge of each, and its middle is sealed. `block-city-plan.ts` lays the rooms out,
 * `compound-dressing.ts` furnishes them, and this file joins them, opens them to the street and builds them.
 */

/** How often each choice is made. A shop with no broken window has a whole one. */
const CHANCE = { second: 0.55, through: 0.3, open: 0.5, broken: 0.35 };
/** How often a front without a door has a window, by use. */
const GLAZED: Readonly<Record<Use, number>> = { shop: 1, office: 0.8, flat: 0.55, store: 0.2 };
const JOBS: Readonly<Record<Use, Job>> = {
  shop: ['shelves', 'shelves', 'tables'], office: ['desks', 'desks', 'lockers', 'shelves'], store: ['shelves', 'shelves', 'lockers'], flat: ['beds', 'beds', 'tables', 'lockers'],
};
/** What the premises of the region's blocks are. Each block favours something else. */
const CHARACTER: readonly (readonly Use[])[] = [['shop', 'shop', 'flat', 'shop', 'store'], ['shop', 'office', 'office', 'shop', 'store'], ['shop', 'flat', 'flat', 'store', 'shop'], ['store', 'shop', 'store', 'office', 'shop']];
/**
 * An awning hangs over a shop's whole window, never a way in, since it hides what is under it. Its depth in cells, which is 30 units past the eave
 * (11.2.3 panel 04), and how far past the glass it reaches at each end. No paint is yellow, which marks landings and warnings.
 */
const AWNING = { chance: 0.8, deep: 0.75, past: 0.2 };
const AWNING_PAINTS: readonly ColourName[] = ['weatheredCoral', 'storefrontTeal', 'fadedMint', 'oldSignRed'];
/** The most roof signs on a block. The rest of its roofs stay quiet (11.2.3 "Read the captures"). */
const SIGNS = 2;
/** How often a shop is lit, and the colours the shops of a block take in turn. */
const NEON = { chance: 0.55, tints: ['showtimeMagenta', 'hotOrange', 'signalCyan', 'hotPink'] satisfies ColourName[] };
/** The shortest front with room for a door beside a window, in cells. */
const SHOPFRONT = 6;

interface Openings { connections: BuildingConnection[]; widths: Record<string, number>; centers: Record<string, number> }

/** Join each premises inside, some to the next one, and open every one to the street. */
function openBlock({ rooms }: CityBlock, random: Random): Openings {
  const connections: BuildingConnection[] = [], widths: Record<string, number> = {}, centers: Record<string, number> = {};
  const join = (a: CityRoom, b: CityRoom, open: boolean) => {
    const id = `${a.id}-${b.id}`;
    connections.push({ id, a: a.id, b: b.id, kind: open ? 'open' : 'door' });
    if (open) widths[id] = Math.max(2, Math.min(4, shared(a, b) - 1));
  };
  for (const [i, room] of rooms.entries()) {
    const own = rooms.slice(0, i).filter(r => r.premises === room.premises && shared(r, room) >= JOIN), next = own.at(-1);
    if (next) join(next, room, room.faces.length > 0 && random.next() < CHANCE.open);
  }
  for (let p = 0, last = rooms.at(-1)!.premises; p <= last && last > 0; p++) { // a way through to the neighbours
    if (random.next() >= CHANCE.through) continue;
    const pairs = rooms.filter(r => r.premises === p).flatMap(a => rooms.filter(r => r.premises === (p + 1) % (last + 1) && shared(a, r) >= JOIN).map(b => [a, b] as const));
    const pair = pairs[random.int(0, Math.max(0, pairs.length - 1))];
    if (pair) join(...pair, false);
  }
  const open = (room: CityRoom, side: Side, kind: 'door' | 'window' | 'open', width: number, center?: number) => {
    const id = `${kind === 'door' ? 'way' : kind === 'open' ? 'broken' : 'window'}-${room.id}-${side}`;
    connections.push({ id, a: room.id, b: OUTSIDE, kind, side });
    widths[id] = width;
    if (center !== undefined) centers[id] = center;
  };
  for (const p of new Set(rooms.map(r => r.premises))) {
    const fronts = random.shuffle(rooms.filter(r => r.premises === p).flatMap(room => room.faces.map(side => ({ room, side }))));
    const doors = fronts.length > 1 && random.next() < CHANCE.second ? 2 : 1;
    for (const [i, { room, side }] of fronts.entries()) {
      const long = side === 'N' || side === 'S' ? room.w : room.h, door = i < doors, low = random.next() < 0.5, glazed = random.next() < GLAZED[room.use];
      const shop = room.use === 'shop', smashed = shop && random.next() < CHANCE.broken;
      if (door && glazed && long >= SHOPFRONT) { // the door to one side, and glass across the rest
        const glass = Math.min(shop ? 6 : 2.5, long - 3.5), middle = 3 + glass / 2;
        open(room, side, 'door', 2, low ? 1.5 : long - 1.5);
        open(room, side, smashed ? 'open' : 'window', glass, low ? middle : long - middle);
      } else if (door) open(room, side, 'door', 2);
      else if (glazed) open(room, side, smashed ? 'open' : 'window', shop ? Math.min(6, long - 1.5) : 2);
    }
  }
  return { connections, widths, centers };
}

/** Part of a corner room's roof has come down, on the corner by the street. The walls stand, and the torn edge opens the roof as a doorway does. */
function tearRoof(template: ElementTemplate, room: CityRoom, block: CellBox, random: Random, size: number): void {
  const [roof] = template.roofs!, wide = random.int(2, Math.max(2, room.w - 3)), deep = random.int(2, Math.max(2, room.h - 3));
  const x0 = room.x === block.x ? 0 : room.w - wide, y0 = room.y === block.y ? 0 : room.h - deep;
  // The far corner of the fall stays up, so its edge steps.
  const inner = { x: x0 ? x0 : wide - 1, y: y0 ? y0 : deep - 1 }, down = cellsOf({ x: x0, y: y0, w: wide, h: deep }).filter(c => c.x !== inner.x || c.y !== inner.y);
  const lost = new Set(down.map(cellKey)), beside = (c: Cell, d: Cell) => Math.abs(c.x - d.x) + Math.abs(c.y - d.y) === 1;
  const [whole] = deriveContiguousRoofs(roof!.cells.filter(c => !lost.has(cellKey(c))), 0, 0, size), torn = down.filter(c => whole!.cells.some(d => beside(c, d)));
  delete template.encloses;
  // With no building of its own, each wall carries the block's wall colour.
  const { style, neglect } = template.appearance?.building ?? {}, material = style && BUILDING_STYLES[style]?.wallMaterial;
  template.parts = template.parts.map(p => p.part === 'obstacle' && p.kind === 'building' ? { ...p, appearance: { ...p.appearance, ...(material ? { material } : {}), ...(neglect ? { wear: 'weathered' as const } : {}) } } : p);
  template.roofs = [{ ...roof!, cells: whole!.cells, bounds: whole!.bounds, thresholds: [...roof!.thresholds ?? [], ...torn], appearance: { ...template.appearance?.building, torn } }];
  template.appearance = { ...template.appearance, surfaces: [{ bounds: { x: 0, y: 0, w: room.w * size, h: room.h * size }, material: 'coolConcrete', weathered: true, curb: false, alpha: 0.55 }] };
}

/** How often a street between two blocks has a car left in it. */
const CARS = 0.6;
/** A car left at the side of some streets between blocks, its boot already emptied, where nobody's door is and the ground may be filled. The rest of the street stays clear. */
function parkCars(boxes: readonly CellBox[], open: (x: number, y: number) => boolean, kept: readonly CellBox[], random: Random, size: number): { element: RegionElement; box: CellBox }[] {
  const cars: { element: RegionElement; box: CellBox }[] = [];
  for (const b of boxes) for (const flat of [false, true]) {
    if (!boxes.some(o => flat ? o.x === b.x && o.y === b.y + BLOCK + STREET : o.y === b.y && o.x === b.x + BLOCK + STREET) || random.next() >= CARS) continue;
    const spots = Array.from({ length: BLOCK - CAR_BODY.long + 1 }, (_, i) => [0, STREET - CAR_BODY.wide].map(side => flat ? { x: b.x + i, y: b.y + BLOCK + side, w: CAR_BODY.long, h: CAR_BODY.wide } : { x: b.x + BLOCK + side, y: b.y + i, w: CAR_BODY.wide, h: CAR_BODY.long })).flat()
      // Two bays can lie a street apart across ground that is kept clear.
      .filter(s => cellsOf(s).every(c => open(c.x, c.y)))
      // The bodywork is a cell narrower than its space, so a door across the street is no matter.
      .filter(s => { const [dx, dy] = flat ? [0, 0.4] : [0.4, 0]; return kept.every(k => s.x + dx >= k.x + k.w || k.x >= s.x + s.w - dx || s.y + dy >= k.y + k.h || k.y >= s.y + s.h - dy); });
    const box = spots[random.int(0, Math.max(0, spots.length - 1))], form = CAR_FORMS[random.int(0, CAR_FORMS.length - 1)]!, paint = random.int(0, CAR_PAINTS.length - 1), ahead = random.next() < 0.5;
    if (!box) continue;
    const [element] = placedElements(expectPlaced(DERELICT_CAR.build({ direction: flat ? ahead ? 'E' : 'W' : ahead ? 'S' : 'N', form, paint, emptied: true }, size)), `block-car-${cars.length + 1}`, box.x, box.y, size);
    cars.push({ element: element!, box });
  }
  return cars;
}

/** Build the city blocks, or nothing where no ground holds a standard one. */
export function buildCityBlocks(brief: RegionBrief, observe?: BuildingObserver): BuiltRegion | undefined {
  const boxes = bays(brief, BLOCK).flatMap(blockGrid);
  if (!boxes.length) return undefined;
  const random = rng(brief.seed, 'block-city'), size = brief.cellSize, fill = createFillMask(brief);
  const characters = random.shuffle([...CHARACTER]), styles = random.shuffle([...classStyles(brief, 'storefront')]);
  // No two blocks side by side have the same middle, if a few tries can help it.
  const seen = new Set<string>(), shapeOf = ({ box, sealed }: CityBlock) => sealed.map(c => `${c.x - box.x},${c.y - box.y}`).join(' ');
  const blocks = boxes.map((box, i) => {
    const plan = () => planCityBlock(box, characters[i % characters.length]!, random, `block-${i + 1}`);
    let block = plan();
    for (let n = 0; n < 5 && seen.has(shapeOf(block)); n++) block = plan();
    seen.add(shapeOf(block));
    return block;
  });
  const building: RegionElement[] = [], kept: CellBox[] = [], glass: CellBox[] = [], canopies: CellBox[] = [], depth = new Map<string, number>();
  // One corner room of the region is wrecked.
  const corners = blocks.flatMap(b => b.rooms.filter(r => r.faces.length > 1 && Math.min(r.w, r.h) >= 4)), wreck = corners[random.int(0, Math.max(0, corners.length - 1))];
  let missed = 0, ways = 0, broken = 0;
  const neon: MoodLight[] = [], signs = rng(brief.seed, 'block-neon');
  for (const [i, block] of blocks.entries()) {
    const { rooms } = block, { connections, widths, centers } = openBlock(block, random), wear = random.next();
    const awnings = new Map([...new Set(rooms.map(r => r.premises))].filter(() => random.next() < AWNING.chance).map(p => [p, AWNING_PAINTS[random.int(0, AWNING_PAINTS.length - 1)]!]));
    const look = (w: number, h: number, seed: number, door?: Side): BuildingAppearance => createTieredBuildingAppearance({ seed, roll: wear, w, h, door, styles: [styles[i % styles.length]!] },
      { buildingClass: 'storefront', marks: RETAIL_STOREFRONT_MARKS, thresholds: [0.35, 0.75], tierChannel: 'city-tier' });
    const design = { spaces: rooms.map(r => ({ id: r.id, area: { min: r.w * r.h, max: r.w * r.h }, outside: 'any' as const, tags: [r.use] })), connections };
    const allocation = { footprint: rooms.flatMap(cellsOf), spaces: rooms.map(r => ({ id: r.id, cells: cellsOf(r) })) };
    const realization = realizeBuilding(design, allocation, { cellSize: size, thickness: 0.25, encloses: false, corners: 'horizontal', widths, centers, decalTheme: 'plain', appearance: look(BLOCK * size, BLOCK * size, brief.seed) });
    const split = splitBuilding(realization, allocation, { cellSize: size, roofed: rooms.map(r => r.id), groupId: reachableRoofGroups(realization, allocation, `${brief.id}/block-${i + 1}`) });
    if (realization.issues.length || split.issues.length) throw new Error(`City block: ${[...realization.issues, ...split.issues].join(' ')}`);
    observe?.({ label: `block-${i + 1}`, origin: { x: 0, y: 0 }, cellSize: size, design, allocation, realization });
    // Smashed glass under a broken window, and awnings over some shops' windows.
    const extras = realization.openings.flatMap(o => {
      const room = rooms.find(r => r.id === o.a || r.id === o.b)!, glass = o.kind === 'window' || o.connectionId.startsWith('broken');
      if (room.use !== 'shop' || !glass) return [];
      const [decal] = openingDecals([{ ...o, kind: 'window' }], allocation.footprint, 0, 0, size, 'broken'), found = o.kind === 'open' ? [{ room, decal: decal! }] : [];
      const paint = awnings.get(room.premises);
      if (!paint || o.kind === 'open' || room === wreck) return found;
      const { side } = decal!, flat = side === 'N' || side === 'S', deep = Math.round(AWNING.deep * size), past = Math.round(AWNING.past * size), { x, y, w, h } = decal!;
      const over = flat ? { x: x - past, y: side === 'N' ? y + h - deep : y, w: w + 2 * past, h: deep } : { x: side === 'W' ? x + w - deep : x, y: y - past, w: deep, h: h + 2 * past };
      canopies.push({ x: over.x / size, y: over.y / size, w: over.w / size, h: over.h / size });
      return [...found, { room, decal: { ...over, side, marks: 'awning' as const, theme: paint } }];
    });
    // About half the shops still have their lights on: a hard-edged room, thrown out through its glass onto the pavement.
    const shops = new Map([...new Set(rooms.filter(r => r.use === 'shop').map(r => r.premises))].filter(() => signs.next() < NEON.chance).map((p, n) => [p, NEON.tints[(i + n) % NEON.tints.length]!]));
    for (const { x, y, w, h, premises, use } of rooms) if (use === 'shop' && shops.has(premises)) neon.push({ shape: { x, y, w, h }, tint: shops.get(premises)!, intensity: 0.42, edge: 0, indoor: true });
    for (const o of realization.openings) {
      const room = rooms.find(r => r.id === o.a || r.id === o.b)!, tint = room.use === 'shop' ? shops.get(room.premises) : undefined;
      if (tint && (o.a === OUTSIDE || o.b === OUTSIDE)) neon.push({ shape: openingSpill(o, room, o.kind === 'door' ? 1.8 : 2.6, 0.35), tint, intensity: 0.45, brightness: 1.6, edge: 0.3 });
    }
    // Signs stand on the largest shops' roofs, and patches and stains keep to the first of them.
    const signed = rooms.filter(r => r.use === 'shop' && r.faces.length && r !== wreck).sort((a, b) => b.w * b.h - a.w * a.h).slice(0, SIGNS), worn = signed[0] ?? rooms[0];
    for (const [k, piece] of split.pieces.entries()) {
      const room = rooms.find(r => r.id === piece.space)!, { roofSign, neglect, ...plain } = look(piece.template.w, piece.template.h, brief.seed + 97 * i + k, room.faces[0]);
      const roof: BuildingAppearance = { ...plain, ...(roofSign && signed.includes(room) ? { roofSign } : {}), ...(neglect ? { neglect: room === worn ? neglect : {} } : {}) };
      const decals = [...piece.template.decals ?? [], ...extras.filter(e => e.room === room).map(({ decal }) => ({ ...decal, x: decal.x - piece.origin.x, y: decal.y - piece.origin.y }))];
      building.push({ label: piece.space, x: piece.origin.x, y: piece.origin.y, template: { ...piece.template, ...(decals.length ? { decals } : {}), appearance: { ...piece.template.appearance, building: roof } } });
      if (room === wreck) tearRoof(building.at(-1)!.template, room, block.box, random, size);
    }
    const passable = realization.openings.filter(o => o.kind !== 'window');
    kept.push(...openingGround(passable));
    glass.push(...openingGround(realization.openings.filter(o => o.kind === 'window' && (o.a === OUTSIDE || o.b === OUTSIDE))));
    for (const [id, d] of depths(connections, new Set(passable.map(o => o.connectionId)))) depth.set(id, d);
    missed += realization.misses.length;
    ways += passable.filter(o => o.kind === 'door' && (o.a === OUTSIDE || o.b === OUTSIDE)).length;
    broken += passable.filter(o => o.connectionId.startsWith('broken')).length;
  }
  const rooms = blocks.flatMap(b => b.rooms), sealed = sealedCells(blocks.flatMap(b => b.sealed)), shut = new Set([...sealed, ...rooms.flatMap(cellsOf)].map(cellKey));
  const loot = placeRoomLoot(brief, building, rooms, depth, kept);
  const furniture = furnishRooms(rooms, room => JOBS[room.use], [...kept, ...loot.map(site => lootFloor(site, size))], random, size, 'block', []);
  const cars = parkCars(boxes, fill.has, [...kept, ...canopies], random, size);
  const outside = dressOutside(brief, (x, y) => fill.has(x, y) && !shut.has(`${x},${y}`), [...kept, ...glass, ...canopies, ...cars.map(c => c.box)], random, { label: 'block', per: 48, barrels: 1 });
  if (brief.parameters?.regionYards === 'on') {
    // A loading court beyond the grid. Leave the second bay empty and keep
    // half a street clear on each side of the pair, including at the rear.
    const paving = vacantGround(fill, [...outside, ...cars.map(c => c.element)], c => !shut.has(cellKey(c)));
    const pair = 2 * CAR_BODY.wide;
    const court = largestRectangle(paving, pair + STREET);
    if (court) {
      const flat = court.w >= court.h, ahead = random.next() < 0.5;
      const x = court.x + Math.floor((court.w - (flat ? CAR_BODY.long : pair)) / 2);
      const y = court.y + Math.floor((court.h - (flat ? pair : CAR_BODY.long)) / 2);
      const facing = flat ? ahead ? 'E' : 'W' : ahead ? 'S' : 'N';
      const van = searchedVehicle('block-delivery', x, y, size, facing, 'van', random.int(0, CAR_PAINTS.length - 1), 2);
      cars.push({ element: van.element, box: van.space[0]! });
    }
  }
  // Cobalt over each crossing of the streets. The stretches between crossings stay dark for the shopfronts.
  const crossings = boxes.filter(b => boxes.some(o => o.x === b.x + BLOCK + STREET && o.y === b.y + BLOCK + STREET))
    .map((b): MoodLight => ({ shape: { x: b.x + BLOCK, y: b.y + BLOCK, w: STREET, h: STREET }, tint: 'cobaltBlue', intensity: 0.45, brightness: 1.6, edge: 2 }));
  const elements = [...building, ...furniture, ...cars.map(c => c.element), ...outside], lit = moodLights(brief, () => [...crossings, ...neon]);
  // A room's area already covers its furniture.
  const areas = [...building, ...cars.map(c => c.element), ...outside].map(e => rect(e.x, e.y, e.template.w, e.template.h));
  if (!createBuilderCanvas(brief).commit({ elements, areas })) throw new Error('City blocks left their fill.');
  const result = { ...builtRegion(brief, [...elements, ...lit], loot, [], { cityBlocks: blocks.length, rooms: rooms.length, premises: blocks.reduce((n, b) => n + b.rooms.at(-1)!.premises + 1, 0), sealedCells: sealed.length,
    ways, brokenWindows: broken, awnings: canopies.length, cars: cars.length, unreachableRooms: rooms.filter(r => !depth.has(r.id)).length, missedOpenings: missed, furniture: furniture.length, outside: outside.length }), sealed };
  return placeHazardSites(result, () => ({ anchors: cars.map(({ box }) => ({ box, kinds: ['mine', 'turret'] })) }));
}
