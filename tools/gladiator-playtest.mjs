// #2223, 12.1. Step the actual room or staged encounters with no sockets or wall clock.
// node tools/gladiator-playtest.mjs hunts 9,4217 [results.json]
// node tools/gladiator-playtest.mjs duels 9,4217 [results.json] [gap=200] [picks=12] [shield-projector|throwable id]
// node tools/gladiator-playtest.mjs pursuits 9,4217 [results.json] [starting gap, default 325]
// node tools/gladiator-playtest.mjs slams 9 [results.json]
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createMatch } from '../server/match.js';
import { defaultContent } from '../shared/simulation/content.ts';
import { throwableTuning, weaponVariant } from '../shared/simulation/item-catalogue.ts';
import { TOOL_SLOT } from '../shared/equipment.ts';
import { CardId, KIT_CARD_COUNT } from '../shared/gladiator-cards.ts';
import { disposePhysics, setInput, stateOf, step } from '../shared/simulation.ts';
import { roomOf } from '../shared/simulation/tick.ts';
import { openField } from '../tests/helpers/arena.js';
import { identifyItems } from '../tests/helpers/item-identity.js';
import { now, stagePhysics } from '../tests/helpers/scenario.js';
import { acquireMachineLock } from '../tests/helpers/machine-lock.js';

const content = defaultContent();
const kits = Object.keys(content.kits);
const size = { zoneWidth: 24, zoneHeight: 12 };
const distance = (a, b) => Math.hypot(b.y - a.y, b.x - a.x);
const face = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);

/** Rotate the bench so all four kits get turns on the same map at three seats. */
async function hunt(seed, bench) {
  const gladiators = kits.filter(kit => kit !== bench).map(kit => ({ name: kit, kit }));
  const roster = { ...content.roster, gladiators };
  const match = await createMatch(seed, size, undefined, { ...content, roster });
  try {
    match.start();
    const hunters = gladiators.map(({ kit }) => ({ kit, attacks: 0, skills: 0, ultimates: 0, trips: 0,
      firstContact: null, firstCast: null, firstPick: null, firstKill: null, closest: Infinity,
      active: 0, nearby: 0, healing: 0, idle: 0 }));
    const anchors = new Map();
    let frame, runnerSlams = 0;
    while (match.advance()) {
      frame = stateOf(match.diagnosticState);
      runnerSlams += frame.players.filter(p => p.role === 'contestant' && p.slamAt === frame.tick).length;
      const runners = frame.players.filter(p => p.role === 'contestant' && p.status === 'active');
      for (const p of frame.players) {
        if (!p.build) continue;
        const row = hunters.find(entry => entry.kit === p.kit);
        const h = p.hunter;
        const anchor = anchors.get(p.id);
        if (p.status === 'active') {
          row.active++;
          if (anchor && distance(p, anchor) < 40) {
            if (frame.tick - anchor.tick >= 100) row.idle++;
          } else anchors.set(p.id, { x: p.x, y: p.y, tick: frame.tick });
          // Proximity is independent of cover. Record the first actual cast separately.
          const closest = Math.min(...runners.map(r => distance(p, r)));
          row.closest = Math.min(row.closest, closest);
          if (closest < 350) {
            row.firstContact ??= frame.tick;
            row.nearby++;
          }
        } else anchors.delete(p.id);
        if (h.attackAt === frame.tick) row.attacks++;
        if (h.skillAt === frame.tick) row.skills++;
        if (h.ultimateAt === frame.tick) row.ultimates++;
        if (row.attacks || row.skills || row.ultimates) row.firstCast ??= frame.tick;
        if (p.journey?.started === frame.tick) row.trips++;
        if (p.build.recoverUntil > frame.tick) row.healing++;
        if (p.build.cards.length) row.firstPick ??= frame.tick;
        if (p.kills) row.firstKill ??= frame.tick;
        Object.assign(row, { kills: p.kills, deaths: p.build.deaths, picks: p.build.cards.length, bank: p.build.banked,
          hp: p.hp, hitDamaged: p.hitDamaged ?? 0, cards: p.build.cards });
      }
    }
    const count = status => frame.players.filter(p => p.role === 'contestant' && p.status === status).length;
    const active = count('active'), escaped = count('escaped'), eliminated = count('eliminated'), stranded = count('stranded');
    assert.equal(escaped + eliminated + stranded, roster.contestants.length, 'every contestant accounted for at the end');
    for (const h of hunters) assert.equal(h.picks + h.bank, eliminated, 'one draft per elimination');
    return { seed, bench, ticks: frame.tick, active, escaped, eliminated, stranded, runnerSlams, hunters };
  } finally { match.dispose(); }
}

