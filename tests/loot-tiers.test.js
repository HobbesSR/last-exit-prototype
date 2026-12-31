import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameRecord, createGame, disposePhysics, setInput, stateOf, step as stepRaw, snapshot as snapshotRaw } from '../shared/simulation.ts';
import { contentById, defaultContent } from '../shared/simulation/content.ts';
import { now } from './helpers/scenario.js';
import { generatedMap } from './helpers/room-harness.js';
import { virtualZone, spatialMix, siteMix, smoothMix, noveltyBand, qualityFromWeights, tierFromWeights, itemRoll } from '../shared/loot-tiers.ts';
import { openArea } from './helpers/arena.js';
import { identifyItems, itemId as registerId } from './helpers/item-identity.js';
import { itemCatalogue } from '../shared/simulation/item-catalogue.ts';
import { LOOT_SCHEDULES, rollLoot, siteWeights } from '../shared/simulation/loot-tables.ts';

const MIXES = [[70, 25, 5, 0, 0], [35, 45, 18, 2, 0], [10, 30, 40, 18, 2], [0, 10, 30, 45, 15], [0, 0, 10, 40, 50]];
const arena = () => ({ width: 600, height: 400,
  playableArea: openArea(600, 400, 100),
  obstacles: [], gates: [], hazards: [], spawns: [{ x: 120, y: 200 }, { x: 400, y: 200 }],
  stations: [], chargers: [], sensors: [], items: [], traps: [],
  buildings: [], exit: { x: 550, y: 200 }, entry: { x: 50, y: 200 }, gaps: [] });
const content = () => ({ ...structuredClone(contentById('content-7')), roster: { contestants: ['A', 'B'], gladiators: [] }, discovery: false });
/** A physics match on the arena (or `map`), disposed when test `t` ends. */
const fixture = async (t, map) => {
  const s = await createGame(17, map ?? arena(), content());
  t.after(() => disposePhysics(s));
  for (const p of s.players) { p.bot = false; p.input = {}; }
  return { s, p: s.players[0] };
};
const step = s => { identifyItems(s); return stepRaw(s); };
const snapshot = s => { identifyItems(s); return snapshotRaw(s); };

test('the 5 x 5 selector reproduces the diamond drawing and caps at mix 5', () => {
  const grid = [0, 1, 2, 3, 4].map(row => [0, 1, 2, 3, 4].map(col => spatialMix({ col, row })));
  assert.deepEqual(grid, [[3, 4, 5, 5, 5], [2, 3, 4, 5, 5], [1, 2, 3, 4, 5], [2, 3, 4, 5, 5], [3, 4, 5, 5, 5]]);
  assert.deepEqual([0, 1, 2, 3, 4].map(row => noveltyBand({ col: 2, row })), [2, 1, 0, 1, 2]);
});

test('boundary mapping: edges clamp into the outer zone, a map without extent is column 0 middle row', () => {
  const map = { width: 1000, height: 500 };
  assert.deepEqual(virtualZone(map, { x: 0, y: 0 }), { col: 0, row: 0 });
  assert.deepEqual(virtualZone(map, { x: 199.999, y: 99.999 }), { col: 0, row: 0 });
  assert.deepEqual(virtualZone(map, { x: 200, y: 100 }), { col: 1, row: 1 });
  assert.deepEqual(virtualZone(map, { x: 1000, y: 500 }), { col: 4, row: 4 });
  assert.deepEqual(virtualZone(map, { x: -50, y: 9000 }), { col: 0, row: 4 });
  assert.deepEqual(virtualZone({ width: 0, height: 0 }, { x: 10, y: 10 }), { col: 0, row: 2 });
  assert.deepEqual(virtualZone(map, { x: NaN, y: 250 }), { col: 0, row: 2 });
});

test('the smooth field agrees with the grid at every zone centre and runs evenly between them', () => {
  const field = { x: 300, y: 200, w: 1000, h: 500 }, at = (col, row) => smoothMix(field, { x: 300 + (col + 0.5) * 200, y: 200 + (row + 0.5) * 100 });
  for (let row = 0; row < 5; row++) for (let col = 0; col < 5; col++)
    assert.ok(Math.abs(at(col, row) - spatialMix({ col, row })) < 1e-9, `zone ${col},${row}`);
  assert.ok(Math.abs(at(0.5, 2) - 1.5) < 1e-9, 'half-way between two columns');
  assert.ok(Math.abs(at(1, 1.75) - 2.25) < 1e-9, 'a quarter of the way out from the middle row');
  for (const p of [{ x: -9e9, y: 450 }, { x: 9e9, y: -9e9 }, { x: NaN, y: NaN }]) {
    const mix = smoothMix(field, p);
    assert.ok(mix >= 1 && mix <= 5, `${JSON.stringify(p)} gives ${mix}`);
  }
});

