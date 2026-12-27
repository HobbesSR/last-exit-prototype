import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRegion } from '../map/micro/region-types.ts';
import { createAccessMask, elementShapes, shapesOverlap } from '../map/micro/geometry.ts';
import { portalStands, validatePortalReach } from '../map/micro/portals.ts';
import { microMetrics } from '../map/micro/metrics.ts';
import { circle } from '../shared/shape.ts';
import { cellsOf } from './helpers/cells.js';
import { briefOf, MASKS, SIZE } from './helpers/region-masks.js';
import { lootReachable, lootShape } from './helpers/loot-shape.js';

function checkAccess(result) {
  const { brief, elements, loot } = result;
  const shapes = elements.flatMap(element => elementShapes(element));
  const cases = loot.filter(site => site.kind).map(site => lootShape(site, 0));
  assert.deepEqual(validatePortalReach({ ...brief, blockers: [...shapes, ...cases] }).errors, []);
  const mask = createAccessMask(brief);
  const from = portalStands(brief)[0].points[0];
  const radius = microMetrics({ cellSize: SIZE, bodyProfile: 'live' }).clearance.contestant;
  for (const site of loot) assert.ok(lootReachable(mask, shapes, loot, from, site, radius));
  return shapes;
}

test('connective ground keeps routes and only scatters loose common supplies', () => {
  for (const type of ['open', 'cover']) {
    const input = briefOf(type)('field', 3, ...MASKS.field);
    const result = buildRegion(input);
    const shapes = checkAccess(result);
    if (type === 'open') assert.equal(shapes.length, 0);
    assert.ok(result.loot.length);
    for (const site of result.loot) {
      assert.equal(site.kind, undefined);
      assert.deepEqual(site.labels, ['common']);
      if (type === 'cover') assert.ok(shapes.some(shape => shapesOverlap(circle(site.x, site.y, 2 * SIZE), shape)));
    }
  }
});

test('a shipyard told to fence strong hints leaves weak ones open and keeps its loads', () => {
  const input = { ...briefOf('shipyard')('fences', 7, cellsOf(30, 24), [{ id: 'east', axis: 'v', x: 30, y: 4, length: 3 }]),
    hints: [{ axis: 'h', x: 4, y: 0, length: 20, strength: 'strong' }, { axis: 'h', x: 4, y: 24, length: 20, strength: 'weak' }] };
  const all = buildRegion(input), strong = buildRegion({ ...input, parameters: { shipyardFences: 'strong' } });
  const split = result => [true, false].map(fence => result.elements.filter(e => e.label.startsWith('yard-edge-wall') === fence));
  const top = element => element.y < 12 * input.cellSize;
  const [fences, loads] = split(all), [kept, sameLoads] = split(strong);
  assert.ok(loads.length && fences.some(top) && fences.some(e => !top(e)), 'both hints are fenced by default');
  assert.deepEqual(kept, fences.filter(top));
  assert.deepEqual(sameLoads, loads);
  assert.deepEqual(strong.loot, all.loot);
  checkAccess(strong);
  assert.throws(() => buildRegion({ ...input, parameters: { shipyardFences: 'weak' } }), /shipyardFences must be strong/);
});

test('shipyard turns rows into both arms, keeps case access and leaves thin ground clear', () => {
  const yard = briefOf('shipyard');
  const input = yard('elbow', 7, cellsOf(36, 36, (x, y) => y < 15 || x < 15), [
    { id: 'east', axis: 'v', x: 36, y: 4, length: 3 },
    { id: 'south', axis: 'h', x: 2, y: 36, length: 4 },
  ]);
  const result = buildRegion(input);
  assert.ok(result.elements.some(e => e.template.w > e.template.h));
  assert.ok(result.elements.some(e => e.template.h > e.template.w));
  assert.ok(result.manifest.through && result.loot.length);
  assert.equal(result.loot.length, result.manifest.loads - result.manifest.sealed);
  checkAccess(result);
  const search = buildRegion({ ...input, parameters: { lootProfile: 'search' } });
  assert.deepEqual(search.elements, result.elements);
  assert.ok(search.loot.length && search.loot.length < result.loot.length, 'some freight stays empty');
  for (const site of search.loot) {
    const label = { 'starred-case': 'tool', 'gun-case': 'weapon', 'ammo-canister': 'ammo' }[site.kind];
    assert.deepEqual(site.labels, [label]);
  }
  checkAccess(search);
  assert.deepEqual(buildRegion({ ...input, cells: [...input.cells].reverse() }).elements, result.elements);
  const thin = yard('thin', 7, cellsOf(25, 7), []);
  assert.equal(buildRegion(thin).elements.length, 0);
  assert.throws(() => buildRegion({ ...thin, parameters: { shipyardFences: 'weak' } }), /shipyardFences must be strong/, 'a yard with no loads still checks it');
});
