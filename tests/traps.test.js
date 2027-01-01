import { startGame } from '../shared/simulation/tick.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { disposePhysics, setInput, stateOf, step, snapshot, playerView } from '../shared/simulation.ts';
import { contentById, defaultContent } from '../shared/simulation/content.ts';
import { EFFECT_LIFE } from '../shared/simulation/rules.ts';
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

test('a turret raises before aiming and firing, holds after losing sight and reverses a partial retraction', async () => {
  const { s, p } = await fixture('turret', { extra: { heading: 0 } });
  try {
    const advance = ticks => { for (let i = 0; i < ticks; i++) step(s); };
    const mount = () => snapshot(s).traps[0];
    const move = x => {
      assert.ok(startGame(s).room.teleport(p.id, [x, at.y]));
      step(s);
    };
    advance(1);
    const raised = s.tick + 10;
    assert.equal(mount().deployedAt, raised);
    assert.equal(playerView(s, p.id).traps[0].deployedAt, raised);
    advance(9);
    assert.equal(mount().aiming, false);
    assert.equal(mount().heading, 0, 'the gun cannot track a runner while rising');
    assert.equal(snapshot(s).projectiles.length, 0);
    advance(1);
    const frame = snapshot(s);
    assert.equal(s.tick, raised);
    assert.equal(frame.traps[0].aiming, true);
    assert.equal(frame.projectiles.length, 1);
    assert.ok(frame.projectiles[0].dx < 0, 'the shot travels toward the contestant');
    move(1700);
    assert.equal(mount().aiming, false);
    assert.equal(mount().retractAt, s.tick + 20);
    advance(23);
    move(720);
    assert.equal(mount().retractAt, undefined);
    assert.equal(mount().deployedAt, s.tick + 4, 'only the four lowered ticks must be made up');
    advance(3);
    assert.equal(mount().aiming, false);
    advance(1);
    assert.equal(mount().aiming, true);
    assert.equal(mount().heading, 0);
    assert.equal(snapshot(s).projectiles.length, 0, 'redeployment preserves the shot clock');
    move(1700);
    advance(29);
    assert.ok(mount().deployedAt);
    advance(1);
    assert.equal(mount().deployedAt, undefined);
    assert.equal(mount().retractAt, undefined);
    move(at.x);
    assert.equal(mount().deployedAt, s.tick + 10);
  } finally { disposePhysics(s); }
});