function arm(player, weaponType, tier, tool) {
  if (!weaponType) return;
  const rule = weaponVariant(content, weaponType, tier)?.magazine ?? content.reloading.weapons[weaponType];
  function equip(slot, item) {
    const id = player.id + '-' + slot;
    player.inventory[slot] = { ...item, instanceId: id, lineageId: id };
  }
  equip(0, { kind: 'weapon', weaponType, quality: tier, ammo: rule.magazine });
  player.reserves[rule.family] = rule.magazine * 3;
  if (tool === 'shield-projector') {
    equip(1, { kind: 'cell', charge: 3, capacity: 3 });
    equip(TOOL_SLOT, { kind: 'tool', tool });
  } else if (tool) {
    equip(TOOL_SLOT, { kind: 'tool', tool, count: throwableTuning(tool).stackCapacity });
  }
}

// Give the normal planner one fleeing opponent for ten seconds in open space.
// The runner heads east or alternates diagonals, firing back when armed.
async function pursuit(seed, kit, weave, armed) {
  const { map } = openField(4800);
  const { s, players: [hunter, contestant] } = await stagePhysics(map, {
    seed, content, actors: [
      { role: 'gladiator', kit, x: 600, y: 576 },
      { role: 'contestant', bot: false, x: 600 + gap, y: 576 },
    ],
  });
  try {
    if (armed) {
      arm(contestant, 'pistol', 1);
      identifyItems(s);
    }
    let g = hunter, runner = contestant;
    let firstHit = null, attacks = 0, skills = 0, ultimates = 0, locks = 0;
    let closest = gap;
    const leg = 15 + seed % 8;
    while (s.tick < 200) {
      const y = weave ? (Math.floor(s.tick / leg) % 2 ? -.6 : .6) : 0;
      setInput(s, contestant.id, { seq: s.tick + 1, x: weave ? .8 : 1, y, aim: face(runner, g), attack: armed });
      step(s);
      const { players } = stateOf(s);
      g = players[s.players.indexOf(hunter)];
      runner = players[s.players.indexOf(contestant)];
      if (g.hunter.attackAt === s.tick) attacks++;
      if (g.hunter.skillAt === s.tick) skills++;
      if (g.hunter.ultimateAt === s.tick) ultimates++;
      if (g.build.lockedUntil === s.tick + content.gladiators.jet.lockTicks) locks++;
      if (runner.hp < contestant.hp) firstHit ??= s.tick;
      if (runner.status !== 'active' || g.status !== 'active') break;
      closest = Math.min(closest, distance(g, runner));
    }
    return { seed, kit, gap, weave, armed, ticks: s.tick, firstHit, closest, attacks, skills, ultimates, locks,
      runnerHp: runner.hp, hunterHp: g.hp, won: runner.status === 'eliminated' && g.status === 'active' };
  } finally { disposePhysics(s); }
}

