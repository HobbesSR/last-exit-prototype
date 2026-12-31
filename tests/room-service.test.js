import { ensureItemIdentity } from '../shared/item-instances.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { generatedMap, roomHarness, roomPolicyMap } from './helpers/room-harness.js';
import { createMatch } from '../server/match.js';
import { MATCHMAKING_COUNTDOWN_MS } from '../server/room.js';
import { createGameRecord, PHYSICS_VERSION } from '../shared/simulation.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { SCHEMA, TICK_RECORDING_SCHEMA } from '../shared/recording.ts';

test('three hunter places are advertised, admitted, reclaimed and recorded', async () => {
  const h = roomHarness({ fixtureMap: roomPolicyMap }), room = await h.created(9);
  try {
    const owner = h.joined(room, { ownerKey: room.ownerKey });
    const hunters = ['pyromaniac', 'frost', 'brawler'].map(kit => h.joined(room, { role: 'gladiator', kit }));
    const lobby = owner.messages.filter(m => m.type === 'lobby').at(-1);
    assert.deepEqual(lobby.capacity, { contestant: 15, gladiator: 3 });
    assert.equal(lobby.players.filter(p => p.role === 'gladiator').length, 3);
    assert.ok(hunters.every(p => p.session.playerId));
    // Before the start a full side places the player on the other, where the lobby lets them change (#235).
    const fourth = h.joined(room, { role: 'gladiator' });
    assert.equal(room.match.player(fourth.session.playerId).role, 'contestant');
    fourth.send({ type: 'choose', role: 'gladiator', kit: 'frost' });
    assert.match(fourth.messages.at(-1).message, /No gladiator places/);
    assert.equal(fourth.messages.at(-1).ok, false);
    h.service.disconnect(fourth.session);
    const third = hunters[2], welcome = third.messages.find(m => m.type === 'welcome');
    h.service.disconnect(third.session);
    const resumed = h.joined(room, { resumeKey: welcome.resumeKey });
    assert.equal(resumed.session.playerId, welcome.id);
    assert.equal(room.match.player(welcome.id).kit, 'brawler');
    owner.send({ type: 'start' });
    const writer = h.writers.get(room.id);
    assert.equal(writer.header.contentId, defaultContent().id);
    assert.equal(writer.header.version, PHYSICS_VERSION);
    assert.equal(writer.header.schema, TICK_RECORDING_SCHEMA);
    assert.equal(writer.header.minSchema, SCHEMA);
    assert.equal(writer.frames[0].state.players.filter(p => p.role === 'gladiator').length, 3);
    assert.equal(writer.frames[0].state.slots, defaultContent().exitSlots);
  } finally { await h.service.close(); }
});

