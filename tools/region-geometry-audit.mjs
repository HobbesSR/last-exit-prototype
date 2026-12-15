// Matched scale study and region geometry experiments (42.98). Run from the repository root.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { generate } from '../map/chain.ts';
import { DEFAULT_CELL_SIZE } from '../map/engines.ts';
import { liveChainParams, liveMapFromBuilt } from '../map/live.ts';
import { createGenerationContext } from '../shared/map/context.ts';
import { builtMapFrame, builtPlayableArea, stampBuiltMap } from '../map/micro/adapter.ts';
import { lineClear } from '../shared/sight.ts';
import { passesSight } from '../shared/obstacle-types.ts';
import { sweptClear } from '../shared/movement.ts';
import { composeRegions } from '../map/micro/compose.ts';
import {
  createAccessMask, createFillMask, createRegionMask, createRegionRouteSearch, elementShapes,
  findRegionRoutes, readied, travelClear, travelClearAmong,
} from '../map/micro/geometry.ts';
import { planBlock } from '../map/micro/strategies/block.ts';
import { microMetrics } from '../map/micro/metrics.ts';
import { portalStands, validatePortalReach } from '../map/micro/portals.ts';
import { regionExample, REGION_SHAPES } from '../map/micro/region-examples.ts';
import { buildRegion, REGION_TYPES } from '../map/micro/region-types.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { bounds, outline } from '../shared/shape.ts';
import { segmentShapeDistance } from '../shared/shape-queries.ts';

const cellSize = DEFAULT_CELL_SIZE;
const seed = 4217;
const shells = process.argv.includes('--ruins');
const freight = process.argv.includes('--freight');
const family = freight ? 'depot' : shells ? 'ruins' : 'rubble';
const option = freight ? 'freightScale' : shells ? 'ruinShells' : 'rubblePiles';
const output = freight ? 'test-results/freight-geometry' : shells ? 'test-results/ruin-geometry' : 'test-results/region-geometry';
await mkdir(output, { recursive: true });
const example = (type, shape = 'rectangle', offset = 0) =>
  ({ ...regionExample({ type, shape, seed: seed + offset }), cellSize });
const trial = brief => ({ ...brief, parameters: { ...brief.parameters, [option]: true } });
const solids = region => region.elements.flatMap(element => elementShapes(element));
const { contestant, gladiator } = defaultContent().actorPhysics.geometry;
const live = microMetrics({ cellSize });
const planning = microMetrics({ cellSize, bodyProfile: 'cell' });

// One common projection for every builder. Gates are movable and shown closed in amber.
function silhouettes(region) {
  const shapes = region.elements.flatMap(element => elementShapes(element, true).map(shape =>
    `<polygon points="${outline(shape).map(p => `${p.x},${p.y}`).join(' ')}"/>`));
  const gates = region.elements.flatMap(({ x, y, template }) => template.parts.filter(p => p.part === 'gate')
    .map(p => `<rect x="${x + p.x - p.w / 2}" y="${y + p.y - p.h / 2}" width="${p.w}" height="${p.h}" fill="#ebaa52"/>`));
  const sites = region.coreElements.map(p => `<circle cx="${p.x}" cy="${p.y}" r="13" fill="#83f2cc"/>`);
  return [...shapes, ...gates, ...sites].join('\n      ');
}

function panel(region, index) {
  const label = region.brief.type + (region.brief.parameters?.[option] ? ' / trial' : '');
  const yard = freight && index < 2;
  const column = yard ? index * 2 : (freight ? index - 2 : index) % 4;
  const top = freight ? (yard ? 65 : 450) : 65 + Math.floor(index / 4) * 256;
  return `<g transform="translate(${16 + column * 312} ${top})">
    <text y="16" fill="#e0e9eb">${label}</text>
    <g transform="translate(0 26) scale(0.25)" fill="#b1c5c7">
      <rect width="${yard ? 1920 : 1152}" height="${yard ? 1344 : 864}" fill="url(#cells)"/>
      ${silhouettes(region)}
    </g></g>`;
}

