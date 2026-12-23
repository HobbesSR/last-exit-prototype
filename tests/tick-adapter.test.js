import assert from 'node:assert/strict';
import test from 'node:test';
import { EntityId, CarriedId, FactId, factName, kitId, ObservationId, RejectionId, TargetId } from '../shared/enum-tables.ts';
import { createGame, disposePhysics, playerView } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';
import { createTickMatch } from '../shared/simulation/tick-match.ts';
import { inboundOfRecorded, recordedInbound } from '../shared/simulation/tick-record.ts';
import { bodyKey, emptyInput } from '../shared/simulation/tick-codec.ts';
import { sanitizeInput } from '../shared/client-input.ts';
import { CLIENT_MESSAGE, validateClientMessage } from '../shared/protocol.ts';
import { wireIds } from '../shared/simulation/wire-ids.ts';
import { createTickSession, startGame } from '../shared/simulation/tick.ts';
import { stepTick } from '../shared/simulation/tick-step.ts';
import { createFrameEncoder, createRecordingReader } from '../shared/recording-format.ts';
import { SCHEMA } from '../shared/recording.ts';
import { arena } from './helpers/arena.js';
import { withReloading } from './helpers/reloading-content.js';
import { checkFrame, checkKept, checkKnowledge } from './helpers/tick-frame.js';
import { now } from './helpers/scenario.js';

// The Node adapter (27.3 "Node adapter (3d.2)"): the receive boundary, bot commands and knowledge, on a small arena, and the
// frames on that path (27.3 "Frames (3d.3)"), each on an in-process session as a room runs one. What a started game did is
// read from its frame (`now`, `stateOf`). The whole-match check on a generated map is
// tests/slow/tick-adapter-match.test.js.

/** A recording's delta store in memory: each frame encoded as the writer stores it and read back as playback reads it. */
function recordingRoundTrip() {
  const encoder = createFrameEncoder({ schema: SCHEMA }), reader = createRecordingReader();
  reader.push(`${JSON.stringify({ schema: SCHEMA, frameEncoding: 'delta-1' })}
`);
  return frame => {
    reader.push(`${encoder.encode({ entries: Object.entries(frame).map(([key, value]) => [key, JSON.stringify(value)]) }).text}
`);
    return reader.end().frames.at(-1).state;
  };
}

async function game(adjust = () => {}) {
  const { map } = arena({ cols: 6, rows: 4, seed: 11,
    gates: [{ id: 'd0', x: 400, y: 300, w: 26, h: 54, open: false, locked: true, kind: 'door' },
      { id: 'd1', x: 700, y: 300, w: 54, h: 26, open: true, locked: false, kind: 'door' }],
    stations: [{ id: 's0', x: 1000, y: 500, nodeId: '0,0' }, { id: 's1', x: 1100, y: 500, nodeId: '1,0' }],
    chargers: [{ id: 'c0', x: 300, y: 600, nodeId: '0,0' }],
    physicsProps: [{ id: 'b', profile: 'crate', x: 600, y: 600 }],
    items: [{ id: 'i0', kind: 'weapon', weaponType: 'rifle', x: 300, y: 400 }, { id: 'i1', kind: 'med', x: 330, y: 400 },
      { id: 'i2', kind: 'access', x: 360, y: 400 }, { id: 'i3', kind: 'ammo', family: 'shotgun', count: 5, x: 390, y: 400 }],
    traps: [{ id: 't0', kind: 'mine', x: 1200, y: 300, homeX: 1200, homeY: 300, heading: 0, offset: 0, cooldown: 3, spent: false }],
    spawns: [{ x: 150, y: 300 }, { x: 200, y: 300 }], hunterSpawns: [{ x: 500, y: 300 }] });
  const c = withReloading(contentById('content-7'));
  c.roster = { contestants: ['C0', 'C1'], gladiators: [{ name: 'G', kit: 'striker' }] };
  adjust(c);
  return createGame(11, map, c);
}

/** `fn(s, session, step)` on a fresh game's session, disposed after; `step()` runs one tick as the room does. */
async function run(fn, content) {
  const s = await game(content);
  try {
    const session = startGame(s);
    await fn(s, session, () => stepTick(session));
  } finally { disposePhysics(s); }
}