// Slide the wall along the launch path a unit at a time. The same charged
// punch should lose impact damage gradually as the runner brakes.
async function slam(seed, separation, aim) {
  const wall = { id: 'face', x: 570 + separation, y: 150, w: 20, h: 820 };
  const { map } = openField(2200, { obstacles: [wall] });
  const { s, players: [hunter, runner] } = await stagePhysics(map, {
    seed, content, actors: [
      { role: 'gladiator', kit: 'brawler', bot: false, x: 500, y: 576 },
      { role: 'contestant', bot: false, x: 570, y: 576 },
    ],
  });
  try {
    let hitTick = null, hpAfterPunch = null;
    const limit = content.gladiators.punch.chargeTicks + 20;
    while (s.tick < limit) {
      setInput(s, hunter.id, { seq: s.tick + 1, aim, attack: hitTick === null });
      step(s);
      const target = now(s, runner);
      if (hitTick === null && target.hp < runner.hp) {
        hitTick = s.tick;
        hpAfterPunch = target.hp;
      }
      if (target.status !== 'active' || target.slamAt === s.tick) break;
    }
    assert.ok(hitTick, 'the charged punch hit the runner');
    const target = now(s, runner);
    return { seed, separation, aim, hitTick, hpAfterPunch, slamTick: target.slamAt || null,
      finalHp: target.hp, kills: now(s, hunter).kills };
  } finally { disposePhysics(s); }
}

// A backline Pyromaniac downs up to twelve fragile targets in one cone. Buy each
// upgrade in order, at the station, from the offers this seed actually dealt.
function crowd() {
  const actors = [];
  for (const [count, radius] of [[3, 85], [4, 130], [5, 180]]) {
    for (let i = 0; i < count; i++) {
      const angle = .94 * (i / (count - 1) - .5);
      actors.push({ role: 'contestant', bot: false, x: 3500 + radius * Math.cos(angle), y: 576 + radius * Math.sin(angle) });
    }
  }
  return actors;
}

function engage(g, runner, tick) {
  const aim = face(g, runner), d = distance(g, runner);
  const inReach = d <= content.kits[g.kit].profile.range;
  const input = { aim, x: d > 50 ? Math.cos(aim) : 0, y: d > 50 ? Math.sin(aim) : 0 };
  const ready = !g.cooldown, { hunter: h, build } = g;
  switch (g.kit) {
    case 'pyromaniac':
      return { ...input, attack: inReach && !(build.cards.includes(CardId.BLOWDOWN) && build.heat >= 75 && build.triggerDown),
        skill: ready && d > 170 };
    case 'frost':
      return { ...input, attack: inReach,
        skill: ready && (runner.frost === 3 || !inReach && d <= content.gladiators.ice.freeze.spikeRange) };
    case 'hook':
      return { ...input, attack: d < 145 && build.ammo > 0 && !g.attackCd && !build.triggerDown,
        skill: ready && d > 100 };
    case 'brawler':
      return { ...input, attack: d < 125 || !!h.chargeAt, skill: ready && d > 90 && tick >= h.boostUntil };
  }
}

// Look for a different sequence on each kit, then reinforce its main stat.
// A focused pilot must still take one of the three choices actually dealt.
const combos = {
  // Boost through a target, vent on the way out.
  pyromaniac: [CardId.PILOT_RING, CardId.BLOWDOWN, CardId.SECOND_PASS, CardId.AIR_INTAKE, CardId.WIDE_EXHAUST],
  // Shatter from range and restart the slow.
  frost: [CardId.INSULATED_TIPS, CardId.SPLIT_SEAM, CardId.COLD_RETURN, CardId.PACKING_SNOW, CardId.SNAP_THAW],
  // Land the long pull with both barrels ready.
  hook: [CardId.CHOKE_SLEEVE, CardId.BREECH_CAM, CardId.FEED_PAWL, CardId.LONG_SPOOL, CardId.BRAKE_SHOES],
  // Step into the strike and chain the next step.
  brawler: [CardId.SCISSOR_STEP, CardId.CROSS_STEP, CardId.RETURN_SPRING, CardId.TRANSFER_PLATE, CardId.FLYWHEEL],
};
function choose(kit, strategy, { offer, cards }) {
  if (strategy === 'first') return 0;
  if (strategy === 'kit') return offer.findIndex(id => id < KIT_CARD_COUNT);
  if (strategy === 'bulk') {
    const hp = offer.map(id => content.gladiators.cardHealth[id]);
    return hp.indexOf(Math.max(...hp));
  }
  const sequence = combos[kit];
  const order = [
    ...sequence.filter(id => !cards.includes(id)), ...sequence,
    CardId.BLOOD_PUMP, CardId.HOT_WIRING, CardId.RUNNING_GEAR, CardId.CRASH_CAGE,
  ];
  return offer.indexOf(order.find(id => offer.includes(id)));
}