const regions = freight ? [] : Object.keys(REGION_TYPES).map(type => buildRegion(example(type)));
if (freight) {
  const depot = { ...regionExample({ type: 'depot', width: 40, height: 28, seed }), cellSize };
  regions.push(buildRegion(depot), buildRegion(trial(depot)),
    ...['cover', 'compound', 'charging', 'transit'].map(type => buildRegion(example(type))));
} else regions.splice(2, 0, buildRegion(trial(example(family))));
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1256" height="${freight ? 710 : 1350}" font-family="sans-serif" font-size="16">
  <defs><pattern id="cells" width="48" height="48" patternUnits="userSpaceOnUse">
    <rect width="48" height="48" fill="#263743" stroke="#43545e" stroke-width="2"/>
  </pattern></defs>
  <rect width="100%" height="100%" fill="#15232c"/>
  <g fill="#e0e9eb">
    <text x="16" y="33" font-size="21">Last Exit   /   ${freight ? 'Freight' : '24 × 18 cells'}   /   seed ${seed}</text>
    <text x="460" y="32">Live bodies</text>
    <circle cx="570" cy="26" r="${contestant.bodyRadius / 4}"/><circle cx="592" cy="26" r="${gladiator.bodyRadius / 4}"/>
    <text x="635" y="32">Planning bodies</text>
    <circle cx="780" cy="26" r="${planning.body.contestant / 4}"/><circle cx="811" cy="26" r="${planning.body.hunter / 4}"/>
    <text x="852" y="32">Doorway</text><path d="M945 26h${planning.doorway / 4}" stroke="#e0e9eb" stroke-width="3"/>
    <text x="1024" y="32" fill="#ebaa52">Gates</text><text x="1100" y="32" fill="#83f2cc">Core sites</text>
  </g>
  ${regions.map(panel).join('\n  ')}
