import { cellKey, type Cell } from '../../kernel/cell.ts';
import {
  areaLootCount, builtRegion, createBuilderCanvas, createFillMask, createRegionMask, largestRectangle, OUTSIDE, placeExplicitLoot,
  reachableRoofGroups, realizeBuilding, rng, splitBuilding,
  type BuildingConnection, type BuildingObserver, type BuiltRegion, type RegionBrief, type RegionElement, type RegionMask, type Side,
} from '../sdk.ts';
import type { BuildingAppearance } from '../../../shared/types.ts';

/**
 * SKETCHES for the compound overhaul (#1835), behind `compoundLayout`. Three rough plans to choose between in the Region
 * Workshop. Nothing here is dressed, tuned or tested, and the plans not chosen are deleted.
 */
export const COMPOUND_SKETCHES = ['corridors', 'courts', 'linked'] as const;
export type CompoundSketch = typeof COMPOUND_SKETCHES[number];

interface Box { x: number; y: number; w: number; h: number }
interface Space extends Box { id: string; hall: boolean }
type Random = ReturnType<typeof rng>;

/** Cells kept clear between the building and the region's edge, so the portals join round it. */
const STREET = 2;
/** The smallest room side, the longest a room grows before it is split, and a hallway's width. */
const ROOM = 4, ROOM_MAX = 7, HALL = 3;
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
function rooms(box: Box, random: Random): Box[] {
  if (box.w < 1 || box.h < 1) return [];
  const flat = box.w >= box.h, long = Math.max(box.w, box.h);
  if (long < 2 * ROOM || long <= ROOM_MAX && random.next() < 0.8) return [box];
  const at = random.int(Math.max(ROOM, Math.floor(long * 0.3)), Math.min(long - ROOM, Math.ceil(long * 0.7)));
  const parts = flat ? [{ ...box, w: at }, { ...box, x: box.x + at, w: box.w - at }] : [{ ...box, h: at }, { ...box, y: box.y + at, h: box.h - at }];
  return parts.flatMap(part => rooms(part, random));
}

interface Plan { rooms: Box[]; halls: Box[]; courts: Box[] }
const join = (...plans: Plan[]): Plan => ({ rooms: plans.flatMap(p => p.rooms), halls: plans.flatMap(p => p.halls), courts: plans.flatMap(p => p.courts) });
const turned = (p: Plan): Plan => ({ rooms: p.rooms.map(turn), halls: p.halls.map(turn), courts: p.courts.map(turn) });

/** Plan A: one massed building. A long hallway with a bend, rooms two deep either side, and cross hallways where it is deep. */
function corridors(box: Box, random: Random): Plan {
  if (box.h > box.w) return turned(corridors(turn(box), random));
  const { x, y, w, h } = box, bend = x + random.int(Math.floor(w * 0.4), Math.floor(w * 0.6)) - 1;
  const low = y + Math.max(ROOM, Math.floor(h * 0.28)), high = y + h - HALL - Math.max(ROOM, Math.floor(h * 0.28));
  const [a, b] = random.next() < 0.5 ? [low, high] : [high, low], top = Math.min(a, b), bottom = Math.max(a, b) + HALL;
  const plan: Plan = { rooms: [], halls: [{ x, y: a, w: bend - x, h: HALL }, { x: bend, y: top, w: HALL, h: bottom - top }, { x: bend + HALL, y: b, w: x + w - bend - HALL, h: HALL }], courts: [] };
  // The ground above and below the bend becomes narrow stores.
  plan.rooms.push(...rooms({ x: bend, y, w: HALL, h: top - y }, random), ...rooms({ x: bend, y: bottom, w: HALL, h: y + h - bottom }, random));
  for (const [from, to, at] of [[x, bend, a], [bend + HALL, x + w, b]] as const) for (const strip of [{ x: from, y, w: to - from, h: at - y }, { x: from, y: at + HALL, w: to - from, h: y + h - at - HALL }]) {
    if (strip.h > 2 * ROOM_MAX - 2 && strip.w >= 2 * ROOM + HALL) { // deep: a cross hallway
      const cut = random.int(ROOM, strip.w - ROOM - HALL);
      plan.halls.push({ ...strip, x: strip.x + cut, w: HALL });
      plan.rooms.push(...rooms({ ...strip, w: cut }, random), ...rooms({ ...strip, x: strip.x + cut + HALL, w: strip.w - cut - HALL }, random));
    } else plan.rooms.push(...rooms(strip, random));
  }
  return plan;
}

/** Where a passage meets a court, leaving room for a whole room or nothing on each side of it. */
function passageAt(random: Random, from: number, length: number, low: number, span: number): number {
  const fits = Array.from({ length: length - HALL + 1 }, (_, i) => from + i).filter(at => at - low >= ROOM && low + span - at - HALL >= ROOM);
  return fits.length ? fits[random.int(0, fits.length - 1)]! : from;
}

