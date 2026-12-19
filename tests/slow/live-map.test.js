import test from 'node:test';
import assert from 'node:assert/strict';
import { generateLiveMap, liveChainParams, liveMapFromBuilt, liveRecipeMismatch, LIVE_ZONE_SIZES } from '../../map/live.ts';
import { generate, generateMacro } from '../../map/chain.ts';
import { mapViews } from '../../map/macro/src/chain/map.ts';
import { chainMapToBson, chainMapToJson, decodeChainMap, readChainMap } from '../../map/macro/src/chain/saving.ts';
import { trunkContainers } from '../../shared/simulation/containers.ts';
import { builtMapFrame } from '../../map/micro/adapter.ts';
import { composeRegions } from '../../map/micro/compose.ts';
import { canOccupy, moveBody } from '../../shared/movement.ts';
import { defaultContent } from '../../shared/simulation/content.ts';
import { itemCatalogue } from '../../shared/simulation/item-catalogue.ts';
import { resolveBuildingAppearance } from '../../public/appearance.js';
import { createGame, disposePhysics, stateOf, step } from '../../shared/simulation.ts';

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// One generation of seed 1's chain serves the cases below that read it, moved here from
// tests/live-map.test.js and tests/appearance-descriptor.test.js: building a map is slow-tier work
// (31, #1071). That it is the map a room generates from seed 1 is tests/slow/live-map-adapter.test.js's
// claim. No case mutates it.
let defaultMap, defaultChain, defaultBuilt;
const liveChain = () => defaultChain ??= generate('1', liveChainParams());
const liveBuilt = () => defaultBuilt ??= composeRegions(liveChain().results);
const live = () => defaultMap ??= liveMapFromBuilt(1, liveBuilt());

// Two maps: the claim is that the mechanism completes on a chain map, and more seeds only sample
// for stalls. 4217, the third seed here until #822, is the map physics-navigation plays. On the
// shipped content and its engine (#920).
test('combat-neutralized bots fill every extraction slot on representative live chain maps', async () => {
  const content = defaultContent();
  for (const seed of [1, 9]) {
    // Seed 1's map is the file's shared one (equal to generateLiveMap's, tests/slow/live-map-adapter), cloned since the match edits it.
    const game = await createGame(seed, seed === 1 ? structuredClone(live()) : generateLiveMap(seed, content), content);
    try {
      game.traps = [];
      for (const player of game.players) {
        if (player.role === 'gladiator') player.status = 'eliminated';
        else player.shield = 1000000;
      }
      // The match ends at its declared duration however play goes, so a stalled one fails here.
      const limit = game.timeLimit;
      for (let i = 0; i <= limit && game.phase === 'live'; i++) step(game);
      assert.notEqual(game.phase, 'live', `seed ${seed}: the match ended within its ${limit}-tick duration`);
      // What the match did, as of its last tick; the game itself is the arrangement it started from.
      const end = stateOf(game);
      const slots = content.exitSlots * game.map.exits.length;
      assert.equal(end.slots, 0, `seed ${seed}: every extraction slot filled`);
      assert.equal(end.players.filter(player => player.status === 'escaped').length, slots, `seed ${seed}: ${slots} contestants escaped`);
    } finally { disposePhysics(game); }
  }
});

// Macro alone (#821): the recipe is all the map states, and the frame the adapter would give the
// built map is its briefs' cell extent. Building and converting the 1,049 regions took 18 s. No
// per-run test builds or converts a composed 24 x 12 map any more: micro-large-briefs builds each
// type's extreme stored brief at the larger sizes (13 types, not transit, arrival or departure),
// not these briefs, and the adapter has no size branch beyond the frame (#822).
test('at the larger authored size macro states a room recipe, and its briefs give the room frame', () => {
  const size = LIVE_ZONE_SIZES[1];
  const chain = generateMacro('1', liveChainParams(defaultContent(), size));
  assert.deepEqual(liveRecipeMismatch(chain), []);
  const { width, height } = builtMapFrame({ cellSize: chain.cellSize, regions: mapViews(chain).briefs.map(brief => ({ brief })) });
  assert.deepEqual([width, height], [34560, 17280]);
});

