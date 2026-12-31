import { startGame } from '../shared/simulation/tick.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { disposePhysics, setInput, stateOf, step, snapshot, playerView } from '../shared/simulation.ts';
import { contentById, defaultContent } from '../shared/simulation/content.ts';
import { openField } from './helpers/arena.js';
import { now, stagePhysics } from './helpers/scenario.js';

// Traps on the shipped content and its engine (#920): a contestant beside one trap on open ground, a
// gladiator far off, all played by the test. A second contestant stands far off too, so the match goes on
// when the first is eliminated. Cover is part of the map, which the engine pins at creation.
const at = { x: 600, y: 576 };
async function fixture(kind, { extra = {}, cover = false, content = defaultContent(), playerAt = at } = {}) {
  const trap = { id: 'trap', kind, x: at.x + 40, y: at.y, homeX: at.x + 40, homeY: at.y, heading: Math.PI, cooldown: 0, offset: 0, ...extra };
  const obstacles = cover ? [{ id: 'cover', x: at.x + 20, y: at.y - 60, w: 4, h: 120 }] : [];
  const { map } = openField(3000, { traps: [trap], obstacles });
  const { s, players: [p, g] } = await stagePhysics(map, { content,
    actors: [{ role: 'contestant', bot: false, ...playerAt }, { role: 'gladiator', bot: false, x: 2400, y: at.y },
      { role: 'contestant', bot: false, x: 2400, y: 150 }] });
  return { s, p, g, trap: s.traps[0] };
}

// Before content-24 a mine had no fuse (mine-fuse.test.js) and traps took gladiators as targets (gladiator-hazards.test.js).
const before24 = contentById('content-23');
const content24 = contentById('content-24');
test('before content-24, a motion mine ignores stationary players and damages either role when triggered once', async () => {
  const { s, p, g, trap } = await fixture('mine', { content: before24 });
  try {
    // The trap's placement is the start's; whether it has gone off is the core's.
    const spent = () => stateOf(s).traps[0].spent, life = q => now(s, q).hp + now(s, q).shield;
    g.x = trap.x + 30; g.y = trap.y;
    step(s); assert.equal(spent(), false);
    const hp = { p: life(p), g: life(g) };
    setInput(s, p.id, { seq: 1, x: 1 }); step(s);
    assert.equal(spent(), true);
    assert.ok(life(p) < hp.p, 'the contestant is hurt'); assert.ok(life(g) < hp.g, 'so is the gladiator');
    const after = now(s, p).hp; step(s); assert.equal(now(s, p).hp, after, 'a spent mine does nothing more');
  } finally { disposePhysics(s); }
});

test('a turret exposes its aim and shot in the committed frame', async () => {
  const { s } = await fixture('turret');
  try {
    step(s);
    const frame = snapshot(s);
    assert.equal(frame.traps[0].aiming, true);
    assert.equal(frame.projectiles.length, 1);
    assert.ok(frame.projectiles[0].dx < 0, 'the shot travels toward the contestant');
  } finally { disposePhysics(s); }
});

test('a turret leads a moving runner in the live match', async () => {
  const { s, p } = await fixture('turret', { extra: { x: at.x + 300, cooldown: 10 } });
  try {
    const run = () => {
      setInput(s, p.id, { seq: s.tick + 1, y: 1 });
      step(s);
    };
    for (let i = 0; i < 10; i++) run();
    const frame = snapshot(s);
    assert.equal(frame.projectiles.length, 1);
    const shot = frame.projectiles[0], runner = now(s, p), turret = frame.traps[0];
    const directSlope = (runner.y - turret.y) / (turret.x - runner.x);
    assert.ok(shot.dy / -shot.dx > directSlope, 'the shot aims ahead of the moving runner');
    for (let i = 0; i < 20; i++) run();
    assert.ok(now(s, p).hp < p.maxHp, 'a runner maintaining that velocity is hit');
  } finally { disposePhysics(s); }
});

test('a flame trap exposes warning and firing states in committed frames', async () => {
  const { s, p } = await fixture('flame', { content: content24, extra: { offset: 115 } });
  try {
    step(s);
    let trap = snapshot(s).traps[0];
    assert.deepEqual([trap.warning, trap.firing], [true, false]);
    for (let i = 0; i < 4; i++) step(s);
    trap = snapshot(s).traps[0];
    assert.deepEqual([trap.warning, trap.firing], [false, true]);
    assert.ok(now(s, p).hp + now(s, p).shield < 100, 'the firing cone damaged the contestant');
  } finally { disposePhysics(s); }
});

test('flame reaches 220 units on axis only with clear sight', async () => {
  for (const cover of [false, true]) {
    const { s, p } = await fixture('flame', { content: content24, cover, extra: { x: at.x + 220, offset: 115 } });
    try {
      const life = () => now(s, p).hp + now(s, p).shield;
      step(s);
      const before = life();
      for (let tick = 2; tick <= 5; tick++) step(s);
      assert.equal(snapshot(s).traps[0].firing, true);
      assert.equal(life() < before, !cover);
    } finally { disposePhysics(s); }
  }
});

test('before content-24, spiders grapple either role, release targets beyond the leash, and keep target IDs private', async () => {
  const { s, p, g, trap } = await fixture('spider', { content: before24 });
  try {
    step(s); assert.ok(now(s, p).stun > 0, 'grappled'); assert.ok(now(s, p).hp < 100);
    const view = playerView(s, p.id); assert.equal(Object.hasOwn(view.traps[0], 'targetId'), false);
    assert.ok(startGame(s).room.teleport(p.id, [trap.homeX - 500, now(s, p).y]));
    step(s); assert.equal(stateOf(s).traps[0].targetId, null);
    const crawled = stateOf(s).traps[0];
    assert.ok(Math.hypot(crawled.x - trap.homeX, crawled.y - trap.homeY) <= 360);
    assert.ok(startGame(s).room.teleport(g.id, [trap.homeX + 50, trap.homeY]));
    const before = now(s, g).hp;
    for (let i = 0; i <= s.content.traps.spider.cooldown; i++) step(s);
    assert.ok(now(s, g).stun > 0); assert.ok(now(s, g).hp < before);
  } finally { disposePhysics(s); }
});


