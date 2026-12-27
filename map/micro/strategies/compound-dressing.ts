import { hypot } from '../../../shared/math.ts';
import { rect } from '../../../shared/shape.ts';
import type { FurniturePiece } from '../../../shared/types.ts';
import {
  areaLootCount, createFillMask, createLootField, createRegionMask, expectPlaced, placedElements,
  type LootCandidate, type LootPlacementRequest, type LootSite, type RegionBrief, type RegionElement,
} from '../sdk.ts';
import { containerFootprint } from '../../kernel/contract.ts';
import { COVER_PIECE } from '../placeables/cover-piece.ts';
import { EXPLOSIVE_BARREL } from '../placeables/explosive-barrel.ts';
import { salvageAt } from '../placeables/salvage.ts';
import { YARD_STOCK } from '../placeables/yard-stock.ts';
import { FURNITURE_PIECES, FURNITURE_VARIANTS, furnitureAt } from '../placeables/furniture.ts';
import type { Side } from '../port-terms.ts';
import type { PlacedBuildingOpening } from '../building/openings.ts';
import { cellsOf, type CellBox, type Random } from './compound-plan.ts';
import { searchLoot, searchRooms, stockroomSearch, toolCase } from './search-loot.ts';

/*
 * What stands in and around large buildings of rooms, a compound complex's (#1835, 20.3.4 "Compound complex") or a city block's: each room's furniture, the groups left
 * along the street and in the yards and courts, and the loot. `compound-complex.ts` and `block-city.ts` build the structures.
 */

export interface Room extends CellBox { id: string; hall: boolean }

/** Clear cells between two boxes on at least one axis. */
const clearOf = (a: CellBox, b: CellBox, gap: number): boolean => a.x >= b.x + b.w + gap || b.x >= a.x + a.w + gap || a.y >= b.y + b.h + gap || b.y >= a.y + a.h + gap;

/** Clear cells round a piece of furniture: a hunter walks between any two, and between one and a wall it isn't against. */
const AISLE = 1.05;
/** An outside wall's thickness in cells. An inside wall takes half of it from each room. */
const WALL = 0.25;

/** What can furnish a room. `per` is the cells of floor each takes. Beds stand end on to a wall and lockers along one. The rest stand in rows. */
const FURNITURE = {
  beds: { piece: 'bed', against: 'end', per: 7 },
  lockers: { piece: 'lockers', against: 'side', per: 9 },
  desks: { piece: 'desk', against: 'none', per: 12 },
  tables: { piece: 'table', against: 'none', per: 13 },
  shelves: { piece: 'shelves', against: 'none', per: 9 },
} as const satisfies Record<string, { piece: FurniturePiece; against: 'end' | 'side' | 'none'; per: number }>;
type Furniture = keyof typeof FURNITURE;
/** What a structure is for, which picks its rooms' furniture. The first kind is for its large rooms. */
export type Job = readonly [Furniture, ...Furniture[]];
export const JOBS: readonly Job[] = [['tables', 'beds', 'beds', 'lockers'], ['desks', 'desks', 'shelves', 'lockers'], ['shelves', 'shelves', 'lockers', 'desks']];
/** A room this large, in cells, is furnished as a hall for the structure's job. */
const LARGE = 40;
/** A room this large may take two kinds. */
const ROOMY = 24;
/** The share of small rooms, and of wide hallways, left bare. */
const BARE = { room: 0.12, hall: 0.4 };

/** Up to `most` pieces of a kind on a room's floor, given what stands there already. */
function piecesIn(floor: CellBox, name: Furniture, standing: readonly CellBox[], kept: readonly CellBox[], most: number, random: Random): CellBox[] {
  const { piece, against } = FURNITURE[name], { long, deep } = FURNITURE_PIECES[piece], spots: CellBox[] = [], added: CellBox[] = [];
  const flat = random.next() < 0.5; // rows run one way across a room
  for (const lies of against === 'none' ? [flat] : [true, false]) {
    const w = lies ? long : deep, h = lies ? deep : long, right = floor.x + floor.w - w, low = floor.y + floor.h - h;
    const along = (from: number, to: number, step: number) => Array.from({ length: Math.max(0, Math.floor((to - from) / step + 1e-6) + 1) }, (_, i) => from + i * step);
    if (against === 'none') {
      const xs = along(floor.x, right, w + AISLE), ys = along(floor.y, low, h + AISLE);
      // Rows stand centred when that leaves a way round them, and otherwise start at a wall.
      const centred = (slack: number) => slack >= 2 * AISLE ? slack / 2 : 0;
      const dx = centred(right - (xs.at(-1) ?? right)), dy = centred(low - (ys.at(-1) ?? low));
      for (const y of ys) for (const x of xs) spots.push({ x: x + dx, y: y + dy, w, h });
    } else if (against === 'end' ? !lies : lies) for (const x of [...along(floor.x, right, 0.5), right]) spots.push({ x, y: floor.y, w, h }, { x, y: low, w, h });
    else for (const y of [...along(floor.y, low, 0.5), low]) spots.push({ x: floor.x, y, w, h }, { x: right, y, w, h });
  }
  for (const b of random.shuffle(spots)) {
    if (added.length === most) break;
    if (![b.x - floor.x, b.y - floor.y, floor.x + floor.w - b.x - b.w, floor.y + floor.h - b.y - b.h].every(d => Math.abs(d) < 0.02 || d >= AISLE)) continue;
    if ([...standing, ...added].every(o => clearOf(b, o, AISLE)) && kept.every(o => clearOf(b, o, 0))) added.push(b);
  }
  return added;
}

