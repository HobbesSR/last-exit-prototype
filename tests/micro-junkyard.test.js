import test from 'node:test';
import { bounds } from '../shared/shape.ts';
import assert from 'node:assert/strict';
import { JUNKYARD_REGISTRY, buildJunkyard } from '../map/micro/strategies/junkyard.ts';
import { buildRefuse } from '../map/micro/strategies/refuse.ts';
import { executeDelegation, executionLeaves, flattenDelegationResult } from '../map/micro/delegation-execute.ts';
import { saveDelegationSnapshot, readDelegationSnapshot } from '../map/micro/delegation-snapshot.ts';
import { validateBriefPartition } from '../map/micro/delegation.ts';
import { microMetrics } from '../map/micro/metrics.ts';
import { portalStands, validatePortalReach } from '../map/micro/portals.ts';
import { validateFillConstraints } from '../map/micro/margins.ts';
import { createAccessMask, elementShapes, findRegionRoute, travelClear } from '../map/micro/geometry.ts';
import { OBSTACLE_TYPES } from '../shared/obstacle-types.ts';
import { briefOf, MASKS, SMALL_MASKS } from './helpers/region-masks.js';
import { cellsOf } from './helpers/cells.js';

const brief = briefOf('junkyard');

test('small Junkyard uses Refuse over the original brief without inventing a seam', () => {
  const input = brief('strip', 5, cellsOf(3, 10), [{ id: 'north', axis: 'h', x: 0, y: 0, length: 3 }]);
  const result = buildJunkyard(input);
  assert.ok(result.elements.length);
  assert.deepEqual(result.elements, buildRefuse(input).elements);
  assert.deepEqual(result.brief, input);
  assert.equal(result.relinquished?.length ?? 0, 0);
});

test('connected arms share one yard, an accessible office and a passable boom', () => {
  for (const masks of [SMALL_MASKS, MASKS]) {
    const input = brief('ell', 5, ...masks.ell);
    const node = executeDelegation(input, JUNKYARD_REGISTRY);
    const owners = executionLeaves(node), flat = flattenDelegationResult(node);
    assert.equal(owners.length, 1);
    const office = flat.elements.find(e => e.label === 'yard-office');
    assert.ok(office?.template.encloses && office.template.roofs.length);
    const crane = flat.elements.find(e => e.label === 'yard-crane');
    assert.ok(crane?.template.parts[0].appearance.crane);
    assert.deepEqual(validateBriefPartition(input, owners.map(o => o.brief)), []);
    const blockers = flat.elements.flatMap(e => elementShapes(e));
    const mask = createAccessMask(input), size = input.cellSize;
    // A contestant's clearance: the builder routes a hunter's (wider) through each site, so any body
    // that fits the yard fits here. A literal 0.4 cells (#2004) now exceeds the hunter's own.
    const body = microMetrics({ cellSize: size, bodyProfile: 'cell' }).clearance.contestant;
    const entry = portalStands(input)[0].points[0];
    const centre = { x: office.x + size * 2, y: office.y + size * 1.5 };
    assert.ok(findRegionRoute(mask, blockers, entry, centre, body));
    const direction = crane.template.parts[0].appearance.crane;
    const [dx, dy] = { E: [1, 0], W: [-1, 0], N: [0, -1], S: [0, 1] }[direction];
    const aisle = offset => ({ x: crane.x + size * (1 + dx * 2.5 + dy * offset),
      y: crane.y + size * (1 + dy * 2.5 - dx * offset) });
    assert.ok(travelClear(mask, blockers, aisle(-.5), aisle(.5), body));
    assert.ok(findRegionRoute(mask, blockers, entry, aisle(0), body));
    for (const owner of [...owners, flat]) {
      assert.deepEqual(validateFillConstraints(owner.brief, owner.elements.flatMap(e => elementShapes(e, true))), []);
      assert.deepEqual(validatePortalReach({ ...owner.brief, blockers }, { search: 'thorough' }).errors, []);
    }
    assert.ok(flat.loot.length && flat.loot.every(s => !s.kind && s.labels.join() === 'common'));
    if (masks === MASKS) {
      for (const prefix of ['bay-', 'yard-fence-', 'torn-panel-', 'mound-0-']) {
        assert.ok(node.retained.elements.some(e => e.label.startsWith(prefix)), prefix);
      }
      const cars = flat.elements.filter(e => e.label.startsWith('yard-car-'));
      assert.ok(cars.length);
      for (const car of cars) {
        const { interaction, shape } = car.template.parts[0], box = bounds(shape);
        assert.equal(interaction.kind, 'trunk');
        assert.equal(interaction.table, 'common');
        const [dx, dy] = { E: [1, 0], W: [-1, 0], N: [0, -1], S: [0, 1] }[interaction.side];
        const rear = { x: car.x + box.x + box.w / 2 + dx * (box.w / 2 + .75 * size),
          y: car.y + box.y + box.h / 2 + dy * (box.h / 2 + .75 * size) };
        assert.ok(findRegionRoute(mask, blockers, entry, rear, body));
      }
    }
    const parts = flat.elements.flatMap(e => e.template.parts).filter(p => p.appearance?.salvage);
    const banks = parts.filter(p => p.appearance.salvage.piece === 'bank');
    assert.ok(banks.length);
    for (const bank of banks) {
      const [a, b] = bank.shape.points;
      const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
      assert.ok(Math.min(dx, dy, Math.abs(dx - dy)) > 0.01, 'bank edge is off-axis and off-diagonal');
    }
    for (const part of parts) {
      const expected = part.appearance.salvage.piece === 'tall' ? 'block' : 'pass';
      const { sight, shots, throws } = OBSTACLE_TYPES[part.kind];
      assert.deepEqual([sight, shots, throws], [expected, expected, expected]);
    }
    const snapshot = JSON.parse(JSON.stringify(saveDelegationSnapshot(node, { omitResults: true })));
    assert.deepEqual(readDelegationSnapshot(snapshot, JUNKYARD_REGISTRY), node);
  }
});