/** Plan B: today's court kept, smaller, with rooms two deep around it; a long box gets two courts and a shared middle wing. */
function courts(box: Box, random: Random): Plan {
  if (box.h > box.w) return turned(courts(turn(box), random));
  if (box.w >= box.h * 1.6) {
    const cut = random.int(Math.floor(box.w * 0.45), Math.ceil(box.w * 0.55));
    return join(courts({ ...box, w: cut }, random), courts({ ...box, x: box.x + cut, w: box.w - cut }, random));
  }
  const { x, y, w, h } = box, dx = Math.max(ROOM, Math.round(w * 0.31)), dy = Math.max(ROOM, Math.round(h * 0.31)), plan: Plan = { rooms: [], halls: [], courts: [{ x: x + dx, y: y + dy, w: w - 2 * dx, h: h - 2 * dy }] };
  const sides: Box[] = [{ x, y, w: w - dx, h: dy }, { x: x + w - dx, y, w: dx, h: h - dy }, { x: x + dx, y: y + h - dy, w: w - dx, h: dy }, { x, y: y + dy, w: dx, h: h - dy }];
  const through = random.shuffle([0, 1, 2, 3]).slice(0, 2);
  for (const [i, side] of sides.entries()) {
    if (!through.includes(i)) { plan.rooms.push(...rooms(side, random)); continue; }
    const court = plan.courts[0]!; // a passage from the street to the court
    if (i % 2 === 0) {
      const at = passageAt(random, court.x, court.w, side.x, side.w);
      plan.halls.push({ ...side, x: at, w: HALL });
      plan.rooms.push(...rooms({ ...side, w: at - side.x }, random), ...rooms({ ...side, x: at + HALL, w: side.x + side.w - at - HALL }, random));
    } else {
      const at = passageAt(random, court.y, court.h, side.y, side.h);
      plan.halls.push({ ...side, y: at, h: HALL });
      plan.rooms.push(...rooms({ ...side, h: at - side.y }, random), ...rooms({ ...side, y: at + HALL, h: side.y + side.h - at - HALL }, random));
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

const PLANS: Readonly<Record<CompoundSketch, (box: Box, random: Random) => Plan>> = { corridors, courts, linked };

/** The straight run two boxes share, in cells. */
const shared = (a: Box, b: Box): number => a.x + a.w === b.x || b.x + b.w === a.x ? Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  : a.y + a.h === b.y || b.y + b.h === a.y ? Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) : 0;

export function compoundSketch(brief: RegionBrief): CompoundSketch | undefined {
  const value = brief.parameters?.compoundLayout;
  if (value === undefined || value === 'ring') return undefined;
  if (!COMPOUND_SKETCHES.includes(value as CompoundSketch)) throw new Error(`compoundLayout must be ring, ${COMPOUND_SKETCHES.join(', ')}, not ${JSON.stringify(value)}.`);
  return value as CompoundSketch;
}

export function buildCompoundSketch(brief: RegionBrief, sketch: CompoundSketch, look: (w: number, h: number, seed: number) => BuildingAppearance, observe?: BuildingObserver): BuiltRegion | undefined {
  const random = rng(brief.seed, `compound-sketch:${sketch}`), size = brief.cellSize, fill = createFillMask(brief), sites = bays(brief);
  if (!sites.length) return undefined;
  const plan = join(...sites.map(site => PLANS[sketch](site, random)));

  // An outer room or two left out breaks the outline into notches. A court never opens onto the street. The linked plan's yards already break it.
  const outer = (b: Box) => sites.some(s => Number(b.x === s.x) + Number(b.y === s.y) + Number(b.x + b.w === s.x + s.w) + Number(b.y + b.h === s.y + s.h) >= 1);
  if (sketch !== 'linked') for (let n = 0; n < sites.length * 2; n++) {
    const at = plan.rooms.findIndex((b, i) => i >= random.int(0, plan.rooms.length - 1) && outer(b) && b.w >= ROOM && b.h >= ROOM && !plan.courts.some(c => shared(b, c) > 0));
    if (at >= 0) plan.rooms.splice(at, 1);
  }
  const spaces: Space[] = [...plan.rooms.map((b, i) => ({ ...b, id: `room-${i + 1}`, hall: false })), ...plan.halls.map((b, i) => ({ ...b, id: `hall-${i + 1}`, hall: true }))];

  // ── Joining ── a tree over the spaces first, hallways before rooms, then covered hallways across the gaps the tree can't cross.
  const parent = new Map(spaces.map(s => [s.id, s.id])), find = (id: string): string => parent.get(id) === id ? id : find(parent.get(id)!);
  const connections: BuildingConnection[] = [], widths: Record<string, number> = {}, degree = new Map<string, number>();
  const connect = (a: Space, b: Space) => {
    const id = `${a.id}-${b.id}`, open = a.hall && b.hall;
    connections.push({ id, a: a.id, b: b.id, kind: open ? 'open' : 'door' });
    if (open) widths[id] = shared(a, b);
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
  while (bridge());
  // Extra doors make loops. Some rooms stay dead ends, which is where the nooks are.
  for (const { a, b } of spare) if (a.hall && b.hall || random.next() < (a.hall || b.hall ? 0.35 : 0.3)) connect(a, b);

  // ── Ways in ── a few, spread round the outside, at hallway ends where there are any; then doors onto a court, and windows.
  const free = (c: Cell) => !taken.has(cellKey(c)) && !courtyard.has(cellKey(c));
  const faces = spaces.flatMap(s => SIDES.map(([side, dx, dy]) => {
    const edge = cellsOf(s).filter(c => side === 'N' ? c.y === s.y : side === 'S' ? c.y === s.y + s.h - 1 : side === 'W' ? c.x === s.x : c.x === s.x + s.w - 1).map(c => ({ x: c.x + dx, y: c.y + dy }));
    return { s, side, x: s.x + s.w / 2 + dx * s.w / 2, y: s.y + s.h / 2 + dy * s.h / 2, street: edge.every(free), court: edge.every(c => courtyard.has(cellKey(c))) && edge.length >= 3 };
  }));
  const ways: typeof faces = [], wanted = 2 + sites.length, street = faces.filter(f => f.street && !f.s.id.startsWith('link'));
  while (ways.length < wanted) {
    const score = (f: typeof faces[number]) => (ways.length ? Math.min(...ways.map(v => Math.hypot(v.x - f.x, v.y - f.y))) : random.next() * 10) + (f.s.hall ? 12 : 0);
    const next = street.filter(f => !ways.includes(f)).map(f => ({ f, v: score(f) })).sort((p, q) => q.v - p.v)[0];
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
  const realization = realizeBuilding(design, allocation, { cellSize: size, thickness: 0.25, encloses: false, corners: 'horizontal', widths, decalTheme: 'compound', appearance: look(20 * size, 20 * size, brief.seed) });
  const split = splitBuilding(realization, allocation, { cellSize: size, roofed: spaces.map(s => s.id), groupId: reachableRoofGroups(realization, allocation, brief.id) });
  if (realization.issues.length || split.issues.length) throw new Error(`Compound sketch: ${[...realization.issues, ...split.issues].join(' ')}`);
  observe?.({ label: 'compound', origin: { x: 0, y: 0 }, cellSize: size, design, allocation, realization });
  const elements: RegionElement[] = split.pieces.map((piece, i) => ({ label: `compound-${piece.space}`, x: piece.origin.x, y: piece.origin.y,
    template: { ...piece.template, appearance: { ...piece.template.appearance, building: look(piece.template.w, piece.template.h, brief.seed + i) } } }));
  if (!createBuilderCanvas(brief).commit({ elements })) throw new Error('Compound sketch left its fill.');

  const indoor = (point: { underRoof: boolean }) => point.underRoof, area = brief.cells.length;
  const loot = placeExplicitLoot(brief, elements, [
    { id: 'starred', table: 'general', labels: ['weapon', 'battery', 'consumable'], container: 'starred-case', spots: ['structure-centre', 'alcove', 'cover'], accepts: indoor, count: 1 },
    { id: 'case', table: 'general', labels: ['weapon'], container: 'gun-case', spots: ['structure-centre', 'alcove', 'cover'], accepts: indoor, count: areaLootCount(area, 450, 2, 4) },
    { id: 'supply', table: 'general', labels: ['consumable', 'battery'], spots: ['alcove', 'structure-centre', 'cover'], accepts: indoor, count: areaLootCount(area, 200, 2, 8) },
    { id: 'loose-ammo', table: 'starter', labels: ['ammo'], spots: ['alcove', 'structure-centre', 'cover'], accepts: indoor },
  ], { liveAccess: true });
  const roomList = spaces.filter(s => !s.hall);
  return builtRegion(brief, elements, loot, [], { rooms: roomList.length, compoundGates: ways.length, halls: spaces.length - roomList.length, courts: plan.courts.length,
    deadEnds: roomList.filter(s => (degree.get(s.id) ?? 0) + Number(ways.some(v => v.s === s)) === 1).length, buildingCells: allocation.footprint.length, missedOpenings: realization.misses.length,
    parts: new Set(spaces.map(s => find(s.id))).size });
}
