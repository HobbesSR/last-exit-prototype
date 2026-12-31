// The browser's half of prediction: that the core is given what the client holds, and that its corrections reach the eye.
// The replay itself is the core's (rust/core/src/tick/prediction/tests.rs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPhysicsPrediction } from '../public/physics-prediction.js';
import { createGame, disposePhysics, playerView, setInput, stateOf, step } from '../shared/simulation.ts';
import { contentById, defaultContent } from '../shared/simulation/content.ts';
import { arena, openArea, openField } from './helpers/arena.js';
import { now, stagePhysics } from './helpers/scenario.js';
import { identifyItems } from './helpers/item-identity.js';
import { renderedPlayerView } from './helpers/relational.js';

const map = (extra = {}) => ({ width: 600, height: 400, obstacles: [], gates: [], playableArea: openArea(600, 400, 100), ...extra });
const player = (extra = {}) => ({ id: 'self', playerIdx: 0, role: 'contestant', status: 'active', x: 100, y: 200,
  boost: 0, stun: 0, lastSeq: -1, inventory: ['kept'], health: 80, ...extra });
const body = (extra = {}) => ({ id: 1, owner: { kind: 'actor', playerIdx: 0 }, kind: 'actor',
  shape: { kind: 'circle', radius: 9.6 }, x: 100, y: 200, angle: 0, vx: 0, vy: 0, generation: 1, ...extra });
const frame = (tick, extra = {}) => ({ tick, physicsProfile: 'P2', predictionMotor: { acceleration: 3600, braking: 3600, maxSpeed: 614.4, surfaces: true },
  players: [player()], bodies: [body()], tethers: [], gates: [], ...extra });
const right = seq => ({ seq, tick: seq + 2, x: 1, y: 0, attack: true, interact: true });
const using = async (on, run) => { const p = await createPhysicsPrediction(on, 'self'); try { return run(p); } finally { p.dispose(); } };
/** Where eight ticks of walking right end. */
const walked = (on, first = frame(1)) => using(on, p => { p.correct(first); for (let seq = 0; seq < 8; seq++) p.input(right(seq)); return p.value().x; });

test('prediction moves only the player, and leaves gameplay and the frame alone', () => using(map(), p => {
  const first = frame(1);
  p.correct(first);
  const moved = p.input(right(0));
  assert.ok(moved.x > 100 && moved.x < 130, `one tick moved ${moved.x}`);
  assert.deepEqual([moved.y, moved.inventory, moved.health], [200, ['kept'], 80]);
  assert.deepEqual(first, frame(1));
  assert.deepEqual(p.input(right(0)), moved, 'a sent input cannot run twice');
  assert.deepEqual({ ...p.stats(), error: null }, { hold: null, tick: 2, replayed: 0, corrections: 0, error: null });
  // The server spent it and agrees, so the next frame moves nothing.
  p.correct(frame(2, { players: [player({ lastSeq: 0 })], bodies: [body({ x: moved.x, vx: 180 })] }));
  assert.deepEqual([p.value().x, p.stats().error, p.stats().corrections], [moved.x, 0, 0]);
}));

test('walls, closed gates and solid bodies in view stop the player; open gates, loot and what is not sent do not', async () => {
  const gate = open => map({ gates: [{ id: 'door', gateIdx: 0, x: 130, y: 200, w: 20, h: 100, kind: 'gate', open }] });
  const beside = extra => frame(1, { bodies: [body(), { ...body({ id: 2, x: 130 }), owner: { kind: 'actor', playerIdx: 1 }, ...extra }] });
  const free = await walked(map());
  assert.ok(free > 150);
  assert.equal(await walked(gate(true)), free);
  assert.equal(await walked(gate(true), frame(1, { gates: [{ gateIdx: 0, open: true }] })), free);
  assert.equal(await walked(map(), beside({ owner: { kind: 'item', itemId: 9 } })), free);
  for (const [what, x] of [
    ['wall', await walked(map({ obstacles: [{ id: 'wall', x: 130, y: 150, w: 20, h: 100 }] }))],
    ['closed gate', await walked(gate(true), frame(1, { gates: [{ gateIdx: 0, open: false }] }))],
    ['player', await walked(map(), beside({}))],
    ['prop', await walked(map(), beside({ kind: 'prop', owner: { kind: 'prop', propId: 0 } }))],
  ]) assert.ok(x < 122, `${what}: reached ${x}`);
  assert.ok(await walked(map({ motorSurfaces: [{ id: 'slow', x: 0, y: 0, w: 600, h: 400, priority: 0, speed: 0.5, traction: 0.5, braking: 0.5 }] })) < free - 20,
    'an authored floor slows the prediction');
});

