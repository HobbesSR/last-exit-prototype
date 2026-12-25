import test from 'node:test';
import assert from 'node:assert/strict';
import { createSnapshotBuffer } from '../public/snapshot-buffer.js';
import { createReplayTimeline } from '../public/replay-timeline.js';

const body = (id, x, angle = 0, extra = {}) => ({ id, kind: 'prop', shape: { kind: 'box', hx: 5, hy: 3 }, x, y: 20,
  angle, vx: 0, vy: 0, omega: 0, sleeping: false, generation: 1, ...extra });
const state = (tick, bodies, tethers = [], extra = {}) => ({ tick, players: [], items: [], traps: [], gates: [], projectiles: [], effects: [],
  physicsProfile: 'p3', bodies, tethers, ...extra });

test('replay seeks return the exact retained physics lists and hold sparse gaps', () => {
  const a = state(2, [body('p', 10), body('q', 15)], [{ id: 'rope', a: 'p', b: 'q' }]);
  const b = state(5, [body('p', 50), body('q', 70)], [{ id: 'rope', a: 'p', b: 'q' }]);
  const timeline = createReplayTimeline({ frames: [{ state: a }, { state: b }], recording: { complete: false, endTick: 8 } });
  for (const tick of [5, 3, 2, 7, 5]) {
    const sample = timeline.at(tick);
    assert.strictEqual(sample.state, timeline.frames[tick < 5 ? 0 : 1].state);
    assert.equal(sample.alpha, 0, 'exact ticks and omitted intervals do not invent motion');
  }
  assert.equal(timeline.at(3.5).missing, true);
  assert.equal(timeline.at(7).missing, true);
});

test('a replay draws motion between consecutive ticks, and everything else as recorded at the earlier', () => {
  const actor = (x, extra) => body('b', x, 0, { kind: 'actor', actorId: 'a', ...extra });
  const player = (hp, heading) => ({ id: 'a', x: 0, y: 20, heading, hp, status: hp ? 'active' : 'eliminated' });
  const newcomer = { id: 'late', x: 500, y: 20, heading: 0, hp: 100, status: 'active' };
  const trap = (x, armed) => ({ id: 't', x, y: 20, heading: 0, armed });
  const frames = [
    state(0, [actor(0), body('p', 0)], [], { players: [player(80, 3.1)], traps: [trap(0, false)], hazardX: 0 }),
    state(1, [actor(10), body('p', 40)], [], { players: [player(0, -3.1), newcomer], traps: [trap(20, true)], hazardX: 40 }),
    state(2, [actor(900, { discontinuity: 'placed' }), body('p', 80)], [], { players: [player(0, -3.1), newcomer] }),
    state(5, [actor(990), body('p', 200)], [], { players: [player(0, -3.1), newcomer] }),
  ];
  const timeline = createReplayTimeline({ frames: frames.map(state => ({ state })), recording: { complete: false, endTick: 5 } });
  const drawn = tick => timeline.drawn(timeline.at(tick));
  const xs = tick => drawn(tick).bodies.map(entry => entry.x);

  for (const [tick, x] of [[0.25, 2.5], [0.5, 5], [0.75, 7.5]]) {
    const frame = drawn(tick), [subject] = frame.players;
    assert.deepEqual([frame.tick, frame.alpha], [0, tick]);
    assert.deepEqual([frame.bodies[0].x, subject.x], [x, x], 'the actor and its body move together');
    assert.ok(Math.abs(subject.heading) > 3, 'heading takes the short arc through pi');
    assert.deepEqual([subject.hp, subject.status], [80, 'active'], 'an elimination is not shown before its tick');
    assert.equal(frame.players.length, 1, 'nor is a player who has not arrived');
    assert.deepEqual([frame.traps[0].x, frame.traps[0].armed, frame.hazardX], [x * 2, false, x * 4], 'a trap and the hazard move, unarmed until its tick');
  }
  assert.deepEqual(xs(1.5), [10, 60], 'a placed body cuts while another keeps moving');
  for (const tick of [2.5, 3.5, 4.9]) {
    assert.deepEqual(xs(tick), [900, 80], 'an omitted interval is held');
    assert.equal(drawn(tick).alpha ?? 0, 0, 'and nothing advances from alpha, even within the tick before it');
  }
  for (const tick of [0, 1, 2, 5]) assert.strictEqual(drawn(tick), timeline.at(tick).state, 'a whole tick is the recorded state');
});

