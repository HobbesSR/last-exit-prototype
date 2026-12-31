import { moodLights, openingSpill, type MoodLight } from '../mood.ts';
import { hypot } from '../../../shared/math.ts';
import { rect } from '../../../shared/shape.ts';
import type { BuildingAppearance } from '../../../shared/types.ts';
import { cellKey, type Cell } from '../../kernel/cell.ts';
import {
  OUTSIDE, builtRegion, createBuilderCanvas, createFillMask, realizeBuilding, reachableRoofGroups, rng, splitBuilding, placeHazardSites,
  type BuildingConnection, type BuildingObserver, type BuiltRegion, type RegionBrief, type RegionElement, type Side,
} from '../sdk.ts';
import { JOBS, dressOutside, furnishRooms, lootFloor, openingGround, placeRoomLoot, type Room } from './compound-dressing.ts';
import { ROOM, bays, cellsOf, planStructure, shared, structures, turn, type CellBox, type Plan, type Random } from './compound-plan.ts';

/*
 * The compound complex (#1835, 54.2, 20.3.4 "Compound complex"): one to four large buildings of rooms, wide hallways and
 * closed courts, some joined by covered hallways, with a few ways in. `compound-plan.ts` lays the spaces out,
 * `compound-dressing.ts` furnishes them, and this file joins them, opens them to the street and builds them.
 */

const SIDES: readonly (readonly [Side, number, number])[] = [['N', 0, -1], ['E', 1, 0], ['S', 0, 1], ['W', -1, 0]];
/** A covered hallway between two structures: its width, and the gaps in cells it may cross. */
const LINK = { width: 3, min: 2, max: 9 };
/** The straight wall two spaces share, in cells, before an opening joins them. */
const JOIN = 3;
/** The largest outer room that may be left out, in cells. */
const NOTCH = 42;
/** How often each choice is made. */
const CHANCE = { apart: 0.4, openRoom: 0.55, doorway: 0.6, loopHall: 0.35, loopRoom: 0.3, courtDoor: 0.45, window: 0.3 };

/** Whether the brief takes the complex. A block's compound lots ask for the ring (54.2). */
export function complexAsked(brief: RegionBrief): boolean {
  const value = brief.parameters?.compoundLayout;
  if (value !== undefined && value !== 'ring' && value !== 'complex') throw new Error(`compoundLayout must be ring or complex, not ${JSON.stringify(value)}.`);
  return value !== 'ring';
}

/** The spaces of a complex and the openings between them. Two spaces are in one part when openings join them. */
class Spaces {
  readonly all: Room[];
  readonly connections: BuildingConnection[] = [];
  /** Opening widths in cells, by connection. A door keeps the usual width. */
  readonly widths: Record<string, number> = {};
  readonly taken: Set<string>;
  private readonly parent: Map<string, string>;

  constructor(plan: Plan) {
    this.all = [...plan.rooms.map((b, i) => ({ ...b, id: `room-${i + 1}`, hall: false })), ...plan.halls.map((b, i) => ({ ...b, id: `hall-${i + 1}`, hall: true }))];
    this.taken = new Set(this.all.flatMap(s => cellsOf(s).map(cellKey)));
    this.parent = new Map(this.all.map(s => [s.id, s.id]));
  }
  part(s: Room): string {
    let id = s.id;
    while (this.parent.get(id) !== id) id = this.parent.get(id)!;
    return id;
  }
  parts(): number { return new Set(this.all.map(s => this.part(s))).size; }
  add(s: Room): void {
    this.all.push(s); this.parent.set(s.id, s.id);
    for (const c of cellsOf(s)) this.taken.add(cellKey(c));
  }
  drop(s: Room): void {
    this.all.splice(this.all.indexOf(s), 1);
    for (const c of cellsOf(s)) this.taken.delete(cellKey(c));
    for (let i = this.connections.length - 1; i >= 0; i--) if (this.connections[i]!.a === s.id || this.connections[i]!.b === s.id) this.connections.splice(i, 1);
  }
  /** Two hallways run into each other. Anything else gets a door or an open doorway, some of them wide. */
  connect(a: Room, b: Room, random: Random): void {
    const id = `${a.id}-${b.id}`, run = shared(a, b), halls = a.hall && b.hall, open = halls || random.next() < CHANCE.openRoom;
    this.connections.push({ id, a: a.id, b: b.id, kind: open ? 'open' : 'door' });
    if (open) this.widths[id] = halls ? run : random.next() < CHANCE.doorway ? 2 : Math.max(2, Math.min(5, run - 1));
    this.parent.set(this.part(a), this.part(b));
  }
}

