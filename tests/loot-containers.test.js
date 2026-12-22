import { EntityId } from '../shared/enum-tables.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, disposePhysics, playerView, setInput, snapshot, stateOf, step } from '../shared/simulation.ts';
import { CONTENT_ID, contentById } from '../shared/simulation/content.ts';
import { initCore } from '../shared/core.ts';
import { AMMO_ITEM_IDS, SHIPPED_ITEM_IDS, SHIPPED_ITEMS, expandWeaponTemplate, itemCatalogue } from '../shared/simulation/item-catalogue.ts';
import { drawLoot, rollLoot, siteWeights } from '../shared/simulation/loot-tables.ts';
import { putLootDraw } from '../shared/simulation/tick-layout.generated.ts';
import { WordWriter } from '../shared/simulation/words.ts';
import { trunkContainers } from '../shared/simulation/containers.ts';
import { itemRoll } from '../shared/loot-tiers.ts';
import { coreCatalogue, matchSetup } from '../shared/simulation/tick-match.ts';
import { openArea } from './helpers/arena.js';
import { identifyItems } from './helpers/item-identity.js';

// Loot containers (#1468 slice 1): the core draws what a container holds when it opens, bit-equal to `drawLoot`
// (`rust/core/src/tick/loot.rs`, 27's two-copies table), and a contestant's interact opens one in a real match.

const generator = seed => () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

test('pool draws follow catalogue order independently of definition IDs', () => {
  const catalogue = [
    { kind: 'tool', id: 'z-first', tier: 1, labels: ['weapon'] },
    { kind: 'tool', id: 'a-second', tier: 1, labels: ['weapon'] },
  ];
  const draw = items => drawLoot(items, 17, 'case-1', [0, 1, 0, 0, 0, 0], ['weapon']);
  const selectedIndex = catalogue.indexOf(draw(catalogue));
  const reversed = [...catalogue].reverse();
  const renamed = catalogue.map((item, index) => ({ ...item, id: index === 0 ? 'a-first' : 'z-second' }));
  assert.ok(selectedIndex >= 0);
  assert.equal(draw(reversed), reversed[selectedIndex]);
  assert.equal(draw(renamed), renamed[selectedIndex]);
});

test('the core\'s container draw equals drawLoot over random keys, weights, labels and sparse catalogues', async () => {
  const core = await initCore();
  const random = generator(1468);
  const pick = list => list[Math.floor(random() * list.length)];
  const labelPool = ['weapon', 'pistol', 'battery', 'consumable', 'health', 'shield', 'x'];
  const keyChars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 -_./:!#$%&\'()*+,;<=>?@[]^{|}~';
  let none = 0, fallback = 0, tierZero = 0;
  for (let n = 0; n < 400; n++) {
    const catalogue = Array.from({ length: 1 + Math.floor(random() * 9) }, (_, i) => ({ kind: 'tool', id: `${pick(['a', 'b', 'Zed', 'item'])}-${i}`,
      tier: Math.floor(random() * 6), labels: labelPool.filter(() => random() < 0.4) }));
    // Dense rows, sparse rows, tier-0-only rows, and rows with nothing weighted.
    const weights = Array.from({ length: 6 }, () => random() < 0.45 ? 0 : Math.floor(random() * 100) / (random() < 0.3 ? 7 : 1));
    const labels = labelPool.filter(() => random() < 0.5);
    const key = Array.from({ length: 1 + Math.floor(random() * 12) }, () => pick([...keyChars])).join('');
    const seed = Math.floor(random() * 2 ** 40);
    const expected = drawLoot(catalogue, seed, key, weights, labels);
    const w = new WordWriter();
    putLootDraw(w, { seed: seed % 2 ** 32, weights, labels, key, catalogue: coreCatalogue(catalogue) });
    const words = w.done(), bytes = words.length * 8, pointer = core.core_alloc(bytes) >>> 0;
    let index;
    try {
      new Float64Array(core.memory.buffer, pointer, words.length).set(words);
      index = core.loot_draw(pointer, words.length);
    } finally { core.core_free(pointer, bytes); }
    assert.equal(index, expected ? catalogue.indexOf(expected) : -1, `case ${n}: ${JSON.stringify({ seed, key, weights, labels })}`);
    if (!expected) none++;
    else {
      if (expected.tier === 0) tierZero++;
      if (weights.findIndex(w => w > 0) >= 0 && !weights.some((w, tier) => w > 0 && catalogue.some(item => item.tier === tier && item.labels.some(l => labels.includes(l))))) fallback++;
    }
  }
  // The generated cases reach empty draws, sparse fallback, and explicit tier 0.
  assert.ok(none > 10 && fallback > 5 && tierZero > 5, `none ${none}, fallback ${fallback}, tierZero ${tierZero}`);
});

