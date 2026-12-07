import test from 'node:test';
import assert from 'node:assert/strict';
import { generateLiveMap, liveChainParams, liveMismatch, liveRecipeMismatch, liveZoneSize, DEFAULT_LIVE_ZONE_SIZE, LIVE_ZONE_SIZES } from '../map/live.ts';
import { generateMacro } from '../map/chain.ts';
import { defaultContent } from '../shared/simulation/content.ts';

// Macro alone states the recipe, so no region is built here. The core-site case reads seed 1's built
// chain and is in tests/slow/live-map-adapter.test.js: building a map is slow-tier work (31, #1071).
let defaultChain;
const liveChain = () => defaultChain ??= generateMacro('1', liveChainParams());

test('a room can be generated at each authored size, and only those', () => {
  assert.deepEqual(LIVE_ZONE_SIZES.map(({ zoneWidth, zoneHeight }) => `${zoneWidth}x${zoneHeight}`), ['12x6', '24x12', '36x18']);
  // A room naming no size is generated at the first; tests/slow/room-sizes plays a room at each size (ROOM_SIZES=all).
  assert.equal(DEFAULT_LIVE_ZONE_SIZE, LIVE_ZONE_SIZES[0]);
  assert.equal(liveZoneSize({ zoneWidth: 24, zoneHeight: 6 }), undefined);
  assert.throws(() => generateLiveMap(1, defaultContent(), { zoneWidth: 24, zoneHeight: 6 }), /no bundled library/);
  const playground = { ...liveChain(), layout: { ...liveChain().layout, params: { ...liveChainParams(), mode: 'playground', zoneWidth: 20, zoneHeight: 9 } } };
  assert.match(liveRecipeMismatch(playground).join(), /20 x 9 zones isn't a size a room can use/);
});

test('a recipe with an opt-in param the room does not use is not a room recipe, and off equals absent (#1678)', () => {
  const withParams = params => ({ ...liveChain(), layout: { ...liveChain().layout, params } });
  const absent = liveChain(), off = withParams({ ...liveChainParams(), starterToolCount: 0 }), on = withParams({ ...liveChainParams(), starterToolCount: 8 });
  // A saved map is compared with what its seed generates; the room's recipe leaves the param out. Passing that
  // map as `fresh` keeps this to the comparison, without building regions.
  for (const check of [map => liveRecipeMismatch(map), map => liveMismatch(map, undefined, absent)]) {
    assert.deepEqual(check(absent), []);
    assert.deepEqual(check(off), [], 'off is the same recipe as absent, whole');
    assert.deepEqual(check(on), ['starterToolCount is 8; a room uses 0']);
  }
  // Only the off value is dropped: the rest of the layout is still compared as stored.
  const moved = withParams({ ...liveChainParams(), starterToolCount: 0 });
  moved.layout = { ...moved.layout, slots: [{ ...moved.layout.slots[0], orientation: (moved.layout.slots[0].orientation + 90) % 360 }, ...moved.layout.slots.slice(1)] };
  assert.match(liveMismatch(moved, undefined, absent).join(), /^the map isn't the one its seed generates \(layout\.slots\[0\]\.orientation: /);
});
