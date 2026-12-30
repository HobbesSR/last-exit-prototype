import { polygon, bounds, type Shape } from '../../../shared/shape.ts';
import type { ColourName } from '../../../shared/appearance-names.ts';
import type { Vec2 } from '../../../shared/types.ts';
import {
  attestPortalConnectivity, hazardBeside, placeHazardSites, builtRegion, commitEach, commonGroundLoot, createFillMask, createRegionMask, elementShapes, rng, OPEN_GROUND_CELLS_PER_SITE,
  type BuiltRegion, type CanvasAssembly, type Cell, type RegionBrief, type RegionElement,
} from '../sdk.ts';
import { ownedOf, stretchesOf } from '../hints.ts';
import { buildBays, type Crossing, type PierFace } from './edge-bays.ts';
import { coverPockets } from './cover.ts';
import { liveCord, unfilledRegion } from './scatter.ts';

/*
 * The `edge` region type (54.1, #2225): the arena's outer wall. The brief's `outline` is the stretch of the map's curve
 * near the region, as straight panels. The wall stands along it, just far enough inside to pass clear of the cells the
 * curve cuts away, with a pier at each turn and dark backing over the ground behind it, so the map's stepped outside is
 * out of reach and the wall reads as the face of the solid beyond. Spurs and heaps come out of it (`edge-bays.ts`), and
 * `cover`'s pockets stand in front. Without an outline there is nothing to follow, and
 * the region is open ground.
 *
 * The outside is solid wherever the wall gives way, so the wall never has to be complete. It leaves out what would stand
 * off the fill, and the live cord (20.10) refuses what would cut a portal off.
 */

/** Cells from the curve to the wall's outer face. A cell is on the map when its centre is inside the curve, so a cut cell reaches in by up to half its diagonal, 0.71. */
const SETBACK = 0.75;
/** Cells through the wall, and how far a pier stands out past its inner face. */
const THICK = 0.5, PIER_OUT = 0.4;
/** Half a pier's width along the wall, in cells. */
const PIER_HALF = 0.5;
/** Loot stays this far inside the curve, clear of the wall and its piers. */
const LOOT_INSIDE = 2;
/** How densely cover's pockets stand on the ground the spurs leave, as `cover`'s own `density`. */
const COVER = 0.8;
/** World units between a pier or the backing and the wall. Corners are rounded to thousandths, and separate pieces may not share ground. */
const JOINT = 0.01;
/** How far past the end of a run, in cells, to look for the line another region's ground starts at. */
const SEAM = 1.5;
/** The wall is laid in slices this long, in cells, and a stretch shorter than a cell is left out unless it meets the next panel's. */
const SLICE = 0.25;

/** One straight panel of the curve: its length, and the unit vector into the map from it. */
interface Panel { a: Vec2; into: Vec2; length: number }

const round = (n: number): number => Math.round(n * 1000) / 1000;
const rounded = (p: Vec2): Vec2 => ({ x: round(p.x), y: round(p.y) });
const between = (p: Vec2, q: Vec2, t: number): Vec2 => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });

/** A line's panels. It runs with the map on its right, y down. */
function panelsOf(line: readonly Vec2[]): Panel[] {
  return line.slice(1).map((b, i) => {
    const a = line[i]!, dx = b.x - a.x, dy = b.y - a.y, length = Math.sqrt(dx * dx + dy * dy);
    return { a, into: { x: -dy / length, y: dx / length }, length };
  });
}

/** How far inside a line a point is: negative beyond the curve, which is convex. */
const depthAt = (panels: readonly Panel[], x: number, y: number): number =>
  Math.min(...panels.map(({ a, into }) => (x - a.x) * into.x + (y - a.y) * into.y));

