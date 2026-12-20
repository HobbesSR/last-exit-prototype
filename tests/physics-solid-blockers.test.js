import assert from 'node:assert/strict';
import test from 'node:test';
import { contentById } from '../shared/simulation/content.ts';
import { closedGateShapes, firstContact, solidBlockers, staticShapes } from '../shared/simulation/swept.ts';

function fixture() {
  const map = { width: 300, height: 200,
    obstacles: [{ id: 'window', kind: 'window', x: 20, y: 20, w: 10, h: 20 }],
    gates: [{ id: 'door', kind: 'gate', x: 220, y: 80, w: 10, h: 40, open: false }],
    playableArea: { cellSize: 100, rows: [
      { y: 0, runs: [[0, 3]] }, { y: 1, runs: [[0, 1], [2, 3]] },
    ] },
  };
  return { map, content: contentById('content-6') };
}

test('solid blockers retain static mask and gate policy in query order', () => {
  const game = fixture();
  let shapes = solidBlockers(game);
  assert.deepEqual(shapes[0], { kind: 'rect', x: 20, y: 20, w: 10, h: 20 });
  assert.equal(shapes.at(-1).kind, 'rect', 'closed gate follows the static shapes');
  assert.equal(firstContact({ x: 50, y: 150 }, { x: 250, y: 150 }, shapes, 0) < Infinity, true,
    'the missing playable cell blocks the cast');
  assert.equal(firstContact({ x: 205, y: 90 }, { x: 245, y: 90 }, shapes, 0) < Infinity, true,
    'closed gate blocks the cast');
  game.map.gates[0].open = true;
  shapes = solidBlockers(game);
  assert.equal(firstContact({ x: 205, y: 90 }, { x: 245, y: 90 }, shapes, 0), Infinity,
    'opening the gate immediately removes it');
});

test('closed gates reuse shapes in list order as gates open and the list grows', () => {
  const { gates } = fixture().map;
  const [first] = closedGateShapes(gates);
  gates.push({ ...gates[0], id: 'second', x: 260 });
  const both = closedGateShapes(gates);
  assert.strictEqual(both[0], first);
  assert.equal(both[1].x, 255);
  gates[0].open = true;
  assert.deepEqual(closedGateShapes(gates), [both[1]]);
  const fromFrame = closedGateShapes(gates, [{ open: false }, { open: true }]);
  assert.equal(fromFrame.length, 1);
  assert.strictEqual(fromFrame[0], first, 'frame state selects the cached map shape');
  assert.deepEqual(closedGateShapes(gates), [both[1]], 'frame queries leave map state intact');
});

test('authored solid props block at their authored poses, rotated as authored', () => {
  const game = fixture();
  game.map.gates[0].open = true;
  // The profile's prop is a 24 by 12 half-extent box.
  game.map.physicsProps = [{ id: 'flat', profile: 'crate', x: 100, y: 60, angle: 0 }, { id: 'turned', profile: 'crate', x: 150, y: 60, angle: Math.PI / 2 }];
  let shapes = solidBlockers(game);
  assert.deepEqual(shapes.slice(-2).map(shape => shape.kind), ['polygon', 'polygon']);
  assert.equal(firstContact({ x: 60, y: 60 }, { x: 70, y: 60 }, shapes, 0), Infinity, 'clear ground before the prop');
  assert.equal(firstContact({ x: 70, y: 60 }, { x: 90, y: 60 }, shapes, 0) < Infinity, true, 'the flat crate blocks');
  assert.equal(firstContact({ x: 145, y: 85 }, { x: 145, y: 95 }, shapes, 0), Infinity, 'beyond the turned crate');
  assert.equal(firstContact({ x: 145, y: 75 }, { x: 145, y: 55 }, shapes, 0) < Infinity, true,
    'a turned box reaches above its short unrotated half extent');
  game.map.physicsProps[0].x = 120;
  shapes = solidBlockers(game);
  assert.equal(firstContact({ x: 78, y: 60 }, { x: 90, y: 60 }, shapes, 0), Infinity, 'the next query sees the new pose');
});

test('queries preserve cached statics', () => {
  const game = fixture();
  const cached = staticShapes(game.map, false);
  const original = structuredClone(cached);
  assert.deepEqual(staticShapes(game.map, true), cached.slice(1), 'shots pass the window but retain the mask');
  const before = solidBlockers(game);
  assert.strictEqual(before[0], cached[0], 'static descriptors remain borrowed from the cache');
  firstContact({ x: 10, y: 30 }, { x: 50, y: 30 }, before, 0);
  assert.deepEqual(staticShapes(game.map, false), original);
});
