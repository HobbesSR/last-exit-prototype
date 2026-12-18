import test from 'node:test';
import assert from 'node:assert/strict';
import { disposePhysics, setInput, snapshot, step } from '../shared/simulation.ts';
import { contentById, contentReach } from '../shared/simulation/content.ts';
import { queueInput, consumeInput } from '../shared/simulation/input.ts';
import { transitOptions } from '../shared/simulation/transit.ts';
import { openField } from './helpers/arena.js';
import { now, stagePhysics } from './helpers/scenario.js';

// Gladiators choose their transit destination (#692, 12 "Transit route selection", 14).

const STATIONS = [500, 2000, 3500, 5000].map((x, i) => ({ id: `st${i}`, nodeId: `n${i}`, x, y: 576 }));
const SELECTABLE = { ...contentById('content-7'), id: 'content-transit-test', transit: 'selectable' };
const PLAIN = contentById('content-7');

// An idle contestant keeps the match live: one without any ends on its first tick.
const ACTORS = [{ role: 'gladiator', bot: false, x: 500, y: 576 }, { role: 'contestant', bot: false, x: 5400, y: 150 }];

/** A gladiator standing on the first of four stations along open ground, played by a person. */
async function scene(content = SELECTABLE) {
  const { map } = openField(5600, { stations: structuredClone(STATIONS) });
  const { s, players: [g] } = await stagePhysics(map, { content, actors: ACTORS });
  let seq = 0;
  const send = input => { setInput(s, g.id, { seq: ++seq, ...input }); step(s); };
  return { s, g, send };
}
const rails = s => snapshot(s).effects.filter(e => e.kind === 'rail').length;

test('content-10 is content-9 with selectable transit, tuned to be instant', () => {
  const { id, transit, transitTime, ...ten } = contentById('content-10'), { id: nine, ...rest } = contentById('content-9');
  assert.deepEqual([id, nine, transit, transitTime, ten], ['content-10', 'content-9', 'selectable', { base: 0, perUnit: 0 }, rest]);
});

test('a gladiator may transit to any station ahead, by name', async () => {
  const { s, g, send } = await scene();
  try {
    assert.deepEqual(transitOptions(s, g, contentReach(s.content, 'transit', 'gladiator')).ahead.map(st => st.id), ['st1', 'st2', 'st3']);
    assert.equal(transitOptions(s, g, contentReach(s.content, 'transit', 'gladiator')).next.id, 'st1');
    send({ transit: 'st3' });
    assert.deepEqual([now(s, g).x, Math.round(now(s, g).y), now(s, g).railCd, now(s, g).status, rails(s)], [5000, 576, 180, 'active', 2]);
  } finally { disposePhysics(s); }
});

test('plain interact still goes to the next station ahead', async () => {
  for (const content of [SELECTABLE, PLAIN]) {
    const { s, g, send } = await scene(content);
    try {
      send({ interact: true });
      assert.deepEqual([now(s, g).x, now(s, g).railCd], [2000, 180], content.id);
    } finally { disposePhysics(s); }
  }
});

test('without selectable transit the choice is ignored', async () => {
  const { s, g, send } = await scene(PLAIN);
  try {
    send({ transit: 'st3' });
    assert.deepEqual([now(s, g).x, now(s, g).railCd], [500, 0]);
  } finally { disposePhysics(s); }
});

test('with a travel time the gladiator is out of the world until it lands, and the cooldown starts there', async () => {
  // 20 ticks plus one per 100 units: 45 more for the 4,500-unit trip.
  const { s, g, send } = await scene({ ...SELECTABLE, transitTime: { base: 20, perUnit: 0.01 } });
  try {
    send({ transit: 'st3' });
    const left = s.tick;
    assert.deepEqual([now(s, g).status, now(s, g).transit, now(s, g).railCd, rails(s)], ['transit', { to: 'st3', arriveAt: left + 65 }, 0, 1]);
    for (let i = 0; i < 100 && now(s, g).status === 'transit'; i++) { send({ transit: 'st2', interact: true }); assert.ok(s.tick <= left + 65, 'lands on time'); }
    assert.deepEqual([s.tick, now(s, g).x, Math.round(now(s, g).y), now(s, g).railCd, now(s, g).transit], [left + 65, 5000, 576, 180, undefined]);
    assert.ok(snapshot(s).effects.some(e => e.kind === 'rail' && e.x === 5000), 'the rail effect marks the landing');
  } finally { disposePhysics(s); }
});

test('the transit input is bounded, sent once, and never repeated by a starved queue', () => {
  const p = { id: 'g0', input: {}, lastSeq: -1 };
  assert.equal(queueInput(p, { seq: 1, transit: 'st3' }, 0).transit, 'st3');
  assert.equal('transit' in queueInput(p, { seq: 2, transit: 'x'.repeat(65) }, 0), false);
  assert.equal('transit' in queueInput(p, { seq: 3, transit: 7 }, 0), false);
  assert.equal('transit' in queueInput(p, { seq: 4 }, 0), false, 'absent unless sent');
  for (let i = 0; i < 4; i++) consumeInput(p, 0);
  assert.equal(consumeInput(p, 1).transit, undefined);
});

test('the body leaves on departure and is placed on landing', async () => {
  const { map } = openField(5600, { stations: structuredClone(STATIONS) });
  const content = { ...contentById('content-10'), transitTime: { base: 10, perUnit: 0 } };
  const { s, players: [g] } = await stagePhysics(map, { content, actors: ACTORS });
  try {
    const body = () => snapshot(s).bodies.find(b => b.owner.kind === 'actor' && b.owner.playerIdx === s.players.indexOf(g));
    setInput(s, g.id, { seq: 1, transit: 'st2' }); step(s);
    assert.equal(now(s, g).status, 'transit');
    step(s);
    assert.equal(body(), undefined, 'no body in transit');
    for (let i = 0; i < 10 && now(s, g).status === 'transit'; i++) step(s);
    assert.equal(now(s, g).status, 'active');
    assert.ok(Math.hypot(body().x - 3500, body().y - 576) < 100, `landed at ${body().x},${body().y}`);
  } finally { disposePhysics(s); }
});

test('a wall between the gladiator and the station blocks both transitOptions and the core', async () => {
  const { map } = openField(5600, {
    stations: structuredClone(STATIONS),
    obstacles: [{ id: 'wall', kind: 'wall', x: 525, y: 500, w: 12, h: 160 }],
  });
  const { s, players: [g] } = await stagePhysics(map, {
    content: SELECTABLE,
    actors: [{ role: 'gladiator', bot: false, x: 555, y: 576 }, { role: 'contestant', bot: false, x: 5400, y: 150 }],
  });
  try {
    const reach = contentReach(s.content, 'transit', 'gladiator');
    assert.ok(Math.hypot(g.x - STATIONS[0].x, g.y - STATIONS[0].y) < reach, 'within transit reach');
    assert.equal(transitOptions(s, g, reach), null, 'transitOptions respects line of sight');
    setInput(s, g.id, { seq: 1, transit: 'st1' });
    step(s);
    assert.equal(now(s, g).railCd, 0, 'core rejects transit across a wall');
    assert.ok(Math.abs(now(s, g).x - 555) < 5);
  } finally { disposePhysics(s); }
});