test('a bot match holds its frames and views\' knowledge equal to the match every tick', async () => {
  await run((s, { match, room }, step) => {
    assert.ok(s.players.every(p => p.bot));
    const kinds = new Set(), record = recordingRoundTrip();
    const words = s.players.map(p => match.ids.actorOfPlayer.get(p.id));
    checkKnowledge(s, 0);
    let previous = checkFrame(room.frame(), match.snapshot(), 0, words), placed = 0;
    for (let i = 0; i < 240; i++) {
      const t = step();
      if (!t) break;
      for (const e of t.changes.events) kinds.add(factName(e.fact.kind));
      const snap = match.snapshot();
      checkKnowledge(s, t.tick);
      const frame = room.frame(), bodies = checkFrame(frame, snap, t.tick, words);
      // A body keeps its ID and generation until it is placed or warped; a placed body is marked on that tick only.
      const marked = new Map(t.discontinuities.map(d => [bodyKey(d.body), d.kind]));
      for (const [key, body] of bodies) {
        const was = previous.get(key), marker = marked.get(key);
        assert.equal(body.discontinuity, marker === 'placed' ? 'placed' : undefined, `tick ${t.tick}: ${key}`);
        if (marker === 'placed') { placed++; if (was) assert.notEqual(body.id, was.id); }
        else if (was) {
          assert.equal(body.id, was.id, `tick ${t.tick}: ${key}`);
          assert.equal(body.generation === was.generation, marker !== 'warped', `tick ${t.tick}: ${key}`);
        }
      }
      previous = bodies;
      // The recording stores it and reads it back whole.
      assert.deepEqual(record(frame), frame, `tick ${t.tick}`);
    }
    // The bots acted: they moved and picked up the loot, and every command they sent was spent. The loot was placed.
    assert.ok(kinds.has('pickup'), [...kinds].join());
    assert.ok(placed >= 4, `${placed} placements`);
    assert.ok(s.tick >= 200);
    checkKept(s);
  });
});

test('a hook is a flight on the frame, then a tether from caster to target, and the view of its caster says so', async () => {
  await run((s, { room }, step) => {
    const g = s.players.find(p => p.role === 'gladiator'), c = s.players.find(p => p.role === 'contestant'), gi = s.players.indexOf(g);
    room.seat(g.id, 'join');
    // Beside the contestants, clear of the locked door between them and the gladiators' spawn. A warp keeps the body's ID
    // and renews its generation, so a viewer does not interpolate across it.
    const bodyOfG = () => room.frame().bodies.find(b => b.owner.kind === 'actor' && b.owner.playerIdx === gi);
    const before = bodyOfG();
    assert.ok(room.teleport(g.id, [now(s, c).x, now(s, c).y + 150]));
    step();
    const after = bodyOfG();
    assert.deepEqual([after.id, after.generation, after.discontinuity], [before.id, before.generation + 1, undefined]);
    let flew = 0, pulled = 0;
    for (let seq = 1; seq <= 60 && !pulled; seq++) {
      const [at, to] = [now(s, g), now(s, c)];
      room.input(g.id, { seq, aim: Math.atan2(to.y - at.y, to.x - at.x), skill: seq === 1 });
      step();
      const frame = room.frame(), view = playerView(s, g.id);
      const own = frame.bodies.find(b => b.owner.kind === 'actor' && b.owner.playerIdx === gi);
      for (const flight of frame.hookFlights) { flew++; assert.deepEqual([flight.a, flight.casterIdx], [own.id, gi]); }
      for (const tether of frame.tethers) {
        pulled++;
        const target = frame.bodies.find(b => b.id === tether.b);
        assert.deepEqual([tether.a, target.owner.playerIdx], [own.id, s.players.indexOf(c)]);
      }
      assert.equal(view.hookActive, frame.hookFlights.length + frame.tethers.length > 0, `tick ${s.tick}`);
      assert.equal(view.predictionTethered, frame.tethers.length > 0, `tick ${s.tick}`);
    }
    assert.ok(flew && pulled, `${flew} flights, ${pulled} tethers`);
  }, c => { c.roster.gladiators = [{ name: 'G', kit: 'hook' }]; });
});

