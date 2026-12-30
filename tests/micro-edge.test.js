import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRegion } from '../map/micro/region-types.ts';
import { briefShapeErrors } from '../map/micro/brief-validation.ts';
import { diagnoseRegion } from '../map/micro/diagnose.ts';
import { createRegionMask, createRegionRouteSearch, elementShapes, shapesOverlap } from '../map/micro/geometry.ts';
import { perimeterHints } from '../map/micro/hints.ts';
import { spreadPoints } from '../map/micro/placement.ts';
import { circle, rect } from '../shared/shape.ts';
import { chainBrief, SIZE } from './helpers/chain-briefs.js';
import { cellsOf } from './helpers/cells.js';

// `edge` (54.1, #2225): the arena's outer wall, along the piece of the map's curve its brief carries.

// Two panels with the map below them, in cells, and the cells whose centres are inside both.
const LINE = [{ x: -6, y: 17 }, { x: 12, y: 8 }, { x: 40, y: 1 }];
const depth = (x, y) => Math.min(...LINE.slice(1).map((b, i) => {
  const a = LINE[i], dx = b.x - a.x, dy = b.y - a.y;
  return ((y - a.y) * dx - (x - a.x) * dy) / Math.hypot(dx, dy);
}));
const outline = [LINE.map(p => ({ x: p.x * SIZE, y: p.y * SIZE }))];
const cells = cellsOf(30, 24, (x, y) => depth(x + .5, y + .5) > 0);
const SOUTH = [{ id: 'a', axis: 'h', x: 2, y: 24, length: 3 }, { id: 'b', axis: 'h', x: 24, y: 24, length: 3 }];
const brief = (portals = SOUTH, extra = { outline }) => ({ ...chainBrief({ id: 'edge', seed: 5, type: 'edge', cells, portals }), ...extra });
const solid = result => result.elements.flatMap(element => elementShapes(element));

test('the wall follows the curve, stays on its ground and leaves nothing behind it in reach', () => {
  const result = buildRegion(brief()), blockers = solid(result);
  assert.deepEqual(diagnoseRegion(result), []);
  // Between the region's sides, the line one cell inside the curve is all wall.
  for (let x = 1; x < 29; x += .5) {
    let y = 0;
    while (depth(x, y) < 1) y += .05;
    assert.ok(blockers.some(shape => shapesOverlap(shape, circle(x * SIZE, y * SIZE, .5))), `wall at ${x},${y}`);
  }
  assert.ok(result.elements.some(element => element.label.includes('pier')), 'a pier at the turn');
  // A contestant can walk the ground well inside, and none of it beyond the wall.
  const route = createRegionRouteSearch(createRegionMask({ cells, cellSize: SIZE }), blockers, { x: 15 * SIZE, y: 20 * SIZE }, 12);
  assert.ok(route({ x: 15 * SIZE, y: 12 * SIZE }));
  for (const c of cells) if (depth(c.x + .5, c.y + .5) < .5) assert.equal(route({ x: (c.x + .5) * SIZE, y: (c.y + .5) * SIZE }), null, `${c.x},${c.y} is behind the wall`);
  for (const site of result.loot) assert.ok(depth(site.x / SIZE, site.y / SIZE) >= 2, 'loot is on the map side');
});

test('the wall gives way at a portal beside the curve, and both portals still reach each other', () => {
  // On the region's west side the ground starts at the curve, so this portal's clear ground takes the wall's.
  const top = Math.min(...cells.filter(c => c.x === 0).map(c => c.y));
  const result = buildRegion(brief([{ id: 'w', axis: 'v', x: 0, y: top, length: 3 }, SOUTH[1]]));
  assert.deepEqual(diagnoseRegion(result), []);
  const doorstep = rect(0, top * SIZE, SIZE, 3 * SIZE), blocked = r => solid(r).some(shape => shapesOverlap(shape, doorstep));
  assert.ok(blocked(buildRegion(brief())), 'the wall stands there when there is no portal');
  assert.ok(!blocked(result) && result.elements.length, 'it leaves the portal clear and still stands elsewhere');
});

