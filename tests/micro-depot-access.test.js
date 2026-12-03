import assert from 'node:assert/strict';
import test from 'node:test';
import { assertDepotAccess, SEEDS } from './helpers/depot-fixtures.js';
import { lootReachable, lootRoofMap } from './helpers/loot-shape.js';
import { createRegionMask } from '../map/micro/geometry.ts';
import { rect } from '../shared/shape.ts';
import { cellsOf } from './helpers/cells.js';

// The first seed on every mask at both room sizes; tests/slow/micro-depot-sweeps.test.js runs seeds
// 1 to 3 (#807).
test('every depot aisle is open to a contestant, indoors and out', () => assertDepotAccess(SEEDS.slice(0, 1)));
test('a case can be opened from its only reachable side, but not when enclosed', () => {
  const mask = createRegionMask({ cells: cellsOf(10, 10), cellSize: 40 });
  const site = { x: 200, y: 200, kind: 'gun-case' };
  const walls = [rect(150, 150, 10, 100), rect(150, 150, 100, 10), rect(150, 240, 100, 10)];
  const from = { x: 320, y: 200 };
  assert.ok(lootReachable(mask, walls, [site], from, site, 14));
  assert.equal(lootReachable(mask, [...walls, rect(240, 150, 10, 100)], [site], from, site, 14), false);
});

test('a case needs a reachable stand under the same roof', () => {
  const mask = createRegionMask({ cells: cellsOf(10, 10), cellSize: 40 });
  const site = { x: 200, y: 200, kind: 'gun-case' };
  const from = { x: 320, y: 200 };
  const roofMap = lootRoofMap([{ x: 190, y: 190, template: { w: 20, h: 20, encloses: true, parts: [] } }]);
  assert.ok(lootReachable(mask, [], [site], from, site, 14));
  assert.equal(lootReachable(mask, [], [site], from, site, 14, roofMap), false);
});
