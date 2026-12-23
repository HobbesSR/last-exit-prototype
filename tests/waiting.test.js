import test from 'node:test';
import assert from 'node:assert/strict';
import { generatedMap, roomHarness } from './helpers/room-harness.js';
import { PHYSICS_VERSION } from '../shared/simulation/rules.ts';
import { waitingYard } from '../shared/waiting-yard.ts';
import { createWaiting, enterWaiting, changeWaiting, leaveWaiting, waitingInput, waitingSanitizedInput, stepWaiting, waitingView, waitingSeats, waitingConstants } from '../shared/simulation/waiting.ts';
import { MAX_INPUT_LEAD_TICKS } from '../shared/wire-schema.generated.ts';
import { sanitizeInput } from '../shared/client-input.ts';
import { canOccupy } from '../shared/movement.ts';
import { entityName } from '../shared/enum-tables.ts';
import { CLIENT_MESSAGE, validateClientMessage } from '../shared/protocol.ts';

/** The last input the yard has acknowledged to someone waiting. */
const lastSeq = (w, id) => waitingView(w, id).self.lastSeq;
const frames = peer => peer.messages.filter(m => m.type === 'state').map(m => m.state);

test('every arrival point in the waiting yard fits the biggest body', () => {
  const yard = waitingYard();
  assert.ok(yard.spawns.length >= 11, 'room for a full roster without stacking');
  for (const at of yard.spawns) assert.ok(canOccupy(yard, at.x, at.y, 23), `${at.x},${at.y}`);
  assert.equal(yard.exit, undefined, 'nothing to escape to');
});

test('an input numbered past what the core counts is refused in the yard, and the yard goes on', async () => {
  const w = createWaiting(waitingYard());
  await w.ready;
  try {
    enterWaiting(w, 'a', 'contestant', 'warden', 'Ada');
    stepWaiting(w);
    assert.equal(waitingInput(w, 'a', { seq: 2 ** 32 }), false);
    assert.equal(waitingInput(w, 'a', { seq: 1, tick: 2 ** 40 }), false);
    stepWaiting(w);
    assert.equal(waitingView(w, 'a').self.lastSeq, -1);
    assert.equal(waitingInput(w, 'a', { seq: 2, x: 1 }), true);
    stepWaiting(w);
    assert.equal(waitingView(w, 'a').self.lastSeq, 2);
  } finally { w.dispose(); }
});

