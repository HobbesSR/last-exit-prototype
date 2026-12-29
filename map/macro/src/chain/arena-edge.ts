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
import type { ChainLibrary } from "./library.ts";
import type { ChainParams } from "./types.ts";
import { planTiles, zonePlan } from "./zone-plan.ts";
import type { ZonePlan } from "./zone-plan.ts";

const S = CHAIN_TILE_SIZE;
export const EDGE_CLASS = "edge";
export const EDGE_TILE = "arena-edge";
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
  const made = { added, beyond };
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

const knownPanels = new Map<string, { x: number; y: number }[]>();

/** The curve as a closed ring of straight panels of about equal length, in cells, turning clockwise (y down). */
function arenaPanels(params: ArenaEdgeParams): { x: number; y: number }[] {
  const key = `${params.arenaEdge}:${params.zoneWidth}x${params.zoneHeight}`;
  let ring = knownPanels.get(key);
  if (ring) return ring;
  // Lay out the first quarter, which starts at the east tip, and mirror it, so the edge is symmetric.
  const outline = arenaOutline(params)!, quarter = outline.slice(0, curve.points.length);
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
  const { columns, rows } = mapTiles(params), flip = (list: typeof points, x: boolean, y: boolean) =>
    list.map((p) => ({ x: x ? columns * S - p.x : p.x, y: y ? rows * S - p.y : p.y }));
  const back = [...points].reverse();
  ring = [points, flip(back, true, false), flip(points, true, true), flip(back, false, true)].flatMap((part) => part.slice(0, -1));
  knownPanels.set(key, ring);
  return ring;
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
 * `library` with the edge's class and tile. An edge region is the `edge` type's, which builds the arena's outer wall;
 * its own tile family is still to come (#2225). The tile states nothing, so it meets any neighbour.
 */
export function withArenaEdge(library: ChainLibrary): ChainLibrary {
  return {
    ...library,
    cellClasses: { ...library.cellClasses, [EDGE_CLASS]: { regionType: "edge" } },
    tiles: [...library.tiles, { id: EDGE_TILE, defaultCellClass: EDGE_CLASS, orientations: [0], fillable: false }],
  };
}