test('a chain live map supplies usable authored sites and retained loot metadata', () => {
  const map = live(), content = defaultContent();
  assert.equal(map.generator, 'chain-live-11');
  assert.deepEqual([map.width, map.height], [17280, 8640]);
  assert.equal(map.playableArea.cellSize, 48);
  assert.ok(map.playableArea.rows.length > 0);
  assert.equal(map.spawns.length, content.roster.contestants.length);
  assert.equal(map.hunterSpawns.length, content.roster.gladiators.length);
  assert.equal(map.exits.length, 3, 'departure gives three single-slot exits');
  assert.deepEqual(map.exit, map.exits[0], 'exit is the first exit');
  assert.equal(map.stations.length, 6, 'distributed transit is authored');
  assert.ok(map.chargers.length > 0);
  for (const [sites, radius] of [[map.spawns, 12], [map.hunterSpawns, 23], [map.exits, 23], [map.chargers, 24], [map.stations, 25]])
    for (const site of sites) assert.ok(canOccupy(map, site.x, site.y, radius), `site at ${site.x},${site.y}`);
  // The builders site the starter tools (#1679): the catalogue's tools, in catalogue order. Where they lie is
  // arrival's contract (tests/micro-arrival.test.js); that each is a region's site is the next case's claim.
  const starterTools = map.items.filter(item => item.kind === 'tool');
  assert.deepEqual(starterTools.map(({ tool, tier, count }) => ({ tool, tier, count })),
    itemCatalogue(content).filter(item => item.kind === 'tool')
      .map(({ id, tier, throwable }) => ({ tool: id, tier, count: throwable?.spawnCount })));
  for (const tool of starterTools) assert.ok(canOccupy(map, tool.x, tool.y, 24), `${tool.tool} lies on clear ground`);
  assert.ok(map.items.every(item => item.kind !== 'weapon' || Object.hasOwn(content.weapons, item.weaponType)), 'every weapon is a model the content selects');
  const owned = [...map.chargers, ...map.stations, ...map.items.filter(item => item.nodeId)];
  assert.ok(new Set(owned.map(site => site.nodeId)).size > 1, 'sites retain distinct region ownership');
});

test('JSON map transfer keeps the mask and both roles can move from authored starts', () => {
  const map = live(), transferred = JSON.parse(JSON.stringify(map));
  assert.deepEqual(transferred.playableArea, map.playableArea);
  for (const [start, radius] of [[map.spawns[0], 12], [map.hunterSpawns[0], 23]]) {
    const direction = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dy]) => canOccupy(map, start.x + dx * 9, start.y + dy * 9, radius));
    assert.ok(direction, 'an authored start has an adjacent traversable step');
    const a = { ...start }, b = { ...start };
    moveBody(map, a, { x: direction[0], y: direction[1] }, radius, 9);
    moveBody(transferred, b, { x: direction[0], y: direction[1] }, radius, 9);
    assert.deepEqual(b, a, 'client movement from a JSON map agrees with the server');
    assert.ok(distance(a, start) > 0);
  }
});

