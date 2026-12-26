import test from 'node:test';
import assert from 'node:assert/strict';
import { CELL_SCALE } from '../map/kernel/scale.ts';
import { buildRegion } from '../map/micro/region-types.ts';
import { createRegionMask, elementShapes, shapesOverlap } from '../map/micro/geometry.ts';
import { validatePortalReach } from '../map/micro/portals.ts';
import { microMetrics } from '../map/micro/metrics.ts';
import { circle, convex } from '../shared/shape.ts';

function brief(seed, irregular = false, parameters) {
  const cells = [];
  for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++)
    if (!irregular || y < 6 || x < 6) cells.push({ x, y });
  return { id: irregular ? 'ell' : 'square', seed, type: 'rubble', cellSize: 40, cells,
    zones: [{ tier: 2, bonus: 0, cells }],
    portals: irregular
      ? [{ id: 'east', axis: 'v', x: 12, y: 2, length: 2 },
        { id: 'south', axis: 'h', x: 1, y: 12, length: 3 },
        { id: 'corner', axis: 'h', x: 7, y: 6, length: 4 }]
      : [{ id: 'west', axis: 'v', x: 0, y: 2, length: 3 },
        { id: 'east', axis: 'v', x: 12, y: 2, length: 3 }],
    ...(parameters ? { parameters } : {}) };
}

const blockers = result => result.elements.flatMap(element => elementShapes(element));

test('rubble keeps all portal stands and routes clear on rectangular and irregular masks', () => {
  for (const irregular of [false, true]) for (const seed of [1, 2, 3, 41]) {
    const input = brief(seed, irregular);
    const result = buildRegion(input);
    assert.ok(result.elements.length > 0, `seed ${seed}, irregular ${irregular}`);
    // Rubble places against a live cord, so its proof is the thorough search's (20.10).
    assert.deepEqual(validatePortalReach({ ...input, blockers: blockers(result) }, { search: 'thorough' }).errors, [],
      `seed ${seed}, irregular ${irregular}`);
    assert.deepEqual(result.elements, buildRegion({ ...input, cells: [...input.cells].reverse() }).elements);
  }
});

test('rubble rolls loot by zone and keeps every site clear of geometry', () => {
  const input = brief(21, false, { density: 1 });
  const upper = input.cells.filter(c => c.y < 6), lower = input.cells.filter(c => c.y >= 6);
  input.zones = [{ tier: 2, bonus: 0, cells: upper },
    { tier: 5, bonus: 0, cells: lower }];
  const result = buildRegion(input), mask = createRegionMask(input), obstacles = blockers(result);
  const radius = microMetrics({ cellSize: input.cellSize, bodyProfile: 'cell' }).lootRadius;
  assert.ok(result.loot.length > 0);
  assert.ok(result.loot.every(site => typeof site.table === 'string'));
  for (const site of result.loot) {
    const disc = circle(site.x, site.y, radius);
    assert.ok(mask.contains(disc));
    assert.ok(obstacles.every(shape => !shapesOverlap(disc, shape)));
  }
  assert.equal(result.manifest.loot, result.loot.length);
});

test('rubble piles keep local convex geometry and the portal cord on a cut-out', () => {
  const input = brief(9, true, { density: 1 });
  const region = buildRegion(input);
  const shapes = blockers(region), mask = createRegionMask(input);
  assert.ok(shapes.length > 0);
  assert.equal(region.manifest.rubblePiles, shapes.length);
  for (const element of region.elements) {
    const local = element.template.parts[0].shape;
    assert.equal(local.kind, 'polygon');
    assert.ok(convex(local.points));
    assert.ok(local.points.every(p => p.x >= 0 && p.x <= element.template.w && p.y >= 0 && p.y <= element.template.h));
  }
  assert.ok(shapes.every(shape => mask.contains(shape)));
  assert.deepEqual(validatePortalReach({ ...input, blockers: shapes }, { search: 'thorough' }).errors, []);
});

