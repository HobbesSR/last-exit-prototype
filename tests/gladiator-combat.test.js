import test from 'node:test';
import assert from 'node:assert/strict';
import { disposePhysics, playerView, setInput, snapshot, step } from '../shared/simulation.ts';
import { contentById, defaultContent } from '../shared/simulation/content.ts';
import { startGame } from '../shared/simulation/tick.ts';
import { HZ } from '../shared/simulation/rules.ts';
import { openField } from './helpers/arena.js';
import { nextSeq, now, stagePhysics } from './helpers/scenario.js';

async function scene(kit, distance = 100, content = contentById('content-gladiators-1')) {
  const { map } = openField(2200);
  const { s, players: [hunter, hit, miss] } = await stagePhysics(map, {
    content,
    actors: [
      { role: 'gladiator', kit, bot: false, x: 500, y: 576 },
      { role: 'contestant', bot: false, x: 500 + distance, y: 576 },
      { role: 'contestant', bot: false, x: 500, y: 800 },
    ],
  });
  const send = (input = {}) => { setInput(s, hunter.id, { seq: nextSeq(s, hunter), ...input }); step(s); };
  return { s, hunter, hit, miss, send };
}

for (const kit of ['pyromaniac', 'frost', 'hook', 'brawler']) {
  test(`${kit} attack hits the aimed contestant and misses one outside its arc`, async () => {
    const { s, hunter, hit, miss, send } = await scene(kit, kit === 'brawler' ? 70 : 100);
    try {
      send({ attack: true, aim: 0 });
      if (kit === 'brawler') send({ aim: 0 });
      assert.ok(now(s, hit).hp < hit.maxHp, 'aimed target takes damage');
      assert.equal(now(s, miss).hp, miss.maxHp, 'off-axis target is unharmed');
      if (kit === 'frost') {
        assert.ok(now(s, hit).frost > 0);
        const before = now(s, hit).hp;
        send({ skill: true, aim: 0 });
        assert.ok(now(s, hit).hp < before);
        assert.equal(now(s, hit).frost ?? 0, 0);
      }
      if (kit === 'pyromaniac') {
        assert.ok(now(s, hunter).build.heat > 0);
        assert.equal(now(s, hit).maxHp, now(s, hit).hp, 'unshielded burn is permanent');
        const hp = now(s, hit).hp;
        for (let i = 0; i < 6; i++) send({ aim: Math.PI, attack: true });
        assert.equal(now(s, hit).hp, hp, 'the old cone leaves no burning ground');
      }
    } finally { disposePhysics(s); }
  });
}

test('windows pass a flame sweep but stop piston gloves, as does a movable crate', async t => {
  const { map } = openField(2200, {
    obstacles: [{ id: 'glass', kind: 'window', x: 533, y: 460, w: 6, h: 140 }],
    physicsProps: [{ id: 'box', profile: 'crate', x: 500, y: 736 }],
  });
  const { s, players: [jab, jet, smash, glass, flame, box] } = await stagePhysics(map, {
    content: contentById('content-gladiators-1'),
    actors: [
      { role: 'gladiator', kit: 'brawler', bot: false, x: 500, y: 500 },
      { role: 'gladiator', kit: 'pyromaniac', bot: false, x: 500, y: 575 },
      { role: 'gladiator', kit: 'brawler', bot: false, x: 500, y: 700 },
      { role: 'contestant', bot: false, x: 572, y: 500 },
      { role: 'contestant', bot: false, x: 572, y: 575 },
      { role: 'contestant', bot: false, x: 500, y: 772 },
    ],
  });
  t.after(() => disposePhysics(s));
  for (const attack of [true, false]) {
    for (const p of [jab, jet, smash]) {
      setInput(s, p.id, { seq: nextSeq(s, p), attack, aim: p === smash ? Math.PI / 2 : 0 });
    }
    step(s);
  }
  assert.ok(now(s, flame).hp < 100);
  assert.equal(now(s, glass).hp, 100, 'hands stop at the window');
  assert.equal(now(s, box).hp, 100, 'hands stop at a solid prop');
});

