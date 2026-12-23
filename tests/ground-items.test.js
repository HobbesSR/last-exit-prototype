import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, createGameRecord, disposePhysics, snapshot, step } from '../shared/simulation.ts';
import { startGame } from '../shared/simulation/tick.ts';
import { contentById } from '../shared/simulation/content.ts';
import { addItems, groundItem, groundList, groundPosition, itemsJson, itemsNear, publishItems, removeItem, replaceItem } from '../shared/simulation/ground-items.ts';
import { openArea } from './helpers/arena.js';
import { identifyItems, itemId, itemLabel } from './helpers/item-identity.js';
import { withReloading } from './helpers/reloading-content.js';

// #655 stage 1: a published ground list and its records are shared, and a change replaces only what it touches.
const arena = items => ({ width: 600, height: 400,
  playableArea: openArea(600, 400, 100),
  obstacles: [], gates: [], hazards: [], spawns: [{ x: 120, y: 200 }, { x: 400, y: 200 }],
  stations: [], chargers: [], sensors: [], items, traps: [],
  buildings: [], exit: { x: 550, y: 200 }, entry: { x: 50, y: 200 }, gaps: [] });
const content = (reloading = true) => ({ ...withReloading(contentById('content-7'), reloading),
  roster: { contestants: ['A', 'B'], gladiators: [] }, discovery: false });
const pile = (id, x, count = 20) => ({ id, kind: 'ammo', family: 'pistol', count, x, y: 300 });
const scenario = items => identifyItems({ items, players: [] });
const identifiedPile = (s, label, x, count) => pile(itemId(s, label), x, count);
const labels = (s, items) => items.map(item => itemLabel(s, item.id));

test('body ownership lookup stays independent of ground size after helper removal (#863)', () => {
  let reads = 0;
  const items = Array.from({ length: 1000 }, (_, i) => pile(`i${i}`, 300));
  const removed = items[0], retained = items.at(-1);
  const s = scenario(new Proxy(items, { get(target, key, receiver) {
    if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
    return Reflect.get(target, key, receiver);
  } }));
  assert.equal(groundItem(s, retained.id), retained);
  assert.equal(groundPosition(s, removed.id), 0);
  removeItem(s, removed);
  reads = 0;
  assert.equal(groundItem(s, removed.id), undefined);
  assert.equal(groundItem(s, retained.id), retained);
  assert.equal(reads, 0, 'ownership checks neither rebuild positions nor walk unrelated ground records');
  const moved = { ...retained, x: 450 };
  replaceItem(s, retained, moved);
  assert.equal(groundItem(s, retained.id), moved);
  const frame = publishItems(s);
  addItems(s, identifiedPile(s, 'appended', 200));
  assert.equal(groundItem(s, itemId(s, 'appended')), s.items.at(-1));
  assert.equal(frame.length, 999);
  assert.equal(groundItem({ items: frame }, retained.id), moved);
  s.items.push(identifiedPile(s, 'raw-push', 250));
  assert.equal(groundItem(s, itemId(s, 'raw-push')), s.items.at(-1), 'raw appends rebuild the record lookup');
  groundPosition(s, itemId(s, 'i1'));
  s.items[0] = identifiedPile(s, 'raw-replacement', 100);
  assert.equal(groundItem(s, itemId(s, 'i1')), undefined, 'an existing positional index still detects a replaced id');
  assert.equal(groundItem(s, itemId(s, 'raw-replacement')), s.items[0]);
  s.items[0] = { ...s.items[0], x: 175 };
  assert.equal(groundItem(s, itemId(s, 'raw-replacement')), s.items[0], 'same-id raw replacement reads the indexed record');
  groundList(s).splice(0, 1, identifiedPile(s, 'scenario', 150));
  assert.equal(groundItem(s, itemId(s, 'scenario')), s.items[0], 'arbitrary edits through groundList invalidate lookup');
});