test('a turret leads a moving runner in the live match', async () => {
  const { s, p } = await fixture('turret', { extra: { x: at.x + 300, cooldown: 10 } });
  try {
    const run = () => {
      setInput(s, p.id, { seq: s.tick + 1, y: 1 });
      step(s);
    };
    for (let i = 0; i <= s.content.traps.turret.deployTicks; i++) run();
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


test('silk attaches to the exposed face, ignores a nearby runner behind cover and spares a hunter on the mesh', async t => {
  const { s, p, g } = await fixture('spider', { cover: true });
  t.after(() => disposePhysics(s));
  step(s);
  const { seamA, seamB, footA, footB } = playerView(s, p.id).traps[0].web;
  assert.equal(seamA.x, 625.5);
  assert.equal(seamB.x, seamA.x);
  assert.ok(footA.x > 640 && footB.x > 640);
  assert.equal(playerView(s, g.id).traps.length, 0, 'distant traps and their silk stay out of the frame');
  assert.ok(startGame(s).room.teleport(g.id, [665, at.y]));
  for (let i = 0; i < 12; i++) step(s);
  assert.equal(stateOf(s).traps[0].targetId, null);
  assert.equal(now(s, g).stun, 0);
});

test('crossing just the trip strand gives a full crawl warning before the spider can grapple', async t => {
  const { s, p, trap } = await fixture('spider', { playerAt: { x: 560, y: 710 } });
  t.after(() => disposePhysics(s));
  const visible = () => playerView(s, p.id).traps[0];
  step(s);
  const { footB, trip, crawlTicks } = visible().web;
  assert.ok(footB.y < 710 && trip.y > 710);
  assert.equal(visible().awake, false, 'proximity is safe');
  const moves = [];
  for (let i = 0; i < 9 && !visible().awake; i++) {
    const x = now(s, p).x;
    setInput(s, p.id, { seq: i, x: 1, y: 0 });
    step(s);
    moves.push(now(s, p).x - x);
  }
  assert.equal(visible().awake, true);
  assert.equal(visible().emergeAt, s.tick + crawlTicks);
  assert.equal(Object.hasOwn(visible(), 'targetId'), false);
  assert.ok(moves.length >= 4 && Math.abs(moves.at(-1) - moves.at(-2)) < 1e-6, 'the signal strand does not slow');
  setInput(s, p.id, { seq: 10, x: 0, y: 0 });
  for (let i = 1; i < crawlTicks; i++) {
    step(s);
    assert.equal(now(s, p).stun, 0);
    assert.deepEqual([visible().x, visible().y], [trap.homeX, trap.homeY]);
  }
  step(s);
  assert.equal(visible().emergeAt, undefined);
  assert.ok(now(s, p).stun > 0);
  assert.ok(startGame(s).room.teleport(p.id, [trap.homeX - 500, at.y]));
  step(s);
  assert.equal(visible().awake, false);
  assert.equal(stateOf(s).traps[0].targetId, null);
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

const cameraFlashes = frame => frame.effects.filter(effect => effect.kind === 'camera-flash');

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
    const sensors = [sensor];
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
      const flashes = cameraFlashes(playerView(s, p.id));
      assert.equal(flashes.length, scenario.detected ? 1 : 0, scenario.name);
      if (scenario.detected) {
        assert.equal(flashes[0].x, sensor.x);
        assert.equal(flashes[0].radius, defaultContent().traps.camera.range);
      }
    } finally { disposePhysics(s); }
  }
});

test('camera flashes are private for simultaneous and staggered acquisitions', async t => {
  const { map } = openField(3000, { sensors: [{ id: 'sensor', x: 600, y: 600 }] });
  const { s, players: [first, second, observer, gladiator] } = await stagePhysics(map, { actors: [
    { role: 'contestant', bot: false, x: 800, y: 580 },
    { role: 'contestant', bot: false, x: 800, y: 620 },
    { role: 'contestant', bot: false, x: 500, y: 600 },
    { role: 'gladiator', bot: false, x: 500, y: 650 },
  ] });
  t.after(() => disposePhysics(s));
  const flashes = id => cameraFlashes(playerView(s, id));
  const room = startGame(s).room;
  step(s);
  room.remember();
  const firstFlash = flashes(first.id);
  const secondFlash = flashes(second.id);
  assert.deepEqual(firstFlash.map(flash => flash.x), [600]);
  assert.deepEqual(secondFlash.map(flash => flash.x), [600]);
  assert.notEqual(firstFlash[0].id, secondFlash[0].id, 'each runner has their own flash');
  assert.deepEqual(flashes(observer.id), []);
  assert.deepEqual(flashes(gladiator.id), []);
  assert.deepEqual(cameraFlashes(room.view({ kind: 'dev' })), []);
  step(s);
  assert.deepEqual(flashes(first.id).map(flash => flash.id), [firstFlash[0].id]);
  assert.deepEqual(flashes(second.id).map(flash => flash.id), [secondFlash[0].id]);
  assert.deepEqual(flashes(observer.id), []);
  assert.deepEqual(flashes(gladiator.id), []);
  const delayed = room.view({ kind: 'spectator' });
  assert.equal(delayed.tick, 1, 'the spectator is watching the simultaneous detection');
  assert.deepEqual(cameraFlashes(delayed), []);

  assert.ok(room.teleport(observer.id, [850, 600]));
  step(s);
  assert.deepEqual(flashes(observer.id).map(flash => flash.x), [600], 'a later entrant gets a warning while others are active');
  assert.deepEqual(flashes(first.id).map(flash => flash.id), [firstFlash[0].id]);
  assert.deepEqual(flashes(second.id).map(flash => flash.id), [secondFlash[0].id]);
  assert.deepEqual(flashes(gladiator.id), []);
  assert.deepEqual(cameraFlashes(room.view({ kind: 'dev' })), []);
});

test('camera flash cooldown belongs to each camera and runner and requires fresh acquisition', async t => {
  const { map } = openField(3000, { sensors: [
    { id: 'first', x: 600, y: 600 },
    { id: 'second', x: 835, y: 600 },
  ] });
  const { s, players: [runner, other] } = await stagePhysics(map, { actors: [
    { role: 'contestant', bot: false, x: 800, y: 600 },
    { role: 'contestant', bot: false, x: 2400, y: 150 },
    { role: 'gladiator', bot: false, x: 2400, y: 600 },
  ] });
  t.after(() => disposePhysics(s));
  const room = startGame(s).room;
  const advance = () => {
    step(s);
    return [runner, other].map(player => cameraFlashes(playerView(s, player.id))
      .filter(flash => flash.life === EFFECT_LIFE).map(flash => flash.x));
  };
  const move = (player, x) => assert.ok(room.teleport(player.id, [x, 600]));

  assert.deepEqual(advance(), [[600], []], 'first acquisition flashes');
  assert.deepEqual(advance(), [[], []], 'continuous tracking does not flash');
  move(runner, 400);
  assert.deepEqual(advance(), [[], []]);
  move(runner, 900);
  assert.deepEqual(advance(), [[835], []], 'another camera has an independent cooldown');
  move(runner, 400);
  move(other, 960);
  assert.deepEqual(advance(), [[], [600, 835]], 'another runner has independent cooldowns');
  move(other, 300);
  assert.deepEqual(advance(), [[], []]);
  const previous = now(s, other).revealed;
  move(other, 960);
  assert.deepEqual(advance(), [[], []], 'reacquisition during cooldown is suppressed');
  assert.ok(now(s, other).revealed > previous, 'detection still refreshes the reveal during cooldown');
  while (s.tick < 18) assert.deepEqual(advance(), [[], []], `continuous tracking does not queue a flash on tick ${s.tick}`);
  move(runner, 800);
  assert.deepEqual(advance(), [[], []], 'reacquisition before the cooldown is suppressed');
  move(runner, 400);
  assert.deepEqual(advance(), [[], []]);
  move(runner, 800);
  assert.deepEqual(advance(), [[600], []], 'fresh reacquisition exactly 20 ticks after the first flash succeeds');
  assert.deepEqual(advance(), [[], []]);
  move(runner, 900);
  assert.deepEqual(advance(), [[], []], '19 ticks since the second camera flash is too soon');
  assert.equal(now(s, runner).x, 900, 'the runner crossed into the second field');
  while (s.tick < 25) assert.deepEqual(advance(), [[], []], `continuous tracking does not queue a flash on tick ${s.tick}`);
});

test('a camera spots a frozen runner only when their cloak expires', async t => {
  const { map } = openField(3000, { sensors: [{ id: 'sensor', x: 600, y: 600 }] });
  const { s, players: [runner, hunter] } = await stagePhysics(map, { actors: [
    { role: 'contestant', bot: false, x: 800, y: 600 },
    { role: 'gladiator', kit: 'frost', bot: false, x: 800, y: 450 },
  ] });
  t.after(() => disposePhysics(s));
  runner.cloak = 15;
  setInput(s, hunter.id, { seq: 1, ultimate: true, aim: Math.PI / 2 });
  while (s.tick < runner.cloak - 1) {
    step(s);
    assert.equal(now(s, runner).revealed, 0, `cloaked on tick ${s.tick}`);
    assert.equal(cameraFlashes(playerView(s, runner.id)).length, 0);
  }
  assert.ok(now(s, runner).frozenUntil > s.tick + 1, 'Cold front froze the cloaked runner');
  step(s);
  assert.equal(now(s, runner).cloak, 0);
  assert.ok(now(s, runner).revealed > 0);
  assert.equal(cameraFlashes(playerView(s, runner.id)).length, 1);
});
