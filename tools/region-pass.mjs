// Matched live audit for the region experiments (#1936, #2228). From the repository root:
// node tools/region-pass.mjs [--size=24x12] [--mode=off,switches] [--out=test-results/pass] 1 10 15
// `room` is the map a room plays. Every other mode is on the stepped map with zone tiers: `off` has no region switch,
// `switches` has all three, and the rest have one each.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { resolveHazards } from '../map/hazards.ts';
import { openCells } from '../map/kernel/sealed.ts';
import { generateLiveChain, liveMapFromBuilt, LIVE_ZONE_SIZES, liveSeed, zoneSizeName } from '../map/live.ts';
import { macroLighting } from '../map/macro-light.ts';
import { builtMapFrame } from '../map/micro/adapter.ts';
import { composeRegions } from '../map/micro/compose.ts';
import { diagnoseBuiltMap, diagnosePortals } from '../map/micro/diagnose.ts';
import { createAccessMask, elementShapes, findRegionRoute, shapesOverlap } from '../map/micro/geometry.ts';
import { hazardReservation } from '../map/micro/hazards.ts';
import { microMetrics } from '../map/micro/metrics.ts';
import { portalStands } from '../map/micro/portals.ts';
import { sealedShapes } from '../map/micro/sealed.ts';
import { tierField } from '../map/tier-field.ts';
import { ROOF_CELL_SIZE } from '../shared/map/element.ts';
import { canOccupy } from '../shared/movement.ts';
import { bounds, rect } from '../shared/shape.ts';
import { validateBodyTemplates } from '../shared/simulation/body-templates.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { lootReachable, lootRoofMap, lootShape } from '../tests/helpers/loot-shape.js';

const { positionals: seeds, values } = parseArgs({ allowPositionals: true, options: {
  size: { type: 'string', default: '12x6' }, mode: { type: 'string', default: 'off,switches' }, out: { type: 'string' },
} });
const size = LIVE_ZONE_SIZES.find(s => zoneSizeName(s) === values.size);
const off = { arenaEdge: 'stepped', tierField: 'zones', regionYards: 'off', hazardSites: 'off', sceneLighting: 'off' };
const options = { off, yards: { ...off, regionYards: 'on' }, sites: { ...off, hazardSites: 'on' }, scenes: { ...off, sceneLighting: 'on' },
  switches: { ...off, regionYards: 'on', hazardSites: 'on', sceneLighting: 'on' }, room: {} };
const modes = values.mode.split(',');
assert.ok(size && modes.every(m => Object.hasOwn(options, m)) && seeds.length && seeds.every(s => liveSeed(s) !== null),
  'Supply one or more room seeds. Modes: ' + Object.keys(options).join(', '));
if (values.out) mkdirSync(values.out, { recursive: true });
const content = defaultContent();
const count = (into, key, n = 1) => { into[key] = (into[key] ?? 0) + n; };

/** Largest square of whole open cells. Ignore loose items, movable props and paint. Count
 * roofed interiors as occupied even when their walls alone would leave a big clear floor. */
function clearSquares(built, frame) {
  const unit = built.cellSize, width = frame.width / unit, height = frame.height / unit;
  const index = (x, y) => (y + frame.origin.y / unit) * width + x + frame.origin.x / unit;
  const owners = new Int32Array(width * height);
  built.regions.forEach((region, i) => {
    for (const c of openCells(region)) owners[index(c.x, c.y)] = i + 1;
  });
  function occupy(shape) {
    const b = bounds(shape);
    for (let y = Math.floor(b.y / unit); y < Math.ceil((b.y + b.h) / unit); y++) {
      for (let x = Math.floor(b.x / unit); x < Math.ceil((b.x + b.w) / unit); x++) {
        if (shapesOverlap(shape, rect(x * unit, y * unit, unit, unit))) owners[index(x, y)] = 0;
      }
    }
  }
  for (const region of built.regions) for (const e of region.elements) {
    const { template: t, x, y } = e;
    elementShapes(e, true).forEach(occupy);
    if (t.encloses) occupy(rect(x, y, t.w, t.h));
    for (const roof of t.roofs ?? []) {
      const step = roof.cellSize ?? ROOF_CELL_SIZE;
      for (const c of roof.cells) occupy(rect(x + (roof.origin?.x ?? 0) + c.x * step, y + (roof.origin?.y ?? 0) + c.y * step, step, step));
    }
  }
  // Store the largest square ending at each cell, once respecting ownership and once across seams.
  const within = new Uint16Array(owners.length), across = new Uint16Array(owners.length);
  const largest = built.regions.map(() => 0);
  let max = 0, corner, clearViews = 0;
  for (let i = 0; i < owners.length; i++) {
    const owner = owners[i];
    if (!owner) continue;
    const edge = i < width || i % width === 0;
    const previous = n => owners[n] === owner ? within[n] : 0;
    within[i] = edge ? 1 : 1 + Math.min(previous(i - 1), previous(i - width), previous(i - width - 1));
    across[i] = edge ? 1 : 1 + Math.min(across[i - 1], across[i - width], across[i - width - 1]);
    largest[owner - 1] = Math.max(largest[owner - 1], within[i]);
    if (across[i] >= 12) clearViews++;
    if (across[i] > max) {
      max = across[i];
      corner = [i % width + 1 - max, Math.floor(i / width) + 1 - max];
    }
  }
  return { largest, max, corner, clearViews };
}

