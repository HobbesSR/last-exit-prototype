/**
 * The curved arena edge (55, #2225), experimental and off unless the params state an `arenaEdge` other than `stepped`.
 * The plan's occupied zones stay whole as the map's core, and every other tile the curve reaches joins
 * them: tiles along the curve are locked to the edge design before the solve, and the fill places the
 * rest. A cell of an added tile whose centre lies beyond the curve is outside the map.
 *
 * The curve is the baked points of `content/arena-curve.json` joined by straight lines, stretched to the
 * map's half-extents. That is its one definition: nothing evaluates the superellipse it came from.
 * `inscribed` leaves it there, so the end zones' corners stand past it. `enclosing` scales it up to pass
 * through those corners, and the map's grid grows by a margin that holds its tips.
 */
import curve from "../../content/arena-curve.json" with { type: "json" };
import { CHAIN_TILE_SIZE } from "./library.ts";
import type { ChainLibrary, ChainTileDesign } from "./library.ts";
import type { ChainParams } from "./types.ts";
import { planTiles, zonePlan } from "./zone-plan.ts";
import type { ZonePlan } from "./zone-plan.ts";

const S = CHAIN_TILE_SIZE;
/**
 * The band's cell classes. The first section of each joined piece of it is `edge`, and those after it take the other two in
 * turn, so neighbours along the curve are regions of their own. Those two ask their builder for a wall across, by the cut
 * they start at, so every cut has one and no two walls shut the ground between them.
 */
export const EDGE_CLASSES = ["edge", "edge-odd", "edge-even"] as const;
/** The band's tile. A design's id adds its class and the sides it closes: `arena-edge/edge/ne`. */
export const EDGE_TILE = "arena-edge";
/**
 * About how much of the curve one section of the band covers, in cells, by the zones' height in tiles: 30 on the smallest map
 * and 60 on the largest. Every cut closes ground the solve has to work round, and cuts as close on a large map stall it (42.101).
 */
const sectionLength = (zoneHeight: number): number => 15 + 2.5 * zoneHeight;
/** How far from a cut a tile's inner sides are closed, in cells: on the side its wall across stands, and on the other. */
const WALLED = 12, BEYOND = 6;
/** The inner sides every section keeps open, nearest its middle, or a short one could have no way out. */
const OPEN_SIDES = 3;
/** About how long one straight panel of the edge is, in cells, and how near a region it must pass to be in its brief. */
const PANEL = 6, NEAR = 3;
/** The fewest cells between the map's outside and the added tiles behind the edge band. */
const BAND = 4;

export type ArenaEdgeParams = Pick<ChainParams, "zoneWidth" | "zoneHeight" | "arenaEdge">;

export interface ArenaEdge {
  /** The tiles the curve adds to the plan's zones, by `x,y`: `edge` along the curve, `fill` behind it. */
  added: ReadonlyMap<string, "edge" | "fill">;
  /** The added tiles' cells that lie beyond the curve, by flat index: outside the map. */
  beyond: ReadonlySet<number>;
  /** The design each `edge` tile is locked to, by `x,y`. */
  designs: ReadonlyMap<string, string>;
}

/** How far out the curve is at `v`, both in half-extents: its `u` there, or -1 beyond its tip. */
function reachAt(v: number): number {
  const points = curve.points as [number, number][];
  if (v > 1) return -1;
  let i = 1;
  while (points[i]![1] < v) i++;
  const [u0, v0] = points[i - 1]!, [u1, v1] = points[i]!;
  return u0 + (u1 - u0) * (v - v0) / (v1 - v0);
}

/** The map's grid in tiles, and the margin round the plan's own grid, which only an enclosing curve needs. */
export interface MapTiles { columns: number; rows: number; marginX: number; marginY: number }
export function mapTiles(params: ArenaEdgeParams, plan: ZonePlan = zonePlan(params)): MapTiles {
  const { columns, rows } = planTiles(plan, params), past = (scaleOf(params, plan) - 1) / 2;
  const marginX = Math.ceil(past * columns), marginY = Math.ceil(past * rows);
  return { columns: columns + 2 * marginX, rows: rows + 2 * marginY, marginX, marginY };
}

/** The plan's own zone grid in cells, inside any margin: what the zones' tiers divide into fifths (14.1). */
export function planGrid(params: ArenaEdgeParams): { x: number; y: number; w: number; h: number } {
  const plan = zonePlan(params), { columns, rows } = planTiles(plan, params), { marginX, marginY } = mapTiles(params, plan);
  return { x: marginX * S, y: marginY * S, w: columns * S, h: rows * S };
}

