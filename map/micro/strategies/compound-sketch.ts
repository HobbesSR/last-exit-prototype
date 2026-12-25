import { cellKey, type Cell } from '../../kernel/cell.ts';
import {
  areaLootCount, builtRegion, expectPlaced, placedElements, createBuilderCanvas, createFillMask, createRegionMask, largestRectangle, OUTSIDE, placeExplicitLoot,
  reachableRoofGroups, realizeBuilding, rng, splitBuilding,
  type BuildingConnection, type BuildingObserver, type BuiltRegion, type RegionBrief, type RegionElement, type RegionMask, type Side,
} from '../sdk.ts';
import { rect } from '../../../shared/shape.ts';
import type { BuildingAppearance, ObstacleKind } from '../../../shared/types.ts';
import { COVER_PIECE } from '../placeables/cover-piece.ts';
import { EXPLOSIVE_BARREL } from '../placeables/explosive-barrel.ts';
import { salvageAt } from '../placeables/salvage.ts';
import { YARD_STOCK } from '../placeables/yard-stock.ts';

/**
 * SKETCHES for the compound overhaul (#1835), behind `compoundLayout`. Three rough plans and a mix
 * of them, to look at in the Region Workshop. Nothing here is dressed, tuned or tested, and what is not chosen is deleted.
 */
export const COMPOUND_SKETCHES = ['corridors', 'courts', 'linked', 'mixed'] as const;
export type CompoundSketch = typeof COMPOUND_SKETCHES[number];

interface Box { x: number; y: number; w: number; h: number }
interface Space extends Box { id: string; hall: boolean }
type Random = ReturnType<typeof rng>;
/** The longest a room grows before it is split, and how wide the hallways are. Each mixed structure has its own. */
interface Scale { room: number; hall: number }

/** Cells kept clear between the building and the region's edge, so the portals join round it. */
const STREET = 2;
/** The smallest room side, the longest a room grows before it is split, and a hallway's width. */
const ROOM = 4, ROOM_MAX = 7, HALL = 3;
const USUAL: Scale = { room: ROOM_MAX, hall: HALL };
const SIDES: readonly (readonly [Side, number, number])[] = [['N', 0, -1], ['E', 1, 0], ['S', 0, 1], ['W', -1, 0]];

const cellsOf = (b: Box): Cell[] => Array.from({ length: b.w * b.h }, (_, i) => ({ x: b.x + i % b.w, y: b.y + Math.floor(i / b.w) }));
/** The same box with its axes swapped, so each plan is written once, for a long east to west box. */
const turn = (b: Box): Box => ({ x: b.y, y: b.x, w: b.h, h: b.w });

/** The boxes a building may fill, largest first: fill cells `STREET` from the region's edge, and that far from each other. */
function bays(brief: RegionBrief): Box[] {
  const owned = createRegionMask(brief), fill = createFillMask(brief), left = new Set<string>();
  for (const { x, y } of fill.cells) {
    let clear = true;
    for (let j = -STREET; j <= STREET && clear; j++) for (let i = -STREET; i <= STREET; i++) if (!owned.has(x + i, y + j)) { clear = false; break; }
    if (clear) left.add(`${x},${y}`);
  }
  const mask: RegionMask = { ...owned, has: (x, y) => left.has(`${x},${y}`) }, found: Box[] = [];
  for (let box = largestRectangle(mask, 12); box && found.length < 4; box = largestRectangle(mask, 12)) {
    const { x, y, w, h } = box;
    found.push({ x, y, w, h });
    for (const c of cellsOf({ x: x - STREET, y: y - STREET, w: w + 2 * STREET, h: h + 2 * STREET })) left.delete(cellKey(c));
  }
  return found;
}

/** Split a box into rooms no longer than `ROOM_MAX`, each side at least `ROOM` where the box allows it. */
function rooms(box: Box, random: Random, longest = ROOM_MAX): Box[] {
  if (box.w < 1 || box.h < 1) return [];
  const flat = box.w >= box.h, long = Math.max(box.w, box.h);
  if (long < 2 * ROOM || long <= longest && random.next() < 0.8) return [box];
  const at = random.int(Math.max(ROOM, Math.floor(long * 0.3)), Math.min(long - ROOM, Math.ceil(long * 0.7)));
  const parts = flat ? [{ ...box, w: at }, { ...box, x: box.x + at, w: box.w - at }] : [{ ...box, h: at }, { ...box, y: box.y + at, h: box.h - at }];
  return parts.flatMap(part => rooms(part, random, longest));
}

