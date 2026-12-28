import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRefuse } from '../map/micro/strategies/refuse.ts';
import { placeSalvageLoot } from '../map/micro/strategies/salvage-loot.ts';
import { rect } from '../shared/shape.ts';
import { createAccessMask, elementShapes } from '../map/micro/geometry.ts';
import { microMetrics } from '../map/micro/metrics.ts';
import { portalStands, validatePortalReach } from '../map/micro/portals.ts';
import { cellsOf } from './helpers/cells.js';
import { briefOf, MASKS, SMALL_MASKS, SIZE } from './helpers/region-masks.js';
import { lootReachable, lootRoofMap } from './helpers/loot-shape.js';

const brief = briefOf('refuse');

test('salvage keeps the first find for a reachable corner when the preferred one is cut off', () => {
  const west = { id: 'west', axis: 'v', x: 0, y: 2, length: 3 };
  const input = { ...brief('scrap', 1, cellsOf(10, 8), [west]), cellSize: 64 };
  // The thin divider fits between the field's samples at x = 256 and 288.
  // Seed 1 asks for one find and ranks the far right corner first.
  const divider = { part: 'obstacle', kind: 'low-rubble', shape: rect(271, 0, 2, 8 * input.cellSize) };
  const sites = placeSalvageLoot(input, [{ x: 0, y: 0, template: { parts: [divider] } }]);
  assert.equal(sites.length, 1);
  assert.ok(sites[0].x < 271);
  assert.equal(sites[0].id, 'scrap:salvage-1');
});

test('refuse is deterministic and keeps portal routes on varied masks', () => {
  let finds = 0;
  for (const [name, [cells, portals]] of Object.entries(SMALL_MASKS)) {
    const input = brief(name, 5, cells, portals);
    const result = buildRefuse(input);
    assert.ok(result.elements.length > 0, name);
    assert.deepEqual(validatePortalReach({ ...input, blockers: result.elements.flatMap(elementShapes) }, { search: 'thorough' }).errors, [], name);
    const shapes = result.elements.flatMap(elementShapes);
    // Loot is routed from the first stand, as the builder routes it (salvage-loot.ts), not the nearest. At the
    // narrower planning scale scrap packs tighter, and the sampled search used here can miss a winding
    // hunter-width route between portals that the thorough promise above proves (#2004), so a nearer
    // stand across such a route would be a search miss, not an unreachable find.
    const from = portalStands(input).flatMap(s => s.points)[0];
    const radius = microMetrics({ cellSize: SIZE, bodyProfile: 'live' }).clearance.contestant;
    for (const site of result.loot) {
      finds++;
      assert.ok(lootReachable(createAccessMask(input), shapes, result.loot, from, site, radius, lootRoofMap(result.elements)), name);
    }
    const reversed = structuredClone(input);
    reversed.cells.reverse();
    reversed.zones[0].cells.reverse();
    assert.deepEqual(buildRefuse(reversed).elements, result.elements, name);
  }
  assert.ok(finds > 0);
});

test('refuse handles a tiny lot and produces clustered low piles with occasional tall pieces', () => {
  const tiny = brief('tiny', 1, cellsOf(1, 1), []);
  assert.doesNotThrow(() => buildRefuse(tiny));
  const results = [1, 2, 3].map(seed => buildRefuse(brief('yard', seed, ...MASKS.yard)));
  assert.ok(results.some(result => result.manifest.piles > result.manifest.groups));
  assert.ok(results.some(result => result.manifest.tall > 0));
  const pieces = results.flatMap(result => result.elements);
  assert.ok(pieces.some(e => e.label.startsWith('flank-')));
  assert.ok(pieces.some(e => !Number.isInteger(e.x / SIZE) && !Number.isInteger(e.y / SIZE)));
  assert.ok(pieces.every(e => Number.isFinite(e.template.parts[0].appearance.salvage.angle)));
  assert.ok(results.flatMap(result => result.elements).every(element => element.template.parts.every(part =>
    part.part === 'obstacle' && (part.kind === 'low-rubble' || part.kind === 'container'))));
});

test('refuse starts accumulations at weak and strong hinted edges', () => {
  for (const strength of ['weak', 'strong']) {
    const input = brief('hinted', 5, cellsOf(10, 10), []);
    input.hints = [{ axis: 'h', x: 0, y: 0, length: 10, strength }];
    const result = buildRefuse(input);
    assert.ok(result.elements.length > 0);
    assert.ok(result.elements[0].y < SIZE, strength);
  }
});
