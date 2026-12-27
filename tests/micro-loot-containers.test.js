import test from 'node:test';
import assert from 'node:assert/strict';
import { REGION_TYPES, buildRegion } from '../map/micro/region-types.ts';
import { composeRegions } from '../map/micro/compose.ts';
import { areaLootCount, createLootField, elementShapes, shapesOverlap } from '../map/micro/sdk.ts';
import { liveMapFromBuilt } from '../map/live.ts';
import { rect } from '../shared/shape.ts';
import { CONTAINER_BODIES, checkContainerIds, containerBody } from '../shared/simulation/containers.ts';
import { CONTAINER_FOOTPRINTS, containerFootprint } from '../map/kernel/contract.ts';
import { createGame, disposePhysics, setInput, stateOf, step } from '../shared/simulation.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { itemCatalogue } from '../shared/simulation/item-catalogue.ts';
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
  departure: { exit: 3, 'hunter-spawn': 1 },
  charging: { charger: 1 },
  transit: { warp: 1 },
};

const STRUCTURE_TYPES = new Set(['depot', 'compound', 'ruins', 'checkpoint', 'landmark']);

test('every container body fits inside its kind\'s authored footprint', () => {
  // Builders reserve footprints, not bodies (#1535); a body tuned past its footprint needs a footprint change.
  assert.deepEqual(Object.keys(CONTAINER_FOOTPRINTS).sort(), Object.keys(CONTAINER_BODIES).sort());
  for (const [kind, body] of Object.entries(CONTAINER_BODIES)) {
    const footprint = CONTAINER_FOOTPRINTS[kind];
    assert.ok(body.hx <= footprint.hx && body.hy <= footprint.hy, `${kind} body ${body.hx}x${body.hy} fits footprint ${footprint.hx}x${footprint.hy}`);
  }
});

test('a turned container swaps its footprint on odd turns and starts its unturned body at the turn (#1798)', () => {
  const { hx, hy } = CONTAINER_FOOTPRINTS['gun-case'];
  assert.deepEqual([0, 1, 2, 3, undefined].map(turn => containerFootprint('gun-case', turn)),
    [{ hx, hy }, { hx: hy, hy: hx }, { hx, hy }, { hx: hy, hy: hx }, { hx, hy }]);
  for (const turn of [undefined, 1, 2, 3]) {
    const body = containerBody({ id: 'c', x: 10, y: 20, kind: 'gun-case', schedule: 'general', labels: [], ...(turn ? { turn } : {}) });
    assert.equal(body.angle, (turn ?? 0) * (Math.PI / 2));
    assert.deepEqual(body.shape, { kind: 'box', hx: CONTAINER_BODIES['gun-case'].hx, hy: CONTAINER_BODIES['gun-case'].hy });
  }
});

test('SDK longer-path spot helpers find structure centres, alcoves and hallway ends clear of walls and gates', () => {
  const hutBrief = chainBrief({
    id: 'sdk-hut', seed: 7, type: 'hut', cells: cellsOf(24, 24),
    portals: [{ id: 'west', axis: 'v', x: 0, y: 2, length: 3 }],
  });
  const hut = buildRegion(hutBrief);
  assert.ok(hut.loot.length > 0, 'hut places indoor supplies');
  assert.ok(hut.loot.every(site => !site.kind), 'hut supplies are loose');
  const field = createLootField(hutBrief, hut.elements);
  const centres = field.spots('structure-centre', 'gun-case');
  assert.ok(centres.length > 0, 'hut exposes structure centres for gun cases');
  const obstaclesAndGates = hut.elements.flatMap(e => elementShapes(e, true));
  const profile = CONTAINER_FOOTPRINTS['gun-case'];
  for (const spot of centres) {
    const box = rect(spot.x - profile.hx, spot.y - profile.hy, 2 * profile.hx, 2 * profile.hy);
    assert.ok(!obstaclesAndGates.some(s => shapesOverlap(box, s)), 'container footprint clears all walls and gates');
  }

  // Alcoves and hallway ends are cells a contestant's body, in cells, can't step out of. At the real body
  // scale (#2004) a depot's rooms leave none (no seed at 16x14 or 24x24 exposes one), so a plant lot,
  // whose walled yards and aisles do, stands for a built region that exposes them.
  const plantBrief = chainBrief({
    id: 'sdk-plant', seed: 1, type: 'plant', cells: cellsOf(24, 24),
    portals: [{ id: 'west', axis: 'v', x: 0, y: 2, length: 3 }],
  });
  const plant = buildRegion(plantBrief);
  const plantField = createLootField(plantBrief, plant.elements);
  assert.ok(plantField.spots('alcove').length > 0 || plantField.spots('hallway-end').length > 0,
    'plant exposes alcove or hallway-end candidates');
});

