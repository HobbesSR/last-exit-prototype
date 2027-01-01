// #2223. In this seed, the first seat can buy rows 4 and 5 in two drafts.
// Exercise the same offers with each kit and verify what the combinations actually do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { disposePhysics, playerView, setInput, snapshot, step } from '../shared/simulation.ts';
import { contentById, defaultContent } from '../shared/simulation/content.ts';
import { CardId, KIT_CARD_COUNT, cardGuide } from '../shared/gladiator-cards.ts';
import { openField } from './helpers/arena.js';
import { now, stagePhysics } from './helpers/scenario.js';

const gladiators = contentById('content-gladiators-1');

test('every Rust card ID names its station upgrade and stat slot', () => {
  const tuning = gladiators.gladiators;
  const names = new Set();
  assert.equal(tuning.cardHealth.length, tuning.cardPower.length);
  for (const kit of Object.keys(gladiators.kits)) {
    for (let id = 0; id < tuning.cardHealth.length; id++) {
      const { name, stat, slot } = cardGuide(kit, id, tuning);
      const key = name.toUpperCase().replaceAll(' ', '_');
      assert.equal(CardId[key], id, `${kit}: ${name}`);
      assert.ok(stat.includes(`+${tuning.cardHealth[id]} HP`));
      assert.equal(Boolean(slot), id < KIT_CARD_COUNT);
      names.add(key);
    }
  }
  assert.deepEqual(names, new Set(Object.keys(CardId)));
});

