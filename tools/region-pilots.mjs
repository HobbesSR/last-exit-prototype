// Matched live-map audit for #1828, #1832 and #1836. Run from the repository root.
// node tools/region-pilots.mjs --shapes [--salvage]
// node tools/region-pilots.mjs --sample --salvage --save 1 9 11 2
// node tools/region-pilots.mjs [--bots] [--isolate] [--save] [--priority] [--sample] [--park-as-cover] [--previous] 1 2 3
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { generate, bundledLibrary } from '../map/chain.ts';
import { liveChainParams, liveMapFromBuilt } from '../map/live.ts';
import { regionPilotLibrary } from '../map/region-pilot-library.ts';
import { composeRegions } from '../map/micro/compose.ts';
import { diagnoseBuiltMap } from '../map/micro/diagnose.ts';
import { portalStands, validatePortalReach } from '../map/micro/portals.ts';
import { microMetrics } from '../map/micro/metrics.ts';
import { cellsOf } from '../tests/helpers/cells.js';
import { buildRegion } from '../map/micro/region-types.ts';
import { planBlock } from '../map/micro/strategies/block.ts';
import { buildCover } from '../map/micro/strategies/cover.ts';
import { createLootField } from '../map/micro/loot.ts';
import { circle } from '../shared/shape.ts';
import { lootShape, lootReachable } from '../tests/helpers/loot-shape.js';
import { createAccessMask, elementShapes, findRegionRoute, shapesOverlap, createFillMask, travelClear } from '../map/micro/geometry.ts';
import { bodyRelations } from '../shared/relational-frame.ts';
import { createPortalPlanner, portalGraphOf, regionAt } from '../shared/navigation/portal-graph.ts';

import { canOccupy } from '../shared/movement.ts';
import { lineClear } from '../shared/sight.ts';
import { obstacleQueryGroup } from '../shared/obstacle-types.ts';

function checkSalvage(map) {
  const { contestant, hunter } = microMetrics({ cellSize: 48 }).body;
  for (const obstacle of map.obstacles) {
    const mark = obstacle.appearance?.salvage;
    if (!mark) continue;
    const { x, y, w, h } = obstacle;
    const centre = { x: x + w / 2, y: y + h / 2 };
    const low = mark.piece !== 'tall';
    // Isolate the actual placed polygon so neighbors cannot intercept the probe.
    const scene = { playableArea: map.playableArea, obstacles: [obstacle], gates: [] };
    for (const radius of [contestant, hunter]) assert.equal(canOccupy(scene, centre.x, centre.y, radius), false);
    assert.equal(canOccupy(scene, centre.x, centre.y, 1, false, true), low);
    assert.equal(lineClear(scene, { x: x - 2, y: centre.y }, { x: x + w + 2, y: centre.y }), low);
    assert.equal(obstacleQueryGroup(obstacle.kind), low ? 'seeThrough' : 'obstacle');
  }
}

// A fixed crossing per region. Compare against a straight line for the same
// two stands. The half-cell search is a clearance witness, not a shortest path.
function crossing({ brief, elements, loot }) {
  const points = portalStands(brief).map(s => s.points[Math.floor(s.points.length / 2)]).filter(Boolean);
  if (points.length < 2) return;
  const [from] = points;
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const to = points.reduce((a, b) => distance(from, a) > distance(from, b) ? a : b);
  if (distance(from, to) < brief.cellSize * 3) return;
  const shapes = elements.flatMap(element => elementShapes(element));
  for (const site of loot) if (site.kind) shapes.push(lootShape(site, 0));
  const radius = microMetrics({ cellSize: brief.cellSize, bodyProfile: 'live' }).clearance.hunter;
  const route = findRegionRoute(createAccessMask(brief), shapes, from, to, radius);
  if (!route) return null;
  return route.slice(1).reduce((sum, p, i) => sum + distance(route[i], p), 0) / distance(from, to);
}