test('triggered flame stays tucked without sight, latches on acquisition, and rests after firing', async () => {
  for (const cover of [false, true]) {
    const { s, p } = await fixture('flame', { cover, playerAt: { x: 200, y: at.y } });
    try {
      const room = startGame(s).room;
      for (let i = 0; i < 160; i++) step(s);
      const phase = () => [snapshot(s).traps[0].warning, snapshot(s).traps[0].firing];
      assert.deepEqual(phase(), [false, false], 'old timer alone does not activate the jet');
      assert.ok(room.teleport(p.id, [at.x, at.y]));
      step(s);
      assert.deepEqual(phase(), [!cover, false], 'only a visible target triggers warning');
      if (cover) continue;
      assert.ok(room.teleport(p.id, [200, at.y]));
      for (let i = 0; i < 10; i++) step(s);
      assert.deepEqual(phase(), [false, true], 'warning remains latched after the target leaves');
      for (let i = 0; i < 40; i++) step(s);
      assert.deepEqual(phase(), [false, false]);
      assert.ok(room.teleport(p.id, [at.x, at.y]));
      step(s);
      assert.deepEqual(phase(), [false, false], 'the jet cannot immediately retrigger');
      for (let i = 0; i < 79; i++) step(s);
      assert.deepEqual(phase(), [true, false], 'the jet reacquires after its refractory period');
    } finally { disposePhysics(s); }
  }
});

test('directional cameras reveal a visible runner and flash only on acquisition', async () => {
  const sensor = { id: 'sensor', x: 600, y: 600 };
  for (const scenario of [
    { name: 'ahead', x: 800, y: 600, detected: true },
    { name: 'during a longer scan', x: 800, y: 600, detected: true, scan: true },
    { name: 'behind', x: 400, y: 600 },
    { name: 'outside range', x: 1050, y: 600 },
    { name: 'outside narrow cone', x: 800, y: 680 },
    { name: 'blocked', x: 800, y: 600, blocked: true },
    { name: 'retired sneak input', x: 800, y: 600, legacy: true, detected: true },
  ]) {
    const gates = scenario.blocked ? [{ id: 'door', kind: 'door', x: 690, y: 600, w: 10, h: 100, open: false, locked: true }] : [];
    const sensors = scenario.detected ? [sensor, { ...sensor, id: 'next', x: 835 }] : [sensor];
    const { map } = openField(3000, { sensors, gates });
    const { s, players: [p] } = await stagePhysics(map, { actors: [
      { role: 'contestant', bot: false, x: scenario.x, y: scenario.y },
      { role: 'gladiator', bot: false, x: 2400, y: 600 },
      { role: 'contestant', bot: false, x: 2400, y: 150 },
    ] });
    try {
      if (scenario.scan) p.revealed = 110;
      if (scenario.legacy) {
        const accepted = setInput(s, p.id, { seq: 1, sneak: true });
        assert.ok(accepted && !('sneak' in accepted));
      }
      step(s);
      assert.equal(now(s, p).revealed > 0, !!scenario.detected, scenario.name);
      if (scenario.scan) assert.ok(now(s, p).revealed > 65, 'a camera preserves the longer scan');
      const flashes = () => snapshot(s).effects.filter(effect => effect.kind === 'camera-flash');
      assert.equal(flashes().length, scenario.detected ? 1 : 0, scenario.name);
      if (scenario.detected) {
        const id = flashes()[0].id;
        step(s);
        assert.deepEqual(flashes().map(effect => effect.id), [id], 'tracking does not emit another flash');
        assert.ok(startGame(s).room.teleport(p.id, [900, 600]));
        step(s);
        assert.deepEqual(flashes().map(effect => effect.x), [600, 835], 'each camera flashes on its own acquisition');
        assert.ok(startGame(s).room.teleport(p.id, [400, 600]));
        step(s);
        assert.ok(startGame(s).room.teleport(p.id, [900, 600]));
        step(s);
        assert.deepEqual(flashes().map(effect => effect.x), [600, 835, 600, 835], 'both cameras reacquire after a break');
      }
    } finally { disposePhysics(s); }
  }
});

test('a camera spots a frozen runner only when their cloak expires', async t => {
  const { map } = openField(3000, { sensors: [{ id: 'sensor', x: 600, y: 600 }] });
  const { s, players: [runner, hunter] } = await stagePhysics(map, { actors: [
    { role: 'contestant', bot: false, x: 800, y: 600 },
    { role: 'gladiator', kit: 'frost', bot: false, x: 800, y: 450 },
  ] });
  t.after(() => disposePhysics(s));
  const flashes = () => snapshot(s).effects.filter(effect => effect.kind === 'camera-flash');
  runner.cloak = 15;
  setInput(s, hunter.id, { seq: 1, ultimate: true, aim: Math.PI / 2 });
  while (s.tick < runner.cloak - 1) {
    step(s);
    assert.equal(now(s, runner).revealed, 0, `cloaked on tick ${s.tick}`);
    assert.equal(flashes().length, 0);
  }
  assert.ok(now(s, runner).frozenUntil > s.tick + 1, 'Cold front froze the cloaked runner');
  step(s);
  assert.equal(now(s, runner).cloak, 0);
  assert.ok(now(s, runner).revealed > 0);
  assert.equal(flashes().length, 1);
});