test('the waiting simulation walks people, shows everyone, and keeps their place across a role change', async () => {
  const w = createWaiting(waitingYard());
  await w.ready;
  try {
    const a = enterWaiting(w, 'a', 'contestant', 'warden', 'Ada'), start = { x: a.x, y: a.y };
    enterWaiting(w, 'b', 'gladiator', 'striker', 'Bo');
    assert.equal(waitingView(w, 'b').bodies.length, 0, 'bodies enter on the next tick');
    stepWaiting(w);
    assert.deepEqual({ x: w.players[0].x, y: w.players[0].y }, start, 'placed at its arrival point');
    for (let seq = 0; seq < 5; seq++) assert.equal(waitingInput(w, 'a', { seq, x: 1, y: 0, attack: true }), true);
    assert.equal(waitingInput(w, 'a', { seq: 2, x: 1 }), false, 'a stale input is refused');
    assert.equal(waitingInput(w, 'nobody', { seq: 9, x: 1 }), false);
    for (let i = 0; i < 4; i++) stepWaiting(w);
    const walked = w.players.find(p => p.id === 'a');
    assert.ok(walked.x > start.x, 'moved east'); assert.equal(lastSeq(w, 'a'), 4, 'the queue holds four, so the first was dropped');
    assert.equal(walked.hp, walked.maxHp, 'an attack does nothing here');

    const view = waitingView(w, 'b');
    assert.equal(view.phase, 'waiting');
    // The yard's prediction constants come with its map, not in each frame (24.3 proposal 3).
    assert.equal(Object.hasOwn(view, 'physicsProfile') || Object.hasOwn(view, 'predictionMotor'), false);
    assert.deepEqual(waitingConstants(), { physicsProfile: PHYSICS_VERSION, predictionMotor: { acceleration: 3600, braking: 3600, maxSpeed: 600, surfaces: true } });
    assert.equal(view.bodies.length, 2);
    const ownBody = view.bodies.find(b => b.owner.kind === 'actor' && b.owner.playerIdx === 1);
    assert.ok(ownBody);
    assert.equal(typeof ownBody.vx, 'number');
    assert.equal(typeof ownBody.vy, 'number');
    const otherBody = view.bodies.find(b => b.owner.kind === 'actor' && b.owner.playerIdx === 0);
    assert.ok(otherBody);
    assert.equal(otherBody.vx, undefined);
    assert.equal(otherBody.vy, undefined);
    assert.ok(view.bodies.every(b => b.discontinuity === undefined), 'placed only on the tick they entered');

    assert.deepEqual(view.players.map(p => p.playerIdx), [0]);
    assert.equal(view.players[0].inputQueue, undefined, 'others are described as a match describes them');
    assert.equal(view.self.lastSeq, -1, 'the viewer gets their own fields');
    assert.equal(view.self.x, undefined, 'a player with a body has no duplicate pose');
    assert.equal(view.players[0].x, undefined);

    assert.equal(changeWaiting(w, 'nobody', 'gladiator', 'specter'), null);
    changeWaiting(w, 'a', 'gladiator', 'specter');
    const changed = w.players.find(p => p.id === 'a');
    assert.deepEqual({ x: changed.x, y: changed.y, role: changed.role, kit: changed.kit, lastSeq: lastSeq(w, 'a') }, { x: walked.x, y: walked.y, role: 'gladiator', kit: 'specter', lastSeq: 4 });
    assert.equal(waitingInput(w, 'a', { seq: 4 }), false, 'and the connection goes on numbering');
    assert.equal(waitingInput(w, 'a', { seq: 5, tick: w.tick + 1 + MAX_INPUT_LEAD_TICKS + 1 }), false, 'a stamp beyond the lead is refused');
    assert.equal(waitingInput(w, 'a', { seq: 6, tick: w.tick + 1 + MAX_INPUT_LEAD_TICKS }), true);
    assert.equal(w.players.length, 2, 'the same person, not another');

    // Until the next tick a's new body is not in, so it is described with its place; b keeps its body.
    const between = waitingView(w, 'b');
    assert.deepEqual(between.bodies.map(b => b.owner.playerIdx), [1]);
    assert.deepEqual({ x: between.players[0].x, y: between.players[0].y }, { x: walked.x, y: walked.y });
    stepWaiting(w);
    const placed = waitingView(w, 'b').bodies.find(b => b.owner.playerIdx === 0);
    assert.equal(placed.discontinuity, 'placed', 'a new role is a new body');
    assert.equal(placed.shape.radius, 16.25, "with the new role's radius");
    leaveWaiting(w, 'a');
    assert.deepEqual(w.players.map(p => p.id), ['b']);
    assert.equal(waitingView(w, 'b').bodies.length, 1, 'only the people still there are drawn');
    stepWaiting(w);
    assert.deepEqual(w.core.match.snapshot().poses.map(p => entityName(p.id.kind)), ['actor'], "and the leaver's body is gone");
  } finally {
    w.dispose();
  }
});