const commandsOf = (match, p, t) => t.inbound.filter(r => r.kind === 'command' && r.command.actor === match.ids.actorOfPlayer.get(p.id)).map(r => r.command);

test('player input waits for its tick under 24, and only the tick about to run is submitted', async () => {
  await run((s, { match, room }, step) => {
    const [c] = s.players, spent = t => commandsOf(match, c, t).map(command => command.seq);
    room.seat(c.id, 'join');
    room.roundTrip(c.id, 0); // the least lead: four ticks past the next
    // A late stamp and one beyond the lead are refused; so is a sequence at or below the last received.
    assert.equal(room.input(c.id, { seq: 1, tick: 0, x: 1 }), null);
    assert.equal(room.input(c.id, { seq: 2, tick: 6, x: 1 }), null);
    assert.ok(room.input(c.id, { seq: 3, tick: 2, x: 1 }));
    // A newer input stamped earlier supersedes what is queued for its tick or later (24), on arrival, so the core never
    // sees seq 3, however the actor's activity turns out.
    assert.ok(room.input(c.id, { seq: 4, tick: 1, x: 1, aim: 0.25 }));
    assert.equal(room.input(c.id, { seq: 4, tick: 3 }), null);
    const x0 = now(s, c).x;
    assert.deepEqual(spent(step()), [4]);
    assert.deepEqual([now(s, c).lastSeq, now(s, c).inputMargin], [4, -1], 'the worst arrival is the margin');
    assert.deepEqual(spent(step()), []);
    // Held movement repeats, so the player keeps moving east.
    const at = now(s, c);
    assert.ok(at.x > x0, `${at.x} did not move from ${x0}`);
    assert.equal(at.heading, 0.25);
  });
});

test('unstamped input is spent one a tick in arrival order, the oldest dropped on overflow', async () => {
  await run((s, { match, room }, step) => {
    const [c] = s.players;
    room.seat(c.id, 'join');
    for (let seq = 1; seq <= 5; seq++) assert.ok(room.input(c.id, { seq, x: 1 }));
    const seqs = [];
    for (let i = 0; i < 5; i++) seqs.push(...commandsOf(match, c, step()).map(command => command.seq));
    assert.deepEqual(seqs, [2, 3, 4, 5]);
  });
});

test('a seat handoff never spends what the previous connection queued', async () => {
  await run((s, { match, room }, step) => {
    const [c] = s.players, commands = t => commandsOf(match, c, t);
    room.seat(c.id, 'join');
    // The first connection queues for the handoff tick and a later one, with high sequences.
    assert.ok(room.input(c.id, { seq: 90, tick: 1, attack: true }));
    assert.ok(room.input(c.id, { seq: 91, tick: 3, interact: true }));
    // A resume before tick 1: the new connection numbers from the start.
    room.seat(c.id, 'join');
    assert.ok(room.input(c.id, { seq: 1, tick: 1, x: 1 }));
    assert.deepEqual(commands(step()).map(x => [x.source, x.seq]), [['player', 1]]);
    for (let i = 0; i < 3; i++) assert.deepEqual(commands(step()), []);
    assert.equal(match.acknowledged(c.id), 1);
    assert.equal(now(s, c).lastSeq, 1);
    // Leaving with input queued: only the bot's command is spent.
    assert.ok(room.input(c.id, { seq: 50, tick: s.tick + 1, attack: true }));
    room.seat(c.id, 'leave');
    assert.deepEqual(commands(step()).map(x => [x.source, x.seq]), [['bot', 2]]);
    assert.equal(match.acknowledged(c.id), 2);
    assert.deepEqual(commands(step()).map(x => [x.source, x.seq]), [['bot', 3]]);
    assert.equal(c.bot, true);
  });
});