</svg>\n`;
await writeFile(`${output}/regions.svg`, svg.replace(/^ +$/gm, ''));

// A short straight traverse through two opposed bounds. Check the actual
// hulls and require a blocker on each side. A local pinch says nothing
// about alternative routes, or how a moving body will steer on contact.
function pinches(access, blockers, small, large) {
  let count = 0;
  for (const axis of ['x', 'y']) {
    const along = axis === 'x' ? 'y' : 'x';
    const boxes = blockers.map(shape => {
      const box = bounds(shape);
      return { shape, start: box[axis], end: box[axis] + (axis === 'x' ? box.w : box.h),
        low: box[along], high: box[along] + (axis === 'x' ? box.h : box.w) };
    });
    for (const left of boxes) for (const right of boxes) {
      const gap = right.start - left.end;
      if (gap <= 2 * small || gap >= 2 * large || left.high <= right.low || right.high <= left.low) continue;
      const mid = left.end + gap / 2;
      const a = { [axis]: mid, [along]: Math.min(left.low, right.low) - large };
      const b = { [axis]: mid, [along]: Math.max(left.high, right.high) + large };
      if (travelClear(access, blockers, a, b, small) && segmentShapeDistance(a, b, left.shape) < large &&
          segmentShapeDistance(a, b, right.shape) < large) count++;
    }
  }
  return count;
}

// A missed corner can open onto a neighbour. Check the stamped map separately
// so an outside detour never counts toward a region's own portal promise.
function worldDetour(map, origin, start, end, radius) {
  const world = p => ({ x: p.x + origin.x, y: p.y + origin.y });
  const reach = 30 * cellSize;
  const bounds = {
    x: Math.min(start.x, end.x) - reach, y: Math.min(start.y, end.y) - reach,
    w: Math.abs(end.x - start.x) + 2 * reach, h: Math.abs(end.y - start.y) + 2 * reach,
  };
  const clear = (a, b) => sweptClear(map, world(a), world(b), radius);
  const route = createRegionRouteSearch({ bounds, cellSize: 12 }, [], start, radius, clear);
  return route(end);
}

function measure(region, totals, yard = false, stamped = null) {
  const { brief, loot } = region;
  const blockers = solids(region);
  const sightBlockers = region.elements.flatMap(element => elementShapes({ ...element, template: {
    ...element.template, parts: element.template.parts.filter(part => part.part === 'obstacle' && !passesSight(part.kind)),
  } }));
  const access = createAccessMask(brief), fill = createFillMask(brief);
  assert.ok(blockers.every(shape => fill.contains(shape)));
  const reach = validatePortalReach({ ...brief, blockers }, { search: 'thorough' });
  assert.deepEqual(reach.errors, []);
  const stands = portalStands(brief).flatMap(portal => portal.points);
  for (const radius of Object.values(live.clearance)) {
    for (const { points } of reach.routes) {
      for (let i = 1; i < points.length; i++) assert.ok(travelClear(access, blockers, points[i - 1], points[i], radius));
    }
  }
  if (freight) {
    totals.loads += region.manifest.shippingContainers ?? 0;
    totals.rows += region.manifest.rows ?? 0;
    totals.warehouses += region.manifest.warehouses ?? 0;
    for (const { points } of reach.routes) {
      for (let i = 1; i < points.length; i++)
        totals.routeLength += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    }
  }
  if (stands.length) {
    // Probe the interiors as well as the required portal routes. Retry misses on a finer grid.
    const obstacles = blockers.map(shape => readied(shape));
    const radius = gladiator.bodyRadius;
    const clear = (a, b) => travelClearAmong(access, obstacles, a, b, radius);
    const route = createRegionRouteSearch(access, blockers, stands[0], radius, clear);
    const fine = createRegionRouteSearch({ ...access, cellSize: 12 }, blockers, stands[0], radius, clear);
    for (const { x, y } of brief.cells) {
      const p = { x: (x + .5) * cellSize, y: (y + .5) * cellSize };
      if (!clear(p, p)) continue;
      totals.clear++;
      if (!route(p) && !fine(p)) {
        totals.unreached++;
        const detour = stamped && worldDetour(stamped.map, stamped.origin, p, stands[0], radius);
        console.log('Unreached within region', brief.id, brief.seed, x, y, { stampedPath: !!detour });
      }
    }
    if (shells) {
      totals.rooms += region.manifest.rooms ?? 0;
      totals.withRooms += Number(!!region.manifest.rooms);
    }
  }
  const paths = findRegionRoutes(access, blockers, stands[0], loot, live.clearance.contestant);
  totals.lootMisses += paths.filter(path => !path).length;
  totals.loot += loot.length;
  totals.movementPinches += pinches(access, blockers, contestant.bodyRadius, gladiator.bodyRadius);
  totals.cellPinches += pinches(access, blockers, planning.body.contestant, planning.body.hunter);
  totals.obstacles += blockers.length;
  totals.vertices += blockers.reduce((sum, shape) => sum + outline(shape).length, 0);
  // Probe six-cell sightlines between cell centres on each axis.
  // Count geometric interception only, independent of observer visibility.
  if (yard || brief.cells.length === 24 * 18) {
    const width = yard ? 40 : 24, height = yard ? 28 : 18;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const a = { x: (x + 0.5) * cellSize, y: (y + 0.5) * cellSize };
      for (const [dx, dy] of [[6, 0], [0, 6]]) {
        if (x + dx >= width || y + dy >= height) continue;
        const b = { x: a.x + dx * cellSize, y: a.y + dy * cellSize };
        if (sightBlockers.some(shape => segmentShapeDistance(a, b, shape) === 0)) totals.intercepts++;
        totals.probes++;
      }
    }
  }
  totals.regions++;
}

function totals() {
  return {
    clear: 0, unreached: 0,
    ...(freight ? { loads: 0, rows: 0, warehouses: 0, routeLength: 0 } : {}),
    ...(shells ? { rooms: 0, withRooms: 0 } : {}),
    regions: 0, obstacles: 0, vertices: 0, loot: 0, lootMisses: 0,
    movementPinches: 0, cellPinches: 0, probes: 0, intercepts: 0,
  };
}
const before = totals(), after = totals();
for (const { id } of REGION_SHAPES) for (let i = 0; i < 6; i++) {
  const brief = example(family, id, i);
  const original = buildRegion(brief);
  measure(original, before);
  const candidate = buildRegion(trial(brief));
  assert.deepEqual(candidate, buildRegion(trial(brief)));
  if (freight) compareDepot(original, candidate);
  measure(candidate, after);
}
console.log({ before, after });

function compareDepot(original, candidate) {
  const warehouses = r => r.elements.filter(e => e.label.startsWith('depot-warehouse-'));
  assert.deepEqual(warehouses(candidate), warehouses(original));
  if (!candidate.manifest.shippingContainers) assert.deepEqual(candidate.elements, original.elements);
}

if (freight) {
  const block = regionExample({ type: 'block', width: 48, height: 44, seed: 1 });
  const small = totals();
  for (const lot of planBlock(trial({ ...block, cellSize })).lots.filter(l => l.type === 'depot')) {
    assert.equal(lot.parameters?.freightScale, undefined);
    const candidate = buildRegion(lot);
    compareDepot(candidate, buildRegion(trial(lot)));
    measure(candidate, small);
  }
  assert.ok(small.regions);
  console.log('Block depots', small);
  const current = totals(), proposed = totals();
  for (let i = 0; i < 12; i++) {
    const brief = { ...regionExample({ type: 'depot', width: 40, height: 28, seed: seed + i }), cellSize };
    const original = buildRegion(brief), candidate = buildRegion(trial(brief));
    compareDepot(original, candidate);
    measure(original, current, true);
    measure(candidate, proposed, true);
  }
  console.log('Yards', { current, proposed });
}

if (shells) {
  const block = { ...regionExample({ type: 'block', width: 48, height: 44, seed: 1 }), cellSize };
  const panels = [];
  for (const brief of [block, trial(block)]) {
    const lots = planBlock(brief).lots.filter(lot => lot.type === 'ruins');
    const sampled = totals();
    for (const lot of lots) measure(buildRegion(lot), sampled);
    console.log('Delegated lots', lots.map(lot => lot.id), sampled);
    const region = buildRegion(brief);
    assert.deepEqual(validatePortalReach({ ...brief, blockers: solids(region) }, { search: 'thorough' }).errors, []);
    const name = brief.parameters?.ruinShells ? 'block-trial' : 'block-default';
    const plots = lots.map(lot => {
      const box = createRegionMask(lot).bounds;
      return `<rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" fill="#365454"/>`;
    });
    panels.push(`<g transform="translate(${16 + panels.length * 592} 80) scale(.25)" fill="#b1c5c7">
      <rect width="2304" height="2112" fill="#263743"/>
      ${plots.join('\n      ')}
      ${silhouettes(region)}
    </g>`);
    // Frame a single block for the renderer after validation. Its external portals have no peers here.
    const frame = composeRegions([{ ...region, brief: { ...brief, portals: [] } }]);
    const context = createGenerationContext(brief.seed);
    const { width, height, origin } = builtMapFrame(frame);
    Object.assign(context.map, { width, height, playableArea: builtPlayableArea(frame, origin) });
    stampBuiltMap(context, frame, origin);
    await writeFile(`${output}/${name}.json`, JSON.stringify(context.map));
  }
  await writeFile(`${output}/block.svg`, `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="624" font-family="sans-serif" font-size="17">
  <rect width="100%" height="100%" fill="#15232c"/>
  <g fill="#e0e9eb">
    <text x="16" y="30" font-size="21">Block   /   48 × 44 cells   /   seed 1</text>
    <text x="608" y="30" fill="#9ee1ce">Three ruins lots in green</text>
    <text x="904" y="30" fill="#ebaa52">Closed leaves</text>
    <text x="1060" y="30">Doorway</text><path d="M1150 24h24" stroke="#e0e9eb" stroke-width="3"/>
    <text x="16" y="64">Current   /   isolated rooms</text>
    <text x="608" y="64">Trial   /   roofless houses</text>
  </g>
  ${panels.join('\n  ')}
</svg>\n`);
}

