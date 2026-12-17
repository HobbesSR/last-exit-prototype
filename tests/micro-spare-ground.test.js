import test from 'node:test';
import assert from 'node:assert/strict';
import { spareGround, rankParcelFits } from '../map/micro/sdk.ts';
import { cellsOf } from './helpers/cells.js';

test('measures irregular components after reservations and orders ties spatially', () => {
  const cells = [...cellsOf(7, 2), { x: 0, y: 2 }, { x: 9, y: 0 }];
  const reserved = new Set(['3,0', '3,1']);
  const parcels = spareGround(cells, reserved, 2);
  assert.deepEqual(parcels.map(p => p.box), [
    { x: 0, y: 0, w: 3, h: 2 }, { x: 4, y: 0, w: 3, h: 2 },
  ]);
  assert.equal(parcels[0].cells.length, 7);
  assert.deepEqual(spareGround([...cells].reverse(), reserved, 2), parcels);
  assert.deepEqual(spareGround(cells, new Set(cells.map(c => `${c.x},${c.y}`)), 2), []);
});


test('parcel fit respects orientation, size limits and parent order on ties', () => {
  const lane = { type: 'open', minimum: [3, 8], preferred: [3, 16], maximum: [5, 24] };
  const pocket = { type: 'cover', minimum: [3, 4], preferred: [6, 9] };
  const other = { ...pocket, type: 'alternate' };
  const choices = [pocket, lane, other];
  const rank = (w, h) => rankParcelFits({ x: 0, y: 0, w, h }, choices);
  assert.deepEqual(rank(16, 3), [lane, pocket, other]);
  assert.deepEqual(rank(3, 16), rank(16, 3));
  assert.deepEqual(rank(6, 9), [pocket, other]);
  assert.deepEqual(rank(2, 16), []);
});
