import assert from 'node:assert/strict';
import test from 'node:test';
import { initCore } from '../shared/core.ts';
import { EntityId, entityName, FactId, KitId, ObservationId } from '../shared/enum-tables.ts';
import { createGame, disposePhysics, joinGame, step } from '../shared/simulation.ts';
import { DISCOVERY_CELL_SIZE } from '../shared/discovery.ts';
import { TILE } from '../shared/movement.ts';
import { contentById, contentSizes, defaultContent } from '../shared/simulation/content.ts';
import { describeContent } from '../shared/presentation.ts';
import { actorRadius } from '../shared/simulation/actor-physics.ts';
import { matchSetup, TickMatch, createTickMatch } from '../shared/simulation/tick-match.ts';
import { emptyInput, foldChanges } from '../shared/simulation/tick-codec.ts';
import { contextOf, writeActor } from '../shared/simulation/tick-records.ts';
import { TickFrames } from '../shared/simulation/tick-frame.ts';
import { ownPlayerFields } from '../shared/simulation/projection-contract.ts';
import { arena } from './helpers/arena.js';
import { withReloading } from './helpers/reloading-content.js';
import { CONTESTANT_HP } from '../shared/simulation/rules.ts';

// The loader half of the live adapter (27.3 "Live adapter (3d.1)"): a small real game, mapped into the new tick's setup.
// One game serves the mapping assertions; the refusals each mutate it, so they share it too (it is only read from).

async function game(obstacles = []) {
  const { map } = arena({ cols: 6, rows: 4, seed: 11, obstacles,
    gates: [{ id: 'd0', x: 400, y: 300, w: 26, h: 54, open: false, locked: true, kind: 'door' },
      { id: 'd1', x: 700, y: 300, w: 54, h: 26, open: true, locked: false, kind: 'door' }],
    hazards: [{ x: 900, y: 100, w: 120, h: 80 }],
    stations: [{ id: 's0', x: 1000, y: 500, nodeId: '0,0' }, { id: 's1', x: 1100, y: 500, nodeId: '1,0' }],
    chargers: [{ id: 'c0', x: 300, y: 600, nodeId: '0,0' }],
    sensors: [{ id: 'n0', x: 500, y: 600 }],
    physicsProps: [{ id: 'b', profile: 'crate', x: 600, y: 600 }, { id: 'a', profile: 'crate', x: 800, y: 600, angle: 0.5 }],
    items: [{ id: 'i0', kind: 'weapon', weaponType: 'rifle', x: 300, y: 400 }, { id: 'i1', kind: 'med', x: 330, y: 400 },
      { id: 'i2', kind: 'access', x: 360, y: 400 }, { id: 'i3', kind: 'ammo', family: 'shotgun', count: 5, x: 390, y: 400 }],
    traps: [{ id: 't0', kind: 'mine', x: 1200, y: 300, homeX: 1200, homeY: 300, heading: 0, offset: 0, cooldown: 3, spent: false },
      { id: 't1', kind: 'spider', x: 1250, y: 300, homeX: 1260, homeY: 310, heading: 1, offset: 0, cooldown: 0, spent: false }],
    spawns: [{ x: 150, y: 300 }, { x: 200, y: 300 }], hunterSpawns: [{ x: 1000, y: 300 }] });
  // Arrange reloading directly so ammo loot is valid.
  const content = withReloading(contentById('content-7'));
  content.roster = { contestants: ['C0', 'C1'], gladiators: [{ name: 'G', kit: 'striker' }] };
  return createGame(11, map, content);
}