test('players wait in the yard, never see the match map before the start, and walking there changes no match', async () => {
  // Two rooms with the same seed: in one the players walk about before the start, in the other they do not.
  const run = async walk => {
    const h = roomHarness({ reuseMaps: true }), room = await h.room();
    const owner = h.joined(room, { ownerKey: room.ownerKey, name: 'Owner' });
    const runner = h.joined(room, { name: 'Runner', role: 'gladiator', kit: 'specter' });
    for (const peer of [owner, runner]) {
      const welcome = peer.messages.find(m => m.type === 'welcome');
      assert.equal(welcome.map.generator, 'waiting-yard-1', 'shown the yard, not the arena');
      assert.equal(welcome.state.phase, 'waiting');
    }
    if (walk) for (let seq = 0; seq < 30; seq++) { runner.send({ type: 'input', seq, x: -1, y: 1, aim: 2 }); owner.send({ type: 'input', seq, x: 1, y: -1 }); h.wake(50); }
    else h.wake(50 * 30);
    const waited = frames(runner).at(-1);
    assert.deepEqual(waited.players.map(p => p.name), ['Owner', 'Runner'], 'people only, no bots');
    assert.ok(!owner.messages.concat(runner.messages).some(m => m.type === 'ready'), 'the match map stays hidden');
    owner.send({ type: 'start' });
    const ready = runner.messages.findLast(m => m.type === 'ready');
    assert.notEqual(ready.map.generator, 'waiting-yard-1', 'the start brings the match map');
    assert.equal(ready.state.phase, 'live');
    assert.equal(room.waiting, null);
    h.wake(50 * 3);
    return { h, waited, recorded: h.writers.get(room.id).frames, runner };
  };
  const walked = await run(true), still = await run(false);
  try {
    assert.ok(walked.waited.players.find(p => p.name === 'Runner').x < still.waited.players.find(p => p.name === 'Runner').x, 'walking moved them');
    // Ids are per connection, so compare the match with them taken out.
    // The physics world's body list is ordered by those ids, so it is taken out as well; the players and the rest of the frame are compared.
    const neutral = frames => JSON.parse(JSON.stringify(frames).replace(/"(actor:)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"/g, '"id"'),
      (key, value) => key === 'physics' || key === 'bodies' ? undefined : value);
    assert.deepEqual(neutral(walked.recorded), neutral(still.recorded), 'the recording is the same either way');
    assert.ok(!walked.recorded.some(f => f.commands.some(c => c.type === 'command' && c.source === 'player')),
      'neither player sent match input after walking in the yard');
    assert.equal(frames(walked.runner).at(-1).phase, 'live');
  } finally { await walked.h.service.close(); await still.h.service.close(); }
});

test('someone who leaves before the start leaves the yard, and a resume brings them back', async () => {
  const h = roomHarness({ reuseMaps: true }), room = await h.room();
  try {
    const owner = h.joined(room, { ownerKey: room.ownerKey, name: 'Owner' });
    const runner = h.joined(room, { name: 'Runner' }), welcome = runner.messages.find(m => m.type === 'welcome');
    h.service.disconnect(runner.session);
    h.wake(50);
    assert.deepEqual(frames(owner).at(-1).players.map(p => p.name), ['Owner']);
    const back = h.joined(room, { resumeKey: welcome.resumeKey });
    assert.equal(back.session.playerId, welcome.id);
    h.wake(50);
    assert.deepEqual(frames(owner).at(-1).players.map(p => p.name), ['Owner', 'Runner']);
  } finally { await h.service.close(); }
});

test('a room still generating its map already has a waiting yard', async () => {
  let release;
  const h = roomHarness(), created = h.service.makeRoom(9, false, undefined, new Promise(resolve => { release = resolve; })), room = h.service.rooms.get(created.id);
  try {
    const runner = h.joined(room, { name: 'Runner' });
    assert.equal(room.match, null);
    assert.equal(runner.messages.find(m => m.type === 'welcome').map.generator, 'waiting-yard-1');
    runner.send({ type: 'input', seq: 0, x: 1 }); h.wake(50);
    assert.equal(frames(runner).length, 1);
    release(generatedMap(9));
    await room.ready;
    assert.ok(room.match);
    assert.ok(!runner.messages.some(m => m.type === 'ready'), 'the map arriving does not reveal it');
  } finally { await h.service.close(); }
});