test('a site snaps to one of the two mixes beside it, in proportion, the same way each time', () => {
  // Corey, 2026-12-29: half-way between two bumps, half the sites get each.
  const map = { width: 9999, height: 9999, tierField: { x: 0, y: 0, w: 1000, h: 500 } }, N = 4000;
  for (const [x, low, share] of [[100, 1, 0], [150, 1, 0.25], [200, 1, 0.5], [650, 3, 0.75]]) {
    let high = 0;
    for (let i = 0; i < N; i++) {
      const site = { id: `site-${i}`, x, y: 250 }, mix = siteMix(map, 17, site);
      assert.equal(siteMix(map, 17, site), mix);
      assert.ok(mix === low || mix === low + 1, `${x}: ${mix}`);
      high += mix - low;
    }
    assert.ok(Math.abs(high / N - share) < 0.03, `${x}: ${high / N} of sites rose, not ${share}`);
  }
  const site = { id: 'case', x: 200, y: 250, schedule: 'general' }, rows = new Set();
  for (let seed = 1; seed < 40; seed++) {
    const mix = siteMix(map, seed, site);
    assert.equal(siteWeights(map, seed, site), LOOT_SCHEDULES.general[mix - 1]);
    rows.add(mix);
  }
  assert.deepEqual([...rows].sort(), [1, 2], 'another seed can roll it the other way');
  assert.equal(siteMix({ width: 1000, height: 500 }, 17, { ...site, x: 199 }), 1, 'without a field the zone alone decides');
  assert.equal(siteWeights(map, 1, { ...site, schedule: 'common' }), LOOT_SCHEDULES.common, 'a fixed schedule has one row');
  assert.deepEqual(siteWeights(map, 1, { ...site, schedule: 'high' }), [0, 0, 0, 20, 50, 30]);
});

test('weighted draws match each mix over many samples and never pick a zero weight', () => {
  const N = 20000;
  for (const weights of MIXES) {
    const counts = [0, 0, 0, 0, 0], total = weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < N; i++) counts[qualityFromWeights(weights, itemRoll(4217, `item-${i}`)) - 1]++;
    for (const [q, w] of weights.entries()) {
      if (!w) { assert.equal(counts[q], 0, `quality ${q + 1} has no weight`); continue; }
      assert.ok(Math.abs(counts[q] / N - w / total) < 0.015, `quality ${q + 1}: ${counts[q] / N} vs ${w / total}`);
    }
  }
  assert.equal(qualityFromWeights([0, 0, 10, 40, 50], 0), 3);
  assert.equal(qualityFromWeights([0, 0, 10, 40, 50], 0.9999999), 5);
});

test('item rolls are keyed by seed and id, not by order', () => {
  const first = itemRoll(9, 'item-4');
  assert.notEqual(first, itemRoll(9, 'item-5'));
  assert.equal(first, itemRoll(9, 'item-4'));
  assert.notEqual(first, itemRoll(10, 'item-4'));
});