test('a game maps to a setup whose IDs and bodies follow the arrangement', async () => {
  const s = await game();
  try {
    const { setup, ids } = matchSetup(s);
    // Every player is an actor with its own word, and the maps invert.
    const words = setup.state.actors.map(a => a.word);
    assert.equal(new Set(words).size, s.players.length);
    for (const p of s.players) assert.equal(ids.playerOfActor.get(ids.actorOfPlayer.get(p.id)), p.id);
    assert.deepEqual(words, [0, 1, 2 ** 32]);
    assert.equal(setup.state.actors[2].actor.kit, KitId.striker);
    assert.equal(setup.state.actors[0].actor.kit, null);
    assert.deepEqual(ids.gateIds.map(id => ids.gateIndex.get(id)), [0, 1]);
    assert.deepEqual(ids.stations.map(x => x.id), ['c0', 's0', 's1']);
    assert.equal(ids.transitIndex.get('s1'), 2);
    assert.deepEqual(ids.propLabels, ['a', 'b']);
    assert.deepEqual(setup.state.stations.map(x => x.station.kind), ['charging', 'transit', 'transit']);
    assert.deepEqual(setup.state.gates.map(g => g.gate.position), [[400, 300], [700, 300]]);
    assert.deepEqual(setup.state.traps[1].trap.kind, { kind: 'spider', home: [1260, 310], target: null });
    assert.equal(setup.state.traps[0].trap.readyAt, s.tick + 3);
    assert.equal(setup.tuning.items.drops.dropReserve, 48);
    // The core takes each role's hurt, hit and clearance from the content, with no copy of its own (#1982 step 3b).
    const sizes = contentSizes(s.content);
    for (const role of ['contestant', 'gladiator']) {
      assert.deepEqual(setup.tuning.sizes[role], { hurt: sizes[role].hurt, hit: sizes[role].hit, clearance: sizes[role].clearance }, role);
    }
    // Reaches, their basis and the respawn rules come from the content too (#1982 step 3c).
    assert.deepEqual(setup.tuning.reaches, s.content.reaches);
    assert.deepEqual(setup.tuning.respawn, s.content.respawn);
    assert.equal(setup.tuning.interactions.tile, TILE);
    assert.equal(setup.tuning.discoveryCellSize, DISCOVERY_CELL_SIZE);
    assert.deepEqual(setup.tuning.items.catalogue.map(({ id }) => id), s.content.itemIds);
    const rifle = setup.tuning.items.catalogue.find(({ id }) => id === 'rifle').item;
    assert.equal(rifle.tier, 1);
    assert.ok(rifle.labels.includes('weapon'));
    const { family, magazine, reloadTicks } = s.content.reloading.weapons.rifle;
    assert.deepEqual(rifle.tuning.weapon.magazine, { family, capacity: magazine, reloadTicks });
    assert.deepEqual(setup.bounds, [0, 0, s.map.width, s.map.height]);
    assert.deepEqual(setup.state.items.map(x => x.item.loot.kind).slice(0, 4), ['equipment', 'equipment', 'accessKey', 'ammo']);
    // Every body row is there.
    const kinds = new Map();
    for (const { id } of setup.bodies) kinds.set(entityName(id.kind), (kinds.get(entityName(id.kind)) ?? 0) + 1);
    assert.equal(kinds.get('actor'), s.players.length);
    // Every ground item starts unplaced, with no body row: the new tick admits them at T1.
    assert.equal(kinds.get('item'), undefined);
    assert.ok(setup.state.items.every(x => x.item.unplacedAt !== null));
    assert.equal(kinds.get('prop'), 2);
    assert.equal(kinds.get('gate'), 2);
    assert.equal(kinds.get('geometry'), ids.geometryIds.length);
    // Bodies carry their spec's fields: whole vertex pairs, and an unset damping is null, never NaN.
    for (const { body } of setup.bodies) {
      assert.equal(body.vertices.length % 2, 0);
      for (const d of body.damping) assert.ok(d === null || Number.isFinite(d));
    }
    assert.ok(setup.bodies.some(b => b.id.kind === EntityId.actor && b.body.damping[0] === null));
  } finally { disposePhysics(s); }
});

// The obstacle-type table's three query groups end to end (#1799), each outcome stated here rather than read from the
// table: hedges and low rubble pass shots and thrown tools, a crate stops both, and chain-link (below) passes shots only.
for (const [kind, expected] of [
  ['hedge', [[1, [530, 120]], [2, [530, 120]], [3, [530, 120]]]],
  ['low-rubble', [[1, [530, 120]], [2, [530, 120]], [3, [530, 120]]]],
  ['crate', [[2, [495.74, 120]]]],
]) test(`the live tick: a ${kind} ${kind === 'crate' ? 'stops' : 'passes'} shots and thrown tools`, async () => {
  const s = await game([{ id: 'fence', kind, x: 500, y: 80, w: 10, h: 100 }]);
  let match;
  try {
    const { setup, ids } = matchSetup(s);
    const source = { kind: EntityId.actor, id: setup.state.actors[0].word };
    for (const [id, tool] of [[1, undefined], [2, 'explosive-grenade'], [3, 'throwing-star']]) {
      setup.state.projectiles.push({ id, projectile: { source, tool, position: [470, 120], velocity: [60, 0],
        damage: 1, activeFrom: 0, expiresAt: 20 } });
    }
    match = new TickMatch(s, setup, ids);
    match.step();
    assert.deepEqual(match.snapshot().state.projectiles.map(p => [p.id, p.projectile.position]), expected);
  } finally { match?.dispose(); disposePhysics(s); }
});

test('the live tick passes a shot through chain-link and stops thrown tools', async () => {
  const s = await game([{ id: 'fence', kind: 'chain-link', x: 500, y: 80, w: 10, h: 100 }]);
  let match;
  try {
    const { setup, ids } = matchSetup(s);
    const source = { kind: EntityId.actor, id: setup.state.actors[0].word };
    for (const [id, tool] of [[1, undefined], [2, 'explosive-grenade'], [3, 'throwing-star']]) {
      setup.state.projectiles.push({ id, projectile: { source, tool, position: [470, 120], velocity: [60, 0],
        damage: 1, activeFrom: 0, expiresAt: 20 } });
    }
    match = new TickMatch(s, setup, ids);
    match.step();
    const [shot, grenade] = match.snapshot().state.projectiles;
    assert.deepEqual(match.snapshot().state.projectiles.map(p => p.id), [1, 2]);
    assert.deepEqual(shot.projectile.position, [530, 120]);
    assert.ok(grenade.projectile.position[0] > 470 && grenade.projectile.position[0] < 500);
    assert.deepEqual(grenade.projectile.velocity, [0, 0]);
    assert.equal(grenade.projectile.expiresAt, 20);
  } finally { match?.dispose(); disposePhysics(s); }
});