test('the eye is asked to hide a mistake, to show a push, and to cut to a placement', () => using(map(), p => {
  p.correct(frame(1));
  assert.deepEqual(p.takeCorrection(), { x: 0, y: 0, placed: false });
  p.input(right(0)); p.input(right(1));
  const ahead = p.value().x;
  // The input came too late: the server had nothing to spend.
  p.correct(frame(2));
  const back = p.value().x - ahead;
  assert.ok(back < -1);
  assert.deepEqual(p.takeCorrection(), { x: back, y: 0, placed: false });
  assert.deepEqual(p.takeCorrection(), { x: 0, y: 0, placed: false }, 'each is given once');
  // The server spent it, and something moved the player as well.
  p.correct(frame(3, { players: [player({ lastSeq: 1 })], bodies: [body({ y: 230 })] }));
  assert.equal(p.value().y, 230);
  assert.deepEqual(p.takeCorrection(), { x: 0, y: 0, placed: false });
  p.correct(frame(4, { players: [player({ lastSeq: 1 })], bodies: [body({ discontinuity: 'placed' })] }));
  assert.equal(p.takeCorrection().placed, true);
}));

test('while tethered the player is the server\'s; a finished player has no motion to predict', () => using(map(), p => {
  p.correct(frame(1));
  p.correct(frame(2, { predictionTethered: true }));
  assert.equal(p.stats().hold, 'tethered');
  assert.equal(p.input(right(1)).x, 100);
  p.correct(frame(3, { tethers: [{ id: 5, a: 7, b: 1 }] }));
  assert.equal(p.stats().hold, 'tethered');
  p.correct(frame(4));
  assert.equal(p.stats().hold, null);
  p.correct(frame(5, { players: [player({ status: 'eliminated' })], bodies: [] }));
  assert.equal(p.stats().hold, 'absent');
}));

/** Plays a match holding Dash and a pistol, three inputs ahead of it, and compares every tick. `press(i)` adds to input `i`. */
async function alongside(press) {
  const content = { ...defaultContent(), roster: { contestants: ['A'], gladiators: [] } };
  const game = await createGame(7, arena({ cols: 8, rows: 6, spawns: [{ x: 400, y: 400 }] }).map, content);
  const p = await createPhysicsPrediction(game.map, 'c0');
  try {
    game.players[0].bot = false;
    game.players[0].inventory[0] = { kind: 'weapon', weaponType: 'pistol', ammo: 7, instanceId: 'g', lineageId: 'g' };
    game.players[0].inventory[4] = { kind: 'tool', tool: 'dash', instanceId: 't', lineageId: 't' };
    game.players[0].selectedSlot = 0;
    identifyItems(game);
    step(game);
    p.correct(renderedPlayerView(game, 'c0'));
    const LEAD = 3, start = game.tick, shown = [], truth = [];
    for (let i = 1; i <= 14; i++) {
      const input = { seq: i, tick: start + i, x: 0, y: 1, aim: 0.4, ...press(i) };
      setInput(game, 'c0', input);
      const { x, y } = p.input(input);
      shown.push({ x, y });
      if (i <= LEAD) continue;
      step(game);
      const { x: atX, y: atY } = stateOf(game).players[0];
      truth.push({ x: atX, y: atY });
      p.correct(renderedPlayerView(game, 'c0'));
    }
    truth.forEach((at, i) => assert.ok(Math.hypot(at.x - shown[i].x, at.y - shown[i].y) < 1e-6, `tick ${start + i + 1}: ${JSON.stringify([shown[i], at])}`));
    assert.equal(p.stats().corrections, 0);
    const { inventory } = stateOf(game).players[0];
    return { dashed: truth.at(-1).x > 480, gun: Boolean(inventory[0]), tool: Boolean(inventory[4]) };
  } finally { p.dispose(); disposePhysics(game); }
}

test('a Dash is predicted where the match takes it, from the press and from any frame since', async () => {
  assert.deepEqual(await alongside(i => ({ skill: i === 5 })), { dashed: true, gun: true, tool: true });
});