/**
 * Leave out an outer room or so per structure, which breaks its outline. One beside a court stays, or the court would open to
 * the street. So does one that is a neighbour's only way on, since a space nothing joins is left out too.
 */
function notch(plan: Plan, sites: readonly CellBox[], random: Random): void {
  const outer = (b: CellBox) => sites.some(s => b.x === s.x || b.y === s.y || b.x + b.w === s.x + s.w || b.y + b.h === s.y + s.h);
  const needed = (b: CellBox) => {
    const others = [...plan.rooms, ...plan.halls].filter(o => o !== b);
    return others.some(o => shared(o, b) >= JOIN && !others.some(q => q !== o && shared(o, q) >= JOIN));
  };
  for (let n = 0; n < sites.length; n++) {
    const may = plan.rooms.filter(b => b.w >= ROOM && b.h >= ROOM && b.w * b.h <= NOTCH && outer(b) && !plan.courts.some(c => shared(b, c) > 0) && !needed(b));
    if (may.length) plan.rooms.splice(plan.rooms.indexOf(may[random.int(0, may.length - 1)]!), 1);
  }
}

/** The shortest straight hallway that would join two parts, with each end on one space. */
function linkBetween(spaces: Spaces, clear: (c: Cell) => boolean, random: Random): { box: CellBox; a: Room; b: Room } | undefined {
  let best: { box: CellBox; a: Room; b: Room; order: number } | undefined;
  for (const [i, a] of spaces.all.entries()) for (const b of spaces.all.slice(i + 1)) {
    if (spaces.part(a) === spaces.part(b)) continue;
    for (const flat of [true, false]) {
      const [p, q] = flat ? [a, b] : [turn(a), turn(b)], [l, r] = p.x < q.x ? [p, q] : [q, p], x = l.x + l.w, w = r.x - x;
      if (w < LINK.min || w > LINK.max) continue;
      for (let y = Math.max(l.y, r.y); y + LINK.width <= Math.min(l.y + l.h, r.y + r.h); y++) {
        const box = flat ? { x, y, w, h: LINK.width } : turn({ x, y, w, h: LINK.width }), order = w + random.next() * 3;
        if ((!best || order < best.order) && cellsOf(box).every(clear)) best = { box, a, b, order };
      }
    }
  }
  return best;
}

/** Join the spaces: hallways first, then rooms, then covered hallways between structures, then a few extra ways round. */
function joinSpaces(spaces: Spaces, courts: readonly CellBox[], clear: (c: Cell) => boolean, random: Random): void {
  const pairs = spaces.all.flatMap((a, i) => spaces.all.slice(i + 1).filter(b => shared(a, b) >= JOIN)
    .map(b => ({ a, b, order: random.next() + (a.hall && b.hall ? 0 : a.hall || b.hall ? 1 : 1.6) }))).sort((p, q) => p.order - q.order);
  const spare = pairs.filter(({ a, b }) => {
    if (spaces.part(a) === spaces.part(b)) return true;
    spaces.connect(a, b, random);
    return false;
  });
  // A room or two that nothing joined is left out, unless a court would open to the street without it.
  for (const part of new Set(spaces.all.map(s => spaces.part(s)))) {
    const own = spaces.all.filter(s => spaces.part(s) === part);
    if (own.length <= 2 && own.length < spaces.all.length && !own.some(s => courts.some(c => shared(s, c) > 0))) for (const s of own) spaces.drop(s);
  }
  // Some complexes keep one structure to itself, across a yard.
  const most = random.next() < CHANCE.apart ? 2 : 1;
  for (let n = 1; spaces.parts() > most; n++) {
    const link = linkBetween(spaces, clear, random);
    if (!link) break;
    const hall: Room = { ...link.box, id: `link-${n}`, hall: true };
    spaces.add(hall);
    spaces.connect(hall, link.a, random); spaces.connect(hall, link.b, random);
  }
  // Rooms with no second opening are the nooks.
  for (const { a, b } of spare) if (spaces.all.includes(a) && spaces.all.includes(b)
    && (a.hall && b.hall || random.next() < (a.hall || b.hall ? CHANCE.loopHall : CHANCE.loopRoom))) spaces.connect(a, b, random);
}

/** Yards that buildings and covered hallways close off from the region's edge, so they need doors as courts do. */
function closedYards(brief: RegionBrief, street: (c: Cell) => boolean): Cell[][] {
  const left = new Map(brief.cells.filter(street).map(c => [cellKey(c), c])), owned = new Set(brief.cells.map(cellKey)), yards: Cell[][] = [];
  for (const [key, start] of left) {
    left.delete(key);
    const yard = [start];
    let edge = false;
    for (const { x, y } of yard) for (const [, dx, dy] of SIDES) {
      const next = cellKey({ x: x + dx, y: y + dy }), cell = left.get(next);
      if (!owned.has(next)) edge = true;
      if (cell) { left.delete(next); yard.push(cell); }
    }
    if (!edge) yards.push(yard);
  }
  return yards;
}