test('match duration and wall close follow the content and declared map size', async () => {
  const { map } = arena({ cols: 6, rows: 4, seed: 11 });
  const timing = defaultContent();
  const cases = [
    [timing, '12x6', 6 * 60, 30],
    [timing, '24x12', 9 * 60, 30],
    [timing, '36x18', 12 * 60, 30],
    [timing, { zoneWidth: 6, zoneHeight: 4 }, 10 * 60, 30],
    [contentById('content-18'), '12x6', 10 * 60, 0],
    // These custom limits leave either five seconds or no time after grace.
    [timing, '12x6', 6 * 60, 2.5, 65],
    [timing, '12x6', 6 * 60, 0, 40],
  ];
  for (const [content, size, seconds, leadSeconds, customLimit] of cases) {
    const limitTicks = customLimit === undefined ? undefined : customLimit * 20;
    const s = await createGame(11, structuredClone(map), content, undefined, size, limitTicks);
    try {
      const { setup } = matchSetup(s);
      const expectedLimit = (customLimit ?? seconds) * 20;
      assert.equal(setup.timeLimit, expectedLimit);
      assert.equal(setup.hazardWall.closeTick, expectedLimit - leadSeconds * 20);
      assert.equal(describeContent(content, size).durationTicks, seconds * 20);
    } finally { disposePhysics(s); }
  }
});

test('countdowns become deadlines and windows at the game\'s tick', async () => {
  const s = await game();
  try {
    const [c, , g] = s.players;
    Object.assign(c, { attackCd: 4, railCd: 2, boost: 3, cloak: 1, stun: 0, revealed: 7, heading: 1.25 }); c.input = { sneak: true };
    Object.assign(g, { cooldown: 9 });
    const { setup } = matchSetup(s);
    const a = setup.state.actors[0].actor, b = setup.state.actors[2].actor;
    assert.deepEqual(a.deadlines, { skillReadyAt: 0, weaponReadyAt: 4, transitReadyAt: 2 });
    assert.deepEqual(a.statuses, { boost: { activeFrom: 0, expiresAt: 3 }, cloak: { activeFrom: 0, expiresAt: 1 }, reveal: { activeFrom: 0, expiresAt: 7 } });
    assert.equal(a.aim, 1.25); assert.equal(a.sneak, true);
    assert.equal(b.deadlines.skillReadyAt, 9);
    // The old tick's first step (tick 1) counts a 1 down to 0: out of effect and ready; a window [0, 1) agrees.
    assert.ok(!(a.statuses.cloak.activeFrom <= 1 && 1 < a.statuses.cloak.expiresAt));
  } finally { disposePhysics(s); }
});

test('a game that is not at its start, or holds what the state cannot, is refused', async () => {
  const s = await game();
  try {
    const [c] = s.players;
    const refused = (change, undo, pattern) => {
      change();
      try { assert.throws(() => matchSetup(s), pattern); } finally { undo(); }
    };
    refused(() => { s.phase = 'finished'; }, () => { s.phase = 'live'; }, /phase/);
    refused(() => { s.tick = 5; }, () => { s.tick = 0; }, /not its start/);
    refused(() => { s.projectiles.push({}); }, () => { s.projectiles.length = 0; }, /projectile/);
    refused(() => { c.channel = { station: 'c0', started: 0, until: 60 }; }, () => { delete c.channel; }, /channelling/);
    refused(() => { c.transit = { to: 's0', arriveAt: 9 }; }, () => { delete c.transit; }, /transit/);
    refused(() => { c.reload = { slot: 0, instanceId: 1, until: 9 }; }, () => { c.reload = null; }, /reload/);
    // The core numbers new items from the largest it holds, so a counter elsewhere would renumber them.
    const serial = s.itemSerial;
    refused(() => { s.itemSerial = serial + 5; }, () => { s.itemSerial = serial; }, /next item ID/);
    assert.ok(matchSetup(s));
  } finally { disposePhysics(s); }
});

test('a stepped game is refused', async () => {
  const s = await game();
  try { step(s); assert.throws(() => matchSetup(s), /not its start/); } finally { disposePhysics(s); }
});

/** The same small game, run in the new tick: `fn(match, setup, ids, s)`, disposed after. */
async function live(fn, adjust = () => {}) {
  const s = await game();
  let match;
  try {
    const { setup, ids } = matchSetup(s);
    adjust(setup);
    match = new TickMatch(s, setup, ids);
    await fn(match, setup, ids, s);
  } finally { match?.dispose(); disposePhysics(s); }
}

