import test from 'node:test';
import assert from 'node:assert/strict';
import { REGION_TYPES, buildRegion } from '../map/micro/region-types.ts';
import { composeRegions } from '../map/micro/compose.ts';
import { areaLootCount, createLootField, elementShapes, findAlcoveSpots, findHallwayEndSpots, findStructureCentres, shapesOverlap } from '../map/micro/sdk.ts';
import { CHAIN_LIBRARY, generate, validateLibrary } from '../map/chain.ts';
import { LIVE_LOOT, liveMapFromBuilt } from '../map/live.ts';
import { rect } from '../shared/shape.ts';
import { CONTAINER_BODIES, checkContainerIds } from '../shared/simulation/containers.ts';
import { createGame, disposePhysics, setInput, stateOf, step } from '../shared/simulation.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { chainBrief, chainFixtures } from './helpers/chain-briefs.js';
import { checkBrief } from './helpers/builder-contract.js';
import { cellsOf } from './helpers/cells.js';

const FORCED = {
  plant: { density: 1, shed: 0 },
  depot: { density: 1 },
  park: { density: 1, hedges: 1 },
  rubble: { density: 1 },
  ruins: { density: 1 },
  cover: { density: 1 },
  compound: { gates: 4 },
  hall: { roofed: true },
};

const CORE = {
  arrival: { spawn: 3 },
  departure: { exit: 1, 'hunter-spawn': 1 },
  charging: { charger: 1 },
  transit: { warp: 1 },
};

const STRUCTURE_TYPES = new Set(['hut', 'depot', 'compound', 'ruins', 'checkpoint', 'plant', 'hall', 'market', 'landmark']);

test('library validation accepts boolean lootContainers and rejects non-boolean values', () => {
  assert.equal(validateLibrary({ ...CHAIN_LIBRARY, lootContainers: true }).valid, true);
  assert.equal(validateLibrary({ ...CHAIN_LIBRARY, lootContainers: false }).valid, true);
  const bad = validateLibrary({ ...CHAIN_LIBRARY, lootContainers: 'containers' });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.some(e => e.includes('lootContainers must be a boolean')));
});

test('SDK longer-path spot helpers find structure centres, alcoves and hallway ends clear of walls and gates', () => {
  const hutBrief = chainBrief({
    id: 'sdk-hut', seed: 7, type: 'hut', cells: cellsOf(14, 10),
    portals: [{ id: 'west', axis: 'v', x: 0, y: 2, length: 3 }],
  });
  const hut = buildRegion(hutBrief);
  const field = createLootField(hutBrief, hut.elements);
  const centres = findStructureCentres(field, 'gun-case');
  assert.ok(centres.length > 0, 'hut exposes structure centres for gun cases');
  const obstaclesAndGates = hut.elements.flatMap(e => elementShapes(e, true));
  const profile = CONTAINER_BODIES['gun-case'];
  for (const spot of centres) {
    const box = rect(spot.x - profile.hx, spot.y - profile.hy, 2 * profile.hx, 2 * profile.hy);
    assert.ok(!obstaclesAndGates.some(s => shapesOverlap(box, s)), 'container body clears all walls and gates');
  }

  const depotBrief = chainBrief({
    id: 'sdk-depot', seed: 3, type: 'depot', cells: cellsOf(16, 14),
    portals: [{ id: 'west', axis: 'v', x: 0, y: 2, length: 3 }],
    parameters: { density: 1 },
  });
  const depot = buildRegion(depotBrief);
  const depotField = createLootField(depotBrief, depot.elements);
  assert.ok(findAlcoveSpots(depotField).length > 0 || findHallwayEndSpots(depotField).length > 0,
    'depot exposes alcove or hallway-end candidates');
});

test('every region builder places valid, constraint-clear explicit loot sites when lootContainers is enabled', () => {
  const fixture = chainFixtures().find(f => f.roomy);
  for (const type of Object.keys(REGION_TYPES)) {
    let containers = 0;
    const brief = chainBrief({
      ...fixture,
      id: `${type}-${fixture.name}`,
      seed: 1,
      type,
      parameters: { ...FORCED[type], lootContainers: true },
      coreElements: CORE[type],
    });
    const checked = checkBrief(brief);
    assert.deepEqual(checked.found, [], `${type} ${fixture.name}: ${checked.found.join('; ')}`);
    const result = checked.result;
    if (type === 'open') {
      assert.equal(result.loot.length, 0, 'open places no loot');
      continue;
    }
    const blockers = result.elements.flatMap(e => elementShapes(e, true));
    for (const site of result.loot) {
      assert.ok(typeof site.id === 'string' && site.id.length > 0, `${type} site has id`);
      assert.ok(site.table === 'general' || site.table === 'starter', `${type} site has known table ${site.table}`);
      assert.ok(Array.isArray(site.labels) && site.labels.length > 0, `${type} site has labels`);
      if (site.kind) {
        assert.ok(site.kind === 'gun-case' || site.kind === 'starred-case');
        const { hx, hy } = CONTAINER_BODIES[site.kind];
        const box = rect(site.x - hx, site.y - hy, 2 * hx, 2 * hy);
        assert.ok(!blockers.some(s => shapesOverlap(box, s)), `${type} container clears obstacles and gates`);
        containers++;
      }
    }
    checkContainerIds(result.loot.filter(s => s.kind).map(s => ({ id: s.id, x: s.x, y: s.y, kind: s.kind })));
    if (STRUCTURE_TYPES.has(type)) {
      assert.ok(containers > 0, `${type} places at least one container on ${fixture.name}`);
    }
  }
});

