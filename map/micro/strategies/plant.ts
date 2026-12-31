import { clearLamp, lamp, moodLights, type MoodLight } from '../mood.ts';
import {
  attestPortalConnectivity, builtRegion, createAccessMask, createFillMask, createProspectiveParcels, createRegionMask, draw, elementShapes, placeHazardSites,
  expectPlaced, largestRectangle, placedElements, placeExplicitLoot, portalApproaches, portalEntranceBlocks,
  reachPerimeter, SCATTER_CORD_BUDGET, shapesOverlap, standingRoom, type BuiltRegion, type Cell, type LootCandidate,
  type LootPlacementRequest, type RegionBrief, type RegionElement,
} from '../sdk.ts';
import { EXTRA_CHARGERS_PARAMETER, type CoreElementSite } from '../../kernel/contract.ts';
import { construct } from '../../../shared/shape-construction.ts';
import { hypot } from '../../../shared/math.ts';
import { circle, rect, transform, type Shape } from '../../../shared/shape.ts';
import type { ColourName } from '../../../shared/appearance-names.ts';
import type { ElementAppearance, ObstacleAppearance } from '../../../shared/types.ts';
import { CELL_SCALE } from '../../kernel/scale.ts';
import { EXPLOSIVE_BARREL } from '../placeables/explosive-barrel.ts';
import { PIPE_RACK } from '../placeables/pipe-rack.ts';
import { layLot, stockSpareGround } from './laydown.ts';
import { WALL_RUN } from '../placeables/wall-run.ts';
import { WORKS_MACHINE, type WorksMachineForm } from '../placeables/works-machine.ts';

/** The catalogue's proposed shape need (54), as `depot`'s: a contained square at least this many cells a side. */
const MIN_SIDE = 10;
/** Cells across every lane: a doorway (52), so a hunter fits each. */
const LANE = CELL_SCALE.doorway;
/** The fewest cells a machine's side takes, and the cells a machine and its lane take on average. */
const LEAST = 3, MODULE = 6;
/** The fewest cells the charging court's side takes: room to stand round the charger inside its screens. */
const COURT = 4;
/** The share of closed lanes opened again as loops, so more chases have a way round than the gates alone give. */
const LOOPS = 0.15;
/** The chance a machine takes the next slot too, lane and all, so long halls and big tanks interrupt the lattice. */
const MERGED = 0.3;
/** The chance a machine slot is left as an open yard, and the chance a closed lane is bridged by machinery rather than pipes. */
const YARD = 0.1, BRIDGED = 0.45;
/** Cells a turn costs a service road, so it keeps straight where it can and is easy to read. */
const TURN = 5;
/** The chance of one starred case, and the fewest cells into a dead end that make a choice spot for it. */
const STARRED = 0.35, DEEP = 4;

const CHANNEL = { lines: 101, spread: 102, court: 103, door: 104, form: 105, paint: 106, closure: 107, bridge: 108, row: 109, barrel: 110, starred: 111, merge: 112, yard: 113 };

type Box = { x: number; y: number; w: number; h: number };
interface Span { at: number; length: number }
interface Slot extends Box { col: number; row: number }
/** Slots taken by one machine: `across` columns by `down` rows from its first. */
interface Plot extends Slot { across: number; down: number }
interface Machine extends Plot { shapes: Shape[]; form: WorksMachineForm }
type Side = 'N' | 'E' | 'S' | 'W';
const SIDES: readonly Side[] = ['N', 'E', 'S', 'W'];
const STEP: Record<Side, Cell> = { N: { x: 0, y: -1 }, E: { x: 1, y: 0 }, S: { x: 0, y: 1 }, W: { x: -1, y: 0 } };

const key = (x: number, y: number) => `${x},${y}`;
const cellsOf = ({ x, y, w, h }: Box): Cell[] => Array.from({ length: w * h }, (_, i) => ({ x: x + i % w, y: y + Math.floor(i / w) }));

/** Machine paints. The first two are common; the rest pick out a few machines so a lane can be told from the next. */
const PAINT: readonly ColourName[] = ['oxidizedMetal', 'slateShadow', 'oxidizedMetal', 'storefrontTeal', 'slateShadow', 'awningsYellow'];
const TANKS: readonly ColourName[] = ['dirtyCream', 'coolConcrete', 'fadedMint', 'dirtyCream', 'weatheredCoral'];
const look = (material: ColourName, side: 'N' | 'E' | 'S' | 'W'): ObstacleAppearance => ({ material, wear: 'weathered', focalRim: { side, color: 'sodiumAmber' } });
const BED: ObstacleAppearance = { material: 'slateShadow', wear: 'weathered' };
const SCREEN: ObstacleAppearance = { material: 'coolConcrete', wear: 'weathered', focalRim: { side: 'N', color: 'electricTurquoise' } };
const ROAD: ColourName = 'coolConcrete';

/**
 * Rows or columns of machines along one axis of `length` cells: lanes `LANE` wide at both ends and between machines,
 * whose sides are uneven so the lattice does not read as one. One is at least `COURT` where the length allows, an
 * inner one if there is one.
 */