test('without an outline an edge region is open ground, and a malformed outline is refused', () => {
  assert.deepEqual(buildRegion(brief(SOUTH, {})).elements, []);
  for (const bad of [[[{ x: 0, y: 0 }]], [[{ x: 0, y: 0 }, { x: 0, y: 0 }]], [[{ x: 0, y: 0 }, { x: NaN, y: 1 }]], 'curve'])
    assert.match(briefShapeErrors(brief(SOUTH, { outline: bad })).join(' '), /outline/);
  // A file or link may carry any outline, and the builder walks all of it, so a small region refuses a long one.
  const small = outline => ({ ...chainBrief({ id: 'edge', seed: 5, type: 'edge', cells: cellsOf(4, 4), portals: [] }), outline });
  const line = (count, length) => [Array.from({ length: count + 1 }, (_, i) => ({ x: i * length * SIZE, y: 0 }))];
  assert.doesNotMatch(briefShapeErrors(small(line(5, 6))).join(' '), /outline/);
  for (const long of [line(1, 1e9), line(1000, .01)]) {
    assert.match(briefShapeErrors(small(long)).join(' '), /outline is too long/);
    assert.throws(() => buildRegion(small(long)), /outline is too long/);
  }
});

test('a long thin region is weighed by its cells, not its box, when points are spread in it', () => {
  // A diagonal two cells thick: its box holds far more half-cell points than one call may weigh.
  const thin = cellsOf(200, 200, (x, y) => x === y || x === y + 1);
  const mask = createRegionMask({ cells: thin, cellSize: SIZE });
  let visited = 0;
  assert.equal(spreadPoints({ ...mask, contains: shape => { visited++; return mask.contains(shape); } }, { count: 3, radius: 10 }).points.length, 3);
  assert.equal(visited, thin.length * 4, 'and only its own half-cells are visited');
});

// A long stretch of the curve, turning a little at every sixth cell. Its inner side is stepped, as a map's tiles leave it:
// ten cells of ground, and seven in every other three columns.
const LONG = Array.from({ length: 12 }, (_, i) => ({ x: -6 + 6 * i, y: 1 + (i - 5.5) ** 2 * .3 }));
const deep = (x, y) => Math.min(...LONG.slice(1).map((b, i) => {
  const a = LONG[i], dx = b.x - a.x, dy = b.y - a.y;
  return ((y - a.y) * dx - (x - a.x) * dy) / Math.hypot(dx, dy);
}));
const longCells = cellsOf(54, 24, (x, y) => deep(x + .5, y + .5) > 0 && deep(x + .5, y + .5) < (Math.floor(x / 3) % 2 ? 7 : 10));
const longBrief = (seed, at = [12, 40]) => {
  const foot = x => 1 + Math.max(...longCells.filter(c => c.x === x).map(c => c.y));
  const portal = x => ({ id: `p${x}`, axis: 'h', x, y: Math.min(foot(x), foot(x + 1)), length: 2 });
  return { ...chainBrief({ id: 'edge', seed, type: 'edge', cells: longCells, portals: at.map(portal) }), outline: [LONG.map(p => ({ x: p.x * SIZE, y: p.y * SIZE }))] };
};

test('spurs and heaps come out of the wall, so nobody runs far beside it', () => {
  for (const seed of [1, 2, 3]) {
    const result = buildRegion(longBrief(seed)), blockers = solid(result);
    assert.deepEqual(diagnoseRegion(result), []);
    for (const kind of ['spur', 'heap']) assert.ok(result.elements.filter(e => e.label.endsWith(kind)).length >= 2, `seed ${seed}: ${kind}s`);
    // Overlap tests miss a solid whose corners run the wrong way round, and then nothing collides with it.
    for (const shape of blockers) if (shape.kind === 'polygon') {
      const mean = key => shape[key] + shape.points.reduce((sum, p) => sum + p[key], 0) / shape.points.length;
      assert.ok(shapesOverlap(shape, circle(mean('x'), mean('y'), 1)), `seed ${seed}: a body meets every solid`);
    }
    // A contestant's straight run at a fixed depth inside the curve, in cells. The bare wall would allow the whole 54.
    for (const [lane, most] of [[1.75, 8], [3, 16]]) {
      let run = 0, longest = 0;
      for (let x = 1; x < 53; x += .25) {
        let y = 0;
        while (deep(x, y) < lane) y += .05;
        run = blockers.some(shape => shapesOverlap(shape, circle(x * SIZE, y * SIZE, 12))) ? 0 : run + .25;
        longest = Math.max(longest, run);
      }
      assert.ok(longest <= most, `seed ${seed}: ${longest} cells clear at depth ${lane}`);
    }
  }
});