function splitVerge(cellSize, gap) {
  const brief = chainBrief({
    id: 'verge', type: 'rubble', seed: 7, cellSize, cells: cellsOf(9, 7),
    portals: [{ id: 'west', axis: 'v', x: 0, y: 2, length: 3 }],
  });
  const height = (7 * cellSize - gap) / 2;
  const parts = [0, height + gap].map(y => ({
    part: 'obstacle', kind: 'low-rubble', shape: rect(4 * cellSize - 2, y, 4, height),
  }));
  const elements = [{ x: 0, y: 0, template: { parts } }];
  const request = { id: 'supply', table: 'common', labels: ['common'], spots: ['cover'] };
  return { brief, elements, request, farSide: { ...request, accepts: p => p.x > 5 * cellSize } };
}

test('a swept loose search passes over a pocket that only the smaller cell probe can enter', () => {
  // The clear strip is 26 units across. A live contestant needs 28.
  const { brief, elements, request, farSide } = splitVerge(48, 26);
  assert.ok(createLootField(brief, elements).place(farSide).length);
  const swept = createLootField(brief, elements, { requireLooseApproach: true });
  assert.deepEqual(swept.place(farSide), []);
  const [found] = swept.place(request);
  assert.ok(found.x < 190);
  assert.equal(found.id, 'verge:supply-1', 'skipping an unreachable site spends no id');
});

test('liveAccess selects live clearance for both the grid and the swept loose approach', () => {
  // At 64 units per cell the cell profile needs 36.5 units. Live clearance fits through 32.
  const { brief, elements, farSide } = splitVerge(64, 32);
  const preview = { ...brief, bodyProfile: 'cell' };
  const swept = { requireLooseApproach: true };
  assert.deepEqual(createLootField(preview, elements, swept).place(farSide), []);
  const live = createLootField(preview, elements, { ...swept, liveAccess: true });
  assert.equal(live.place(farSide).length, 1);
});

test('every region builder places valid, constraint-clear explicit loot sites', () => {
  const fixture = chainFixtures().find(f => f.roomy);
  for (const type of Object.keys(REGION_TYPES)) {
    let containers = 0;
    const brief = chainBrief({
      ...fixture,
      id: `${type}-${fixture.name}`,
      // Seed 2 supplies a compound with container sites at the live cell scale.
      ...(type === 'compound' ? { cellSize: 48 } : {}),
      seed: type === 'compound' ? 2 : 1,
      type,
      parameters: FORCED[type],
      coreElements: CORE[type],
    });
    const checked = checkBrief(brief);
    assert.deepEqual(checked.found, [], `${type} ${fixture.name}: ${checked.found.join('; ')}`);
    const result = checked.result;
    const blockers = result.elements.flatMap(e => elementShapes(e, true));
    for (const site of result.loot) {
      assert.ok(typeof site.id === 'string' && site.id.length > 0, `${type} site has id`);
      assert.ok(['general', 'starter', 'common'].includes(site.table), `${type} site has known table ${site.table}`);
      assert.ok(Array.isArray(site.labels) && site.labels.length > 0, `${type} site has labels`);
      if (site.kind) {
        assert.ok(site.kind === 'gun-case' || site.kind === 'starred-case' || site.kind === 'ammo-canister');
        const { hx, hy } = CONTAINER_FOOTPRINTS[site.kind];
        const box = rect(site.x - hx, site.y - hy, 2 * hx, 2 * hy);
        assert.ok(!blockers.some(s => shapesOverlap(box, s)), `${type} container clears obstacles and gates`);
        containers++;
      }
    }
    checkContainerIds(result.loot.filter(s => s.kind).map(s => ({ id: s.id, x: s.x, y: s.y, kind: s.kind })));
    if (type === 'hall') assert.equal(containers, 0, 'the interim hall trim leaves only loose supplies');
    if (STRUCTURE_TYPES.has(type)) {
      assert.ok(containers > 0, `${type} places at least one container on ${fixture.name}`);
    }
  }
});