const arena = containers => ({ width: 600, height: 400, playableArea: openArea(600, 400, 100), obstacles: [], gates: [], hazards: [],
  spawns: [{ x: 120, y: 200 }, { x: 500, y: 100 }], stations: [], chargers: [], sensors: [], items: [], traps: [], buildings: [],
  exit: { x: 550, y: 200 }, entry: { x: 50, y: 200 }, gaps: [], containers });
const content = (id = 'content-7') => ({ ...structuredClone(contentById(id)), roster: { contestants: ['A', 'B'], gladiators: [] }, discovery: false });
const container = (id, x, y, kind = 'gun-case') => ({ id, x, y, kind, schedule: 'starter', labels: ['weapon'] });

test('a contestant opens a container through the match: the frames record it and the roll lies on the ground', async t => {
  const s = await createGame(17, arena([container('case-1', 160, 200), container('case-2', 400, 300, 'starred-case')]), content());
  t.after(() => disposePhysics(s));
  for (const p of s.players) { p.bot = false; p.input = {}; }
  const { ids, setup } = matchSetup(s);
  assert.deepEqual(ids.containerIds, ['case-1', 'case-2']);
  assert.equal(ids.containerIndex.get('case-2'), 1);
  assert.deepEqual(setup.state.containers.map(c => [c.id, c.container.kind, c.container.opened, c.container.roll.key]),
    [[0, 'gun-case', false, 'case-1'], [1, 'starred-case', false, 'case-2']]);
  assert.deepEqual(setup.state.containers[0].container.roll.weights, siteWeights(s.map, s.map.containers[0]));
  assert.equal(setup.bodies.filter(b => b.id.kind === EntityId.container).length, 2);

  const [a] = s.players;
  setInput(s, a.id, { seq: 1, interact: true });
  step(s);
  assert.deepEqual(stateOf(s).containers, [{ opened: true }, { opened: false }]);
  const expected = drawLoot(itemCatalogue(s.content), s.seed, 'case-1', siteWeights(s.map, s.map.containers[0]), ['weapon']);
  const rolled = stateOf(s).items;
  assert.equal(rolled.length, 1);
  assert.equal(rolled[0].kind, 'weapon');
  assert.equal(rolled[0].weaponType, expected.weaponType);
  assert.equal(rolled[0].ammo, expected.spec.ammo);
  assert.ok(Math.hypot(rolled[0].x - 160, rolled[0].y - 200) < 40, 'it lies where the container stood');
  // Opened once: a second interact opens nothing more, and the other container stays shut.
  setInput(s, a.id, { seq: 2, interact: true });
  step(s);
  assert.deepEqual(stateOf(s).containers, [{ opened: true }, { opened: false }]);
});

test('trunk presets reject unknown keys and give each trunk independent labels', () => {
  const car = { id: 'car', x: 0, y: 0, w: 120, h: 60 };
  const trunks = options => trunkContainers([{ ...car, interaction: { kind: 'trunk', side: 'W', ...options } }]);
  assert.deepEqual(trunks({}), []);
  assert.throws(() => trunks({ table: 'general', side: 'NW' }), RangeError);
  for (const invalid of [{ x: NaN }, { h: 0 }, { w: Infinity }, { r: 30 }, { points: [{ x: 0, y: 0 }] }]) {
    const interaction = { kind: 'trunk', side: 'W', table: 'general' };
    assert.throws(() => trunkContainers([{ ...car, ...invalid, interaction }]), RangeError);
  }
  for (const table of ['', 'unknown', 'constructor', '__proto__']) {
    assert.throws(() => trunks({ table }), RangeError);
  }
  const [first] = trunks({ table: 'general' });
  const [second] = trunks({ table: 'starter' });
  assert.notEqual(first.labels, second.labels);
  const labels = [];
  const [custom] = trunks({ table: 'common', labels });
  assert.deepEqual(custom.labels, []);
  assert.notEqual(custom.labels, labels);
});

