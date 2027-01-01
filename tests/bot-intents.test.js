import test from 'node:test';
import assert from 'node:assert/strict';
import { disposePhysics, stateOf } from '../shared/simulation.ts';
import { startGame, stepGame } from '../shared/simulation/tick.ts';
import { contentById, defaultContent } from '../shared/simulation/content.ts';
import { arena, openField } from './helpers/arena.js';
import { everywhere, now, stagePhysics } from './helpers/scenario.js';
import { identifyItems } from './helpers/item-identity.js';

test('a remembered key stays the goal while the path around a wall leaves pickup search range', async t => {
  const key = { id: 'key', kind: 'access', x: 450, y: 400 };
  const { map } = arena({ cols: 12, rows: 8, cellSize: 100, items: [key], exit: { x: 270, y: 400 },
    obstacles: [{ id: 'wall', x: 330, y: 150, w: 25, h: 570 }] });
  const { s, players: [bot] } = await stagePhysics(map, {
    content: defaultContent(), actors: [{ role: 'contestant', x: 510, y: 150, knows: 'everything' }],
  });
  t.after(() => disposePhysics(s));
  const { match, room } = startGame(s);
  stepGame(s);
  assert.equal(match.memory(bot.id).items.length, 1);
  assert.ok(room.teleport(bot.id, [250, 400]));
  let outside = false;
  for (let i = 0; i < 110 && !now(s, bot).keys; i++) {
    stepGame(s);
    const trace = match.botTraces()[0];
    if (trace.goalKind === 'lootItem' && Math.hypot(trace.pos.x - key.x, trace.pos.y - key.y) > 240) outside = true;
  }
  assert.ok(outside, 'the planned detour leaves the original 240-unit retention radius');
  assert.equal(now(s, bot).keys, 1, 'the contestant finishes the detour instead of looping back to the exit');
});

test('a contestant passes the outside of a crowd wider than the local graph sample', async t => {
  const { map } = arena({ cols: 8, rows: 8, cellSize: 100, exit: { x: 750, y: 700 },
    items: [{ id: 'goal', kind: 'cell', x: 500, y: 400, charge: 0 }] });
  const crowd = Array.from({ length: 15 }, (_, i) => ({
    role: 'contestant', bot: false, x: 300 + Math.floor(i / 5) * 30, y: 340 + (i % 5) * 30,
  }));
  const { s, players: [bot] } = await stagePhysics(map, {
    content: defaultContent(), actors: [{ role: 'contestant', x: 150, y: 400 }, ...crowd],
  });
  t.after(() => disposePhysics(s));
  startGame(s);
  let offset = 0;
  for (let i = 0; i < 90 && !now(s, bot).inventory.some(item => item?.kind === 'cell'); i++) {
    stepGame(s);
    offset = Math.max(offset, Math.abs(now(s, bot).y - 400));
  }
  assert.ok(offset > 70, 'the route went around the five-person column');
  assert.ok(now(s, bot).inventory.some(item => item?.kind === 'cell'));
});

test('a column can spread out at a shared charger without repeatedly backing up', async t => {
  const { map } = arena({ cols: 20, rows: 8, cellSize: 100, exit: { x: 1800, y: 400 },
    chargers: [{ id: 'charger', x: 1450, y: 400 }], obstacles: [
      { id: 'top', x: 0, y: 0, w: 2000, h: 310 }, { id: 'bottom', x: 0, y: 490, w: 2000, h: 310 },
    ] });
  const actors = Array.from({ length: 12 }, (_, i) => ({
    role: 'contestant', x: 600 - (i % 3) * 35, y: 352 + Math.floor(i / 3) * 32,
  }));
  const { s, players } = await stagePhysics(map, { actors, content: { ...defaultContent(), exitSlots: actors.length } });
  t.after(() => disposePhysics(s));
  for (const [i, player] of players.entries()) {
    player.inventory[0] = { kind: 'cell', charge: 0, instanceId: `cell-${i}`, lineageId: `cell-${i}` };
  }
  identifyItems(s);
  startGame(s);
  const approach = players.map(({ x }) => ({ x, arrived: false, backing: false, retreats: 0 }));
  for (let i = 0; i < 300 && approach.some(p => !p.arrived); i++) {
    stepGame(s);
    for (const [index, player] of stateOf(s).players.entries()) {
      const track = approach[index];
      if (track.arrived) continue;
      track.arrived = !!player.channel;
      // Count a sustained retreat once and ignore sub-unit contact jitter.
      const dx = player.x - track.x;
      if (dx < -1 && !track.backing) track.retreats++;
      if (Math.abs(dx) > 1) track.backing = dx < 0;
      track.x = player.x;
    }
  }
  assert.ok(approach.every(p => p.arrived), 'all twelve runners started charging');
  assert.ok(approach.every(p => p.retreats <= 2), JSON.stringify(approach));
});

