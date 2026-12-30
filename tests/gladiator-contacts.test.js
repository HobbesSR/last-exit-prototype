// #2223/#1973. Strike the seam between two authored wall faces through real motors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { disposePhysics, setInput, step } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';
import { openField } from './helpers/arena.js';
import { now, stagePhysics } from './helpers/scenario.js';

const content = contentById('content-gladiators-1');

async function atWall(kit, targetX) {
  const { map } = openField(2200, { obstacles: [
    { id: 'top', x: 630, y: 176, w: 24, h: 400 },
    { id: 'bottom', x: 630, y: 576, w: 24, h: 400 },
  ] });
  const { s, players: [hunter, target] } = await stagePhysics(map, { content, actors: [
    { role: 'gladiator', kit, bot: false, x: 500, y: 576 },
    { role: 'contestant', bot: false, x: targetX, y: 576 },
    { role: 'contestant', bot: false, x: 1500, y: 200 },
  ] });
  function drive(input = {}) {
    setInput(s, hunter.id, { seq: s.tick + 1, aim: 0, ...input });
    step(s);
    return now(s, hunter);
  }
  return { s, hunter, target, drive };
}

test('uninterrupted jet thrust into a wall seam counts as one hard impact', async () => {
  const { s, drive } = await atWall('pyromaniac', 1200);
  try {
    const start = drive({ ultimate: true });
    const hits = [];
    let g = start;
    while (s.tick + 1 < start.hunter.ultimateUntil) {
      g = drive({ x: -1, attack: true, skill: true });
      if (g.slamAt === s.tick) hits.push(g.hp);
      assert.equal(g.hunter.attackKind, 2, 'only the aura can fire');
      assert.equal(g.build.heat, 0);
      assert.equal(g.hunter.skillAt, 0);
    }
    assert.ok(g.x > start.x && g.x < 630, 'thrust wins over backwards movement and stops at the wall');
    assert.deepEqual(hits, [g.hp]);
    const { impact, jet } = content.gladiators;
    const damage = (jet.ultimateSpeed - impact.safeSpeed) * impact.damagePerSpeed * content.kits.pyromaniac.profile.impactScale;
    assert.ok(Math.abs(start.hp - g.hp - damage) < 1, `lost ${start.hp - g.hp}, expected ${damage}`);
  } finally { disposePhysics(s); }
});

test('a fast glancing jet slides safely down the wall', async t => {
  const { s, drive } = await atWall('pyromaniac', 1200);
  t.after(() => disposePhysics(s));
  const start = drive({ ultimate: true, aim: 1.1 });
  let g = start;
  for (let i = 0; i < 14; i++) g = drive({ aim: 1.1 });
  assert.ok(g.x > 610 && g.x < 630 && g.y - start.y > 300);
  assert.equal(g.hp, start.hp);
});

for (const steps of [2, 13]) {
  test(`leaving the wall for ${steps} walking ticks and dashing back makes a new impact`, async t => {
    const { s, drive } = await atWall('brawler', 1200);
    t.after(() => disposePhysics(s));
    const hits = [];
    let contactX;
    for (let i = 0; i < 45; i++) {
      const g = drive({ skill: i === 0 || i === 36, x: i >= 8 && i < 8 + steps ? -1 : 0 });
      if (i === 7) contactX = g.x;
      if (i === 35 && steps === 2) {
        const gap = contactX - g.x;
        assert.ok(gap > 0 && gap < 24, `gap ${gap} stays inside Rapier's prediction distance`);
      }
      if (g.slamAt === s.tick) hits.push(g.hp);
    }
    assert.equal(hits.length, 2);
    assert.ok(hits[1] < hits[0]);
  });
}

test('a charged punch launches into a wall and credits the impact to the Brawler', async () => {
  const { s, hunter, target, drive } = await atWall('brawler', 570);
  try {
    target.hp = 64;
    for (let i = 0; i <= content.gladiators.punch.chargeTicks; i++) drive({ attack: true });
    const punched = now(s, target);
    assert.ok(punched.hp > 0 && punched.hp < 64, 'the punch alone was not lethal');
    for (let i = 0; i < 6 && now(s, target).status === 'active'; i++) drive();
    assert.equal(now(s, target).slamAt, s.tick);
    assert.equal(now(s, target).status, 'eliminated');
    assert.equal(now(s, hunter).kills, 1);
    assert.equal(now(s, hunter).build.banked, 1);
  } finally { disposePhysics(s); }
});

test('a Brawler bot angles a lunge into the side wall without sailing past the runner', async t => {
  const { map } = openField(2200, { obstacles: [
    { id: 'side', x: 561, y: 631, w: 150, h: 16 },
  ] });
  const { s, players: [hunter, runner] } = await stagePhysics(map, { content, actors: [
    { role: 'gladiator', kit: 'brawler', x: 500, y: 576 },
    { role: 'contestant', bot: false, x: 570, y: 602 },
  ] });
  t.after(() => disposePhysics(s));
  step(s);
  assert.ok(now(s, hunter).heading > Math.atan2(26, 70), 'lead the launch toward the wall');
  const punched = now(s, runner).hp;
  assert.ok(punched < runner.hp);
  step(s);
  assert.equal(now(s, runner).slamAt, s.tick);
  assert.ok(now(s, runner).hp < punched);
});