test('a static rear marker opens once, projects by map index and rolls only common loot', async t => {
  const car = { id: 'yard:sedan', kind: 'container', x: 170, y: 170, w: 120, h: 60,
    interaction: { kind: 'trunk', side: 'W', table: 'common' } };
  const map = arena([container('other', 430, 320), ...trunkContainers([car])]);
  map.obstacles.push(car);
  const selected = content(CONTENT_ID);
  const s = await createGame(17, map, selected);
  t.after(() => disposePhysics(s));
  for (const p of s.players) { p.bot = false; p.input = {}; }
  const { ids, setup } = matchSetup(s);
  assert.equal(ids.containerIndex.get(car.id), 1);
  assert.deepEqual(setup.bodies.filter(b => b.id.kind === EntityId.container).map(b => b.id.id), [0]);
  const [a] = s.players;
  setInput(s, a.id, { seq: 1, interact: true, target: { kind: 'container', id: 1 } });
  step(s);
  const frame = snapshot(s);
  assert.deepEqual(frame.openedTrunks, [1]);
  assert.deepEqual(playerView(s, frame, a.id).openedTrunks, [1]);
  const [drop] = stateOf(s).items;
  assert.equal(drop.tier, 0);
  assert.deepEqual(map.containers[1].labels, ['common']);
  const pool = itemCatalogue(selected).filter(item => item.tier === 0 && item.labels.includes('common'));
  const expected = pool[Math.floor(itemRoll(17, JSON.stringify([car.id, 'item'])) * pool.length)];
  assert.equal(drop.kind, expected.kind === 'cure' ? 'bandage' : expected.kind);
  if (expected.kind === 'ammo') assert.deepEqual([drop.family, drop.count], [expected.family, expected.count]);
  assert.deepEqual([drop.x, drop.y], [140, 200]);
  setInput(s, a.id, { seq: 2, interact: true, target: { kind: 'container', id: 1 } });
  step(s);
  assert.deepEqual(snapshot(s).openedTrunks, [1]);
});

test('a wall between a contestant and the rear blocks an explicit search', async t => {
  const car = { id: 'parking', kind: 'container', x: 175, y: 170, w: 120, h: 60,
    interaction: { kind: 'trunk', side: 'W', table: 'general' } };
  const map = arena(trunkContainers([car]));
  map.obstacles.push(car, { id: 'wall', kind: 'ruin-wall', x: 155, y: 165, w: 5, h: 70 });
  const s = await createGame(17, map, content());
  t.after(() => disposePhysics(s));
  for (const p of s.players) { p.bot = false; p.input = {}; }
  setInput(s, s.players[0].id, { seq: 1, interact: true, target: { kind: 'container', id: 0 } });
  step(s);
  assert.deepEqual(stateOf(s).containers, [{ opened: false }]);
  assert.deepEqual(stateOf(s).items, []);
});