test('a connection\'s acknowledgment, margins and observations come from the match', async () => {
  await run((s, { match, room }, step) => {
    const [c, other] = s.players, actor = match.ids.actorOfPlayer.get(c.id);
    const observed = t => t.inbound.filter(r => r.kind === 'observation').map(r => r.observation);
    const lags = t => observed(t).filter(o => o.kind === ObservationId.viewLag).map(o => o.ticks);
    // Hand the seat to a connection: the join is an observation, and the core clears the bot flag.
    assert.ok(room.seat(c.id, 'join'));
    assert.ok(room.roundTrip(c.id, 200));
    assert.ok(room.input(c.id, { seq: 0, tick: 1, x: 1 }));
    const first = step(), [committed] = lags(first);
    assert.deepEqual(observed(first), [{ kind: ObservationId.join, actor, kit: null, botLabel: null },
      { kind: ObservationId.viewLag, actor, ticks: 4 }, { kind: ObservationId.inputLead, actor, ticks: 16 }]);
    const taken = now(s, c);
    assert.deepEqual([c.bot, taken.lastSeq, taken.inputMargin, taken.viewLagTicks], [false, 0, 0, committed]);
    // An unchanged measurement records nothing. A change and its correction before the next tick are both rows, since
    // each is compared with the last given, not the committed, lag.
    for (const ms of [200, 400, 200]) room.roundTrip(c.id, ms);
    assert.deepEqual(lags(step()), [6, committed]);
    assert.equal(now(s, c).viewLagTicks, committed);
    // A dev teleport warps the body before T's solve; one onto another player is refused, as the old dev rule refused it.
    for (const at of [[NaN, 500], [null, null], ['250', '500']]) assert.equal(room.teleport(c.id, at), false);
    assert.ok(room.teleport(c.id, [249.5, 500]));
    let t = step(), at = now(s, c);
    assert.deepEqual(observed(t).map(o => o.to), [[250, 500]], 'to a whole point');
    assert.ok(t.discontinuities.some(d => d.kind === 'warped' && d.body.kind === EntityId.actor));
    assert.ok(Math.abs(at.x - 250) < 20 && Math.abs(at.y - 500) < 20, `${at.x},${at.y}`);
    const before = [at.x, at.y], onto = now(s, other);
    room.teleport(c.id, [onto.x, onto.y]);
    t = step();
    at = now(s, c);
    assert.ok(!t.discontinuities.some(d => d.kind === 'warped'));
    assert.ok(Math.abs(at.x - before[0]) < 20 && Math.abs(at.y - before[1]) < 20, `${at.x},${at.y}`);
  });
});

test('with discovery off the core keeps no memory to send, as the old game keeps none', async () => {
  await run((s, _session, step) => {
    assert.ok(s.players.every(p => p.discovery === undefined));
    for (let i = 0; i < 40; i++) {
      const t = step();
      checkKnowledge(s, t.tick);
    }
    // The bots keep the old game's full-map knowledge: no memory is attached.
    assert.ok(s.players.every(p => p.discovery === undefined));
  }, c => { c.discovery = false; });
});

/** `fn(send, ids)` where `send(input)` is what the core is given for a client's input. */
async function sending(fn, { wireKey, selectable = true } = {}) {
  const s = await game(c => { if (selectable) c.transit = 'selectable'; else delete c.transit; }), session = createTickSession(s, { wireKey });
  try {
    const { match, room } = session, [c] = s.players;
    room.seat(c.id, 'join');
    let seq = 0;
    fn(input => {
      assert.ok(room.input(c.id, { seq: seq++, ...input }));
      return commandsOf(match, c, stepTick(session))[0].input;
    }, match.ids);
  } finally { session.room.dispose(); session.match.dispose(); }
}