/** The line moved `depth` into the map, meeting at its turns. */
function inset(line: readonly Vec2[], panels: readonly Panel[], depth: number): Vec2[] {
  return line.map((p, i) => {
    const u = (panels[i - 1] ?? panels[i]!).into, v = (panels[i] ?? panels[i - 1]!).into, share = depth / (1 + u.x * v.x + u.y * v.y);
    return { x: p.x + (u.x + v.x) * share, y: p.y + (u.y + v.y) * share };
  });
}

/** One convex solid of the wall. */
function solid(label: string, corners: readonly Vec2[], material: ColourName = 'coolConcrete'): CanvasAssembly {
  const points = corners.map(rounded), box = bounds(polygon(0, 0, points));
  const element: RegionElement = { label, x: box.x, y: box.y, template: { w: box.w, h: box.h, parts: [{ part: 'obstacle', kind: 'building',
    shape: polygon(0, 0, points.map(p => rounded({ x: p.x - box.x, y: p.y - box.y }))), appearance: { material } }] } };
  const shapes = elementShapes(element);
  return { elements: [element], areas: shapes, extents: shapes };
}

/** The area of a convex outline. */
const areaOf = (points: readonly Vec2[]): number =>
  Math.abs(points.reduce((sum, p, k) => { const q = points[(k + 1) % points.length]!; return sum + p.x * q.y - q.x * p.y; }, 0)) / 2;

/**
 * A run of wall from `s` to `t` of its panel, carried on to the line of the cell grid where another region's ground takes over,
 * so the two regions' walls meet there. `more` is how far along the panel to look for it.
 */
function toSeams(piece: (s: number, t: number) => Vec2[], s: number, t: number, more: number, size: number, fits: (corners: Vec2[]) => boolean, owned: (p: Vec2) => boolean): Vec2[] {
  const run = piece(s, t), far = Math.min(1, t + more), back = Math.max(0, s - more), cuts: Panel[] = [];
  /** The cut that leaves most of a longer run on this region's ground, if the end past the run is not all the region's. */
  const cutOf = (ahead: Vec2[], longer: Vec2[]): Panel | undefined => {
    if (ahead.every(owned)) return undefined;
    const box = bounds(polygon(0, 0, ahead)), lines: Panel[] = [];
    for (const way of [1, -1]) {
      for (let x = Math.ceil(box.x / size); x * size <= box.x + box.w; x++) lines.push({ a: { x: x * size, y: 0 }, into: { x: way, y: 0 }, length: 0 });
      for (let y = Math.ceil(box.y / size); y * size <= box.y + box.h; y++) lines.push({ a: { x: 0, y: y * size }, into: { x: 0, y: way }, length: 0 });
    }
    let best: Panel | undefined, most = areaOf(run);
    for (const line of lines) {
      const kept = clipBehind(longer, line, -JOINT), area = kept.length < 3 ? 0 : areaOf(kept);
      if (area > most && fits(kept)) { best = line; most = area; }
    }
    return best;
  };
  const end = far > t ? cutOf(piece(t, far), piece(s, far)) : undefined, start = back < s ? cutOf(piece(back, s), piece(back, t)) : undefined;
  if (end) cuts.push(end);
  if (start) cuts.push(start);
  const whole = cuts.reduce((points, cut) => clipBehind(points, cut, -JOINT), piece(start ? back : s, end ? far : t));
  return cuts.length && fits(whole) ? whole : run;
}