test('the momentum a grappling hook leaves is predicted where the match takes it', async () => {
  const content = { ...defaultContent(), roster: { contestants: ['A'], gladiators: [] } };
  const wall = { id: 'w', kind: 'ruin-wall', x: 800, y: 300, w: 40, h: 200 };
  const game = await createGame(7, arena({ cols: 8, rows: 6, spawns: [{ x: 400, y: 400 }], obstacles: [wall] }).map, content);
  const p = await createPhysicsPrediction(game.map, 'c0');
  try {
    game.players[0].bot = false;
    game.players[0].inventory[4] = { kind: 'tool', tool: 'grappling-hook', instanceId: 't', lineageId: 't' };
    identifyItems(game);
    step(game);
    p.correct(renderedPlayerView(game, 'c0'));
    // Fired, then let go mid-pull, three inputs ahead of the match; the walk turns across the momentum on the way.
    const LEAD = 3, start = game.tick, shown = new Map();
    let compared = 0, flung = 0;
    for (let i = 1; i <= 34; i++) {
      const input = { seq: i, tick: start + i, x: 0, y: i > 24 ? 1 : 0, aim: 0, skill: i === 2 || i === 16 };
      setInput(game, 'c0', input);
      const at = p.input(input);
      if (!p.stats().hold) shown.set(input.tick, { x: at.x, y: at.y, flying: flung > 0 });
      if (i <= LEAD) continue;
      step(game);
      const view = renderedPlayerView(game, 'c0'), { x, y } = stateOf(game).players[0], guess = shown.get(game.tick);
      if (guess?.flying) { compared++; assert.ok(Math.hypot(x - guess.x, y - guess.y) < 1e-6, `tick ${game.tick}: ${JSON.stringify([guess, { x, y }])}`); }
      if (view.players.find(q => q.id === 'c0').fling) flung++;
      p.correct(view);
    }
    assert.equal(flung, 11, 'the momentum lasts');
    assert.ok(compared >= 10, `${compared} predicted ticks`);
  } finally { p.dispose(); disposePhysics(game); }
});

test('a press with a drop dashes unless the drop takes the Dash, as in the match', async () => {
  const both = { skill: true, drop: true }, at5 = extra => i => i === 5 ? { ...both, ...extra } : {};
  assert.deepEqual(await alongside(at5()), { dashed: true, gun: false, tool: true }, 'the selected gun');
  assert.deepEqual(await alongside(at5({ slot: 4 })), { dashed: false, gun: true, tool: false }, 'the Dash, by its slot');
  assert.deepEqual(await alongside(i => i === 4 ? { slot: 4 } : at5()(i)), { dashed: false, gun: true, tool: false }, 'the Dash, selected by an input not yet spent');
});

test('Hammer run respects recovery and a gap in held fire in prediction and the match', async t => {
  const { map } = openField(6000);
  const content = contentById('content-gladiators-1');
  const { s, players: [hunter] } = await stagePhysics(map, { content, actors: [
    { role: 'gladiator', kit: 'brawler', bot: false, x: 3500, y: 576 },
    { role: 'contestant', bot: false, x: 5000, y: 576 },
  ] });
  t.after(() => disposePhysics(s));
  const p = await createPhysicsPrediction(s.map, hunter.id, 'content-gladiators-1');
  t.after(() => p.dispose());
  function send(attack, ultimate = false) {
    const input = { seq: s.tick + 1, tick: s.tick + 1, aim: 0, attack, ultimate };
    setInput(s, hunter.id, input);
    step(s);
    return input;
  }
  send(true);
  send(false); // Jab, then activate Hammer run while the weapon is recovering.
  p.correct(renderedPlayerView(s, hunter.id));
  const early = p.input(send(true, true));
  assert.equal(early.steering, undefined);
  assert.equal(now(s, hunter).hunter.lunges, 3);
  while (now(s, hunter).attackCd > 1) send(false);
  send(true);
  for (let i = 0; i < content.gladiators.punch.lungeTicks; i++) send(true);
  assert.equal(now(s, hunter).hunter.lunges, 2);
  p.correct(renderedPlayerView(s, hunter.id));
  // The predictor has only the authoritative trigger state when replaying the missing tick.
  const held = { seq: s.tick + 1, tick: s.tick + 2, aim: 0, attack: true };
  const guess = p.input(held);
  setInput(s, hunter.id, held);
  step(s);
  step(s);
  const actual = now(s, hunter);
  assert.equal(actual.hunter.lunges, 2);
  assert.ok(Math.abs(guess.x - actual.x) < 1e-6);
  assert.equal(guess.steering, undefined);
});