test('a player changes role and kit in the lobby, freeing their place to its roster bot, until the start', async () => {
  const h = roomHarness({ fixtureMap: roomPolicyMap }), room = await h.created(9);
  try {
    const owner = h.joined(room, { ownerKey: room.ownerKey, name: 'Owner' });
    const runner = h.joined(room, { name: 'Runner' }), id = runner.session.playerId;
    const fresh = createGameRecord(9, roomPolicyMap(9), room.content).players;
    const before = room.match.player(id);
    assert.equal(before.role, 'contestant');

    runner.send({ type: 'choose', role: 'gladiator', kit: 'brawler' });
    assert.deepEqual(room.match.player(id), { id, name: 'Runner', role: 'gladiator', kit: 'brawler' }, 'the same player, now a hunter');
    assert.equal(runner.messages.at(-1).type, 'lobby');
    // Shown in their new role in the waiting area (#236), never from the match place itself before the start.
    assert.ok(!runner.messages.some(m => m.type === 'ready'));
    h.wake(50);
    assert.ok(runner.messages.findLast(m => m.type === 'state').state.players.some(p => p.id === id && p.role === 'gladiator' && p.kit === 'brawler'), 'shown in the new role');
    assert.deepEqual(owner.messages.findLast(m => m.type === 'lobby').players.find(p => p.id === id), { id, name: 'Runner', role: 'gladiator', kit: 'brawler' });
    const players = room.game.players;
    assert.equal(new Set(players.map(p => p.id)).size, players.length, 'identifiers stay unique');
    // The contestant place they left is its roster bot again, where it stood.
    const place = ({ id, name, role, kit, bot, x, y }) => ({ id, name, role, kit, bot, x, y });
    const left = players.filter(p => p.role === 'contestant')[1], bot = fresh.filter(p => p.role === 'contestant')[1];
    assert.deepEqual(place(left), place(bot));

    runner.send({ type: 'choose', role: 'gladiator', kit: 'frost' });
    assert.equal(room.match.player(id).kit, 'frost', 'a kit changes in place');
    runner.send({ type: 'choose', role: 'gladiator', kit: 'no-such-kit' });
    assert.equal(room.match.player(id).kit, 'frost', 'a kit the content lacks is ignored');
    runner.send({ type: 'choose', role: 'gladiator' });
    assert.equal(room.match.player(id).kit, 'frost', 'an omitted kit keeps the current kit');
    runner.send({ type: 'choose', role: 'spectator' });
    assert.equal(runner.messages.at(-1).ok, false);
    assert.equal(room.match.player(id).role, 'gladiator');

    owner.send({ type: 'start' });
    const commands = h.writers.get(room.id).frames[0].commands;
    assert.deepEqual(commands.filter(c => c.type === 'choose'), [
      { type: 'choose', id, role: 'gladiator', kit: 'brawler' },
      { type: 'choose', id, role: 'gladiator', kit: 'frost' },
      { type: 'choose', id, role: 'gladiator', kit: 'frost' },
      { type: 'choose', id, role: 'gladiator', kit: 'frost' }
    ]);
    runner.send({ type: 'choose', role: 'contestant' });
    assert.equal(room.match.player(id).role, 'gladiator', 'no change once the match has started');
  } finally { await h.service.close(); }
});

for (const type of ['join', 'match']) {
  test(`${type} and choose record the roles and kits admitted by pinned content`, async () => {
    const content = structuredClone(defaultContent());
    delete content.kits.frost;
    // Distinguish the destination bot's kit from both the join default and the player's previous kit.
    content.roster.gladiators[0].kit = 'brawler';
    content.roster.gladiators[1].kit = 'pyromaniac';
    const h = roomHarness({ fixtureMap: roomPolicyMap, content: () => content });
    try {
      const privateRoom = type === 'join' ? await h.created(9) : null;
      const requests = [
        [{}, 'warden'], // a contestant has no kit, so this placeholder need not be one the content carries
        [{ kit: 'hook' }, 'hook'],
        [{ kit: 'no-such-kit' }, 'warden'],
        [{ kit: 'frost' }, 'warden']
      ];
      const peers = requests.map(([options], index) => {
        const peer = h.peer();
        const target = privateRoom ? { room: privateRoom.id } : {};
        if (privateRoom && index === 0) target.ownerKey = privateRoom.ownerKey;
        peer.send({ type, ...target, role: 'contestant', name: `Runner${index}`, ...options });
        return peer;
      });
      const room = peers[0].session.room;
      await room.ready;
      const expected = peers.map((peer, index) => {
        assert.equal(peer.session.room, room);
        const player = { id: peer.session.playerId, name: `Runner${index}`, role: 'contestant', kit: requests[index][1] };
        assert.deepEqual(room.match.player(player.id), player);
        return { type: 'join', ...player };
      });

      const actor = peers[1], id = actor.session.playerId;
      for (const [role, options, kit] of [
        ['gladiator', { kit: 'no-such-kit' }, 'brawler'],
        ['gladiator', { kit: 'hook' }, 'hook'],
        ['gladiator', { kit: 'frost' }, 'hook'],
        ['contestant', {}, 'warden']
      ]) {
        actor.send({ type: 'choose', role, ...options });
        assert.deepEqual(room.match.player(id), { id, name: 'Runner1', role, kit });
        expected.push({ type: 'choose', id, role, kit });
      }
      if (privateRoom) peers[0].send({ type: 'start' });
      else h.wake(0, MATCHMAKING_COUNTDOWN_MS);
      assert.deepEqual(h.writers.get(room.id).frames[0].commands, [...expected, { type: 'start' }]);
    } finally { await h.service.close(); }
  });
}

