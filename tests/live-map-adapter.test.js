import test from 'node:test';
import assert from 'node:assert/strict';
import { generateLiveMap, liveChainParams, liveLibrary, liveMismatch, liveRecipeMismatch, liveZoneSize, DEFAULT_LIVE_ZONE_SIZE, LIVE_ZONE_SIZES } from '../map/live.ts';
import { bundledLibrary, generateMacro } from '../map/chain.ts';
import { ROOM_PARAMS } from '../map/room-params.ts';
import { makeZones } from '../map/macro/src/chain/zones.ts';
import { tierField } from '../map/tier-field.ts';
import { smoothMix } from '../shared/loot-tiers.ts';
import { microMetrics } from '../map/micro/metrics.ts';
import { contentById, contentSizes, defaultContent } from '../shared/simulation/content.ts';

// Macro alone states the recipe, so no region is built here. The core-site case reads seed 1's built
// chain and is in tests/slow/live-map-adapter.test.js: building a map is slow-tier work (31, #1071).
let defaultChain;
const liveChain = () => defaultChain ??= generateMacro('1', liveChainParams(), liveLibrary(liveChainParams()));

test('a room can be generated at each authored size, and only those', () => {
  assert.deepEqual(LIVE_ZONE_SIZES.map(({ zoneWidth, zoneHeight }) => `${zoneWidth}x${zoneHeight}`), ['12x6', '24x12', '36x18']);
  // A room naming no size is generated at the first; tests/slow/room-sizes plays a room at each size (ROOM_SIZES=all).
  assert.equal(DEFAULT_LIVE_ZONE_SIZE, LIVE_ZONE_SIZES[0]);
  assert.equal(liveZoneSize({ zoneWidth: 24, zoneHeight: 6 }), undefined);
  assert.throws(() => generateLiveMap(1, defaultContent(), { zoneWidth: 24, zoneHeight: 6 }), /no bundled library/);
  const playground = { ...liveChain(), layout: { ...liveChain().layout, params: { ...liveChainParams(), mode: 'playground', zoneWidth: 20, zoneHeight: 9 } } };
  assert.match(liveRecipeMismatch(playground).join(), /20 x 9 zones isn't a size a room can use/);
});

test('a room refuses a map whose library is not the one it serves', () => {
  const plain = liveChain(), refused = "the library isn't the one this server's rooms use";
  const params = { buildingStyles: 'storefront: violet-brick' }, styled = { ...plain, library: liveLibrary(liveChainParams(), params) };
  assert.deepEqual(liveRecipeMismatch(plain), []);
  assert.deepEqual(liveRecipeMismatch(styled, undefined, params), []);
  assert.deepEqual(liveRecipeMismatch(styled), [refused]);
  assert.deepEqual(liveRecipeMismatch(plain, undefined, params), [refused]);
  assert.deepEqual(liveRecipeMismatch({ ...plain, library: bundledLibrary(liveChainParams()) }), [refused], 'the chain\'s own library, without the room\'s switches');
});

test('a room refuses a map made for another roster', () => {
  const eight = contentById('content-23'), params = liveChainParams(eight), map = { ...liveChain(), layout: { ...liveChain().layout, params }, library: liveLibrary(params) };
  assert.deepEqual(liveRecipeMismatch(map, eight), []);
  assert.deepEqual(liveRecipeMismatch(liveChain(), eight), ['contestantCount is 15; a room uses 8']);
});

test('a room asks for the rounded edge, the smooth tier field and every region switch, and plays only such a map (#2228)', () => {
  const { arenaEdge, tierField } = liveChainParams();
  assert.deepEqual([arenaEdge, tierField], ['enclosing', 'smooth']);
  const library = liveLibrary(liveChainParams());
  for (const [name, { params }] of Object.entries(library.cellClasses))
    for (const key of ['regionYards', 'hazardSites', 'sceneLighting']) assert.equal(params[key], 'on', `${name} ${key}`);
  // Each one can be turned off alone, for a comparison, and a room refuses the result.
  for (const [name, value, reason] of [['arenaEdge', 'stepped', 'arenaEdge is stepped; a room uses enclosing'], ['tierField', 'zones', 'tierField is zones; a room uses smooth'],
    ...['regionYards', 'hazardSites', 'sceneLighting'].map(key => [key, 'off', "the library isn't the one this server's rooms use"])]) {
    const without = { [name]: value }, params = liveChainParams(undefined, undefined, without);
    const map = { ...liveChain(), layout: { ...liveChain().layout, params }, library: liveLibrary(params, without) };
    assert.equal(liveRecipeMismatch(map)[0], reason);
    assert.deepEqual(liveRecipeMismatch(map, undefined, without), []);
  }
  assert.deepEqual(Object.keys(ROOM_PARAMS), ['arenaEdge', 'tierField', 'regionYards', 'hazardSites', 'sceneLighting']);
});

test('the smooth tier field lies on the zones the generator tiers, at every size and with a margin round them', () => {
  assert.equal(tierField(liveChainParams(undefined, undefined, { tierField: 'zones' }), 48), undefined);
  for (const size of LIVE_ZONE_SIZES) for (const arenaEdge of ['stepped', 'enclosing']) {
    const params = liveChainParams(undefined, size, { arenaEdge, tierField: 'smooth' }), field = tierField(params, 48);
    const mix = (x, y) => smoothMix(field, { x: x * 48, y: y * 48 });
    for (const { id, col, row, tier, bonus, cells: [x0, y0, x1, y1] } of makeZones(params)) {
      const zone = Math.min(5, tier + bonus), label = `${size.zoneWidth}x${size.zoneHeight} ${arenaEdge} ${id}`;
      if (col % 4 && row % 4) assert.ok(Math.abs(mix((x0 + x1 + 1) / 2, (y0 + y1 + 1) / 2) - zone) < 1e-9, `${label}: its own mix at its centre`);
      for (const x of [x0, x1 + 1]) for (const y of [y0, y1 + 1])
        assert.ok(Math.abs(mix(x, y) - zone) <= 1 + 1e-9, `${label}: ${mix(x, y)} at a corner of mix ${zone}`);
    }
  }
});

test('a room checks its map at the bodies its content states alone, and at the default sizes otherwise (#1982)', () => {
  const content = defaultContent(), { geometry } = content.actorPhysics;
  assert.equal(liveChainParams(content).contestantBody, undefined, 'legacy sizes give no body params');
  assert.deepEqual(liveChainParams(contentById('content-21')), liveChainParams(contentById('content-23')), 'older routes fit the same reserved starts');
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

test('a room leaves starter tools off, and off is the same recipe as absent', () => {
  const withParams = params => ({ ...liveChain(), layout: { ...liveChain().layout, params } });
  const live = liveChainParams(), stated = withParams({ ...live, starterToolCount: 0 }), absent = withParams(live);
  assert.equal(live.starterToolCount, undefined);
  for (const check of [map => liveRecipeMismatch(map), map => liveMismatch(map, undefined, stated)]) {
    assert.deepEqual(check(stated), []);
    assert.deepEqual(check(absent), []);
    assert.deepEqual(check(withParams({ ...live, starterToolCount: 1 })), ['starterToolCount is 1; a room uses 0']);
  }
  const moved = withParams(live);
  moved.layout = { ...moved.layout, slots: [{ ...moved.layout.slots[0], orientation: (moved.layout.slots[0].orientation + 90) % 360 }, ...moved.layout.slots.slice(1)] };
  assert.match(liveMismatch(moved, undefined, stated).join(), /^the map isn't the one its seed generates \(layout\.slots\[0\]\.orientation: /);
});
