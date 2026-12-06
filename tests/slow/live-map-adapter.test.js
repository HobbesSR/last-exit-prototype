import { itemLabel } from '../../shared/item-instances.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateLiveMap, liveChainParams, liveMapFromBuilt } from '../../map/live.ts';
import { generate } from '../../map/chain.ts';
import { composeRegions } from '../../map/micro/compose.ts';
import { rect } from '../../shared/shape.ts';
import { contentById, defaultContent } from '../../shared/simulation/content.ts';
import { createMatch } from '../../server/match.js';
import { loadMapWeapons } from '../../shared/simulation/ammo.ts';

// Moved from tests/live-map-adapter.test.js (#849, #1071): game maps, slow-tier work (31). That seed 1's
// map is the one a room generates is held here; tests/slow/live-map.test.js leans on it. One build of
// seed 1's chain serves the file; no case mutates it.
let defaultBuilt;
const liveBuilt = () => defaultBuilt ??= composeRegions(generate('1', liveChainParams()).results);
const live = () => liveMapFromBuilt(1, liveBuilt());

test('the adapter is deterministic, content-sized, and is the default match map', async () => {
  // The match generates its own map, a second generation from the seed: equal, so deterministic and the default.
  const match = await createMatch(1);
  try {
    // The physics world states its props list, empty on a map that authors none.
    const { physicsProps, ...map } = match.map();
    assert.deepEqual(physicsProps, []);
    assert.deepEqual(map.gates.map(g => g.gateIdx), map.gates.map((_, i) => i));
    const artifactItems = map.items.map(item => ({ ...item, id: itemLabel(match.diagnosticState, item.id),
      ...(item.instanceId !== undefined ? { instanceId: itemLabel(match.diagnosticState, item.instanceId) } : {}),
      ...(item.lineageId !== undefined ? { lineageId: itemLabel(match.diagnosticState, item.lineageId) } : {}) }));
    // The match loads each map weapon with one magazine before play (17.8, #1468; on by default since
    // content-14, #1519). The adapter places weapons unloaded, so the expected map gets the same loading.
    // The loading follows the default content the adapter sized the map for, not the match's own.
    const content = defaultContent();
    assert.equal(match.contentId, content.id);
    const expected = live();
    loadMapWeapons({ content, items: expected.items });
    assert.deepEqual({ ...map, items: artifactItems, gates: map.gates.map(({ gateIdx, ...gate }) => gate) }, expected);
  } finally { match.dispose(); }
  const shipped = contentById('content-7');
  const twoHunters = { ...shipped, roster: { ...shipped.roster, gladiators: shipped.roster.gladiators.slice(0, 2) } };
  const earlier = generateLiveMap(1, twoHunters);
  assert.equal(earlier.hunterSpawns.length, twoHunters.roster.gladiators.length);
  assert.equal(earlier.spawns.length, twoHunters.roster.contestants.length);
  assert.ok(earlier.items.every(item => item.kind !== 'tool'), 'content without tools gets no starter tools');
});

test('the adapter rejects missing and extra required core sites', () => {
  const built = liveBuilt();
  const missing = structuredClone(built);
  const spawnRegion = missing.regions.find(region => region.coreElements.some(site => site.kind === 'spawn'));
  spawnRegion.coreElements.splice(spawnRegion.coreElements.findIndex(site => site.kind === 'spawn'), 1);
  assert.throws(() => liveMapFromBuilt(1, missing), /needs .* spawns/);
  const extra = structuredClone(built);
  const exitRegion = extra.regions.find(region => region.coreElements.some(site => site.kind === 'exit'));
  exitRegion.coreElements.push({ ...exitRegion.coreElements.find(site => site.kind === 'exit') });
  assert.throws(() => liveMapFromBuilt(1, extra), /3 exits; got 8, 3, 4/);
});

test('the adapter reports tools it cannot place near a contestant spawn', () => {
  const built = structuredClone(liveBuilt());
  const spawnRegion = built.regions.find(region => region.coreElements.some(site => site.kind === 'spawn'));
  const spawn = spawnRegion.coreElements.find(site => site.kind === 'spawn');
  spawnRegion.coreElements = spawnRegion.coreElements.filter(site => site.kind !== 'spawn' || site === spawn);
  spawnRegion.loot = [];
  // Leave room for the starter pistol, but enclose the contestant before the first tool radius.
  spawnRegion.elements.push({
    label: 'enclosed-test-start', x: spawn.x, y: spawn.y,
    template: {
      w: 140, h: 140,
      parts: [rect(-72, -72, 4, 144), rect(68, -72, 4, 144), rect(-68, -72, 136, 4), rect(-68, 68, 136, 4)]
        .map(shape => ({ part: 'obstacle', kind: 'wall', shape })),
    },
  });
  const content = defaultContent();
  const solo = { ...content, roster: { ...content.roster, contestants: content.roster.contestants.slice(0, 1) } };
  assert.throws(() => liveMapFromBuilt(1, built, solo), /cannot place starting tools: .*grappling-hook/);
});
