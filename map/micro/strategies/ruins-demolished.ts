import { searchLoot, ruinSearch, searchRooms } from './search-loot.ts';
import { cos, hypot, sin } from '../../../shared/math.ts';
import { bounds, circle, rect } from '../../../shared/shape.ts';
import type { Shape } from '../../../shared/shape.ts';
import type { ElementPart } from '../../../shared/map/element.ts';
import type { BuildingAppearance, ObstacleAppearance } from '../../../shared/types.ts';
import { cellKey, type Cell } from '../../kernel/cell.ts';
import { containerFootprint, type LootContainerKind, type QuarterTurn } from '../../kernel/contract.ts';
import {
  OUTSIDE, areaLootCount, builtRegion, commitPerimeterWalls, createLootField, createRegionMask, elementShapes, liveCord, lowPile, perimeterWalls,
  pileHull, portalApproaches, realizeBuilding, rng, shapesOverlap, skinPiles, splitBuilding, validatePortalReach,
  type BuildingConnection, type BuildingObserver, type BuiltRegion, type LootPlacementRequest, type RegionBrief, type RegionElement, type Side,
} from '../sdk.ts';
import { hunterClearance } from '../portals.ts';
import { deriveContiguousRoofs } from '../building/realize.ts';
import { salvageAt } from '../placeables/salvage.ts';
import { lootFloor, type Room } from './compound-dressing.ts';
import { bays, cellsOf, shared, type CellBox, type Random } from './compound-plan.ts';

/*
 * Ruins as demolished buildings (#1830, 54.1, 20.3.3 "Demolished buildings"). Whole buildings are planned first: rooms, doorways,
 * windows and roofs. Then each takes a state, and a collapse eats into it from one side.
 */

/** How much of a building is left. `standing` keeps its roof, `partial` lost some of it, and a `shell` lost it all. */
export type RuinState = 'standing' | 'partial' | 'shell';
/** The shortest side of a room, the longest before it is split, and the shortest side of a building, in cells. */
const ROOM = 4, LONGEST = 7, BUILDING = 7;
/** The narrowest ground worth a building: one room deep. */
const NARROWEST = 6;
/** Clear cells between two buildings. */
const LANE = 3;
/** The straight wall two rooms share, in cells, before an opening joins them. */
const JOIN = 3;
/** A gap a contestant fits through and a hunter doesn't, in cells (#1967). */
const SQUEEZE = 0.625;
const WALL = 0.25;
const SIDES: readonly (readonly [Side, number, number])[] = [['N', 0, -1], ['E', 1, 0], ['S', 0, 1], ['W', -1, 0]];

const OPPOSITE = { N: 'S', E: 'W', S: 'N', W: 'E' } as const;
const LEAF: ObstacleAppearance = { material: 'fadedMint', wear: 'weathered' };
/** Damaged masonry. Its fallen stone is drawn to match. */
const STANDING: ObstacleAppearance = { material: 'dirtyCream', wear: 'weathered' };

/** Whether the brief asks for demolished buildings. They are off by default. */
export function demolishedAsked(brief: RegionBrief): boolean {
  const value = brief.parameters?.ruinsLayout;
  if (value !== undefined && value !== 'shells' && value !== 'demolished') throw new Error(`ruinsLayout must be shells or demolished, not ${JSON.stringify(value)}.`);
  return value === 'demolished';
}

/** Split ground into buildings with lanes between them. */
function plots(box: CellBox, random: Random): CellBox[] {
  const flat = box.w >= box.h, long = Math.max(box.w, box.h), least = 2 * BUILDING + LANE;
  if (long < least || long <= 14 && random.next() < 0.7) return [box];
  const cut = random.int(Math.max(BUILDING, Math.floor(long * 0.38)), Math.min(long - LANE - BUILDING, Math.ceil(long * 0.62) - LANE));
  const [a, b] = flat ? [{ ...box, w: cut }, { ...box, x: box.x + cut + LANE, w: box.w - cut - LANE }]
    : [{ ...box, h: cut }, { ...box, y: box.y + cut + LANE, h: box.h - cut - LANE }];
  return [...plots(a, random), ...plots(b, random)];
}

function rooms(box: CellBox, random: Random): CellBox[] {
  const flat = box.w >= box.h, long = Math.max(box.w, box.h);
  if (long < 2 * ROOM || long <= LONGEST && random.next() < 0.6) return [box];
  const at = random.int(Math.max(ROOM, Math.floor(long * 0.35)), Math.min(long - ROOM, Math.ceil(long * 0.65)));
  return (flat ? [{ ...box, w: at }, { ...box, x: box.x + at, w: box.w - at }] : [{ ...box, h: at }, { ...box, y: box.y + at, h: box.h - at }]).flatMap(b => rooms(b, random));
}

