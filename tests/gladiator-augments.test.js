// #2223. In this seed, the first seat can buy rows 4 and 5 in two drafts.
// Exercise the same offers with each kit and verify what the combinations actually do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { disposePhysics, setInput, snapshot, step } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';
import { openField } from './helpers/arena.js';
import { now, stagePhysics } from './helpers/scenario.js';

async function upgraded(t, kit, positions, obstacles = []) {
  const stations = [{ id: 'st', nodeId: 'st', x: 500, y: 576 }];
  const { map } = openField(2200, { stations, obstacles });
  const content = contentById('content-gladiators-1');
  const { s, players: [hunter, support, a, b, first, second] } = await stagePhysics(map, {
    content, seed: 5, actors: [
      { role: 'gladiator', kit, bot: false, x: 500, y: 576 },
      { role: 'gladiator', kit: 'pyromaniac', bot: false, x: 1600, y: 576 },
      { role: 'contestant', bot: false, x: 1700, y: 556 },
      { role: 'contestant', bot: false, x: 1700, y: 596 },
      ...positions.map(([x, y]) => ({ role: 'contestant', bot: false, x, y })),
    ],
  });
  t.after(() => disposePhysics(s));
  a.hp = b.hp = 1;
  setInput(s, support.id, { seq: 1, attack: true, aim: 0 });
  step(s);
  function send(input = {}) {
    setInput(s, hunter.id, { seq: s.tick + 1, aim: 0, ...input });
    step(s);
    return now(s, hunter);
  }
  assert.equal(now(s, hunter).build.banked, 2);
  for (const id of [4, 5]) {
    const { offer, cards } = now(s, hunter).build;
    const column = offer.indexOf(id);
    assert.ok(column >= 0);
    send({ draft: 1 + 3 * cards.length + column });
  }
  assert.deepEqual(now(s, hunter).build.cards, [4, 5]);
  return { s, first, second, send };
}

test('Pilot ring catches a runner behind the jet and Blowdown spends a hot release once', async t => {
  const { s, first, second, send } = await upgraded(t, 'pyromaniac', [[440, 576], [685, 686]]);
  let g = send({ attack: true, skill: true });
  assert.ok(now(s, first).maxHp < 100);
  for (let i = 0; i < 40 && g.build.heat < 75; i++) g = send({ attack: true });
  assert.equal(now(s, second).hp, 100);
  assert.equal(send().hunter.attackKind, 3);
  const burnt = now(s, second).hp;
  assert.ok(burnt < 100);
  send({ attack: true });
  send();
  assert.equal(now(s, second).hp, burnt);
});

test('Snowball spreads a mark and Snap thaw accelerates Shatter on a full stack', async t => {
  const { s, first, second, send } = await upgraded(t, 'frost', [[640, 576], [640, 640]]);
  for (let i = 0; i < 30 && now(s, first).frost !== 3; i++) send({ attack: true });
  assert.equal(now(s, second).frost, 1);
  assert.ok(now(s, second).hp < 100);
  assert.equal(send({ skill: true }).cooldown, 20);
});

test('Through shot penetrates the first runner and Breech cam reloads at standoff', async t => {
  const { s, first, second, send } = await upgraded(t, 'hook', [[730, 576], [800, 576]]);
  send({ skill: true });
  let g = send();
  for (let i = 0; i < 50 && now(s, first).x - g.x > 78; i++) g = send();
  assert.equal(snapshot(s).tethers.length, 1);
  g = send({ attack: true });
  const fired = g.hunter.attackAt;
  assert.equal(g.build.ammo, 1);
  assert.ok(now(s, first).hp < now(s, second).hp && now(s, second).hp < 100);
  for (let i = 0; i < 18 && snapshot(s).tethers.length; i++) g = send();
  assert.equal(g.build.ammo, 2);
  assert.ok(g.attackCd <= 1);
  assert.ok(s.tick < fired + 23, 'completed before the normal reload');
});

test('Scissor step launches two runners and Flywheel readies the next punch on impact', async t => {
  const wall = { id: 'wall', x: 610, y: 460, w: 20, h: 220 };
  const { s, first, second, send } = await upgraded(t, 'brawler', [[570, 563], [570, 589]], [wall]);
  send({ x: 1, skill: true, attack: true });
  const punch = send();
  assert.equal(punch.hunter.attackKind, 4);
  assert.ok(punch.attackCd > 1);
  let g = punch;
  for (let i = 0; i < 4 && !now(s, first).slamAt; i++) g = send();
  assert.equal(now(s, first).slamAt, s.tick);
  assert.equal(now(s, second).slamAt, s.tick);
  assert.ok(g.attackCd <= 1);
});