interface Plan { rooms: Box[]; halls: Box[]; courts: Box[] }
const join = (...plans: Plan[]): Plan => ({ rooms: plans.flatMap(p => p.rooms), halls: plans.flatMap(p => p.halls), courts: plans.flatMap(p => p.courts) });
const turned = (p: Plan): Plan => ({ rooms: p.rooms.map(turn), halls: p.halls.map(turn), courts: p.courts.map(turn) });

/** Plan A: one massed building. A long hallway with a bend, rooms two deep either side, and cross hallways where it is deep. */
function corridors(box: Box, random: Random, scale = USUAL): Plan {
  if (box.h > box.w) return turned(corridors(turn(box), random, scale));
  const { x, y, w, h } = box, bend = x + random.int(Math.floor(w * 0.4), Math.floor(w * 0.6)) - 1;
  const low = y + Math.max(ROOM, Math.floor(h * 0.28)), high = y + h - scale.hall - Math.max(ROOM, Math.floor(h * 0.28));
  const [a, b] = random.next() < 0.5 ? [low, high] : [high, low], top = Math.min(a, b), bottom = Math.max(a, b) + scale.hall;
  const plan: Plan = { rooms: [], halls: [{ x, y: a, w: bend - x, h: scale.hall }, { x: bend, y: top, w: scale.hall, h: bottom - top }, { x: bend + scale.hall, y: b, w: x + w - bend - scale.hall, h: scale.hall }], courts: [] };
  // The ground above and below the bend becomes narrow stores.
  plan.rooms.push(...rooms({ x: bend, y, w: scale.hall, h: top - y }, random, scale.room), ...rooms({ x: bend, y: bottom, w: scale.hall, h: y + h - bottom }, random, scale.room));
  for (const [from, to, at] of [[x, bend, a], [bend + scale.hall, x + w, b]] as const) for (const strip of [{ x: from, y, w: to - from, h: at - y }, { x: from, y: at + scale.hall, w: to - from, h: y + h - at - scale.hall }]) {
    if (strip.h > 2 * scale.room - 2 && strip.w >= 2 * ROOM + scale.hall) { // deep: a cross hallway
      const cut = random.int(ROOM, strip.w - ROOM - scale.hall);
      plan.halls.push({ ...strip, x: strip.x + cut, w: scale.hall });
      plan.rooms.push(...rooms({ ...strip, w: cut }, random, scale.room), ...rooms({ ...strip, x: strip.x + cut + scale.hall, w: strip.w - cut - scale.hall }, random, scale.room));
    } else plan.rooms.push(...rooms(strip, random, scale.room));
  }
  return plan;
}

/** Where a passage meets a court, leaving room for a whole room or nothing on each side of it. */
function passageAt(random: Random, hall: number, from: number, length: number, low: number, span: number): number {
  const fits = Array.from({ length: length - hall + 1 }, (_, i) => from + i).filter(at => at - low >= ROOM && low + span - at - hall >= ROOM);
  return fits.length ? fits[random.int(0, fits.length - 1)]! : from;
}

/** Plan B: today's court kept, smaller, with rooms two deep around it; a long box gets two courts and a shared middle wing. */
function courts(box: Box, random: Random, scale = USUAL): Plan {
  if (box.h > box.w) return turned(courts(turn(box), random, scale));
  if (box.w >= box.h * 1.6) {
    const cut = random.int(Math.floor(box.w * 0.45), Math.ceil(box.w * 0.55));
    return join(courts({ ...box, w: cut }, random, scale), courts({ ...box, x: box.x + cut, w: box.w - cut }, random, scale));
  }
  const { x, y, w, h } = box, dx = Math.max(ROOM, Math.round(w * 0.31)), dy = Math.max(ROOM, Math.round(h * 0.31)), plan: Plan = { rooms: [], halls: [], courts: [{ x: x + dx, y: y + dy, w: w - 2 * dx, h: h - 2 * dy }] };
  const sides: Box[] = [{ x, y, w: w - dx, h: dy }, { x: x + w - dx, y, w: dx, h: h - dy }, { x: x + dx, y: y + h - dy, w: w - dx, h: dy }, { x, y: y + dy, w: dx, h: h - dy }];
  const through = random.shuffle([0, 1, 2, 3]).slice(0, 2);
  const hall = Math.min(scale.hall, plan.courts[0]!.w, plan.courts[0]!.h);
  for (const [i, side] of sides.entries()) {
    if (!through.includes(i)) { plan.rooms.push(...rooms(side, random, scale.room)); continue; }
    const court = plan.courts[0]!; // a passage from the street to the court
    if (i % 2 === 0) {
      const at = passageAt(random, hall, court.x, court.w, side.x, side.w);
      plan.halls.push({ ...side, x: at, w: hall });
      plan.rooms.push(...rooms({ ...side, w: at - side.x }, random, scale.room), ...rooms({ ...side, x: at + hall, w: side.x + side.w - at - hall }, random, scale.room));
    } else {
      const at = passageAt(random, hall, court.y, court.h, side.y, side.h);
      plan.halls.push({ ...side, y: at, h: hall });
      plan.rooms.push(...rooms({ ...side, h: at - side.y }, random, scale.room), ...rooms({ ...side, y: at + hall, h: side.y + side.h - at - hall }, random, scale.room));
    }
  }
  return plan;
}