test('live ground loot applies common tiers and only a tiered weapon takes its tier as quality', () => {
  const map = generatedMap(), loot = map.items.filter(item => item.nodeId);
  assert.ok(loot.length > 0, 'the map has generated loot'); // its amount is placeholder tuning (#1126), never asserted
  const definitions = itemCatalogue(defaultContent()), defines = item => def =>
    item.kind === 'tool' ? def.kind === 'tool' && def.id === item.tool
      : item.kind === 'weapon' ? def.kind === 'weapon' && def.weaponType === item.weaponType
      : item.kind === 'ammo' ? def.kind === 'ammo' && def.family === item.family
      : item.kind === 'cell' ? def.kind === 'battery'
      : item.kind === 'bandage' ? def.kind === 'cure'
        : item.kind === 'med' ? def.id === 'medkit' : def.kind === 'consumable' && def.id !== 'medkit';
  for (const item of loot) {
    assert.ok(definitions.some(def => defines(item)(def) && def.tier === item.tier),
      `${item.id} (${item.kind}, tier ${item.tier})`);
  }
  const plain = createGameRecord(9, structuredClone(map), defaultContent());
  assert.ok(plain.items.every(i => i.quality === undefined || i.kind === 'weapon' && i.tier > 1 && i.quality === i.tier));
  // A rolled bandage lies on the map (chain-live-6, #1558), and content without the bandage refuses it.
  assert.ok(plain.items.some(i => i.kind === 'bandage'));
  assert.throws(() => createGameRecord(9, structuredClone(map), contentById('content-16')), /Invalid map item .* payload for content-16/);
  const starred = map.containers.filter(c => c.kind === 'starred-case');
  const high = starred.filter(c => c.schedule === 'high');
  assert.ok(high.length > 0 && high.length < starred.length, 'seed 9 has both kinds of star');
  assert.ok(starred.filter(c => c.schedule !== 'high').every(c => c.labels.includes('tool')));
  for (const site of high) {
    assert.deepEqual(site.labels, ['weapon']);
    const gun = rollLoot(definitions, map, 9, site);
    assert.equal(gun.kind, 'weapon');
    assert.ok(gun.tier >= 3);
  }
});

test('weapon quality is explicit: the default content assigns none and consumes the same RNG and item ids', () => {
  const map = arena();
  for (let i = 0; i < 6; i++) map.items.push({ id: `w-${i}`, kind: 'weapon', weaponType: 'rifle', x: 130 + i * 70, y: 40 + i * 60 });
  const plain = createGameRecord(4217, structuredClone(map), defaultContent());
  assert.ok(plain.items.every(i => i.quality === undefined));
  assert.throws(() => createGameRecord(1, arena(), { ...content(), itemInstances: undefined }), /item instances required/);
});

test('an authored quality is kept without scaling damage', async t => {
  const map = arena();
  map.items.push({ id: 'rifle-q4', kind: 'weapon', weaponType: 'rifle', x: 120, y: 200, quality: 4 });
  const { s, p } = await fixture(t, map);
  assert.equal(s.items[0].quality, 4);
  // A pickup needs a tick that spends an input.
  setInput(s, p.id, { seq: 0 }); step(s);
  const carried = now(s, p).inventory.find(Boolean);
  assert.deepEqual([carried.instanceId, carried.quality], [registerId(s, 'rifle-q4'), 4]);
  setInput(s, p.id, { seq: 1, attack: true, aim: 0 }); step(s);
  const rifle = s.content.weapons.rifle;
  const { projectiles } = stateOf(s);
  assert.equal(projectiles.length, rifle.spread.length);
  assert.ok(projectiles.every(b => b.damage === rifle.damage), `damage ${projectiles.map(b => b.damage)}`);
  assert.equal(now(s, p).attackCd, rifle.cooldown);
});

// Different qualities never merge or refill, and quality survives a drop and pickup: the core's
// (`rust/core/src/tick/tests/item_tests.rs`, `different_qualities_never_merge_and_quality_survives_a_drop`).
test('the same match replays to identical quality-bearing frames', async t => {
  const run = async () => {
    const map = arena();
    for (let i = 0; i < 6; i++) map.items.push({ id: `w-${i}`, kind: 'weapon', weaponType: 'shotgun', x: 130 + i * 70, y: 40 + i * 60, quality: (i % 5) + 1 });
    const { s, p } = await fixture(t, map), frames = [];
    for (let i = 0; i < 30; i++) { setInput(s, p.id, { seq: i + 1, x: 1, attack: i % 5 === 0, aim: 0 }); step(s); frames.push(JSON.stringify(snapshot(s))); }
    return frames;
  };
  const frames = await run();
  assert.deepEqual(await run(), frames);
  assert.ok(JSON.parse(frames[0]).items.filter(i => i.kind === 'weapon' && i.quality > 1).length > 0);
});

const lootItem = (id, tier, labels) => ({ kind: 'tool', id, tier, labels });
const lootSite = (id, schedule = 'general', labels = ['weapon'], x = 250, y = 250) => ({ id, schedule, labels, x, y });

