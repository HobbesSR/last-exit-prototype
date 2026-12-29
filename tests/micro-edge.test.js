import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRegion } from '../map/micro/region-types.ts';
import { briefShapeErrors } from '../map/micro/brief-validation.ts';
import { diagnoseRegion } from '../map/micro/diagnose.ts';
import { createRegionMask, createRegionRouteSearch, elementShapes, shapesOverlap } from '../map/micro/geometry.ts';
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

// A long stretch of the curve, turning a little at every sixth cell, with ten cells of ground below it.
const LONG = Array.from({ length: 12 }, (_, i) => ({ x: -6 + 6 * i, y: 1 + (i - 5.5) ** 2 * .3 }));
const deep = (x, y) => Math.min(...LONG.slice(1).map((b, i) => {
  const a = LONG[i], dx = b.x - a.x, dy = b.y - a.y;
  return ((y - a.y) * dx - (x - a.x) * dy) / Math.hypot(dx, dy);
}));
const longCells = cellsOf(54, 24, (x, y) => deep(x + .5, y + .5) > 0 && deep(x + .5, y + .5) < 10);
const longBrief = seed => {
  const foot = x => 1 + Math.max(...longCells.filter(c => c.x === x).map(c => c.y));
  const portal = x => ({ id: `p${x}`, axis: 'h', x, y: Math.min(foot(x), foot(x + 1)), length: 2 });
  return { ...chainBrief({ id: 'edge', seed, type: 'edge', cells: longCells, portals: [portal(12), portal(40)] }), outline: [LONG.map(p => ({ x: p.x * SIZE, y: p.y * SIZE }))] };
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