/** Plan C: separate buildings with yards between, joined by covered hallways (`links`). */
function linked(box: Box, random: Random): Plan {
  if (box.h > box.w) return turned(linked(turn(box), random));
  const gap = 5, across = box.w >= box.h * 1.6 ? 3 : 2, down = across === 2 ? 2 : 1, plan: Plan = { rooms: [], halls: [], courts: [] };
  const w = Math.floor((box.w - gap * (across - 1)) / across), h = Math.floor((box.h - gap * (down - 1)) / down);
  for (let j = 0; j < down; j++) for (let i = 0; i < across; i++) {
    const cutW = random.int(0, 2), cutH = random.int(0, down === 1 ? 6 : 3), b = { x: box.x + i * (w + gap) + (random.next() < 0.5 ? cutW : 0), y: box.y + j * (h + gap) + (random.next() < 0.5 ? cutH : 0), w: w - cutW, h: h - cutH };
    plan.rooms.push(...rooms(b, random));
  }
  return plan;
}

/**
 * The mix: a site holds one to `most` structures, each mainly corridors or mainly courts, and a long one may be a wing of each.
 * Each has its own room size and hallway width.
 */
function structures(site: Box, random: Random, most: number): Box[] {
  if (site.h > site.w) return structures(turn(site), random, most).map(turn);
  const { x, y, w, h } = site, wide = w >= h * 1.6, count = Math.min(most, random.int(1, 3));
  if (count === 1) return [site];
  const gap = random.int(3, 5), cut = random.int(Math.floor((w - gap) * 0.4), Math.ceil((w - gap) * 0.6));
  const left = { x, y, w: cut, h }, right = { x: x + cut + gap, y, w: w - cut - gap, h };
  const shrink = (b: Box): Box => { // a structure needn't reach the street on every side
    const less = Math.max(0, Math.min(random.int(0, 5), b.h - 13));
    return random.next() < 0.5 ? { ...b, h: b.h - less } : { ...b, y: b.y + less, h: b.h - less };
  };
  if (count === 2 || wide) return [shrink(left), shrink(right)];
  const [whole, halved] = random.next() < 0.5 ? [left, right] : [right, left], at = random.int(Math.floor((h - gap) * 0.45), Math.ceil((h - gap) * 0.55));
  return [shrink(whole), { ...halved, h: at }, { ...halved, y: y + at + gap, h: h - at - gap }];
}

function mixed(box: Box, random: Random): Plan {
  const scale = (): Scale => ({ room: [7, 8, 10, 12][random.int(0, 3)]!, hall: random.int(3, 5) });
  const one = (b: Box, type: number): Plan => {
    const own = scale();
    if (Math.min(b.w, b.h) < 15) own.hall = Math.min(own.hall, 4);
    return type && Math.min(b.w, b.h) >= 12 ? courts(b, random, own) : corridors(b, random, own);
  };
  const main = Number(random.next() < 0.55), flat = box.w >= box.h, long = Math.max(box.w, box.h);
  if (long < 26 || random.next() < 0.35) return one(box, main);
  const cut = random.int(Math.floor(long * 0.42), Math.ceil(long * 0.58)); // a wing of each
  return flat ? join(one({ ...box, w: cut }, main), one({ ...box, x: box.x + cut, w: box.w - cut }, 1 - main))
    : join(one({ ...box, h: cut }, main), one({ ...box, y: box.y + cut, h: box.h - cut }, 1 - main));
}

