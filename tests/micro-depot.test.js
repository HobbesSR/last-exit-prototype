import { lootShape } from './helpers/loot-shape.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRegion } from '../map/micro/region-types.ts';
import { createRegionMask, elementShapes, shapesOverlap } from '../map/micro/geometry.ts';
import { validatePortalReach } from '../map/micro/portals.ts';
import { microMetrics } from '../map/micro/metrics.ts';
import { cellsOf } from './helpers/cells.js';
import { MASKS, SEEDS, SIZE, assertDepotPromise, blockers, brief } from './helpers/depot-fixtures.js';
import { cordWork } from '../map/micro/cord-witness.ts';

// The first seed on every mask under each parameter set; tests/slow/micro-depot-sweeps.test.js runs
// all eight. Independence from the brief's cell order is the builder contract's to show
// (micro-builder-contract, depot already a contract type): the depot inherits it from the canonical
// sort in createRegionMask (map/micro/geometry.ts), and only the contract fails when that sort is
// removed; micro-depot-routing's reversed-order test stays green then (#807, review 633).
test('a depot region keeps the portal promise over masks and parameters', () => assertDepotPromise(SEEDS.slice(0, 1)));

test('depots roll loot by zone and keep every site clear of walls, doors and containers', () => {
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

/** A `w` × `h` depot with a two-cell portal every `step` cells along all four sides. */
const portalled = (w, h, step) => {
  const portals = [];
  for (let x = 2; x < w - 4; x += step) portals.push({ id: `n${x}`, axis: 'h', x, y: 0, length: 2 }, { id: `s${x}`, axis: 'h', x, y: h, length: 2 });
  for (let y = 2; y < h - 4; y += step) portals.push({ id: `w${y}`, axis: 'v', x: 0, y, length: 2 }, { id: `e${y}`, axis: 'v', x: w, y, length: 2 });
  return brief('portalled', 3, cellsOf(w, h), portals);
};

// The cost witness that runs every time (31, "A test's cost is part of the change"): counts, not
// a duration. 104 portals take 32 cord searches, about one a placed group, each with a whole-region mesh. When the witness
// outgrew a fixed point limit, every later commit failed as `budget` and `commitEach` split it
// into more whole-region proofs (#801). This region passes the old 16,384-point limit: with it
// the build took 98 meshes, so a limit set too low again fails here, in every run, for 1.6 s.
test('a many-portal depot proves its cord with few whole-region meshes', () => {
  const before = { ...cordWork };
  const result = buildRegion(portalled(125, 94, 4));
  assert.ok(result.manifest.warehouses === 1 && result.manifest.sheds > 10, JSON.stringify(result.manifest));
  const calls = cordWork.calls - before.calls, meshes = cordWork.meshBuilds - before.meshBuilds;
  assert.ok(calls <= 40 && meshes <= 40, `cord searches ${calls}, meshes ${meshes}, ceiling 40 each (#801)`);
});

test('thin rectangular depot keeps a hunter aisle between opposite sides', () => {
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
