import test from 'node:test';
import assert from 'node:assert/strict';
import { lineClear } from '../shared/sight.ts';
import { OBSTACLE_TYPES, SOLID_TYPE, obstacleQueryGroup, obstacleType, passesShots, passesSight, queryGroupOf } from '../shared/obstacle-types.ts';

// The obstacle-type table (20.8, #1799) is the one owner of what a type implies. These are the values each kind
// implied before the table, so moving to it changed no behaviour.
test('each obstacle type keeps what its kind implied, and its query group follows shots and throws', () => {
  const rows = Object.entries(OBSTACLE_TYPES).map(([kind, t]) => [kind, t.sight, t.shots, t.throws, obstacleQueryGroup(kind)]);
  assert.deepEqual(rows.sort(), [
    ['bed', 'pass', 'pass', 'pass', 'seeThrough'],
    ['building', 'block', 'block', 'block', 'obstacle'],
    ['chain-link', 'pass', 'pass', 'block', 'chainLink'],
    ['concrete-barrier', 'pass', 'pass', 'pass', 'seeThrough'],
    ['container', 'block', 'block', 'block', 'obstacle'],
    ['crate', 'block', 'block', 'block', 'obstacle'],
    ['desk', 'pass', 'pass', 'pass', 'seeThrough'],
    ['hedge', 'pass', 'pass', 'pass', 'seeThrough'],
    ['low-rubble', 'pass', 'pass', 'pass', 'seeThrough'],
    ['pipe', 'pass', 'pass', 'pass', 'seeThrough'],
    ['ruin-wall', 'block', 'block', 'block', 'obstacle'],
    ['table', 'pass', 'pass', 'pass', 'seeThrough'],
    ['tree', 'block', 'block', 'block', 'obstacle'],
    ['window', 'pass', 'pass', 'pass', 'seeThrough'],
  ]);
  for (const kind of Object.keys(OBSTACLE_TYPES)) {
    assert.equal(passesSight(kind), OBSTACLE_TYPES[kind].sight === 'pass', kind);
    assert.equal(passesShots(kind), OBSTACLE_TYPES[kind].shots === 'pass', kind);
  }
});

test('a name the table lacks is solid, and shots blocked with throws passing has no query group', () => {
  for (const kind of ['wall', undefined]) {
    assert.equal(obstacleType(kind), SOLID_TYPE);
    assert.equal(passesSight(kind), false);
    assert.equal(passesShots(kind), false);
    assert.equal(obstacleQueryGroup(kind), 'obstacle');
  }
  assert.throws(() => queryGroupOf({ height: 'low', sight: 'pass', shots: 'block', throws: 'pass' }), /no physics query group/);
});

test('sight crosses exactly the see-through types, stated here rather than read from the table', () => {
  // A line across a thin obstacle of each type through the sight index (`sight.ts`), which the table feeds.
  const crosses = kind => lineClear({ obstacles: [{ id: 'o', kind, x: 100, y: 0, w: 10, h: 100 }], gates: [] }, { x: 50, y: 50 }, { x: 160, y: 50 });
  assert.deepEqual(Object.fromEntries(['building', 'ruin-wall', 'tree', 'container', 'crate', 'window', 'pipe', 'low-rubble', 'hedge', 'chain-link', 'concrete-barrier', 'bed', 'desk', 'table', 'wall'].map(k => [k, crosses(k)])), {
    building: false, 'ruin-wall': false, tree: false, container: false, crate: false,
    window: true, pipe: true, 'low-rubble': true, hedge: true, 'chain-link': true, 'concrete-barrier': true, bed: true, desk: true, table: true, wall: false,
  });
});