const PLANS: Readonly<Record<CompoundSketch, (box: Box, random: Random) => Plan>> = { corridors, courts, linked, mixed };

/** The straight run two boxes share, in cells. */
const shared = (a: Box, b: Box): number => a.x + a.w === b.x || b.x + b.w === a.x ? Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  : a.y + a.h === b.y || b.y + b.h === a.y ? Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) : 0;

export function compoundSketch(brief: RegionBrief): CompoundSketch | undefined {
  const value = brief.parameters?.compoundLayout;
  if (value === undefined || value === 'ring') return undefined;
  if (!COMPOUND_SKETCHES.includes(value as CompoundSketch)) throw new Error(`compoundLayout must be ring, ${COMPOUND_SKETCHES.join(', ')}, not ${JSON.stringify(value)}.`);
  return value as CompoundSketch;
}

const apartFrom = (a: Box, b: Box, gap: number): boolean => a.x >= b.x + b.w + gap || b.x >= a.x + a.w + gap || a.y >= b.y + b.h + gap || b.y >= a.y + a.h + gap;

/** What a room is for. STAND-INS: plain blocks at each furnishing's size, until the full build draws real pieces. */
const USES = {
  bunks: { kind: 'crate', long: 2, deep: 1, wall: 'end', per: 7 },
  lockers: { kind: 'container', long: 2.5, deep: 0.6, wall: 'side', per: 9 },
  desks: { kind: 'crate', long: 1.8, deep: 0.9, wall: 'none', per: 12 },
  tables: { kind: 'crate', long: 2.8, deep: 1.1, wall: 'none', per: 13 },
  shelves: { kind: 'container', long: 3, deep: 0.7, wall: 'none', per: 9 },
} as const satisfies Record<string, { kind: ObstacleKind; long: number; deep: number; wall: 'end' | 'side' | 'none'; per: number }>;
type Use = keyof typeof USES;
/** Each structure has one job, so its rooms go together. The first use listed is for large rooms. */
const JOBS: readonly (readonly Use[])[] = [['tables', 'bunks', 'bunks', 'lockers'], ['desks', 'desks', 'shelves', 'lockers'], ['shelves', 'shelves', 'lockers', 'desks']];

/**
 * Furnish the rooms. A piece stands flat against a wall or a body's width from it, that far from every other piece and
 * clear of each opening, so a room's floor stays in one part. About one room in five stays bare.
 */
function furnish(spaces: readonly Space[], sites: readonly Box[], clear: readonly Box[], random: Random, size: number): RegionElement[] {
  const jobs = sites.map(() => JOBS[random.int(0, JOBS.length - 1)]!), out: RegionElement[] = [];
  const GAP = 1.05, WALL = 0.25;
  for (const s of spaces) {
    if (s.id.startsWith('link') || s.hall && Math.min(s.w, s.h) < 4 || random.next() < (s.hall ? 0.4 : 0.2)) continue;
    const job = jobs[Math.max(0, sites.findIndex(b => s.x >= b.x && s.y >= b.y && s.x < b.x + b.w && s.y < b.y + b.h))]!, large = s.w * s.h >= 40;
    const use: Use = s.hall ? 'lockers' : large && random.next() < 0.6 ? job[0]! : job[random.int(1, job.length - 1)]!, { kind, long, deep, wall, per } = USES[use];
    const room = { x: s.x + WALL, y: s.y + WALL, w: s.w - 2 * WALL, h: s.h - 2 * WALL }, placed: Box[] = [], spots: Box[] = [];
    // Rows run one way across a room. Wall pieces may stand on any wall.
    const flat = random.next() < 0.5 ? s.w >= s.h : s.w < s.h;
    for (const lies of wall === 'none' ? [flat] : [true, false]) {
      const w = lies ? long : deep, h = lies ? deep : long, right = room.x + room.w - w, low = room.y + room.h - h;
      const xs: number[] = [], ys: number[] = [];
      for (let x = room.x; x <= right + 0.01; x += wall === 'none' ? w + GAP : 0.5) xs.push(x);
      for (let y = room.y; y <= low + 0.01; y += wall === 'none' ? h + GAP : 0.5) ys.push(y);
      if (wall === 'none') { // centre the rows, or push them to the wall when there is one short of a way round
        const slackX = right - (xs.at(-1) ?? 0), slackY = low - (ys.at(-1) ?? 0), sx = slackX >= 2 * GAP ? slackX / 2 : 0, sy = slackY >= 2 * GAP ? slackY / 2 : 0;
        for (const y of ys) for (const x of xs) spots.push({ x: x + sx, y: y + sy, w, h });
      } else {
        const head = wall === 'end' ? !lies : lies; // against the north and south walls
        if (head) for (const x of [...xs, right]) spots.push({ x, y: room.y, w, h }, { x, y: low, w, h });
        else for (const y of [...ys, low]) spots.push({ x: room.x, y, w, h }, { x: right, y, w, h });
      }
    }
    const fitsWall = (d: number) => d < 0.02 && d > -0.02 || d >= GAP;
    const most = Math.max(1, Math.round(s.w * s.h / per));
    for (const b of random.shuffle(spots)) {
      if (placed.length === most) break;
      if (![b.x - room.x, b.y - room.y, room.x + room.w - b.x - b.w, room.y + room.h - b.y - b.h].every(fitsWall)) continue;
      if (!placed.every(o => apartFrom(b, o, GAP)) || !clear.every(o => apartFrom(b, o, 0))) continue;
      placed.push(b);
      const x = Math.round(b.x * size), y = Math.round(b.y * size), w = Math.round(b.w * size), h = Math.round(b.h * size);
      out.push({ label: `compound-${use}-${out.length + 1}`, x, y, template: { w, h, parts: [{ part: 'obstacle', kind, shape: rect(0, 0, w, h) }] } });
    }
  }
  return out;
}

