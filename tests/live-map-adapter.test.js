import test from 'node:test';
import assert from 'node:assert/strict';
import { generateLiveMap, liveChainParams, liveMismatch, liveRecipeMismatch, liveZoneSize, DEFAULT_LIVE_ZONE_SIZE, LIVE_ZONE_SIZES } from '../map/live.ts';
import { bundledLibrary, generateMacro } from '../map/chain.ts';
import { PREVIEW_EXPERIMENTS, experimentLibrary } from '../map/tools/lab-state.ts';
import { microMetrics } from '../map/micro/metrics.ts';
import { contentById, contentSizes, defaultContent } from '../shared/simulation/content.ts';
import { itemCatalogue } from '../shared/simulation/item-catalogue.ts';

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

test("a room's library carries its server's experiments, so a map is a room's only with the same ones", () => {
  const plain = { ...liveChain(), library: bundledLibrary(liveChainParams()) };
  const preview = { ...plain, library: experimentLibrary(plain.library, PREVIEW_EXPERIMENTS) };
  assert.deepEqual(liveRecipeMismatch(plain), []);
  assert.deepEqual(liveRecipeMismatch(preview, undefined, PREVIEW_EXPERIMENTS), []);
  assert.deepEqual(liveRecipeMismatch(preview), ["the library isn't the bundled one"]);
  assert.deepEqual(liveRecipeMismatch(plain, undefined, PREVIEW_EXPERIMENTS), ["the library isn't the bundled one with this server's experiments"]);
});

test('a room checks its map at the bodies its content states alone, and at the default sizes otherwise (#1982)', () => {
  const content = defaultContent(), { geometry } = content.actorPhysics;
  assert.equal(liveChainParams(content).contestantBody, undefined, 'legacy sizes give no body params');
  assert.deepEqual(liveChainParams(contentById('content-21')), liveChainParams(content), 'older routes fit the same reserved starts');
  const custom = structuredClone(content);
  custom.actorPhysics.geometry.gladiator.legacy.navigationClearance = 24;
  custom.respawn.clearance = 30;
  assert.deepEqual(liveChainParams(custom), liveChainParams(content), 'intermediate clearance fits independently of respawn tuning');
  custom.actorPhysics.geometry.gladiator.legacy.navigationClearance = 26;
  assert.throws(() => liveChainParams(custom), /gladiator hurt radius and clearance at most 25/);
  const bare = role => ({ headRadius: geometry[role].headRadius, bodyRadius: role === 'contestant' ? 30 : 42 });
  const sized = { ...content, actorPhysics: { ...content.actorPhysics, geometry: { contestant: bare('contestant'), gladiator: bare('gladiator') } } };
  const live = liveChainParams(sized);
  assert.deepEqual([live.contestantBody, live.hunterBody], [30, 42]);
  const plain = { ...liveChain(), layout: { ...liveChain().layout, params: liveChainParams(content) } };
  assert.deepEqual(liveRecipeMismatch(plain, sized), ['contestantBody is absent; a room uses 30', 'hunterBody is absent; a room uses 42']);
  // A region's live checks then use those bodies, sized exactly as the match sizes them.
  const metrics = microMetrics({ cellSize: 48, bodies: { contestant: 30, hunter: 42 } }), match = contentSizes(sized);
  assert.deepEqual(metrics.body, { contestant: match.contestant.hurt, hunter: match.gladiator.hurt });
  assert.deepEqual(metrics.clearance, { contestant: match.contestant.clearance, hunter: match.gladiator.clearance });
  const odd = { ...content, actorPhysics: { ...content.actorPhysics, geometry: { ...geometry, contestant: { ...geometry.contestant, legacy: { hurtRadius: 13 } } } } };
  assert.throws(() => liveChainParams(odd), /default contestant hurt radius/);
});

test('a room asks for its content\'s starter tools, and an off param is the same recipe as absent (#1678, #1679)', () => {
  const withParams = params => ({ ...liveChain(), layout: { ...liveChain().layout, params } });
  const live = liveChainParams(), { starterToolCount, ...rest } = live;
  assert.equal(starterToolCount, itemCatalogue(defaultContent()).filter(item => item.kind === 'tool').length);
  // A map without the room's tools isn't a room's, whether it leaves the param out or states it off.
  for (const map of [withParams(rest), withParams({ ...live, starterToolCount: 0 })])
    assert.deepEqual(liveRecipeMismatch(map), [`starterToolCount is 0; a room uses ${starterToolCount}`]);
  // Content without tools asks for none, stated off; a map that leaves the param out is the same recipe. A saved
  // map is compared with what its seed generates; passing that map as `fresh` keeps this to the comparison,
  // without building regions.
  const content = defaultContent(), toolless = { ...content, itemIds: itemCatalogue(content).filter(item => item.kind !== 'tool').map(item => item.id) };
  const stated = withParams(liveChainParams(toolless)), absent = withParams(rest);
  assert.equal(stated.layout.params.starterToolCount, 0);
  for (const check of [map => liveRecipeMismatch(map, toolless), map => liveMismatch(map, toolless, stated)]) {
    assert.deepEqual(check(stated), []);
    assert.deepEqual(check(absent), [], 'absent is the same recipe as off, whole');
    assert.deepEqual(check(withParams(live)), [`starterToolCount is ${starterToolCount}; a room uses 0`]);
  }
  // Only the off value is dropped: the rest of the layout is still compared as stored.
  const moved = withParams(rest);
  moved.layout = { ...moved.layout, slots: [{ ...moved.layout.slots[0], orientation: (moved.layout.slots[0].orientation + 90) % 360 }, ...moved.layout.slots.slice(1)] };
  assert.match(liveMismatch(moved, toolless, stated).join(), /^the map isn't the one its seed generates \(layout\.slots\[0\]\.orientation: /);
});
