import { renderedPlayerView as playerView, renderedSnapshot } from './helpers/relational.js';
import { identifyItems } from './helpers/item-identity.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { createGame, createGameRecord, disposePhysics, step, snapshot, joinGame, setInput } from '../shared/simulation.ts';
import { changeSeat } from '../shared/simulation/state.ts';
import { contestantLook } from '../public/appearance.js';
import { defaultContent, contentById, contentSizes, CONTENT_ID, matchDuration } from '../shared/simulation/content.ts';
import { CONTENT_SETS, buildContentSets } from '../shared/config/content.ts';
import { roleSizes } from '../shared/config/body.ts';
import { SCALE } from '../shared/config/scale.ts';
import { itemCatalogue } from '../shared/simulation/item-catalogue.ts';
import { matchSetup } from '../shared/simulation/tick-match.ts';
import { createMatch } from '../server/match.js';
import { WEAPONS } from '../shared/equipment.ts';
import { KITS, DURATION, GLADIATOR_RESPAWN_TICKS, HAZARD_GRACE_TICKS } from '../shared/simulation/rules.ts';
import { openField } from './helpers/arena.js';
import { generatedMap } from './helpers/room-harness.js';
import { now, stagePhysics } from './helpers/scenario.js';

// On the shipped content and the room arena (#920). Cases that never step build the game without its physics
// world; cases that step stage the engine on open ground.
const game = (content = defaultContent()) => createGameRecord(4217, generatedMap(), content);
/** Two idle contestants on open ground, on the engine; dispose of it with `disposePhysics`. */
async function stepped(content = defaultContent()) {
  const { map } = openField(1200);
  const { s, players } = await stagePhysics(map, { content, actors: [{ role: 'contestant', bot: false, x: 300, y: 576 }, { role: 'contestant', bot: false, x: 900, y: 576 }] });
  return { s, p: players[0], players };
}

test('a match is pinned to a content set that names itself', () => {
  const s = game();
  assert.equal(s.content.id, CONTENT_ID, 'what a live room ships is the default');
  assert.equal(s.content.durationTicks, 600 * 20);
});

test('createGameRecord without content takes the shipped set', () => {
  assert.equal(createGameRecord(4217, generatedMap()).content.id, CONTENT_ID);
});

test('content-18 is the adopted content-tools-5 under its own id (#1590)', () => {
  const { id, ...adopted } = contentById('content-18'), { id: experiment, ...tools } = contentById('content-tools-5');
  assert.deepEqual([id, experiment], ['content-18', 'content-tools-5']);
  assert.deepEqual(adopted, tools);
});

test('defaultContent excludes the removed ordinary shield consumable (#1602)', () => {
  const current = defaultContent();
  assert.ok(!current.itemIds.includes('shield'));
  assert.equal(current.itemTiers.shield, undefined);
  assert.ok(current.itemIds.includes('shield-projector'));
});

test('content-20 adopts manual tool pickup and the explosive barrel rules over content-19 (#1788)', () => {
  const content = contentById('content-20');
  assert.equal(content.id, 'content-20');
  assert.equal(content.manualToolPickup, true);
  assert.deepEqual(content.explosiveBarrel, contentById('content-explosive-barrel-1').explosiveBarrel);
  const { id: _, manualToolPickup: __, explosiveBarrel: ___, ...rest } = content;
  const { id: _a, explosiveBarrel: _b, ...nineteen } = contentById('content-19');
  assert.deepEqual(rest, nineteen, 'nothing else moves');
});

test('content-19 adopts the playtest rules together (#1625)', () => {
  const content = contentById('content-19');
  assert.equal(content.id, 'content-19');
  assert.equal(content.hazardCloseLeadTicks, 30 * 20);
  assert.deepEqual(content.bleed, contentById('content-bleed-2').bleed);
  assert.deepEqual(content.deathBlood, contentById('content-death-blood-1').deathBlood);
  assert.equal(content.manualWeaponPickup, true);
  assert.equal(content.autoReload, true);
  assert.equal(content.bloodSearch, true);
});