const rounded = (params: ArenaEdgeParams): boolean => (params.arenaEdge ?? "stepped") !== "stepped";

/** The curve's size in half-extents: 1 inscribed, or what takes it through the end zones' outer corners. */
function scaleOf({ arenaEdge }: ArenaEdgeParams, plan: ZonePlan): number {
  if (arenaEdge !== "enclosing") return 1;
  // An end zone's corner is at (1, 1 / rows). The curve meets the ray to it on the segment its slope falls in.
  const points = curve.points as [number, number][], slope = 1 / plan.rows;
  let i = 1;
  while (points[i]![1] < slope * points[i]![0]) i++;
  const [u0, v0] = points[i - 1]!, [u1, v1] = points[i]!, before = slope * u0 - v0, after = v1 - slope * u1;
  return 1 / (u0 + (u1 - u0) * before / (before + after));
}

const known = new WeakMap<ZonePlan, Map<string, ArenaEdge>>();

/** What the curve adds to the map these params give, or undefined when its edge is stepped. */
export function arenaEdge(params: ArenaEdgeParams, plan: ZonePlan = zonePlan(params)): ArenaEdge | undefined {
  if (!rounded(params)) return undefined;
  const { zoneWidth, zoneHeight } = params, key = `${params.arenaEdge}:${zoneWidth}x${zoneHeight}`;
  let ofPlan = known.get(plan);
  if (!ofPlan) known.set(plan, ofPlan = new Map());
  const found = ofPlan.get(key);
  if (found) return found;
  const { columns, rows, marginX, marginY } = mapTiles(params, plan), width = columns * S, height = rows * S;
  // The curve's own extents are the plan's grid scaled, about the same centre as the map's.
  const own = planTiles(plan, params), scale = scaleOf(params, plan), across = own.columns * S * scale, down = own.rows * S * scale;
  const reach = Array.from({ length: height }, (_, y) => reachAt(Math.abs(2 * y + 1 - height) / down) * across);
  const inside = (x: number, y: number) => Math.abs(2 * x + 1 - width) <= reach[y]!;
  const core = (x: number, y: number) => plan.occupied(Math.floor((x - marginX) / zoneWidth), Math.floor((y - marginY) / zoneHeight));

  const cut = new Map<string, number[]>();
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
    if (core(x, y)) continue;
    const out: number[] = [];
    for (let cy = y * S; cy < (y + 1) * S; cy++) for (let cx = x * S; cx < (x + 1) * S; cx++)
      if (!inside(cx, cy)) out.push(cy * width + cx);
    if (out.length < S * S) cut.set(`${x},${y}`, out);
  }
  // The band is every added tile with the map's outside within `BAND` cells, corners included. That keeps it joined
  // side to side where the curve steps diagonally from one tile to the next, with room for the wall and a way past it.
  const outside = (cx: number, cy: number) => {
    const x = Math.floor(cx / S), y = Math.floor(cy / S);
    return x < 0 || y < 0 || x >= columns || y >= rows || !core(x, y) && (!cut.has(`${x},${y}`) || !inside(cx, cy));
  };
  const added = new Map<string, "edge" | "fill">(), beyond = new Set<number>();
  for (const [tile, out] of cut) {
    const [x, y] = tile.split(",").map(Number) as [number, number];
    let edge = out.length > 0;
    for (let cy = y * S - BAND; cy < (y + 1) * S + BAND && !edge; cy++)
      for (let cx = x * S - BAND; cx < (x + 1) * S + BAND && !edge; cx++) edge = outside(cx, cy);
    added.set(tile, edge ? "edge" : "fill");
    for (const cell of out) beyond.add(cell);
  }
  const made = { added, beyond, designs: sectioned(params, plan, added, (tile) => { const [x, y] = tile.split(",").map(Number) as [number, number]; return core(x, y); }) };
  ofPlan.set(key, made);
  return made;
}

/** The curve itself, in cells, as a closed outline for tools to draw. Undefined when the edge is stepped. */
export function arenaOutline(params: ArenaEdgeParams, plan: ZonePlan = zonePlan(params)): { x: number; y: number }[] | undefined {
  if (!rounded(params)) return undefined;
  const map = mapTiles(params, plan), own = planTiles(plan, params), scale = scaleOf(params, plan);
  const x = map.columns * S / 2, y = map.rows * S / 2, a = own.columns * S / 2 * scale, b = own.rows * S / 2 * scale;
  const quarter = curve.points as [number, number][], back = [...quarter].reverse();
  return ([[1, 1, quarter], [-1, 1, back], [-1, -1, quarter], [1, -1, back]] as const).flatMap(([sx, sy, points]) =>
    points.slice(0, -1).map(([u, v]) => ({ x: x + sx * u * a, y: y + sy * v * b })));
}

