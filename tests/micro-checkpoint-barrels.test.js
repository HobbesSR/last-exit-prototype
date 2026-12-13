import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRegion } from '../map/micro/region-types.ts';
import { createAccessMask, createFillMask, elementShapes, findRegionRoute, shapesOverlap } from '../map/micro/geometry.ts';
import { hunterClearance, portalStands, validatePortalReach } from '../map/micro/portals.ts';
import { portalMargin } from '../map/micro/hints.ts';
import { microMetrics } from '../map/micro/metrics.ts';
import { circle, rect } from '../shared/shape.ts';
import { cellsOf } from './helpers/cells.js';

const SIZE = 40;
const shapes = {
  yard: [cellsOf(24, 18), [{ id: 'west', axis: 'v', x: 0, y: 7, length: 3 },
    { id: 'east', axis: 'v', x: 24, y: 12, length: 3 }, { id: 'north', axis: 'h', x: 18, y: 0, length: 2 }]],
  ell: [cellsOf(30, 30, (x, y) => y < 12 || x < 12),
    [{ id: 'east', axis: 'v', x: 30, y: 4, length: 3 }, { id: 'south', axis: 'h', x: 2, y: 30, length: 4 }]],
  one: [cellsOf(20, 16), [{ id: 'west', axis: 'v', x: 0, y: 6, length: 3 }]],
  tiny: [cellsOf(8, 4), [{ id: 'west', axis: 'v', x: 0, y: 0, length: 4 },
    { id: 'east', axis: 'v', x: 8, y: 0, length: 4 }]],
};
const input = (name, seed, cells = shapes[name][0], portals = shapes[name][1]) => ({
  id: name, seed, type: 'checkpoint', cellSize: SIZE, cells,
  zones: [{ tier: 3, bonus: 0, cells }], portals,
});
const barrels = result => result.elements.filter(e => e.label.startsWith('checkpoint-explosive-barrel-'));
const layout = result => result.elements.filter(e => !barrels(result).includes(e));
const box = e => rect(e.x, e.y, e.template.w, e.template.h);

// The checkpoint's barrels (#1847, adopted with the controlled crossing in #1656) replace the
// chicane's side-yard crates (#575) as its only pass after the layout.
test('barrels follow canonical cells and keep a cell from the layout, out of portal margins, clear of loot and portal routes', () => {
  let placed = 0;
  for (const name of ['yard', 'ell', 'one']) for (const seed of [1, 4]) {
    const brief = input(name, seed), result = buildRegion(brief);
    assert.deepEqual(buildRegion(input(name, seed, [...brief.cells].reverse())).elements, result.elements, `${name} cell order`);
    assert.ok(barrels(result).length <= 2);
    assert.equal(result.manifest.explosiveBarrels ?? 0, barrels(result).length);
    placed += barrels(result).length;
    const fill = createFillMask(brief), margin = new Set(portalMargin(brief, 1).map(c => `${c.x},${c.y}`));
    for (const [i, barrel] of barrels(result).entries()) {
      assert.equal(barrel.label, `checkpoint-explosive-barrel-${i + 1}`);
      assert.ok(fill.contains(rect(barrel.x - SIZE, barrel.y - SIZE, 3 * SIZE, 3 * SIZE)), `${name} ${barrel.label} has a cell of fill round it`);
      assert.ok(!margin.has(`${barrel.x / SIZE},${barrel.y / SIZE}`));
      for (const other of layout(result)) {
        const a = box(barrel), b = box(other);
        const gap = Math.max(b.x - a.x - a.w, a.x - b.x - b.w, b.y - a.y - a.h, a.y - b.y - b.h);
        assert.ok(gap >= SIZE - 1e-9 || elementShapes(other).every(shape => !shapesOverlap(shape, rect(a.x - SIZE, a.y - SIZE, a.w + 2 * SIZE, a.h + 2 * SIZE))),
          `${name}: ${barrel.label} keeps a cell from ${other.label}`);
      }
    }
    const blockers = result.elements.flatMap(e => elementShapes(e, true));
    assert.deepEqual(validatePortalReach({ ...brief, blockers }).errors, [], `${name} portal promise`);
    const radius = microMetrics({ cellSize: SIZE, bodyProfile: 'cell' }).lootRadius;
    for (const site of result.loot) assert.ok(blockers.every(shape => !shapesOverlap(circle(site.x, site.y, radius), shape)));
  }
  assert.ok(placed > 0, 'the sample places barrels');
});

test('explicit reduced fill is honored and an open fallback stays open', () => {
  const brief = input('one', 4), clearCells = brief.cells.filter(c => c.x >= 12 && c.x < 15);
  const fillCells = brief.cells.filter(c => c.x < 12 || c.x >= 15);
  const result = buildRegion({ ...brief, fillCells, clearCells });
  assert.ok(barrels(result).every(e => fillCells.some(c => c.x * SIZE === e.x && c.y * SIZE === e.y)));
  const small = cellsOf(2, 2), open = buildRegion(input('open', 1, small, []));
  assert.equal(open.elements.length, 0);
});

test('narrow dumbbell necks keep a hunter route into an unported far room', () => {
  let compared = 0;
  for (const width of [2, 3]) for (const seed of [3, 25]) for (const multiple of [false, true]) {
    // The booth stands nearest the region's middle, so the neck sits east of it, where the booth doesn't close it.
    const cells = cellsOf(30, 12, (x, y) => x < 18 || x >= 22 || (y >= 5 && y < 5 + width));
    const portals = [{ id: 'west', axis: 'v', x: 0, y: 5, length: 2 },
      ...multiple ? [{ id: 'north', axis: 'h', x: 4, y: 0, length: 2 }] : []];
    const brief = input('dumbbell', seed, cells, portals);
    const result = buildRegion(brief), access = createAccessMask(brief);
    const start = portalStands(brief)[0].points[0], far = { x: 28.5 * SIZE, y: 6.5 * SIZE };
    const route = blockers => findRegionRoute(access, blockers, start, far, hunterClearance(SIZE));
    const original = layout(result).flatMap(e => elementShapes(e));
    const final = result.elements.flatMap(e => elementShapes(e));
    if (route(original)) {
      compared++;
      assert.ok(route(final), `barrel route: width ${width}, seed ${seed}, multiple ${multiple}`);
    }
    for (const site of result.loot.filter(site => site.x >= 22 * SIZE).slice(0, 12))
      if (routeTo(site, original)) assert.ok(routeTo(site, final), `far-room loot ${site.x},${site.y}`);
    function routeTo(site, blockers) {
      return findRegionRoute(access, blockers, start, site, microMetrics({ cellSize: SIZE, bodyProfile: 'cell' }).clearance.contestant);
    }
  }
  assert.ok(compared >= 4, `${compared} layout-accessible dumbbells compared`);
});