/** A stationary runner aims every shot. A second enters as soon as the first falls.
 * The hunter chases with primary and signature only, with no healing break. */
async function duel(seed, kit, weapon, tier, strategy) {
  const station = { id: 'bench', nodeId: 'bench', x: 1200, y: 576 };
  const { map } = openField(4800, { stations: [station] });
  const { s, players: [hunter, first, second, support, , ...targets] } = await stagePhysics(map, {
    content, seed, actors: [
      { role: 'gladiator', kit, bot: false, x: station.x, y: station.y },
      { role: 'contestant', bot: false, x: station.x + gap, y: station.y },
      { role: 'contestant', bot: false, x: 100, y: 150 },
      { role: 'gladiator', kit: 'pyromaniac', bot: false, x: 3500, y: 576 },
      { role: 'contestant', bot: false, x: 4600, y: 150 },
      ...crowd(),
    ],
  });
  const give = (p, input) => setInput(s, p.id, { ...input, seq: s.tick + 1 });
  const current = p => stateOf(s).players[s.players.indexOf(p)];
  try {
    const purchasing = strategy !== 'fresh' && strategy !== 'equipped';
    const tool = strategy === 'fresh' ? null : challengeTool;
    const throwing = tool && throwableTuning(tool);
    arm(first, weapon, tier, tool);
    arm(second, weapon, tier, tool);
    identifyItems(s);
    for (const target of targets.slice(0, picks)) target.hp = 1;
    if (purchasing) give(support, { aim: 0, attack: true });
    step(s);
    if (purchasing) {
      give(support, { attack: false });
      assert.equal(current(hunter).build.banked, picks);
      for (let i = 0; i < picks; ++i) {
        const column = choose(kit, strategy, current(hunter).build);
        assert.ok(column >= 0, 'draft strategy selected an available card');
        give(hunter, { draft: 1 + 3 * i + column });
        step(s);
      }
      assert.equal(current(hunter).build.cards.length, picks);
    }
    while (s.tick < 25) step(s); // Allow the projector's warm-up in both cases.
    const initial = current(hunter);
    const fights = [];
    for (const target of [first, second]) {
      if (target === second) {
        const g = current(hunter);
        assert.ok(roomOf(s).teleport(second.id, [g.x + gap, g.y]));
        step(s);
      }
      const start = s.tick, before = current(hunter);
      let hits = 0, attempts = 0, received = 0, throws = 0, firstHit = null;
      const health = player => player.hp + player.shield + (player.projector?.shield ?? 0);
      let g = before, runner = current(target);
      if (tool === 'shield-projector') assert.ok(runner.projector?.shield > 0, 'projector charged');
      while (g.status === 'active' && runner.status === 'active' && s.tick - start < 160) {
        give(hunter, engage(g, runner, s.tick));
        const skill = !!throwing && !!runner.inventory[TOOL_SLOT] && !runner.cooldown;
        give(target, { aim: face(runner, g), attack: true, skill });
        step(s);
        const oldHealth = health(runner), oldHp = health(g);
        const { players } = stateOf(s);
        g = players[s.players.indexOf(hunter)];
        runner = players[s.players.indexOf(target)];
        if (skill && runner.cooldown === throwing.cooldown) throws++;
        if (g.hunter.attackAt === s.tick) attempts++;
        if (health(runner) < oldHealth) {
          firstHit ??= s.tick - start;
          hits++;
        }
        received += Math.max(0, oldHp - health(g));
      }
      if (throwing && s.tick > start) {
        assert.ok(throws > 0 && throws <= throwing.stackCapacity,
          `${kit} vs ${weapon} with ${tool} on seed ${seed} spent ${throws} tools over ${s.tick - start} ticks`);
      }
      fights.push({ ticks: s.tick - start, firstHit, attempts, hits, received, throws, startHp: before.hp, hp: g.hp, shield: g.shield, runnerHp: runner.hp,
        won: runner.status === 'eliminated' && g.status === 'active' });
      if (!fights.at(-1).won) break;
    }
    return { seed, kit, weapon, tier, tool, strategy, gap, cards: initial.build.cards, maxHp: initial.maxHp, fights };
  } finally { disposePhysics(s); }
}