test('a delayed punch checks eligibility in history and settles on the nearest eligible runner now', async t => {
  const { map } = openField(2200);
  const { s, players: [hunter, near, far, outside] } = await stagePhysics(map, {
    content: contentById('content-gladiators-1'),
    actors: [
      { role: 'gladiator', kit: 'brawler', bot: false, x: 500, y: 576 },
      { role: 'contestant', bot: false, x: 550, y: 556 },
      { role: 'contestant', bot: false, x: 565, y: 596 },
      { role: 'contestant', bot: false, x: 900, y: 556 },
    ],
  });
  t.after(() => disposePhysics(s));
  const { room } = startGame(s);
  assert.ok(room.roundTrip(hunter.id, 2000 / HZ));
  for (let i = 0; i < 10; i++) step(s);
  assert.ok(room.teleport(near.id, [750, 556]));
  assert.ok(room.teleport(outside.id, [550, 556]));
  setInput(s, hunter.id, { seq: 1, attack: true, aim: 0 });
  step(s);
  setInput(s, hunter.id, { seq: 2, attack: false, aim: 0 });
  step(s);
  assert.equal(now(s, outside).hp, 100, 'outside the arc when the player aimed');
  assert.equal(now(s, near).hp, 100, 'no longer the nearest eligible target');
  assert.ok(now(s, far).hp < 100);
});

test('pyromaniac overheats and cools after release', async () => {
  const { s, hunter, send } = await scene('pyromaniac', 600);
  try {
    for (let i = 0; i < 50; i++) send({ attack: true, aim: 0 });
    const until = now(s, hunter).build.lockedUntil;
    assert.ok(until > s.tick);
    const heat = now(s, hunter).build.heat;
    send();
    assert.ok(now(s, hunter).build.heat < heat);
    while (s.tick + 1 < until) {
      send({ attack: true });
      assert.equal(now(s, hunter).hunter.firing, false);
    }
    send({ attack: true });
    assert.equal(now(s, hunter).hunter.firing, true);
  } finally { disposePhysics(s); }
});

test('cover stops the flame cone and exposed explosive barrels start their normal fuse', async t => {
  const { map } = openField(2200, {
    obstacles: [{ id: 'wall', x: 620, y: 556, w: 12, h: 40 }],
    physicsProps: [{ id: 'drum', profile: 'explosive-barrel', x: 635, y: 630 }],
  });
  const { s, players: [hunter, behind] } = await stagePhysics(map, {
    content: contentById('content-gladiators-1'),
    actors: [
      { role: 'gladiator', kit: 'pyromaniac', bot: false, x: 500, y: 576 },
      { role: 'contestant', bot: false, x: 670, y: 576 },
    ],
  });
  t.after(() => disposePhysics(s));
  setInput(s, hunter.id, { seq: 1, attack: true, aim: 0 });
  step(s);
  assert.equal(now(s, behind).hp, 100);
  assert.ok(snapshot(s).bodies.find(b => b.owner.profile === 'explosive-barrel').owner.fuse > 0);
});

test('Winch drum rewards a complete pull with a chamber and an early second cast', async t => {
  const { s, hunter, hit, send } = await scene('hook', 250);
  t.after(() => disposePhysics(s));
  send({ ultimate: true });
  send({ skill: true });
  for (let i = 0; i < 50 && now(s, hit).x - now(s, hunter).x > 85; i++) send();
  assert.equal(snapshot(s).tethers.length, 1);
  send({ attack: true });
  assert.equal(now(s, hunter).build.ammo, 1);
  for (let i = 0; i < 20 && snapshot(s).tethers.length; i++) send();
  const g = now(s, hunter);
  assert.ok(now(s, hit).x - g.x <= 55);
  assert.equal(g.build.ammo, 2);
  assert.equal(g.cooldown, s.content.gladiators.winch.reset);
  for (let i = 1; i < g.cooldown; i++) send();
  send({ skill: true });
  assert.equal(now(s, hunter).hunter.skillAt, s.tick);
});