/** Openings to the outside: `wanted` ways in from the street, spread out and at hallway ends first, then court doors, at least one to each of `yards`, and windows. */
function openOutside(spaces: Spaces, wanted: number, street: (c: Cell) => boolean, court: (c: Cell) => boolean, yards: readonly Cell[][], random: Random): number {
  const faces = spaces.all.flatMap(s => SIDES.map(([side, dx, dy]) => {
    const edge = dx ? cellsOf({ x: dx > 0 ? s.x + s.w : s.x - 1, y: s.y, w: 1, h: s.h }) : cellsOf({ x: s.x, y: dy > 0 ? s.y + s.h : s.y - 1, w: s.w, h: 1 });
    return { s, side, edge, x: s.x + s.w * (1 + dx) / 2, y: s.y + s.h * (1 + dy) / 2, street: edge.length >= JOIN && edge.every(street), court: edge.length >= JOIN && edge.every(court) };
  }));
  type Face = typeof faces[number];
  const ways: Face[] = [], outward = faces.filter(f => f.street && !f.s.id.startsWith('link'));
  while (ways.length < Math.max(wanted, spaces.parts())) {
    const met = new Set(ways.map(w => spaces.part(w.s))), unmet = spaces.parts() > met.size; // every part gets a way in
    let next: Face | undefined, best = -Infinity;
    for (const f of outward) {
      if (ways.includes(f) || unmet && met.has(spaces.part(f.s))) continue;
      const score = (ways.length ? Math.min(...ways.map(w => hypot(w.x - f.x, w.y - f.y))) : random.next() * 10) + (f.s.hall ? 12 : 0);
      if (score > best) { best = score; next = f; }
    }
    if (!next) break;
    ways.push(next);
    spaces.connections.push({ id: `way-${ways.length}`, a: next.s.id, b: OUTSIDE, kind: 'door', side: next.side });
  }
  const kept = new Set<Face>();
  for (const yard of yards) {
    const cells = new Set(yard.map(cellKey)), onto = faces.filter(f => f.edge.length >= 2 && f.edge.every(c => cells.has(cellKey(c))));
    const widest = onto.sort((a, b) => Number(b.s.hall) - Number(a.s.hall) || b.edge.length - a.edge.length)[0];
    if (widest) kept.add(widest);
  }
  for (const f of faces) {
    if (kept.has(f) || f.court && (f.s.hall || random.next() < CHANCE.courtDoor)) spaces.connections.push({ id: `court-${f.s.id}-${f.side}`, a: f.s.id, b: OUTSIDE, kind: 'door', side: f.side });
    else if (f.street && !f.s.hall && !ways.includes(f) && random.next() < CHANCE.window) spaces.connections.push({ id: `window-${f.s.id}-${f.side}`, a: f.s.id, b: OUTSIDE, kind: 'window', side: f.side });
  }
  return ways.length;
}

/** Openings between the street and each space it can be reached from, taking the courts as one space. */
export function depths(connections: readonly BuildingConnection[], built: ReadonlySet<string>): Map<string, number> {
  const depth = new Map([['street', 0]]), ends = connections.filter(c => built.has(c.id)).map(c => [c.a, c.b !== OUTSIDE ? c.b : c.id.startsWith('court') ? 'court' : 'street'] as const);
  for (let d = 0, last = 0; last !== depth.size; d++) {
    last = depth.size;
    for (const [a, b] of ends) for (const [from, to] of [[a, b], [b, a]] as const) if (depth.get(from) === d && !depth.has(to)) depth.set(to, d + 1);
  }
  return depth;
}