test("a spur's whole end leaves a doorway to a stepped inner side", () => {
  const owned = new Set(longCells.map(c => `${c.x},${c.y}`)), has = (x, y) => owned.has(`${Math.floor(x)},${Math.floor(y)}`);
  const unit = (x, y) => [x / Math.hypot(x, y), y / Math.hypot(x, y)];
  let turned = 0;
  for (let seed = 1; seed <= 6; seed++) for (const spur of buildRegion(longBrief(seed)).elements.filter(e => e.label.endsWith('-spur'))) {
    // Out from the wall at the spur's turn, halfway between the panels that meet there.
    const turn = Number(spur.label.split('-').at(-2)), [a, b, c] = LONG.slice(turn - 1, turn + 2);
    const u = unit(a.y - b.y, b.x - a.x), v = unit(b.y - c.y, c.x - b.x), out = unit(u[0] + v[0], u[1] + v[1]);
    const along = p => p.x * out[0] + p.y * out[1];
    const corners = elementShapes(spur).flatMap(shape => shape.points.map(p => ({ x: (shape.x + p.x) / SIZE, y: (shape.y + p.y) / SIZE })));
    const far = Math.max(...corners.map(along)), end = corners.filter(p => along(p) > far - .75);
    if (end.length > 6) turned++;
    // Ahead of every corner of the end, arms and block alike, and out to its sides, two cells of the region's own ground.
    for (const p of end) for (let angle = -80; angle <= 80; angle += 20) for (let d = .1; d < 2; d += .1) {
      const s = Math.sin(angle * Math.PI / 180), k = Math.cos(angle * Math.PI / 180);
      const x = p.x + d * (out[0] * k - out[1] * s), y = p.y + d * (out[1] * k + out[0] * s);
      assert.ok(has(x, y), `seed ${seed}, ${spur.label}: ${d.toFixed(1)} cells from its end is outside the region`);
    }
  }
  assert.ok(turned, 'some ends turn');
});

/** Whether every point along a heap's front, its corners and between, has two cells of the region's own ground around it on the open side. */
function heapsLeaveDoorways(result, line, about) {
  const owned = new Set(result.brief.cells.map(c => `${c.x},${c.y}`)), heaps = result.elements.filter(e => e.label.endsWith('-heap'));
  for (const heap of heaps) for (const shape of elementShapes(heap)) {
    const turn = Number(heap.label.split('-').at(-2)), [a, b] = line.slice(turn, turn + 2), length = Math.hypot(b.x - a.x, b.y - a.y);
    const out = [(a.y - b.y) / length, (b.x - a.x) / length], from = p => p.x * out[0] + p.y * out[1];
    const corners = shape.points.map(p => ({ x: (shape.x + p.x) / SIZE, y: (shape.y + p.y) / SIZE })), foot = Math.min(...corners.map(from)) + .1;
    corners.forEach((p, i) => {
      const q = corners[(i + 1) % corners.length];
      if (from(p) < foot || from(q) < foot) return;
      for (let t = 0; t <= 1; t += .05) for (let angle = -80; angle <= 80; angle += 20) for (let d = 1.99; d > 0; d -= .1) {
        const s = Math.sin(angle * Math.PI / 180), k = Math.cos(angle * Math.PI / 180);
        const x = p.x + (q.x - p.x) * t + d * (out[0] * k - out[1] * s), y = p.y + (q.y - p.y) * t + d * (out[1] * k + out[0] * s);
        assert.ok(owned.has(`${Math.floor(x)},${Math.floor(y)}`), `${about}, ${heap.label}: ${d.toFixed(1)} cells from its front is outside the region`);
      }
    });
  }
  return heaps.length;
}

test('fallen slab leaves a doorway where the ground is narrow', () => {
  const narrow = longCells.filter(c => deep(c.x + .5, c.y + .5) < 4.6);
  const foot = x => 1 + Math.max(...narrow.filter(c => c.x === x).map(c => c.y));
  const portals = [4, 48].map(x => ({ id: `p${x}`, axis: 'h', x, y: Math.min(foot(x), foot(x + 1)), length: 2 }));
  let heaps = 0;
  for (let seed = 1; seed <= 4; seed++) {
    const result = buildRegion({ ...longBrief(seed), ...chainBrief({ id: 'edge', seed, type: 'edge', cells: narrow, portals }) });
    assert.deepEqual(diagnoseRegion(result), []);
    heaps += heapsLeaveDoorways(result, LONG, `seed ${seed}`);
  }
  assert.ok(heaps, 'some still stand');
  // One step of the inner side can reach between two corners of a heap that are both far enough from it (review 1970).
  const step = cellsOf(36, 36, (x, y) => x + y >= 32 && (x < 20 || y < 20)), line = [[6.37, 26.56], [10.37, 22.56], [14.37, 18.56], [18.37, 14.56]].map(([x, y]) => ({ x, y }));
  const south = [4, 12].map(x => ({ id: `p${x}`, axis: 'h', x, y: 36, length: 2 }));
  let beside = 0;
  for (let seed = 1; seed <= 8; seed++) beside += heapsLeaveDoorways(buildRegion({ ...chainBrief({ id: 'edge', seed, type: 'edge', cells: step, portals: south }),
    outline: [line.map(p => ({ x: p.x * SIZE, y: p.y * SIZE }))] }), line, `one step, seed ${seed}`);
  assert.ok(beside, 'some stand beside the step');
});