test('a role has one stated size and the rest derive from it, unless the set keeps its legacy sizes (#1982)', () => {
  const margin = SCALE.cells.clearanceMargin * SCALE.worldUnitsPerCell;
  const derived = roleSizes({ headRadius: 20, bodyRadius: 15 });
  assert.deepEqual({ ...derived }, { head: 20, body: 15, hurt: 15, hit: 15, clearance: 15 + margin });
  assert.ok(Object.isFrozen(derived));
  assert.equal(roleSizes({ headRadius: 20, bodyRadius: 15 }, { ...SCALE, cells: { ...SCALE.cells, clearanceMargin: 1 } }).clearance, 15 + SCALE.worldUnitsPerCell, 'the margin is the scale\'s');
  const legacy = roleSizes({ headRadius: 20, bodyRadius: 15, legacy: { hurtRadius: 17, hitRadius: 19, navigationClearance: 21 } });
  assert.deepEqual({ ...legacy }, { head: 20, body: 15, hurt: 17, hit: 19, clearance: 21 });
  const previous = contentSizes(contentById('content-21'));
  assert.equal(previous.gladiator.clearance, 25);
  const sizes = contentSizes(defaultContent());
  assert.deepEqual(sizes.contestant, previous.contestant);
  assert.deepEqual(sizes.gladiator, { ...previous.gladiator, clearance: previous.gladiator.body + margin });
});

test('shipped content ids return independent deeply frozen copies, and retired ids none', () => {
  const six = contentById('content-6'), sixAgain = contentById('content-6'), current = contentById(CONTENT_ID);
  // content-6 is the first physics set (#523, #921): narrow character bodies, physical items and props, the hook kit
  // and temporary body detours, stated as fields. Ground capacity covers every live zone size (the lab's 4096 refuses
  // a 36x18 map's 8,608 items) and the drop reserve lets a real map's items fill the body slots.
  assert.deepEqual([six.itemInstances, six.worldPhysics.dropReserve, six.dynamicNavigation, six.kits.hook?.name],
    [{ groundCapacity: 65536 }, 48, true, 'Hook']);
  assert.ok(six.actorPhysics && six.hook, 'it carries the character, world and hook physics');
  assert.notEqual(six, sixAgain);
  assert.notEqual(six.roster, sixAgain.roster);
  assert.notEqual(six.roster, current.roster);
  assert.ok(Object.isFrozen(six.roster));
  assert.ok(Object.isFrozen(six.roster.gladiators));
  assert.ok(Object.isFrozen(six.roster.gladiators[0]));
  assert.throws(() => { six.roster.gladiators.push({ name: 'NOPE', kit: 'warden' }); }, TypeError);
  assert.deepEqual(contentById('content-23').roster, six.roster);
  // The legacy mover's sets and the deprecated loot/ammo forks (#920, #1427) are retired; recordings that name them are labelled from presentation.ts.
  for (const id of ['content-1', 'content-5', 'content-equipment-1', 'content-loot-1', 'content-ammo-1', 'missing-content']) assert.throws(() => contentById(id), RangeError, id);
});

test('compatibility exports are detached copies of the shipped tables', () => {
  const shipped = defaultContent();
  assert.deepEqual(WEAPONS, shipped.weapons);
  assert.deepEqual(KITS, shipped.kits);
  assert.deepEqual([DURATION, GLADIATOR_RESPAWN_TICKS, HAZARD_GRACE_TICKS], [shipped.durationTicks, shipped.gladiatorRespawnTicks, shipped.hazardGraceTicks]);
  assert.ok(!Object.isFrozen(WEAPONS.shotgun.spread), 'standalone callers may still edit them');
  const existing = game();
  const saved = structuredClone({ WEAPONS, KITS });
  try {
    WEAPONS.pistol.damage = 999; WEAPONS.shotgun.spread.push(1); WEAPONS.shotgun.spread[0] = 5;
    KITS.hook.cooldown = 1; KITS.hook.name = 'Changed';
    for (const [id, cooldown] of [['content-6', 140], [CONTENT_ID, 104]]) {
      const content = contentById(id);
      assert.equal(content.weapons.pistol.damage, 10, id);
      assert.deepEqual(content.weapons.shotgun.spread, [-0.18, -0.09, 0, 0.09, 0.18], id);
      assert.equal(content.kits.hook.cooldown, cooldown, id);
      assert.equal(content.kits.hook.name, 'Hook', id);
    }
    assert.deepEqual(existing.content.weapons.shotgun.spread, [-0.18, -0.09, 0, 0.09, 0.18], 'nor a match already created');
    assert.equal(game().content.kits.hook.name, 'Hook', 'nor one created afterwards');
  } finally {
    for (const [name, table] of Object.entries({ WEAPONS, KITS })) for (const key of Object.keys(table)) table[key] = saved[name][key];
  }
  assert.deepEqual(WEAPONS, shipped.weapons);
});