test('a nominated target maps onto the core, through the wire key for an item, and a failed one reaches it unresolved', async () => {
  const wireKey = [1, 2, 3, 4], unresolved = { kind: TargetId.unresolved };
  await sending((send, ids) => {
    const target = t => send({ interact: true, target: t });
    assert.deepEqual(target({ kind: 'extraction' }).target, { kind: TargetId.extraction });
    assert.deepEqual(target({ kind: 'gate', gateIdx: 1 }).target, { kind: TargetId.gate, id: 1 });
    assert.deepEqual(target({ kind: 'station', id: 'c0' }).target, { kind: TargetId.station, id: ids.chargerIndex.get('c0') });
    assert.deepEqual(target({ kind: 'station', id: 's1' }).target, { kind: TargetId.station, id: ids.transitIndex.get('s1') });
    assert.deepEqual(target({ kind: 'item', id: wireIds(wireKey).id(7, 'item') }).target, { kind: TargetId.item, id: 7 });
    // R8 never falls through to another target: a nomination of nothing reaches the core unresolved, which rejects it. No
    // item has the outward ID 0.
    for (const t of [{ kind: 'gate', gateIdx: 9 }, { kind: 'gate', gateIdx: 2 ** 40 }, { kind: 'station', id: 'nowhere' }, { kind: 'container', id: 0 }, { kind: 'item', id: 0 }]) {
      assert.deepEqual([target(t).interact, target(t).target], [true, unresolved], JSON.stringify(t));
    }
    const plain = send({ interact: true });
    assert.deepEqual([plain.interact, plain.target], [true, null]);
    // A failed nomination allows no other gesture, not even a valid rail destination; movement and combat stand.
    const failed = send({ x: 1, attack: true, interact: true, transit: 's1', target: { kind: 'station', id: 'nowhere' } });
    assert.deepEqual([failed.interact, failed.target, failed.transit, failed.movement, failed.attack], [true, unresolved, null, [1, 0], true]);
    // Unpressed, it still takes the rail away; the core asks nothing and rejects nothing.
    const quiet = send({ transit: 's1', target: { kind: 'gate', gateIdx: 9 } });
    assert.deepEqual([quiet.interact, quiet.target, quiet.transit], [false, unresolved, null]);
    assert.equal(send({ interact: true, transit: 's1' }).transit, ids.transitIndex.get('s1'), 'no nomination, so the rail stands');
    const refused = send({ interact: true, transit: 'nowhere', x: 1, attack: true });
    assert.deepEqual([refused.interact, refused.transit, refused.movement, refused.attack], [false, null, [1, 0], true]);
    // A drag into the world names the slot it leaves. Alone, a slot is a selection.
    assert.deepEqual([send({ drop: true, slot: 2 }), send({ drop: true }), send({ slot: 2 })].map(i => [i.drop, i.slot]),
      [[{ kind: 'slot', slot: 2 }, null], [{ kind: 'selected' }, null], [null, 2]]);
  }, { wireKey });
  await sending(send => {
    const automatic = send({ interact: true, transit: 'nowhere' });
    assert.deepEqual([automatic.interact, automatic.transit], [true, null], 'automatic transit keeps the interact');
  }, { selectable: false });
  // The wire keeps a target's shape and bounds. A malformed one is kept as `unresolved` so the core can
  // refuse the nomination without allowing rail travel.
  assert.deepEqual(sanitizeInput({ target: { kind: 'gate', gateIdx: 2, extra: 1 } }, 1).target, { kind: 'gate', gateIdx: 2 });
  for (const t of [{ kind: 'gate', gateIdx: -1 }, { kind: 'item', id: -1 }, { kind: 'item', id: 2 ** 32 }, { kind: 'station', id: '' }, { kind: 'door' }, { kind: 'unresolved' }, 'gate']) {
    const input = sanitizeInput({ x: 1, attack: true, interact: true, transit: 's1', target: t }, 1);
    assert.deepEqual([input.target, input.interact, input.transit, input.x, input.attack], [{ kind: 'unresolved' }, false, undefined, 1, true], JSON.stringify(t));
    // Unpressed, nothing is kept, a wire-sent mark included (review 1055).
    assert.equal(sanitizeInput({ transit: 's1', target: t }, 1).target, undefined, JSON.stringify(t));
  }
  assert.equal(sanitizeInput({ interact: true, transit: 's1' }, 1).transit, 's1');
});

test('the core rejects an unresolved nomination it is sent, and the recording names it', async () => {
  await run((s, { match }) => {
    const [c] = s.players, actor = match.ids.actorOfPlayer.get(c.id);
    const input = { ...emptyInput(), interact: true, target: { kind: TargetId.unresolved } };
    assert.deepEqual(match.submit(1, [{ kind: 'command', command: { actor, source: 'player', tick: 1, seq: 0, input } }]), [true]);
    const t = match.step();
    assert.ok(t.changes.events.some(e => e.fact.kind === FactId.rejected && e.fact.actor === actor
      && e.fact.reason.kind === RejectionId.interaction && e.fact.reason.target?.kind === TargetId.unresolved), 'rejected');
    assert.deepEqual(recordedInbound(match.ids, t.inbound)[0].input, { interact: true, target: { kind: 'unresolved' } });
  });
});

