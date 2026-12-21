import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareGroundItems, itemsNear } from '../shared/simulation/ground-items.ts';
import { createGame } from '../shared/simulation/game.ts';
import { prepareMovementGeometry } from '../shared/movement.ts';
import { PREPARATION_CHUNK } from '../shared/obstacle-cache.ts';
import { arena } from './helpers/arena.js';

function fixture() {
  const reads = { x: 0 };
  const records = Array.from({ length: 130 }, (_, i) => Object.freeze({
    id: `i${i}`, kind: 'ammo', y: 300,
    get x() { reads.x++; return i * 400; },
  }));
  return { records, reads };
}

const noYield = async () => {};

test('ground preparation builds the grid before first query and preserves nearby list order', async () => {
  const { records, reads } = fixture();
  records.splice(0, 4, records[3], records[0], records[2], records[1]);
  await prepareGroundItems(records, noYield);
  assert.ok(reads.x >= records.length, 'preparation has read every item position');
  reads.x = 0;
  const nearby = itemsNear(records, { x: 800, y: 300 }, 900);
  assert.deepEqual(nearby.map(item => item.id), ['i3', 'i0', 'i2', 'i1', 'i4']);
  assert.ok(reads.x < records.length, 'first query does not rebuild the entire grid');
});

test('a cancelled ground preparation does not publish its partial grid', async () => {
  const { records, reads } = fixture();
  await assert.rejects(prepareGroundItems(records, async () => { throw new Error('cancel'); }), /cancel/);
  reads.x = 0;
  assert.equal(itemsNear(records, { x: 0, y: 300 }, 45)[0], records[0]);
  assert.ok(reads.x >= records.length, 'lazy fallback rebuilt from the full list after cancellation');
});

test('cancelling game preparation between movement batches leaves the full map to retry', async () => {
  const resolved = new Set();
  const obstacles = Array.from({ length: 2 * PREPARATION_CHUNK + 1 }, (_, i) => ({
    id: `o${i}`, y: 100, w: 10, h: 10,
    get x() { resolved.add(i); return 100 + i * 40; },
  }));
  const { map } = arena({ cols: 64, rows: 2, obstacles });
  const cancel = new Error('cancel');
  let yields = 0;
  await assert.rejects(createGame(9, map, undefined, async () => {
    if (++yields === 2) throw cancel;
  }), error => error === cancel);
  assert.equal(resolved.size, 2 * PREPARATION_CHUNK, 'cancelled before the final obstacle');

  resolved.clear();
  await prepareMovementGeometry(map, noYield);
  assert.equal(resolved.size, obstacles.length, 'retry rebuilt every collider');
});