async function upgraded(t, kit, positions, obstacles = [], { content = gladiators, seed = 5, picks = [4, 5] } = {}) {
  const stations = [{ id: 'st', nodeId: 'st', x: 500, y: 576 }];
  const { map } = openField(2200, { stations, obstacles });
  const { s, players: [hunter, support, a, b, first, second, bystander] } = await stagePhysics(map, {
    content, seed, actors: [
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
  function pick(id) {
    const { offer, cards } = now(s, hunter).build;
    const column = offer.indexOf(id);
    assert.ok(column >= 0, `expected card ${id} in [${offer}] for seed ${seed}`);
    return send({ draft: 1 + 3 * cards.length + column });
  }
  for (const id of picks) pick(id);
  assert.deepEqual(now(s, hunter).build.cards, picks);
  return { s, hunter, first, second, bystander, send, pick };
}

test('Pilot ring catches a runner behind the jet and Blowdown spends a hot release once', async t => {
  const { s, first, second, send } = await upgraded(t, 'pyromaniac', [[440, 576], [685, 686]]);
  let g = send({ attack: true, skill: true });
  assert.ok(now(s, first).maxHp < 100);
  for (let i = 0; i < 40 && g.build.heat < 78; i++) g = send({ attack: true });
  step(s); // Missing input while hot must leave the vent available for a real release.
  assert.equal(now(s, second).hp, 100);
  const burst = send();
  assert.equal(burst.hunter.attackKind, 3);
  assert.equal(burst.hunter.attackAt, s.tick);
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

test('Feed pawl displays the scheduled barrel time even when another rank arrives mid-reload', async t => {
  // Make the reload longer than two shot cooldowns so it controls the empty-gun clock.
  const content = structuredClone(gladiators);
  content.gladiators.winch.reload = 50;
  const { s, hunter, send, pick } = await upgraded(t, 'hook', [[1100, 576]], [], {
    content, seed: 2, picks: [CardId.FEED_PAWL],
  });
  const fired = send({ attack: true });
  const next = fired.build.reloadUntil;
  assert.equal(next - s.tick, 41);
  pick(CardId.FEED_PAWL);
  while (s.tick < fired.hunter.attackAt + fired.attackCd - 1) send();
  const own = playerView(s, hunter.id).self;
  assert.equal(own.hunter.attackAt, 0, 'the public tell expired');
  assert.equal(own.attackCd, 1, 'the client still knows when the next shot is ready');
  assert.equal(own.build.attackTotal, fired.attackCd);
  const empty = send({ attack: true });
  assert.equal(empty.build.ammo, 0);
  assert.equal(empty.build.reloadUntil, next);
  assert.equal(empty.build.attackTotal, 41, 'rank one already started this barrel');
  while (s.tick < next - 1) send();
  const again = send({ attack: true });
  assert.equal(again.build.ammo, 0);
  assert.equal(again.build.reloadUntil - s.tick, 35);
  assert.equal(again.build.attackTotal, 35, 'the next barrel starts at rank two');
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

test('a late Brawler cannot one-shot a healthy runner or cycle full steps off one hit', async t => {
  const content = structuredClone(defaultContent());
  // Fold a late build's damage ranks into one real pick.
  content.gladiators.cardPower[CardId.CROSS_STEP] = 1.5;
  const wall = { id: 'wall', x: 630, y: 260, w: 24, h: 450 };
  const { s, first, send } = await upgraded(t, 'brawler', [[570, 576]], [wall], {
    content, seed: 2, picks: [CardId.CROSS_STEP],
  });
  const { chargeTicks, maximumDamage, impactCap } = content.gladiators.punch;
  for (let i = 0; i < chargeTicks; i++) send({ attack: true });
  const full = send({ attack: true, skill: true, x: 1 });
  assert.equal(now(s, first).hp, 100 - maximumDamage);
  assert.equal(full.cooldown, full.build.skillTotal - Math.floor(full.build.skillTotal / 4));
  assert.ok(full.build.followUntil > s.tick);
  const quick = send({ skill: true, x: -1 });
  assert.equal(quick.cooldown, full.cooldown - 1);
  assert.equal(quick.build.followUntil, 0);
  assert.equal(quick.hunter.boostUntil - s.tick, Math.floor(content.kits.brawler.profile.skillTicks / 2));
  for (let i = 0; i < 5; i++) {
    const rejected = send({ skill: true, x: -1 });
    assert.ok(rejected.hunter.boostUntil <= quick.hunter.boostUntil, 'no chain of extra steps');
  }
  const runner = now(s, first);
  assert.ok(runner.slamAt);
  assert.equal(runner.hp, 100 - maximumDamage - impactCap);
  assert.equal(runner.status, 'active');
});

for (const [timing, secondX] of [['together', 570], ['on different ticks', 555]]) {
  test(`Transfer plate spares both Scissor step targets when they slam ${timing}`, async t => {
    const content = structuredClone(defaultContent());
    content.gladiators.cardPower[CardId.TRANSFER_PLATE] = 0.9;
    const { chargeTicks, maximumDamage, impactCap } = content.gladiators.punch;
    const wall = { id: 'wall', x: 625, y: 260, w: 24, h: 450 };
    // The bystander is within splash range of the first wall impact only.
    const positions = [[570, 563], [secondX, 589], [595, 456]];
    const { s, first, second, bystander, send } = await upgraded(t, 'brawler', positions, [wall], {
      content, seed: 46, picks: [CardId.SCISSOR_STEP, CardId.TRANSFER_PLATE],
    });
    for (let i = 0; i < chargeTicks; i++) send({ attack: true });
    const punch = send({ attack: true, skill: true, x: 1 });
    assert.equal(punch.hunter.attackKind, 4);
    for (const runner of [first, second]) assert.equal(now(s, runner).hp, 100 - maximumDamage);
    assert.equal(now(s, bystander).hp, 100);
    for (let i = 0; i < 5; i++) send();
    for (const runner of [first, second]) {
      const after = now(s, runner);
      assert.ok(after.slamAt);
      assert.equal(after.hp, 100 - maximumDamage - impactCap);
      assert.equal(after.status, 'active');
    }
    assert.equal(now(s, first).slamAt === now(s, second).slamAt, timing === 'together');
    assert.ok(Math.abs(now(s, bystander).hp - (100 - 0.65 * impactCap)) < 1);
  });
}

test('Flywheel restores one Hammer run lunge and leaves the weapon recovery in place', async t => {
  const walls = [
    { id: 'east', x: 610, y: 460, w: 20, h: 220 },
    { id: 'south', x: 350, y: 686, w: 250, h: 20 },
  ];
  const { s, first, second, send } = await upgraded(t, 'brawler', [[570, 576], [500, 646]], walls,
    { content: defaultContent(), picks: [CardId.FLYWHEEL] });
  assert.equal(send({ ultimate: true }).hunter.lunges, 3);
  const hit = send({ attack: true });
  assert.equal(hit.hunter.lunges, 2);
  const ready = s.tick + hit.attackCd;
  send();
  const impact = send();
  assert.equal(now(s, first).slamAt, s.tick);
  assert.equal(impact.hunter.lunges, 3);
  assert.equal(send({ attack: true }).hunter.lunges, 3, 'a fresh press is still on cooldown');
  while (s.tick < ready - 1) send();
  assert.equal(send({ attack: true, aim: Math.PI / 2 }).hunter.lunges, 2);
  send();
  const again = send();
  assert.equal(now(s, second).slamAt, s.tick);
  assert.equal(again.hunter.lunges, 2, 'a second slam grants no further lunge');
  assert.equal(again.attackCd, hit.attackCd - 2);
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