test('a malformed nomination from a client reaches the core through validation and admission: rejected pressed, silent released', async () => {
  // A wire-sent mark is malformed like any other target, so released it records no press (review 1055).
  for (const [interact, target] of [[true, { kind: 'door' }], [true, { kind: 'unresolved' }], [false, { kind: 'door' }], [false, { kind: 'unresolved' }]]) {
    const label = JSON.stringify({ interact, target });
    await run((s, { match, room }, step) => {
      const [c] = s.players, actor = match.ids.actorOfPlayer.get(c.id);
      room.seat(c.id, 'join');
      const validated = validateClientMessage({ type: CLIENT_MESSAGE.INPUT, seq: 0, tick: 1, x: 1, interact, transit: 's1', target });
      assert.ok(validated.ok, validated.reason);
      const { type: _type, ...input } = validated.message;
      assert.ok(room.sanitizedInput(c.id, input), 'admitted');
      const t = step();
      const spent = t.inbound.find(row => row.kind === 'command' && row.command.actor === actor).command.input;
      assert.deepEqual([spent.interact, spent.target, spent.transit, spent.movement], [interact, interact ? { kind: TargetId.unresolved } : null, null, [1, 0]], label);
      const rejected = t.changes.events.some(e => e.fact.kind === FactId.rejected && e.fact.actor === actor && e.fact.reason.kind === RejectionId.interaction);
      assert.equal(rejected, interact, label);
      const recorded = recordedInbound(match.ids, t.inbound).find(r => r.id === c.id && r.type === 'command').input;
      assert.deepEqual([recorded.interact, recorded.target], interact ? [true, { kind: 'unresolved' }] : [undefined, undefined], label);
    });
  }
});

test('the core opens with the discovery the old game makes when it creates a player', async () => {
  const s = await game();
  let match;
  try {
    const sorted = xs => [...xs].sort((a, b) => a - b);
    const contestants = s.players.filter(p => p.role === 'contestant');
    // What `createGame` discovered, before the knowledge writer replaces it with the core's.
    const opened = contestants.map(p => ({ discovered: sorted(p.discovery.discovered), seen: sorted(p.discovery.seen ?? []),
      surveyed: sorted(p.discovery.surveyed ?? []), items: sorted(p.discovery.items?.keys() ?? []) }));
    assert.ok(opened.every(m => m.discovered.length > 0));
    assert.ok(opened.some(m => m.items.length > 0), 'a bot sees the map loot it starts near, bodiless as it is');
    match = createTickMatch(s);
    assert.deepEqual(contestants.map(p => {
      const m = match.memory(p.id);
      return { discovered: sorted(m.discovered), seen: sorted(m.seen), surveyed: sorted(m.surveyed), items: sorted(m.items.map(i => i.id)) };
    }), opened);
  } finally { match?.dispose(); disposePhysics(s); }
});

test('a frame records its inbound queue as the recording names it, less the commands of first-class bots', async () => {
  await run((s, { match }) => {
    const ids = match.ids, [c, , g] = s.players, word = id => ids.actorOfPlayer.get(id);
    const input = { ...emptyInput(), movement: [1, 0], attack: true, target: { kind: TargetId.gate, id: 0 }, transit: ids.transitIndex.get('s1') };
    const recorded = recordedInbound(ids, [
      { kind: 'command', command: { actor: word(c.id), source: 'player', tick: 4, seq: 9, input } },
      { kind: 'command', command: { actor: word(g.id), source: 'bot', tick: 4, seq: 0, input: emptyInput() } },
      { kind: 'observation', observation: { kind: ObservationId.viewLag, actor: word(c.id), ticks: 3 } },
      { kind: 'observation', observation: { kind: ObservationId.join, actor: word(c.id), kit: null, botLabel: null } },
      { kind: 'observation', observation: { kind: ObservationId.teleport, body: { kind: EntityId.actor, id: word(g.id) }, to: [10, 20] } },
      { kind: 'carried', carried: { kind: CarriedId.impulse, body: { kind: EntityId.prop, id: 0 }, impulse: [1, 2] } },
      { kind: 'carried', carried: { kind: CarriedId.gateObserved, actor: word(c.id), gate: 1, open: true, locked: false } },
    ]);
    assert.deepEqual(recorded, [
      { type: 'command', id: c.id, source: 'player', tick: 4, seq: 9, input: { movement: [1, 0], attack: true, target: { kind: 'gate', id: 'd0' }, transit: 's1' } },
      { type: 'observation', kind: 'viewLag', id: c.id, ticks: 3 },
      { type: 'observation', kind: 'join', id: c.id },
      { type: 'observation', kind: 'teleport', body: `actor:${g.id}`, x: 10, y: 20 },
      { type: 'carried', kind: 'impulse', body: `prop:${ids.propLabels[0]}`, x: 1, y: 2 },
      { type: 'carried', kind: 'gateObserved', id: c.id, gate: 'd1', open: true, locked: false },
    ]);
  });
});