test('the match snapshot at tick 0 is the setup state', async () => {
  await live((match, setup, ids, s) => {
    const snap = match.snapshot();
    assert.equal(snap.tick, 0);
    // Nothing is normalised: the codec round trip returns the state exactly (the wall starts at -80, as the game's does).
    assert.deepEqual(snap.state, setup.state);
    assert.equal(snap.state.hazardX, s.hazardX);
    // The dynamic bodies' poses: each actor at its record, then the props. Items have no body until T1.
    const at = (kind, id) => snap.poses.find(p => p.body.kind === kind && p.body.id === id)?.at;
    for (const e of snap.state.actors) {
      const p = s.players[[...ids.actorOfPlayer.values()].indexOf(e.word)];
      assert.ok(Math.abs(at(EntityId.actor, e.word)[0] - p.x) < 1e-3 && Math.abs(at(EntityId.actor, e.word)[1] - p.y) < 1e-3);
    }
    assert.ok(at(EntityId.prop, 0) && at(EntityId.prop, 1));
    assert.ok(!snap.poses.some(p => p.body.kind === EntityId.item));
  });
});

/** The match's opening poses, before any step: the placement, not the solver, decides them. */
const openingAt = (match, ids, p) => match.snapshot().poses.find(q => q.body.kind === EntityId.actor && q.body.id === ids.actorOfPlayer.get(p.id)).at;

test('two contestants arranged on one point: the first roster place keeps it, whoever joined, with or without a bot roster', async () => {
  for (const roster of ['kept', 'empty']) {
    const s = await game();
    let match;
    try {
      const [first, second] = s.players, spot = { x: first.x, y: first.y };
      // Joins relabel both places so their labels sort the other way: the order is the places', as the old setup
      // world placed them at `createGame`, before anyone joined (review 1205).
      joinGame(s, 'zz', 'contestant'); joinGame(s, 'aa', 'contestant');
      assert.deepEqual([first.id, second.id], ['zz', 'aa']);
      second.x = spot.x; second.y = spot.y;
      const { setup, ids } = matchSetup(s);
      // The bot roster is optional in the setup; the placement takes its order from the actors themselves.
      if (roster === 'empty') setup.bots.roster = [];
      match = new TickMatch(s, setup, ids);
      const a = openingAt(match, ids, first), b = openingAt(match, ids, second);
      assert.deepEqual(a, [spot.x, spot.y], `${roster}: the first roster place keeps its point`);
      assert.ok(Math.hypot(b[0] - a[0], b[1] - a[1]) >= actorRadius(s, first) + actorRadius(s, second), `${roster}: the other stands clear of it`);
    } finally { match?.dispose(); disposePhysics(s); }
  }
});

test('the opening discovery samples where the placement put an actor, not where it was arranged', async () => {
  // Arranged inside the closed door d0, the second contestant is placed beside it; what it knows at tick 0 must be what
  // a contestant arranged at that spot knows (review 1205: discovery ran before the placement).
  const opening = async at => {
    const s = await game();
    const second = s.players[1];
    second.x = at.x; second.y = at.y;
    const { setup, ids } = matchSetup(s), match = new TickMatch(s, setup, ids);
    try { return { at: openingAt(match, ids, second), memory: match.memory(second.id) }; }
    finally { match.dispose(); disposePhysics(s); }
  };
  const door = { x: 413, y: 327 }, moved = await opening(door);
  assert.notDeepEqual(moved.at, [door.x, door.y], 'the door refuses the arranged spot');
  const placed = await opening({ x: moved.at[0], y: moved.at[1] });
  assert.deepEqual(placed.at, moved.at);
  assert.deepEqual(moved.memory, placed.memory, 'the opening discovery is that of the placed spot');
});

test('folding each step changes into the tick-0 snapshot reproduces the match snapshot', async () => {
  await live(match => {
    let folded = match.snapshot();
    for (let i = 1; i <= 30; i++) {
      const tick = match.step();
      assert.equal(tick.tick, i);
      folded = foldChanges(folded, tick.tick, tick.changes, tick.discontinuities);
      assert.deepEqual(folded, match.snapshot(), `tick ${i}`);
    }
    // Nothing was submitted, so each step spent only the actors' held (empty) input and the items arrived at T1.
    assert.ok(folded.state.items.every(x => x.item.unplacedAt === null));
  });
});

test('items are admitted by T1 under the reserve rule, and the match ends at its time limit', async () => {
  // Room for two loot bodies: nine slots less three actors, two props and a two-body reserve.
  await live(match => {
    const first = match.step();
    assert.equal(first.tick, 1);
    const placed = first.changes.items.filter(x => x.item.unplacedAt === null).length;
    assert.equal(placed, 2);
    assert.equal(first.discontinuities.filter(d => d.kind === 'placed' && d.body.kind === EntityId.item).length, 2);
    assert.equal(match.snapshot().poses.filter(p => p.body.kind === EntityId.item).length, 2);
    let steps = 1;
    while (match.step()) steps++;
    assert.equal(steps, 40);
    assert.equal(match.step(), null);
  }, setup => {
    setup.tuning.items.drops.bodyCapacity = 9;
    setup.tuning.items.drops.dropReserve = 2;
    setup.timeLimit = 40;
    setup.hazardWall.graceTicks = 10;
  });
});

