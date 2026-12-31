import { moodLights, type MoodLight } from '../mood.ts';
import { draw } from '../random.ts';
import { hypot } from '../../../shared/math.ts';
import { bounds, circle, rect, type Shape } from '../../../shared/shape.ts';
import type { Box, CommercialMarkAppearance, ObstacleAppearance, SurfaceAppearance, Vec2 } from '../../../shared/types.ts';
import { cellKey, compareCells, type Cell } from '../../kernel/cell.ts';
import {
  attestPortalConnectivity, placeHazardSites, builtRegion, connectedBays, createRegionMask, createSketch, demandShapes, elementShapes, expectPlaced, hunterClearance, largestRectangle, liveCord,
  perimeterRuns, placedElements, placeExplicitLoot, portalApproaches, reachPerimeter, rng, shapesOverlap, sketchBandShapes,
  type BuiltRegion, type RegionBrief, type RegionElement, type LootSite, type Side, type SketchBand,
} from '../sdk.ts';
import { classStyles, pickStyle } from '../building/styles.ts';
import { CAR_BODY, CAR_FORMS, CAR_PAINTS, DERELICT_CAR } from '../placeables/derelict-car.ts';
import { HALL_PILLAR } from '../placeables/hall-pillar.ts';
import { safeSiteId } from '../loot.ts';
import { buildCover } from './cover.ts';

export const HALL_PILLAR_APPEARANCE: ObstacleAppearance = Object.freeze<ObstacleAppearance>({
  material: 'coolConcrete',
  weathered: true,
  focalRim: { side: 'N' as const, color: 'storefrontTeal' },
});

/**
 * The lot is planned in squares this many cells across: a drive one square wide, and rows of spaces one square deep. It is
 * the chain's tile, so a hall's doors always open onto whole squares.
 */
const SQUARE = 6;
/** A parking space's width in cells (17.2.12). A square holds two. */
const SPACE = 3;
/** Cells from a space's head to a parked car's nose: room for a hunter to walk between it and a wall. */
const NOSE = SQUARE - CAR_BODY.long;
/** Cells from a space's head to the middle of a case left in it: a hunter still walks round it. */
const CASE_DEPTH = 1.75;
/** The width kept clear along the middle of the drive, in cells. */
const DRIVE_CLEAR = 4.5;
/** The most steps a search for the drive takes, shared between its starts. A 6 by 5 hall needs a few thousand. */
const DRIVE_STEPS = 12000;
const SIDES: Record<Side, Cell> = { N: { x: 0, y: -1 }, S: { x: 0, y: 1 }, W: { x: -1, y: 0 }, E: { x: 1, y: 0 } };
const OPPOSITE: Record<Side, Side> = { N: 'S', S: 'N', E: 'W', W: 'E' };

const step = (c: Cell, side: Side): Cell => ({ x: c.x + SIDES[side].x, y: c.y + SIDES[side].y });
const around = (c: Cell) => (Object.keys(SIDES) as Side[]).map(side => step(c, side));
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** How often a drive doubles back: it goes one way, crosses over and returns. This is what makes it a snake, not a staircase. */
function reversals(path: readonly Cell[]): number {
  const last = { x: 0, y: 0 };
  let count = 0;
  for (let i = 1; i < path.length; i++) {
    const dx = path[i]!.x - path[i - 1]!.x, dy = path[i]!.y - path[i - 1]!.y;
    if (dx) { if (last.x === -dx) count++; last.x = dx; } else { if (last.y === -dy) count++; last.y = dy; }
  }
  return count;
}

/**
 * The drive: a path of squares from one way in to another that never runs beside itself, so spaces fit between its legs.
 * Of those a bounded search finds, the one that leaves most squares to park in and fewest out of reach, meets
 * most ways in, and doubles back most.
 */