test('with the toggle off, generation is unchanged; with it on, liveMapFromBuilt emits containers and resolves naked points', async t => {
  const legacy = generate('quick-1', { mode: 'playground', zoneWidth: 2, zoneHeight: 1 });
  for (const region of legacy.results) {
    for (const site of region.loot) {
      assert.equal(site.kind, undefined);
      assert.equal(site.table, undefined);
    }
  }

  // Compose a compact live-compatible map across 11 small regions without paying for a 12x6 layout solve.
  const shift = (cells, ox, oy) => cells.map(c => ({ x: c.x + ox, y: c.y + oy }));
  const make = (id, type, ox, oy, w, h, coreElements, extra = {}) => buildRegion(chainBrief({
    id, seed: 11, type, cellSize: 48, cells: shift(cellsOf(w, h), ox, oy), playable: shift(cellsOf(w, h), ox, oy),
    parameters: { ...extra, lootContainers: true }, coreElements,
  }));
  const regions = [
    make('arr', 'arrival', 0, 0, 10, 10, { spawn: 2 }),
    make('dep', 'departure', 10, 0, 12, 10, { exit: 1, 'hunter-spawn': 1 }),
    make('chg', 'charging', 22, 0, 8, 10, { charger: 1 }),
    make('hut', 'hut', 30, 0, 12, 10, undefined),
    make('cmp', 'compound', 42, 0, 14, 14, undefined, { gates: 2 }),
    ...Array.from({ length: 6 }, (_, i) => make(`tr-${i}`, 'transit', i * 8, 14, 8, 8, { warp: 1 })),
  ];
  const base = defaultContent();
  const content = {
    ...base,
    discovery: false,
    roster: { contestants: ['A', 'B'], gladiators: ['H1'] },
  };
  const map = liveMapFromBuilt(11, composeRegions(regions), content, LIVE_LOOT);
  assert.ok(Array.isArray(map.containers) && map.containers.length > 0, 'live map places containers');
  assert.ok(map.containers.some(c => c.kind === 'gun-case'), 'places gun cases');
  assert.ok(map.containers.some(c => c.kind === 'starred-case'), 'places starred cases');
  checkContainerIds(map.containers);
  assert.ok(map.items.length > content.roster.contestants.length, 'naked spawn points resolve to ground items');

  const game = await createGame(11, map, content);
  t.after(() => disposePhysics(game));
  for (const p of game.players) { p.bot = false; p.input = {}; }
  const contestant = game.players.find(p => p.role === 'contestant');
  const target = map.containers[0];
  contestant.x = target.x;
  contestant.y = target.y;
  setInput(game, contestant.id, { seq: 1, interact: true });
  step(game);
  assert.equal(stateOf(game).containers[0].opened, true, 'contestant opens generated container in match');
});

test('areaLootCount and large explicit regions scale loot counts upward with region area', () => {
  assert.equal(areaLootCount(0, 200, 1, 5), 1);
  assert.equal(areaLootCount(100, 200, 1, 5), 1);
  assert.equal(areaLootCount(650, 200, 1, 5), 3);
  assert.equal(areaLootCount(2000, 200, 1, 5), 5);

  const smallDepot = buildRegion(chainBrief({
    id: 'small-depot', seed: 3, type: 'depot', cells: cellsOf(12, 12),
    portals: [{ id: 'west', axis: 'v', x: 0, y: 2, length: 3 }],
    parameters: { density: 1, lootContainers: true },
  }));
  const largeDepot = buildRegion(chainBrief({
    id: 'large-depot', seed: 3, type: 'depot', cells: cellsOf(32, 30),
    portals: [{ id: 'west', axis: 'v', x: 0, y: 2, length: 3 }],
    parameters: { density: 1, lootContainers: true },
  }));
  assert.ok(largeDepot.loot.length > smallDepot.loot.length,
    `expected large depot (${largeDepot.loot.length}) to place more loot than small depot (${smallDepot.loot.length})`);
});