test('a missing trigger sample preserves one Hook shot and a full punch charge', async t => {
  const hook = await scene('hook', 500);
  const brawler = await scene('brawler', 500);
  t.after(() => { disposePhysics(hook.s); disposePhysics(brawler.s); });
  const charge = brawler.s.content.gladiators.punch.chargeTicks;
  for (let i = 0; i < 20; i++) {
    for (const { s, hunter, send } of [hook, brawler]) {
      if (i === 3) step(s);
      else send({ attack: true, aim: 0 });
      assert.equal(now(s, hunter).build.triggerDown, true);
    }
    const glove = now(brawler.s, brawler.hunter).hunter;
    if (i < charge) assert.equal(glove.attackAt, 0);
    if (i === charge) {
      assert.equal(glove.attackAt, brawler.s.tick);
      assert.equal(glove.attackKind, 2, 'automatic heavy at full charge');
    }
  }
  assert.equal(now(hook.s, hook.hunter).build.ammo, 1);
  hook.send();
  hook.send({ attack: true });
  assert.equal(now(hook.s, hook.hunter).build.ammo, 0, 'an explicit release rearms the gun');
});

test('a controller change discards held fire without releasing the old punch', async t => {
  const { s, hunter, send } = await scene('brawler', 70);
  t.after(() => disposePhysics(s));
  send({ attack: true, aim: 0 });
  assert.equal(now(s, hunter).hunter.chargeAt, s.tick);
  const { room } = startGame(s);
  assert.ok(room.seat(hunter.id, 'leave'));
  assert.ok(room.seat(hunter.id, 'join'));
  assert.equal(now(s, hunter).build.triggerDown, false);
  assert.equal(now(s, hunter).hunter.chargeAt, 0);
  step(s);
  send({ attack: false, aim: 0 });
  assert.equal(now(s, hunter).hunter.attackAt, 0);
});

test('brawler ultimate spends a lunge on a fresh attack', async () => {
  const { s, hunter, hit, send } = await scene('brawler', 150);
  try {
    send({ ultimate: true, aim: 0 });
    assert.equal(now(s, hunter).hunter.lunges, 3);
    send({ attack: true, aim: 0 });
    assert.equal(now(s, hunter).hunter.lunges, 2);
    for (let i = 0; i < 7; i++) send({ aim: 0 });
    assert.ok(now(s, hit).hp < hit.maxHp);
  } finally { disposePhysics(s); }
});

test('two ice hunters see and spend their own marks while the runner feels only the strongest slow', async t => {
  const { map } = openField(4200);
  const { s, players: [a, b, runner] } = await stagePhysics(map, {
    content: contentById('content-gladiators-1'),
    actors: [
      { role: 'gladiator', kit: 'frost', bot: false, x: 500, y: 576 },
      { role: 'gladiator', kit: 'frost', bot: false, x: 720, y: 400 },
      { role: 'contestant', bot: false, x: 720, y: 576 },
    ],
  });
  t.after(() => disposePhysics(s));
  const give = (p, input) => setInput(s, p.id, { seq: nextSeq(s, p), ...input });
  const marks = p => playerView(s, p.id).self.build.frosted;
  give(a, { aim: 0, ultimate: true });
  give(b, { aim: Math.PI / 2, attack: true });
  step(s);
  give(b, { attack: false });
  for (let i = 0; i < 12; i++) step(s);
  const slot = s.players.indexOf(runner);
  assert.deepEqual(marks(a), [{ playerIdx: slot, marks: 3 }]);
  assert.deepEqual(marks(b), [{ playerIdx: slot, marks: 1 }]);
  const view = playerView(s, runner.id);
  assert.equal(view.self.frost, 3);
  assert.ok(view.players.every(p => p.build === undefined));
  give(a, { aim: Math.PI, skill: true });
  step(s);
  assert.equal(now(s, runner).frost, 3, 'missing leaves the marks');
  give(b, { aim: Math.PI / 2, skill: true });
  step(s);
  assert.equal(marks(b), undefined);
  assert.equal(now(s, runner).frost, 3);
  while (s.tick < 31) step(s);
  const after = playerView(s, runner.id).players.find(p => p.playerIdx === s.players.indexOf(a)).hunter;
  assert.equal(after.waveX, 0, 'an expired wave no longer exposes its cast position');
  assert.equal(after.ultimateAt, 0);
  assert.equal(after.attackAt, 0);
  while (s.tick < 56) step(s);
  assert.equal(now(s, runner).frost, 2);
  while (s.tick < 82) step(s);
  assert.equal(now(s, runner).frost, undefined);
});