function driveThrough(squares: readonly Cell[], doors: readonly Cell[], shuffle: <T>(items: readonly T[]) => T[]): Cell[] {
  const has = new Set(squares.map(cellKey)), ends = new Set(doors.map(cellKey));
  const near = new Map(squares.map(c => [cellKey(c), shuffle(around(c).filter(n => has.has(cellKey(n))))]));
  const starts = [...new Map(doors.map(c => [cellKey(c), c])).values()];
  let best: { path: Cell[]; score: number } | undefined;
  for (const start of starts) {
    let left = Math.floor(DRIVE_STEPS / starts.length);
    const path = [start], on = new Set([cellKey(start)]);
    const visit = (): void => {
      if (--left < 0) return;
      const at = path.at(-1)!;
      // With one way in, the drive may end anywhere.
      if (path.length > 1 && (starts.length < 2 || ends.has(cellKey(at)))) {
        const served = new Set(path.flatMap(c => near.get(cellKey(c))!.map(cellKey)).filter(k => !on.has(k)));
        const score = served.size - 2 * (squares.length - path.length - served.size) + 9 * reversals(path) + 4 * starts.filter(d => on.has(cellKey(d))).length;
        if (!best || score > best.score) best = { path: [...path], score };
      }
      for (const next of near.get(cellKey(at))!) {
        const key = cellKey(next);
        if (on.has(key) || near.get(key)!.some(n => on.has(cellKey(n)) && cellKey(n) !== cellKey(at))) continue;
        path.push(next); on.add(key);
        visit();
        path.pop(); on.delete(key);
      }
    };
    visit();
  }
  return best?.path ?? [];
}

/** One parking space: its box, the way its head points, and whether another lane lies beyond its head. */
interface Space { box: Box; head: Side; through: boolean }
/** A straight run of spaces, all backing onto the same leg of the drive. */
interface Row { box: Box; head: Side; through: boolean; spaces: Space[] }

/**
 * A hall as a covered car park (#1831, 54.1): one drive winds from a way in to another, marked spaces line both sides
 * of it, slim pillars stand at the corners of spaces, and derelict vehicles fill about half of them, some with a trunk
 * to search.
 *
 * It is all indoors. Walls stand along every edge but the ways in, and one roof covers the whole region, so stepping up to
 * any door opens all of it at once. Ground with no room for the drive and three spaces is `cover`.
 */
