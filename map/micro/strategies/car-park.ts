import { hypot } from '../../../shared/math.ts';
import { circle, rect, type Shape } from '../../../shared/shape.ts';
import type { Box, CommercialMarkAppearance, SurfaceAppearance } from '../../../shared/types.ts';
import { cellKey, type Cell } from '../../kernel/cell.ts';
import {
  attestPortalConnectivity, builtRegion, connectedBays, createRegionMask, demandShapes, expectPlaced, largestRectangle, liveCord, perimeterWalls,
  placedElements, placeExplicitLoot, portalApproaches, rng, type BuiltRegion, type RegionBrief, type RegionElement, type LootSite, type Side,
} from '../sdk.ts';
import { classStyles, pickStyle } from '../building/styles.ts';
import { CAR_BODY, CAR_FORMS, CAR_PAINTS, DERELICT_CAR } from '../placeables/derelict-car.ts';
import { HALL_PILLAR } from '../placeables/hall-pillar.ts';
import { safeSiteId } from '../loot.ts';
import { buildCover } from './cover.ts';
import { HALL_PILLAR_APPEARANCE } from './hall.ts';

/** A parking space's width in cells (17.2.12), its depth, and the least driving lane. */
const SPACE = 3, DEEP = 6, LANE = 6;
/** Clear cells at each end of a row that stands between two lanes, so the lanes join round it. */
const TURN = 4;
/** Cells from a space's head to a parked car's nose: room for a hunter to walk between it and a wall. */
const NOSE = DEEP - CAR_BODY.long;
/** Cells from a space's head to the middle of a case left in it: a hunter still walks round it. */
const CASE_DEPTH = 1.75;
/** The least ground a car park takes: a row and its lane across, and three spaces along. */
const LEAST = { across: DEEP + LANE, along: 3 * SPACE };
const HEAD: Record<'low' | 'high', { flat: Side; upright: Side }> = { low: { flat: 'N', upright: 'W' }, high: { flat: 'S', upright: 'E' } };
const OPPOSITE: Record<Side, Side> = { N: 'S', S: 'N', E: 'W', W: 'E' };

/** Whether a hall's brief asks for the car park (#1831). */
export function asksForCarPark(brief: RegionBrief): boolean {
  const value = brief.parameters?.hallLayout;
  if (value !== undefined && value !== 'pillars' && value !== 'car-park') throw new Error(`hallLayout must be pillars or car-park, not ${JSON.stringify(value)}.`);
  return value === 'car-park';
}

/** One rectangle of the lot in its own frame: `u` runs along the rows and `v` across them, in cells. */
interface Block { box: Box; flat: boolean; along: number; across: number }
const blockOf = (box: Box, flat: boolean): Block => ({ box, flat, along: flat ? box.w : box.h, across: flat ? box.h : box.w });
const onMap = ({ box, flat }: Block, u: number, v: number, w: number, d: number): Box => flat
  ? { x: box.x + u, y: box.y + v, w, h: d } : { x: box.x + v, y: box.y + u, w: d, h: w };

/** A line of spaces: against an edge with one row, or free-standing with two rows head to head. */
interface Line { v: number; heads: ('low' | 'high')[] }
/** Rows and lanes from edge to edge. Every row opens on a lane, and what is over widens the lanes. */
function linesAcross(across: number, flip: boolean): { lines: Line[]; lanes: { v: number; d: number }[] } {
  const units = Math.floor(across / DEEP), lines: Line[] = [], lanes: { v: number; d: number }[] = [];
  // A lane at each edge with double rows between, or an edge row where the count of units leaves one.
  const first = units % 3 !== 1, last = units % 3 === 0, count = Math.floor((units + 1) / 3) + (units % 3 === 1 ? 1 : 0);
  const spare = across - DEEP * units;
  let v = 0;
  if (first) { lines.push({ v, heads: ['low'] }); v += DEEP; }
  for (let i = 0; i < count; i++) {
    const d = LANE + Math.floor(spare / count) + (i < spare % count ? 1 : 0);
    lanes.push({ v, d }); v += d;
    if (i < count - 1) { lines.push({ v, heads: ['high', 'low'] }); v += 2 * DEEP; }
  }
  if (last) lines.push({ v, heads: ['high'] });
  if (!flip) return { lines, lanes };
  const other = { low: 'high', high: 'low' } as const;
  return { lines: lines.map(l => ({ v: across - l.v - l.heads.length * DEEP, heads: [...l.heads].reverse().map(h => other[h]) })),
    lanes: lanes.map(l => ({ v: across - l.v - l.d, d: l.d })) };
}

