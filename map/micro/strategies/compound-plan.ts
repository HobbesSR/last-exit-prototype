import { cellKey, type Cell } from '../../kernel/cell.ts';
import { createFillMask, createRegionMask, largestRectangle, rng, type RegionBrief, type RegionMask } from '../sdk.ts';

/*
 * Where a compound complex's rooms, hallways and courts go (#1835, 20.3.4 "Compound complex"). Pure cell geometry:
 * `compound-complex.ts` joins the spaces and builds them.
 */

export interface CellBox { x: number; y: number; w: number; h: number }
export type Random = ReturnType<typeof rng>;
export interface Plan { rooms: CellBox[]; halls: CellBox[]; courts: CellBox[] }
/** The longest a room grows before it is split, and how wide the hallways are. Each structure has its own. */
interface Scale { room: number; hall: number }

/** Cells kept clear between a building and the region's edge, so the portals join round it. */
const STREET = 2;
/** The shortest side a room is split to, and the shortest side of ground worth a structure. */
export const ROOM = 4;
const STRUCTURE = 12;

/** A cut that leaves at least `least` cells on both sides of a `gap`, as near `at` as it can. The caller checks that one exists. */
const cutAt = (at: number, long: number, least: number, gap = 0): number => Math.max(least, Math.min(long - gap - least, at));

export const cellsOf = (b: CellBox): Cell[] => Array.from({ length: b.w * b.h }, (_, i) => ({ x: b.x + i % b.w, y: b.y + Math.floor(i / b.w) }));
/** The same box with its axes swapped, so each arrangement is written once, for a long east to west box. */
export const turn = (b: CellBox): CellBox => ({ x: b.y, y: b.x, w: b.h, h: b.w });
/** The straight run two boxes share, in cells. */
export const shared = (a: CellBox, b: CellBox): number => a.x + a.w === b.x || b.x + b.w === a.x ? Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  : a.y + a.h === b.y || b.y + b.h === a.y ? Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) : 0;

/** The boxes a building may fill, largest first: fill cells `STREET` from the region's edge, and that far from each other. */
export function bays(brief: RegionBrief, least = STRUCTURE, limit = 4): CellBox[] {
  const owned = createRegionMask(brief), fill = createFillMask(brief), left = new Set<string>();
  for (const { x, y } of fill.cells) {
    let clear = true;
    for (let j = -STREET; j <= STREET && clear; j++) for (let i = -STREET; i <= STREET; i++) if (!owned.has(x + i, y + j)) { clear = false; break; }
    if (clear) left.add(`${x},${y}`);
  }
  const mask: RegionMask = { ...owned, has: (x, y) => left.has(`${x},${y}`) }, found: CellBox[] = [];
  for (let box = largestRectangle(mask, least); box && found.length < limit; box = largestRectangle(mask, least)) {
    const { x, y, w, h } = box;
    found.push({ x, y, w, h });
    for (const c of cellsOf({ x: x - STREET, y: y - STREET, w: w + 2 * STREET, h: h + 2 * STREET })) left.delete(cellKey(c));
  }
  return found;
}

/** Split a box into rooms no longer than `longest`, each side at least `ROOM` where the box allows it. */
function rooms(box: CellBox, random: Random, longest: number): CellBox[] {
  if (box.w < 1 || box.h < 1) return [];
  const flat = box.w >= box.h, long = Math.max(box.w, box.h);
  if (long < 2 * ROOM || long <= longest && random.next() < 0.8) return [box];
  const at = random.int(Math.max(ROOM, Math.floor(long * 0.3)), Math.min(long - ROOM, Math.ceil(long * 0.7)));
  const parts = flat ? [{ ...box, w: at }, { ...box, x: box.x + at, w: box.w - at }] : [{ ...box, h: at }, { ...box, y: box.y + at, h: box.h - at }];
  return parts.flatMap(part => rooms(part, random, longest));
}

const join = (...plans: Plan[]): Plan => ({ rooms: plans.flatMap(p => p.rooms), halls: plans.flatMap(p => p.halls), courts: plans.flatMap(p => p.courts) });
const turned = (p: Plan): Plan => ({ rooms: p.rooms.map(turn), halls: p.halls.map(turn), courts: p.courts.map(turn) });