const knownPanels = new WeakMap<ZonePlan, Map<string, { x: number; y: number }[]>>();

/** The curve as a closed ring of straight panels of about equal length, in cells, turning clockwise (y down). */
function arenaPanels(params: ArenaEdgeParams, plan: ZonePlan = zonePlan(params)): { x: number; y: number }[] {
  const key = `${params.arenaEdge}:${params.zoneWidth}x${params.zoneHeight}`;
  let ofPlan = knownPanels.get(plan);
  if (!ofPlan) knownPanels.set(plan, ofPlan = new Map());
  let ring = ofPlan.get(key);
  if (ring) return ring;
  // Lay out the first quarter, which starts at the east tip, and mirror it, so the edge is symmetric.
  const outline = arenaOutline(params, plan)!, quarter = outline.slice(0, curve.points.length);
  const lengths = quarter.slice(1).map((p, i) => Math.sqrt((p.x - quarter[i]!.x) * (p.x - quarter[i]!.x) + (p.y - quarter[i]!.y) * (p.y - quarter[i]!.y)));
  const total = lengths.reduce((sum, length) => sum + length, 0), count = Math.round(total / PANEL), points = [quarter[0]!];
  let walked = 0;
  lengths.forEach((length, i) => {
    while (points.length < count && points.length * total / count <= walked + length) {
      const t = (points.length * total / count - walked) / length, a = quarter[i]!, b = quarter[i + 1]!;
      points.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
    walked += length;
  });
  points.push(quarter.at(-1)!);
  const { columns, rows } = mapTiles(params, plan), flip = (list: typeof points, x: boolean, y: boolean) =>
    list.map((p) => ({ x: x ? columns * S - p.x : p.x, y: y ? rows * S - p.y : p.y }));
  const back = [...points].reverse();
  ring = [points, flip(back, true, false), flip(points, true, true), flip(back, false, true)].flatMap((part) => part.slice(0, -1));
  ofPlan.set(key, ring);
  return ring;
}

const SIDES = [["n", 0, -1], ["e", 1, 0], ["s", 0, 1], ["w", -1, 0]] as const;
const designId = (cellClass: string, closed: string): string => `${EDGE_TILE}/${cellClass}/${closed}`;

/**
 * The band cut into sections. A region keeps its portals joined inside itself, so a band of one region could be walked
 * from end to end. Neighbouring sections close the seam between them, and their inner sides near it, so a wall can run
 * from the curve to ground nobody promised, and the way on is through the regions behind.
 */
function sectioned(params: ArenaEdgeParams, plan: ZonePlan, added: ReadonlyMap<string, "edge" | "fill">, core: (tile: string) => boolean): Map<string, string> {
  const ring = arenaPanels(params, plan), starts: number[] = [];
  let round = 0;
  const lengths = ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length]!, length = Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y));
    starts.push(round); round += length;
    return length;
  });
  /** How far round the curve the point nearest a tile's centre is, in cells. */
  const along = (tile: string): number => {
    const [x, y] = tile.split(",").map((n) => (Number(n) + 0.5) * S) as [number, number];
    let best = Infinity, at = 0;
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]!, dx = b.x - a.x, dy = b.y - a.y, length = lengths[i]!;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (length * length))), px = x - a.x - dx * t, py = y - a.y - dy * t;
      if (px * px + py * py < best) { best = px * px + py * py; at = starts[i]! + t * length; }
    });
    return at;
  };
  const beside = (tile: string) => { const [x, y] = tile.split(",").map(Number) as [number, number]; return SIDES.map(([side, dx, dy]) => [side, `${x + dx},${y + dy}`] as const); };
  const designs = new Map<string, string>(), isEdge = (tile: string) => added.get(tile) === "edge";
  for (const first of [...added.keys()].filter(isEdge)) {
    if (designs.has(first)) continue;
    // One joined piece of the band, in order round the curve from wherever its widest gap ends.
    const piece = [first], found = new Set(piece);
    for (const tile of piece) for (const [, next] of beside(tile)) if (isEdge(next) && !found.has(next)) { found.add(next); piece.push(next); }
    const at = new Map(piece.map((tile) => [tile, along(tile)])), order = [...at.values()].sort((a, b) => a - b);
    let from = order[0]!, widest = 0;
    order.forEach((p, i) => { const gap = i ? p - order[i - 1]! : p + round - order.at(-1)!; if (gap > widest) { widest = gap; from = p; } });
    for (const [tile, p] of at) at.set(tile, p < from ? p + round - from : p - from);
    const span = Math.max(...at.values()) + S, count = Math.max(1, Math.round(span / sectionLength(params.zoneHeight))), length = span / count;
    const sectionOf = (tile: string) => Math.min(count - 1, Math.floor((at.get(tile)! + S / 2) / length));
    // How far a tile is from its section's cuts, as a share of the ground closed beside each: its inner sides are open from 1.
    const clear = (tile: string) => {
      const section = sectionOf(tile), here = at.get(tile)! + S / 2 - section * length;
      return Math.min(section > 0 ? here / WALLED : Infinity, section < count - 1 ? (length - here) / BEYOND : Infinity);
    };
    const open = new Set<string>(), inner = (next: string) => !isEdge(next) && (added.has(next) || core(next));
    for (let section = 0; section < count; section++) {
      const sides = piece.filter((tile) => sectionOf(tile) === section).flatMap((tile) => beside(tile).filter(([, next]) => inner(next))
        .map(([side]) => ({ key: `${tile}${side}`, clear: clear(tile) }))).sort((a, b) => b.clear - a.clear);
      sides.forEach((side, i) => { if (side.clear >= 1 || i < OPEN_SIDES) open.add(side.key); });
    }
    for (const tile of piece) {
      const section = sectionOf(tile);
      const closed = beside(tile).filter(([side, next]) => isEdge(next) ? sectionOf(next) !== section : inner(next) && !open.has(`${tile}${side}`)).map(([side]) => side).join("");
      designs.set(tile, designId(EDGE_CLASSES[section && 2 - section % 2]!, closed));
    }
  }
  return designs;
}

