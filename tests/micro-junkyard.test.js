import test from 'node:test';
import assert from 'node:assert/strict';
import { JUNKYARD_REGISTRY, buildJunkyard } from '../map/micro/strategies/junkyard.ts';
import { buildRefuse } from '../map/micro/strategies/refuse.ts';
import { executeDelegation, executionLeaves, flattenDelegationResult } from '../map/micro/delegation-execute.ts';
import { saveDelegationSnapshot, readDelegationSnapshot } from '../map/micro/delegation-snapshot.ts';
import { validateBriefPartition } from '../map/micro/delegation.ts';
import { validatePortalReach } from '../map/micro/portals.ts';
import { validateFillConstraints } from '../map/micro/margins.ts';
import { elementShapes } from '../map/micro/geometry.ts';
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

test('sorting banks leave connected side lots for Refuse and nested Junkyards', () => {
  for (const [masks, type] of [[SMALL_MASKS, 'refuse'], [MASKS, 'junkyard']]) {
    const input = brief('ell', 5, ...masks.ell);
    const node = executeDelegation(input, JUNKYARD_REGISTRY);
    const owners = executionLeaves(node), flat = flattenDelegationResult(node);
    assert.ok(node.children.some(child => child.retained.brief.type === type));
    assert.deepEqual(validateBriefPartition(input, owners.map(o => o.brief)), []);
    const blockers = flat.elements.flatMap(e => elementShapes(e));
    for (const owner of [...owners, flat]) {
      assert.deepEqual(validateFillConstraints(owner.brief, owner.elements.flatMap(e => elementShapes(e, true))), []);
      assert.deepEqual(validatePortalReach({ ...owner.brief, blockers }, { search: 'thorough' }).errors, []);
    }
    assert.ok(flat.loot.length && flat.loot.every(s => !s.kind && s.labels.join() === 'common'));
    if (masks === MASKS) assert.ok(node.retained.elements.some(e => e.label.startsWith('bay-')));
    const parts = flat.elements.flatMap(e => e.template.parts);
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