test('a container hook equips in the Q slot, reels toward a wall and cancels on Q', async t => {
  const site = { ...container('tool-case', 160, 200, 'starred-case'), schedule: 'general', labels: ['tool'] };
  const map = arena([site]);
  map.obstacles.push({ id: 'hook-wall', x: 300, y: 120, w: 24, h: 160 });
  // The shipped content has several tools; take the first seed whose case rolls the hook.
  let seed = 17;
  while (seed < 10017 && rollLoot(itemCatalogue(contentById(CONTENT_ID)), map, seed, site)?.id !== 'grappling-hook') seed++;
  const s = await createGame(seed, map, {
    ...contentById(CONTENT_ID), roster: { contestants: ['A', 'B'], gladiators: [] }, discovery: false,
  });
  t.after(() => disposePhysics(s));
  for (const p of s.players) { p.bot = false; p.input = {}; }
  const [a] = s.players;
  let seq = 0;
  const input = command => { setInput(s, a.id, { seq: ++seq, ...command }); step(s); };
  const current = () => stateOf(s).players[0];

  input({ interact: true });
  assert.equal(stateOf(s).items[0]?.tool, 'grappling-hook');
  // Tools are taken with E or Hand since content-20 (#1741): walk to the spilled hook, pressing E as it comes in reach.
  for (let i = 0; i < 16 && !current().inventory[4]; i++) input({ x: 1, aim: 0, interact: i % 2 === 1 });
  assert.equal(current().inventory[4]?.tool, 'grappling-hook');
  input({ skill: true, aim: 0 });
  assert.ok(snapshot(s).hookFlights?.length);
  for (let i = 0; i < 6 && !snapshot(s).hookFlights?.[0]?.anchored; i++) input({});
  assert.equal(snapshot(s).hookFlights?.[0]?.anchored, true);
  const origin = current().x;
  for (let i = 0; i < 5; i++) input({});
  assert.ok(current().x > origin + 2);
  input({ skill: true });
  assert.equal(snapshot(s).hookFlights?.length, 0);
  assert.equal(current().inventory[4]?.tool, 'grappling-hook');
  input({ skill: true });
  assert.equal(snapshot(s).hookFlights?.length, 0, 'cancelling does not reset cooldown');
});

test('an opt-in weapon definition rolls to its model and tier with its own starting ammo', async t => {
  const id = 'test-rifle-tier-2';
  const tier = 2;
  const labels = ['variant-test'];
  const base = SHIPPED_ITEMS.rifle;
  const spec = { ...base.spec, ammo: base.spec.ammo + 1 };
  SHIPPED_ITEMS[id] = { ...base, id, tier, spec, labels };
  t.after(() => { delete SHIPPED_ITEMS[id]; });
  const selectedContent = { ...content(), itemIds: [...SHIPPED_ITEM_IDS, id] };
  SHIPPED_ITEMS[id].tier = 6;
  assert.throws(() => itemCatalogue(selectedContent), { name: 'RangeError', message: /invalid tier 6/ });
  SHIPPED_ITEMS[id].tier = tier;
  const site = { ...container('variant-case', 160, 200), schedule: 'general', labels };
  const s = await createGame(17, arena([site]), selectedContent);
  t.after(() => disposePhysics(s));
  for (const p of s.players) { p.bot = false; p.input = {}; }
  setInput(s, s.players[0].id, { seq: 1, interact: true });
  step(s);
  const [weapon] = stateOf(s).items;
  assert.ok(weapon);
  assert.equal(weapon.weaponType, base.weaponType);
  assert.equal(weapon.quality, tier);
  assert.equal(weapon.ammo, spec.ammo);
});

test('container IDs the setup cannot carry are refused', async t => {
  for (const containers of [[container('a', 160, 200), container('a', 400, 300)], [container('say "hi"', 160, 200)], [container('', 160, 200)], [container('café', 160, 200)]]) {
    const s = await createGame(17, arena(containers), content());
    try { assert.throws(() => matchSetup(s), RangeError); } finally { disposePhysics(s); }
  }
  void t;
});

test('opt-in ammo definitions spill their family and count from a container', async t => {
  const selectedContent = { ...content(), itemIds: [...SHIPPED_ITEM_IDS, ...AMMO_ITEM_IDS] };
  const site = { ...container('ammo-case', 160, 200, 'ammo-canister'), labels: ['ammo'] };
  const s = await createGame(17, arena([site]), selectedContent);
  t.after(() => disposePhysics(s));
  for (const p of s.players) { p.bot = false; p.input = {}; }
  const expected = drawLoot(itemCatalogue(s.content), s.seed, site.id, siteWeights(s.map, site), site.labels);
  assert.equal(expected.kind, 'ammo');
  setInput(s, s.players[0].id, { seq: 1, interact: true });
  step(s);
  const [pickup] = stateOf(s).items;
  assert.equal(pickup.kind, 'ammo');
  assert.equal(pickup.family, expected.family);
  assert.equal(pickup.count, expected.count);
  assert.deepEqual(itemCatalogue(content()).filter(item => item.kind === 'ammo'), []);
});

