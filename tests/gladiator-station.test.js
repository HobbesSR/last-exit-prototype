import test from 'node:test';
import assert from 'node:assert/strict';
import { disposePhysics, playerView, setInput, snapshot, step } from '../shared/simulation.ts';
import { roomOf } from '../shared/simulation/tick.ts';
import { contentById, defaultContent } from '../shared/simulation/content.ts';
import { CardId, DRAFT_COLUMNS } from '../shared/wire-schema.generated.ts';
import { openField } from './helpers/arena.js';
import { identifyItems } from './helpers/item-identity.js';
import { nextSeq, now, stagePhysics } from './helpers/scenario.js';

const stations = [500, 2000, 3500].map((x, i) => ({ id: `st${i}`, nodeId: `n${i}`, x, y: 576 }));

async function scene(set = contentById('content-gladiators-1'), transitTicks = 20) {
  const { map } = openField(4400, { stations: structuredClone(stations) });
  const content = { ...set, transitTime: { base: transitTicks, perUnit: 0 } };
  const { s, players: [g, other, shooter, victim, survivor, victim2] } = await stagePhysics(map, { content, actors: [
    { role: 'gladiator', kit: 'brawler', bot: false, x: 500, y: 576 },
    { role: 'gladiator', kit: 'frost', bot: false, x: 2000, y: 576 },
    { role: 'contestant', bot: false, x: 3000, y: 300 },
    { role: 'contestant', bot: false, x: 3040, y: 300 },
    { role: 'contestant', bot: false, x: 4200, y: 150 },
    { role: 'contestant', bot: false, x: 3040, y: 400 },
  ] });
  victim.hp = 1;
  victim2.hp = 1;
  survivor.hp = 1;
  g.hp = 1;
  shooter.inventory[0] = { kind: 'weapon', weaponType: 'pistol', ammo: 40, instanceId: 'pistol', lineageId: 'pistol' };
  identifyItems(s);
  const send = (p, input = {}) => { setInput(s, p.id, { seq: nextSeq(s, p), ...input }); step(s); };
  const advance = n => { for (let i = 0; i < n; i++) step(s); };
  return { s, g, other, shooter, victim, survivor, victim2, send, advance };
}

async function withDeath(fn, set) {
  const game = await scene(set);
  const { s, shooter, victim, send, advance } = game;
  try {
    send(shooter, { attack: true, aim: 0 });
    advance(5);
    assert.equal(now(s, victim).status, 'eliminated');
    await fn(game);
  } finally { disposePhysics(s); }
}

test('the original gladiator set still banks a three-card draft for each hunter', async () => {
  await withDeath(({ s, g, other }) => {
    for (const hunter of [g, other]) {
      const p = now(s, hunter);
      assert.equal(p.build.banked, 1);
      assert.equal(p.build.offer.length, 3);
      assert.equal(new Set(p.build.offer).size, 3);
      assert.deepEqual(p.build.cards, []);
      assert.equal(p.level, 1);
    }
  });
});

test('station E does not travel and draft choices reject stale and out-of-range inputs', async () => {
  await withDeath(({ s, g, send }) => {
    const first = now(s, g).build.offer[0];
    send(g, { interact: true });
    assert.equal(now(s, g).status, 'active');
    assert.ok(Math.abs(now(s, g).x - 500) < 2);
    send(g, { draft: 4 });
    assert.equal(now(s, g).build.banked, 1);
    send(g, { draft: 1 });
    assert.deepEqual(now(s, g).build.cards, [first]);
    assert.equal(now(s, g).build.banked, 0);
    send(g, { draft: 1 });
    assert.deepEqual(now(s, g).build.cards, [first]);
  });
});

test('recover channels at a station and movement interrupts it', async () => {
  const { s, g, send, advance } = await scene();
  try {
    send(g, { recover: true });
    assert.ok(now(s, g).build.recoverUntil > s.tick);
    send(g, { x: 1 });
    assert.equal(now(s, g).build.recoverUntil, 0);
    send(g, { recover: true });
    advance(55);
    assert.equal(now(s, g).hp, now(s, g).maxHp);
  } finally { disposePhysics(s); }
});

test('a station stays lit while attended and briefly after the hunter disengages', async t => {
  const { s, g, shooter, survivor, send, advance } = await scene(defaultContent());
  t.after(() => disposePhysics(s));
  const hold = s.content.gladiators.stationLightTicks;
  const lights = () => snapshot(s).litStations;
  send(shooter, { stationOpen: true });
  assert.equal(lights(), undefined);
  for (let tick = 0; tick <= hold; tick++) send(g, { stationOpen: true });
  assert.deepEqual(lights(), ['st0']);
  assert.equal(playerView(s, survivor.id).litStations, undefined, 'outside transport reach');
  assert.equal(now(s, g).status, 'active');
  advance(hold);
  assert.deepEqual(lights(), ['st0']);
  advance(1);
  assert.equal(lights(), undefined);
  send(g, { recover: true });
  advance(hold + 1);
  assert.deepEqual(lights(), ['st0'], 'a channel by itself keeps the station bright');
  assert.ok(roomOf(s).teleport(g.id, [950, 576]));
  for (let tick = 0; tick < hold; tick++) send(g, { stationOpen: true });
  assert.deepEqual(lights(), ['st0'], 'the final tick of the recovery grace period');
  send(g, { stationOpen: true });
  assert.equal(lights(), undefined, 'an out-of-range panel cannot keep the lamp on');
});