test('general loot follows the spatial mix and chooses a tier before sampling its catalogue size', () => {
  const catalogue = [1, 2, 3, 4, 5].map(tier => lootItem(`tier-${tier}`, tier, ['weapon']));
  const map = { width: 500, height: 500 };
  const seeds = Array.from({ length: 64 }, (_, seed) => seed);
  for (const [col, mix] of [1, 2, 3, 4, 5].entries()) {
    const counts = [0, 0, 0, 0, 0, 0];
    for (const seed of seeds) {
      const siteId = `zone-${col}`;
      const item = rollLoot(catalogue, map, seed, lootSite(siteId, 'general', ['weapon'], col * 100 + 50, 250));
      assert.ok(item, `mix ${mix} has eligible loot`);
      const expectedTier = tierFromWeights(LOOT_SCHEDULES.general[mix - 1], itemRoll(seed, JSON.stringify([siteId, 'tier'])));
      assert.equal(item.tier, expectedTier, `position in mix ${mix} selects its configured tier`);
      counts[item.tier]++;
    }
    const weights = LOOT_SCHEDULES.general[mix - 1];
    for (const [tier, weight] of weights.entries()) {
      if (!weight) assert.equal(counts[tier], 0, `mix ${mix} never selects zero-weight tier ${tier}`);
    }
    assert.ok(counts.reduce((sum, count) => sum + count, 0) === seeds.length);
  }

  const boundarySite = lootSite('column-boundary', 'general', ['weapon'], 100, 250);
  for (const seed of seeds) {
    const draw = itemRoll(seed, JSON.stringify([boundarySite.id, 'tier']));
    assert.equal(rollLoot(catalogue, map, seed, { ...boundarySite, x: 99.999 }).tier,
      tierFromWeights(LOOT_SCHEDULES.general[0], draw), 'just before the edge uses mix 1');
    assert.equal(rollLoot(catalogue, map, seed, boundarySite).tier,
      tierFromWeights(LOOT_SCHEDULES.general[1], draw), 'the edge itself uses mix 2');
  }

  const manyTierOne = Array.from({ length: 20 }, (_, i) => lootItem(`a-${String(i).padStart(2, '0')}`, 1, ['weapon']));
  const weightedByTier = [...manyTierOne, lootItem('b', 2, ['weapon'])];
  for (const seed of seeds) {
    const item = rollLoot(weightedByTier, map, seed, lootSite('tier-first', 'general', ['weapon'], 50, 250));
    const availableWeights = LOOT_SCHEDULES.general[0].map((weight, tier) => (tier === 1 || tier === 2) ? weight : 0);
    const expectedTier = tierFromWeights(availableWeights, itemRoll(seed, JSON.stringify(['tier-first', 'tier'])));
    assert.equal(item.tier, expectedTier);
  }

  const middleSite = lootSite('fixed-x-middle', 'general', ['weapon'], 50, 250);
  const edgeSite = lootSite(middleSite.id, 'general', ['weapon'], 50, 50);
  const rowSeed = seeds.find(seed => tierFromWeights(LOOT_SCHEDULES.general[0], itemRoll(seed, JSON.stringify([middleSite.id, 'tier'])))
    !== tierFromWeights(LOOT_SCHEDULES.general[2], itemRoll(seed, JSON.stringify([edgeSite.id, 'tier']))));
  assert.ok(rowSeed !== undefined, 'a seed distinguishes the middle and edge mixes');
  assert.notEqual(
    rollLoot(catalogue, map, rowSeed, middleSite).tier,
    rollLoot(catalogue, map, rowSeed, edgeSite).tier,
    'moving vertically at a fixed x changes the selected row mix',
  );
});

test('loot labels form a union, with each matching definition included once', () => {
  const catalogue = [
    lootItem('a', 1, ['weapon', 'ranged']),
    lootItem('b', 1, ['weapon']),
  ];
  const site = lootSite('union', 'starter', ['weapon', 'ranged']);
  for (let seed = 0; seed < 20; seed++) {
    const item = rollLoot(catalogue, { width: 500, height: 500 }, seed, site);
    assert.equal(item.id, catalogue[Math.floor(itemRoll(seed, JSON.stringify(['union', 'item'])) * catalogue.length)].id);
  }
});