function spans(seed: number, axis: number, low: number, length: number): Span[] {
  // The cells a court needs over the least side are set aside, so a full axis never leaves every side too short for it.
  const fit = (length - LANE) / MODULE, most = Math.floor((length - LANE - (COURT - LEAST)) / (LEAST + LANE));
  const n = Math.max(1, Math.min(most, Math.floor(fit + 0.4 + 0.5 * draw(seed, axis, 0, CHANNEL.lines))));
  const sides = Array<number>(n).fill(LEAST);
  // Spare cells go first to one inner line, so a court fits there, then anywhere.
  let spare = length - LANE * (n + 1) - LEAST * n;
  if (n > 2 && spare > 0) { sides[1 + Math.floor(draw(seed, axis, 1, CHANNEL.spread) * (n - 2))]!++; spare--; }
  for (let i = 0; i < spare; i++) sides[Math.floor(draw(seed, axis, 2 + i, CHANNEL.spread) * n)]!++;
  let at = low + LANE;
  return sides.map(side => { const span = { at, length: side }; at += side + LANE; return span; });
}

/** Fit the court's rows to continuous ground, then extend the same lattice
 * into each wing. The adjoining spans share their boundary lane. */
function spansAround(seed: number, axis: number, low: number, length: number, start: number, extent: number): Span[] {
  const before = start - low, after = low + length - start - extent;
  const wing = (at: number, cells: number) => cells >= LEAST + LANE ? spans(seed, axis, at, cells + LANE) : [];
  return [
    ...wing(low, before),
    ...spans(seed, axis, start, extent),
    ...wing(start + extent - LANE, after),
  ];
}

/** Cells a gate's entrance may lie outside the region's own bounds. */
const MARGIN = 4;

/**
 * Ground a hunter can walk, as 2 x 2 blocks named by their top left cell, with cells taken as pieces are planned. A
 * works floods it once or twice for every lane, so it is a flat grid rather than `floodHunterYard`'s keyed one.
 */
function ground(brief: RegionBrief) {
  const access = createAccessMask(brief), owned = new Set(brief.cells.map(cell => key(cell.x, cell.y)));
  const xs = brief.cells.map(cell => cell.x), ys = brief.cells.map(cell => cell.y);
  const x0 = Math.min(...xs) - MARGIN, y0 = Math.min(...ys) - MARGIN;
  const wide = Math.max(...xs) - x0 + MARGIN + 1, high = Math.max(...ys) - y0 + MARGIN + 1;
  const at = (x: number, y: number) => x < x0 || y < y0 || x >= x0 + wide || y >= y0 + high ? -1 : (y - y0) * wide + x - x0;
  const walk = Uint8Array.from({ length: wide * high }, (_, i) => access.has(x0 + i % wide, y0 + Math.floor(i / wide)) ? 1 : 0);
  const inside = Uint8Array.from({ length: wide * high }, (_, i) => owned.has(key(x0 + i % wide, y0 + Math.floor(i / wide))) ? 1 : 0);
  const taken = new Uint8Array(wide * high), queue = new Int32Array(wide * high);
  const free = (i: number) => walk[i]! && !taken[i];
  // The last row and column never start a block, so a step from any block stays on the grid.
  const block = (i: number) => i >= 0 && i % wide < wide - 1 && i < wide * (high - 1) && !!free(i) && !!free(i + 1) && !!free(i + wide) && !!free(i + wide + 1);
  const mark = (cells: readonly Cell[], value: number) => { for (const cell of cells) { const i = at(cell.x, cell.y); if (i >= 0) taken[i] = value; } };
  return {
    owned, gates: brief.portals.map(portal => portalEntranceBlocks(portal)),
    /** Every cell as an index into what `reached` returns; -1 is off the grid. */
    at, cell: (i: number): Cell => ({ x: x0 + i % wide, y: y0 + Math.floor(i / wide) }),
    taken: (x: number, y: number) => { const i = at(x, y); return i < 0 || !!taken[i]; },
    fits: (x: number, y: number) => block(at(x, y)),
    take: (cells: readonly Cell[]) => mark(cells, 1),
    release: (cells: readonly Cell[]) => mark(cells, 0),
    /** The owned cells a hunter starting at any of `starts` covers. */
    reached(starts: readonly Cell[]): Uint8Array {
      const seen = new Uint8Array(wide * high), covered = new Uint8Array(wide * high);
      let tail = 0;
      const visit = (i: number) => { if (i >= 0 && !seen[i] && block(i)) { seen[i] = 1; queue[tail++] = i; } };
      for (const start of starts) visit(at(start.x, start.y));
      for (let head = 0; head < tail; head++) {
        const i = queue[head]!;
        for (const c of [i, i + 1, i + wide, i + wide + 1]) covered[c] = inside[c]!;
        visit(i - wide); visit(i + 1); visit(i + wide); if (i % wide) visit(i - 1);
      }
      return covered;
    },
    /** Whether taking `cells` leaves the rest of `whole` reachable from `starts`. It leaves them taken if so. */
    closes(cells: readonly Cell[], starts: readonly Cell[], whole: Uint8Array): boolean {
      mark(cells, 1);
      const now = this.reached(starts);
      if (whole.every((was, i) => !was || now[i] || taken[i])) return true;
      mark(cells, 0);
      return false;
    },
  };
}
type Ground = ReturnType<typeof ground>;

/**
 * The cheapest walk of 2 x 2 blocks from `start`, counting `TURN` for each turn, to a gate that `wanted` admits.
 * `barred` cells are not entered. Null when none is reached.
 */