test('frost wave marks targets in its path once and misses targets to the side', async () => {
  const { s, hit, miss, send } = await scene('frost', 300);
  try {
    send({ ultimate: true, aim: 0 });
    for (let i = 0; i < 28; i++) send({ aim: 0 });
    assert.equal(now(s, hit).frost, 3);
    assert.equal(now(s, miss).frost ?? 0, 0);
  } finally { disposePhysics(s); }
});

test('Shatter spends only tick-start frost when Cold front arrives together', async t => {
  for (const marks of [0, 1]) {
    // At 50 units Cold front reaches the runner on its second tick.
    const { s, hit, send } = await scene('frost', 50);
    t.after(() => disposePhysics(s));
    if (marks) send({ attack: true, aim: 0 });
    send({ ultimate: true, aim: 0 });
    const before = now(s, hit);
    assert.equal(before.frost ?? 0, marks);
    send({ skill: true, aim: 0 });
    const after = now(s, hit);
    assert.equal(before.hp - after.hp, s.content.kits.frost.damage + marks * s.content.gladiators.ice.shatter);
    assert.equal(after.frost, 3);
  }
});

test('Frost spray hits exposed runners together, freezes at three and cannot prolong a freeze', async t => {
  const { map } = openField(2200, {
    obstacles: [{ id: 'wall', kind: 'building', x: 629, y: 555, w: 6, h: 9 }],
  });
  const { s, players: [hunter, near, far, hidden] } = await stagePhysics(map, {
    actors: [
      { role: 'gladiator', kit: 'frost', bot: false, x: 500, y: 576 },
      { role: 'contestant', bot: false, x: 630, y: 600 },
      { role: 'contestant', bot: false, x: 730, y: 617 },
      { role: 'contestant', bot: false, x: 730, y: 548 },
    ],
  });
  t.after(() => disposePhysics(s));
  const { attackTicks } = s.content.kits.frost.profile;
  const { ticks } = s.content.gladiators.ice.freeze;
  const spray = () => {
    setInput(s, hunter.id, { seq: nextSeq(s, hunter), attack: true, aim: 0 });
    step(s);
  };
  for (let marks = 1; marks <= 3; marks++) {
    while (s.tick < 1 + (marks - 1) * attackTicks) spray();
    for (const runner of [near, far]) {
      assert.equal(now(s, runner).frost, marks);
      assert.equal(now(s, runner).hp, runner.maxHp - marks * s.content.kits.frost.damage);
    }
    assert.equal(now(s, hidden).frost, undefined);
    assert.equal(now(s, hidden).hp, hidden.maxHp);
    assert.equal(now(s, hunter).hunter.firing, true);
  }
  const thaw = s.tick + ticks + 1;
  assert.equal(playerView(s, near.id).self.frozenUntil, thaw);
  assert.ok(playerView(s, hunter.id).players.every(p => p.frozenUntil === undefined));
  while (s.tick < thaw - 1) {
    setInput(s, near.id, { seq: nextSeq(s, near), y: 1, attack: true });
    spray();
    assert.equal(now(s, near).y, near.y);
    assert.equal(now(s, near).attackCd, 0);
  }
  assert.equal(now(s, near).frost, undefined);
  assert.equal(now(s, near).frozenUntil, undefined);
  setInput(s, near.id, { seq: nextSeq(s, near), y: 1 });
  step(s);
  assert.ok(now(s, near).y > near.y);
});

test('spray and spike share a private tank, including on misses and dry trigger pulls', async t => {
  const content = defaultContent();
  const { s, hunter, hit, send } = await scene('frost', 700, content);
  t.after(() => disposePhysics(s));
  const { capacity, sprayCost, spikeCost, regenPerTick } = content.gladiators.ice.tank;
  const { attackTicks } = content.kits.frost.profile;
  const tank = () => playerView(s, hunter.id).self.build.coolant;
  send({ skill: true, attack: true, aim: Math.PI });
  assert.equal(tank(), capacity - spikeCost, 'spike takes priority and pays once');
  assert.equal(now(s, hunter).cooldown, content.kits.frost.cooldown);
  assert.ok(playerView(s, hit.id).players.every(p => !p.build));
  send({ skill: true });
  assert.equal(tank(), capacity - spikeCost, 'a rejected skill costs nothing');
  while (now(s, hunter).attackCd > 1) send();
  for (let left = capacity - spikeCost; left >= sprayCost; left -= sprayCost) {
    send({ attack: true });
    assert.equal(tank(), left - sprayCost);
    for (let i = 1; i < attackTicks; i++) send({ attack: true });
  }
  assert.equal(tank(), 0);
  send({ attack: true });
  assert.equal(now(s, hunter).hunter.firing, false);
  assert.equal(tank(), regenPerTick);
  while (now(s, hunter).cooldown > 0) send();
  assert.ok(tank() < spikeCost);
  send({ skill: true, aim: 0 });
  assert.equal(now(s, hunter).cooldown, 0, 'too little coolant cannot start the cooldown');
  assert.equal(now(s, hit).hp, hit.maxHp);
  while (tank() < spikeCost) send();
  send({ skill: true, aim: 0 });
  assert.equal(tank(), 0);
  assert.ok(now(s, hit).hp < hit.maxHp);
  for (let i = 0; i < capacity + 10; i++) step(s);
  assert.equal(tank(), capacity);
});