function thinField(width) {
  const cells = Array.from({ length: width * 4 }, (_, i) => ({ x: i % width, y: Math.floor(i / width) }));
  return {
    id: 'thin-rubble', seed: 0, type: 'rubble', cellSize: 40, cells,
    zones: [{ tier: 2, bonus: 0, cells }],
    portals: [
      { id: 'west', axis: 'v', x: 0, y: 0, length: 2 },
      { id: 'east', axis: 'v', x: width, y: 0, length: 2 },
    ],
  };
}

test('a thin field missed by the cluster lattice gets spaced interior infill at full density', () => {
  const input = thinField(6);
  const parameters = { density: 1 };
  const region = buildRegion({ ...input, parameters });
  assert.equal(region.manifest.rubblePiles, 1);
  const [pile] = region.elements;
  assert.match(pile.label, /^rubble-pile-infill-/);
  assert.equal(pile.template.parts[0].kind, 'low-rubble');
  assert.ok(pile.x >= 40 && pile.y >= 40);
  assert.ok(pile.x + pile.template.w <= 5 * 40 && pile.y + pile.template.h <= 3 * 40);
  assert.deepEqual(validatePortalReach({ ...input, blockers: blockers(region) }, { search: 'thorough' }).errors, []);
  const reversed = [...input.cells].reverse();
  assert.deepEqual(region.elements, buildRegion({
    ...input, parameters, cells: reversed, zones: [{ ...input.zones[0], cells: reversed }],
  }).elements);
  assert.equal(buildRegion({ ...input, parameters: { density: 0 } }).manifest.rubblePiles, 0);

  // A cluster at one end no longer spends the other end's infill allowance.
  const strip = thinField(10);
  const pair = buildRegion({ ...strip, parameters }).elements;
  assert.equal(pair.length, 2);
  assert.equal(pair.filter(piece => piece.label.startsWith('rubble-pile-infill-')).length, 1);
  const [left, right] = pair.sort((a, b) => a.x - b.x);
  assert.ok(right.x - left.x - left.template.w >= CELL_SCALE.doorway * strip.cellSize);
});

test('rubble skins mark the low piles and change nothing else', () => {
  const input = brief(3, true, { density: 1 }), plain = buildRegion(input), at = rubbleSkins => buildRegion({ ...input, parameters: { density: 1, rubbleSkins } });
  assert.deepEqual(at('boulder').elements, plain.elements);
  for (const skin of ['mixed', 'brick']) {
    const region = at(skin), parts = region.elements.map(e => e.template.parts[0]), low = parts.filter(p => p.kind === 'low-rubble');
    assert.ok(low.length && low.length < parts.length);
    assert.ok(parts.every(p => (p.kind === 'low-rubble') === (p.appearance?.rubble === skin)));
    const unmarked = region.elements.map(e => ({ ...e, template: { ...e.template, parts: e.template.parts.map(p => { if (p.kind !== 'low-rubble') return p; const { appearance: _, ...rest } = p; return rest; }) } }));
    assert.deepEqual([unmarked, region.loot, region.manifest], [plain.elements, plain.loot, plain.manifest]);
  }
  assert.throws(() => at('marble'), /rubbleSkins must be boulder, mixed, slab, brick, earth, waste/);
});

test('undersized rubble falls back to open, and one portal carries no route obligation', () => {
  const small = brief(1);
  small.cells = small.cells.filter(c => c.x < 2 && c.y < 3);
  small.zones[0].cells = small.cells;
  small.portals = [];
  assert.deepEqual(buildRegion(small).elements, []);
  const one = brief(1, false, { density: 1 });
  one.portals = one.portals.slice(0, 1);
  assert.ok(buildRegion(one).elements.length > 0);
});

test('pilot hints guide the first pile of an eligible lattice slot', () => {
  const input = brief(1, false, { density: 1 });
  input.hints = [{ axis: 'h', x: 0, y: 0, length: 12, strength: 'weak' }];
  const baseline = buildRegion(input);
  const pilot = baseline;
  assert.ok(pilot.elements.some(e => /^rubble-pile-.*-0$/.test(e.label) && e.y === 0));
  assert.deepEqual(validatePortalReach({ ...input, blockers: blockers(pilot) }, { search: 'thorough' }).errors, []);
});