function road(at: Ground, start: Cell, wanted: (gate: number) => boolean, barred: ReadonlySet<string>): { blocks: Cell[]; gate: number } | null {
  const goals = new Map<string, number>();
  at.gates.forEach((blocks, gate) => { if (wanted(gate)) for (const { x, y } of blocks) if (!goals.has(key(x, y))) goals.set(key(x, y), gate); });
  const open = (x: number, y: number) => at.fits(x, y) && !cellsOf({ x, y, w: 2, h: 2 }).some(cell => barred.has(key(cell.x, cell.y)));
  type Node = Cell & { side: number; from: Node | null };
  // Costs are small whole numbers, so buckets give a deterministic order: by cost, then as found.
  const buckets: Node[][] = [[{ ...start, side: -1, from: null }]], done = new Set<string>();
  for (let cost = 0; cost < buckets.length; cost++) for (const node of buckets[cost] ?? []) {
    const id = `${key(node.x, node.y)}:${node.side}`;
    if (done.has(id)) continue;
    done.add(id);
    const gate = goals.get(key(node.x, node.y));
    if (gate !== undefined) {
      const blocks: Cell[] = [];
      for (let back: Node | null = node; back; back = back.from) blocks.push({ x: back.x, y: back.y });
      return { blocks: blocks.reverse(), gate };
    }
    SIDES.forEach((name, side) => {
      const x = node.x + STEP[name].x, y = node.y + STEP[name].y;
      if (!open(x, y)) return;
      const next = cost + 1 + (node.side >= 0 && node.side !== side ? TURN : 0);
      (buckets[next] ??= []).push({ x, y, side, from: node });
    });
  }
  return null;
}

/**
 * The blind ground of the works: each cell that closing one open lane would shut off from every gate and the court,
 * with its walk in cells from the farthest such lane. A hunter at that lane has whoever is inside.
 */
function blindGround(at: Ground, open: readonly Box[], starts: readonly Cell[]): Map<string, number> {
  const depth = new Map<string, number>(), whole = at.reached(starts);
  for (const strip of open) {
    const cells = cellsOf(strip);
    at.take(cells);
    const left = at.reached(starts);
    at.release(cells);
    let edge: Cell[] = cells;
    const seen = new Set(edge.map(cell => key(cell.x, cell.y)));
    for (let walked = 0; edge.length; walked++) {
      for (const cell of edge) if (walked) depth.set(key(cell.x, cell.y), Math.max(depth.get(key(cell.x, cell.y)) ?? 0, walked));
      edge = edge.flatMap(cell => SIDES.map(side => ({ x: cell.x + STEP[side].x, y: cell.y + STEP[side].y }))).filter(cell => {
        const i = at.at(cell.x, cell.y), id = key(cell.x, cell.y);
        return i >= 0 && whole[i] && !left[i] && !seen.has(id) && !!seen.add(id);
      });
    }
  }
  return depth;
}

/** The court's screens: a wall along each side, with a doorway through the two sides that have doors. */
function screens(court: Slot, doors: readonly { side: Side; at: number }[], size: number): RegionElement[] {
  const walls: RegionElement[] = [];
  for (const side of SIDES) {
    const turned = side === 'E' || side === 'W', length = turned ? court.h : court.w, door = doors.find(d => d.side === side);
    const runs = door ? [[0, door.at], [door.at + LANE, length]] : [[0, length]];
    for (const [from, to] of runs as [number, number][]) if (to > from) {
      const built = expectPlaced(WALL_RUN.build({ length: to - from, turned, side: side === 'N' || side === 'W' ? 'start' : 'end', thickness: 0.25, inset: 0, kind: 'building', appearance: SCREEN }, size));
      walls.push(...placedElements(built, `works-screen-${walls.length + 1}`, court.x + (turned ? side === 'E' ? court.w - 1 : 0 : from),
        court.y + (turned ? from : side === 'S' ? court.h - 1 : 0), size));
    }
  }
  return walls;
}

/** The road's paving as straight strips, in cells, each `LANE` wide and never overlapping another. */
function strips(blocks: readonly Cell[]): Box[] {
  const paved = new Set<string>(), result: Box[] = [];
  let from = 0;
  for (let i = 1; i <= blocks.length; i++) {
    const a = blocks[from]!, b = blocks[Math.min(i, blocks.length - 1)]!;
    if (i < blocks.length && (a.x === b.x || a.y === b.y)) continue;
    const end = blocks[i - 1]!, box = { x: Math.min(a.x, end.x), y: Math.min(a.y, end.y), w: Math.abs(a.x - end.x) + 2, h: Math.abs(a.y - end.y) + 2 };
    // Drop the corner an earlier strip paved: it lies at one end of this one.
    const alongX = box.w >= box.h, rows = Array.from({ length: alongX ? box.w : box.h }, (_, j) => j)
      .filter(j => !cellsOf(alongX ? { x: box.x + j, y: box.y, w: 1, h: box.h } : { x: box.x, y: box.y + j, w: box.w, h: 1 }).some(c => paved.has(key(c.x, c.y))));
    if (rows.length) {
      const strip = alongX ? { x: box.x + rows[0]!, y: box.y, w: rows.at(-1)! - rows[0]! + 1, h: box.h } : { x: box.x, y: box.y + rows[0]!, w: box.w, h: rows.at(-1)! - rows[0]! + 1 };
      result.push(strip);
      cellsOf(strip).forEach(c => paved.add(key(c.x, c.y)));
    }
    from = i - 1;
  }
  return result;
}