/** Check real accesses to the new yards and the post. The swept grid search is a witness,
 * so record a miss for inspection alongside the thorough diagnosis and its mesh fallback. */
function inspectYard(region, gaps, i) {
  const { brief, elements, loot, manifest } = region;
  const mask = createAccessMask(brief), radius = microMetrics(brief).clearance;
  // Use the same entrance stands as portal validation and the loose-loot approach.
  // A half-cell grid can miss turns from the middle of an otherwise open entrance.
  const stops = portalStands(brief).map(p => ({ id: p.portal.id, point: p.points[0] })).filter(p => p.point);
  const walls = [...elements.flatMap(e => elementShapes(e)), ...sealedShapes(region)];
  const from = stops[0]?.point;
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const far = from && stops.reduce((a, b) => distance(a.point, from) > distance(b.point, from) ? a : b);
  const missed = [];
  let detour;
  if (from && distance(from, far.point) >= 3 * brief.cellSize) {
    const obstacles = [...walls, ...loot.filter(l => l.kind).map(l => lootShape(l, 0))];
    const route = findRegionRoute(mask, obstacles, from, far.point, radius.hunter)
      ?? diagnosePortals(brief, obstacles).reach.routes.find(r => r.to === far.id)?.points;
    detour = route ? route.slice(1).reduce((n, p, j) => n + distance(p, route[j]), 0) / distance(from, far.point) : null;
  }
  if (from && loot.length) {
    const roofs = lootRoofMap(elements);
    for (const l of loot) if (!lootReachable(mask, walls, loot, from, l, radius.contestant, roofs)) missed.push(l.id);
  }
  // The builder reserves the walk from the nearest entrance to the office apron.
  // Check the last step inside with the desk in place, including room to turn.
  const office = elements.find(e => e.label === 'yard-office');
  if (office && brief.parameters?.regionYards === 'on') {
    const desk = elements.find(e => e.label === 'yard-desk');
    const { x, y, template } = office;
    const door = template.decals.find(d => d.marks === 'door');
    const centre = { x: x + template.w / 2, y: y + template.h / 2 };
    const step = brief.cellSize;
    const apron = {
      x: x + (door.side === 'W' ? -step : door.side === 'E' ? template.w + step : door.x + door.w / 2),
      y: y + (door.side === 'N' ? -step : door.side === 'S' ? template.h + step : door.y + door.h / 2),
    };
    assert.ok(desk, `${brief.id}: missing clerk's desk`);
    const [body] = elementShapes(desk);
    assert.ok(!elementShapes(office).some(s => shapesOverlap(body, s)), `${brief.id}: desk touches a wall`);
    assert.ok(findRegionRoute(mask, walls, apron, centre, radius.hunter), `${brief.id}: office turn`);
  }
  const delegated = {};
  for (const patch of region.relinquished ?? []) if (patch.from.id === brief.id) count(delegated, patch.to.type, patch.cells.length);
  return { id: brief.id, type: brief.type, cells: brief.cells.length, portals: stops.length, solids: walls.length, delegated,
    largest: gaps.largest[i], loot: loot.length, missed, detour, manifest, ...(office ? { office: true } : {}) };
}