/** Ambient pieces along the street, in the yards and in the courts, a clear cell from each other, the edge and every way in. */
function dressOutskirts(brief: RegionBrief, street: (c: Cell) => boolean, courtyard: ReadonlySet<string>, clear: readonly Box[], random: Random): RegionElement[] {
  const size = brief.cellSize, owned = createRegionMask(brief), fill = createFillMask(brief), out: RegionElement[] = [], used: Box[] = [];
  const doors = brief.portals.map(p => p.axis === 'h' ? { x: p.x - 1, y: p.y - 3, w: p.length + 2, h: 6 } : { x: p.x - 3, y: p.y - 1, w: 6, h: p.length + 2 });
  const open = (x: number, y: number) => fill.has(x, y) && (street({ x, y }) || courtyard.has(`${x},${y}`));
  const ground = fill.cells.filter(c => open(c.x, c.y)), most = Math.round(ground.length / 17);
  let barrels = 0;
  for (const c of random.shuffle([...ground])) {
    if (used.length >= most) break;
    const roll = random.next(), label = `compound-ambient-${out.length + 1}`, turned = random.next() < 0.5, wide = roll >= 0.55 && roll < 0.8;
    const placed = roll < 0.3 ? expectPlaced(YARD_STOCK.build({ form: roll < 0.18 ? 'pallets' : 'reel', variant: random.int(0, 2), direction: 'E' }, size))
      : wide ? expectPlaced(COVER_PIECE.build({ piece: roll < 0.68 ? 'container' : 'barrier', turned, length: 0.7, offset: 0.5 }, size))
        : roll >= 0.92 && barrels < 3 ? expectPlaced(EXPLOSIVE_BARREL.build({}, size)) : undefined;
    const { w, h } = placed?.demand.body ?? { w: 1, h: 1 }, box = { x: c.x, y: c.y, w, h };
    if (!cellsOf(box).every(q => open(q.x, q.y)) || !cellsOf({ x: c.x - 1, y: c.y - 1, w: w + 2, h: h + 2 }).every(q => owned.has(q.x, q.y))) continue;
    // Standing against a wall reads as left there; the middle of a yard takes fewer pieces.
    const against = cellsOf({ x: c.x - 1, y: c.y - 1, w: w + 2, h: h + 2 }).some(q => !open(q.x, q.y) && fill.has(q.x, q.y));
    if (!against && random.next() < 0.5) continue;
    if (![...used, ...clear].every(b => apartFrom(box, b, 1)) || !doors.every(b => apartFrom(box, b, 0))) continue;
    used.push(box);
    if (placed) out.push(...placedElements(placed, label, c.x, c.y, size));
    else out.push(salvageAt(label, 'heap', random.int(0, 2), { x: (c.x + 0.5) * size, y: (c.y + 0.5) * size }, random.next() * Math.PI, 0.85 * size));
    if (roll >= 0.92 && placed) barrels++;
  }
  return out;
}