export function buildHall(brief: RegionBrief): BuiltRegion {
  // Sorted, so the plan doesn't depend on the order the brief lists its cells in.
  const cells = [...brief.cells].sort(compareCells), size = brief.cellSize, random = rng(brief.seed, `${brief.id}:car-park`);
  const owned = createRegionMask({ cells: brief.cells, cellSize: size });
  const primary = largestRectangle(owned, SQUARE, SQUARE);
  if (!primary) return buildCover(brief);
  const world = (b: Box) => rect(b.x * size, b.y * size, b.w * size, b.h * size);
  const cellsIn = (b: Box): Cell[] => Array.from({ length: b.w * b.h }, (_, i) => ({ x: b.x + i % b.w, y: b.y + Math.floor(i / b.w) }));
  const boxOf = (c: Cell): Box => ({ x: c.x * SQUARE + primary.x % SQUARE, y: c.y * SQUARE + primary.y % SQUARE, w: SQUARE, h: SQUARE });
  const squareAt = (c: Cell): Cell => ({ x: Math.floor((c.x - primary.x % SQUARE) / SQUARE), y: Math.floor((c.y - primary.y % SQUARE) / SQUARE) });

  // ── The drive ── over the region's whole squares, between the ways in.
  const squares = [...new Map(cells.map(c => [cellKey(squareAt(c)), squareAt(c)])).values()].filter(c => cellsIn(boxOf(c)).every(o => owned.has(o.x, o.y)));
  const known = new Set(squares.map(cellKey));
  const doors = brief.portals.map(p => {
    const mid = Math.floor((p.length - 1) / 2), at = p.axis === 'h' ? { x: p.x + mid, y: p.y } : { x: p.x, y: p.y + mid };
    const inward: Side = p.axis === 'h' ? (owned.has(at.x, at.y) ? 'S' : 'N') : owned.has(at.x, at.y) ? 'E' : 'W';
    const cell = inward === 'N' || inward === 'W' ? step(at, inward) : at;
    return { portal: p, inward, square: squareAt(cell) };
  });
  const drive = driveThrough(squares, doors.map(d => d.square).filter(c => known.has(cellKey(c))), items => random.shuffle([...items]));
  if (drive.length < 2) return buildCover(brief);
  const driven = new Set(drive.map(cellKey));
  const middle = (c: Cell): Vec2 => { const b = boxOf(c); return { x: (b.x + SQUARE / 2) * size, y: (b.y + SQUARE / 2) * size }; };
  const band: SketchBand = { kind: 'band', purpose: 'keep-clear', width: DRIVE_CLEAR * size, points: drive.map(middle) };
  const lane = createSketch([band]).primitives.flatMap(p => p.kind === 'band' ? sketchBandShapes(p) : []);

  // ── Ways in ── a door off the drive crosses the row in front of it, taking the spaces it needs.
  const ways: Box[] = doors.filter(d => !driven.has(cellKey(d.square))).map(({ portal: p, inward, square }) => {
    const b = boxOf(square);
    if (!driven.has(cellKey(step(square, inward)))) return b;
    return p.axis === 'h' ? { x: p.x, y: b.y, w: p.length, h: SQUARE } : { x: b.x, y: p.y, w: SQUARE, h: p.length };
  });

  // ── Rows ── the longest straight runs of squares along one side of the drive, taken first.
  const rows: Row[] = [], open = new Set(squares.map(cellKey).filter(k => !driven.has(k)));
  const runAt = (from: Cell, head: Side): Cell[] => {
    const along: Side = head === 'N' || head === 'S' ? 'E' : 'S', run: Cell[] = [];
    const parks = (c: Cell) => open.has(cellKey(c)) && driven.has(cellKey(step(c, OPPOSITE[head])));
    if (parks(step(from, OPPOSITE[along]))) return [];
    for (let c = from; parks(c); c = step(c, along)) run.push(c);
    return run;
  };
  for (;;) {
    const runs = squares.flatMap(c => (Object.keys(SIDES) as Side[]).map(head => ({ head, run: runAt(c, head) })));
    const { head, run } = runs.reduce((a, b) => b.run.length > a.run.length ? b : a, { head: 'N' as Side, run: [] as Cell[] });
    if (!run.length) break;
    for (const c of run) open.delete(cellKey(c));
    const flat = head === 'N' || head === 'S', first = boxOf(run[0]!), long = run.length * SQUARE;
    const box: Box = flat ? { ...first, w: long } : { ...first, h: long }, through = run.every(c => driven.has(cellKey(step(c, head))));
    const spaces = Array.from({ length: long / SPACE }, (_, i): Space => ({ head, through,
      box: flat ? { x: box.x + i * SPACE, y: box.y, w: SPACE, h: SQUARE } : { x: box.x, y: box.y + i * SPACE, w: SQUARE, h: SPACE } }))
      .filter(s => !ways.some(w => overlaps(w, s.box)));
    rows.push({ box, head, through, spaces });
  }
  const spaces = rows.flatMap(r => r.spaces);
  if (spaces.length < 3) return buildCover(brief);

  // ── Walls and pillars ──
  const cord = liveCord(brief, 'Hall'), kept = [...portalApproaches(brief, 'Hall'), ...ways.map(world), ...lane];
  reachPerimeter(cord, brief, { runs: perimeterRuns(brief, 'unguaranteed'), label: 'hall-wall', kind: 'building', avoid: kept, appearance: HALL_PILLAR_APPEARANCE });
  const stage = cord.stage(), canvas = stage.canvas;
  // A slim pillar shares its corner with the spaces either side, so each piece claims only the ground it stands on.
  const put = (elements: RegionElement[], access: Shape[] = []) => canvas.commit({ elements, access, areas: elements.flatMap(e => elementShapes(e)) });
  // On the line between two spaces, every two or three of them. Where a lane runs past their heads the pillar stands at the
  // head, clear of both noses. In a row against a wall it stands at the lane, and only one of its two spaces takes a car.
  const every = random.int(2, 3), shared: [Space, Space][] = [];
  let pillars = 0;
  for (const row of rows) {
    const flat = row.head === 'N' || row.head === 'S', from = random.int(1, every);
    for (let i = from; i < row.spaces.length; i += every) {
      const a = row.spaces[i - 1]!, b = row.spaces[i]!;
      if (flat ? b.box.x - a.box.x !== SPACE : b.box.y - a.box.y !== SPACE) continue;
      const depth = row.through ? 0 : SQUARE - 0.25, low = row.head === 'N' || row.head === 'W';
      const v = low ? depth : SQUARE - depth, x = flat ? b.box.x : row.box.x + v, y = flat ? row.box.y + v : b.box.y;
      const placed = expectPlaced(HALL_PILLAR.build({ appearance: HALL_PILLAR_APPEARANCE, slim: true }, size));
      if (!put(placedElements(placed, `hall-pillar-${pillars + 1}`, x - 0.5, y - 0.5, size))) continue;
      pillars++;
      if (!row.through) shared.push([a, b]);
    }
  }

  // ── Vehicles ── about half the spaces, nose in, with some that have a lane at their head backed in instead.
  // A hunter's width stays clear between each and any wall or other vehicle. A pillar at its corner is the one exception.
  const pass = 2 * hunterClearance(size), standingRound = cord.elements.flatMap(e => elementShapes(e));
  const parked = new Map<Space, string>(), searched: string[] = [];
  const cars = Math.round(spaces.length * 0.55), trunks = Math.max(2, Math.min(5, Math.round(brief.cells.length / 270)));
  for (const space of random.shuffle([...spaces])) {
    if (parked.size === cars) break;
    const { box, head, through } = space, upright = head === 'N' || head === 'S';
    // A space along the edge of the lot stays empty: a wall stands there, and a hunter must fit past every car.
    // So does one whose tail would come close to a wall's corner.
    const beside = upright ? { x: box.x - 1, y: box.y - Number(head === 'S'), w: SPACE + 2, h: SQUARE + 1 } : { x: box.x - Number(head === 'E'), y: box.y - 1, w: SQUARE + 1, h: SPACE + 2 };
    if (!cellsIn(beside).every(c => owned.has(c.x, c.y))) continue;
    if (shared.some(([a, b]) => a === space && parked.has(b) || b === space && parked.has(a))) continue;
    const reversed = through && random.next() < 0.25, direction = reversed ? OPPOSITE[head] : head;
    const search = searched.length < trunks;
    const table = searched.length > 0 ? 'common' : 'general';
    const form = CAR_FORMS[[0, 1, 1, 1, 0, 2, 3][random.int(0, 6)]!]!, burnt = !search && random.next() < 0.25;
    const car = expectPlaced(DERELICT_CAR.build({ direction, form, paint: burnt ? CAR_PAINTS.length - 1 : random.int(0, CAR_PAINTS.length - 2),
      ...(search ? { table } : { emptied: true }) }, size));
    const x = box.x + (head === 'W' ? NOSE : 0), y = box.y + (head === 'N' ? NOSE : 0);
    const [body, ...clear] = demandShapes(car.demand, x, y, size);
    if (upright ? car.demand.body.w !== SPACE : car.demand.body.h !== SPACE) throw new Error('A car must fill its parking space.');
    const elements = placedElements(car, `hall-car-${parked.size + 1}`, x, y, size);
    const { x: cx, y: cy, w: cw, h: ch } = bounds(elementShapes(elements[0]!)[0]!), room = rect(cx - pass, cy - pass, cw + 2 * pass, ch + 2 * pass);
    if (standingRound.some(s => shapesOverlap(s, room))) continue;
    if (!canvas.fits(body!) || !put(elements, search ? clear : [])) continue;
    standingRound.push(...elementShapes(elements[0]!));
    parked.set(space, elements[0]!.label);
    if (search) searched.push(elements[0]!.label);
  }

  stage.flush();
  const standing = new Set(cord.elements.map(e => e.label)), count = (prefix: string) => [...standing].filter(l => l.startsWith(prefix)).length;
  const free = spaces.filter(s => !standing.has(parked.get(s) ?? ''));

  // ── Paving, markings and the roof ── none of it stands on anything, so the cord has nothing to prove about it.
  const left = Math.min(...cells.map(c => c.x)), top = Math.min(...cells.map(c => c.y));
  const w = Math.max(...cells.map(c => c.x)) + 1 - left, h = Math.max(...cells.map(c => c.y)) + 1 - top;
  const at = (b: Box) => ({ x: (b.x - left) * size, y: (b.y - top) * size, w: b.w * size, h: b.h * size });
  const surfaces: SurfaceAppearance[] = [
    ...connectedBays(owned, primary, 1).map((b, i) => ({ id: `${brief.id}:lot-${i + 1}`, bounds: at(b), material: 'nightAsphalt' as const, weathered: true, segmentSpan: 288 })),
    ...rows.map((r, i) => ({ id: `${brief.id}:row-${i + 1}`, bounds: at(r.box), material: 'slatePaving' as const, weathered: true, segmentSpan: 288 }))];
  const commercial: CommercialMarkAppearance[] = [];
  for (const { head, spaces: own } of rows) for (let i = 0; i < own.length;) {
    // One mark for each unbroken stretch, so a way in leaves a gap in the lines.
    let j = i + 1;
    while (j < own.length && own[j]!.box.x - own[j - 1]!.box.x + own[j]!.box.y - own[j - 1]!.box.y === SPACE) j++;
    const a = own[i]!.box, b = own[j - 1]!.box;
    commercial.push({ id: `${brief.id}:spaces-${commercial.length + 1}`, kind: 'parking-stripes', count: j - i, color: 'dirtyCream', head,
      bounds: at({ x: a.x, y: a.y, w: b.x + b.w - a.x, h: b.y + b.h - a.y }) });
    i = j;
  }
  for (let i = 0; i < drive.length - 1;) {
    const side = (Object.keys(SIDES) as Side[]).find(s => cellKey(step(drive[i]!, s)) === cellKey(drive[i + 1]!))!;
    let j = i + 1;
    while (j < drive.length - 1 && cellKey(step(drive[j]!, side)) === cellKey(drive[j + 1]!)) j++;
    const a = boxOf(drive[i]!), b = boxOf(drive[j]!), x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    commercial.push({ id: `${brief.id}:lane-${commercial.length + 1}`, kind: 'lane-arrows', side, count: Math.max(1, Math.round((j - i) / 2)), color: 'dirtyCream',
      bounds: at({ x: x + 2, y: y + 2, w: Math.abs(a.x - b.x) + 2, h: Math.abs(a.y - b.y) + 2 }) });
    i = j;
  }
  // The roof opens from wherever a body can step in: its doors, and any gap the walls had to leave for a neighbour.
  const walls = cord.elements.filter(e => e.label.startsWith('hall-wall')).flatMap(e => elementShapes(e));
  const thresholds = cells.filter(c => (Object.keys(SIDES) as Side[]).some(side => {
    const { x: dx, y: dy } = SIDES[side];
    const edge = world({ x: c.x + 0.25 + 0.5 * dx, y: c.y + 0.25 + 0.5 * dy, w: 0.5, h: 0.5 });
    return !owned.has(c.x + dx, c.y + dy) && !walls.some(wall => shapesOverlap(wall, edge));
  }));
  const inFrame = (c: Cell) => ({ x: c.x - left, y: c.y - top });
  const lot = { x: left * size, y: top * size }, box = { w: w * size, h: h * size };
  const elements: RegionElement[] = [...cord.elements,
    { label: 'hall-lot', ...lot, template: { ...box, parts: [], appearance: { surfaces, commercial } } },
    { label: 'hall-roof', ...lot, template: { ...box, parts: [], roofs: [{ id: 'cover', cells: cells.map(inFrame), cellSize: size, overhang: 0,
      thresholds: thresholds.map(inFrame), appearance: { style: pickStyle(classStyles(brief, 'hall'), brief.seed, 'car-park'), wear: 'weathered' } }] } }];

  // ── Light ── a cold dark lot with about half its strip lights still working, so the drive is lit in stretches, never as a line.
  const roof = connectedBays(owned, primary, 1), lit = moodLights(brief, () => [
    ...roof.map((shape): MoodLight => ({ shape, tint: 'deepStageBlue', intensity: 0.45, edge: 0, indoor: true })),
    ...drive.slice(1).flatMap((c, i): MoodLight[] => {
      if (draw(brief.seed, c.x, c.y, 60) < 0.5) return [];
      const a = boxOf(drive[i]!), b = boxOf(c);
      return [{ shape: { x: Math.min(a.x, b.x) + 1, y: Math.min(a.y, b.y) + 1, w: Math.abs(a.x - b.x) + SQUARE - 2, h: Math.abs(a.y - b.y) + SQUARE - 2 }, tint: 'signalCyan', intensity: 0.28, brightness: 1.35, edge: 0.15, indoor: true }];
    }),
  ]);

  // ── Loot ── a starred case or two at the head of an empty space; the trunks hold the rest.
  const cases: LootSite[] = [];
  for (const space of random.shuffle(free)) {
    if (cases.length === (brief.cells.length >= 900 ? 2 : 1)) break;
    const { box, head } = space, deep = CASE_DEPTH;
    const site = { x: (head === 'W' ? box.x + deep : head === 'E' ? box.x + box.w - deep : box.x + box.w / 2) * size,
      y: (head === 'N' ? box.y + deep : head === 'S' ? box.y + box.h - deep : box.y + box.h / 2) * size };
    // Ground a parent keeps clear, or a way that must stay open, takes no case.
    if (!cord.fits(circle(site.x, site.y, 0.7 * size))) continue;
    if (cases.some(c => hypot(c.x - site.x, c.y - site.y) < 12 * size)) continue;
    cases.push({ ...site, id: safeSiteId(`${brief.id}:starred-${cases.length + 1}`), table: 'general',
      labels: !cases.length ? ['tool'] : ['weapon', 'tool'], kind: 'starred-case' });
  }
  const loot = [...cases, ...placeExplicitLoot(brief, elements, [
    { id: 'supply', table: 'general', labels: ['consumable'], spots: ['cover', 'alcove', 'hallway-end'], count: 1 },
    { id: 'loose-ammo', table: 'starter', labels: ['ammo'], spots: ['cover', 'alcove', 'hallway-end'], count: 1 },
  ], { liveAccess: true, avoid: cases.map(c => circle(c.x, c.y, size)) })];
  return attestPortalConnectivity(placeHazardSites(builtRegion(brief, [...elements, ...lit], loot, [], {
    spaces: spaces.length, vehicles: count('hall-car-'), trunks: searched.filter(l => standing.has(l)).length,
    pillars: count('hall-pillar-'), drive: drive.length, turns: reversals(drive), walls: count('hall-wall-') })));
}