test('the shipped content defaults to fifteen contestants and three hunters, each hunter at its authored start', () => {
  const s = game();
  const contestants = s.players.filter(p => p.role === 'contestant');
  const hunters = s.players.filter(p => p.role === 'gladiator');
  assert.equal(contestants.length, 15);
  assert.equal(hunters.length, 3);
  assert.deepEqual(contestants.map(p => [p.id, p.name]), ['Mica', 'Juno', 'Patch', 'Pip', 'Nova', 'Rook', 'Echo', 'Sol', 'Ike', 'Raya', 'Dust', 'Lake', 'Lou', 'Quill', 'Max'].map((name, i) => [`c${i}`, name]));
  assert.deepEqual(hunters.map(p => [p.id, p.name, p.kit]), [['g0', 'FUSE', 'pyromaniac'], ['g1', 'RIME', 'frost'], ['g2', 'RIVET', 'brawler']]);
  const last = hunters[2];
  assert.deepEqual([last.x, last.y], [s.map.hunterSpawns[2].x, s.map.hunterSpawns[2].y]);
});

test('the current roster permits all three hunter claims and rejects a fourth', () => {
  const s = game();
  const claims = ['pyromaniac', 'frost', 'brawler'].map((kit, i) => joinGame(s, `hunter-${i}`, 'gladiator', kit, `Hunter ${i}`));
  assert.deepEqual(claims.map(p => p?.id), ['hunter-0', 'hunter-1', 'hunter-2']);
  assert.equal(joinGame(s, 'hunter-3', 'gladiator', 'warden', 'Hunter 3'), null);
});

test('two matches hold independent copies', () => {
  const a = game(), b = game();
  assert.notEqual(a.content, b.content, 'not the same object');
  assert.deepEqual(a.content, b.content, 'but the same values');
  assert.notEqual(a.content.weapons, b.content.weapons, 'tables are copied, not shared');
});

test('a match cannot edit the balance it is running under', () => {
  const s = game();
  assert.throws(() => { s.content.weapons.pistol.damage = 999; }, TypeError, 'weapon specs are frozen');
  assert.throws(() => { s.content.durationTicks = 1; }, TypeError, 'so are the tick rules');
  assert.throws(() => { s.content.kits.hook.cooldown = 0; }, TypeError, 'and the kit table');
});

test('the simulation reads the pinned content, not the shipped constants', async () => {
  // A match given a harder-hitting pistol must hit harder, which is only true if the read goes
  // through the match rather than through the module the defaults live in.
  const content = structuredClone(defaultContent());
  content.id = 'test-content';
  content.weapons.pistol.damage = 90;
  Object.freeze(content);

  // A third contestant, out of the way, keeps the match live if the target falls.
  const shoot = async content => {
    const { s, players: [shooter, target] } = await stagePhysics(openField(1200).map, { content,
      actors: [{ role: 'contestant', bot: false, x: 300, y: 576 }, { role: 'contestant', bot: false, x: 380, y: 576 }, { role: 'contestant', bot: false, x: 1000, y: 200 }] });
    try {
      Object.assign(shooter, { heading: 0, attackCd: 0 });
      Object.assign(target, { hp: 100, shield: 0 });
      shooter.inventory[0] = { kind: 'weapon', weaponType: 'pistol', ammo: s.content.weapons.pistol.ammo,
        instanceId: 'test-pistol', lineageId: 'test-pistol' };
      identifyItems(s);
      shooter.selectedSlot = 0;
      assert.ok(setInput(s, shooter.id, { seq: 1, attack: true, aim: 0 }));
      for (let i = 0; i < 6; i++) step(s);
      return now(s, target).hp;
    } finally { disposePhysics(s); }
  };
  const standard = await shoot(defaultContent());
  const harder = await shoot(content);
  assert.ok(harder < standard, `pinned content decides damage, got ${harder} against ${standard}`);
});