test('a wall crosses the region near its first end where it is asked to, and never past a portal', () => {
  const crossings = result => result.elements.filter(e => e.label.endsWith('-cross'));
  // Whether somebody at the region's west end can walk to its first portal without leaving it.
  const joined = result => {
    const from = longCells.filter(c => c.x === 2 && deep(c.x + .5, c.y + .5) > 3).at(-1), to = result.brief.portals[0];
    const route = createRegionRouteSearch(createRegionMask(result.brief), solid(result), { x: (from.x + .5) * SIZE, y: (from.y + .5) * SIZE }, 12);
    return route({ x: (to.x + 1) * SIZE, y: (to.y - .5) * SIZE }) !== null;
  };
  const asked = (brief, crossing = true) => ({ ...brief, hints: perimeterHints(brief), parameters: { crossing } });
  for (const seed of [1, 2, 3]) {
    const late = longBrief(seed, [40]);
    const crossed = buildRegion(asked(late)), plain = buildRegion(asked(late, false));
    assert.deepEqual(diagnoseRegion(crossed), []);
    assert.equal(crossings(crossed).length, 1, `seed ${seed}`);
    assert.ok(!joined(crossed), `seed ${seed}: no way past the wall inside the region`);
    assert.ok(!crossings(plain).length && joined(plain), `seed ${seed}: open unless asked`);
    assert.deepEqual(crossings(buildRegion({ ...asked(late), hints: [] })), [], 'nothing crosses to a side that is not hinted');
    // With a portal on both sides of every place for one, the region's own promise comes first.
    assert.deepEqual(crossings(buildRegion(asked(longBrief(seed, [3, 40])))), [], `seed ${seed}: two portals stay joined`);
    // With every portal before those places, a wall would shut off the ground past it, and still leave the portals joined (review 1978).
    const early = buildRegion(asked(longBrief(seed, [3, 12])));
    assert.deepEqual(crossings(early), [], `seed ${seed}: no wall past the last portal`);
    assert.deepEqual(diagnoseRegion(early), []);
  }
});

test('no two sections shut the ground between their walls', () => {
  const S = 40, sections = [[0, 7], [30, 49]].map(([x, door], i) => {
    const brief = { ...chainBrief({ id: `edge-${i}`, seed: 1, type: 'edge', cellSize: S, cells: cellsOf(30, 9).map(c => ({ ...c, x: c.x + x })),
      portals: [{ id: `p${i}`, axis: 'h', x: door, y: 9, length: 2 }] }), cellSize: S, outline: [Array.from({ length: 8 }, (_, k) => ({ x: (x - 6 + 6 * k) * S, y: 0 }))] };
    return buildRegion({ ...brief, hints: perimeterHints(brief), parameters: { crossing: true } });
  });
  assert.ok(sections[1].elements.some(e => e.label.endsWith('-cross')), 'the second has its wall before its portal');
  // Both sections, and the way from one portal to the other behind them.
  const cells = [...sections.flatMap(s => s.brief.cells), ...cellsOf(60, 14, (x, y) => y >= 11 || y >= 9 && (x === 7 || x === 8 || x === 49 || x === 50))];
  const blockers = sections.flatMap(solid), centre = c => ({ x: (c.x + .5) * S, y: (c.y + .5) * S });
  const route = createRegionRouteSearch(createRegionMask({ cells, cellSize: S }), blockers, centre({ x: 7, y: 12 }), 12);
  // Ground clear of the curve's wall that a body fits on, between the two sections' portals.
  const shut = cells.filter(c => c.y >= 2 && c.y < 9 && !blockers.some(shape => shapesOverlap(shape, circle(centre(c).x, centre(c).y, 12))) && !route(centre(c)));
  assert.deepEqual(shut, []);
});
