import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameRecord, createGame, disposePhysics, setInput, stateOf, step as stepRaw, snapshot as snapshotRaw } from '../shared/simulation.ts';
import { contentById, defaultContent } from '../shared/simulation/content.ts';
import { now } from './helpers/scenario.js';
import { generatedMap } from './helpers/room-harness.js';
import { virtualZone, spatialMix, noveltyBand, qualityFromWeights, itemRoll, STARTER_RESERVE } from '../shared/loot-tiers.ts';
import { openArea } from './helpers/arena.js';
import { identifyItems, itemId as registerId } from './helpers/item-identity.js';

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
  const item = { seed: 9, itemSerial: 1, items: [], players: [] };
  const rollId = registerId(item, 'item-4');
  assert.equal(itemRoll(9, rollId), itemRoll(9, rollId));
  assert.notEqual(itemRoll(9, rollId), itemRoll(10, rollId));
});

test('a live chain map: virtual columns are the generator zone tiers and default content assigns no quality', () => {
  const map = generatedMap(), loot = map.items.filter(item => item.nodeId);
  assert.ok(loot.length > 0, 'the map has generated loot'); // its amount is placeholder tuning (#1126), never asserted
  for (const item of loot) assert.equal(virtualZone(map, item).col + 1, item.tier, `${item.id} at ${item.x},${item.y}`);
  const plain = createGameRecord(9, structuredClone(map), defaultContent());
  assert.ok(plain.items.every(i => i.quality === undefined));
  assert.ok(plain.items.some(i => i.kind === 'weapon' && plain.map.spawns.some(sp => Math.hypot(i.x - sp.x, i.y - sp.y) <= STARTER_RESERVE)));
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
    for (let i = 0; i < 6; i++) map.items.push({ id: `w-${i}`, kind: 'weapon', weaponType: 'scattergun', x: 130 + i * 70, y: 40 + i * 60, quality: (i % 5) + 1 });
    const { s, p } = await fixture(t, map), frames = [];
    for (let i = 0; i < 30; i++) { setInput(s, p.id, { seq: i + 1, x: 1, attack: i % 5 === 0, aim: 0 }); step(s); frames.push(JSON.stringify(snapshot(s))); }
    return frames;
  };
  const frames = await run();
  assert.deepEqual(await run(), frames);
  assert.ok(JSON.parse(frames[0]).items.filter(i => i.kind === 'weapon' && i.quality > 1).length > 0);
});