test('loot returns undefined without eligible weight, rejects unknown schedules, and is independent of other site draws', () => {
  const catalogue = [lootItem('a', 1, ['weapon']), lootItem('z', 2, ['weapon']), lootItem('y', 2, ['weapon'])];
  const map = { width: 500, height: 500 };
  assert.equal(rollLoot(catalogue, map, 7, lootSite('empty', 'starter', ['battery'])), undefined);
  assert.equal(rollLoot([lootItem('tier-five', 5, ['weapon'])], map, 7, lootSite('zero-weight', 'starter')), undefined);
  assert.equal(rollLoot([lootItem('tier-three', 3, ['weapon'])], map, 7, lootSite('sparse-positive', 'general', ['weapon'], 50, 250))?.tier, 3);
  assert.throws(() => rollLoot(catalogue, map, 7, lootSite('unknown', 'missing')), RangeError);

  const siteA = lootSite('stable-a'), siteB = lootSite('stable-b');
  for (let seed = 0; seed < 20; seed++) {
    const firstA = rollLoot(catalogue, map, seed, siteA);
    rollLoot(catalogue, map, seed, siteB);
    const secondA = rollLoot(catalogue, map, seed, siteA);
    assert.equal(secondA.id, firstA.id);
  }
});

test('starter uses tier one and general can fall back to the closest lower tier', () => {
  const catalogue = itemCatalogue(defaultContent());
  const map = { width: 500, height: 500 };
  const item = rollLoot(catalogue, map, 17, lootSite('starter-site', 'starter', ['weapon']));
  assert.equal(item?.tier, 1);
  // A catalogue with only tier-1 weapons (content-14's) falls back from a far site's higher tiers to tier 1.
  const farSite = lootSite('far-zone', 'general', ['weapon'], 450, 250);
  assert.equal(rollLoot(itemCatalogue(contentById('content-14')), map, 17, farSite)?.tier, 1);

  const sparse = [lootItem('low', 1, ['weapon']), lootItem('nearest', 2, ['weapon'])];
  assert.equal(rollLoot(sparse, map, 17, farSite)?.id, 'nearest');
  const nearSite = { ...farSite, x: 50 };
  assert.equal(rollLoot([lootItem('above-range', 5, ['weapon'])], map, 17, nearSite), undefined);
});


test('experimental batteries and projector have their authored tiers and labels', () => {
  const catalogue = itemCatalogue(contentById('content-tools-2'));
  const batteries = catalogue.filter(item => item.kind === 'battery');
  assert.deepEqual(batteries.map(item => [item.id, item.tier, item.capacity]), [['cell', 1, 1], ['cell-2', 2, 2], ['cell-3', 3, 3]]);
  assert.ok(batteries.every(item => item.labels.includes('battery')));
  const projector = catalogue.find(item => item.id === 'shield-projector');
  assert.equal(projector.tier, 3);
  assert.ok(projector.labels.includes('tool'));
  assert.ok(!itemCatalogue(contentById('content-tools-1')).some(item => item.id === 'shield-projector'));
});

test('experimental throwables carry tool and throwable labels and distinct tiers in content-tools-5', () => {
  const catalogue = itemCatalogue(contentById('content-tools-5'));
  const prior = itemCatalogue(contentById('content-tools-4'));
  const expected = [
    ['concussion-grenade', 1],
    ['throwing-star', 2],
    ['flashbang', 3],
    ['explosive-grenade', 4],
  ];
  for (const [id, tier] of expected) {
    assert.ok(!prior.some(item => item.id === id), `${id} is absent before content-tools-5`);
    const item = catalogue.find(entry => entry.id === id);
    assert.equal(item?.kind, 'tool');
    assert.equal(item?.tier, tier);
    assert.ok(item?.labels.includes('tool') && item?.labels.includes('throwable'));
  }
});