// Compare the same portal-centre pairs for each matched parcel. Only segments
// whose swept disk stays inside the empty access mask enter the denominator.
function permeability({ brief, elements, loot }) {
  const points = portalStands(brief).map(s => s.points[Math.floor(s.points.length / 2)]).filter(Boolean);
  const mask = createAccessMask(brief);
  const radius = microMetrics({ cellSize: brief.cellSize, bodyProfile: 'live' }).clearance.hunter;
  const blockers = elements.flatMap(element => elementShapes(element));
  for (const site of loot) if (site.kind) blockers.push(lootShape(site, 0));
  let comparable = 0, clear = 0, tested = 0;
  for (let i = 0; i < points.length && tested < 12; i++) {
    for (let j = i + 1; j < points.length && tested < 12; j++) {
      tested++;
      if (!travelClear(mask, [], points[i], points[j], radius)) continue;
      comparable++;
      if (travelClear(mask, blockers, points[i], points[j], radius)) clear++;
    }
  }
  return { comparable, clear };
}

function exposure(map, graph, types) {
  const planner = createPortalPlanner(graph, (from, targets) =>
    targets.map(to => Math.hypot(from.x - to.x, from.y - to.y)), 'straight');
  const routes = {};
  for (const spawn of map.spawns) for (const exit of map.exits) {
    const path = planner.route(spawn, exit);
    assert.equal(path.status, 'complete');
    const visited = new Set(path.portals.flatMap(i => graph.portals[i].regions));
    const seen = new Set([...visited].map(i => types.get(graph.regions[i].id)));
    for (const type of seen) routes[type] = (routes[type] ?? 0) + 1;
  }
  return routes;
}

// Compare eligibility with actual placement, including parcels whose fractional
// budget rounded to zero. Count regions, not overlapping half-cell candidates.
function hasSupplySite({ brief, elements }) {
  const fill = createFillMask(brief), size = brief.cellSize;
  const shapes = elements.filter(e => e.label.startsWith('ambient-')).flatMap(e => elementShapes(e));
  return createLootField(brief, elements).spots('cover').some(p => p.portalDistance >= 2 &&
    fill.has(Math.floor(p.x / size), Math.floor(p.y / size)) &&
    (brief.type === 'open' || shapes.some(shape => shapesOverlap(circle(p.x, p.y, 2 * size), shape))));
}

function checkCases({ brief, elements, loot }) {
  const mask = createAccessMask(brief);
  const from = portalStands(brief).flatMap(s => s.points)[0];
  const shapes = elements.flatMap(element => elementShapes(element));
  const radius = microMetrics({ cellSize: brief.cellSize, bodyProfile: 'live' }).clearance.contestant;
  for (const site of loot) assert.ok(lootReachable(mask, shapes, loot, from, site, radius), site.id);
}

// Equal areas can support very different arrangements. Use actual live cell size
// and the same door positions for all builders in one comparison.
function shapes() {
  for (const [id, cells, east, south] of [
    ['thin', cellsOf(36, 6), 36, 6],
    ['short', cellsOf(18, 12), 18, 12],
    ['field', cellsOf(27, 24), 27, 24],
    ['elbow', cellsOf(33, 33, (x, y) => x < 12 || y < 12), 33, 33],
    ['ring', cellsOf(30, 30, (x, y) => x < 8 || x >= 22 || y < 8 || y >= 22), 30, 30],
  ]) {
    for (const type of flags.includes('--salvage') ? ['park', 'junkyard', 'refuse'] : ['open', 'cover', 'market', 'shipyard', 'hut']) {
      const brief = { id, type, seed: 7, cellSize: 48, cells, zones: [{ cells, tier: 3, bonus: 0 }],
        parameters: { connectorPilot: type === 'open' || type === 'cover', hutPilot: type === 'hut' },
        portals: [{ id: 'east', axis: 'v', x: east, y: 2, length: 3 },
          { id: 'south', axis: 'h', x: 2, y: south, length: 3 }] };
      const result = buildRegion(brief);
      const blockers = result.elements.flatMap(e => elementShapes(e));
      // An angled opening may fall between samples. Keep the grid result
      // visible and require a swept route from the thorough search on misses.
      const grid = validatePortalReach({ ...brief, blockers });
      const reach = grid.errors.length && ['junkyard', 'refuse'].includes(type)
        ? validatePortalReach({ ...brief, blockers }, { search: 'thorough' }) : grid;
      if (grid.errors.length) console.log(JSON.stringify({ id, type, gridMiss: grid.errors }));
      assert.deepEqual(reach.errors, []);
      if (['shipyard', 'hut', 'junkyard', 'refuse'].includes(type)) checkCases(result);
      const rows = result.elements.map(e => e.template.w > e.template.h ? 'x' : 'y');
      console.log(JSON.stringify({ id, type, cells: cells.length, pieces: rows.length, ...(type === 'hut' ? { houses: result.elements.filter(e => /(^|\/)hut-building(-\d+)?$/.test(e.label)).length } : {}), axes: [...new Set(rows)],
        loot: result.loot.length, cases: result.loot.filter(s => s.kind).length, crossing: crossing(result) }));
    }
  }
}