export function buildCompoundSketch(brief: RegionBrief, sketch: CompoundSketch, look: (w: number, h: number, seed: number) => BuildingAppearance, observe?: BuildingObserver): BuiltRegion | undefined {
  const random = rng(brief.seed, `compound-sketch:${sketch}`), size = brief.cellSize, fill = createFillMask(brief), bay = bays(brief), mix = sketch === 'mixed';
  if (!bay.length) return undefined;
  // Four structures at most in the region, so a few ways in can serve them all.
  const sites = mix ? bay.flatMap(site => structures(site, random, bay.length > 1 ? 2 : 3)) : bay;
  const plan = join(...sites.map(site => PLANS[sketch](site, random)));

  // An outer room or two left out breaks the outline into notches. A court never opens onto the street. The linked plan's yards already break it.
  const outer = (b: Box) => sites.some(s => Number(b.x === s.x) + Number(b.y === s.y) + Number(b.x + b.w === s.x + s.w) + Number(b.y + b.h === s.y + s.h) >= 1);
  if (sketch !== 'linked') for (let n = 0; n < sites.length * (mix ? 1 : 2); n++) {
    const at = plan.rooms.findIndex((b, i) => i >= random.int(0, plan.rooms.length - 1) && outer(b) && b.w >= ROOM && b.h >= ROOM && (!mix || b.w * b.h <= 42) && !plan.courts.some(c => shared(b, c) > 0));
    if (at >= 0) plan.rooms.splice(at, 1);
  }
  const spaces: Space[] = [...plan.rooms.map((b, i) => ({ ...b, id: `room-${i + 1}`, hall: false })), ...plan.halls.map((b, i) => ({ ...b, id: `hall-${i + 1}`, hall: true }))];

  // ── Joining ── a tree over the spaces first, hallways before rooms, then covered hallways across the gaps the tree can't cross.
  const parent = new Map(spaces.map(s => [s.id, s.id])), find = (id: string): string => parent.get(id) === id ? id : find(parent.get(id)!);
  const connections: BuildingConnection[] = [], widths: Record<string, number> = {}, degree = new Map<string, number>();
  const connect = (a: Space, b: Space) => {
    const id = `${a.id}-${b.id}`, run = shared(a, b), open = a.hall && b.hall || mix && random.next() < 0.55;
    connections.push({ id, a: a.id, b: b.id, kind: open ? 'open' : 'door' });
    if (open) widths[id] = a.hall && b.hall ? run : random.next() < 0.6 ? 2 : Math.max(2, Math.min(5, run - 1));
    for (const s of [a, b]) degree.set(s.id, (degree.get(s.id) ?? 0) + 1);
    parent.set(find(a.id), find(b.id));
  };
  const weave = () => {
    const pairs: { a: Space; b: Space; order: number }[] = [];
    for (const [i, a] of spaces.entries()) for (const b of spaces.slice(i + 1)) if (shared(a, b) >= 3) pairs.push({ a, b, order: random.next() + (a.hall && b.hall ? 0 : a.hall || b.hall ? 1 : 1.6) });
    return pairs.sort((p, q) => p.order - q.order);
  };
  const pairs = weave(), spare = pairs.filter(({ a, b }) => { if (find(a.id) === find(b.id)) return true; connect(a, b); return false; });
  const taken = new Set(spaces.flatMap(s => cellsOf(s).map(cellKey))), courtyard = new Set(plan.courts.flatMap(c => cellsOf(c).map(cellKey)));
  let links = 0;
  const bridge = () => { // the shortest straight hallway joining two parts, each end on one space
    const found: { box: Box; a: Space; b: Space; order: number }[] = [];
    for (const [i, a] of spaces.entries()) for (const b of spaces.slice(i + 1)) {
      if (find(a.id) === find(b.id)) continue;
      for (const flat of [true, false]) {
        const [p, q] = flat ? [a, b] : [turn(a), turn(b)], [l, r] = p.x < q.x ? [p, q] : [q, p], length = r.x - l.x - l.w;
        if (length < 2 || length > 9) continue;
        for (let y = Math.max(l.y, r.y); y + HALL <= Math.min(l.y + l.h, r.y + r.h); y++) {
          const box = flat ? { x: l.x + l.w, y, w: length, h: HALL } : turn({ x: l.x + l.w, y, w: length, h: HALL });
          if (cellsOf(box).every(c => fill.has(c.x, c.y) && !taken.has(cellKey(c)) && !courtyard.has(cellKey(c)))) found.push({ box, a, b, order: length + random.next() * 3 });
        }
      }
    }
    const best = found.sort((p, q) => p.order - q.order)[0];
    if (!best) return false;
    const link: Space = { ...best.box, id: `link-${++links}`, hall: true };
    spaces.push(link); parent.set(link.id, link.id);
    for (const c of cellsOf(link)) taken.add(cellKey(c));
    connect(link, best.a); connect(link, best.b);
    return true;
  };
  // The mix leaves some sites loosely joined: one structure keeps to itself, across a yard.
  const groups = () => new Set(spaces.map(s => find(s.id))).size;
  if (mix) for (const id of new Set(spaces.map(s => find(s.id)))) { // a stray room or two is left out instead
    const own = spaces.filter(s => find(s.id) === id);
    if (own.length > 2) continue;
    for (const s of own) { spaces.splice(spaces.indexOf(s), 1); for (const c of cellsOf(s)) taken.delete(cellKey(c)); }
  }
  for (let i = connections.length - 1; i >= 0; i--) if (!spaces.some(s => s.id === connections[i]!.a)) connections.splice(i, 1);
  const apart = mix && random.next() < 0.4 ? 2 : 1;
  while (groups() > apart && bridge());
  // Extra doors make loops. Some rooms stay dead ends, which is where the nooks are.
  for (const { a, b } of spare) if (a.hall && b.hall || random.next() < (a.hall || b.hall ? 0.35 : 0.3)) connect(a, b);

  // ── Ways in ── a few, spread round the outside, at hallway ends where there are any; then doors onto a court, and windows.
  const free = (c: Cell) => !taken.has(cellKey(c)) && !courtyard.has(cellKey(c));
  const faces = spaces.flatMap(s => SIDES.map(([side, dx, dy]) => {
    const edge = cellsOf(s).filter(c => side === 'N' ? c.y === s.y : side === 'S' ? c.y === s.y + s.h - 1 : side === 'W' ? c.x === s.x : c.x === s.x + s.w - 1).map(c => ({ x: c.x + dx, y: c.y + dy }));
    return { s, side, x: s.x + s.w / 2 + dx * s.w / 2, y: s.y + s.h / 2 + dy * s.h / 2, street: edge.every(free), court: edge.every(c => courtyard.has(cellKey(c))) && edge.length >= 3 };
  }));
  const ways: typeof faces = [], wanted = mix ? 3 + Number(bay.length > 1) : 2 + sites.length, street = faces.filter(f => f.street && !f.s.id.startsWith('link'));
  while (ways.length < Math.max(wanted, groups())) {
    const reached = new Set(ways.map(v => find(v.s.id))), unmet = groups() > reached.size;
    const score = (f: typeof faces[number]) => (ways.length ? Math.min(...ways.map(v => Math.hypot(v.x - f.x, v.y - f.y))) : random.next() * 10) + (f.s.hall ? 12 : 0);
    const next = street.filter(f => !ways.includes(f) && (!unmet || !reached.has(find(f.s.id)))).map(f => ({ f, v: score(f) })).sort((p, q) => q.v - p.v)[0];
    if (!next) break;
    ways.push(next.f);
    connections.push({ id: `way-${ways.length}`, a: next.f.s.id, b: OUTSIDE, kind: 'door', side: next.f.side });
  }
  for (const f of faces) {
    if (f.court && (f.s.hall || random.next() < 0.45)) { connections.push({ id: `court-${f.s.id}-${f.side}`, a: f.s.id, b: OUTSIDE, kind: 'door', side: f.side }); degree.set(f.s.id, (degree.get(f.s.id) ?? 0) + 1); }
    else if (f.street && !f.s.hall && !ways.includes(f) && random.next() < 0.3) connections.push({ id: `window-${f.s.id}-${f.side}`, a: f.s.id, b: OUTSIDE, kind: 'window', side: f.side });
  }

  const design = { spaces: spaces.map(s => ({ id: s.id, area: { min: s.w * s.h, max: s.w * s.h }, outside: 'any' as const, tags: [s.hall ? 'hall' : 'room'] })), connections };
  const allocation = { footprint: spaces.flatMap(cellsOf), spaces: spaces.map(s => ({ id: s.id, cells: cellsOf(s) })) };
  const realize = () => realizeBuilding(design, allocation, { cellSize: size, thickness: 0.25, encloses: false, corners: 'horizontal', widths, decalTheme: 'compound', appearance: look(20 * size, 20 * size, brief.seed) });
  let realization = realize();
  if (mix && realization.misses.length) { // an opening too wide for its wall takes a doorway's width
    for (const miss of realization.misses) widths[miss.connectionId] = 2;
    realization = realize();
  }
  const split = splitBuilding(realization, allocation, { cellSize: size, roofed: spaces.map(s => s.id), groupId: reachableRoofGroups(realization, allocation, brief.id) });
  if (realization.issues.length || split.issues.length) throw new Error(`Compound sketch: ${[...realization.issues, ...split.issues].join(' ')}`);
  observe?.({ label: 'compound', origin: { x: 0, y: 0 }, cellSize: size, design, allocation, realization });
  const elements: RegionElement[] = split.pieces.map((piece, i) => ({ label: `compound-${piece.space}`, x: piece.origin.x, y: piece.origin.y,
    template: { ...piece.template, appearance: { ...piece.template.appearance, building: look(piece.template.w, piece.template.h, brief.seed + i) } } }));
  let furniture = 0, ambient = 0;
  const areas = split.pieces.map(p => rect(p.origin.x, p.origin.y, p.template.w, p.template.h));
  if (mix) {
    const clear = realization.openings.filter(o => o.kind !== 'window').map(o => { // the ground in front of each way through
      const at = (o.run.axis === 'h' ? o.run.x : o.run.y) + o.center - o.length / 2 - 0.2, along = o.length + 0.4, deep = 1.5;
      return o.run.axis === 'h' ? { x: at, y: o.run.y - deep, w: along, h: 2 * deep } : { x: o.run.x - deep, y: at, w: 2 * deep, h: along };
    });
    const inside = furnish(spaces, sites, clear, random, size), outside = dressOutskirts(brief, free, courtyard, clear, random);
    furniture = inside.length; ambient = outside.length;
    elements.push(...inside, ...outside);
    areas.push(...outside.map(e => rect(e.x, e.y, e.template.w, e.template.h))); // a room's area already covers its furniture
  }
  if (!createBuilderCanvas(brief).commit({ elements, areas })) throw new Error('Compound sketch left its fill.');

  const indoor = (point: { underRoof: boolean }) => point.underRoof, area = brief.cells.length;
  const loot = placeExplicitLoot(brief, elements, [
    { id: 'starred', table: 'general', labels: ['weapon', 'battery', 'consumable'], container: 'starred-case', spots: ['structure-centre', 'alcove', 'cover'], accepts: indoor, count: 1 },
    { id: 'case', table: 'general', labels: ['weapon'], container: 'gun-case', spots: ['structure-centre', 'alcove', 'cover'], accepts: indoor, count: areaLootCount(area, 450, 2, 4) },
    { id: 'supply', table: 'general', labels: ['consumable', 'battery'], spots: ['alcove', 'structure-centre', 'cover'], accepts: indoor, count: areaLootCount(area, 200, 2, 8) },
    { id: 'loose-ammo', table: 'starter', labels: ['ammo'], spots: ['alcove', 'structure-centre', 'cover'], accepts: indoor },
  ], { liveAccess: true });
  const roomList = spaces.filter(s => !s.hall);
  // Spaces no placed opening leads to from the street, taking the courts as one.
  const reached = new Set(['street']), placed = new Set(realization.openings.filter(o => o.kind !== 'window').map(o => o.connectionId));
  const ends = connections.filter(c => placed.has(c.id)).map(c => [c.a, c.b !== OUTSIDE ? c.b : c.id.startsWith('court') ? 'court' : 'street'] as const);
  for (let n = -1; n !== reached.size;) { n = reached.size; for (const [a, b] of ends) if (reached.has(a) || reached.has(b)) reached.add(a).add(b); }
  return builtRegion(brief, elements, loot, [], { rooms: roomList.length, compoundGates: ways.length, halls: spaces.length - roomList.length, courts: plan.courts.length,
    deadEnds: roomList.filter(s => (degree.get(s.id) ?? 0) + Number(ways.some(v => v.s === s)) === 1).length, buildingCells: allocation.footprint.length, missedOpenings: realization.misses.length,
    parts: groups(), structures: sites.length, sealed: spaces.filter(s => !reached.has(s.id)).length, furniture, ambient,
    shut: groups() - new Set(ways.map(v => find(v.s.id))).size, largestRoom: Math.max(...roomList.map(s => s.w * s.h)), doors: connections.filter(c => c.kind === 'door' && c.b !== OUTSIDE).length,
    openings: connections.filter(c => c.kind === 'open').length });
}