/** Points to a cell along each axis: close enough that a hunter's way through a one-cell gap is never missed. */
const FINE = 6;
/** Where a hunter's body stands clear. A piece is kept only while all of it stays in one part. */
class Ground {
  private readonly step: number; private readonly w: number; private readonly h: number; private readonly open: Uint8Array;
  private readonly r: number; private readonly x0: number; private readonly y0: number; private total = 0;
  constructor(brief: RegionBrief, solid: readonly Shape[]) {
    const xs = brief.cells.map(c => c.x), ys = brief.cells.map(c => c.y);
    this.step = brief.cellSize / FINE; this.r = hunterClearance(brief.cellSize);
    this.x0 = Math.min(...xs); this.y0 = Math.min(...ys);
    this.w = (Math.max(...xs) - this.x0 + 1) * FINE; this.h = (Math.max(...ys) - this.y0 + 1) * FINE;
    this.open = new Uint8Array(this.w * this.h);
    for (const c of brief.cells) for (let j = 0; j < FINE; j++) for (let i = 0; i < FINE; i++) this.open[((c.y - this.y0) * FINE + j) * this.w + (c.x - this.x0) * FINE + i] = 1;
    for (const s of solid) for (const k of this.under(s)) this.open[k] = 0;
    this.settle();
  }
  private under(s: Shape): number[] {
    const b = bounds(s), { step, r } = this, out: number[] = [], ox = this.x0 * step * FINE, oy = this.y0 * step * FINE;
    for (let j = Math.max(0, Math.floor((b.y - oy - r) / step) - 1); j <= Math.min(this.h - 1, Math.ceil((b.y - oy + b.h + r) / step)); j++)
      for (let i = Math.max(0, Math.floor((b.x - ox - r) / step) - 1); i <= Math.min(this.w - 1, Math.ceil((b.x - ox + b.w + r) / step)); i++)
        if (this.open[j * this.w + i] && shapesOverlap(s, circle(ox + (i + 0.5) * step, oy + (j + 0.5) * step, r))) out.push(j * this.w + i);
    return out;
  }
  /** Points in the largest connected part. */
  private largest(): { size: number; seen: Uint8Array; id: number } {
    const seen = new Uint8Array(this.open.length);
    let best = { size: 0, seen, id: 0 }, id = 0;
    for (let start = 0; start < seen.length; start++) {
      if (!this.open[start] || seen[start]) continue;
      id = Math.min(255, id + 1); seen[start] = id;
      const queue = [start];
      for (const k of queue) for (const n of [k % this.w ? k - 1 : -1, (k + 1) % this.w ? k + 1 : -1, k - this.w, k + this.w])
        if (n >= 0 && n < seen.length && this.open[n] && !seen[n]) { seen[n] = id; queue.push(n); }
      if (queue.length > best.size) best = { size: queue.length, seen, id };
    }
    return best;
  }
  private settle(): void { const { size, seen, id } = this.largest(); for (let k = 0; k < seen.length; k++) if (seen[k] !== id) this.open[k] = 0; this.total = size; }
  /** Whether the points round newly closed ground still meet nearby, which settles most pieces without a search of the whole region. */
  private joined(closed: ReadonlySet<number>): boolean {
    const { w, h, open } = this, near = (k: number) => [k % w ? k - 1 : -1, (k + 1) % w ? k + 1 : -1, k - w, k + w].filter(n => n >= 0 && n < w * h);
    let x0 = w, y0 = h, x1 = 0, y1 = 0;
    for (const k of closed) { x0 = Math.min(x0, k % w); x1 = Math.max(x1, k % w); y0 = Math.min(y0, Math.floor(k / w)); y1 = Math.max(y1, Math.floor(k / w)); }
    const rim = new Set([...closed].flatMap(near).filter(n => open[n])), [start] = rim;
    if (start === undefined) return true;
    const seen = new Set([start]);
    for (const k of seen) for (const n of near(k)) if (open[n] && n % w >= x0 - 2 * FINE && n % w <= x1 + 2 * FINE && n >= (y0 - 2 * FINE) * w && n < (y1 + 2 * FINE + 1) * w) seen.add(n);
    return [...rim].every(k => seen.has(k));
  }
  /** Close the ground under a piece, and say whether what is left stays in one part, loses a corner, or is cut in two. */
  private close(own: ReadonlySet<number>): 'whole' | 'corner' | 'cut' {
    for (const k of own) this.open[k] = 0;
    return this.joined(own) ? 'whole' : this.largest().size >= this.total - own.size - 2 ? 'corner' : 'cut';
  }
  private below(shapes: readonly Shape[]): Set<number> { return new Set(shapes.flatMap(s => this.under(s))); }
  /** Whether a piece could stand here without cutting off more than a corner. */
  fits(shapes: readonly Shape[]): boolean {
    const own = this.below(shapes), left = this.close(own);
    for (const k of own) this.open[k] = 1;
    return left !== 'cut';
  }
  /** Stand a piece, or refuse it where it doesn't fit. */
  take(shapes: readonly Shape[]): boolean {
    const own = this.below(shapes), left = this.close(own);
    if (left === 'cut') { for (const k of own) this.open[k] = 1; return false; }
    if (left === 'whole') this.total -= own.size; else this.settle();
    return true;
  }
  reaches(b: CellBox): boolean {
    for (let y = (b.y - this.y0) * FINE; y < (b.y + b.h - this.y0) * FINE; y++) for (let x = (b.x - this.x0) * FINE; x < (b.x + b.w - this.x0) * FINE; x++) if (this.open[y * this.w + x]) return true;
    return false;
  }
}