const flags = process.argv.slice(2);
const seeds = flags.filter(arg => !arg.startsWith('--')).map(Number);
if (flags.includes('--shapes')) shapes();
else if (!seeds.length) seeds.push(1);
const salvage = flags.includes('--salvage');
const folder = salvage ? 'test-results/issue-1974' : 'test-results/issue-1837';
if (flags.includes('--save')) mkdirSync(folder, { recursive: true });
const params = liveChainParams();
const base = bundledLibrary(params);
// Reproduce #1966's map layout for the original cameras and isolated comparisons.
const previous = flags.some(flag => ['--previous', '--isolate', '--park-as-cover'].includes(flag));
const pilot = regionPilotLibrary(base, { coverPriority: flags.includes('--priority'), keepPark: previous, omitPark: flags.includes('--omit-park') });
if (previous) {
  for (const type of ['hut', 'block']) pilot.cellClasses[type] = structuredClone(base.cellClasses[type]);
}

// Keep each park parcel and its seams. Replace only its builder to isolate the
// cost of losing hedge routes before deciding whether to retire the tiles.
if (flags.includes('--park-as-cover')) {
  pilot.cellClasses.park = structuredClone(pilot.cellClasses.cover);
}

const variants = new Map([['base', base], ['pilot', pilot]]);
if (flags.includes('--sample') || flags.includes('--park-as-cover')) variants.delete('base');
if (salvage) {
  // Keep the same set-piece draw and seam choices on both sides.
  const control = structuredClone(pilot);
  control.cellClasses.junkyard = structuredClone(base.cellClasses.park);
  variants.set('park', control);
}
if (flags.includes('--isolate')) {
  const ground = structuredClone(base), yard = structuredClone(pilot);
  for (const type of ['open', 'cover']) {
    ground.cellClasses[type] = structuredClone(pilot.cellClasses[type]);
    yard.cellClasses[type] = structuredClone(base.cellClasses[type]);
  }
  variants.clear();
  variants.set('ground', ground);
  variants.set('yard', yard);
}