/** The side a piece's front is on: south or west, unless that is its wall. So a bed's head and lockers' backs are to their wall. */
function frontOf(piece: FurniturePiece, b: CellBox, floor: CellBox): Side {
  const south = floor.y + floor.h - b.y - b.h < 0.02, west = b.x - floor.x < 0.02, atEnd = FURNITURE_PIECES[piece].front === 0;
  return b.w > b.h === atEnd ? west ? 'E' : 'W' : south ? 'N' : 'S';
}

/**
 * Furnish the rooms and the wide hallways. A piece stands flat against a wall or an aisle from it, an aisle from every other
 * piece, and clear of `kept`, the ground at each opening and under each find, so a room's floor stays in one part.
 */
export function furnishRooms<R extends Room>(rooms: readonly R[], jobOf: (room: R) => Job | undefined, kept: readonly CellBox[], random: Random, size: number, label = 'compound', spare: readonly Furniture[] = ['lockers', 'beds']): RegionElement[] {
  const out: RegionElement[] = [];
  for (const room of rooms) {
    const job = jobOf(room);
    // A covered hallway between two structures belongs to neither, and a narrow hallway has no room to spare.
    if (!job || room.hall && Math.min(room.w, room.h) < 4 || random.next() < (room.hall ? BARE.hall : room.w * room.h < ROOMY ? BARE.room : 0)) continue;
    const first = room.hall ? 'lockers' : room.w * room.h >= LARGE && random.next() < 0.6 ? job[0] : job[random.int(1, job.length - 1)]!;
    const floor = { x: room.x + WALL, y: room.y + WALL, w: room.w - 2 * WALL, h: room.h - 2 * WALL }, placed: CellBox[] = [];
    // What doesn't fit gives way to the next kind, and a room with floor to spare may take a second kind.
    let kinds = 0;
    for (const name of new Set<Furniture>([first, ...random.shuffle([...job]), ...spare])) {
      const most = Math.max(1, Math.round(room.w * room.h / FURNITURE[name].per)) - placed.length;
      const added = most > 0 ? piecesIn(floor, name, placed, kept, most, random) : [];
      for (const b of added) {
        const { piece } = FURNITURE[name];
        placed.push(b);
        // The drawing follows from the place, so it takes no random number from the layout.
        const variant = (Math.round(b.x * 2) * 7 + Math.round(b.y * 2) * 5) % FURNITURE_VARIANTS;
        out.push(furnitureAt(`${label}-${name}-${out.length + 1}`, piece, variant, frontOf(piece, b, floor), Math.round(b.x * size), Math.round(b.y * size), size));
      }
      if (added.length && ++kinds === (room.hall || room.w * room.h < ROOMY ? 1 : 2)) break;
    }
  }
  return out;
}

/** The ground openings need clear on both sides, in cells. */
export const openingGround = (openings: readonly PlacedBuildingOpening[]): CellBox[] => openings.map(({ run, center, length }) => {
  const at = (run.axis === 'h' ? run.x : run.y) + center - length / 2 - 0.2, along = length + 0.4, deep = 1.3;
  return run.axis === 'h' ? { x: at, y: run.y - deep, w: along, h: 2 * deep } : { x: run.x - deep, y: at, w: 2 * deep, h: along };
});

/** How thickly the outside is dressed: open cells to each group of pieces, and the most barrels. A compound's by default. */
export interface OutsideDress { label: string; per: number; barrels: number }
const COMPOUND_OUTSIDE: OutsideDress = { label: 'compound', per: 32, barrels: 3 };

/**
 * Things left outside: short rows of pallets, crates and scrap against the walls, and a few in the open. Pieces of a row touch,
 * so a row is one obstacle. Rows keep a clear cell from each other, the region's edge, every portal and every opening, which is
 * enough for a hunter. `open` says whether a cell is street, yard or court.
 */