test('a private match already under way admits only the role asked for', async () => {
  const h = roomHarness({ fixtureMap: roomPolicyMap });
  try {
    const { room } = await h.live();
    for (let i = 0; i < 3; i++) h.joined(room, { role: 'gladiator' });
    const late = h.joined(room, { role: 'gladiator' });
    assert.match(late.messages[0].message, /No gladiator places/);
    assert.equal(late.session.playerId, null);
  } finally { await h.service.close(); }
});

test('matchmaking balances occupied fractions against three hunter places and fills every slot', async () => {
  const h = roomHarness({ fixtureMap: roomPolicyMap });
  try {
    const match = role => { const p = h.peer(); p.send({ type: 'match', role }); return p; };
    const first = match('gladiator'), room = first.session.room;
    await room.ready;
    // 6/15 contestants is above 1/3 hunters, but below the obsolete 1/2 fraction.
    for (let i = 0; i < 6; i++) match('contestant');
    const balanced = match('any');
    assert.equal(room.match.player(balanced.session.playerId).role, 'gladiator');
    const third = match('gladiator');
    assert.equal(room.match.player(third.session.playerId).role, 'gladiator');
    const fallback = match('gladiator');
    assert.equal(room.match.player(fallback.session.playerId).role, 'contestant');
    for (let i = 0; i < 8; i++) assert.equal(match('any').session.room, room);
    assert.equal(room.match.roster().length, 18);
    assert.notEqual(match('any').session.room, room, 'a full room cannot admit another player');
  } finally { await h.service.close(); }
});

test('match boundary preserves simulation output and returns detached commands, identities and maps', async () => {
  const match = await createMatch(9, undefined, generatedMap(9));
  try {
    const actor = match.join('human', 'contestant', 'pyromaniac', 'Runner');
    actor.name = 'Changed';
    match.start();
    const accepted = match.acceptInput('human', { seq: 1, tick: 1, x: 1, interact: true, hp: 999 });
    assert.equal(accepted.interact, true); assert.equal(accepted.hp, undefined);
    match.advance();
    assert.equal(match.snapshot().players.find(p => p.id === 'human').lastSeq, 1);
    const map = match.map(); map.items.length = 0;
    const frame = match.snapshot(); frame.players[0].hp = 0;
    assert.ok(match.map().items.length); assert.equal(match.snapshot().players[0].hp, 100);
    assert.equal(match.player('human').name, 'Runner');
  } finally { match.dispose(); }
});