test('a resume replacing a live connection starts the yard input afresh, where the old one stood', async () => {
  const h = roomHarness({ reuseMaps: true }), room = await h.room();
  try {
    h.joined(room, { ownerKey: room.ownerKey, name: 'Owner' });
    const runner = h.joined(room, { name: 'Runner' }), welcome = runner.messages.find(m => m.type === 'welcome');
    for (let seq = 0; seq < 40; seq++) { runner.send({ type: 'input', seq, x: 1 }); h.wake(50); }
    const yard = () => room.waiting.players.find(p => p.id === welcome.id);
    const stood = yard().x;
    // The old socket is still attached when the new one resumes (#267 review).
    const back = h.joined(room, { resumeKey: welcome.resumeKey });
    assert.equal(back.session.playerId, welcome.id);
    const resumed = back.messages.find(m => m.type === 'welcome').state.players.find(p => p.id === welcome.id);
    assert.deepEqual({ x: resumed.x, lastSeq: resumed.lastSeq }, { x: stood, lastSeq: -1 }, 'where they stood, with nothing acknowledged');
    for (let seq = 0; seq < 12; seq++) { back.send({ type: 'input', seq, x: -1 }); h.wake(50); }
    assert.equal(lastSeq(room.waiting, welcome.id), 11, 'the new connection numbers from zero');
    assert.ok(yard().x < stood, 'and walks the way it asks');
  } finally { await h.service.close(); }
});

test('a role change carries a next-tick input across placement and keeps the acknowledgement (review 1207)', async () => {
  const w = createWaiting(waitingYard());
  await w.ready;
  try {
    enterWaiting(w, 'a', 'contestant', 'warden', 'Ada');
    stepWaiting(w);
    for (let seq = 0; seq < 4; seq++) { assert.equal(waitingInput(w, 'a', { seq, tick: w.tick + 1, x: 1 }), true); stepWaiting(w); }
    assert.equal(lastSeq(w, 'a'), 3);
    // Seq 4 is stamped for the tick the new seat is still arriving in.
    assert.equal(waitingInput(w, 'a', { seq: 4, tick: w.tick + 1, x: 0, y: 1 }), true);
    changeWaiting(w, 'a', 'gladiator', 'specter');
    stepWaiting(w);
    const arrived = { ...w.players[0] };
    assert.equal(lastSeq(w, 'a'), 3, 'the placement frame keeps what the connection had acknowledged');
    stepWaiting(w);
    assert.equal(lastSeq(w, 'a'), 4, 'the carried input is spent on the first tick the body is in');
    for (let i = 0; i < 3; i++) stepWaiting(w);
    assert.ok(w.players[0].y > arrived.y, 'and walks the way it asked');
  } finally { w.dispose(); }
});

test('a role change into a seat freed in the same tick carries its due input until the body is in (review 1208)', async () => {
  const w = createWaiting(waitingYard(), { capacity: { contestants: 1, gladiators: 1 } });
  await w.ready;
  try {
    enterWaiting(w, 'g', 'gladiator', 'striker', 'Gus'); enterWaiting(w, 'a', 'contestant', 'warden', 'Ada');
    stepWaiting(w);
    assert.equal(waitingInput(w, 'a', { seq: 0, tick: w.tick + 1, x: 1 }), true);
    stepWaiting(w);
    assert.equal(lastSeq(w, 'a'), 0);
    // The only gladiator seat is released by the leave and free only after the next step.
    leaveWaiting(w, 'g');
    assert.equal(waitingInput(w, 'a', { seq: 1, tick: w.tick + 1, x: 0, y: 1 }), true);
    changeWaiting(w, 'a', 'gladiator', 'specter');
    const a = () => w.players.find(p => p.id === 'a');
    stepWaiting(w);
    assert.equal(w.seats.get('a'), 2 ** 32, 'seated in the freed gladiator seat after the step that frees it');
    assert.equal(lastSeq(w, 'a'), 0, 'the acknowledgement holds while the seat frees');
    stepWaiting(w);
    assert.equal(lastSeq(w, 'a'), 0, 'and while the body arrives');
    const arrived = a().y;
    stepWaiting(w);
    assert.equal(lastSeq(w, 'a'), 1, 'the carried stamp is spent on the first tick the body is in');
    for (let i = 0; i < 3; i++) stepWaiting(w);
    assert.ok(a().y > arrived, 'and walks the way it asked');
  } finally { w.dispose(); }
});