test('opt-in SMG loot fires and both automatic weapons reload from one reserve', async t => {
  const selected = { ...structuredClone(contentById('content-weapons-1')),
    roster: { contestants: ['A', 'B'], gladiators: [] }, discovery: false };
  const site = { ...container('smg-case', 160, 200), labels: ['smg'] };
  const definition = drawLoot(itemCatalogue(selected), 17, site.id, siteWeights(arena([site]), site), site.labels);
  assert.equal(definition?.weaponType, 'smg');
  assert.equal(definition.tier, 1);
  assert.equal(selected.reloading.weapons.smg.family, 'automatic');
  assert.equal(selected.reloading.weapons.rifle.family, 'automatic');

  const s = await createGame(17, arena([site]), selected);
  t.after(() => disposePhysics(s));
  for (const player of s.players) { player.bot = false; player.input = {}; }
  const p = s.players[0];
  p.inventory[1] = { kind: 'weapon', weaponType: 'rifle', ammo: 0, instanceId: 'rifle', lineageId: 'rifle' };
  p.reserves.automatic = 10;
  identifyItems(s);
  let seq = 0;
  const tick = input => { setInput(s, p.id, { seq: ++seq, ...input }); step(s); };
  const player = () => stateOf(s).players[0];
  tick({ interact: true });
  assert.equal(stateOf(s).items[0]?.weaponType, 'smg');
  tick({ interact: true });
  const smgSlot = player().inventory.findIndex(item => item?.weaponType === 'smg');
  assert.ok(smgSlot >= 0, 'picked up the rolled SMG');
  tick({ slot: smgSlot });
  const beforeShot = player().inventory[smgSlot].ammo;
  tick({ attack: true, aim: 0 });
  const afterShot = player().inventory[smgSlot].ammo;
  assert.equal(afterShot, beforeShot - 1, 'firing consumes a round');
  tick({ reload: true });
  for (let i = 0; i < selected.reloading.weapons.smg.reloadTicks; i++) tick({});
  const afterSmgReload = player();
  assert.ok(afterSmgReload.inventory[smgSlot].ammo > afterShot);
  assert.ok(afterSmgReload.reserves.automatic < 10);
  const reserve = afterSmgReload.reserves.automatic;
  tick({ slot: 1 });
  tick({ reload: true });
  for (let i = 0; i < selected.reloading.weapons.rifle.reloadTicks; i++) tick({});
  assert.ok(player().inventory[1].ammo > 0);
  assert.ok(player().reserves.automatic < reserve, 'rifle draws from the same remaining reserve');
});

test('weapon templates expand authored tiers and reject invalid tiers', () => {
  const base = SHIPPED_ITEMS.pistol;
  const original = structuredClone(base);
  const expanded = expandWeaponTemplate(base, [
    { tier: 1, spec: {} },
    { tier: 3, spec: { damage: base.spec.damage + 7 } },
  ]);
  assert.deepEqual(expanded.map(item => [item.id, item.tier]), [['pistol', 1], ['pistol-tier-3', 3]]);
  assert.equal(expanded[1].spec.damage, base.spec.damage + 7);
  assert.equal(expanded[1].spec.cooldown, base.spec.cooldown);
  assert.equal(expanded[1].ammoFamily, base.ammoFamily);
  assert.deepEqual(base, original);
  for (const tiers of [[{ tier: 0, spec: {} }], [{ tier: 6, spec: {} }], [{ tier: 1, spec: {} }, { tier: 1, spec: {} }]]) {
    assert.throws(() => expandWeaponTemplate(base, tiers), RangeError);
  }
});