test('recorded command and observation rows convert back to the rows the core queued, with each relabel bot label', async () => {
  await run((s, { match }) => {
    const ids = match.ids, [c, , g] = s.players, word = id => ids.actorOfPlayer.get(id);
    const botLabel = { rank: 1, opportunistic: true };
    const rows = [
      { kind: 'command', command: { actor: word(c.id), source: 'player', tick: 4, seq: 9, input: { ...emptyInput(), movement: [1, -0.5], aim: 0.25,
        target: { kind: TargetId.gate, id: 1 }, transit: ids.transitIndex.get('s1'), drop: { kind: 'slot', slot: 2 } } } },
      { kind: 'command', command: { actor: word(g.id), source: 'player', tick: 4, seq: 0, input: { ...emptyInput(), target: { kind: TargetId.station, id: ids.chargerIndex.get('c0') } } } },
      { kind: 'observation', observation: { kind: ObservationId.inputLead, actor: word(c.id), ticks: 2 } },
      { kind: 'observation', observation: { kind: ObservationId.join, actor: word(g.id), kit: kitId(g.kit), botLabel } },
      { kind: 'observation', observation: { kind: ObservationId.join, actor: word(c.id), kit: null, botLabel: null } },
      { kind: 'observation', observation: { kind: ObservationId.leave, actor: word(c.id) } },
      { kind: 'observation', observation: { kind: ObservationId.teleport, body: { kind: EntityId.prop, id: 0 }, to: [10, 20] } },
    ];
    const recorded = JSON.parse(JSON.stringify(recordedInbound(ids, rows)));
    assert.deepEqual(inboundOfRecorded(ids, recorded, new Map([[g.id, botLabel]])), rows);
    const carried = recordedInbound(ids, [{ kind: 'carried', carried: { kind: CarriedId.killReward, actor: word(c.id) } }]);
    assert.throws(() => inboundOfRecorded(ids, carried), /carried rows are regenerated/);
    assert.throws(() => inboundOfRecorded(ids, [{ ...recorded[0], id: 'nobody' }]), /no actor for player nobody/);
  });
});