// The owning-region invariant (#1659): live.ts places nothing of its own, so every item and container lies on a
// site its owning region emitted, in that region's cells. An item names its region; a container keeps its site's id.
test('each live site and item keeps its own source region and place', () => {
  const map = live(), built = liveBuilt();
  const { origin } = builtMapFrame(built), regions = new Map(built.regions.map(region => [region.brief.id, region]));
  const world = site => `${site.x + origin.x},${site.y + origin.y}`;
  const cellSize = built.cellSize;
  const inCells = (region, item) => region.brief.cells.some(cell => cell.x === Math.floor((item.x - origin.x) / cellSize) && cell.y === Math.floor((item.y - origin.y) / cellSize));
  for (const [sites, kind] of [[map.chargers, 'charger'], [map.stations, 'warp']]) {
    assert.equal(sites.length, built.regions.flatMap(region => region.coreElements).filter(site => site.kind === kind).length, `every ${kind} is retained`);
    for (const site of sites) assert.ok(regions.get(site.nodeId)?.coreElements.some(source => source.kind === kind && world(source) === `${site.x},${site.y}`),
      `${kind} at ${site.x},${site.y} is a ${kind} of ${site.nodeId}`);
  }
  let commonSites = 0;
  for (const item of map.items) {
    const region = regions.get(item.nodeId);
    assert.ok(region, `${item.id} names its region`);
    assert.ok(inCells(region, item), `${item.id} at ${item.x},${item.y} lies in ${item.nodeId}'s cells`);
    const source = item.kind === 'tool'
      ? region.coreElements.find(site => site.kind === 'starter-tool' && world(site) === `${item.x},${item.y}`)
      : region.loot.find(spot => world(spot) === `${item.x},${item.y}`);
    assert.ok(source, `${item.id} at ${item.x},${item.y} is a ${item.kind === 'tool' ? 'starter tool' : 'loot'} site of ${item.nodeId}`);
    if (item.kind === 'bandage') assert.equal(item.tier, 0);
    if (item.kind === 'med') assert.equal(item.tier, 1);
    if (item.kind === 'ammo') assert.equal(item.tier, 0);
    if (source.labels?.includes('common')) {
      commonSites++;
      assert.ok(['ammo', 'bandage'].includes(item.kind));
      assert.equal(item.tier, 0);
    }
  }
  assert.ok(commonSites > 0);
  assert.ok(map.items.some(item => item.kind !== 'tool'), 'region loot is retained');
  assert.ok(map.containers.length > 0, 'region containers are retained');
  assert.deepEqual(map.containers.filter(c => c.kind === 'trunk'), trunkContainers(map.obstacles));
  for (const container of map.containers) {
    if (container.kind === 'trunk') continue;
    const owners = built.regions.filter(region => region.loot.some(spot => spot.kind === container.kind && world(spot) === `${container.x},${container.y}`
      && (spot.id === undefined || spot.id === container.id)));
    assert.equal(owners.length, 1, `${container.id} at ${container.x},${container.y} is one region's ${container.kind} site`);
    assert.ok(inCells(owners[0], container), `${container.id} lies in ${owners[0].brief.id}'s cells`);
  }
  assert.equal(map.items.filter(item => item.kind === 'tool').length,
    built.regions.flatMap(region => region.coreElements).filter(site => site.kind === 'starter-tool').length, 'every starter tool site holds a tool');
});

test('chain map export/load round-trips via JSON and BSON and legacy maps load cleanly', () => {
  // 1. Generated chain map with adopted depot warehouses
  const chain = liveChain();
  const depotResult = chain.results.find(r => r.brief.type === 'depot');
  assert.ok(depotResult, 'depot region exists in live chain map');
  assert.ok(
    depotResult.elements.some(e => e.template.appearance?.building),
    'depot elements carry building appearance'
  );

  // JSON export & load
  const json = chainMapToJson(chain);
  const loadedJson = decodeChainMap(JSON.parse(json), chain.library);
  assert.deepEqual(loadedJson, chain, 'chain map with appearance round-trips via JSON');

  // BSON export & load
  const bson = chainMapToBson(chain);
  const loadedBson = readChainMap(bson, chain.library);
  assert.deepEqual(loadedBson, chain, 'chain map with appearance round-trips via BSON');

  // Stamping into live map preserves appearance on GameMap.buildings
  const liveMap = liveMapFromBuilt(1, composeRegions(loadedJson.results));
  const buildingsWithApp = liveMap.buildings.filter(b => b.appearance);
  assert.ok(buildingsWithApp.length > 0, 'live map has buildings with appearance');
  const depotBuildings = buildingsWithApp.filter(b => b.nodeId === depotResult.brief.id);
  assert.ok(depotBuildings.length > 0, 'depot buildings have appearance');
  for (const b of depotBuildings) {
    assert.ok(depotResult.elements.some(e => e.template.appearance?.building?.style === b.appearance.style));
    assert.equal(b.appearance.roofPaint, undefined);
  }

  // 2. Legacy map without appearance loads and plays cleanly
  const legacyMap = {
    ...liveMap,
    appearance: undefined,
    buildings: liveMap.buildings.map(b => ({ ...b, appearance: undefined })),
    obstacles: liveMap.obstacles.map(o => ({ ...o, appearance: undefined })),
  };
  assert.equal(legacyMap.appearance, undefined);
  for (const b of legacyMap.buildings) {
    assert.equal(b.appearance, undefined);
    const res = resolveBuildingAppearance(b, legacyMap.appearance, { palette: 'signature' });
    assert.ok(res.floorFill > 0);
    assert.ok(res.roofFill > 0);
    assert.equal(res.floorMarks.length, 0);
    assert.equal(res.roofMarks.length, 0);
  }
});
