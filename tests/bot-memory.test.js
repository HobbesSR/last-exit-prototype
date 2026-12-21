import test from 'node:test';
import assert from 'node:assert/strict';
import { ItemMemory, rememberedItems } from '../shared/simulation/bot-memory.ts';

// Item queries preserve insertion order because ties go to the first match.

/** A small deterministic generator, so a failure replays. */
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const item = (id, kind, x, y) => ({ id, kind, x, y });

test('remembered items answer for cells and for near loot as a scan in insertion order would', () => {
  const random = rng(3), memory = new ItemMemory(), plain = new Map();
  const edit = (id, record) => { memory.set(id, record); plain.set(id, record); };
  for (let step = 0; step < 600; step++) {
    const roll = random(), id = `i${Math.floor(random() * 40)}`;
    if (roll < 0.55) edit(id, item(id, random() < 0.25 ? 'cell' : random() < 0.5 ? 'med' : 'ammo', Math.floor(random() * 1500), Math.floor(random() * 900)));
    else if (roll < 0.9) { memory.delete(id); plain.delete(id); }
    else if (roll < 0.92) { memory.clear(); plain.clear(); }
    assert.deepEqual([...memory.keys()], [...plain.keys()]);
    assert.deepEqual(memory.cellItems(), [...plain.values()].filter(i => i.kind === 'cell'), `cells at step ${step}`);
    const at = { x: Math.floor(random() * 1500), y: Math.floor(random() * 900) }, reach = 210;
    const near = memory.near(at, reach), wanted = [...plain.values()].filter(i => i.kind !== 'cell' && Math.hypot(i.x - at.x, i.y - at.y) < reach);
    assert.deepEqual(near.filter(i => Math.hypot(i.x - at.x, i.y - at.y) < reach), wanted, `loot near ${at.x},${at.y} at step ${step}`);
    assert.ok(near.every(i => i.kind !== 'cell'), 'a superset of loot, never a cell');
    assert.deepEqual(near, [...plain.values()].filter(i => near.includes(i)), 'in insertion order');
  }
});

test('replacing a remembered item keeps its place; one that moves or changes kind is found where it is now', () => {
  const memory = new ItemMemory();
  memory.set('a', item('a', 'ammo', 100, 100)).set('b', item('b', 'med', 120, 100)).set('c', item('c', 'cell', 500, 500));
  memory.set('a', item('a', 'ammo', 900, 900));
  assert.deepEqual(memory.near({ x: 110, y: 100 }, 50).map(i => i.id), ['b']);
  assert.deepEqual(memory.near({ x: 900, y: 900 }, 50).map(i => i.id), ['a']);
  memory.set('b', item('b', 'cell', 120, 100));
  assert.deepEqual(memory.cellItems().map(i => i.id), ['b', 'c'], 'an id that changes kind keeps the place it was remembered in');
  assert.deepEqual([...memory.keys()], ['a', 'b', 'c']);
  memory.set('b', item('b', 'cell', 10, 10));
  assert.deepEqual(memory.cellItems().map(i => i.id), ['b', 'c'], 'a replaced cell keeps its place among the cells');
});

test('an item at no usable position is offered to every query', () => {
  const memory = new ItemMemory();
  memory.set('odd', item('odd', 'med', NaN, 5)).set('far', item('far', 'med', 5000, 5000));
  assert.deepEqual(memory.near({ x: 0, y: 0 }, 210).map(i => i.id), ['odd']);
  memory.delete('odd');
  assert.deepEqual(memory.near({ x: 0, y: 0 }, 210), []);
  memory.set('near', item('near', 'med', 10, 10));
  assert.deepEqual(memory.near({ x: NaN, y: 0 }, 210).map(i => i.id), ['far', 'near'], 'with no usable point, everything is offered');
  memory.set('odd', item('odd', 'med', NaN, 5));
  assert.deepEqual(memory.near({ x: NaN, y: 0 }, 210).map(i => i.id), ['far', 'near', 'odd'], 'each once, an unplaced item included');
});

test('a scenario that sets a plain Map of items is indexed in its order, once', () => {
  const memory = { discovered: new Set(), items: new Map([['x', item('x', 'cell', 1, 1)], ['y', item('y', 'med', 2, 2)]]) };
  const indexed = rememberedItems(memory);
  assert.equal(memory.items, indexed);
  assert.deepEqual(indexed.cellItems().map(i => i.id), ['x']);
  assert.equal(rememberedItems(memory), indexed);
  assert.equal(rememberedItems({ discovered: new Set() }), undefined, 'a bot that remembers nothing gains nothing');
});