// Sample the fill area on a fixed 3-unit grid. The union includes perimeter hints;
// the bare-cell measure considers only piles and measures from each cell centre.
function rubbleCoverage(regions) {
  const radii = [0, contestant.bodyRadius, gladiator.bodyRadius];
  const covered = radii.map(() => 0);
  let samples = 0, cells = 0, bareCells = 0, lowPiles = 0, tallPiles = 0;
  for (const region of regions) {
    const shapes = solids(region).map(shape => ({ shape, box: bounds(shape) }));
    const piles = region.elements.filter(element => element.label.startsWith('rubble-'));
    for (const pile of piles) {
      for (const part of pile.template.parts.filter(part => part.part === 'obstacle')) {
        if (passesSight(part.kind)) lowPiles++;
        else tallPiles++;
      }
    }
    const pileShapes = piles.flatMap(element => elementShapes(element));
    for (const { x, y } of createFillMask(region.brief).cells) {
      cells++;
      const centre = { x: (x + .5) * cellSize, y: (y + .5) * cellSize };
      if (!pileShapes.some(shape => segmentShapeDistance(centre, centre, shape) <= 2.5 * cellSize)) bareCells++;
      const maxRadius = Math.max(...radii);
      const candidates = shapes.filter(({ box }) => box.x <= (x + 1) * cellSize + maxRadius &&
        box.x + box.w >= x * cellSize - maxRadius && box.y <= (y + 1) * cellSize + maxRadius &&
        box.y + box.h >= y * cellSize - maxRadius);
      for (let sy = 0; sy < 16; sy++) for (let sx = 0; sx < 16; sx++) {
        const point = { x: x * cellSize + (sx + .5) * 3, y: y * cellSize + (sy + .5) * 3 };
        let nearest = Infinity;
        for (const { shape } of candidates) nearest = Math.min(nearest, segmentShapeDistance(point, point, shape));
        radii.forEach((radius, i) => { if (nearest <= radius) covered[i]++; });
        samples++;
      }
    }
  }
  const percent = (n, total) => Number((100 * n / total).toFixed(2));
  return { samples, radii, blockedPercent: covered.map(n => percent(n, samples)),
    cells, bareCells, barePercent: percent(bareCells, cells), lowPiles, tallPiles };
}