test('common tier 0 membership, schedule isolation, fallback and display rules (#1826)', async () => {
  const catalogue = itemCatalogue(defaultContent());
  const byId = Object.fromEntries(catalogue.map(item => [item.id, item]));
  assert.equal(byId.bandage.tier, 0);
  assert.equal(byId['ammo-pistol'].tier, 0);
  assert.equal(byId['ammo-automatic'].tier, 0);
  assert.equal(byId['ammo-shotgun'].tier, 0);
  assert.equal(byId.medkit.tier, 1);
  assert.equal(byId.cell.tier, 1);
  assert.ok(catalogue.filter(item => item.kind === 'weapon').every(item => item.tier >= 1));

  // Explicit 0 stays distinct from empty (undefined), common never falls up, starter falls down to tier 0 for ammo.
  assert.equal(tierFromWeights([1, 0, 0, 0, 0, 0], 0.5), 0);
  assert.equal(tierFromWeights([0, 0, 0, 0, 0, 0], 0.5), undefined);
  const map = { width: 500, height: 500 };
  assert.deepEqual(catalogue.filter(item => item.labels.includes('common')).map(item => item.id),
    ['ammo-pistol', 'ammo-automatic', 'ammo-shotgun', 'bandage']);
  const independent = itemCatalogue({ ...defaultContent(), itemLabels: { medkit: ['common'] } });
  const common = lootSite('label-only', 'common', ['common']);
  assert.equal(rollLoot(independent, map, 17, common), undefined);
  assert.equal(rollLoot(independent, map, 17, { ...common, schedule: 'starter' })?.id, 'medkit');
  assert.equal(rollLoot(catalogue, map, 17, { ...common, labels: [] }), undefined);
  const commonHealth = rollLoot(catalogue, map, 17, lootSite('common-health', 'common', ['health']));
  assert.equal(commonHealth?.id, 'bandage', 'common + health selects only tier-0 bandage, never tier-1 medkit');
  assert.equal(rollLoot(catalogue, map, 17, lootSite('common-weapon', 'common', ['weapon'])), undefined, 'common never falls up to tier 1');
  const ammoCanister = rollLoot(catalogue, map, 17, lootSite('ammo-canister', 'starter', ['ammo']));
  assert.equal(ammoCanister?.tier, 0, 'starter ammo falls back to tier 0');

  // Client tier-0 display: pipless dark grey (#505050), lower luminance than tier 1, and low-LOD markers showing both grey border and kind colour.
  const { COMMON_TIER, itemTier, weaponTier } = await import('../public/weapon-tiers.js');
  const { resolveArtRole, PICKUP_KIND_COLOURS } = await import('../public/appearance.js');
  const { ART_ASSETS } = await import('../public/art-catalog.js');
  assert.deepEqual(itemTier({ kind: 'bandage', tier: 0 }), COMMON_TIER);
  assert.deepEqual(itemTier({ kind: 'ammo', tier: 0 }), COMMON_TIER);
  assert.deepEqual(weaponTier({ kind: 'weapon', weaponType: 'pistol', quality: 0 }), COMMON_TIER);
  for (const [asset, kind] of [
    ['pickup-bandage', 'bandage'],
    ['pickup-ammo-pistol', 'ammo'],
    ['pickup-ammo-automatic', 'ammo'],
    ['pickup-ammo-shotgun', 'ammo'],
  ]) {
    const { outer, inner } = ART_ASSETS[asset].lod;
    assert.equal(resolveArtRole(outer, { kind, tier: COMMON_TIER }), 0x505050, `${asset} low-LOD outer uses tier-0 grey`);
    assert.equal(resolveArtRole(inner, { kind, tier: COMMON_TIER }), PICKUP_KIND_COLOURS[kind], `${asset} low-LOD inner preserves kind colour`);
    assert.equal(resolveArtRole(outer, { kind }), PICKUP_KIND_COLOURS[kind], `${asset} untiered low-LOD outer keeps kind colour`);
    assert.equal(resolveArtRole(inner, { kind }), 0x28473f, `${asset} untiered low-LOD inner keeps badge fill`);
  }
  assert.notEqual(PICKUP_KIND_COLOURS.bandage, PICKUP_KIND_COLOURS.ammo);
});