test('content stays out of every frame, and is named once instead', async t => {
  const { s } = await stepped();
  t.after(() => disposePhysics(s));
  step(s);
  const frame = snapshot(s);
  assert.equal(Object.hasOwn(frame, 'content'), false, 'a frame does not repeat the tables');
  assert.equal(JSON.stringify(frame).includes(CONTENT_ID), false);
  // Nor does it leak through a player view, which is a projection of the frame.
  const view = playerView(s, s.players[0].id);
  assert.equal(Object.hasOwn(view, 'content'), false);
  // The frame records the values it was played with, read from the match's own content. A view does not repeat
  // them: a client has them from the content descriptor its welcome names (24.3 proposal 3).
  assert.equal(frame.duration, s.content.durationTicks);
  for (const field of ['version', 'duration']) assert.equal(Object.hasOwn(view, field), false, field);
});

test('a kit is validated against the match content rather than the shipped table', () => {
  const content = structuredClone(defaultContent());
  delete content.kits.striker;
  Object.freeze(content);
  const s = game(content);
  const p = joinGame(s, 'human', 'gladiator', 'striker', 'Runner');
  assert.notEqual(p.kit, 'striker', 'a kit this match does not carry is refused');
  assert.ok(Object.hasOwn(content.kits, p.kit), 'and the fallback is one it does');
});

test('the roster is the one place a capacity is stated', () => {
  const content = structuredClone(defaultContent());
  content.id = 'small-roster';
  content.roster.contestants = ['Solo', 'Duo'];
  content.roster.gladiators = [{ name: 'ONE', kit: 'warden' }];
  Object.freeze(content);
  const s = game(content);

  const contestants = s.players.filter(p => p.role === 'contestant');
  const gladiators = s.players.filter(p => p.role === 'gladiator');
  assert.equal(contestants.length, 2, 'spawning counts the roster');
  assert.equal(gladiators.length, 1);
  assert.deepEqual(contestants.map(p => p.name), ['Solo', 'Duo'], 'in the order the roster gave');
  assert.equal(gladiators[0].kit, 'warden', 'with the kit the roster gave it');
  // Identifiers stay derived from position, which the recorded contract depends on.
  assert.deepEqual(contestants.map(p => p.id), ['c0', 'c1']);
  assert.deepEqual(gladiators.map(p => p.id), ['g0']);
});

test('a contestant roster place is recorded and every view carries the frame\'s place (#792)', async t => {
  const s = await createGame(4217, generatedMap(), defaultContent());
  t.after(() => disposePhysics(s));
  const contestants = s.players.filter(p => p.role === 'contestant');
  const gladiators = s.players.filter(p => p.role === 'gladiator');
  assert.deepEqual(contestants.map(p => p.seat), contestants.map((_, i) => i), 'a place starts at its roster index');
  assert.ok(gladiators.every(p => p.seat === undefined), 'gladiators are told apart by kit, not by a place');

  // The seat belongs to the roster place, not to whoever holds it: a join takes the place with it, and
  // a role change leaves it behind when the place goes back to its bot.
  assert.equal(joinGame(s, 'first', 'contestant', 'warden', 'First').seat, 0);
  const joined = joinGame(s, 'runner', 'contestant', 'warden', 'Runner');
  assert.equal(joined.seat, 1, 'the person in a place inherits its seat');
  const moved = changeSeat(s, 'runner', 'gladiator', 'specter');
  assert.equal(moved.seat, undefined, 'a gladiator place has no seat');
  assert.equal(joined.seat, 1, 'the vacated place keeps its seat as a bot holds it again');
  assert.equal(joinGame(s, 'other', 'contestant', 'warden', 'Other').seat, 1, 'someone else can take the vacated place');
  const back = changeSeat(s, 'runner', 'contestant', 'warden');
  assert.equal(back.seat, 2, 'taking another contestant place takes that place\'s seat');

  // A seat is recorded player state, so a snapshot carries the place its players held at that tick.
  const frame = snapshot(s);
  const recorded = new Map(frame.players.map(p => [p.id, p.seat]));
  for (const p of s.players) assert.equal(recorded.get(p.id), p.seat, `${p.id} records its seat`);
  assert.ok(Object.hasOwn(frame.players.find(p => p.id === 'runner'), 'seat'), 'the snapshot record serializes the seat');
  const directed = new Map(playerView(s, 'spectator').players.map(p => [p.id, p]));
  for (const p of s.players) assert.equal(directed.get(p.id)?.seat, p.seat, `${p.id} carries its recorded seat`);
  assert.equal(playerView(s, 'runner').players.find(p => p.id === 'runner').seat, 2, 'an own record carries it too');
});