/** One building with its collapse: how far each place is into it. Below 1 the roof is gone, and most of the wall with it. */
interface Site { box: CellBox; rooms: Room[]; state: RuinState; into: (x: number, y: number) => number; lost: Set<string> }

function collapseOf(box: CellBox, state: RuinState, random: Random): Pick<Site, 'into' | 'lost'> {
  if (state === 'standing') return { into: () => 9, lost: new Set() };
  // From a corner, or from a stretch of one side.
  const corner = random.next() < 0.6, side = random.next() < 0.5, east = random.next() < 0.5, south = random.next() < 0.5, along = 0.3 + 0.4 * random.next();
  const cx = box.x + box.w * (corner || side ? Number(east) : along), cy = box.y + box.h * (corner || !side ? Number(south) : along);
  const share = 0.3 + 0.15 * random.next(), rough = cellsOf(box).map(c => ({ c, d: hypot(c.x + 0.5 - cx, c.y + 0.5 - cy) + random.next() * 1.2 })).sort((a, b) => a.d - b.d);
  const reach = rough[Math.floor(rough.length * share)]!.d;
  return { into: (x, y) => hypot(x - cx, y - cy) / reach, lost: new Set(rough.filter(r => state === 'shell' || r.d < reach).map(r => cellKey(r.c))) };
}