test('prediction slows on a web, crosses both edges between corrections and recovers full speed', async t => {
  const { map } = openField(2200, { traps: [
    { kind: 'spider', id: 'web', x: 640, y: 576, homeX: 640, homeY: 576, heading: Math.PI, cooldown: 500, offset: 0 },
  ] });
  const { s, players: [runner] } = await stagePhysics(map, { actors: [
    { role: 'contestant', bot: false, x: 550, y: 576 },
    { role: 'gladiator', bot: false, x: 1600, y: 576 },
  ] });
  t.after(() => disposePhysics(s));
  const prediction = await createPhysicsPrediction(s.map, runner.id, s.content.id);
  t.after(() => prediction.dispose());
  step(s);
  const first = renderedPlayerView(s, runner.id);
  prediction.correct(first);
  const web = first.traps[0].web;
  const speeds = [];
  for (let i = 0; i < 27; i++) {
    const input = { seq: s.tick + 1, tick: s.tick + 1, x: 1, y: 0 };
    const before = now(s, runner).x, guess = prediction.input(input);
    setInput(s, runner.id, input);
    step(s);
    const x = now(s, runner).x;
    assert.ok(Math.abs(guess.x - x) < 1e-6, `web prediction on tick ${s.tick}`);
    speeds.push(x - before);
    if (i % 3 === 0) prediction.correct(renderedPlayerView(s, runner.id));
  }
  assert.ok(now(s, runner).x > web.seamA.x);
  assert.ok(Math.abs(speeds[10] / speeds[2] - web.speed) < 1e-6);
  assert.ok(Math.abs(speeds.at(-1) - speeds[2]) < 1e-6);
  assert.equal(playerView(s, runner.id).traps[0].awake, true);
});

test('prediction applies the strongest chill and resumes movement on the match’s first thaw tick', async t => {
  const { map } = openField(2200);
  const { s, players: [hunter, runner] } = await stagePhysics(map, { actors: [
    { role: 'gladiator', kit: 'frost', bot: false, x: 500, y: 576 },
    { role: 'contestant', bot: false, x: 620, y: 576 },
  ] });
  t.after(() => disposePhysics(s));
  const prediction = await createPhysicsPrediction(s.map, runner.id, s.content.id);
  t.after(() => prediction.dispose());
  setInput(s, hunter.id, { seq: 1, aim: 0, attack: true });
  step(s);
  const walk = (correct = true) => {
    const input = { seq: s.tick + 1, tick: s.tick + 1, x: 1, y: 0 };
    const guess = prediction.input(input);
    setInput(s, runner.id, input);
    step(s);
    const actual = now(s, runner);
    assert.ok(Math.abs(guess.x - actual.x) < 1e-6, `prediction on tick ${s.tick}`);
    if (correct) prediction.correct(renderedPlayerView(s, runner.id));
    return actual.x;
  };
  prediction.correct(renderedPlayerView(s, runner.id));
  assert.equal(now(s, runner).frost, 1);
  for (let i = 0; i < 4; i++) walk();
  setInput(s, hunter.id, { seq: 2, aim: 0, ultimate: true });
  while (!now(s, runner).frozenUntil && s.tick < 30) walk();
  const thaw = now(s, runner).frozenUntil;
  assert.ok(thaw > s.tick);
  const stopped = walk();
  while (s.tick < thaw - 1) assert.equal(walk(s.tick < thaw - 3), stopped);
  assert.ok(walk(false) > stopped, 'a predicted thaw needs no correction');
});

test('prediction carries a second hunter’s chill through thaw and its next decay', async t => {
  const { map } = openField(2200);
  const { s, players: [wave, spray, runner] } = await stagePhysics(map, { actors: [
    { role: 'gladiator', kit: 'frost', bot: false, x: 500, y: 576 },
    { role: 'gladiator', kit: 'frost', bot: false, x: 620, y: 420 },
    { role: 'contestant', bot: false, x: 620, y: 576 },
  ] });
  t.after(() => disposePhysics(s));
  const prediction = await createPhysicsPrediction(s.map, runner.id, s.content.id);
  t.after(() => prediction.dispose());
  const secondHit = 1 + s.content.kits.frost.profile.attackTicks;
  const decay = secondHit + s.content.gladiators.ice.duration;
  // From 120 units away a cast on tick 11 leaves a single tick between thaw and decay.
  while (s.tick < decay - 5) {
    const tick = s.tick + 1;
    if (tick === 1 || tick === secondHit) setInput(s, spray.id, { seq: tick, aim: Math.PI / 2, attack: true });
    if (tick === 11) setInput(s, wave.id, { seq: tick, aim: 0, ultimate: true });
    step(s);
  }
  const { self } = playerView(s, runner.id);
  assert.equal(self.frost, 3);
  assert.deepEqual(self.chillThrough, [decay + s.content.gladiators.ice.decay, decay]);
  const observed = playerView(s, wave.id).players.find(p => p.playerIdx === self.playerIdx);
  assert.equal(observed.frost, 3);
  assert.equal(observed.chillThrough, undefined);
  assert.ok(s.tick < self.frozenUntil && self.frozenUntil < decay);
  prediction.correct(renderedPlayerView(s, runner.id));
  while (s.tick < decay + 2) {
    const input = { seq: s.tick + 1, tick: s.tick + 1, x: 1, y: 0 };
    const guess = prediction.input(input);
    setInput(s, runner.id, input);
    step(s);
    const actual = now(s, runner);
    if (s.tick === self.frozenUntil) assert.equal(actual.frost, 2);
    if (s.tick === decay) assert.equal(actual.frost, 1);
    assert.ok(Math.abs(guess.x - actual.x) < 1e-6, `prediction on tick ${s.tick}`);
  }
});