const inside = (a: Box, b: Box) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inFrame = ({ box, flat }: Block, b: Box) => flat ? { u: b.x - box.x, v: b.y - box.y, w: b.w, d: b.h } : { u: b.y - box.y, v: b.x - box.x, w: b.h, d: b.w };

/** One parking space: its box, the way its head points, and where along the run it falls. */
interface Space { box: Box; head: Side; double: boolean; panel: number }

/**
 * A hall as a partly covered car park (#1831, 54.1): rows of marked spaces either side of driving lanes, a pillar every
 * two or three spaces, and derelict vehicles, some with a trunk to search. Experimental, off by default, behind
 * `hallLayout: 'car-park'`.
 *
 * The lot is split into rectangles, and each is laid out by itself: rows against its long edges, double rows between.
 * A way in is cut straight through a row to the nearest lane. The roof survives over some of the runs between pillars.
 * Each of those is its own declared roof, so a player opens the one they walk under and no more, and the lanes stay open to
 * the sky. Ground with no room for a row and its lane is `cover`.
 */
export function buildCarPark(brief: RegionBrief): BuiltRegion {
  const size = brief.cellSize, random = rng(brief.seed, `${brief.id}:car-park`);
  const owned = createRegionMask({ cells: brief.cells, cellSize: size });
  const fits = (box: Box) => Math.min(box.w, box.h) >= LEAST.along && Math.max(box.w, box.h) >= LEAST.across;
  const primary = largestRectangle(owned, LEAST.along, LEAST.across);
  if (!primary) return buildCover(brief);
  const world = (b: Box) => rect(b.x * size, b.y * size, b.w * size, b.h * size);

  // ── Rows and lanes ── each rectangle turned whichever way holds more spaces.
  const blocks = connectedBays(owned, primary, 6).map(box => {
    const lay = (flat: boolean) => {
      const block = blockOf(box, flat);
      if (!fits(box) || block.across < LEAST.across || block.along < LEAST.along) return { block, lines: [], lanes: [{ v: 0, d: block.across }], room: 0 };
      const { lines, lanes } = linesAcross(block.across, random.next() < 0.5);
      return { block, lines, lanes, room: lines.reduce((sum, l) => sum + (l.heads.length === 2 ? 2 * (block.along - 2 * TURN) : block.along), 0) };
    };
    const [a, b] = random.shuffle([true, false]).map(lay) as [ReturnType<typeof lay>, ReturnType<typeof lay>];
    return b.room > a.room ? b : a;
  });
  const cellsIn = (b: Box): Cell[] => Array.from({ length: b.w * b.h }, (_, i) => ({ x: b.x + i % b.w, y: b.y + Math.floor(i / b.w) }));

  // ── Ways in ── from each portal, and from each lane's end into a neighbour, across the row in front of it to a lane.
  const drive = new Set<string>(), ways: Box[] = [];
  const cut = (from: Box, side: Side) => {
    const dx = side === 'E' ? 1 : side === 'W' ? -1 : 0, dy = side === 'S' ? 1 : side === 'N' ? -1 : 0;
    const met = blocks.find(({ block }) => overlaps(from, block.box));
    if (!met) return;
    const { block, lines } = met, across = block.flat === (dy !== 0), { u, v, w, d } = inFrame(block, from);
    for (const line of lines) {
      const deep = DEEP * line.heads.length, near = line.v < v + d && line.v + deep > v;
      if (!near) continue;
      // Met side on, the row opens by the way's width. Met end on, it gives up the space at that end.
      const way = across ? onMap(block, Math.max(0, u), line.v, Math.min(block.along, u + w) - Math.max(0, u), deep)
        : onMap(block, dx + dy > 0 ? 0 : block.along - SPACE, line.v, SPACE, deep);
      for (const c of cellsIn(way)) drive.add(cellKey(c));
      ways.push(way);
    }
  };
  for (const p of brief.portals) {
    const low = owned.has(p.x, p.y);
    if (p.axis === 'h') cut({ x: p.x, y: low ? p.y : p.y - 1, w: p.length, h: 1 }, low ? 'S' : 'N');
    else cut({ x: low ? p.x : p.x - 1, y: p.y, w: 1, h: p.length }, low ? 'E' : 'W');
  }
  for (const { block, lanes: ls } of blocks) for (const l of ls) for (const end of [0, 1]) {
    cut(onMap(block, end ? block.along : -1, l.v, 1, l.d), HEAD[end ? 'high' : 'low'][block.flat ? 'upright' : 'flat']);
  }

  // ── Spaces ── runs of two or three between pillars, on whatever a way in leaves of each row.
  const spaces: Space[] = [], pillars: { x: number; y: number }[] = [], panels: { box: Box; roof: Box; held: boolean }[] = [];
  // Marks keep their box in cells until the lot they are painted on is known.
  const marks: CommercialMarkAppearance[] = [];
  const most = random.next() < 0.5 ? 2 : 3;
  for (const { block, lines } of blocks) for (const line of lines) {
    const double = line.heads.length === 2, deep = DEEP * line.heads.length, clear = (u: number) =>
      cellsIn(onMap(block, u, line.v, 1, deep)).every(c => owned.has(c.x, c.y) && !drive.has(cellKey(c)));
    const last = block.along - (double ? TURN : 0);
    for (let u = double ? TURN : 0; u < last;) {
      if (!clear(u)) { u++; continue; }
      let end = u; while (end < last && clear(end)) end++;
      // Whole slots of a space's width. A double row ends in pillars; a row against an edge starts with a space.
      const slots = Math.floor((end - u) / SPACE), start = u + Math.floor((end - u - slots * SPACE) / 2);
      const phase = double ? 0 : most;
      let run: number[] = [];
      const flush = () => {
        if (!run.length) return;
        const panel = panels.length, at = start + run[0]! * SPACE, wide = run.length * SPACE;
        // A roof over the run rests a cell onto the pillar at either end, and stops a cell short of each lane.
        const before = run[0]! > 0 ? 1 : 0, after = run.at(-1)! < slots - 1 ? 1 : 0, low = line.heads[0] === 'high' ? 1 : 0, high = line.heads.at(-1) === 'low' ? 1 : 0;
        panels.push({ box: onMap(block, at, line.v, wide, deep), roof: onMap(block, at - before, line.v + low, before + wide + after, deep - low - high), held: before + after > 0 });
        line.heads.forEach((head, i) => {
          const side = HEAD[head][block.flat ? 'flat' : 'upright'], v = line.v + i * DEEP;
          const box = onMap(block, at, v, wide, DEEP);
          marks.push({ id: `${brief.id}:spaces-${marks.length + 1}`, kind: 'parking-stripes', bounds: box, count: run.length, color: 'dirtyCream', head: side });
          for (const s of run) spaces.push({ box: onMap(block, start + s * SPACE, v, SPACE, DEEP), head: side, double, panel });
        });
        run = [];
      };
      for (let s = 0; s < slots; s++) {
        // A run too short for spaces and a pillar keeps the spaces.
        if (slots > 1 && (s + (double ? most + 1 : 0)) % (most + 1) === phase) {
          flush();
          // In the middle of a double row, or at the lane end of a row against an edge, where it breaks the lane's sightlines.
          const v = double ? line.v + DEEP - 1 : line.heads[0] === 'low' ? line.v + DEEP - 2 : line.v;
          const b = onMap(block, start + s * SPACE, v, SPACE, 2);
          pillars.push(block.flat ? { x: b.x + 0.5, y: b.y } : { x: b.x, y: b.y + 0.5 });
        } else run.push(s);
      }
      flush();
      u = end;
    }
  }
  if (spaces.length < 3) return buildCover(brief);
  // One way down each lane beside its rows, and the other way down the next.
  let way = random.int(0, 1);
  for (const { block, lines, lanes: own } of blocks) for (const l of lines.length ? own : []) {
    marks.push({ id: `${brief.id}:lane-${marks.length + 1}`, kind: 'lane-arrows', side: HEAD[way++ % 2 ? 'low' : 'high'][block.flat ? 'upright' : 'flat'],
      bounds: onMap(block, TURN / 2, l.v + l.d / 2 - 1, block.along - TURN, 2), count: Math.max(1, Math.round(block.along / 10)), color: 'dirtyCream' });
  }

  const cord = liveCord(brief, 'Hall'), stage = cord.stage(), canvas = stage.canvas;
  const put = (elements: RegionElement[], access: Shape[] = []) => canvas.commit({ elements, access });
  for (const [i, p] of pillars.entries()) {
    const placed = expectPlaced(HALL_PILLAR.build({ appearance: HALL_PILLAR_APPEARANCE }, size));
    if (canvas.fits(world({ x: p.x + 0.25, y: p.y + 0.25, w: 1.5, h: 1.5 }))) put(placedElements(placed, `hall-pillar-${i + 1}`, p.x, p.y, size));
  }
  // Every way in stays open, whatever the hints ask for.
  const open = [...portalApproaches(brief, 'Hall'), ...ways.map(world)];
  for (const wall of perimeterWalls(brief, { label: 'hint-wall', kind: 'building', avoid: open, appearance: HALL_PILLAR_APPEARANCE }).elements) put([wall]);

  // ── Vehicles ── rather more than half the spaces, nose in, with some of the double rows' reversed.
  const order = random.shuffle(spaces.map((_, i) => i)), parked = new Map<number, string>(), searched: string[] = [];
  const cars = Math.round(spaces.length * 0.55), trunks = Math.max(2, Math.min(5, Math.round(brief.cells.length / 270)));
  for (const i of order) {
    if (parked.size === cars) break;
    const { box, head, double } = spaces[i]!, upright = head === 'N' || head === 'S';
    // A space along the edge of the lot stays empty: a wall may stand there, and a hunter must fit past every car.
    const beside = upright ? { ...box, x: box.x - 1, w: SPACE + 2 } : { ...box, y: box.y - 1, h: SPACE + 2 };
    if (!cellsIn(beside).every(c => owned.has(c.x, c.y))) continue;
    const reversed = double && random.next() < 0.25, direction = reversed ? OPPOSITE[head] : head;
    const search = searched.length < trunks;
    const form = CAR_FORMS[[0, 1, 1, 1, 0, 2, 3][random.int(0, 6)]!]!, burnt = !search && random.next() < 0.25;
    const car = expectPlaced(DERELICT_CAR.build({ direction, form, paint: burnt ? CAR_PAINTS.length - 1 : random.int(0, CAR_PAINTS.length - 2),
      ...(search ? { table: 'general' as const } : { emptied: true }) }, size));
    const x = box.x + (head === 'W' ? NOSE : 0), y = box.y + (head === 'N' ? NOSE : 0);
    const [body, ...clear] = demandShapes(car.demand, x, y, size);
    if (upright ? car.demand.body.w !== SPACE : car.demand.body.h !== SPACE) throw new Error('A car must fill its parking space.');
    const label = `hall-car-${parked.size + 1}`, elements = placedElements(car, label, x, y, size);
    if (!canvas.fits(body!) || !put(elements, search ? clear : [])) continue;
    parked.set(i, elements[0]!.label);
    if (search) searched.push(elements[0]!.label);
  }

  stage.flush();
  const standing = new Set(cord.elements.map(e => e.label)), count = (prefix: string) => [...standing].filter(l => l.startsWith(prefix)).length;
  const free = spaces.filter((_, i) => !parked.has(i) || !standing.has(parked.get(i)!));

  // ── The roof ── what is left stands over some of the runs, a cell back from each lane so tails and markings show.
  const covered: number[] = [], wanted = Math.max(1, Math.round(panels.length * 0.5));
  for (const i of random.shuffle(panels.map((_, n) => n))) {
    if (covered.length === wanted) break;
    if (!panels[i]!.held) continue;
    // Seldom two in a line, so no stretch of roof runs the length of a row.
    if (covered.some(n => Math.abs(n - i) === 1) && random.next() < 0.5) continue;
    covered.push(i);
  }
  // Paving, markings and roofs stand on nothing, so the cord has nothing to prove about them.
  const elements = [...cord.elements], roofed = new Set(covered), style = pickStyle(classStyles(brief, 'hall'), brief.seed, 'car-park');
  for (const [i, { block, lines }] of blocks.entries()) {
    const { box } = block, at = (b: Box) => ({ x: (b.x - box.x) * size, y: (b.y - box.y) * size, w: b.w * size, h: b.h * size });
    const surfaces: SurfaceAppearance[] = [{ id: `${brief.id}:lot-${i + 1}`, bounds: at(box), material: 'nightAsphalt', weathered: true, segmentSpan: 288 },
      ...lines.length ? panels.filter(p => inside(p.box, box)).map((p, n) => ({ id: `${brief.id}:row-${i + 1}-${n + 1}`, bounds: at(p.box), material: 'slatePaving' as const, weathered: true, segmentSpan: 288 })) : []];
    const commercial = marks.filter(m => inside(m.bounds, box)).map(m => ({ ...m, bounds: at(m.bounds) }));
    elements.push({ label: `hall-lot-${i + 1}`, x: box.x * size, y: box.y * size, template: { w: box.w * size, h: box.h * size, parts: [], appearance: { surfaces, commercial } } });
  }
  for (const i of covered) {
    const { roof } = panels[i]!, cells = cellsIn({ x: 0, y: 0, w: roof.w, h: roof.h });
    elements.push({ label: `hall-roof-${i + 1}`, x: roof.x * size, y: roof.y * size, template: { w: roof.w * size, h: roof.h * size, parts: [],
      roofs: [{ id: 'cover', cells, cellSize: size, overhang: 0, appearance: { style, wear: 'weathered' },
        thresholds: cells.filter(c => c.x === 0 || c.y === 0 || c.x === roof.w - 1 || c.y === roof.h - 1) }] } });
  }

  // ── Loot ── a starred case or two at the head of an empty space, under the roof first; the trunks hold the rest.
  const cases: LootSite[] = [];
  for (const space of random.shuffle(free).sort((a, b) => Number(roofed.has(b.panel)) - Number(roofed.has(a.panel)))) {
    if (cases.length === (brief.cells.length >= 900 ? 2 : 1)) break;
    const { box, head } = space, deep = CASE_DEPTH;
    const site = { x: (head === 'W' ? box.x + deep : head === 'E' ? box.x + box.w - deep : box.x + box.w / 2) * size,
      y: (head === 'N' ? box.y + deep : head === 'S' ? box.y + box.h - deep : box.y + box.h / 2) * size };
    // Ground a parent keeps clear, or a way that must stay open, takes no case.
    if (!cord.fits(circle(site.x, site.y, 0.7 * size))) continue;
    if (cases.some(c => hypot(c.x - site.x, c.y - site.y) < 12 * size)) continue;
    cases.push({ ...site, id: safeSiteId(`${brief.id}:starred-${cases.length + 1}`), table: 'general', labels: ['weapon', 'tool'], kind: 'starred-case' });
  }
  const loot = [...cases, ...placeExplicitLoot(brief, elements, [
    { id: 'supply', table: 'general', labels: ['tool', 'consumable'], spots: ['cover', 'alcove', 'hallway-end'], count: 1 },
    { id: 'loose-ammo', table: 'starter', labels: ['ammo'], spots: ['cover', 'alcove', 'hallway-end'], count: 1 },
  ], { liveAccess: true, avoid: cases.map(c => circle(c.x, c.y, size)) })];
  return attestPortalConnectivity(builtRegion(brief, elements, loot, [], {
    spaces: spaces.length, vehicles: count('hall-car-'), trunks: searched.filter(l => standing.has(l)).length,
    pillars: count('hall-pillar-'), roofs: covered.length, hintWalls: count('hint-wall-') }));
}