function checkHazards(seed, built, map, origin, field) {
  // The room derives persistent body keys from the shared numeric suffix, across kinds.
  const serials = [map.buildings, map.obstacles, map.gates, map.chargers, map.stations, map.items, map.sensors,
    map.traps, map.physicsProps ?? []].flatMap(group => group.map(({ id }) => Number(id.match(/\d+$/)[0]))).sort((a, b) => a - b);
  assert.ok(serials.every((serial, i) => serial === i), 'missing or duplicate generation serial');
  const decisions = resolveHazards(seed, built, content, field);
  assert.deepEqual(resolveHazards(seed, { ...built, regions: built.regions.toReversed() }, content, field), decisions);
  const placed = decisions.filter(d => d.outcome === 'placed');
  const props = (map.physicsProps ?? []).filter(p => p.profile === 'explosive-barrel');
  assert.equal(placed.filter(d => d.site.kind !== 'explosive-barrel' && d.site.kind !== 'sensor').length, map.traps.length);
  if (decisions.length) assert.equal(placed.length, map.traps.length + props.length + map.sensors.length);
  assert.ok(placed.filter(d => d.site.kind === 'spider').length <= Math.max(1, Math.ceil(map.traps.length / 10)), 'more than a tenth of the traps are spiders');
  const families = {}, regions = {}, mixes = {}, outcomes = {}, misses = [];
  const active = [];
  for (const { outcome, region, site, mix } of decisions) {
    count(outcomes, outcome);
    if (outcome !== 'placed') continue;
    count(families, site.kind);
    count(mixes, mix);
    const x = site.x + origin.x, y = site.y + origin.y;
    const barrel = site.kind === 'explosive-barrel', camera = site.kind === 'sensor';
    for (const other of active) {
      const gap = camera || other.kind === 'sensor' ? camera && other.kind === 'sensor' ? 360 : 60 : barrel || other.kind === 'explosive-barrel' ? 192 : other.kind === 'turret' && site.kind === 'turret' ? 800 : 530;
      assert.ok(Math.hypot(site.x - other.x, site.y - other.y) >= gap, `${region}: hazards closer than ${gap}`);
    }
    active.push(site);
    assert.ok((barrel ? props : camera ? map.sensors : map.traps).some(p => p.x === x && p.y === y && (barrel || camera || p.kind === site.kind)));
    assert.ok(canOccupy(map, x, y, camera ? 12 : barrel ? 14 : 25), `${region}: ${site.kind} at ${x},${y}`);
    for (const p of [...map.chargers, ...map.exits, ...map.hunterSpawns, ...map.stations])
      assert.ok(Math.hypot(x - p.x, y - p.y) >= 850);
    for (const p of map.spawns) assert.ok(Math.hypot(x - p.x, y - p.y) >= 2500);
  }
  for (const [id, group] of Map.groupBy(placed, d => d.region)) {
    const r = built.regions.find(r => r.brief.id === id);
    count(regions, r.brief.type, group.length);
    // Recheck with every accepted reservation simultaneously solid, independent of the builder's cord.
    const obstacles = [...r.elements.flatMap(e => elementShapes(e)), ...sealedShapes(r),
      ...r.loot.filter(l => l.kind).map(l => lootShape(l, 0)), ...group.map(d => hazardReservation(d.site))];
    const { reach, cordWitnessRecovered } = diagnosePortals(r.brief, obstacles);
    if (!reach.valid && !cordWitnessRecovered) misses.push({ id, reason: reach.errors[0] });
  }
  return { families, regions, mixes, outcomes, misses, traps: map.traps.length, barrels: props.length, cameras: map.sensors.length };
}

function measure(seed, mode) {
  const chain = generateLiveChain(seed, content, size, options[mode]);
  const built = composeRegions(chain.results);
  const frame = builtMapFrame(built), field = tierField(chain.layout.params, built.cellSize);
  const map = liveMapFromBuilt(seed, built, content, macroLighting(chain, frame.origin), field);
  validateBodyTemplates(content, map);
  const problems = diagnoseBuiltMap(built);
  const gaps = clearSquares(built, frame), types = {}, yards = [];
  built.regions.forEach((r, i) => {
    const { type } = r.brief;
    const row = types[type] ??= { count: 0, cells: 0, lights: 0, dark: 0, loot: 0, largest: 0, clear12: 0, clear18: 0 };
    row.count++;
    row.cells += r.brief.cells.length;
    const lights = r.elements.reduce((sum, e) => sum + (e.template.appearance?.lighting?.fields?.length ?? 0), 0);
    row.lights += lights;
    if (!lights) row.dark++;
    row.loot += r.loot.length;
    row.largest = Math.max(row.largest, gaps.largest[i]);
    if (gaps.largest[i] >= 12) row.clear12++;
    if (gaps.largest[i] >= 18) row.clear18++;
    if (['checkpoint', 'shipyard', 'junkyard', 'arrival', 'departure', 'charging', 'transit'].includes(type)) yards.push(inspectYard(r, gaps, i));
  });
  const hazards = checkHazards(seed, built, map, frame.origin, field);
  return { size: values.size, seed, mode, regions: built.regions.length, portals: built.pairs.length,
    max: gaps.max, corner: gaps.corner, clearViews: gaps.clearViews, types, yards, hazards, problems };
}

for (const value of seeds) for (const mode of modes) {
  const row = measure(Number(value), mode);
  const missed = row.yards.reduce((n, r) => n + r.missed.length, 0);
  if (row.problems.length || row.hazards.misses.length || missed) process.exitCode = 1;
  if (values.out) {
    const name = `${values.size}-${value}-${mode}.json`;
    writeFileSync(join(values.out, name), JSON.stringify(row, null, 2) + '\n');
    console.log(name, 'largest square', row.max, 'traps', row.hazards.traps, 'barrels', row.hazards.barrels, 'cameras', row.hazards.cameras,
      'diagnosis', row.problems.length, 'hazard-route misses', row.hazards.misses.length,
      'loot misses', missed);
  } else console.log(JSON.stringify(row));
}