test('liveMapFromBuilt emits containers and resolves naked points, including ammo', async t => {
  // Compose a compact live-compatible map across small regions without paying for a 12x6 layout solve.
  const shift = (cells, ox, oy) => cells.map(c => ({ x: c.x + ox, y: c.y + oy }));
  const make = (id, type, ox, oy, w, h, coreElements, extra = {}) => buildRegion(chainBrief({
    id, seed: 11, type, cellSize: 48, cells: shift(cellsOf(w, h), ox, oy), playable: shift(cellsOf(w, h), ox, oy),
    parameters: extra, coreElements,
  }));
  const tools = itemCatalogue(defaultContent()).filter(item => item.kind === 'tool');
  const regions = [
    make('arr', 'arrival', 0, 0, 10, 10, { spawn: 2 }, { starterTools: tools.length }),
    make('dep', 'departure', 10, 0, 12, 10, { exit: 3, 'hunter-spawn': 1 }),
    make('chg', 'charging', 22, 0, 8, 10, { charger: 1 }),
    make('hut', 'hut', 30, 0, 12, 10, undefined),
    make('cmp', 'compound', 42, 0, 14, 14, undefined, { gates: 2 }),
    // 24x24: a depot this size places an ammo canister on 19 of 20 seeds at the #2004 scale (16x14: 10 of 20).
    make('depot', 'depot', 56, 0, 24, 24, undefined, { density: 1 }),
    ...Array.from({ length: 6 }, (_, i) => make(`tr-${i}`, 'transit', i * 8, 14, 8, 8, { warp: 1 })),
  ];
  const base = defaultContent();
  const content = {
    ...base,
    discovery: false,
    roster: { contestants: ['A', 'B'], gladiators: [{ name: 'H1', kit: 'warden' }] },
  };
  // No builder turns a container yet; an authored one may, and the live map keeps its turn (#1798).
  const turned = regions.find(r => r.brief.id === 'depot').loot.find(site => site.kind);
  turned.turn = 3;
  const map = liveMapFromBuilt(11, composeRegions(regions), content);
  assert.ok(Array.isArray(map.containers) && map.containers.length > 0, 'live map places containers');
  assert.deepEqual(map.containers.filter(c => c.turn).map(c => [c.kind, c.turn]), [[turned.kind, 3]], 'the turned site keeps its turn');
  assert.ok(map.containers.some(c => c.kind === 'gun-case'), 'places gun cases');
  assert.ok(map.containers.some(c => c.kind === 'starred-case'), 'places starred cases');
  assert.ok(map.containers.some(c => c.kind === 'ammo-canister' && c.labels.includes('ammo')), 'depot places an ammo canister');
  assert.ok(map.items.some(item => item.kind === 'ammo' && item.count > 0), 'naked ammo site creates a reserve pickup');
  // A saved recipe may still name a complete authored kit. An incomplete one is refused.
  const authored = map.items.filter(item => item.kind === 'tool' && item.nodeId === 'arr');
  assert.deepEqual(authored.map(item => item.tool), tools.map(item => item.id));
  const synthetic = structuredClone(regions);
  const arrival = synthetic.find(region => region.brief.id === 'arr');
  arrival.coreElements.splice(arrival.coreElements.findIndex(site => site.kind === 'starter-tool'), 1);
  assert.throws(() => liveMapFromBuilt(11, composeRegions(synthetic), content), /starter tool sites/);
  arrival.coreElements = arrival.coreElements.filter(site => site.kind !== 'starter-tool');
  // A loose site resolves a throwable stack and keeps its ownership even with the kit off.
  const loose = synthetic.find(region => region.brief.id === 'hut').loot.find(site => !site.kind);
  loose.labels = ['throwable'];
  loose.table = 'starter';
  const grenade = tools.find(item => item.id === 'concussion-grenade');
  const toolMap = liveMapFromBuilt(11, composeRegions(synthetic), content);
  assert.ok(!toolMap.items.some(item => item.kind === 'tool' && item.nodeId === 'arr'));
  const groundTool = toolMap.items.find(item => item.kind === 'tool' && item.nodeId === 'hut');
  assert.ok(groundTool);
  assert.deepEqual([groundTool.tool, groundTool.tier, groundTool.count], [grenade.id, grenade.tier, grenade.throwable.spawnCount]);
  checkContainerIds(map.containers);
  assert.ok(map.items.length > content.roster.contestants.length, 'naked spawn points resolve to ground items');

  const ammoBefore = map.items.filter(item => item.kind === 'ammo').length;
  const game = await createGame(11, map, content);
  t.after(() => disposePhysics(game));
  for (const p of game.players) { p.bot = false; p.input = {}; }
  const contestant = game.players.find(p => p.role === 'contestant');
  const target = map.containers.find(container => container.kind === 'ammo-canister');
  const containerId = map.containers.indexOf(target);
  contestant.x = target.x;
  contestant.y = target.y;
  setInput(game, contestant.id, { seq: 1, interact: true, target: { kind: 'container', id: containerId } });
  step(game);
  assert.ok(stateOf(game).items.filter(item => item.kind === 'weapon').every(item =>
    item.ammo === content.reloading.weapons[item.weaponType].magazine), 'generated weapons land with full magazines');
  assert.equal(stateOf(game).containers[containerId].opened, true, 'contestant opens generated ammo canister');
  assert.equal(stateOf(game).items.filter(item => item.kind === 'ammo').length, ammoBefore + 1, 'the opened canister spills ammo');
});