test('a frame from before schema 16 is drawn without a seat and keeps the id fallback costume (#792)', async t => {
  const s = await createGame(4217, generatedMap(), defaultContent());
  t.after(() => disposePhysics(s));
  const old = snapshot(s);
  for (const p of old.players) delete p.seat; // what a recording written before schema 16 looks like
  const view = renderedSnapshot(s.map, old);
  assert.ok(view.players.every(p => !Object.hasOwn(p, 'seat')), 'no seat is invented for an older frame');
  for (const p of view.players.filter(p => p.role === 'contestant')) {
    const place = Number(p.id.slice(1)); // c0..c7 encode the same place the missing seat would give
    assert.deepEqual(contestantLook(p, 4217), contestantLook({ ...p, seat: place }, 4217));
  }
});

test('trap balance is read from the match, not from the module it defaults in', async () => {
  // A mine set to hit harder must hit harder. Reach, damage and cadence are balance; the arithmetic
  // that makes the trap work is not, and stays in the core's tick/hazards.rs.
  // Without its fuse, so the step that sets it off is the step that hurts.
  const plain = structuredClone(defaultContent());
  delete plain.traps.mine.fuse;
  const content = structuredClone(plain);
  content.id = 'heavy-mines';
  content.traps.mine.damage = 80;
  Object.freeze(content);

  // A second contestant, out of the mine's reach, keeps the match live if the victim falls.
  const detonate = async content => {
    const { s, players: [victim] } = await stepped(content);
    try {
      s.traps = [{ id: 'trap', kind: 'mine', x: victim.x + 40, y: victim.y, homeX: victim.x + 40, homeY: victim.y, heading: Math.PI, cooldown: 0, offset: 0 }];
      setInput(s, victim.id, { seq: 1, x: 1 });
      step(s);
      return now(s, victim).hp;
    } finally { disposePhysics(s); }
  };
  const standard = await detonate(plain);
  const heavier = await detonate(content);
  assert.ok(heavier < standard, `pinned trap content decides damage, got ${heavier} against ${standard}`);
});

test('a match keeps its content across a full tick', async t => {
  const { s } = await stepped();
  t.after(() => disposePhysics(s));
  const before = s.content;
  for (let i = 0; i < 30; i++) step(s);
  assert.equal(s.content, before, 'the same pinned object, not re-read per tick');
});

test('matchDuration resolves per-size overrides by stated size and falls back to durationTicks (#1626)', async t => {
  const custom = structuredClone(defaultContent());
  custom.id = 'sized-duration';
  custom.durationTicksBySize = { '12x6': 360 * 20, '24x12': 540 * 20, '36x18': 720 * 20 };
  Object.freeze(custom.durationTicksBySize);
  Object.freeze(custom);

  assert.equal(matchDuration(custom), custom.durationTicks);
  assert.equal(matchDuration(custom, '12x6'), 360 * 20);
  assert.equal(matchDuration(custom, '24x12'), 540 * 20);
  assert.equal(matchDuration(custom, '36x18'), 720 * 20);
  assert.equal(matchDuration(custom, { zoneWidth: 12, zoneHeight: 6 }), 360 * 20);
  assert.equal(matchDuration(custom, { zoneWidth: 24, zoneHeight: 12 }), 540 * 20);
  assert.equal(matchDuration(custom, { zoneWidth: 36, zoneHeight: 18 }), 720 * 20);
  assert.equal(matchDuration(custom, { zoneWidth: 20, zoneHeight: 10 }), custom.durationTicks);
  const previous = contentById('content-18');
  const current = defaultContent();
  for (const [size, minutes] of Object.entries({ '12x6': 6, '24x12': 9, '36x18': 12 })) {
    assert.equal(matchDuration(previous, size), 600 * 20);
    assert.equal(matchDuration(current, size), minutes * 60 * 20);
  }

  // A match created at a stated size carries that size's timeLimit and presentation.durationTicks.
  const { map } = openField(1200);
  const match = await createMatch(4217, { zoneWidth: 24, zoneHeight: 12 }, map, custom);
  t.after(() => match.dispose());
  assert.equal(match.diagnosticState.timeLimit, 540 * 20);
  assert.equal(matchSetup(match.diagnosticState).setup.timeLimit, 540 * 20);
  assert.equal(match.presentation.durationTicks, 540 * 20);
});