test('a queued client command and derived bot commands each spend one input per seat', async () => {
  await live((match, setup, ids, s) => {
    const [c] = s.players, actor = ids.actorOfPlayer.get(c.id);
    const command = (tick, seq, input) => ({ type: 'command', command: { actor, source: 'player', tick, seq, input: { ...emptyInput(), ...input } } });
    const x = () => match.snapshot().poses.find(p => p.body.kind === EntityId.actor && p.body.id === actor).at[0];
    const before = x();
    // The right tick is queued; a stale tick, or a command stamped for another tick, is refused.
    const accepted = command(1, 1, { movement: [1, 0], aim: 0.5 });
    assert.deepEqual(match.submit(1, [{ type: 'observation', observation: { kind: ObservationId.join, actor } }, accepted, command(2, 2, {})]), [true, true, false]);
    assert.deepEqual(match.submit(0, [command(0, 4, {})]), [false]);
    const tick = match.step();
    const inputs = tick.inbound.filter(row => row.type === 'command');
    assert.deepEqual(inputs.filter(row => row.command.actor === actor), [accepted]);
    assert.equal(inputs.filter(row => row.command.source === 'bot').length, s.players.length - 1);
    assert.equal(new Set(inputs.map(row => row.command.actor)).size, inputs.length);
    for (let i = 0; i < 4; i++) match.step();
    assert.ok(x() > before + 1, `${x()} did not move from ${before}`);
    assert.equal(match.acknowledged(c.id), 1);
    assert.equal(match.snapshot().state.actors[0].actor.aim, 0.5);
  });
});

test('a gladiator respawning at match start is admitted from its seeded spec', async () => {
  const s = await game();
  let match;
  try {
    const g = s.players[2];
    Object.assign(g, { status: 'respawning', respawnAt: 3, hp: 0 });
    // Respawn keeps 1,000 units from contestants: put them at the west edge, beyond that of station s1.
    for (const c of s.players.slice(0, 2)) Object.assign(c, { x: 60, y: 300 });
    const { setup, ids } = matchSetup(s);
    assert.ok(setup.bodies.some(b => b.id.kind === EntityId.actor && b.id.id === ids.actorOfPlayer.get(g.id)));
    match = new TickMatch(s, setup, ids);
    const word = ids.actorOfPlayer.get(g.id), hasPose = () => match.snapshot().poses.some(p => p.body.kind === EntityId.actor && p.body.id === word);
    assert.equal(hasPose(), false);
    let respawned;
    for (let i = 0; i < 5 && !respawned; i++) respawned = match.step().changes.events.find(e => e.fact.kind === FactId.respawned && e.fact.actor === word);
    assert.ok(respawned, 'the gladiator never respawned');
    assert.equal(hasPose(), true);
  } finally { match?.dispose(); disposePhysics(s); }
});


test('building slots survive setup and remain outside the public row shape', async () => {
  const s = await game();
  let match;
  try {
    s.gates[0].buildingId = 'building-z';
    s.items[0].buildingId = 'building-z';
    s.items[1].buildingId = 'building-a';
    s.map.entry = { x: 95, y: 140 };
    const { setup, ids } = matchSetup(s);
    assert.equal(setup.entryX, 95);
    delete s.map.entry;
    assert.equal(matchSetup(s).setup.entryX, 0);
    assert.deepEqual(ids.buildingIds, ['building-a', 'building-z']);
    assert.equal(setup.state.gates[0].gate.building, 1);
    assert.equal(setup.state.items[0].item.building, 1);
    match = new TickMatch(s, setup, ids);
    const state = match.snapshot().state;
    assert.equal(state.gates[0].gate.building, 1);
    assert.equal(state.items[0].item.building, 1);
    assert.equal(state.items[2].item.building, null);
    assert.equal(Object.keys(state.items[0].item).includes('building'), false);
    assert.equal(Object.keys(state.gates[0].gate).includes('building'), false);
  } finally { match?.dispose(); disposePhysics(s); }
});

test('knowledge a scenario arranges before the start reaches the core, and only for contestants (27.2 "Test API")', async () => {
  const arranged = { surveyed: new Set([2, 1, 0]), gates: new Map([['d1', { open: false, locked: true }]]) };
  const s = await game();
  let match;
  try {
    const [c0, c1, g] = s.players;
    c0.knows = arranged;
    const { setup, ids } = matchSetup(s);
    assert.deepEqual(setup.known, [{ actor: ids.actorOfPlayer.get(c0.id), surveyed: [0, 1, 2], gates: [{ gate: 1, open: false, locked: true }] }]);
    match = new TickMatch(s, setup, ids);
    // The opening discovery adds what each contestant sees at its spawn. The arranged door is remembered as arranged, not
    // as the live gate (open, unlocked).
    const memory = match.memory(c0.id), plain = match.memory(c1.id);
    for (const cell of [0, 1, 2]) assert.ok(memory.surveyed.includes(cell), `cell ${cell}`);
    assert.deepEqual(memory.gates.find(door => door.gate === 1), { gate: 1, open: false, locked: true });
    assert.ok(!plain.gates.some(door => door.gate === 1 && door.locked), 'an unarranged contestant does not');
    // A gladiator knows nothing arranged, and a door must be the map's.
    g.knows = arranged;
    assert.throws(() => matchSetup(s), /not a contestant/);
    g.knows = undefined;
    c0.knows = { surveyed: [], gates: new Map([['nowhere', { open: true, locked: false }]]) };
    assert.throws(() => matchSetup(s), /lacks/);
  } finally { match?.dispose(); disposePhysics(s); }
});