test('default builder profiles trim hall/hut/rubble and constrain indoor/star-crate placement (#1826, #1831)', async () => {
  const { buildHall } = await import('../map/micro/strategies/hall.ts');
  const { buildHut } = await import('../map/micro/strategies/hut.ts');
  const { buildCheckpoint } = await import('../map/micro/strategies/checkpoint.ts');
  const { buildCompound } = await import('../map/micro/strategies/compound.ts');
  const { buildPlant } = await import('../map/micro/strategies/plant.ts');
  const { buildRuins } = await import('../map/micro/strategies/ruins.ts');
  const { buildRubble } = await import('../map/micro/strategies/rubble.ts');

  const grid = (w, h) => Array.from({ length: w * h }, (_, i) => ({ x: i % w, y: Math.floor(i / w) }));
  const brief = (type, w, h, seed = 7, parameters = {}) => {
    const mid = Math.floor(h / 2), cells = grid(w, h);
    return {
      id: `${type}-${seed}`, seed, type, cellSize: 48, cells,
      zones: [{ tier: 1, bonus: 0, cells }],
      portals: [
        { id: 'w', axis: 'v', x: 0, y: mid, length: 2 },
        { id: 'e', axis: 'v', x: w, y: mid, length: 2 },
      ],
      parameters,
    };
  };

  // Hall (#1831): a tool case in an empty space and loose supplies; the trunks hold the rest.
  const hall = buildHall(brief('hall', 24, 18, 7));
  assert.ok(hall.loot.some(site => site.kind === 'starred-case'));
  for (const site of hall.loot) assert.ok(site.kind ? site.kind === 'starred-case' : !site.labels.some(l => l === 'weapon' || l === 'tool' || l === 'battery'), `hall ${site.id}: ${site.labels}`);

  // Retained houses use starter. Delegated yard cover keeps its common supplies.
  for (let seed = 1; seed <= 12; seed++) {
    const hut = buildHut(brief('hut', 16, 16, seed));
    for (const site of hut.loot) assert.equal(site.table, site.labels.includes('common') ? 'common' : 'starter');
  }

  // Checkpoint: loot only inside the enclosing guard post.
  const cp = buildCheckpoint(brief('checkpoint', 14, 14, 7));
  const posts = cp.elements.filter(e => e.template.encloses);
  assert.ok(posts.length > 0);
  for (const site of cp.loot) {
    assert.ok(posts.some(p => site.x >= p.x && site.x <= p.x + p.template.w && site.y >= p.y && site.y <= p.y + p.template.h),
      'checkpoint loot lies inside the guard post');
  }

  // Compound: loot only inside roofed structures.
  const comp = buildCompound(brief('compound', 20, 20, 7));
  const roofs = comp.elements.filter(e => e.template.encloses);
  assert.ok(roofs.length > 0 && comp.loot.length > 0);
  for (const site of comp.loot) {
    assert.ok(roofs.some(r => site.x >= r.x && site.x <= r.x + r.template.w && site.y >= r.y && site.y <= r.y + r.template.h),
      'compound loot lies inside a roofed room/nook');
  }

  // Plant & Ruins: occasional unguaranteed star crates; plant drops gun-case spam.
  let plantStars = 0, ruinsStars = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const plant = buildPlant(brief('plant', 16, 16, seed));
    const plantContainers = plant.loot.filter(site => site.kind);
    assert.ok(plantContainers.length <= 1, `plant seed ${seed} has at most one container`);
    assert.ok(plantContainers.every(site => site.kind === 'starred-case'), `plant seed ${seed} uses only starred cases`);
    plantStars += plantContainers.length;
    const ruins = buildRuins(brief('ruins', 14, 14, seed));
    if (ruins.loot.some(s => s.kind === 'starred-case')) ruinsStars++;
    // Every loose and container site in ruins must lie inside a surviving built room footprint.
    const survivingRooms = new Map();
    for (const el of ruins.elements) {
      if (!/^ruins-(b\d+-room|house)-/.test(el.label)) continue;
      const key = `${el.x},${el.y},${el.template.w},${el.template.h}`;
      survivingRooms.set(key, { x: el.x, y: el.y, w: el.template.w, h: el.template.h });
    }
    const roomBoxes = [...survivingRooms.values()];
    for (const site of ruins.loot) {
      assert.ok(roomBoxes.some(b => site.x >= b.x && site.x <= b.x + b.w && site.y >= b.y && site.y <= b.y + b.h),
        `ruins seed ${seed} site ${site.id} at (${site.x},${site.y}) lies outside every surviving room`);
    }
  }
  assert.ok(plantStars > 0 && plantStars < 12, `plant star crates should be occasional, got ${plantStars}/12`);
  assert.ok(ruinsStars > 0 && ruinsStars < 12, `ruins star crates should be occasional, got ${ruinsStars}/12`);

  // Rubble: no loose weapons on open ground.
  const rubble = buildRubble(brief('rubble', 14, 14, 7));
  for (const site of rubble.loot) assert.ok(!site.labels.includes('weapon'));
});