test('every content file is loaded, and a set builds as object spread over its parent (#1982)', () => {
  const files = readdirSync('shared/config/content').map(f => f.replace(/\.json$/, '')).sort();
  assert.deepEqual(Object.keys(CONTENT_SETS).sort(), files, 'a file the loader does not import, or an import without a file');
  for (const id of files) assert.equal(contentById(id).id, id);
  assert.ok(files.includes(CONTENT_ID));
  // An override keeps an existing key's position and replaces its whole value; a new key appends.
  const built = buildContentSets({
    a: { id: 'a', x: { deep: 1, more: 2 }, y: 1 },
    b: { id: 'b', extends: 'a', y: 2, x: { deep: 3 }, z: 4 },
  });
  assert.equal(JSON.stringify(built.b), '{"id":"b","x":{"deep":3},"y":2,"z":4}');
  assert.throws(() => buildContentSets({ a: { id: 'a', extends: 'nope' } }), /unknown set/);
  assert.throws(() => buildContentSets({ a: { id: 'a', extends: 'b' }, b: { id: 'b', extends: 'a' } }), /cycle/);
  assert.throws(() => buildContentSets({ a: { id: 'other' } }), /names itself/);
});

test('content-bleed-3 moves direct damage into a slower bleed, at every tier and in melee', () => {
  const before = contentById('content-22'), after = contentById('content-bleed-3');
  const { id: _, bleed, kits, weaponDamageShift, ...rest } = after;
  const { id: _a, bleed: oldBleed, kits: oldKits, ...twentyTwo } = before;
  assert.deepEqual(rest, twentyTwo, 'nothing else moves');
  assert.deepEqual([bleed.share, bleed.floor], [0.025, 0.5]);
  assert.ok(bleed.share < oldBleed.share && bleed.floor < oldBleed.floor, 'it drains more slowly');
  const total = content => itemCatalogue(content).filter(item => item.kind === 'weapon')
    .map(item => [item.id, item.spec.damage + content.bleed.weapons[item.weaponType]]);
  assert.deepEqual(total(after), total(before), 'each projectile deals what it did in all');
  for (const type of Object.keys(oldBleed.weapons)) {
    assert.ok(weaponDamageShift[type] < 0);
    assert.equal(bleed.weapons[type], 1.5 * oldBleed.weapons[type]);
  }
  for (const [kit, spec] of Object.entries(oldKits)) assert.deepEqual(kits[kit], { ...spec, damage: spec.damage + oldBleed.melee - bleed.melee });
  assert.deepEqual({ ...contentById('content-23'), id: after.id }, after, 'content-23 adopts it whole (#2215)');
  assert.deepEqual(contentById('content-24'), { ...contentById('content-gladiators-1'), id: 'content-24', traps: contentById('content-mine-fuse-1').traps },
    'content-24 adopts the gladiators and the mine fuse whole (#2223, #2228)');
  for (const smg of [-100, NaN, Infinity]) assert.throws(() => itemCatalogue({ ...after, weaponDamageShift: { smg } }), /damage/);
  assert.throws(() => itemCatalogue({ ...after, weaponDamageShift: { pistl: -3 } }), /unknown weapon pistl/);
});