for (const seed of seeds) {
  for (const [mode, library] of variants) {
    const start = performance.now();
    const built = composeRegions(generate(seed, params, library).results);
    const map = liveMapFromBuilt(seed, built, undefined, mode !== 'base');
    const ms = Math.round(performance.now() - start);
    if (salvage && mode === 'pilot') checkSalvage(map);
    const issues = diagnoseBuiltMap(built);
    assert.deepEqual(issues, [], `seed ${seed} ${mode} ${JSON.stringify(issues.slice(0, 3))}`);
    const graph = portalGraphOf(map);
    const types = new Map(built.regions.map(r => [r.brief.id, r.brief.type]));
    const regions = {}, crossings = {};
    const delegated = { lots: 0, cover: 0, coverCells: 0, active: 0, alleyCells: 0 };
    for (const region of built.regions) {
      const { brief, elements, loot, manifest } = region;
      if (flags.includes('--sample') && brief.type === 'block') {
        const { lots, alleys } = planBlock(brief);
        delegated.lots += lots.length;
        delegated.alleyCells += alleys.cells.length;
        for (const lot of lots.filter(l => l.type === 'cover')) {
          delegated.cover++;
          delegated.coverCells += lot.cells.length;
          const trial = buildCover({ ...lot, parameters: { ...lot.parameters, connectorPilot: true } });
          if (trial.elements.length) delegated.active++;
        }
      }
      if (!['park', 'junkyard', 'market', 'shipyard', 'cover', 'open', 'hut'].includes(brief.type)) continue;
      const row = regions[brief.type] ??= { count: 0, cells: 0, fill: 0, active: 0, pieces: 0, loot: 0, stars: 0, through: 0, sealed: 0, long: 0, fences: 0, portals: 0, sites: 0 };
      row.count++;
      if (flags.includes('--sample')) {
        if (salvage && ['park', 'junkyard'].includes(brief.type)) {
          const segments = permeability(region);
          row.segmentsComparable = (row.segmentsComparable ?? 0) + segments.comparable;
          row.segmentsClear = (row.segmentsClear ?? 0) + segments.clear;
        }
        if (['shipyard', 'hut', 'junkyard'].includes(brief.type)) checkCases(region);
        if (brief.type === 'junkyard') {
          const bay = elements.some(e => e.label.startsWith('bay-'));
          row.bays = (row.bays ?? 0) + Number(bay);
          const office = elements.find(e => e.label === 'yard-office');
          const crane = elements.find(e => e.label === 'yard-crane');
          row.offices = (row.offices ?? 0) + Number(!!office);
          row.cranes = (row.cranes ?? 0) + Number(!!crane);
          const cars = elements.filter(e => e.label.startsWith('yard-car-'));
          const breaches = elements.filter(e => e.label.startsWith('torn-panel-'));
          const mounds = elements.filter(e => /^mound-\d+$/.test(e.label));
          row.cars = (row.cars ?? 0) + cars.length;
          row.breaches = (row.breaches ?? 0) + breaches.length;
          row.mounds = (row.mounds ?? 0) + mounds.length;
          const at = e => [Math.round(e.x), Math.round(e.y)];
          if (office || crane || cars.length || breaches.length || mounds.length) console.log(JSON.stringify({ seed, lot: brief.id, cells: brief.cells.length,
            office: office && [office.x, office.y], crane: crane && [crane.x, crane.y],
            cars: cars.map(at), breaches: breaches.map(at), mounds: mounds.map(at),
            delegated: region.relinquished?.length ?? 0, bay }));
          const sorted = office || crane || bay || cars.length || mounds.length || breaches.length || elements.some(e => e.label.startsWith('bank-'));
          row.sorted = (row.sorted ?? 0) + Number(!!sorted);
          row.transfers = (row.transfers ?? 0) + (region.relinquished?.length ?? 0);
          row.tall = (row.tall ?? 0) + elements.filter(e => e.template.parts.some(p => p.appearance?.salvage?.piece === 'tall')).length;
          assert.ok(loot.every(site => !site.kind && site.labels.join() === 'common'));
        }
        if (brief.type === 'hut') {
          const houses = elements.filter(e => /(^|\/)hut-building(-\d+)?$/.test(e.label));
          row.houses = (row.houses ?? 0) + houses.length;
          if (!previous) {
            row.indoor = (row.indoor ?? 0) + loot.filter(site => !site.labels.includes('common')).length;
            const clusters = 1 + (region.relinquished ?? []).filter(r => r.to.type === 'hut').length;
            row.clusters = (row.clusters ?? 0) + clusters;
            assert.ok(houses.length <= 3 * clusters && loot.every(site => !site.kind));
          }
        }
        if (['cover', 'open'].includes(brief.type)) row.eligible = (row.eligible ?? 0) + Number(hasSupplySite(region));
      }
      row.portals += brief.portals.length;
      if (loot.length) row.sites++;
      const ratio = crossing(region);
      if (ratio !== undefined) (crossings[brief.type] ??= []).push(ratio);
      row.cells += brief.cells.length;
      row.fill += createFillMask(brief).cells.length;
      const pieces = elements.filter(e => !e.label.includes('edge-wall'));
      if (pieces.length) row.active++;
      row.pieces += pieces.length;
      row.loot += loot.length;
      row.stars += loot.filter(site => site.kind === 'starred-case').length;
      for (const k of ['through', 'sealed', 'long', 'fences']) row[k] += manifest[k] ?? 0;
      if (['pilot', 'ground'].includes(mode) && ['open', 'cover'].includes(brief.type)) {
        assert.equal(brief.parameters.connectorPilot, true);
        assert.ok(loot.every(site => !site.kind && site.labels.join() === 'common'));
        if (brief.type === 'open') assert.equal(elements.length, 0);
      }
    }
    if (mode === 'pilot' || mode === 'yard') assert.ok(!regions.market);
    if (mode === 'pilot' && !previous) assert.ok(!regions.park);
    for (const [type, values] of Object.entries(crossings)) {
      const ratios = values.filter(v => v !== null).sort((a, b) => a - b);
      crossings[type] = { reached: ratios.length, missed: values.length - ratios.length,
        median: ratios[Math.floor(ratios.length / 2)], max: ratios.at(-1) };
    }
    const common = map.items.filter(item => item.tier === 0);
    assert.ok(common.every(item => item.kind === 'ammo' || item.kind === 'bandage'));
    const bandages = map.items.filter(item => item.kind === 'bandage');
    assert.ok(bandages.every(item => item.tier === (mode === 'base' ? 1 : 0)));
    const connectors = map.items.filter(item => ['open', 'cover', 'junkyard'].includes(types.get(item.nodeId)));
    if (mode === 'pilot' || mode === 'ground') {
      assert.ok(connectors.every(item => item.tier === 0), 'non-common connector drop');
    }
    const connectorBandages = connectors.filter(item => item.kind === 'bandage').length;
    const counts = { seed, mode, flags: flags.filter(arg => arg.startsWith('--')), ms, regions, crossings,
      items: map.items.length, common: common.length, bandages: bandages.length, connectors: connectors.length, connectorBandages,
      weapons: map.items.filter(i => i.kind === 'weapon').length, containers: map.containers?.length ?? 0 };
    if (flags.includes('--sample')) {
      counts.routes = exposure(map, graph, types);
      counts.delegated = delegated;
    }
    if (flags.includes('--save')) {
      const suffix = flags.filter(arg => ['--priority', '--park-as-cover'].includes(arg)).join('');
      writeFileSync(`${folder}/${mode}-${seed}${suffix}.json`, JSON.stringify(map));
    }
    if (flags.includes('--bots')) {
      const { botTrace } = await import('../tests/characterization-physics-scenarios.js');
      const entries = new Map(), armed = new Map();
      let last;
      await botTrace(seed, { map, graph }, (_, frame) => {
        last = frame;
        const bodies = bodyRelations(frame.bodies);
        for (const p of frame.players) {
          if (p.role !== 'contestant') continue;
          const region = graph.regions[regionAt(graph, bodies.byActor(p.playerIdx ?? p.id) ?? p)];
          if (region) {
            const type = types.get(region.id);
            if (!entries.has(type)) entries.set(type, new Set());
            entries.get(type).add(p.id);
          }
          if (!armed.has(p.id) && p.inventory?.some(item => item?.kind === 'weapon')) armed.set(p.id, frame.tick);
        }
      });
      counts.bots = { ticks: last.tick, firstArms: [...armed.values()], escapes: last.exitSlots.filter(n => n === 0).length,
        visits: Object.fromEntries([...entries].map(([type, ids]) => [type, ids.size])) };
    }
    console.log(JSON.stringify(counts));
  }
}