// Hold the actual layout fixed, including hints and margins. Check delegated lots separately.
const chain = generate(seed, liveChainParams());
for (const enabled of [false, true]) {
  const results = chain.results.map(r => enabled && r.brief.type === family ? buildRegion(trial(r.brief)) : r);
  const built = composeRegions(results);
  const sample = results.filter(r => r.brief.type === family);
  assert.ok(sample.length);
  const map = liveMapFromBuilt(seed, built);
  const name = enabled ? 'trial' : 'default';
  const ids = new Set(sample.map(r => r.brief.id));
  const seams = built.pairs.filter(pair => ids.has(pair.a) !== ids.has(pair.b));
  const { origin } = builtMapFrame(built);
  const stands = new Map(sample.flatMap(r => portalStands(r.brief).map(s => [s.portal.id, s])));
  let screened = 0;
  for (const { portal } of seams) {
    const { points, inward } = stands.get(portal);
    // Use the same fixed line across each join, even if an endpoint is covered.
    const first = points[0], last = points.at(-1);
    const across = distance => ({
      x: origin.x + (first.x + last.x) / 2 + inward.x * distance,
      y: origin.y + (first.y + last.y) / 2 + inward.y * distance,
    });
    if (!lineClear(map, across(-3 * cellSize), across(3 * cellSize))) screened++;
    for (const { bodyRadius } of [contestant, gladiator]) {
      assert.ok(points.some(p => {
        const at = distance => ({ x: p.x + origin.x + inward.x * distance, y: p.y + origin.y + inward.y * distance });
        return sweptClear(map, at(-bodyRadius), at(bodyRadius), bodyRadius);
      }), `No direct crossing at ${portal} for radius ${bodyRadius}`);
    }
  }
  const occupied = sample.filter(r => solids(r).length);
  const liveTotals = totals();
  for (const region of sample) {
    if (region.brief.portals.length) measure(region, liveTotals, false, { map, origin });
    if (freight && enabled) {
      compareDepot(chain.results.find(r => r.brief.id === region.brief.id), region);
      for (const e of region.elements.filter(e => e.label === 'depot-shipping-container'))
        console.log(region.brief.id, 'load centre', e.x + origin.x + e.template.w / 2, e.y + origin.y + e.template.h / 2);
    }
  }
  console.log(name, liveTotals);
  if (!shells && !freight) console.log(name, 'rubble coverage', rubbleCoverage(sample));
  console.log(name, { [family]: sample.length, seams: seams.length, screened, occupied: occupied.length,
    ...(shells || freight ? {} : {
      pileFields: sample.filter(r => r.manifest.rubblePiles).length,
      piles: sample.reduce((n, r) => n + (r.manifest.rubblePiles ?? 0), 0),
      infillFields: sample.filter(r => r.elements.some(e => e.label.startsWith('rubble-pile-infill-'))).length,
    }),
    totalObstacles: map.obstacles.length, lootSites: sample.reduce((n, r) => n + r.loot.length, 0) });
  await writeFile(`${output}/${name}.json`, JSON.stringify(map));
}