/** A long hallway with a bend, rooms either side, and cross hallways where the box is deep. */
function corridors(box: CellBox, random: Random, scale: Scale): Plan {
  if (box.h > box.w) return turned(corridors(turn(box), random, scale));
  const { x, y, w, h } = box, bend = x + cutAt(random.int(Math.floor(w * 0.4), Math.floor(w * 0.6)) - 1, w, ROOM, scale.hall);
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

/** Where a passage meets a court, leaving room for a whole room or nothing on each side of it. One end of the court always does. */
function passageAt(random: Random, hall: number, from: number, length: number, low: number, span: number): number {
  const fits = Array.from({ length: length - hall + 1 }, (_, i) => from + i).filter(at => [at - low, low + span - at - hall].every(side => side === 0 || side >= ROOM));
  return fits[random.int(0, fits.length - 1)]!;
}

/** Rooms round a small closed court, with two passages from the street to it. A long box gets two courts and a shared middle wing. */
function courts(box: CellBox, random: Random, scale: Scale): Plan {
  if (box.h > box.w) return turned(courts(turn(box), random, scale));
  if (box.w >= box.h * 1.6 && box.w >= 2 * STRUCTURE) {
    const cut = cutAt(random.int(Math.floor(box.w * 0.45), Math.ceil(box.w * 0.55)), box.w, STRUCTURE);
    return join(courts({ ...box, w: cut }, random, scale), courts({ ...box, x: box.x + cut, w: box.w - cut }, random, scale));
  }
  const { x, y, w, h } = box, dx = Math.max(ROOM, Math.round(w * 0.31)), dy = Math.max(ROOM, Math.round(h * 0.31)), plan: Plan = { rooms: [], halls: [], courts: [{ x: x + dx, y: y + dy, w: w - 2 * dx, h: h - 2 * dy }] };
  const sides: CellBox[] = [{ x, y, w: w - dx, h: dy }, { x: x + w - dx, y, w: dx, h: h - dy }, { x: x + dx, y: y + h - dy, w: w - dx, h: dy }, { x, y: y + dy, w: dx, h: h - dy }];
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

/** One to `most` structures on a site, with yards between them. Ground too small to split holds one. */
export function structures(site: CellBox, random: Random, most: number): CellBox[] {
  if (site.h > site.w) return structures(turn(site), random, most).map(turn);
  const { x, y, w, h } = site, wide = w >= h * 1.6, count = Math.min(most, random.int(1, 3));
  if (count === 1) return [site];
  const gap = random.int(3, 5);
  if (w < 2 * STRUCTURE + gap) return [site];
  const cut = cutAt(random.int(Math.floor((w - gap) * 0.4), Math.ceil((w - gap) * 0.6)), w, STRUCTURE, gap);
  const left = { x, y, w: cut, h }, right = { x: x + cut + gap, y, w: w - cut - gap, h };
  const shrink = (b: CellBox): CellBox => { // a structure needn't reach the street on every side
    const less = Math.max(0, Math.min(random.int(0, 5), b.h - 13));
    return random.next() < 0.5 ? { ...b, h: b.h - less } : { ...b, y: b.y + less, h: b.h - less };
  };
  if (count === 2 || wide || h < 2 * STRUCTURE + gap) return [shrink(left), shrink(right)];
  const [whole, halved] = random.next() < 0.5 ? [left, right] : [right, left], at = cutAt(random.int(Math.floor((h - gap) * 0.45), Math.ceil((h - gap) * 0.55)), h, STRUCTURE, gap);
  return [shrink(whole), { ...halved, h: at }, { ...halved, y: y + at + gap, h: h - at - gap }];
}

/** One structure: mainly corridors or mainly courts. A long one may be a wing of each. */
export function planStructure(box: CellBox, random: Random): Plan {
  const scale = (): Scale => ({ room: [7, 8, 10, 12][random.int(0, 3)]!, hall: random.int(3, 5) });
  const one = (b: CellBox, type: number): Plan => {
    const own = scale();
    if (Math.min(b.w, b.h) < 15) own.hall = Math.min(own.hall, 4);
    return type ? courts(b, random, own) : corridors(b, random, own);
  };
  const main = Number(random.next() < 0.55), flat = box.w >= box.h, long = Math.max(box.w, box.h);
  if (long < 26 || random.next() < 0.35) return one(box, main);
  const cut = cutAt(random.int(Math.floor(long * 0.42), Math.ceil(long * 0.58)), long, STRUCTURE); // a wing of each
  return flat ? join(one({ ...box, w: cut }, main), one({ ...box, x: box.x + cut, w: box.w - cut }, 1 - main))
    : join(one({ ...box, h: cut }, main), one({ ...box, y: box.y + cut, h: box.h - cut }, 1 - main));
}