test('a rejected setup reports the Rust CodecError reason and word offset through TickMatch', async () => {
  const s = await game();
  try {
    const { setup, ids } = matchSetup(s);
    // Only c0 fits in this box. Both c1 and g0 fail, so the reason must name the first of them.
    const bounds = setup.bounds;
    setup.bounds = [134, 284, 166, 316];
    assert.throws(
      () => new TickMatch(s, setup, ids),
      /tick-match: the core refused the match setup: no legal opening placement for contestant seat 1 \(word 0\)/,
    );
    // Admit both contestants, leaving only the gladiator outside the placement search radius.
    setup.bounds = [0, 0, 400, 400];
    const core = await initCore();
    assert.throws(
      () => new TickMatch(s, setup, ids),
      /tick-match: the core refused the match setup: no legal opening placement for gladiator seat 0 \(word 0\)/,
    );
    // Read this failure before another match_new can reset the core's last setup error.
    const prefix = 'no legal opening placement for glad';
    const buffer = core.core_alloc(prefix.length + 1);
    try {
      new Uint8Array(core.memory.buffer, buffer, prefix.length + 1).fill(0);
      assert.equal(core.match_setup_error_reason(buffer, prefix.length), prefix.length);
      const bytes = new Uint8Array(core.memory.buffer, buffer, prefix.length + 1);
      assert.equal(new TextDecoder().decode(bytes), prefix + '\0');
    } finally { core.core_free(buffer, prefix.length + 1); }
    setup.bounds = bounds;
    const { catalogue } = setup.tuning.items;
    setup.tuning.items.catalogue = catalogue.filter(item => item.id !== 'rifle');
    assert.throws(
      () => new TickMatch(s, setup, ids),
      /the core refused the match setup: opening equipment has no matching item definition/,
    );
    setup.tuning.items.catalogue = catalogue;
    setup.bots.roster[0].rank = setup.bots.roster.length + 1;
    assert.throws(
      () => new TickMatch(s, setup, ids),
      /tick-match: the core refused the match setup: invalid bot roster ordering \(word \d+\)/,
    );
  } finally { disposePhysics(s); }
});

test('content-bleed-1 builds a setup the core accepts, and a gladiator strike leaves a decoded bleed', async () => {
  const { map } = arena({ cols: 6, rows: 4, seed: 11, spawns: [{ x: 150, y: 300 }, { x: 200, y: 300 }], hunterSpawns: [{ x: 1000, y: 300 }] });
  const content = contentById('content-bleed-1');
  assert.ok(content.itemIds.includes('bandage') && content.kitChannel && content.bleed);
  const s = await createGame(11, map, { ...structuredClone(content), roster: { contestants: ['C0', 'C1'], gladiators: [{ name: 'G', kit: 'warden' }] } });
  let match;
  try {
    const [c0, c1, g] = s.players;
    Object.assign(c0, { x: 500, y: 300 });
    Object.assign(c1, { x: 150, y: 500 });
    Object.assign(g, { x: 530, y: 300, bot: false });
    const { setup, ids } = matchSetup(s);
    const b = content.bleed;
    assert.deepEqual(setup.tuning.rules.bleed, { bleeding: { interval: b.intervalTicks, share: b.share, floor: b.floor, bound: CONTESTANT_HP }, melee: b.melee,
      blood: { lifetime: b.bloodTicks, flightTicks: 4, nearDistance: 20, farDistance: 44, arcRadians: Math.PI / 2 },
      weapons: ['pistol', 'rifle', 'shotgun', 'smg'].map(w => b.weapons[w] ?? 0) });
    assert.equal(setup.tuning.items.kitChannel, true);
    assert.ok(setup.tuning.items.catalogue.some(({ id, item }) => item.tuning.kind === 'cure' && id === 'bandage'));
    match = new TickMatch(s, setup, ids);
    const frames = new TickFrames(s, match);
    const [victim, striker] = [c0, g].map(p => ids.actorOfPlayer.get(p.id));
    assert.equal(match.snapshot().state.actors.find(a => a.word === victim).actor.bleed, undefined, 'no key until it bleeds');
    const command = { type: 'command', command: { actor: striker, source: 'player', tick: 1, seq: 1, input: { ...emptyInput(), attack: true, aim: Math.PI } } };
    assert.deepEqual(match.submit(1, [command]), [true]);
    let bleed;
    for (let i = 0; i < 3 && !bleed; i++) { match.step(); bleed = match.snapshot().state.actors.find(a => a.word === victim).actor.bleed; }
    assert.ok(bleed, 'the struck contestant bleeds');
    assert.equal(bleed.credit, striker);
    assert.ok(bleed.pending > 0 && bleed.nextAt > 1);
    // The frames and the viewer's own projection carry the pending bleed (#1558 step 3); a player who isn't bleeding has
    // no key. Read through `TickFrames`, which lists a frame player's fields, so a field it leaves out fails here.
    const record = id => frames.players().find(p => p.id === id);
    assert.equal(record(c0.id).bleed, bleed.pending);
    assert.equal(ownPlayerFields(record(c0.id)).bleed, bleed.pending);
    assert.equal('bleed' in record(c1.id), false);
    const hitDamaged = record(c0.id).hitDamaged;
    assert.ok(hitDamaged > 0, 'hit damage accumulates on struck contestant under content-bleed-1');
    assert.equal(ownPlayerFields(record(c0.id)).hitDamaged, hitDamaged);
    assert.equal('hitDamaged' in record(c1.id), false);
    assert.equal('bleedDrained' in record(c0.id), false, 'no bleedDrained until bleed drains');
    for (let i = 0; i < b.intervalTicks + 2 && !record(c0.id).bleedDrained; i++) match.step();
    const drained = record(c0.id).bleedDrained;
    assert.ok(drained > 0, 'bleed drain accumulates on the bleeder');
    assert.equal(record(c0.id).hitDamaged, hitDamaged, 'pure bleed drain does not advance hitDamaged');
    assert.equal(record(c0.id).hp, record(c0.id).maxHp - hitDamaged - drained);
    assert.equal(ownPlayerFields(record(c0.id)).bleedDrained, drained);
    assert.equal('bleedDrained' in record(c1.id), false);
    const ctx = contextOf(s, match), actors = match.snapshot().state.actors, tick = 3;
    const other = ids.actorOfPlayer.get(c1.id), otherActor = actors.find(a => a.word === other).actor;
    const healing = {};
    writeActor(ctx, healing, other, { ...otherActor, channel: { target: { kind: 'kit' }, cell: 0, started: 2 } }, tick);
    assert.deepEqual(healing.channel, { kit: true, started: 2, until: 2 + content.channelTicks });
  } finally { match?.dispose(); disposePhysics(s); }
});