test('fake clock preserves debt, catch-up cap, every recorded tick and newest-only delivery', async () => {
  const h = roomHarness({ fixtureMap: roomPolicyMap }), { owner, writer, room } = await h.live(); owner.messages.length = 0;
  h.wake(25); assert.equal(room.match.tick, 0);
  h.wake(25); assert.equal(room.match.tick, 1);
  h.wake(450); assert.equal(room.match.tick, 6);
  assert.deepEqual(writer.frames.map(f => f.state.tick), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(owner.messages.filter(m => m.type === 'state').map(m => m.state.tick), [1, 6]);
  writer.blocked = true;
  h.wake(200);
  assert.equal(room.match.tick, 10, 'storage pressure cannot pause simulation');
  assert.equal(owner.messages.find(m => m.type === 'replay-status')?.status, 'partial');
  writer.blocked = false;
  h.wake(0); assert.equal(room.match.tick, 10);
  assert.equal(room.debt, 0); await h.service.close();
});

test('room command recording owns each sanitized input independently of later ticks', async () => {
  const h = roomHarness({ fixtureMap: roomPolicyMap }), { owner, writer } = await h.live();
  owner.send({ type: 'input', seq: 1, interact: true, moveSlot: { from: 0, to: 5 }, hp: 999 });
  owner.send({ type: 'input', seq: 2, x: 1 }); h.wake(100);
  const inputs = writer.frames.slice(-2).flatMap(f => f.commands).filter(c => c.type === 'command');
  // Each committed tick records the sanitized input it spent, with the fields from its own client message.
  assert.equal(inputs.length, 2); assert.equal(inputs[0].input.interact, true);
  assert.deepEqual(inputs[0].input.moveSlot, [0, 5]);
  assert.equal(inputs[1].input.moveSlot, undefined); assert.equal(inputs[1].input.interact, undefined);
  assert.equal(inputs[0].input.hp, undefined, 'fields a client may not set are dropped');
  // Two ticks spend and acknowledge both inputs in order.
  assert.equal(writer.frames.at(-1).state.players.find(p => p.id === owner.session.playerId).lastSeq, 2);
  await h.service.close();
});

test('inventory gesture commands preserve source items in authoritative frames and recordings', async () => {
  const h = roomHarness({ fixtureMap: roomPolicyMap }), room = await h.room(), owner = h.joined(room, { ownerKey: room.ownerKey });
  const writer = h.writers.get(room.id);
  try {
    const game = room.game, player = game.players.find(p => p.id === owner.session.playerId);
    for (const actor of game.players) { actor.bot = false; actor.input = {}; }
    game.items = []; game.traps = [];
    const weapon = { kind: 'weapon', weaponType: 'rifle', ammo: 7 };
    const cell = { kind: 'cell', charge: 71 };
    ensureItemIdentity(game, cell); ensureItemIdentity(game, weapon);
    player.inventory = [cell, null, null, weapon, null]; player.selectedSlot = 0;
    owner.send({ type: 'start' });

    const current = () => room.match.snapshot().players.find(p => p.id === player.id);
    owner.send({ type: 'input', seq: 1, moveSlot: { from: 3, to: 0 } }); h.wake(50);
    assert.equal(current().inventory[0].weaponType, weapon.weaponType); assert.equal(current().inventory[3].charge, cell.charge);
    assert.equal(current().selectedSlot, 3, 'selection follows the swapped cell');

    owner.send({ type: 'input', seq: 3, slot: 0, drop: true }); h.wake(50);
    assert.equal(current().inventory[0], null); assert.equal(current().inventory[3].charge, cell.charge);
    assert.equal(current().selectedSlot, 3, 'dropping a drag source keeps the selected slot');
    const dropped = room.match.snapshot().items.find(item => item.droppedBy === player.id);
    assert.equal(dropped.weaponType, 'rifle'); assert.equal(dropped.ammo, 7);
    const recorded = writer.frames.at(-1);
    assert.deepEqual(recorded.state.items.find(item => item.id === dropped.id), dropped);
    const command = recorded.commands.find(c => c.seq === 3);
    assert.equal(command.input.slot, undefined); assert.deepEqual(command.input.drop, { kind: 'slot', slot: 0 });
    assert.equal(command.input.moveSlot, undefined);
    const delivered = owner.messages.filter(m => m.type === 'state').at(-1).state;
    // Delivered as carried, less the instance identity no client reads (#1131 stage 3).
    const unidentified = item => item && (({ instanceId, lineageId, ...rest }) => rest)(item);
    assert.deepEqual(delivered.players.find(p => p.id === player.id).inventory, current().inventory.map(unidentified));

    h.wake(50);
    assert.equal(room.match.snapshot().items.filter(item => item.droppedBy === player.id).length, 1, 'drop is consumed once');
    assert.equal(current().inventory[3].charge, cell.charge);
  } finally { await h.service.close(); }
});

test('fake sessions retain owner checks, spectator delay and safe live-session replacement', async () => {
  const h = roomHarness({ fixtureMap: roomPolicyMap }), { room, owner } = await h.live();
  const denied = h.joined(room, { mode: 'spectator' }); assert.match(denied.messages[0].message, /owner key/);
  const eye = h.joined(room, { mode: 'spectator', ownerKey: room.ownerKey });
  assert.equal(eye.messages[0].state.tick, 0); assert.equal(eye.session.playerId, null);
  for (let i = 0; i < 70; i++) h.wake(50);
  assert.equal(eye.messages.at(-1).state.tick, 10);
  const welcome = owner.messages.find(m => m.type === 'welcome');
  const resumed = h.joined(room, { ownerKey: room.ownerKey, resumeKey: welcome.resumeKey });
  assert.equal(resumed.session.playerId, owner.session.playerId); assert.equal(owner.session.room, null);
  assert.deepEqual(owner.closes, [[1000, 'Session resumed']]);
  assert.notEqual(resumed.messages[0].resumeKey, welcome.resumeKey);
  assert.ok(room.match.roster().some(p => p.id === resumed.session.playerId));
  await h.service.close();
});

test('a roster is sent once per revision, and each state names the one it was projected against', async () => {
  const h = roomHarness({ fixtureMap: roomPolicyMap }), made = await h.room();
  // Each peer's raw messages in order: [type, revision] for whatever delivers a roster, and for each state (#1131).
  const ROSTERS = ['welcome', 'ready', 'seats'];
  const trail = p => p.rawMessages.filter(m => ROSTERS.includes(m.type) || m.type === 'state')
    .map(m => [m.type, m.type === 'seats' ? m.revision : m.type === 'state' ? m.state.rosterRevision : m.rosterRevision]);
  const rosters = p => trail(p).filter(([type]) => ROSTERS.includes(type));
  // Every state names the revision of the last roster delivered before it (the harness's normalizer refuses otherwise).
  const consistent = p => { let held; for (const [type, revision] of trail(p)) if (type !== 'state') held = revision; else assert.equal(revision, held); };
  try {
    const owner = h.joined(made, { ownerKey: made.ownerKey });
    for (let i = 0; i < 5; i++) h.wake(50);
    assert.deepEqual(rosters(owner).map(([type]) => type), ['welcome'], 'the welcome names the yard roster, and no tick repeats it');
    h.joined(made, { role: 'gladiator' }); for (let i = 0; i < 3; i++) h.wake(50);
    const joined = rosters(owner);
    assert.deepEqual(joined.map(([type]) => type), ['welcome', 'seats']); assert.notEqual(joined[1][1], joined[0][1], 'a join revises the roster');
    owner.send({ type: 'start' }); for (let i = 0; i < 5; i++) h.wake(50);
    const [readyType, match] = rosters(owner).at(-1);
    assert.equal(readyType, 'ready', 'the start\'s ready delivers the match roster, so no seats follows it');
    assert.ok(!joined.some(([, revision]) => revision === match), 'the match roster is a revision of its own');
    const spectator = h.joined(made, { mode: 'spectator', ownerKey: made.ownerKey });
    h.joined(made, { role: 'contestant', name: 'Late' }); for (let i = 0; i < 5; i++) h.wake(50);
    // The delayed view is still before the late join: it names the revision its captured frame had.
    const late = rosters(owner).at(-1)[1];
    assert.notEqual(late, match, 'the late join revises the live roster');
    assert.deepEqual([...new Set(trail(spectator).filter(([type]) => type === 'state').map(([, revision]) => revision))], [match]);
    for (const p of [owner, spectator]) consistent(p);
  } finally { await h.service.close(); }
});