/**
 * The `plant` region type (54.2, #1834): lanes between large machines, some of
 * them closed, round a screened charging court deep inside.
 *
 * Machines stand on a lattice fitted to the region, with uneven sides and lanes a doorway wide. The court takes the
 * inner slot farthest from every gate. Its two doors face different sides, and a paved service road runs from each to
 * its own gate, so there is always a way in to follow and a second way out. The other lanes are closed in a seeded
 * order, by pipes that pass sight or by machinery that doesn't, whenever closing one leaves no ground shut off. The
 * last `LOOPS` of them open again, so a wrong turn can end blind but a chase still has ways round.
 *
 * Geometry commits through a live cord with the charger as a terminal, so a hunter reaches it as surely as any gate.
 */
export function buildPlant(brief: RegionBrief): BuiltRegion {
  const wanted = brief.parameters?.[EXTRA_CHARGERS_PARAMETER] ?? 0;
  if (wanted !== 0 && wanted !== 1) throw new RangeError(`Region ${brief.id}: a works sites 0 or 1 ${EXTRA_CHARGERS_PARAMETER}, not ${JSON.stringify(wanted)}.`);
  // Eligibility is the original area's; the pieces themselves must fit the reduced fill (20.6).
  if (!largestRectangle(createRegionMask(brief), MIN_SIDE)) return layLot(brief, 'works');
  const size = brief.cellSize, seed = brief.seed, fill = createFillMask(brief), at = ground(brief);
  const approaches = portalApproaches(brief, 'Plant');
  const world = ({ x, y, w, h }: Box) => rect(x * size, y * size, w * size, h * size);
  const stands = (box: Box) => { const shape = world(box); return fill.contains(shape) && !approaches.some(a => shapesOverlap(a, shape)); };

  // ── The lattice ──
  const xs = brief.cells.map(cell => cell.x), ys = brief.cells.map(cell => cell.y);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), width = Math.max(...xs) - x0 + 1, height = Math.max(...ys) - y0 + 1;
  const lattice = (columns: Span[], rows: Span[]) => rows.flatMap((r, row) => columns.map((c, col): Slot =>
    ({ col, row, x: c.at, y: r.at, w: c.length, h: r.length }))).filter(stands);
  let slots = lattice(spans(seed, 0, x0, width), spans(seed, 1, y0, height));

  // ── The court ── the inner slot with a whole ring of lanes that lies farthest from every gate.
  const gates = at.gates.flat();
  const ringed = (slot: Slot) => cellsOf({ x: slot.x - LANE, y: slot.y - LANE, w: slot.w + 2 * LANE, h: slot.h + 2 * LANE }).every(c => at.owned.has(key(c.x, c.y)));
  const away = (slot: Slot) => Math.min(...gates.map(g => Math.abs(g.x + 1 - slot.x - slot.w / 2) + Math.abs(g.y + 1 - slot.y - slot.h / 2)), 1e6);
  const chooseCourt = () => slots.filter(slot => slot.w >= COURT && slot.h >= COURT && ringed(slot))
    .map(slot => ({ slot, away: away(slot), tie: draw(seed, slot.x, slot.y, CHANNEL.court) }))
    .sort((a, b) => b.away - a.away || a.tie - b.tie)[0]?.slot;
  let court = chooseCourt();
  if (!court) {
    const core = largestRectangle(fill, COURT + 2 * LANE);
    if (core) {
      slots = lattice(spansAround(seed, 0, x0, width, core.x, core.w), spansAround(seed, 1, y0, height, core.y, core.h));
      court = chooseCourt();
    }
  }
  // Ground with no court is no works. It sites no charger, which the report then names.
  if (!court) return layLot(brief, 'works');

  // ── Machines ── one to a slot, some left as yards, taken on the plan first.
  // No two yards touch, corners included, or they would run together into the open field the works replaces.
  const yards: Slot[] = [];
  for (const slot of slots) if (slot !== court && draw(seed, slot.x, slot.y, CHANNEL.yard) < YARD
    && !yards.some(yard => Math.abs(yard.col - slot.col) <= 1 && Math.abs(yard.row - slot.row) <= 1)) yards.push(slot);
  const standing = new Map(slots.filter(slot => slot !== court && !yards.includes(slot)).map(slot => [key(slot.col, slot.row), slot]));
  standing.forEach(slot => at.take(cellsOf(slot)));
  at.take(cellsOf(court));
  // Everything is kept joined to the court, not merely to some gate, or a closure could split the works in two.
  const hub: Cell[] = [{ x: court.x - LANE, y: court.y - LANE }];
  const joined = at.reached(hub);
  let plan: Plot[] = [];
  for (const slot of standing.values()) {
    if (plan.some(p => slot.col >= p.col && slot.col < p.col + p.across && slot.row >= p.row && slot.row < p.row + p.down)) continue;
    const free = (col: number, row: number) => { const s = standing.get(key(col, row)); return s && !plan.some(p => col >= p.col && col < p.col + p.across && row >= p.row && row < p.row + p.down) ? s : undefined; };
    const roll = draw(seed, slot.x, slot.y, CHANNEL.merge), wide = roll < MERGED / 2;
    let plot: Plot = { ...slot, across: 1, down: 1 };
    const next = roll < MERGED ? free(slot.col + (wide ? 1 : 0), slot.row + (wide ? 0 : 1)) : undefined;
    if (next) {
      const merged: Plot = { ...plot, across: wide ? 2 : 1, down: wide ? 1 : 2, w: next.x + next.w - slot.x, h: next.y + next.h - slot.y };
      // Joining two machines closes the lane between them, so it is kept only where no ground is shut off.
      const lane = cellsOf(wide ? { x: slot.x + slot.w, y: slot.y, w: LANE, h: slot.h } : { x: slot.x, y: slot.y + slot.h, w: slot.w, h: LANE });
      if (stands(merged) && at.closes(lane, hub, joined)) plot = merged;
    }
    plan.push(plot);
  }

  // ── Service roads ── one from each door, to gates on different sides where it can.
  const gateSide = (gate: number): Side => {
    const p = brief.portals[gate]!, low = at.owned.has(key(p.x, p.y));
    return p.axis === 'h' ? low ? 'N' : 'S' : low ? 'W' : 'E';
  };
  const doorAt = (side: Side) => { const length = side === 'N' || side === 'S' ? court.w : court.h;
    // Opposite doors sit at opposite ends, so no lane looks straight through the court.
    return side === 'N' || side === 'E' ? 0 : length - LANE; };
  const outside = (side: Side): Cell => side === 'N' ? { x: court.x + doorAt(side), y: court.y - 2 } : side === 'S' ? { x: court.x + doorAt(side), y: court.y + court.h }
    : side === 'W' ? { x: court.x - 2, y: court.y + doorAt(side) } : { x: court.x + court.w, y: court.y + doorAt(side) };
  const alongX = court.w > court.h || court.w === court.h && draw(seed, 0, 0, CHANNEL.door) < 0.5;
  const pairs: [Side, Side][] = alongX ? [['W', 'E'], ['N', 'S'], ['W', 'S'], ['N', 'E']] : [['N', 'S'], ['W', 'E'], ['N', 'E'], ['W', 'S']];
  type ServiceRoad = { side: Side; blocks: Cell[]; gate: number };
  function serviceRoads(reservedGate?: number): ServiceRoad[] {
    let single: ServiceRoad | undefined;
    for (const [first, second] of pairs) {
      const one = road(at, outside(first), gate => gate !== reservedGate, new Set());
      if (!one) continue;
      const used = new Set(one.blocks.flatMap(b => cellsOf({ ...b, w: 2, h: 2 })).map(c => key(c.x, c.y)));
      const two = road(at, outside(second), gate => gateSide(gate) !== gateSide(one.gate), used) ?? road(at, outside(second), gate => gate !== one.gate, used);
      if (two) return [{ side: first, ...one }, { side: second, ...two }];
      single ??= { side: first, ...one };
    }
    return single ? [single] : [];
  }
  let served = serviceRoads();
  // A wing can lose its second way out to a long machine or to the first
  // road. Reopen the merged lanes and save the near gate for the second door.
  if (served.length === 1 && brief.portals.length > 1) {
    for (const plot of plan) at.release(cellsOf(plot));
    plan = Array.from(standing.values(), slot => ({ ...slot, across: 1, down: 1 }));
    for (const plot of plan) at.take(cellsOf(plot));
    const alternate = serviceRoads(served[0]!.gate);
    served = alternate.length === 2 ? alternate : serviceRoads();
  }
  if (!served.length) return layLot(brief, 'works');
  const kept = new Set(served.flatMap(r => r.blocks).flatMap(b => cellsOf({ ...b, w: 2, h: 2 })).map(c => key(c.x, c.y)));

  // ── What stands ──
  const centre = { x: (court.x + court.w / 2) * size, y: (court.y + court.h / 2) * size };
  const parcels = createProspectiveParcels(brief, { fixedAccess: approaches, terminals: [centre], budget: SCATTER_CORD_BUDGET });
  if (!parcels.ok) throw new Error(`Plant region ${brief.id} cannot join its gates and charging court in its empty shape (${parcels.reason}).`);
  const canvas = parcels.coordinator;
  const pad = (piece: { x: number; y: number }): ElementAppearance => {
    const box = (b: Box) => ({ x: Math.round(b.x * size - piece.x), y: Math.round(b.y * size - piece.y), w: b.w * size, h: b.h * size });
    const ownedStrips = served.flatMap(r => strips(r.blocks)).flatMap(s => clipToOwned(s, at.owned));
    return {
      surfaces: [{ id: `${brief.id}:court-pad`, bounds: box(court), material: 'coolConcrete', weathered: true, segmentSpan: 120 },
        ...ownedStrips.map((s, i) => ({ id: `${brief.id}:service-road-${i + 1}`, bounds: box(s), material: ROAD, weathered: true, segmentSpan: 240 }))],
      commercial: [{ id: `${brief.id}:court-stripes`, kind: 'parking-stripes', bounds: box({ x: court.x + court.w / 2 - 1.5, y: court.y + court.h / 2 - 1.5, w: 3, h: 3 }), color: 'sodiumAmber', count: 3 }],
      lighting: { fields: [{ id: `${brief.id}:court-wash`, bounds: box(court), tint: 'electricTurquoise', intensity: 0.5 }] },
    };
  };
  const walls = screens(court, served.map(({ side }) => ({ side, at: doorAt(side) })), size);
  walls[0] = { ...walls[0]!, template: { ...walls[0]!.template, appearance: pad(walls[0]!) } };
  if (!canvas.commit({ elements: walls, areas: [world(court)], access: [circle(centre.x, centre.y, 1.5 * size)] }))
    throw new Error(`Plant region ${brief.id}: its charging court failed to commit.`);

  const machines = new Map<string, Machine>(), stage = canvas.stage(), sited: Machine[] = [];
  for (const slot of plan) {
    const roll = draw(seed, slot.x, slot.y, CHANNEL.form), square = Math.abs(slot.w - slot.h) <= 1;
    const form: WorksMachineForm = square && roll < 0.35 ? 'tank' : square && roll < 0.47 ? 'tower' : roll < 0.75 ? 'press' : 'hall';
    const side = SIDES[Math.floor(draw(seed, slot.x, slot.y, CHANNEL.paint) * 4)]!;
    const paint = form === 'tower' || form === 'tank' ? TANKS[Math.floor(draw(seed, slot.y, slot.x, CHANNEL.paint) * TANKS.length)]! : PAINT[Math.floor(draw(seed, slot.y, slot.x, CHANNEL.paint) * PAINT.length)]!;
    const elements = placedElements(expectPlaced(WORKS_MACHINE.build({ w: slot.w, h: slot.h, form, appearance: look(paint, side), bedAppearance: BED }, size)),
      `works-machine-${sited.length + 1}`, slot.x, slot.y, size);
    if (!stage.canvas.commit({ elements })) { at.release(cellsOf(slot)); continue; }
    sited.push({ ...slot, form, shapes: elements.flatMap(element => elementShapes(element)) });
  }
  const stood = stage.flush();
  sited.forEach((machine, i) => {
    if (!stood[i]) { at.release(cellsOf(machine)); return; }
    for (let row = 0; row < machine.down; row++) for (let col = 0; col < machine.across; col++) machines.set(key(machine.col + col, machine.row + row), machine);
  });

  // ── Closed lanes ── every lane beside a machine is a candidate: between two machines, or from one to the edge.
  type Lane = { box: Box; across: boolean; ends: Machine[]; order: number };
  const lanes: Lane[] = [];
  for (const slot of slots) for (const side of SIDES) {
    const machine = machines.get(key(slot.col, slot.row));
    if (!machine) continue;
    const step = STEP[side], other = machines.get(key(slot.col + step.x, slot.row + step.y));
    if (other === machine || other && (side === 'N' || side === 'W')) continue;
    const box: Box = side === 'E' ? { x: slot.x + slot.w, y: slot.y, w: LANE, h: slot.h } : side === 'W' ? { x: slot.x - LANE, y: slot.y, w: LANE, h: slot.h }
      : side === 'S' ? { x: slot.x, y: slot.y + slot.h, w: slot.w, h: LANE } : { x: slot.x, y: slot.y - LANE, w: slot.w, h: LANE };
    // Without a machine beyond, only the region's edge can hold the far end.
    const beyond = cellsOf(side === 'E' ? { ...box, x: box.x + LANE, w: 1 } : side === 'W' ? { ...box, x: box.x - 1, w: 1 } : side === 'S' ? { ...box, y: box.y + LANE, h: 1 } : { ...box, y: box.y - 1, h: 1 });
    if (!other && beyond.some(c => at.owned.has(key(c.x, c.y)))) continue;
    lanes.push({ box, across: side === 'E' || side === 'W', ends: other ? [machine, other] : [machine], order: draw(seed, box.x, box.y, CHANNEL.closure) });
  }
  lanes.sort((a, b) => a.order - b.order || a.box.y - b.box.y || a.box.x - b.box.x);
  const closures: { lane: Lane; strip: Box; bridge: boolean }[] = [];
  const walkable = at.reached(hub);
  for (const lane of lanes) {
    const { box, across, ends } = lane, span = across ? box.h : box.w;
    const row = Math.floor(draw(seed, box.x, box.y, CHANNEL.row) * (span - 2)) + 1;
    const bridge = ends.length === 2 && ends.every(m => m.form === 'hall' || m.form === 'press') && draw(seed, box.x, box.y, CHANNEL.bridge) < BRIDGED;
    // A bridge leaves a cell of each machine's face showing, so a joined pair keeps its outline.
    const strip: Box = bridge ? across ? { ...box, y: box.y + 1, h: span - 2 } : { ...box, x: box.x + 1, w: span - 2 }
      : across ? { ...box, y: box.y + row, h: 1 } : { ...box, x: box.x + row, w: 1 };
    const cells = cellsOf(strip);
    if (!stands(strip) || cells.some(c => kept.has(key(c.x, c.y)))) continue;
    if (at.closes(cells, hub, walkable)) closures.push({ lane, strip, bridge });
  }
  // Closing every lane that can be leaves a tree beside the roads; the last few open again as loops.
  const reopened = closures.splice(Math.ceil(closures.length * (1 - LOOPS)));
  reopened.forEach(({ strip }) => at.release(cellsOf(strip)));
  const closing = canvas.stage(), offered: { cells: Cell[]; bridge: boolean }[] = [];
  for (const { lane, strip, bridge } of closures) {
    const label = `works-${bridge ? 'bridge' : 'pipes'}-${offered.length + 1}`;
    let elements: RegionElement[];
    if (bridge) elements = placedElements(expectPlaced(WORKS_MACHINE.build({ w: strip.w, h: strip.h, form: 'hall', appearance: BED }, size)), label, strip.x, strip.y, size);
    else {
      // The rack runs on into each machine's slot and is cut back to its surface, so it meets a round tank too.
      const low = lane.ends.find(m => lane.across ? m.x < strip.x : m.y < strip.y), high = lane.ends.find(m => lane.across ? m.x > strip.x : m.y > strip.y);
      const run = lane.across
        ? { x: low ? low.x + Math.floor(low.w / 2) : strip.x, y: strip.y, w: 0, h: 1 } : { x: strip.x, y: low ? low.y + Math.floor(low.h / 2) : strip.y, w: 1, h: 0 };
      if (lane.across) run.w = (high ? high.x + Math.ceil(high.w / 2) : strip.x + strip.w) - run.x; else run.h = (high ? high.y + Math.ceil(high.h / 2) : strip.y + strip.h) - run.y;
      elements = placedElements(expectPlaced(PIPE_RACK.build({ length: lane.across ? run.w : run.h, turned: !lane.across }, size)), label, run.x, run.y, size).map(element => {
        const pieces = element.template.parts.flatMap(part => part.part === 'obstacle'
          ? construct([transform(part.shape, element.x, element.y)]).subtract(lane.ends.flatMap(m => m.shapes)).pieces() : []);
        return { ...element, template: { ...element.template, parts: pieces.map(piece => ({ part: 'obstacle' as const, kind: 'pipe' as const, shape: transform(piece, -element.x, -element.y) })) } };
      });
    }
    const committed = closing.canvas.commit({ elements, areas: [world(strip)] });
    if (committed) offered.push({ cells: cellsOf(strip), bridge }); else at.release(cellsOf(strip));
  }
  const closed = closing.flush();
  offered.forEach(({ cells }, i) => { if (!closed[i]) at.release(cells); });

  // ── The fence ── the works is shut to the street except at its gates, where the brief lets it be.
  const fence = reachPerimeter(canvas, brief, { kind: 'chain-link', thickness: 0.125, minLength: 2, label: 'works-fence',
    avoid: [...approaches, ...canvas.elements.flatMap(element => elementShapes(element))] });

  // ── Barrels ── only in yards, away from the court: a lane is too narrow to share with one.
  const barrels = canvas.stage();
  let offeredBarrels = 0;
  for (const slot of yards) {
    if (offeredBarrels >= 4) break;
    const cell = { x: slot.x + Math.floor(draw(seed, slot.x, slot.y, CHANNEL.barrel) * slot.w), y: slot.y + Math.floor(draw(seed, slot.y, slot.x, CHANNEL.barrel) * slot.h) };
    if (hypot((cell.x + 0.5) * size - centre.x, (cell.y + 0.5) * size - centre.y) < 5 * size || kept.has(key(cell.x, cell.y))) continue;
    const shape = world({ ...cell, w: 1, h: 1 });
    if (barrels.canvas.fits(shape) && barrels.canvas.spaced(shape, size)
      && barrels.canvas.commit({ elements: placedElements(expectPlaced(EXPLOSIVE_BARREL.build({}, size)), `works-explosive-barrel-${offeredBarrels + 1}`, cell.x, cell.y, size) })) offeredBarrels++;
  }
  const explosiveBarrels = barrels.flush().filter(Boolean).length;

  // ── Stock ── in the yards, where the gap round each group keeps it off the lanes.
  const stocked: Record<string, number> = { laydown: stockSpareGround(brief, canvas, 'works') };

  // ── Loot ── very little and basic (17.8). A starred case, sometimes, and only well inside a dead end.
  const elements = [...canvas.elements];
  const coreElements: CoreElementSite[] = wanted ? [{ kind: 'extra-charger', ...centre }] : [];
  const stripsClosed = new Set(offered.filter((_, i) => closed[i]).map(o => o.cells[0]).map(c => key(c!.x, c!.y)));
  const blind = blindGround(at, lanes.map(laneMiddle).filter(strip => !stripsClosed.has(key(strip.x, strip.y)) && cellsOf(strip).every(c => !at.taken(c.x, c.y))), [...hub, ...gates]);
  const inside = (c: LootCandidate) => blind.get(key(Math.floor(c.x / size), Math.floor(c.y / size))) ?? 0;
  const requests: LootPlacementRequest[] = [
    ...(draw(seed, 0, 0, CHANNEL.starred) < STARRED ? [{ id: 'starred', table: 'general' as const, labels: ['tool'], container: 'starred-case' as const,
      spots: ['alcove', 'hallway-end', 'cover'] as const, accepts: (c: LootCandidate) => inside(c) >= DEEP }] : []),
    { id: 'battery', table: 'starter', labels: ['battery'], spots: ['hallway-end', 'alcove', 'cover'], accepts: c => inside(c) > 0 },
    { id: 'supply', table: 'starter', labels: ['consumable'], spots: ['alcove', 'hallway-end'] },
    { id: 'loose-ammo', table: 'starter', labels: ['ammo'], spots: ['hallway-end', 'alcove', 'cover'] },
  ];
  const loot = placeExplicitLoot(brief, elements, requests, { coreElements, avoid: standingRoom([{ ...centre, radius: 2 * size, reach: size / 2 }]) });
  // A lamp at each gate, up to three presses glowing hot, and the court lit cold. The roads between stay dark, so no light draws the way in.
  const lit = moodLights(brief, () => [
    ...served.flatMap(({ blocks }): MoodLight[] => {
      // Over the road where it first runs straight on from the gate, whose own way in often faces a machine.
      const way = [...blocks].reverse(), step = (i: number) => key(way[i + 1]!.x - way[i]!.x, way[i + 1]!.y - way[i]!.y);
      const at = way.findIndex((_, i) => i + 4 < way.length && [1, 2, 3].every(n => step(i + n) === step(i)));
      if (at < 0) return [];
      const { x, y } = way[at]!, dx = way[at + 1]!.x - x, dy = way[at + 1]!.y - y;
      return clearLamp(brief, elements, { shape: lamp(x + 1, y + 1, dx > 0 ? 'E' : dx < 0 ? 'W' : dy > 0 ? 'S' : 'N', 9, 5), tint: 'sodiumAmber', intensity: 0.45, brightness: 1.9 });
    }),
    ...(brief.parameters?.sceneLighting === 'on'
      ? pressLights([...new Set(machines.values())].filter(m => m.form === 'press'))
      : [...new Set(machines.values())].filter(m => m.form === 'press').slice(0, 3).map(({ x, y, w, h }): MoodLight => ({ shape: { x, y, w, h }, tint: 'hotOrange', intensity: 0.55, brightness: 1.6, edge: 1.5 }))),
    { shape: court, tint: 'electricTurquoise', intensity: 0.5, edge: 0.15 },
  ]);
  const result = builtRegion(brief, [...elements, ...lit], loot, coreElements, {
    machines: new Set(machines.values()).size, pipes: offered.filter((o, i) => closed[i] && !o.bridge).length, bridges: offered.filter((o, i) => closed[i] && o.bridge).length,
    roads: served.length, fences: fence.elements.length, blind: blind.size, deepest: Math.max(0, ...blind.values()),
    ...(explosiveBarrels ? { explosiveBarrels } : {}), ...stocked,
  });
  // Burners vent from press beds and tanks. A long service building can watch a lane.
  return attestPortalConnectivity(placeHazardSites(result, () => ({
    witness: canvas.witness,
    anchors: [...new Set(machines.values())].map(box => ({
      box, kinds: box.form === 'press' || box.form === 'tank' ? ['flame', 'mine'] : ['turret', 'mine'],
    })),
  })));
}