test('body interpolation uses adjacent compatible ticks and shortest arc; art follows body', () => {
  let now = 0;
  const buffer = createSnapshotBuffer({ hz: 20, delayTicks: 0, clock: () => now });
  const player = { id: 'a', x: 999, y: 999, heading: 0 };
  buffer.push(state(1, [body('b', 0, 3.1, { kind: 'actor', actorId: 'a' })], [], { players: [player] }));
  now = 50;
  buffer.push(state(2, [body('b', 100, -3.1, { kind: 'actor', actorId: 'a' })], [], { players: [player] }));
  // Read halfway between stored frames without a solver or Rapier import.
  now = 25;
  const read = buffer.frame();
  assert.equal(read.bodies[0].x, 50);
  assert.ok(Math.abs(read.bodies[0].angle) > 3, 'angle takes the short arc through pi');
  assert.deepEqual([read.players[0].x, read.players[0].y], [50, 20]);
});

test('unrelated untethered loot spawn, removal and reordering preserve actor motion', () => {
  const actor = x => body('actor', x, 0, { kind: 'actor', actorId: 'a' });
  const loot = body('loot', 200, 0, { itemId: 'loot' });
  const other = body('other', 300);
  for (const [firstBodies, laterBodies] of [
    [[actor(0)], [loot, actor(100)]],
    [[loot, actor(0)], [actor(100)]],
    [[loot, actor(0), other], [other, actor(100), loot]],
  ]) {
    let now = 0;
    const buffer = createSnapshotBuffer({ hz: 20, delayTicks: 0, clock: () => now });
    buffer.push(state(1, firstBodies, [], { players: [{ id: 'a', x: 0, y: 20, heading: 0 }] }));
    now = 50;
    buffer.push(state(2, laterBodies, [], { players: [{ id: 'a', x: 100, y: 20, heading: 0 }] }));
    now = 25;
    const read = buffer.frame();
    assert.equal(read.bodies.find(entry => entry.id === 'actor').x, 50);
    assert.equal(read.players[0].x, 50, 'actor art follows the interpolated body');
    assert.deepEqual(read.bodies.map(entry => entry.id), firstBodies.map(entry => entry.id),
      'the earlier authorized list holds until the boundary');
    now = 50;
    assert.deepEqual(buffer.frame().bodies, laterBodies);
  }
});

test('one body lifecycle cut does not stop another matching body', () => {
  let now = 0;
  const buffer = createSnapshotBuffer({ hz: 20, delayTicks: 0, clock: () => now });
  const first = [body('actor', 0, 0, { kind: 'actor', actorId: 'a' }), body('loot', 10)];
  const later = [body('actor', 100, 0, { kind: 'actor', actorId: 'a', generation: 2 }), body('loot', 110)];
  buffer.push(state(1, first));
  now = 50;
  buffer.push(state(2, later));
  now = 25;
  assert.deepEqual(buffer.frame().bodies.map(entry => entry.x), [0, 60]);
  now = 50;
  assert.deepEqual(buffer.frame().bodies, later);
});

test('own lifecycle, profile, placement, tether and tick gaps hold then cut bodies and ropes', () => {
  const scenarios = [
    [state(1, [body('p', 0)]), state(2, [body('q', 200)])],
    [state(1, [body('p', 0), body('q', 10)], [{ id: 'r', a: 'p', b: 'q' }]), state(2, [body('p', 100)])],
    [state(1, [body('p', 0), body('q', 10)]), state(2, [body('q', 100), body('p', 200)], [{ id: 'r', a: 'p', b: 'q' }])],
    [state(1, [body('p', 0)]), state(2, [body('p', 100, 0, { generation: 2 })])],
    [state(1, [body('p', 0)]), state(2, [body('p', 100)], [], { physicsProfile: 'other' })],
    [state(1, [body('p', 0)]), state(2, [body('p', 100, 0, { discontinuity: 'placed' })])],
    [state(1, [body('p', 0)]), state(3, [body('p', 100)])],
  ];
  for (const [a, b] of scenarios) {
    let now = 0;
    const buffer = createSnapshotBuffer({ hz: 20, delayTicks: 0, clock: () => now });
    buffer.push(a); now = (b.tick - a.tick) * 50; buffer.push(b);
    now /= 2;
    assert.deepEqual(buffer.frame().bodies, a.bodies, `hold before tick ${b.tick}`);
    assert.deepEqual(buffer.frame().tethers, a.tethers);
    now = (b.tick - a.tick) * 50;
    assert.deepEqual(buffer.frame().bodies, b.bodies, `cut at tick ${b.tick}`);
    assert.deepEqual(buffer.frame().tethers, b.tethers);
  }
});