test("a reused seat faces its newcomer's way, not its last occupant's (review 1207)", async () => {
  const w = createWaiting(waitingYard());
  await w.ready;
  try {
    enterWaiting(w, 'a', 'contestant', 'warden', 'Ada');
    stepWaiting(w);
    waitingInput(w, 'a', { seq: 0, tick: w.tick + 1, aim: 2 });
    stepWaiting(w);
    assert.equal(w.players[0].heading, 2);
    leaveWaiting(w, 'a');
    stepWaiting(w);
    const n = enterWaiting(w, 'n', 'contestant', 'warden', 'Nia');
    assert.equal(w.seats.get('n'), 0, 'the seat a held');
    stepWaiting(w);
    assert.equal(n.heading, 0);
    assert.equal(waitingView(w, 'n').bodies[0].angle, 0);
  } finally { w.dispose(); }
});

test('position continuity against obstacles uses actual physics radius (#975 review 771, 773)', async () => {
  const w = createWaiting(waitingYard());
  await w.ready;
  try {
    // Gladiator starts at first arrival point (330, 300) and walks north toward container at y=150..220.
    // Interleaving input and step settles against container with solver contact tolerance at y ≈ 236.227.
    let g = enterWaiting(w, 'g', 'gladiator', 'striker', 'G');
    for (let seq = 0; seq < 80; seq++) {
      waitingInput(w, 'g', { seq, x: 0, y: -1 });
      stepWaiting(w);
    }
    const currentG = () => w.players.find(p => p.id === 'g');
    const stopped = { x: currentG().x, y: currentG().y };
    // Stands within container contact tolerance (distance from y=220 is slightly below 16.25).
    assert.ok(stopped.y - 220 < 16.25, 'stopped by contact with container');
    assert.ok(stopped.y - 220 > 16.0, 'solver contact position');

    // Kit change on unchanged body keeps position and does not advance arrival allocation.
    const arrivalsBefore = w.arrivals;
    g = changeWaiting(w, 'g', 'gladiator', 'specter');
    assert.equal(g.x, stopped.x);
    assert.equal(g.y, stopped.y);
    assert.equal(currentG().x, stopped.x);
    assert.equal(currentG().y, stopped.y);
    assert.equal(w.arrivals, arrivalsBefore);

    // Re-entering (resume) unchanged body at same spot keeps position.
    g = enterWaiting(w, 'g', 'gladiator', 'specter', 'G');
    assert.equal(g.x, stopped.x);
    assert.equal(g.y, stopped.y);
    assert.equal(currentG().x, stopped.x);
    assert.equal(currentG().y, stopped.y);
    assert.equal(w.arrivals, arrivalsBefore);

    // A contestant (11.2875) walks up to the next container, where a gladiator (16.25) does not fit. Changing role
    // brings the bigger body in at the nearest clear spot, not at another arrival point.
    enterWaiting(w, 'd', 'contestant', 'warden', 'D');
    const c = enterWaiting(w, 'c', 'contestant', 'warden', 'C');
    assert.deepEqual({ x: c.x, y: c.y }, { x: 630, y: 300 }, 'under the second container');
    for (let seq = 0; seq < 60; seq++) { waitingInput(w, 'c', { seq, x: 0, y: -1 }); stepWaiting(w); }
    const tight = { ...w.players.find(p => p.id === 'c') };
    assert.ok(tight.y - 220 < 12, 'a contestant stands closer than a gladiator can');
    const arrivalsBeforeChange = w.arrivals;
    changeWaiting(w, 'c', 'gladiator', 'striker');
    stepWaiting(w);
    const changed = w.players.find(p => p.id === 'c');
    assert.equal(w.arrivals, arrivalsBeforeChange);
    assert.ok(changed.y - 220 >= 16.25, `clear of the container at ${changed.y}`);
    assert.ok(Math.hypot(changed.x - tight.x, changed.y - tight.y) <= 12, 'near where they stood');
  } finally {
    w.dispose();
  }
});

