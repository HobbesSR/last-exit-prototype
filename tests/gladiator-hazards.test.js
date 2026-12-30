import test from 'node:test';
import assert from 'node:assert/strict';
import { startGame } from '../shared/simulation/tick.ts';
import { disposePhysics, setInput, snapshot, stateOf, step } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';
import { openField } from './helpers/arena.js';
import { now, stagePhysics } from './helpers/scenario.js';

async function scene(kind, options = {}) {
  const trap = { id: 'trap', kind, x: 640, y: 576, homeX: 640, homeY: 576,
    heading: Math.PI, cooldown: 0, offset: kind === 'flame' ? 115 : 0 };
  const { map } = openField(3000, { traps: kind ? [trap] : [], hazards: options.hazards ?? [] });
  const { s, players: [g, p] } = await stagePhysics(map, {
    content: contentById('content-gladiators-1'),
    actors: [
      { role: 'gladiator', kit: 'brawler', bot: false, x: 600, y: 576 },
      { role: 'contestant', bot: false, x: 2400, y: 576 },
      { role: 'contestant', bot: false, x: 2400, y: 150 },
    ],
  });
  return { s, g, p };
}

const life = (s, actor) => now(s, actor).hp + now(s, actor).shield;

for (const kind of ['turret', 'spider']) {
  test(`${kind} ignores a closer gladiator and targets a contestant`, async () => {
    const { s, g, p } = await scene(kind);
    try {
      step(s);
      assert.equal(snapshot(s).traps[0].aiming ?? false, false);
      assert.equal(stateOf(s).traps[0].targetId ?? null, null);
      assert.equal(snapshot(s).projectiles.length, 0);
      const hp = life(s, g);
      assert.ok(startGame(s).room.teleport(p.id, [720, 576]));
      step(s);
      if (kind === 'turret') {
        assert.equal(snapshot(s).traps[0].aiming, true);
        assert.ok(snapshot(s).projectiles[0].dx > 0);
      } else {
        assert.equal(stateOf(s).traps[0].targetId, p.id);
        assert.ok(now(s, p).stun > 0);
      }
      assert.equal(life(s, g), hp);
    } finally { disposePhysics(s); }
  });
}

test('a moving gladiator does not trigger a mine, while a moving contestant does', async () => {
  const { s, g, p } = await scene('mine');
  try {
    setInput(s, g.id, { seq: 1, x: 1 });
    for (let i = 0; i < 5; i++) step(s);
    assert.equal(stateOf(s).traps[0].spent, false);
    assert.ok(startGame(s).room.teleport(p.id, [600, 650]));
    setInput(s, p.id, { seq: 1, y: -1 });
    for (let i = 0; i < 10 && !stateOf(s).traps[0].spent; i++) step(s);
    assert.equal(stateOf(s).traps[0].spent, true);
  } finally { disposePhysics(s); }
});

test('flame and damage strip spare gladiators while damaging contestants', async () => {
  for (const kind of ['flame', 'strip']) {
    const { s, g, p } = await scene(kind === 'strip' ? null : kind, {
      hazards: kind === 'strip' ? [{ x: 550, y: 500, w: 200, h: 200 }] : [],
    });
    try {
      assert.ok(startGame(s).room.teleport(p.id, [560, 576]));
      const beforeG = life(s, g), beforeP = life(s, p);
      for (let i = 0; i < 15; i++) step(s);
      assert.equal(life(s, g), beforeG);
      assert.ok(life(s, p) < beforeP, `${kind} damages the contestant`);
    } finally { disposePhysics(s); }
  }
});

test('the advancing wall still damages a gladiator', async () => {
  const { s, g } = await scene(null);
  try {
    s.content = { ...s.content, hazardGraceTicks: 0 };
    s.timeLimit = 30;
    startGame(s);
    const before = life(s, g);
    for (let i = 0; i < 15; i++) step(s);
    assert.ok(stateOf(s).hazardX > now(s, g).x);
    assert.ok(life(s, g) < before);
  } finally { disposePhysics(s); }
});