for (const kind of ['turret', 'flame', 'mine']) {
  test(`a contestant skirts a visible ${kind} on the way to a battery`, async t => {
    const { map } = arena({ cols: 10, rows: 8, cellSize: 100, exit: { x: 950, y: 700 },
      items: [{ id: 'goal', kind: 'cell', x: 650, y: 400, charge: 0 }],
      traps: [{ id: 'trap', kind, x: 400, y: 400, homeX: 400, homeY: 400, heading: Math.PI, cooldown: 0, offset: 0 }] });
    const { s, players: [bot] } = await stagePhysics(map, {
      content: defaultContent(), actors: [{ role: 'contestant', x: 200, y: 400 }],
    });
    t.after(() => disposePhysics(s));
    const { match } = startGame(s);
    let avoided = false;
    for (let i = 0; i < 100 && !now(s, bot).inventory.some(item => item?.kind === 'cell'); i++) {
      stepGame(s);
      const trace = match.botTraces()[0];
      avoided ||= trace.flee && trace.goalKind === 'battery';
      if (kind === 'mine') assert.ok(!stateOf(s).traps[0].warning, 'the runner avoids the trigger');
    }
    assert.ok(avoided);
    assert.equal(now(s, bot).hp, bot.maxHp);
    assert.ok(now(s, bot).inventory.some(item => item?.kind === 'cell'));
  });
}

for (const hp of [100, 12]) {
  test(`a ${hp} HP contestant weighs incoming turret shots against finishing a charge`, async t => {
    const { map } = arena({ cols: 10, rows: 8, cellSize: 100, exit: { x: 880, y: 675 },
      chargers: [{ id: 'charger', x: 300, y: 400 }],
      traps: [{ id: 'gun', kind: 'turret', x: 600, y: 400, homeX: 600, homeY: 400, heading: Math.PI, cooldown: 0, offset: 0 }] });
    const { s, players: [bot] } = await stagePhysics(map, {
      content: defaultContent(), actors: [{ role: 'contestant', x: 300, y: 400 }],
    });
    t.after(() => disposePhysics(s));
    bot.inventory[0] = { kind: 'cell', charge: 0, instanceId: 'cell', lineageId: 'cell' };
    bot.hp = hp;
    identifyItems(s);
    const { match } = startGame(s);
    let dodged = false;
    for (let i = 0; i < 80 && !now(s, bot).inventory[0]?.charge; i++) {
      stepGame(s);
      dodged ||= match.botTraces()[0]?.flee;
    }
    const runner = now(s, bot);
    if (hp === 100) {
      assert.equal(runner.inventory[0]?.charge, 1);
      assert.ok(runner.hp > 0);
    } else {
      assert.ok(dodged, 'abandon a lethal hold to sidestep the shot');
      assert.equal(runner.hp, hp);
    }
  });
}