export function buildDemolishedRuins(brief: RegionBrief, look: (w: number, h: number, seed: number) => BuildingAppearance, observe?: BuildingObserver): BuiltRegion | undefined {
  const random = rng(brief.seed, 'ruins-demolished'), size = brief.cellSize, ground = bays(brief, NARROWEST);
  if (!ground.length) return undefined;
  const boxes = ground.flatMap(g => plots(g, random)).map(b => { // fronts don't line up
    const dw = random.int(0, Math.max(0, Math.min(2, b.w - BUILDING))), dh = random.int(0, Math.max(0, Math.min(2, b.h - BUILDING)));
    return { x: b.x + random.int(0, dw), y: b.y + random.int(0, dh), w: b.w - dw, h: b.h - dh };
  });
  // The first is always half fallen, so a small site shows what it is. After that every state turns up.
  const states = ['partial' as const, ...random.shuffle<RuinState>(['standing', 'shell', 'partial'])];
  const sites: Site[] = random.shuffle(boxes).map((box, n) => {
    const state = states[n % states.length]!;
    return { box, state, rooms: rooms(box, random).map((r, i) => ({ ...r, id: `b${n + 1}-room-${i + 1}`, hall: false })), ...collapseOf(box, state, random) };
  });

  const elements: RegionElement[] = [], kept: CellBox[] = [], spill: { site: Site; x: number; y: number; flat: boolean }[] = [];
  const search = searchLoot(brief), isolatedRoofs: Shape[] = [];
  const spread = search || brief.parameters?.districtLayout === 'irregular';
  const counts = { doors: 0, brokenDoors: 0, emptyDoorways: 0, squeezes: 0, standing: 0, partial: 0, shell: 0 };
  for (const [n, site] of sites.entries()) {
    counts[site.state]++;
    const { rooms: all, into, lost, state } = site, connections: BuildingConnection[] = [], widths: Record<string, number> = {}, loops = new Set<string>();
    const part = new Map(all.map(r => [r.id, r.id])), partOf = (id: string): string => part.get(id) === id ? id : partOf(part.get(id)!);
    for (const { a, b } of all.flatMap((a, i) => all.slice(i + 1).filter(b => shared(a, b) >= JOIN).map(b => ({ a, b, order: random.next() }))).sort((p, q) => p.order - q.order)) {
      const id = `${a.id}/${b.id}`, loop = partOf(a.id) === partOf(b.id);
      if (loop && random.next() > 0.45) continue;
      if (loop) loops.add(id); else part.set(partOf(a.id), partOf(b.id));
      const wide = !loop && random.next() < 0.25;
      connections.push({ id, a: a.id, b: b.id, kind: wide ? 'open' : 'door' });
      if (wide) widths[id] = Math.max(2, Math.min(3, shared(a, b) - 1));
    }
    // Two ways in on different sides, away from the collapse, which is a way in itself.
    const { box } = site, faces = all.flatMap(r => SIDES.filter(([s]) => s === 'N' ? r.y === box.y : s === 'S' ? r.y + r.h === box.y + box.h : s === 'W' ? r.x === box.x : r.x + r.w === box.x + box.w)
      .map(([side, dx, dy]) => ({ r, side, depth: into(r.x + r.w * (1 + dx) / 2, r.y + r.h * (1 + dy) / 2), order: random.next() })));
    const ways = faces.filter(f => f.depth > 1).sort((p, q) => p.order - q.order).slice(0, 1);
    const second = faces.filter(f => f.depth > 1 && f.r !== ways[0]?.r && f.side !== ways[0]?.side).sort((p, q) => p.order - q.order)[0];
    if (second && all.length > 2) ways.push(second);
    if (!ways.length) ways.push(faces[0]!);
    for (const f of faces) {
      if (ways.includes(f)) connections.push({ id: `way-${f.r.id}-${f.side}`, a: f.r.id, b: OUTSIDE, kind: 'door', side: f.side });
      else if (random.next() < 0.45) connections.push({ id: `window-${f.r.id}-${f.side}`, a: f.r.id, b: OUTSIDE, kind: 'window', side: f.side });
    }
    const design = { spaces: all.map(r => ({ id: r.id, area: { min: r.w * r.h, max: r.w * r.h }, outside: 'any' as const, tags: ['room'] })), connections };
    const allocation = { footprint: all.flatMap(cellsOf), spaces: all.map(r => ({ id: r.id, cells: cellsOf(r) })) };
    const seed = brief.seed + n * 101, paint = look(box.w * size, box.h * size, seed);
    const realization = realizeBuilding(design, allocation, { cellSize: size, thickness: WALL, encloses: false, corners: 'horizontal', widths, decalTheme: 'compound', appearance: paint });
    const group = `${brief.id}-ruin-${n + 1}`, split = splitBuilding(realization, allocation, { cellSize: size, roofed: all.map(r => r.id), groupId: group });
    if (realization.issues.length || split.issues.length) throw new Error(`Ruins: ${[...realization.issues, ...split.issues].join(' ')}`);
    observe?.({ label: `ruins-${n + 1}`, origin: { x: 0, y: 0 }, cellSize: size, design, allocation, realization });
    for (const { run, center, length, kind } of realization.openings) { // a window only needs its view
      const at = (run.axis === 'h' ? run.x : run.y) + center - length / 2 - 0.2, along = length + 0.4, deep = kind === 'window' ? 0.6 : 1.3;
      kept.push(run.axis === 'h' ? { x: at, y: run.y - deep, w: along, h: 2 * deep } : { x: run.x - deep, y: at, w: 2 * deep, h: along });
    }

    // Openings between each room and the street, by the ordinary ways, for choosing where a squeeze pays.
    const hops = (from: string): Map<string, number> => {
      const seen = new Map([[from, 0]]), queue = [from];
      const ends: [string, string][] = connections.filter(c => c.kind !== 'window' && !loops.has(c.id)).map(c => [c.a, c.b]);
      for (const r of all) if (into(r.x + r.w / 2, r.y + r.h / 2) < 0.9) ends.push([r.id, OUTSIDE]);
      for (const at of queue) for (const [a, b] of ends) for (const [p, q] of [[a, b], [b, a]] as const) if (p === at && !seen.has(q)) { seen.set(q, seen.get(at)! + 1); queue.push(q); }
      return seen;
    };
    const signed = [...all].sort((a, b) => b.w * b.h - a.w * a.h).find(r => cellsOf(r).every(c => !lost.has(cellKey(c))))?.id;
    const removed: (CellBox & { flat: boolean })[] = [], pieces: { element: RegionElement; room: Room }[] = [];
    const walls: { element: RegionElement; index: number; room: string; far: string; x: number; y: number; long: number; flat: boolean }[] = [];
    for (const piece of split.pieces) {
      const room = all.find(r => r.id === piece.space)!, parts: ElementPart[] = [], ox = piece.origin.x, oy = piece.origin.y;
      const add = (part: ElementPart) => { parts.push(part); };
      const element: RegionElement = { label: `ruins-${piece.space}`, x: ox, y: oy, template: { ...piece.template, parts } };
      for (const part of piece.template.parts) {
        if (part.part === 'gate') {
          const flat = part.w > part.h, long = Math.max(part.w, part.h), depth = into((ox + part.x) / size, (oy + part.y) / size), roll = random.next();
          const x = part.x - part.w / 2, y = part.y - part.h / 2, thick = Math.min(part.w, part.h);
          const id = realization.openings.find(o => o.kind === 'door' && Math.abs((o.run.axis === 'h' ? o.run.x + o.center : o.run.x) * size - ox - part.x) <= size * 0.3 && Math.abs((o.run.axis === 'h' ? o.run.y : o.run.y + o.center) * size - oy - part.y) <= size * 0.3)?.connectionId;
          if (depth < 1) { counts.emptyDoorways++; removed.push({ x: ox + x, y: oy + y, w: part.w, h: part.h, flat }); continue; }
          const works = state === 'standing' ? 0.65 : state === 'partial' ? 0.3 : 0;
          if (id && loops.has(id) && state !== 'standing' && roll < 0.5) { // half shut for good: a squeeze
            const leaf = long - SQUEEZE * size;
            add({ part: 'obstacle', kind: 'container', shape: flat ? rect(x, y, leaf, thick) : rect(x, y, thick, leaf), appearance: LEAF });
            counts.squeezes++; counts.brokenDoors++;
          } else if (roll < works) { add(part); counts.doors++; }
          else if (roll < works + 0.35) { // one leaf left, hanging open or across half the way
            const hang = random.next() < 0.6, low = random.next() < 0.5, inward = random.next() < 0.5, leaf = size;
            const along = low ? 0 : long - (hang ? thick : leaf), out = hang ? inward ? thick : -leaf : 0;
            const [a, b, w, h] = [along, out, hang ? thick : leaf, hang ? leaf : thick];
            const shape = flat ? rect(x + a, y + b, w, h) : rect(x + b, y + a, h, w), s = bounds(shape), cx = (ox + s.x + s.w / 2) / size, cy = (oy + s.y + s.h / 2) / size;
            // A leaf hangs into the building, never into the street.
            if (cx > box.x && cy > box.y && cx < box.x + box.w && cy < box.y + box.h) { add({ part: 'obstacle', kind: 'container', shape, appearance: LEAF }); counts.brokenDoors++; } else counts.emptyDoorways++;
          } else counts.emptyDoorways++;
          continue;
        }
        if (part.part !== 'obstacle' || part.shape.kind !== 'rect') { add(part); continue; }
        const s = part.shape, flat = s.w > s.h, from = flat ? s.x : s.y, to = from + Math.max(s.w, s.h);
        const depthAt = (t: number) => flat ? into((ox + t) / size, (oy + s.y) / size) : into((ox + s.x) / size, (oy + t) / size);
        if (part.kind === 'window') { if (depthAt(from) > 0.95 && depthAt(to) > 0.95) add(part); else removed.push({ x: ox + s.x, y: oy + s.y, w: s.w, h: s.h, flat }); continue; }
        // The wall goes in whole cells, so every gap a collapse leaves is wide enough for a hunter.
        let start = from;
        const run = (end: number) => {
          if (end - start < size * 0.2) return;
          const shape = flat ? rect(start, s.y, end - start, s.h) : rect(s.x, start, s.w, end - start);
          add({ ...part, shape, ...(state === 'standing' ? {} : { kind: 'ruin-wall' as const, appearance: STANDING }) });
          const mid = (start + end) / 2, [mx, my] = flat ? [(ox + mid) / size, (oy + s.y + s.h / 2) / size] : [(ox + s.x + s.w / 2) / size, (oy + mid) / size];
          const beside = [-0.6, 0.6].map(d => all.find(r => { const [px, py] = flat ? [mx, my + d] : [mx + d, my]; return px > r.x && py > r.y && px < r.x + r.w && py < r.y + r.h; })?.id ?? OUTSIDE);
          walls.push({ element, index: parts.length - 1, room: beside[0]!, far: beside[1]!, x: mx, y: my, long: (end - start) / size, flat });
        };
        const cuts: number[] = [];
        for (let t = (Math.floor(((flat ? ox : oy) + from) / size + 1e-6) + 1) * size - (flat ? ox : oy); t < to - 1; t += size) cuts.push(t);
        const ends = [...cuts, to];
        let at = from;
        for (const end of ends) {
          const d = depthAt((at + end) / 2), gone = state !== 'standing' && (d < 0.55 ? random.next() < 0.93 : d < 1 && random.next() < 0.6);
          if (gone) { run(at); start = end; removed.push(flat ? { x: ox + at, y: oy + s.y, w: end - at, h: s.h, flat } : { x: ox + s.x, y: oy + at, w: s.w, h: end - at, flat }); spill.push({ site, x: flat ? (ox + (at + end) / 2) / size : (ox + s.x + s.w / 2) / size, y: flat ? (oy + s.y + s.h / 2) / size : (oy + (at + end) / 2) / size, flat }); }
          at = end;
        }
        run(to);
      }
      const signedLook = look(piece.template.w, piece.template.h, seed), { roofSign: _sign, ...unsigned } = signedLook, plainLook = room.id === signed ? signedLook : unsigned;
      const tornRoof = (own: readonly Cell[], { x, y }: Room, surface: BuildingAppearance) => {
        const torn = cellsOf(box).filter(c => lost.has(cellKey(c)) && own.some(q => Math.abs(q.x + x - c.x) + Math.abs(q.y + y - c.y) === 1)).map(c => ({ x: c.x - x, y: c.y - y }));
        return { ...surface, ...(torn.length ? { torn } : {}) };
      };
      // The roof loses the cells the collapse took, and its broken edge opens it as a doorway does.
      const cells = cellsOf(room), roofed = cells.filter(c => !lost.has(cellKey(c)));
      if (roofed.length < cells.length) {
        delete element.template.encloses; delete element.template.roofs;
        if (roofed.length) element.template.roofs = deriveContiguousRoofs(roofed, room.x, room.y, size, group, realization.openings).map((r, i) => {
          const edge = cells.filter(c => lost.has(cellKey(c)) && r.cells.some(q => Math.abs(q.x + room.x - c.x) + Math.abs(q.y + room.y - c.y) === 1)).map(c => ({ x: c.x - room.x, y: c.y - room.y }));
          // A roof with no whole room under it registers no building, so its windows are thresholds too, as its doorways are.
          const panes = i ? [] : realization.openings.filter(o => o.kind === 'window' && o.a === room.id).flatMap(({ run, center, length }) => Array.from({ length: Math.round(length) }, (_, k) => {
            const t = Math.floor(center - length / 2) + k, [x, y] = run.axis === 'h' ? [run.x + t, run.y === room.y ? run.y - 1 : run.y] : [run.x === room.x ? run.x - 1 : run.x, run.y + t];
            return { x: x - room.x, y: y - room.y };
          }));
          return { ...r, id: `${room.id}-${i + 1}`, groupScope: 'region' as const, thresholds: [...(r.thresholds ?? []), ...panes, ...edge], appearance: tornRoof(r.cells, room, plainLook) };
        });
        element.template.appearance = { ...element.template.appearance, surfaces: [{ bounds: { x: 0, y: 0, w: room.w * size, h: room.h * size }, material: 'coolConcrete', weathered: true, curb: false, alpha: 0.55 }] };
      }
      else element.template.roofs = element.template.roofs?.map(r => ({ ...r, appearance: tornRoof(r.cells, room, plainLook) }));
      if (piece.template.decals) element.template.decals = piece.template.decals.filter(d => into((ox + d.x + d.w / 2) / size, (oy + d.y + d.h / 2) / size) > 1);
      element.template.appearance = { ...element.template.appearance, building: plainLook };
      elements.push(element); pieces.push({ element, room });
    }

    // A wall ends raggedly where the piece beside it came down.
    for (const { element, index, flat } of walls) {
      const wall = element.template.parts[index]!;
      if (wall.part !== 'obstacle' || wall.shape.kind !== 'rect') continue;
      const { x, y, w, h } = wall.shape, [cx, cy] = [element.x + x + w / 2, element.y + y + h / 2];
      const down = (px: number, py: number) => removed.some(b => px > b.x && py > b.y && px < b.x + b.w && py < b.y + b.h);
      const torn = (flat ? [['W', cx - w / 2 - 2, cy], ['E', cx + w / 2 + 2, cy]] as const : [['N', cx, cy - h / 2 - 2], ['S', cx, cy + h / 2 + 2]] as const).filter(([, px, py]) => down(px, py)).map(([side]) => side);
      if (torn.length) element.template.parts[index] = { ...wall, appearance: { ...wall.appearance, torn } };
    }

    // A squeeze is a crack in a sound wall, where it saves the most openings.
    const cracks = walls.filter(w => w.long >= 2.6 && w.room !== w.far && !kept.some(k => w.x > k.x - 1 && w.x < k.x + k.w + 1 && w.y > k.y - 1 && w.y < k.y + k.h + 1))
      .map(w => ({ w, saves: hops(w.room).get(w.far) ?? 9, order: random.next() })).filter(c => c.saves >= 2).sort((a, b) => b.saves - a.saves || a.order - b.order);
    const found: typeof cracks = [], breaches = [...removed];
    for (const c of cracks) {
      if (found.length === (all.length > 3 ? 2 : 1)) break;
      if (found.some(f => hypot(f.w.x - c.w.x, f.w.y - c.w.y) < 4)) continue;
      found.push(c);
      const { w } = c, wall = w.element.template.parts[w.index]!;
      if (wall.part !== 'obstacle' || wall.shape.kind !== 'rect') continue;
      const s = wall.shape, gap = SQUEEZE * size, long = Math.max(s.w, s.h), a = Math.round((long - gap) / 2), half = (broken: 'N' | 'E' | 'S' | 'W', shape: Shape) => ({ ...wall, shape, appearance: { ...wall.appearance, torn: [...(wall.appearance?.torn ?? []).filter(t => t === OPPOSITE[broken]), broken] } });
      w.element.template.parts[w.index] = half(w.flat ? 'E' : 'S', w.flat ? rect(s.x, s.y, a, s.h) : rect(s.x, s.y, s.w, a));
      w.element.template.parts.push(half(w.flat ? 'W' : 'N', w.flat ? rect(s.x + a + gap, s.y, long - a - gap, s.h) : rect(s.x, s.y + a + gap, s.w, long - a - gap)));
      kept.push({ x: w.x - (w.flat ? 0.6 : 1.3), y: w.y - (w.flat ? 1.3 : 0.6), w: w.flat ? 1.2 : 2.6, h: w.flat ? 2.6 : 1.2 });
      const [gx, gy] = [w.element.x + s.x, w.element.y + s.y];
      breaches.push(w.flat ? { x: gx + a, y: gy, w: gap, h: s.h, flat: true } : { x: gx, y: gy + a, w: s.w, h: gap, flat: false });
      counts.squeezes++;
    }

    // A roof also opens at a crack or a fallen wall on its edge, as it does at a doorway, once someone is outside it there.
    const roofed = new Set(pieces.flatMap(({ element, room }) => (element.template.roofs ?? []).flatMap(r => r.cells.map(c => cellKey({ x: c.x + room.x, y: c.y + room.y })))));
    for (const { element, room } of pieces) element.template.roofs = element.template.roofs?.map(roof => {
      const own = new Set(roof.cells.map(c => cellKey({ x: c.x + room.x, y: c.y + room.y }))), opens = new Map((roof.thresholds ?? []).map(c => [cellKey(c), c]));
      // One surviving roof cell cannot hold both a case and the person
      // opening it. A stand across the torn edge is under a different roof.
      if (spread && roof.cells.length === 1) {
        const cell = roof.cells[0]!;
        isolatedRoofs.push(rect((room.x + cell.x) * size, (room.y + cell.y) * size, size, size));
      }
      for (const b of breaches) for (const at of [0.01, 0.99]) {
        const x = (b.x + b.w * (b.flat ? at : 0.5)) / size, y = (b.y + b.h * (b.flat ? 0.5 : at)) / size;
        const [p, q] = [-0.6, 0.6].map(d => ({ x: Math.floor(b.flat ? x : x + d), y: Math.floor(b.flat ? y + d : y) })) as [Cell, Cell];
        for (const [inner, outer] of [[p, q], [q, p]] as const) if (own.has(cellKey(inner)) && !roofed.has(cellKey(outer))) {
          const c = { x: outer.x - room.x, y: outer.y - room.y };
          opens.set(cellKey(c), c);
        }
      }
      return opens.size ? { ...roof, thresholds: [...opens.values()] } : roof;
    });
  }

  const canvas = liveCord(brief, 'Ruins');
  if (!canvas.commit({ elements, areas: sites.map(({ box }) => rect(box.x * size, box.y * size, box.w * size, box.h * size)) })) return undefined;
  const hinted = commitPerimeterWalls(canvas, perimeterWalls(brief, { label: 'hint-wall', kind: 'ruin-wall', thickness: WALL,
    avoid: [...portalApproaches(brief, 'Ruins'), ...elements.flatMap(e => elementShapes(e))], appearance: { material: 'dustyStucco', wear: 'weathered' } }), { passOver: true });
  const floor = new Ground(brief, canvas.elements.flatMap(e => elementShapes(e)));

  // Masonry lies where walls came down, and roof slabs under the open roof. Everything low is seen and shot over.
  const piles: RegionElement[] = [], pileBoxes: CellBox[] = [], owned = createRegionMask(brief);
  kept.push(...brief.portals.map(p => p.axis === 'h' ? { x: p.x - 0.5, y: p.y - 2, w: p.length + 1, h: 4 } : { x: p.x - 2, y: p.y - 0.5, w: 4, h: p.length + 1 }));
  const drop = (near: CellBox, x: number, y: number, w: number, h: number, gap: number): boolean => {
    // Rubble spills only a little way into the street, which a hunter has to walk.
    const spill = 0.5;
    const within = (at: number, span: number, from: number, long: number) => Math.max(from - spill, Math.min(at, from + long + spill - span));
    const b = { x: within(x - w / 2, w, near.x, near.w), y: within(y - h / 2, h, near.y, near.h), w, h };
    if (cellsOf({ x: Math.floor(b.x), y: Math.floor(b.y), w: Math.ceil(b.x + w) - Math.floor(b.x), h: Math.ceil(b.y + h) - Math.floor(b.y) }).some((c: Cell) => !owned.has(c.x, c.y))) return false;
    if (kept.some(k => b.x < k.x + k.w && k.x < b.x + b.w && b.y < k.y + k.h && k.y < b.y + b.h)) return false;
    if (pileBoxes.some(k => b.x < k.x + k.w + gap && k.x < b.x + b.w + gap && b.y < k.y + k.h + gap && k.y < b.y + b.h + gap)) return false;
    const at = { x: Math.round(b.x * size), y: Math.round(b.y * size), w: Math.round(w * size), h: Math.round(h * size) };
    const pile = lowPile(`ruins-pile-${piles.length + 1}`, at, pileHull(random, at.w, at.h)), [stone] = pile.template.parts;
    if (stone?.part === 'obstacle') stone.appearance = { masonry: true };
    const shapes = elementShapes(pile);
    if (!floor.take(shapes)) return false;
    piles.push(pile); pileBoxes.push(b);
    return true;
  };
  // A heap is one large piece with smaller ones against it.
  const heap = (near: CellBox, x: number, y: number, w: number, h: number, gap: number): boolean => {
    if (!drop(near, x, y, w, h, gap)) return false;
    for (let n = random.int(1, 3); n > 0; n--) {
      const a = random.next() * Math.PI * 2, c = cos(a), t = sin(a), own = 0.45 + random.next() * 0.45;
      drop(near, x + c * (w / 2 + own * 0.2), y + t * (h / 2 + own * 0.2), own, own * (0.7 + random.next() * 0.5), -0.6);
    }
    return true;
  };
  for (const site of sites) {
    let most = Math.round([...site.lost].length / (site.state === 'shell' ? 11 : 5));
    for (const s of random.shuffle(spill.filter(s => s.site === site))) {
      if (most <= 0) break;
      const long = 1.2 + random.next() * 1.3, deep = 0.7 + random.next() * 0.6, off = (random.next() - 0.5) * 1.6;
      if (heap(site.box, s.x + (s.flat ? 0 : off), s.y + (s.flat ? off : 0), s.flat ? long : deep, s.flat ? deep : long, 0.1)) most--;
    }
    for (const c of random.shuffle(cellsOf(site.box).filter(c => site.lost.has(cellKey(c)) && site.into(c.x + 0.5, c.y + 0.5) < 1.1))) {
      if (most <= 0) break;
      if (heap(site.box, c.x + 0.5, c.y + 0.5, 0.8 + random.next() * 1.4, 0.8 + random.next() * 1.1, 0.5)) most--;
    }
  }

  // The street round a building is narrow, so a pile that spoils a way between portals is cleared away.
  const blocked = (): boolean => validatePortalReach({ ...brief, blockers: [...canvas.elements, ...piles].flatMap(e => elementShapes(e)) }).errors.length > 0;
  for (let i = piles.length - 1; i >= 0 && blocked(); i--) {
    const b = pileBoxes[i]!;
    if (sites.some(({ box: o }) => b.x >= o.x && b.y >= o.y && b.x + b.w <= o.x + o.w && b.y + b.h <= o.y + o.h)) continue;
    piles.splice(i, 1); pileBoxes.splice(i, 1);
  }

  // Loot is in the rooms, one find to a room before any gets a second, and mostly low tier (17.2.12).
  const every = sites.flatMap(s => s.rooms), field = createLootField(brief, [...canvas.elements, ...piles], { liveAccess: true, avoid: isolatedRoofs });
  const put = (room: Room, request: LootPlacementRequest): boolean => {
    // The loot field keeps a contestant's way past a container. A hunter needs one too, and the junk that follows has to allow for it.
    const body = (kind: LootContainerKind, at: { x: number; y: number }, turn?: QuarterTurn): Shape[] => { const { hx, hy } = containerFootprint(kind, turn); return [rect(at.x - hx, at.y - hy, 2 * hx, 2 * hy)]; };
    const [site] = field.place({ minSeparation: 1.8 * size, ...request, accepts: p => p.x > room.x * size && p.y > room.y * size && p.x < (room.x + room.w) * size && p.y < (room.y + room.h) * size
      && (!request.container || floor.fits(body(request.container, p))) });
    if (site?.kind) floor.take(body(site.kind, site, site.turn));
    return !!site;
  };
  const order = random.shuffle([...every]);
  if (search) {
    const area = every.reduce((sum, room) => sum + room.w * room.h, 0);
    searchRooms(order, ruinSearch(brief, area), put);
  } else {
    // Few containers, and mostly loose common supplies in their place (Corey, 2026-12-25).
    const spots = ['alcove', 'cover', 'structure-centre', 'hallway-end'] as const, area = brief.cells.length;
    const held: LootPlacementRequest[] = [{ id: 'case', table: 'starter', labels: ['weapon'], container: 'gun-case', spots }, { id: 'ammo-canister', table: 'starter', labels: ['ammo'], container: 'ammo-canister', spots }];
    const holding = Math.floor((areaLootCount(area, 360, 1, 3) + 1) / 2), finds = areaLootCount(area, 360, 1, 3) + 1;
    const wanted: LootPlacementRequest[] = [
      ...(random.next() < 0.3 ? [{ id: 'starred', table: 'general' as const, labels: ['weapon', 'battery', 'consumable'], container: 'starred-case' as const, spots }] : []),
      ...held.slice(0, holding),
      ...Array.from({ length: areaLootCount(area, 240, 1, 4) }, () => ({ id: 'supply', table: 'starter' as const, labels: ['consumable', 'battery'], spots })),
      ...Array.from({ length: finds - Math.min(holding, held.length) }, () => ({ id: 'common', table: 'common' as const, labels: ['common'], spots })),
      { id: 'loose-ammo', table: 'starter', labels: ['ammo'], spots },
    ];
    if (spread) searchRooms(order, wanted, put);
    else for (let round = 0; round < 3 && wanted.length; round++) for (const room of order) if (wanted.length && put(room, wanted[0]!)) wanted.shift();
  }

  // Junk heaped against the walls that still stand: the junkyard's low heaps, one to three together (Corey, 2026-12-25).
  const fallen = sites.flatMap(s => cellsOf(s.box).filter(c => s.into(c.x + 0.5, c.y + 0.5) < 1.05).map(c => ({ ...c, w: 1, h: 1 })));
  const taken = [...kept, ...fallen, ...pileBoxes, ...field.placed.map(s => lootFloor(s, size))], junk: RegionElement[] = [];
  const clear = (b: CellBox, others: readonly CellBox[], gap = 0): boolean => others.every(k => b.x >= k.x + k.w + gap || k.x >= b.x + b.w + gap || b.y >= k.y + k.h + gap || k.y >= b.y + b.h + gap);
  for (const room of every) {
    if (random.next() < 0.45) continue;
    for (let tries = 0, before = junk.length; tries < 5 && junk.length === before; tries++) {
      const across = random.next() < 0.5, far = random.next() < 0.5, along = random.next(), most = random.int(1, 3), step = random.next() < 0.5 ? -1 : 1;
      for (let i = 0, off = 0; i < most; i++) {
        const span = 0.7 + random.next() * 0.45, [long, deep] = across ? [room.w, room.h] : [room.h, room.w];
        const a = WALL + 0.1 + span / 2 + along * (long - 2 * WALL - 0.2 - span) + step * off, d = WALL + 0.05 + span / 2 + random.next() * 0.15;
        off += span * 0.85;
        if (a < WALL + span / 2 || a > long - WALL - span / 2) continue;
        const [x, y] = across ? [room.x + a, room.y + (far ? deep - d : d)] : [room.x + (far ? deep - d : d), room.y + a];
        const heap = salvageAt(`ruins-junk-${junk.length + 1}`, 'heap', random.int(0, 2), { x: x * size, y: y * size }, random.next() * Math.PI * 2, Math.round(span * size));
        if (clear({ x: x - span / 2, y: y - span / 2, w: span, h: span }, taken) && floor.take(elementShapes(heap))) junk.push(heap);
      }
    }
  }

  return builtRegion(brief, [...skinPiles(brief, piles, 'fallen'), ...canvas.elements, ...junk], [...field.placed], [], { rooms: every.length, buildings: sites.length, ...counts,
    piles: piles.length, junk: junk.length, hintWalls: hinted.shapes.length, unreached: every.filter(r => !floor.reaches(r)).length });
}