/** Build the complex, or nothing where no ground is wide enough for a structure. `look` paints a building of a size. */
export function buildCompoundComplex(brief: RegionBrief, look: (w: number, h: number, seed: number) => BuildingAppearance, observe?: BuildingObserver): BuiltRegion | undefined {
  const random = rng(brief.seed, 'compound-complex'), size = brief.cellSize, fill = createFillMask(brief), ground = bays(brief);
  if (!ground.length) return undefined;
  const sites = ground.flatMap(site => structures(site, random, ground.length > 1 ? 2 : 3)), plans = sites.map(site => planStructure(site, random));
  const plan: Plan = { rooms: plans.flatMap(p => p.rooms), halls: plans.flatMap(p => p.halls), courts: plans.flatMap(p => p.courts) };
  notch(plan, sites, random);
  const spaces = new Spaces(plan), courtyard = new Set(plan.courts.flatMap(c => cellsOf(c).map(cellKey)));
  const court = (c: Cell) => courtyard.has(cellKey(c)), street = (c: Cell) => !spaces.taken.has(cellKey(c)) && !court(c);
  joinSpaces(spaces, plan.courts, c => fill.has(c.x, c.y) && street(c), random);
  const yards = closedYards(brief, street);
  for (const c of yards.flat()) courtyard.add(cellKey(c));
  const ways = openOutside(spaces, ground.length > 1 ? 4 : 3, street, court, yards, random);

  const { all, connections, widths } = spaces;
  const design = { spaces: all.map(s => ({ id: s.id, area: { min: s.w * s.h, max: s.w * s.h }, outside: 'any' as const, tags: [s.hall ? 'hall' : 'room'] })), connections };
  const allocation = { footprint: all.flatMap(cellsOf), spaces: all.map(s => ({ id: s.id, cells: cellsOf(s) })) };
  const realize = () => realizeBuilding(design, allocation, { cellSize: size, thickness: 0.25, encloses: false, corners: 'horizontal', widths, decalTheme: 'compound', appearance: look(20 * size, 20 * size, brief.seed) });
  let realization = realize();
  if (realization.misses.length) { // an opening too wide for its wall takes a doorway's width
    for (const miss of realization.misses) widths[miss.connectionId] = 2;
    realization = realize();
  }
  const split = splitBuilding(realization, allocation, { cellSize: size, roofed: all.map(s => s.id), groupId: reachableRoofGroups(realization, allocation, brief.id) });
  if (realization.issues.length || split.issues.length) throw new Error(`Compound complex: ${[...realization.issues, ...split.issues].join(' ')}`);
  observe?.({ label: 'compound', origin: { x: 0, y: 0 }, cellSize: size, design, allocation, realization });
  const building: RegionElement[] = split.pieces.map((piece, i) => ({ label: `compound-${piece.space}`, x: piece.origin.x, y: piece.origin.y,
    template: { ...piece.template, appearance: { ...piece.template.appearance, building: look(piece.template.w, piece.template.h, brief.seed + i) } } }));

  const passable = realization.openings.filter(o => o.kind !== 'window'), kept = openingGround(passable);
  // Loot takes its spots in the bare rooms, and the furniture keeps clear of them.
  const depth = depths(connections, new Set(passable.map(o => o.connectionId))), rooms = all.filter(s => !s.hall);
  const loot = placeRoomLoot(brief, building, all, depth, kept);
  const jobs = sites.map(() => JOBS[random.int(0, JOBS.length - 1)]!);
  const furniture = furnishRooms(all, room => jobs[sites.findIndex(b => room.x >= b.x && room.y >= b.y && room.x < b.x + b.w && room.y < b.y + b.h)], [...kept, ...loot.map(site => lootFloor(site, size))], random, size);
  const outside = dressOutside(brief, (x, y) => fill.has(x, y) && !spaces.taken.has(`${x},${y}`), kept, random);
  const elements = [...building, ...furniture, ...outside];
  // A room's area already covers its furniture.
  const areas = [...building, ...outside].map(e => rect(e.x, e.y, e.template.w, e.template.h));
  if (!createBuilderCanvas(brief).commit({ elements, areas })) throw new Error('Compound complex left its fill.');

  // Cold floodlit courts inside dark blocks, violet light down the hallways, and a spill of it out of each way in.
  const lit = moodLights(brief, () => [
    ...plan.courts.map((shape): MoodLight => ({ shape, tint: 'signalCyan', intensity: 0.35, brightness: 1.3, edge: 0 })),
    ...all.filter(s => s.hall).map((shape): MoodLight => ({ shape: { x: shape.x, y: shape.y, w: shape.w, h: shape.h }, tint: 'ultraviolet', intensity: 0.42, edge: 0, indoor: true })),
    ...realization.openings.filter(o => o.connectionId.startsWith('way')).map((o): MoodLight => ({ shape: openingSpill(o, all.find(s => s.id === o.a || s.id === o.b)!, 2.5), tint: 'ultraviolet', intensity: 0.4, brightness: 1.6, edge: 0.4 })),
  ]);
  const result = builtRegion(brief, [...elements, ...lit], loot, [], { rooms: rooms.length, halls: all.length - rooms.length, courts: plan.courts.length + yards.length, buildings: sites.length, parts: spaces.parts(),
    compoundGates: ways, sealed: all.filter(s => !depth.has(s.id)).length, missedOpenings: realization.misses.length, largestRoom: Math.max(...rooms.map(s => s.w * s.h)),
    furniture: furniture.length, outside: outside.length });
  return placeHazardSites(result, () => ({ anchors: sites.map(box => ({ box, kinds: ['turret', 'flame'] })) }));
}