/** Heat belongs to a press's working bed and middle body. Separate hot machines with cold service lanes. */
function pressLights(presses: readonly Box[]): MoodLight[] {
  const selected: Box[] = [];
  for (const press of presses) {
    const { x, y, w, h } = press;
    if (selected.some(p => hypot(p.x + p.w / 2 - x - w / 2, p.y + p.h / 2 - y - h / 2) < 9)) continue;
    selected.push(press);
    if (selected.length === 3) break;
  }
  return selected.flatMap(({ x, y, w, h }): MoodLight[] => [
    { shape: { x: x + 0.3, y: y + 0.3, w: w - 0.6, h: h - 0.6 }, tint: 'sodiumAmber', intensity: 0.28, brightness: 1.25, edge: 0.8 },
    { shape: w >= h ? { x: x + w / 4, y: y + 0.25, w: w / 2, h: h - 0.5 } : { x: x + 0.25, y: y + h / 4, w: w - 0.5, h: h / 2 },
      tint: 'hotOrange', intensity: 0.5, brightness: 1.65, edge: 0.35 },
  ]);
}

/** The row or column across the middle of a lane, which closes it. */
const laneMiddle = ({ box, across }: { box: Box; across: boolean }): Box => across
  ? { x: box.x, y: box.y + Math.floor(box.h / 2), w: box.w, h: 1 } : { x: box.x + Math.floor(box.w / 2), y: box.y, w: 1, h: box.h };

/** `strip` less the cells the region doesn't own, as whole strips along its length: a road may start in its gate's margin, or skirt a notch. */
function clipToOwned(strip: Box, owned: ReadonlySet<string>): Box[] {
  const alongX = strip.w >= strip.h, length = alongX ? strip.w : strip.h, slice = (j: number) => alongX ? { x: strip.x + j, y: strip.y, w: 1, h: strip.h } : { x: strip.x, y: strip.y + j, w: strip.w, h: 1 };
  const runs: { from: number; count: number }[] = [];
  for (let j = 0; j < length; j++) if (cellsOf(slice(j)).every(c => owned.has(key(c.x, c.y)))) {
    const last = runs.at(-1);
    if (last && last.from + last.count === j) last.count++; else runs.push({ from: j, count: 1 });
  }
  return runs.map(({ from, count }) => alongX ? { x: strip.x + from, y: strip.y, w: count, h: strip.h } : { x: strip.x, y: strip.y + from, w: strip.w, h: count });
}