for (const role of ['contestant', 'gladiator']) {
  test(`a ${role} escapes an advancing hazard through a gate around a building`, async t => {
    const { map } = arena({ cols: 12, rows: 5,
      exit: { x: 2200, y: 800 },
      buildings: [{ id: 'building', x: 280, y: 0, w: 40, h: 384 }],
      obstacles: [{ id: 'upper', buildingId: 'building', x: 280, y: 0, w: 40, h: 384 },
        { id: 'lower', x: 280, y: 448, w: 40, h: 512 }],
      gates: [{ id: 'escape-door', x: 300, y: 416, w: 40, h: 64, open: false, locked: false, kind: 'door' }],
    });
    const content = { ...contentById('content-26'), durationTicks: 3000, durationTicksBySize: undefined,
      hazardGraceTicks: 0, hazardCloseLeadTicks: 0 };
    const knows = { surveyed: everywhere(map), gates: new Map([['escape-door', { open: false, locked: false }]]) };
    const { s, players: [bot] } = await stagePhysics(map, { content, actors: [
      { role, x: 1500, y: 96, ...(role === 'contestant' ? { knows } : {}) },
      { role: 'contestant', bot: false, x: 2200, y: 850 },
    ] });
    t.after(() => disposePhysics(s));
    for (const player of s.players) {
      player.hp = 10000;
      player.maxHp = 10000;
    }
    const { match, room } = startGame(s);
    for (let i = 0; i < 500 && stateOf(s).hazardX < 200; i++) stepGame(s);
    assert.ok(stateOf(s).hazardX >= 200);
    assert.ok(room.teleport(bot.id, [96, 96]));
    stepGame(s);
    const actor = match.ids.actorOfPlayer.get(bot.id);
    let escaped = false, routedAround = false, first;
    for (let i = 0; i < 220; i++) {
      const result = stepGame(s);
      const command = result?.inbound.find(row => row.kind === 'command' && row.command.actor === actor)?.command;
      assert.ok(command, JSON.stringify({ tick: s.tick, phase: s.phase, bot: now(s, bot), traces: match.botTraces() }));
      const trace = match.botTraces().find(trace => trace.actor === actor);
      first ??= trace;
      routedAround ||= trace.route.some(point => point.y >= 384);
      if (trace.goalKind === 'hazardEscape') {
        assert.equal(command.input.attack, false);
        assert.equal(command.input.utilitySlot, null);
        assert.equal(command.input.recover, false);
      }
      if (now(s, bot).x > stateOf(s).hazardX + 400) { escaped = true; break; }
    }
    assert.equal(first.goalKind, 'hazardEscape', JSON.stringify(first));
    assert.ok(routedAround, 'the route goes around the building to the gate');
    assert.ok(stateOf(s).gates[0].open, JSON.stringify({ first, at: now(s, bot), gates: stateOf(s).gates, trace: match.botTraces() }));
    assert.ok(escaped, JSON.stringify({ at: now(s, bot), hazard: stateOf(s).hazardX, trace: match.botTraces() }));
  });
}

// A bot's intent is a committed command (27.3 "Core bot intent"): the core plans it from the last completed tick and
// the tick applies it, so what an intent holds is read from the command row the tick took.

function stepBot(s, actor) {
  const rows = stepGame(s).inbound.filter(row => row.kind === 'command' && row.command.actor === actor);
  assert.deepEqual(rows.map(row => row.command.source), ['bot']);
  return rows[0].command;
}

test('a bot discards the med stack for a cell while switching between loaded guns', async t => {
  const { map } = arena({ cols: 4, rows: 3, items: [{ id: 'wanted-cell', kind: 'cell', x: 400, y: 200, charge: 0 }] });
  const { s, players: [bot] } = await stagePhysics(map, { actors: [{ role: 'contestant', x: 200, y: 200 }, { role: 'contestant', bot: false, x: 700, y: 500 }] });
  t.after(() => disposePhysics(s));
  const held = (n, item) => ({ ...item, instanceId: `held-${n}`, lineageId: `held-${n}` });
  bot.inventory = [
    held(0, { kind: 'weapon', weaponType: 'pistol', ammo: 4 }),
    held(1, { kind: 'med', count: 2 }),
    held(2, { kind: 'weapon', weaponType: 'rifle', ammo: 1 }),
    held(3, { kind: 'weapon', weaponType: 'shotgun', ammo: 1 }),
    null,
  ];
  bot.shield = 75;
  bot.hp = 100;
  bot.selectedSlot = 2;
  identifyItems(s);
  const { match } = startGame(s), actor = match.ids.actorOfPlayer.get(bot.id);
  // The cell is seen from the first tick, so the bot sets out for it and its first command already discards slot 1.
  const { input, seq } = stepBot(s, actor);
  assert.equal(seq, 0);
  assert.deepEqual(input.drop, { kind: 'slot', slot: 1 });
  assert.equal(input.slot, 0);
  const player = now(s, bot);
  assert.equal(player.selectedSlot, 0);
  assert.equal(player.inventory[1], null);
  assert.equal(player.inventory[2].weaponType, 'rifle');
  assert.ok(input.movement[0] > 0.9, 'toward the cell');
  assert.equal(stepBot(s, actor).input.slot, null, 'already holding the preferred gun');
});