test('an unchanged ground is published once, frozen, and never cloned', () => {
  const s = createGameRecord(17, arena([pile('a', 300), pile('b', 500)]), content());
  const first = publishItems(s), text = itemsJson(first);
  assert.equal(publishItems(s), first);
  assert.equal(itemsJson(publishItems(s)), text, 'the published list keeps its serialization');
  assert.ok(first.every(Object.isFrozen));
  assert.throws(() => { first[0].count = 1; }, TypeError);
  // The list itself is marked, not frozen (V8 filters and serializes frozen arrays slowly): a rule's change copies it.
  groundList(s).push(identifiedPile(s, 'c', 100));
  assert.deepEqual(labels(s, first), ['a', 'b']);
});

test('a partial pickup changes only its own record, in its place', async () => {
  const s = await createGame(17, arena([pile('near', 120), pile('far', 500)]), content()), [p] = s.players;
  for (const q of s.players) q.bot = false;
  p.x = 300; p.y = 300; p.reserves.pistol = 60;
  try {
    step(s);
    const [near, far] = snapshot(s).items;
    assert.ok(startGame(s).boundary.teleport(p.id, [120, 300]));
    step(s);
    assert.deepEqual(snapshot(s).items, [{ ...near, count: 8 }, far]);
  } finally { disposePhysics(s); }
});

test('adding to a published ground copies the list once and leaves the published one alone', () => {
  const s = createGameRecord(17, arena([pile('a', 300)]), content());
  const published = publishItems(s);
  const runtimeRecord = s.items[0];
  groundList(s).push(identifiedPile(s, 'b', 400));
  groundList(s).push(identifiedPile(s, 'c', 450));
  assert.deepEqual(labels(s, published), ['a']);
  assert.deepEqual(labels(s, s.items), ['a', 'b', 'c']);
  assert.equal(s.items[0], runtimeRecord, 'appending reuses the untouched numeric runtime record');
  assert.equal(itemLabel(s, groundItem(s, itemId(s, 'c')).id), 'c');
  assert.throws(() => replaceItem(s, s.items[0], { ...s.items[0], id: itemId(s, 'other') }), /replacing ground item/);
});

test('the item grid offers every record in reach, in list order, through adds, removals, moves and publications (#641)', () => {
  let seed = 641;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const at = () => random() < 0.03 ? NaN : random() * 2000 - 200;
  const s = scenario(Array.from({ length: 300 }, (_, i) => ({ id: `i${i}`, kind: 'med', x: at(), y: at() })));
  const frames = [];
  let serial = 300;
  for (let step = 0; step < 2000; step++) {
    const items = s.items, roll = random(), item = items[Math.floor(random() * items.length)];
    if (roll < 0.2) addItems(s, { id: itemId(s, `i${serial++}`), kind: 'med', x: at(), y: at() });
    else if (roll < 0.35 && item) removeItem(s, item);
    else if (roll < 0.6 && item) replaceItem(s, item, { ...item, x: item.x + random() * 80 - 40, y: item.y + random() * 80 - 40 });
    else if (roll < 0.65 && item && !Object.isFrozen(item)) item.x = at(); // Before its first frame, a record may still be moved in place.
    else if (roll < 0.75) frames.push({ list: publishItems(s), ids: s.items.map(i => i.id) });
    const p = { x: random() * 1600, y: random() * 1600 }, reach = [38, 45, 130][step % 3];
    const expected = s.items.filter(i => !(Math.hypot(i.x - p.x, i.y - p.y) > reach));
    assert.deepEqual(itemsNear(s, p, reach).filter(i => expected.includes(i)), expected, `step ${step}`);
  }
  assert.ok(frames.length > 100);
  for (const frame of frames) assert.deepEqual(frame.list.map(i => i.id), frame.ids, 'a published list never changes');
  const p = { x: 500, y: 500 };
  assert.ok(itemsNear(s, p, 45).length < s.items.length / 4, 'a query reads a neighbourhood, not the map');
  assert.deepEqual(itemsNear(s, { x: NaN, y: 0 }, 45), s.items, 'a position that compares as nothing is offered everything');
});