test('an instant trip lights the destination for the arrival grace period', async t => {
  const { s, g, send, advance } = await scene(defaultContent(), 0);
  t.after(() => disposePhysics(s));
  send(g, { transit: 'st2' });
  assert.equal(now(s, g).status, 'active');
  assert.ok(Math.abs(now(s, g).x - 3500) < 100);
  advance(s.content.gladiators.stationLightTicks - 1);
  assert.deepEqual(snapshot(s).litStations, ['st0', 'st2']);
  advance(1);
  assert.deepEqual(snapshot(s).litStations, ['st0']);
});

test('explicit station destination lights through the journey and the same grace period after landing', async () => {
  const { s, g, other, send, advance } = await scene(defaultContent());
  try {
    send(g, { interact: true });
    assert.equal(now(s, g).status, 'active');
    send(g, { transit: 'st2' });
    assert.equal(now(s, g).status, 'transit');
    const departed = s.tick;
    assert.equal(now(s, g).transit.arriveAt, departed + 20);
    const own = playerView(s, g.id);
    assert.equal(own.self.status, 'transit');
    assert.equal(own.litStations, undefined);
    assert.deepEqual(own.self.journey, { x: 500, y: 576, toX: 3500, toY: 576, started: departed, until: departed + 20 });
    assert.equal(own.players.length, 0, 'traveller cannot see dynamic actors');
    assert.ok(!own.bodies.some(b => b.owner.kind === 'actor'), 'traveller receives no actor bodies');
    const observer = playerView(s, other.id);
    assert.equal(observer.self.journey, undefined);
    assert.deepEqual(observer.litStations, ['st0', 'st2']);
    assert.ok(!observer.players.some(p => p.playerIdx === s.players.indexOf(g)), 'other players cannot see traveller');
    advance(19);
    assert.equal(now(s, g).status, 'transit');
    assert.deepEqual(snapshot(s).litStations, ['st0', 'st2']);
    advance(1);
    assert.equal(now(s, g).status, 'active');
    assert.ok(Math.abs(now(s, g).x - 3500) < 100);
    advance(s.content.gladiators.stationLightTicks - 1);
    assert.deepEqual(snapshot(s).litStations, ['st2']);
    advance(1);
    assert.equal(snapshot(s).litStations, undefined);
  } finally { disposePhysics(s); }
});


test('spending an exit with a charged battery gives no draft', async t => {
  const { s, survivor, g, other, send, advance } = await scene();
  t.after(() => disposePhysics(s));
  Object.assign(survivor, { x: s.map.exit.x, y: s.map.exit.y });
  survivor.inventory[0] = { kind: 'cell', charge: 1, instanceId: 'charged', lineageId: 'charged' };
  identifyItems(s);
  send(survivor, { interact: true });
  advance(s.content.channelTicks);
  assert.equal(now(s, survivor).status, 'escaped');
  for (const hunter of [g, other]) {
    assert.equal(now(s, hunter).build.banked, 0);
    assert.deepEqual(now(s, hunter).build.offer, []);
  }
});

test('a hunter in transit still earns a draft when a contestant dies', async () => {
  const { s, g, other, shooter, victim, send, advance } = await scene();
  try {
    send(g, { transit: 'st2' });
    assert.equal(now(s, g).status, 'transit');
    send(shooter, { attack: true, aim: 0 });
    advance(5);
    assert.equal(now(s, victim).status, 'eliminated');
    assert.equal(now(s, g).status, 'transit');
    assert.equal(now(s, g).build.banked, 1);
    assert.equal(now(s, other).build.banked, 1);
  } finally { disposePhysics(s); }
});

test('a draft cannot be spent away from a station', async () => {
  await withDeath(({ s, g, send }) => {
    for (let i = 0; i < 80; i++) send(g, { x: 1 });
    assert.ok(now(s, g).x > 650);
    send(g, { draft: 1 });
    assert.equal(now(s, g).build.banked, 1);
    assert.deepEqual(now(s, g).build.cards, []);
  });
});