export function dressOutside(brief: RegionBrief, open: (x: number, y: number) => boolean, kept: readonly CellBox[], random: Random, { label: name, per, barrels: mostBarrels } = COMPOUND_OUTSIDE): RegionElement[] {
  const size = brief.cellSize, owned = createRegionMask(brief), ground = createFillMask(brief).cells.filter(c => open(c.x, c.y)), out: RegionElement[] = [], used: CellBox[] = [];
  const portals = brief.portals.map(p => p.axis === 'h' ? { x: p.x - 1, y: p.y - 3, w: p.length + 2, h: 6 } : { x: p.x - 3, y: p.y - 1, w: 6, h: p.length + 2 });
  const most = Math.round(ground.length / per), around = (b: CellBox) => cellsOf({ x: b.x - 1, y: b.y - 1, w: b.w + 2, h: b.h + 2 });
  const fits = (b: CellBox) => cellsOf(b).every(c => open(c.x, c.y)) && around(b).every(c => owned.has(c.x, c.y))
    && [...used, ...kept].every(o => clearOf(b, o, 1)) && portals.every(o => clearOf(b, o, 0));
  let barrels = 0;
  for (const c of random.shuffle([...ground])) {
    if (used.length >= most) break;
    if (random.next() < 0.08) { // a cable reel, where a yard has room
      const box = { x: c.x, y: c.y, w: 2, h: 2 };
      if (!fits(box)) continue;
      used.push(box);
      out.push(...placedElements(expectPlaced(YARD_STOCK.build({ form: 'reel', variant: random.int(0, 2), direction: 'E' }, size)), `${name}-outside-${out.length + 1}`, c.x, c.y, size));
      continue;
    }
    const flat = random.next() < 0.5, length = random.int(2, 5), row = [length, length - 1, 1].map(n => ({ x: c.x, y: c.y, w: flat ? n : 1, h: flat ? 1 : n })).find(fits);
    // Most rows stand along a wall, which is a cell beside the whole row that nothing may stand on but a building.
    const walled = (b: CellBox) => [-1, 1].some(d => cellsOf(b).every(q => !open(q.x + (flat ? 0 : d), q.y + (flat ? d : 0))));
    if (!row || !walled(row) && random.next() < 0.7) continue;
    used.push(row);
    for (let i = 0; i < Math.max(row.w, row.h);) {
      const x = row.x + (flat ? i : 0), y = row.y + (flat ? 0 : i), left = Math.max(row.w, row.h) - i, label = `${name}-outside-${out.length + 1}`, roll = random.next();
      const long = left >= 2 && roll < 0.35;
      if (long) out.push(...placedElements(expectPlaced(COVER_PIECE.build({ piece: roll < 0.25 ? 'container' : 'barrier', turned: !flat, length: 0.7, offset: 0.5 }, size)), label, x, y, size));
      else if (roll < 0.7) out.push(...placedElements(expectPlaced(YARD_STOCK.build({ form: 'pallets', variant: random.int(0, 2), direction: 'E' }, size)), label, x, y, size));
      else if (roll > 0.93 && barrels < mostBarrels) { barrels++; out.push(...placedElements(expectPlaced(EXPLOSIVE_BARREL.build({}, size)), label, x, y, size)); }
      else out.push(salvageAt(label, 'heap', random.int(0, 2), { x: (x + 0.5) * size, y: (y + 0.5) * size }, random.next() * Math.PI, 0.85 * size));
      i += long ? 2 : 1;
    }
  }
  return out;
}

/** The floor a find takes, with a margin for the furniture beside it, in cells. */
export function lootFloor(site: LootSite, size: number): CellBox {
  const { hx, hy } = site.kind ? containerFootprint(site.kind, site.turn) : { hx: 0.3 * size, hy: 0.3 * size }, margin = 0.2;
  return { x: (site.x - hx) / size - margin, y: (site.y - hy) / size - margin, w: 2 * (hx / size + margin), h: 2 * (hy / size + margin) };
}

/** The smallest room, in cells, that holds the cache where a complex has one. */
const CACHE_ROOM = 20;
/** The least distance between two sites, in cells. */
const SPACING = 1.8;

/**
 * Loot is all indoors (17.2.12): one small cache in a room deep inside, then one find to a room, the farthest rooms from it and
 * from each other first, so every part of a building is worth a look (Corey, 2026-12-25). `depth` counts openings from the street.
 */