test('gladiator prediction follows a glancing jet across a wall join', async t => {
  const { map: field } = openField(2200, { obstacles: [
    { id: 'top', x: 700, y: 26, w: 24, h: 474 },
    { id: 'bottom', x: 700, y: 500, w: 24, h: 576 },
  ] });
  const content = contentById('content-gladiators-1');
  const { s, players: [hunter] } = await stagePhysics(field, { content, actors: [
    { role: 'gladiator', kit: 'pyromaniac', bot: false, x: 660, y: 200 },
    { role: 'contestant', bot: false, x: 1500, y: 200 },
  ] });
  t.after(() => disposePhysics(s));
  const p = await createPhysicsPrediction(s.map, hunter.id, content.id);
  t.after(() => p.dispose());
  step(s);
  p.correct(renderedPlayerView(s, hunter.id));
  for (let i = 1; i <= 15; i++) {
    const input = { seq: i, tick: s.tick + 1, aim: 70 * Math.PI / 180, ultimate: i === 1 };
    setInput(s, hunter.id, input);
    const predicted = p.input(input);
    step(s);
    const actual = now(s, hunter);
    assert.ok(Math.hypot(predicted.x - actual.x, predicted.y - actual.y) < 1e-6, `tick ${s.tick}`);
  }
  assert.ok(p.value().y > 500, 'the prediction crossed the join before the next correction');
});

for (const [kit, action, ticks] of [['pyromaniac', 'skill', 24], ['pyromaniac', 'ultimate', 100], ['brawler', null, 20]]) {
  test(`${kit} ${action ?? 'walking'} prediction follows the match through turns`, async () => {
    const { map: field } = openField(6000);
    const { s, players: [hunter] } = await stagePhysics(field, {
      content: contentById('content-gladiators-1'),
      actors: [{ role: 'gladiator', kit, bot: false, x: 3500, y: 576 },
        { role: 'contestant', bot: false, x: 5000, y: 576 }],
    });
    const p = await createPhysicsPrediction(s.map, hunter.id, 'content-gladiators-1');
    try {
      step(s);
      p.correct(renderedPlayerView(s, hunter.id));
      const lead = 3, start = s.tick, guesses = new Map();
      for (let i = 1; i <= ticks + lead; i++) {
        const input = { seq: i, tick: start + i, x: i < 10 ? -1 : 0, y: i < 10 ? 0 : 1,
          aim: i < 4 ? Math.PI - 0.1 : -Math.PI + 0.8, ...(i === 1 && action ? { [action]: true } : {}) };
        setInput(s, hunter.id, input);
        const { x, y } = p.input(input);
        guesses.set(input.tick, { x, y });
        if (i <= lead) continue;
        step(s);
        const actual = now(s, hunter), guess = guesses.get(s.tick);
        assert.ok(Math.hypot(actual.x - guess.x, actual.y - guess.y) < 1e-6,
          `tick ${s.tick}: ${JSON.stringify({ guess, actual: { x: actual.x, y: actual.y } })}`);
        const before = p.value();
        const corrected = p.correct(renderedPlayerView(s, hunter.id));
        assert.ok(Math.hypot(before.x - corrected.x, before.y - corrected.y) < 1e-6,
          `correction at tick ${s.tick}: ${JSON.stringify({ before, corrected })}`);
      }

    } finally { p.dispose(); disposePhysics(s); }
  });
}