test('banked drafts survive a pick and stale selections cannot spend the next offer', async () => {
  await withDeath(({ s, g, shooter, victim2, send, advance }) => {
    advance(30);
    assert.ok(roomOf(s).teleport(shooter.id, [3000, 400]));
    advance(1);
    send(shooter, { attack: true, aim: 0 });
    advance(5);
    assert.equal(now(s, victim2).status, 'eliminated');
    assert.equal(now(s, g).build.banked, 2);
    const hand = now(s, g).build.offer;
    const checkPair = cards => {
      assert.equal(cards.length, 2);
      assert.equal(cards.filter(id => id < CardId.CRASH_CAGE).length, 1, 'one kit and one shared card');
    };
    checkPair(hand);
    send(g, { draft: 3 });
    assert.deepEqual(now(s, g).build.offer, hand, 'third column is reserved, not offered');
    const first = hand[1];
    send(g, { draft: 2 });
    const next = now(s, g).build.offer;
    checkPair(next);
    assert.equal(now(s, g).build.banked, 1);
    send(g, { draft: 1 });
    assert.deepEqual(now(s, g).build.cards, [first]);
    assert.deepEqual(now(s, g).build.offer, next);
    assert.equal(now(s, g).build.banked, 1);
    send(g, { draft: 1 + DRAFT_COLUMNS });
    assert.deepEqual(now(s, g).build.cards, [first, next[0]]);
    assert.equal(now(s, g).build.banked, 0);
  }, defaultContent());
});

test('recovery leaves a hunter vulnerable and earned cards and banks survive respawn', async () => {
  await withDeath(({ s, g, other, shooter, victim2, survivor, send, advance }) => {
    advance(30);
    assert.ok(roomOf(s).teleport(shooter.id, [3000, 400]));
    advance(1);
    send(shooter, { attack: true, aim: 0 });
    advance(5);
    assert.equal(now(s, victim2).status, 'eliminated');
    send(g, { draft: 1 });
    const cards = now(s, g).build.cards;
    const offer = now(s, g).build.offer;
    advance(30);
    assert.ok(roomOf(s).teleport(shooter.id, [450, 576]));
    advance(1);
    send(g, { recover: true });
    assert.ok(now(s, g).build.recoverUntil > s.tick);
    const hp = now(s, g).hp;
    send(shooter, { attack: true, aim: 0 });
    advance(5);
    assert.ok(now(s, g).hp < hp, 'recovery does not protect against damage');
    for (let i = 0; i < 150 && now(s, g).status === 'active'; i++) {
      if (i % 20 === 0) send(shooter, { attack: true, aim: 0 });
      else advance(1);
    }
    assert.equal(now(s, g).status, 'respawning');
    assert.deepEqual(now(s, g).build.cards, cards);
    assert.deepEqual(now(s, g).build.offer, offer);
    assert.equal(now(s, g).build.banked, 1);
    const deadline = now(s, g).respawnAt;
    const down = { playerIdx: s.players.indexOf(g), down: true };
    const up = { playerIdx: s.players.indexOf(other), down: false };
    assert.deepEqual(playerView(s, survivor.id).hunters, [down, up], 'a distant contestant learns only roster status');
    assert.deepEqual(playerView(s, null).hunters, [down, up], 'directed views omit exact times');
    assert.deepEqual(playerView(s, other.id).hunters, [{ ...down, respawnAt: deadline }, up]);
    advance(30);
    assert.ok(roomOf(s).teleport(shooter.id, [4160, 150]));
    advance(1);
    send(shooter, { attack: true, aim: 0 });
    advance(5);
    assert.equal(now(s, survivor).status, 'eliminated');
    assert.equal(now(s, g).respawnAt, deadline, 'another death cannot move the return time');
    assert.equal(now(s, g).build.banked, 2, 'even a fallen hunter gets a draft');
    for (let i = 0; i < 1000 && now(s, g).status !== 'active'; i++) advance(1);
    assert.equal(now(s, g).status, 'active');
    assert.deepEqual(playerView(s, other.id).hunters, [{ ...down, down: false }, up]);
    assert.deepEqual(now(s, g).build.cards, cards);
    assert.deepEqual(now(s, g).build.offer, offer);
    assert.equal(now(s, g).build.banked, 2);
  });
});

test('a personal hunter kill earns the same single draft and no automatic growth', async () => {
  const { map } = openField(4400, { stations: structuredClone(stations) });
  const { s, players: [hunter, other, victim] } = await stagePhysics(map, {
    content: contentById('content-gladiators-1'),
    actors: [
      { role: 'gladiator', kit: 'pyromaniac', bot: false, x: 500, y: 576 },
      { role: 'gladiator', kit: 'brawler', bot: false, x: 2000, y: 576 },
      { role: 'contestant', bot: false, x: 550, y: 576 },
      { role: 'contestant', bot: false, x: 4200, y: 150 },
    ],
  });
  victim.hp = 1;
  try {
    step(s);
    const initialMaxHp = now(s, hunter).maxHp;
    for (let i = 0; i < 20 && now(s, victim).status === 'active'; i++) {
      setInput(s, hunter.id, { seq: nextSeq(s, hunter), attack: true, aim: 0 });
      step(s);
    }
    assert.equal(now(s, victim).status, 'eliminated');
    assert.equal(now(s, hunter).kills, 1);
    assert.equal(now(s, hunter).level, 1);
    assert.equal(now(s, hunter).maxHp, initialMaxHp);
    assert.equal(now(s, hunter).build.banked, 1);
    assert.equal(now(s, other).build.banked, 1);
    assert.deepEqual(now(s, hunter).build.cards, []);
  } finally { disposePhysics(s); }
});