test('areaLootCount and large explicit regions scale loot counts upward with region area', () => {
  // The quota's values are stand-in (LOOT_DENSITY scales them); what holds is that it grows with area within its bounds.
  const counts = [0, 100, 650, 2000].map(area => areaLootCount(area, 200, 1, 5));
  assert.deepEqual(counts, [...counts].sort((a, b) => a - b), 'the quota never falls as area grows');
  assert.ok(counts[0] >= 1 && counts.at(-1) > counts[0], 'a larger area has a larger quota');
  assert.ok(counts.at(-1) <= areaLootCount(1e9, 200, 1, 5), 'the quota is bounded');

  const smallDepot = buildRegion(chainBrief({
    id: 'small-depot', seed: 3, type: 'depot', cells: cellsOf(12, 12),
    portals: [{ id: 'west', axis: 'v', x: 0, y: 2, length: 3 }],
    parameters: { density: 1 },
  }));
  const largeDepot = buildRegion(chainBrief({
    id: 'large-depot', seed: 3, type: 'depot', cells: cellsOf(32, 30),
    portals: [{ id: 'west', axis: 'v', x: 0, y: 2, length: 3 }],
    parameters: { density: 1 },
  }));
  assert.ok(largeDepot.loot.length > smallDepot.loot.length,
    `expected large depot (${largeDepot.loot.length}) to place more loot than small depot (${smallDepot.loot.length})`);
});