/** The wall along one line: each panel's stretches that stand wholly on fill, and the pier at each turn. */
function wallAlong(line: readonly Vec2[], panels: readonly Panel[], size: number, name: string, stands: (shape: Shape) => boolean, owned: (p: Vec2) => boolean): { runs: CanvasAssembly[]; piers: { pier: CanvasAssembly; face: PierFace }[] } {
  const outer = inset(line, panels, SETBACK * size), inner = inset(line, panels, (SETBACK + THICK) * size);
  const runs: CanvasAssembly[] = [], piers: { pier: CanvasAssembly; face: PierFace }[] = [];
  const fits = (corners: Vec2[]) => stands(polygon(0, 0, corners.map(rounded)));
  panels.forEach(({ length }, i) => {
    const piece = (s: number, t: number) => [between(outer[i]!, outer[i + 1]!, s), between(outer[i]!, outer[i + 1]!, t),
      between(inner[i]!, inner[i + 1]!, t), between(inner[i]!, inner[i + 1]!, s)];
    const slices = Math.max(1, Math.round(length / (SLICE * size)));
    for (let from = 0; from < slices;) {
      let to = from;
      while (to < slices && fits(piece(to / slices, (to + 1) / slices))) to++;
      // A stretch at a turn carries on the next panel's wall, however short it is.
      if (to > from && ((to - from) * length >= size * slices || from === 0 && i > 0 || to === slices && i < panels.length - 1)) runs.push(solid(`${name}-${i}-${from}`, toSeams(piece, from / slices, to / slices, SEAM * size / length, size, fits, owned)));
      from = Math.max(to, from + 1);
    }
  });
  // A pier stands against the wall's inner face, on the line that halves the turn.
  for (let i = 1; i < line.length - 1; i++) {
    const u = panels[i - 1]!.into, v = panels[i]!.into, x = u.x + v.x, y = u.y + v.y, length = Math.sqrt(x * x + y * y);
    const out = { x: x / length, y: y / length }, half = PIER_HALF * size;
    // The faces fall back from the turn on both sides, so a square base set at the turn stands clear of them.
    const corner = (side: number, depth: number) => ({ x: inner[i]!.x + out.x * depth - out.y * side, y: inner[i]!.y + out.y * depth + out.x * side });
    const rise = half * Math.sqrt(Math.max(0, 1 - (length / 2) * (length / 2))) / (length / 2) + JOINT;
    const far = rise + PIER_OUT * size;
    piers.push({ pier: solid(`${name}-pier-${i}`, [corner(half, rise), corner(-half, rise), corner(-half, far), corner(half, far)]),
      face: { name: `${name}-${i}`, at: corner(0, far + JOINT), out,
        next: { name: `${name}-${i}`, at: between(inner[i]!, inner[i + 1]!, 0.5), out: v } } });
  }
  return { runs, piers };
}

/** The half of a convex outline that lies no deeper than `depth` inside a panel. */
function clipBehind(points: readonly Vec2[], { a, into }: Panel, depth: number): Vec2[] {
  const over = points.map(p => (p.x - a.x) * into.x + (p.y - a.y) * into.y - depth);
  return points.flatMap((p, i) => {
    const j = (i + 1) % points.length, kept = over[i]! <= 0 ? [p] : [];
    return over[i]! < 0 !== over[j]! < 0 && over[i] !== 0 && over[j] !== 0 ? [...kept, between(p, points[j]!, over[i]! / (over[i]! - over[j]!))] : kept;
  });
}

/** Backing over the ground between the wall and the map's outside: for each panel, each row's run of cells behind it. */
function backing(line: readonly Vec2[], panels: readonly Panel[], cells: readonly Cell[], size: number, name: string): CanvasAssembly[] {
  const runs: { x: number; y: number; w: number }[] = [], depth = SETBACK * size - JOINT, pieces: CanvasAssembly[] = [];
  for (const { x, y } of [...cells].sort((a, b) => a.y - b.y || a.x - b.x)) {
    if ([[0, 0], [1, 0], [0, 1], [1, 1]].every(([dx, dy]) => depthAt(panels, (x + dx!) * size, (y + dy!) * size) >= depth)) continue;
    const last = runs.at(-1);
    if (last && last.y === y && last.x + last.w === x) last.w++; else runs.push({ x, y, w: 1 });
  }
  for (const { x, y, w } of runs) panels.forEach((panel, i) => {
    // Neighbouring panels' ground is parted by the line that halves their turn, on which a point is as deep in both.
    let points: Vec2[] = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + 1 }, { x, y: y + 1 }].map(p => ({ x: p.x * size, y: p.y * size }));
    points = clipBehind(points, panel, depth);
    for (const [j, turn] of [[i - 1, line[i]!], [i + 1, line[i + 1]!]] as const) {
      const other = panels[j];
      if (!other || points.length < 3) continue;
      const dx = panel.into.x - other.into.x, dy = panel.into.y - other.into.y, length = Math.sqrt(dx * dx + dy * dy);
      if (length > 0) points = clipBehind(points, { a: turn, into: { x: dx / length, y: dy / length }, length: 1 }, -JOINT);
    }
    if (points.length >= 3 && areaOf(points) > size) pieces.push(solid(`${name}-back-${i}-${x}-${y}`, points, 'slateShadow'));
  });
  return pieces;
}

