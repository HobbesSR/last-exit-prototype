import { lootShape } from './helpers/loot-shape.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRegion } from '../map/micro/region-types.ts';
import { createRegionMask, elementShapes, shapesOverlap } from '../map/micro/geometry.ts';
import { validatePortalReach } from '../map/micro/portals.ts';
import { microMetrics } from '../map/micro/metrics.ts';
import { cellsOf } from './helpers/cells.js';
import { assertWithinBudget } from './helpers/budget.js';
import { SIZE, brief, MASKS, SEEDS, blockers } from './helpers/plant-fixtures.js';
import { assertPlantPromise } from './helpers/plant-promise.js';

// The fast tier runs two seeds; tests/slow/micro-plant-promise.test.js runs them all.
test('a plant region keeps the portal promise over seeds, masks and parameters', () => assertPlantPromise(SEEDS.slice(0, 2)));

test('plants are deterministic and independent of the order of the brief\'s cells', () => {
  const [cells, portals] = MASKS.field;
  for (const seed of SEEDS) {
    const result = buildRegion(brief('field', seed, cells, portals));
    assert.deepEqual(buildRegion(brief('field', seed, [...cells].reverse(), portals)).elements, result.elements);
  }
});

test('plants roll loot by zone and keep every site clear of machines, pipes and the shed', () => {
  const [cells, portals] = MASKS.field;
  const input = brief('field', 11, cells, portals);
  input.zones = [{ tier: 2, bonus: 0, cells: cells.filter(c => c.y < 15) },
    { tier: 5, bonus: 0, cells: cells.filter(c => c.y >= 15) }];
  const result = buildRegion(input), mask = createRegionMask(input);
  const shapes = result.elements.flatMap(element => elementShapes(element, true));
  const radius = microMetrics({ cellSize: SIZE, bodyProfile: 'cell' }).lootRadius;
  assert.ok(result.loot.length > 0);
  for (const site of result.loot) {
    assert.ok(typeof site.table === 'string');
    const disc = lootShape(site, radius);
    assert.ok(mask.contains(disc));
    assert.ok(shapes.every(shape => !shapesOverlap(disc, shape)));
  }
});

test('a macro-sized plant with hundreds of portals builds quickly', () => {
  const cells = cellsOf(200, 150), portals = [];
  for (let x = 2; x < 196; x += 4) portals.push({ id: `n${x}`, axis: 'h', x, y: 0, length: 2 }, { id: `s${x}`, axis: 'h', x, y: 150, length: 2 });
  for (let y = 2; y < 146; y += 4) portals.push({ id: `w${y}`, axis: 'v', x: 0, y, length: 2 }, { id: `e${y}`, axis: 'v', x: 200, y, length: 2 });
  const started = performance.now();
  const result = buildRegion(brief('macro', 3, cells, portals));
  assertWithinBudget(performance.now() - started, 3000, 'macro plant built');
  assert.ok(result.manifest.machines > 100 && result.manifest.pipes > 50);
});

test('plant can place geometry against a hinted edge while protecting portals', () => {
  const cells = cellsOf(40, 30);
  const portals = [{ id: 'west', axis: 'v', x: 0, y: 10, length: 3 }, { id: 'east', axis: 'v', x: 40, y: 10, length: 3 }];
  const hints = [{ axis: 'h', x: 0, y: 0, length: 40 }];
  const input = { ...brief('hinted', 1, cells, portals), hints };
  const result = buildRegion(input);
  assert.ok(result.elements.some(element => element.y === 0), 'a piece reaches the hinted north edge');
  assert.deepEqual(validatePortalReach({ ...input, blockers: blockers(result) }).errors, []);
});

test('large concave plant with many portals keeps a safe hinted attachment', () => {
  const cells = cellsOf(80, 30, (x, y) => y < 15 || x < 45);
  const portals = Array.from({ length: 33 }, (_, i) => ({ id: `north-${i}`, axis: 'h', x: i * 2, y: 0, length: 2 }));
  portals.push({ id: 'south', axis: 'h', x: 8, y: 30, length: 2 });
  const input = { ...brief('many-concave', 4, cells, portals), hints: [{ axis: 'v', x: 0, y: 17, length: 12 }] };
  const result = buildRegion(input);
  assert.ok(result.elements.some(element => element.x === 0), 'a piece reaches the hinted west edge');
  assert.deepEqual(validatePortalReach({ ...input, blockers: blockers(result) }).errors, []);
});

test('thin rectangular plant keeps a hunter aisle between opposite sides', () => {
  const cells = cellsOf(10, 18);
  const portals = [{ id: 'north', axis: 'h', x: 1, y: 0, length: 2 },
    { id: 'south', axis: 'h', x: 1, y: 18, length: 2 }];
  const input = brief('thin', 7, cells, portals);
  const result = buildRegion(input);
  assert.deepEqual(validatePortalReach({ ...input, blockers: blockers(result) }).errors, []);
  for (const element of result.elements.filter(e => e.template.parts.length)) {
    const x = element.x / SIZE, width = element.template.w / SIZE;
    assert.ok(x >= 2 || 10 - x - width >= 2, `${element.label} leaves an aisle on one side`);
  }
});