test('opt-in catalogue offers each weapon family at every tier with its loot labels', () => {
  const items = itemCatalogue(contentById('content-weapons-1'));
  for (const weaponType of ['pistol', 'rifle', 'shotgun', 'smg']) {
    for (let tier = 1; tier <= 5; tier++) {
      const expectedId = tier === 1 ? weaponType : `${weaponType}-tier-${tier}`;
      const matches = items.filter(item => item.id === expectedId);
      assert.equal(matches.length, 1, expectedId);
      assert.equal(matches[0].weaponType, weaponType);
      assert.equal(matches[0].tier, tier);
      assert.ok(matches[0].labels.includes('weapon') && matches[0].labels.includes(weaponType), expectedId);
    }
  }
  const prior = itemCatalogue(contentById('content-14'));
  assert.ok(prior.every(item => item.tier === 1));
  assert.ok(!prior.some(item => item.kind === 'weapon' && item.weaponType === 'smg'));
});

test('content replaces a non-weapon definition\'s tier, and refuses one for a weapon or an unselected item', () => {
  const tiers = Object.fromEntries(itemCatalogue(contentById('content-15')).filter(i => i.kind !== 'weapon').map(i => [i.id, i.tier]));
  assert.deepEqual([tiers.medkit, tiers.cell], [1, 3], 'the playtest tiers (#1531; shield removed in #1602)');
  assert.equal(SHIPPED_ITEMS.shield, undefined, 'the shield consumable is removed (#1602)');
  const withTiers = itemTiers => ({ ...structuredClone(contentById('content-14')), itemTiers });
  assert.throws(() => itemCatalogue(withTiers({ pistol: 2 })), /takes its tier from its definition/);
  assert.throws(() => itemCatalogue(withTiers({ 'ammo-nope': 2 })), /unselected item/);
  assert.throws(() => itemCatalogue(withTiers({ medkit: 6 })), /invalid tier/);
  assert.throws(() => itemCatalogue(withTiers({ medkit: -1 })), /invalid tier/);
});

test('content labels extend authored labels once and require a selected item', () => {
  const selected = contentById('content-22');
  const catalogue = itemCatalogue({ ...selected, itemLabels: { bandage: ['health', 'common', 'common'] } });
  assert.deepEqual(catalogue.find(item => item.id === 'bandage').labels, ['consumable', 'health', 'common']);
  assert.throws(() => itemCatalogue({ ...selected, itemLabels: { missing: ['common'] } }),
    /Label override for unselected item missing/);
});

test('content-21 ammo canisters and trunks roll tier-0 ground items through the Rust core (#1826)', async t => {
  const canister = { id: 'ammo-1', x: 160, y: 200, kind: 'ammo-canister', schedule: 'starter', labels: ['ammo'] };
  const s = await createGame(17, arena([canister]), content('content-21'));
  t.after(() => disposePhysics(s));
  for (const p of s.players) { p.bot = false; p.input = {}; }
  const [a] = s.players;
  setInput(s, a.id, { seq: 1, interact: true });
  step(s);
  const [drop] = stateOf(s).items;
  assert.equal(drop?.kind, 'ammo');
  assert.equal(drop?.tier, 0, 'ammo canister under content-21 marks its ground ammo tier 0');

  // Dropping reserve ammo under content-21 also preserves tier 0 on the new ground item.
  const dropAmmo = async contentId => {
    const game = await createGame(17, arena([]), {
      ...structuredClone(contentById(contentId)),
      roster: { contestants: ['A', 'B'], gladiators: [] },
      discovery: false,
    });
    t.after(() => disposePhysics(game));
    for (const p of game.players) { p.bot = false; p.input = {}; }
    game.players[0].reserves = { pistol: 12, automatic: 0, shotgun: 0 };
    setInput(game, game.players[0].id, { seq: 1, dropAmmo: { family: 'pistol', count: 6 } });
    step(game);
    return stateOf(game).items[0];
  };
  const commonDrop = await dropAmmo('content-21');
  assert.equal(commonDrop?.kind, 'ammo');
  assert.equal(commonDrop?.tier, 0, 'dropped reserve ammo keeps tier 0 under content-21');
  const legacyDrop = await dropAmmo('content-20');
  assert.equal(legacyDrop?.kind, 'ammo');
  assert.equal(legacyDrop?.tier, undefined, 'dropped reserve ammo preserves legacy content-20 behavior');
});