/** What a wall across the region goes by, or nothing when there is no portal for it to stand before. */
function crossingOf(brief: RegionBrief): Crossing | undefined {
  if (!brief.portals.length) return undefined;
  const owned = ownedOf(brief), sides = new Set((brief.hints ?? []).flatMap(hint => stretchesOf(hint, owned)).map(({ cell, inward }) => `${cell.x},${cell.y}:${-inward.x},${-inward.y}`));
  const doors = new Set(brief.portals.flatMap(portal => stretchesOf(portal, owned)).map(({ cell }) => `${cell.x},${cell.y}`));
  return { hinted: (x, y, dx, dy) => sides.has(`${x},${y}:${dx},${dy}`), door: (x, y) => doors.has(`${x},${y}`) };
}

export function buildEdge(brief: RegionBrief): BuiltRegion {
  const lines = (brief.outline ?? []).map(line => ({ line, panels: panelsOf(line) }));
  if (!lines.length) return unfilledRegion(brief);
  const size = brief.cellSize, fill = createFillMask(brief), ground = createRegionMask(brief), cord = liveCord(brief, 'Edge');
  const walls = lines.map(({ line, panels }, i) => wallAlong(line, panels, size, `edge-wall-${i}`, shape => cord.fits(shape), p => ground.has(Math.floor(p.x / size), Math.floor(p.y / size))));
  // A refused batch is searched again in halves, so what can't stand on its own ground is dropped before the cord sees it.
  const stand = (pieces: CanvasAssembly[]) => {
    const fit = pieces.filter(({ areas }) => areas!.every(area => cord.fits(area))), kept = commitEach(cord, fit);
    return new Set(fit.filter((_, i) => kept[i]));
  };
  stand(walls.flatMap(wall => wall.runs));
  stand(lines.flatMap(({ line, panels }, i) => backing(line, panels, fill.cells, size, `edge-wall-${i}`)));
  const piers = walls.flatMap(wall => wall.piers), stood = stand(piers.map(({ pier }) => pier));
  buildBays(cord, piers.filter(({ pier }) => stood.has(pier)).map(({ face }) => face), ground, brief.seed, brief.parameters?.crossing === true ? crossingOf(brief) : undefined);
  const staged = cord.stage(), structures = cord.elements.length;
  coverPockets(staged.canvas, rng(brief.seed, 'edge-cover'), COVER);
  staged.flush();
  const elements = [...cord.elements], depth = (p: Vec2) => Math.min(...lines.map(({ panels }) => depthAt(panels, p.x, p.y)));
  const loot = commonGroundLoot(brief, elements, { cellsPerSite: OPEN_GROUND_CELLS_PER_SITE, accepts: p => depth(p) >= LOOT_INSIDE * size, requireApproach: true });
  return attestPortalConnectivity(placeHazardSites(builtRegion(brief, elements, loot), () => ({
    witness: cord.witness,
    anchors: elements.slice(structures).flatMap(e => (['turret', 'mine', 'spider'] as const).map(kind => hazardBeside(e, size, kind))),
  })));
}
