import test from 'node:test';
import assert from 'node:assert/strict';
import { disposePhysics, stateOf } from '../shared/simulation.ts';
import { startGame, stepGame } from '../shared/simulation/tick.ts';
import { contentById } from '../shared/simulation/content.ts';
import { arena, openField } from './helpers/arena.js';
import { everywhere, now, stagePhysics } from './helpers/scenario.js';
import { identifyItems } from './helpers/item-identity.js';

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