const [, , mode, list = '9', output, gapArg = mode === 'pursuits' ? '325' : '200', pickArg = '12',
  challengeTool = 'shield-projector'] = process.argv;
assert.ok(challengeTool === 'shield-projector' || throwableTuning(challengeTool), 'expected shield-projector or a throwable');
const gap = Number(gapArg), picks = Number(pickArg);
assert.ok(Number.isInteger(picks) && picks > 0 && picks <= 12, 'expected 1 to 12 picks');
assert.ok(Number.isFinite(gap) && gap >= 30 && gap <= 900, 'expected a starting gap of 30 to 900 units');
const seeds = list.split(',').map(Number);
assert.ok(['duels', 'hunts', 'pursuits', 'slams'].includes(mode) && seeds.every(Number.isSafeInteger),
  'expected duels|hunts|pursuits|slams seed[,seed...] [output.json]');
await acquireMachineLock('bench', { mode: 'shared' });
const results = [];
for (const seed of seeds) {
  if (mode === 'hunts') {
    for (const bench of kits) {
      const row = await hunt(seed, bench);
      results.push(row);
      console.log(JSON.stringify(row));
      if (output) writeFileSync(output, JSON.stringify({ content: content.id, size, results }, null, 2));
    }
  } else if (mode === 'slams') {
    for (const aim of [0, 0.55]) {
      for (let separation = 16; separation <= 176; separation++) results.push(await slam(seed, separation, aim));
    }
    if (output) writeFileSync(output, JSON.stringify({ content: content.id, results }, null, 2));
  } else if (mode === 'pursuits') {
    for (const kit of kits) {
      for (const weave of [false, true]) {
        for (const armed of [false, true]) results.push(await pursuit(seed, kit, weave, armed));
      }
    }
    if (output) writeFileSync(output, JSON.stringify({ content: content.id, gap, results }, null, 2));
  } else {
    for (const kit of kits) {
      results.push(await duel(seed, kit, null, 0, 'fresh'));
      for (const weapon of Object.keys(content.weapons)) {
        results.push(await duel(seed, kit, weapon, 1, 'fresh'));
        for (const style of ['fresh', 'equipped', 'first', 'bulk', 'kit', 'combo']) {
          results.push(await duel(seed, kit, weapon, 5, style));
        }
      }
    }
  }
  if (mode === 'duels' && output) writeFileSync(output, JSON.stringify({ content: content.id, gap, picks, results }, null, 2));
}
if ((mode === 'pursuits' || mode === 'slams') && !output) console.table(results);
if (mode === 'duels' && !output) {
  console.table(results.map(row => ({ seed: row.seed, kit: row.kit, weapon: row.weapon, tier: row.tier,
    strategy: row.strategy, ticks: row.fights[0].ticks, hunter: Math.round(row.fights[0].hp),
    runner: row.fights[0].runnerHp, wins: row.fights.filter(f => f.won).length })));
}