export function placeRoomLoot(brief: RegionBrief, building: readonly RegionElement[], rooms: readonly Room[],
  depth: ReadonlyMap<string, number>, approaches: readonly CellBox[]): LootSite[] {
  const size = brief.cellSize, area = brief.cells.length, search = searchLoot(brief);
  // An open arch has no door for the field to keep clear. A case across it
  // can leave its only usable approach on the other side of a roof boundary.
  const spread = search || brief.parameters?.districtLayout === 'irregular';
  const avoid = spread ? approaches.map(b => rect(b.x * size, b.y * size, b.w * size, b.h * size)) : [];
  const field = createLootField(brief, building, { liveAccess: true, avoid });
  const within = (room: Room) => (p: LootCandidate) => p.underRoof && p.x > room.x * size && p.x < (room.x + room.w) * size && p.y > room.y * size && p.y < (room.y + room.h) * size;
  const put = (room: Room, request: LootPlacementRequest): boolean => field.place({ minSeparation: SPACING * size, ...request, accepts: within(room) }).length > 0;
  const star: LootPlacementRequest = { id: 'starred', table: 'general', labels: ['weapon', 'tool', 'battery', 'consumable'], container: 'starred-case', spots: ['structure-centre', 'alcove', 'cover'] };
  const gun: LootPlacementRequest = { id: 'case', table: 'general', labels: ['weapon'], container: 'gun-case', spots: ['alcove', 'cover', 'structure-centre'] };
  const supply: LootPlacementRequest = { id: 'supply', table: 'general', labels: ['consumable', 'battery'], spots: ['alcove', 'cover', 'structure-centre'] };
  const ammo: LootPlacementRequest = { id: 'loose-ammo', table: 'starter', labels: ['ammo'], spots: ['alcove', 'cover', 'structure-centre'] };

  const deep = (r: Room) => depth.get(r.id) ?? 0, proper = rooms.filter(r => !r.hall);
  const spotsIn = (room: Room, { container, spots }: LootPlacementRequest) => spots!.flatMap(kind => field.spots(kind, container)).filter(within(room));
  const holdsBoth = (room: Room) => { const guns = spotsIn(room, gun); return spotsIn(room, star).slice(0, 1).some(a => guns.some(b => hypot(a.x - b.x, a.y - b.y) >= SPACING * size)); };
  const byDepth = [...proper].sort((a, b) => deep(b) - deep(a) || b.w * b.h - a.w * a.h), large = byDepth.filter(r => r.w * r.h >= CACHE_ROOM);
  const standardGuns = areaLootCount(area, 450, 2, 6);
  const standard = (guns: number) => [...Array<LootPlacementRequest>(guns).fill(gun),
    ...Array<LootPlacementRequest>(areaLootCount(area, 200, 2, 12)).fill(supply)];
  if (spread) {
    if (!proper.length) return [];
    const floor = proper.reduce((sum, room) => sum + room.w * room.h, 0);
    const requests = search ? stockroomSearch(brief, floor) : standard(standardGuns);
    // In a narrow wing a second case can block the first. Keep the star
    // and loose ammunition together and use other rooms for the gun cases.
    const cache = byDepth.find(room => put(room, search ? toolCase : star));
    if (cache) put(cache, ammo);
    const order = spreadRooms(proper, cache ?? byDepth[0]!);
    if (cache) order.push(order.shift()!);
    searchRooms(order, requests, (room, request) => !(request.container && room === cache) && put(room, request));
    return [...field.placed];
  }
  // A small complex may have no large room, so any room will do then.
  const both = (room: Room) => holdsBoth(room) && put(room, star), one = (room: Room) => put(room, star);
  const cache = large.find(both) ?? large.find(one) ?? byDepth.find(both) ?? byDepth.find(one);
  let guns = standardGuns;
  if (cache) { guns -= Number(put(cache, gun)); put(cache, ammo); } else field.place({ ...ammo, accepts: p => p.underRoof });

  const order = spreadRooms(proper, cache ?? proper[0]!);
  if (cache) order.push(order.shift()!); // the cache's own room comes last
  const wanted = standard(guns);
  for (let round = 0; round < 3 && wanted.length; round++) for (const room of order) {
    if (!wanted.length) break;
    if (put(room, wanted[0]!)) wanted.shift();
    else if (wanted[0] === gun && wanted.at(-1) === supply && put(room, supply)) wanted.pop(); // too full for a case
  }
  return [...field.placed];
}

/** Each room joins the order as the one farthest from all before it. */
function spreadRooms(proper: readonly Room[], first: Room): Room[] {
  const order: Room[] = [first], middle = (r: Room) => [r.x + r.w / 2, r.y + r.h / 2] as const;
  const gap = new Map(proper.map(r => [r, Infinity]));
  while (order.length < proper.length) {
    const [lx, ly] = middle(order.at(-1)!);
    let next: Room | undefined;
    for (const r of proper) {
      if (order.includes(r)) continue;
      const [x, y] = middle(r);
      gap.set(r, Math.min(gap.get(r)!, hypot(x - lx, y - ly)));
      if (!next || gap.get(r)! > gap.get(next)!) next = r;
    }
    order.push(next!);
  }
  return order;
}