test('a bot keeps its last ordinary slot open while pursuing a battery', async t => {
  const { map } = arena({ cols: 4, rows: 3, items: [
    { id: 'wanted-cell', kind: 'cell', x: 400, y: 200, charge: 0 },
    { id: 'near-rifle', kind: 'weapon', weaponType: 'rifle', x: 210, y: 325, ammo: 10 },
  ] });
  const { s, players: [bot] } = await stagePhysics(map, {
    content: { ...contentById('content-13'), discovery: false },
    actors: [{ role: 'contestant', x: 200, y: 200 }],
  });
  t.after(() => disposePhysics(s));
  for (let i = 0; i < 4; i++) {
    bot.inventory[i] = { kind: 'weapon', weaponType: 'pistol', ammo: 5, instanceId: `held-${i}` };
  }
  identifyItems(s);
  const { match } = startGame(s), actor = match.ids.actorOfPlayer.get(bot.id);
  assert.deepEqual(stepBot(s, actor).input.drop, { kind: 'slot', slot: 3 });
  const next = stepBot(s, actor).input;
  assert.ok(next.movement[0] > 0.9, 'continues east to the battery, past the closer rifle to the south');
  assert.ok(Math.abs(next.movement[1]) < 0.1);
});

test('an injured bot requests its medkit through the slot change and uses it on the next tick', async t => {
  const { map } = arena({ cols: 4, rows: 3 });
  const { s, players: [bot] } = await stagePhysics(map, {
    content: contentById('content-7'),
    actors: [{ role: 'contestant', x: 200, y: 200 }],
  });
  t.after(() => disposePhysics(s));
  bot.hp = 40;
  bot.inventory[1] = { kind: 'med', count: 2, instanceId: 'held-med', lineageId: 'held-med' };
  identifyItems(s);
  const { match } = startGame(s);
  const actor = match.ids.actorOfPlayer.get(bot.id);
  const { input } = stepBot(s, actor);
  assert.deepEqual([input.slot, input.utilitySlot], [1, 1]);
  assert.equal(now(s, bot).hp, 40, 'the slot change spends the weapon action');
  const next = stepBot(s, actor).input;
  assert.deepEqual([next.slot, next.utilitySlot, next.attack], [null, 1, false]);
  assert.ok(now(s, bot).hp > 40);
  assert.equal(now(s, bot).inventory[1].count, 1);
});

test('a hunting gladiator nominates the distant station only under selectable transit', async t => {
  for (const transit of ['selectable', undefined]) {
    const stations = [500, 700, 2000].map((x, i) => ({ id: `st${i}`, nodeId: `n${i}`, x, y: 576 }));
    const { map } = openField(5600, { stations });
    const { s, players: [bot] } = await stagePhysics(map, {
      content: { ...contentById('content-10'), hunting: 'front', transit },
      actors: [{ role: 'gladiator', x: 500, y: 576 }, { role: 'contestant', bot: false, x: 5400, y: 150 }],
    });
    t.after(() => disposePhysics(s));
    const { match } = startGame(s);
    const { input } = stepBot(s, match.ids.actorOfPlayer.get(bot.id));
    const destination = match.ids.transitIndex.get('st2');
    assert.ok(Number.isInteger(destination));
    assert.equal(input.transit, transit === 'selectable' ? destination : null);
    if (transit === 'selectable') assert.equal(now(s, bot).x, 2000);
    else assert.notEqual(now(s, bot).x, 2000, 'no direct trip to the distant station without a nomination');
  }
});