/**
 * The stretches of the edge near `cells`, as lines of points in cells, for an edge region's brief: every panel that
 * passes within `NEAR` cells of one, and one more at each end so that its turn is known.
 */
export function edgeNear(params: ArenaEdgeParams, cells: readonly { x: number; y: number }[]): { x: number; y: number }[][] {
  if (!rounded(params)) return [];
  const ring = arenaPanels(params), n = ring.length, point = (i: number) => ring[(i + n) % n]!;
  const near = ring.map((a, i) => {
    const b = point(i + 1), dx = b.x - a.x, dy = b.y - a.y, squared = dx * dx + dy * dy;
    return cells.some((c) => {
      const x = c.x + 0.5 - a.x, y = c.y + 0.5 - a.y, t = Math.max(0, Math.min(1, (x * dx + y * dy) / squared));
      return (x - dx * t) * (x - dx * t) + (y - dy * t) * (y - dy * t) <= NEAR * NEAR;
    });
  });
  const lines: { x: number; y: number }[][] = [];
  for (let i = 0; i < n; i++) if (near[i] && !near[(i + n - 1) % n]) {
    let last = i;
    while (near[(last + 1) % n] && last < i + n) last++;
    lines.push(Array.from({ length: last - i + 4 }, (_, k) => ({ ...point(i - 1 + k) })));
  }
  return lines;
}

/**
 * `library` with the band's classes and tiles. An edge region is the `edge` type's, which builds the arena's outer wall.
 * A side is closed, a not-passable hint all along, or states nothing, so it meets any neighbour.
 */
export function withArenaEdge(library: ChainLibrary): ChainLibrary {
  const LINE = { n: "h:0", e: `v:${S}`, s: `h:${S}`, w: "v:0" } as const;
  const tiles = EDGE_CLASSES.flatMap((cellClass) => Array.from({ length: 1 << SIDES.length }, (_, mask): ChainTileDesign => {
    const closed = SIDES.map(([side]) => side).filter((_, i) => mask & 1 << i);
    const segments = Object.fromEntries(closed.flatMap((side) => Array.from({ length: S }, (_, k) => [`${LINE[side]},${k}`, { passability: "not-passable-hint" as const }])));
    return { id: designId(cellClass, closed.join("")), defaultCellClass: cellClass, ...(closed.length && { segments }), orientations: [0], fillable: false };
  }));
  return {
    ...library,
    cellClasses: { ...library.cellClasses, ...Object.fromEntries(EDGE_CLASSES.map((cellClass) => [cellClass, { regionType: "edge", ...(cellClass !== "edge" && { params: { crossing: true } }) }])) },
    tiles: [...library.tiles, ...tiles],
  };
}