test('waiting slots last for the yard: a leaver leaves a gap and the next arrival takes the lowest free slot', async () => {
  const w = createWaiting(waitingYard());
  await w.ready;
  try {
    for (const id of ['a', 'b', 'c']) enterWaiting(w, id, 'contestant', 'warden', id.toUpperCase());
    stepWaiting(w);
    leaveWaiting(w, 'b');
    stepWaiting(w);
    const slots = () => Object.fromEntries(waitingSeats(w).map(s => [s.id, s.playerIdx]));
    assert.deepEqual(slots(), { a: 0, c: 2 }, 'c keeps its slot in the roster');
    assert.equal(waitingSeats(w), waitingSeats(w), 'an unchanged yard hands out the same roster, so its seats message is reused');
    const view = waitingView(w, 'a');
    assert.deepEqual(view.players.map(p => p.playerIdx), [2]);
    const body = id => waitingView(w, 'c').bodies.find(b => b.owner.playerIdx === id);
    assert.ok(body(0) && body(2) && !body(1), 'bodies are owned by the stable slots');
    assert.equal(waitingView(w, 'c').self.playerIdx, 2);
    const before = waitingSeats(w);
    changeWaiting(w, 'c', 'gladiator', 'striker'); enterWaiting(w, 'a', 'contestant', 'warden', 'A');
    assert.notEqual(waitingSeats(w), before, 'a change builds a new roster');
    assert.equal(waitingSeats(w).find(s => s.id === 'c').role, 'gladiator');
    assert.deepEqual(slots(), { a: 0, c: 2 }, 'a role change or resume keeps the slot');
    enterWaiting(w, 'd', 'contestant', 'warden', 'D');
    assert.deepEqual(slots(), { a: 0, d: 1, c: 2 }, 'the newcomer takes the freed slot');
    assert.deepEqual(waitingSeats(w).map(s => s.playerIdx), [0, 1, 2], 'the roster is ordered by slot');
  } finally { w.dispose(); }
});

test('waiting admission distinguishes raw markers from validated failed nominations', async () => {
  const w = createWaiting(waitingYard());
  await w.ready;
  try {
    enterWaiting(w, 'a', 'contestant', 'warden', 'Ada');
    assert.equal(waitingInput(w, 'a', { seq: NaN }), false);
    assert.equal(waitingInput(w, 'a', { seq: 0, target: { kind: 'unresolved' }, transit: 's1' }), true);
    // A raw marker is malformed like any other target, so it asks for nothing.
    const raw = sanitizeInput({ target: { kind: 'unresolved' }, transit: 's1' }, 0);
    assert.deepEqual([raw.target, raw.interact, raw.transit], [undefined, false, undefined]);
    const validated = validateClientMessage({ type: CLIENT_MESSAGE.INPUT, seq: 1, tick: 1, interact: true, target: { kind: 'unresolved' }, transit: 's1' });
    assert.equal(validated.ok, true);
    const { type: _type, ...input } = validated.message;
    assert.equal(waitingSanitizedInput(w, 'a', input), true);
    assert.deepEqual([input.target, input.interact, input.transit], [{ kind: 'unresolved' }, false, undefined]);
    assert.equal(waitingSanitizedInput(w, 'a', input), false);
  } finally { w.dispose(); }
});