test("content-bleed-1 burns: the wall lowers a contestant's max health but not a gladiator's, and frames carry it (#1558 step 5)", async () => {
  const { map } = arena({ cols: 6, rows: 4, seed: 11, spawns: [{ x: 150, y: 300 }], hunterSpawns: [{ x: 1000, y: 300 }] });
  const content = contentById('content-bleed-1');
  assert.ok(content.burn);
  // A short match with no grace sweeps the wall past both players within a few wall intervals.
  const s = await createGame(11, map, { ...structuredClone(content), durationTicks: 40, hazardGraceTicks: 0,
    roster: { contestants: ['C0'], gladiators: [{ name: 'G', kit: 'warden' }] } });
  let match;
  try {
    const [c0, g] = s.players;
    Object.assign(c0, { x: 150, y: 300 });
    Object.assign(g, { x: 150, y: 500 });
    const { setup, ids } = matchSetup(s);
    assert.deepEqual(setup.tuning.hazards.burn, content.burn);
    match = new TickMatch(s, setup, ids);
    const frames = new TickFrames(s, match);
    const [contestant, gladiator] = [c0, g].map(p => ids.actorOfPlayer.get(p.id));
    const actorOf = word => match.snapshot().state.actors.find(a => a.word === word).actor;
    const [maxHp, gladiatorMax] = [actorOf(contestant).maxHp, actorOf(gladiator).maxHp];
    assert.equal('burnt' in actorOf(contestant), false, 'no key until something burns');
    let tick = 0;
    while (tick < 30 && !actorOf(contestant).burnt) { match.step(); tick++; }
    const burnt = actorOf(contestant);
    assert.ok(burnt.burnt > 0, 'the wall burned the contestant');
    assert.equal(burnt.maxHp, maxHp - burnt.burnt);
    const hunter = actorOf(gladiator);
    assert.ok(hunter.hp < hunter.maxHp, 'the wall reached the gladiator too');
    assert.equal(hunter.maxHp, gladiatorMax);
    assert.equal('burnt' in hunter, false);
    // Through `TickFrames` and the viewer's own projection, as the room sends it.
    const record = id => frames.players().find(p => p.id === id), own = record(c0.id);
    assert.deepEqual([own.maxHp, own.burnt], [burnt.maxHp, burnt.burnt]);
    const projected = ownPlayerFields(own);
    assert.deepEqual([projected.maxHp, projected.burnt], [burnt.maxHp, burnt.burnt]);
    assert.equal('burnt' in record(g.id), false);
    assert.equal(record(g.id).hitDamaged, gladiatorMax - hunter.hp, 'gladiator hit accounting works under bleed content');
    assert.equal(ownPlayerFields(record(g.id)).hitDamaged, gladiatorMax - hunter.hp);
  } finally { match?.dispose(); disposePhysics(s); }
});