// The core's projection on an arena wider than the potential radius (1693): the view holds what is out of reach apart, so
// arranged effects and a same-tick finish each show (#1357, review 1132).
test("the core's projection keeps arranged effects aligned and redecides when a finish strands contestants within the tick", async () => {
  const { map } = arena({ cols: 14, rows: 3, seed: 11,
    items: [{ id: 'i0', kind: 'med', x: 160, y: 290 }],
    spawns: [{ x: 150, y: 290 }, { x: 2500, y: 290 }], hunterSpawns: [{ x: 1300, y: 290 }] });
  const c = withReloading(contentById('content-7'));
  c.roster = { contestants: ['C0', 'C1'], gladiators: [{ name: 'G', kit: 'striker' }] };
  const s = await createGame(11, map, c);
  try {
    // Two effects a scenario arranged before the start: one beside C0, one beside the far contestant, which outlives it.
    s.effects = [{ id: 900, x: 150, y: 290, kind: 'scan', radius: 30, life: 6 }, { id: 901, x: 2500, y: 290, kind: 'shock', radius: 30, life: 40 }];
    const session = startGame(s), { room } = session, step = () => stepTick(session);
    const [near, far] = s.players;
    assert.deepEqual(playerView(s, near.id).effects.map(e => e.id), [900], 'the far arranged effect is out of reach');
    // C0 picks up the med kit at its feet: a loot effect is made while both arranged ones are drawn.
    room.seat(near.id, 'join');
    let effects = [];
    for (let seq = 1; seq <= 20 && !effects.some(e => e.kind === 'loot'); seq++) {
      room.input(near.id, { seq, interact: true });
      step();
      ({ effects } = room.frame());
      // Each view's effects are the frame's own, less what is out of reach.
      assert.deepEqual(playerView(s, near.id).effects, effects.filter(e => e.x < 2000), `tick ${s.tick}`);
      assert.deepEqual(playerView(s, null).effects, effects, `tick ${s.tick}`);
    }
    assert.ok(effects.some(e => e.kind === 'loot'), 'the pickup made a loot effect');
    assert.ok(effects.some(e => e.id === 901), 'the far arranged effect is still drawn');
    // The far contestant is out of the near one's reach until the owner finishes within the tick, which strands it.
    const seesFar = () => playerView(s, near.id).players.some(p => p.playerIdx === s.players.indexOf(far));
    assert.equal(seesFar(), false);
    room.end({ strand: true });
    assert.equal(room.frame().players[1].status, 'stranded');
    assert.equal(seesFar(), true, 'a stranded contestant is sent at any range');
  } finally { disposePhysics(s); }
});

test('blood a bleed throws lands behind the bleeder, reaches frames, views and recordings, and leaves at its lifetime (#1558)', async () => {
  // Test-local bleed: a long pool draining every other tick, and a short decal lifetime, so drops land and leave quickly.
  const LIFETIME = 6;
  await run((s, { room, match }, step) => {
    const g = s.players.find(p => p.role === 'gladiator'), c = s.players.find(p => p.role === 'contestant');
    // Both held still by their seats: the gladiator strikes until the contestant bleeds, then stops.
    room.seat(g.id, 'join'); room.seat(c.id, 'join');
    assert.ok(room.teleport(g.id, [now(s, c).x, now(s, c).y + 40]));
    step();
    const record = recordingRoundTrip(), word = match.ids.actorOfPlayer.get(c.id);
    const bleeding = () => match.snapshot().state.actors.find(e => e.id === word).value.vitals.bleed !== null;
    const seen = new Map();
    let gone = 0, struck = false;
    for (let seq = 1; seq <= 40; seq++) {
      const [at, to] = [now(s, g), now(s, c)];
      struck ||= bleeding();
      room.input(g.id, { seq, aim: Math.atan2(to.y - at.y, to.x - at.x), attack: !struck });
      const t = step();
      if (!t) break;
      const snap = match.snapshot(), frame = room.frame();
      assert.deepEqual(record(frame), frame, `tick ${t.tick}`);
      // Everyone stands in reach, so every view carries the frame's blood.
      for (const p of [c.id, null]) assert.deepEqual(playerView(s, p).blood, frame.blood, `tick ${t.tick}`);
      // Present only while there is blood, and only what the core holds, in ID order.
      assert.deepEqual((frame.blood ?? []).map(b => b.id), snap.state.blood.map(e => e.id), `tick ${t.tick}`);
      for (const drop of frame.blood ?? []) {
        assert.ok(drop.until > t.tick, `tick ${t.tick}: a decal leaves at its until tick`);
        assert.equal(drop.landed - drop.thrown, 4);
        assert.equal(drop.until - drop.landed, LIFETIME);
        if (!seen.has(drop.id)) seen.set(drop.id, drop);
      }
      for (const [id, drop] of seen) if (drop.until <= t.tick && !(frame.blood ?? []).some(b => b.id === id)) gone++;
    }
    assert.ok(seen.size >= 3, `${seen.size} drops`);
    assert.ok(gone > 0, 'some decal left');
    checkKept(s);
  }, content => {
    content.bleed = { intervalTicks: 2, share: 0, floor: 1, weapons: {}, melee: 40, bloodTicks: LIFETIME, flight: contentById('content-18').bleed.flight };
    content.roster.gladiators = [{ name: 'G', kit: 'striker' }];
  });
});