test('Ice spike reaches beyond the spray and shatters only the caster’s frozen target', async t => {
  const content = defaultContent();
  const { s, hunter, hit, send } = await scene('frost', 700, content);
  t.after(() => disposePhysics(s));
  send({ attack: true, aim: 0 });
  assert.equal(now(s, hit).hp, hit.maxHp);
  send({ skill: true, aim: 0 });
  const spike = content.gladiators.ice.freeze;
  assert.equal(now(s, hit).hp, hit.maxHp - spike.spikeDamage);
  assert.equal(now(s, hunter).hunter.reach, spike.spikeRange);
  assert.ok(!snapshot(s).effects.some(e => e.kind === 'shatter'));

  const { map } = openField(2200);
  const { s: game, players: [a, b, runner, side] } = await stagePhysics(map, { actors: [
    { role: 'gladiator', kit: 'frost', bot: false, x: 500, y: 576 },
    { role: 'gladiator', kit: 'frost', bot: false, x: 940, y: 400 },
    { role: 'contestant', bot: false, x: 940, y: 576 },
    { role: 'contestant', bot: false, x: 500, y: 800 },
  ] });
  t.after(() => disposePhysics(game));
  runner.shield = 75;
  const cast = (p, input) => setInput(game, p.id, { seq: nextSeq(game, p), ...input });
  cast(a, { aim: 0, ultimate: true });
  for (let i = 0; i < 22; i++) step(game);
  assert.equal(now(game, runner).frost, 3);
  assert.equal(now(game, side).frost, undefined);
  cast(b, { aim: Math.PI / 2, skill: true });
  step(game);
  assert.equal(now(game, runner).status, 'active');
  assert.ok(now(game, runner).shield > 0, 'the second hunter hits the shield without shattering');
  assert.equal(now(game, runner).frost, 3);
  cast(a, { aim: 0, skill: true });
  step(game);
  assert.equal(now(game, runner).hp, 0);
  assert.equal(now(game, a).kills, 1);
  assert.equal(snapshot(game).effects.filter(e => e.kind === 'shatter').length, 1);
});

test('a hit interrupts frost shield regeneration on the same tick', async t => {
  const { s, hunter, miss } = await scene('frost', 1500);
  t.after(() => disposePhysics(s));
  s.content = { ...s.content, hazardGraceTicks: 0 };
  s.timeLimit = 500;
  const { room } = startGame(s);
  const shield = () => now(s, hunter).shield;
  // Take two 9-point wall hits. One would let the shield cap before the next hit.
  for (let i = 0; i < 100 && shield() > 4; i++) step(s);
  assert.equal(shield(), 4);
  assert.ok(room.teleport(hunter.id, [2100, 576]));
  assert.ok(room.teleport(miss.id, [2000, 900]));
  for (let i = 1; i < s.content.gladiators.ice.shieldDelay; i++) step(s);
  assert.equal(shield(), 4);
  step(s);
  assert.equal(shield(), 6);
  assert.ok(room.teleport(hunter.id, [100, 576]));
  for (let i = 0; i < 4; i++) step(s);
  assert.equal(shield(), 14);
  step(s);
  assert.equal(shield(), 5, 'full 9 damage during recharge');
  step(s);
  assert.equal(shield(), 5, 'the hit restarts the delay');
});