test('content-16 without bleed also accumulates hitDamaged unconditionally (#1572)', async () => {
  const { map } = arena({ cols: 6, rows: 4, seed: 11, spawns: [{ x: 150, y: 300 }], hunterSpawns: [{ x: 1000, y: 300 }] });
  const content = contentById('content-16');
  assert.equal(content.bleed, undefined);
  const s = await createGame(11, map, { ...structuredClone(content), roster: { contestants: ['C0'], gladiators: [{ name: 'G', kit: 'warden' }] } });
  let match;
  try {
    const [c0, g] = s.players;
    Object.assign(c0, { x: 500, y: 300, bot: false });
    Object.assign(g, { x: 530, y: 300, bot: false });
    const { setup, ids } = matchSetup(s);
    match = new TickMatch(s, setup, ids);
    const frames = new TickFrames(s, match);
    const [victim, striker] = [c0, g].map(p => ids.actorOfPlayer.get(p.id));
    assert.equal('hitDamaged' in frames.players().find(p => p.id === c0.id), false);
    const command = { type: 'command', command: { actor: striker, source: 'player', tick: 1, seq: 1, input: { ...emptyInput(), attack: true, aim: Math.PI } } };
    assert.deepEqual(match.submit(1, [command]), [true]);
    for (let i = 0; i < 3; i++) match.step();
    const record = frames.players().find(p => p.id === c0.id);
    const actor = match.snapshot().state.actors.find(a => a.word === victim).actor;
    assert.ok(record.hitDamaged > 0 && record.hitDamaged === actor.maxHp - actor.hp, 'non-bleed content accumulates hitDamaged');
    assert.equal(ownPlayerFields(record).hitDamaged, record.hitDamaged);
  } finally { match?.dispose(); disposePhysics(s); }
});

test('content-bleed-2 lowers bleed share to 0.15 with fixed floor 2 while keeping content-18 at 0.2 (#1620)', async () => {
  const base = contentById('content-18');
  const next = contentById('content-bleed-2');
  assert.equal(base.bleed.share, 0.2);
  assert.equal(base.bleed.floor, 2);
  assert.equal(next.bleed.share, 0.15);
  assert.equal(next.bleed.floor, 2);
  const { map } = arena({ cols: 6, rows: 4, seed: 11, spawns: [{ x: 150, y: 300 }], hunterSpawns: [{ x: 1000, y: 300 }] });
  const s = await createGame(11, map, { ...structuredClone(next), roster: { contestants: ['C0'], gladiators: [] } });
  let match;
  try {
    const [c0] = s.players;
    const { setup, ids } = matchSetup(s);
    assert.equal(setup.tuning.rules.bleed.bleeding.share, 0.15);
    assert.equal(setup.tuning.rules.bleed.bleeding.floor, 2);
    const victim = ids.actorOfPlayer.get(c0.id);
    setup.state.actors.find(a => a.word === victim).actor.bleed = { pending: 20, nextAt: 1, credit: victim };
    match = new TickMatch(s, setup, ids);
    match.step();
    const after = match.snapshot().state.actors[0].actor;
    assert.equal(after.bleedDrained, 3, '20 pending * 0.15 = 3 drained on the first step');
    assert.equal(after.bleed.pending, 17);
  } finally { match?.dispose(); disposePhysics(s); }
});

test('both opt-in content sets throw a radial elimination burst (#1621, #1633)', async () => {
  const base = contentById('content-18');
  assert.equal(Boolean(base.deathBlood), false);
  assert.equal(Boolean(base.bloodSearch), false);
  for (const [id, bloodSearch] of [['content-death-blood-1', false], ['content-blood-search-1', true]]) {
    const content = contentById(id);
    const { map } = arena({ cols: 6, rows: 4, seed: 11, spawns: [{ x: 500, y: 300 }], hunterSpawns: [{ x: 530, y: 300 }] });
    const s = await createGame(11, map, { ...structuredClone(content), roster: { contestants: ['C0'], gladiators: [{ name: 'G', kit: 'warden' }] } });
    let match;
    try {
      const [c0, g] = s.players;
      Object.assign(c0, { x: 500, y: 300, hp: 1, bot: false });
      Object.assign(g, { x: 530, y: 300, bot: false });
      const { setup, ids } = matchSetup(s);
      assert.ok(setup.tuning.rules.deathBlood, id);
      assert.equal(setup.tuning.rules.deathBlood.count, 8, id);
      assert.equal(setup.bots.bloodSearch, bloodSearch, id);
      match = new TickMatch(s, setup, ids);
      const striker = ids.actorOfPlayer.get(g.id);
      const command = { type: 'command', command: { actor: striker, source: 'player', tick: 1, seq: 1, input: { ...emptyInput(), attack: true, aim: Math.PI } } };
      assert.deepEqual(match.submit(1, [command]), [true], id);
      const tick = match.step();
      const state = match.snapshot().state;
      assert.equal(state.blood?.length, 8, id);
      assert.ok(tick.changes.events.some(e => e.fact.kind === FactId.eliminated), id);
    } finally { match?.dispose(); disposePhysics(s); }
  }
});
