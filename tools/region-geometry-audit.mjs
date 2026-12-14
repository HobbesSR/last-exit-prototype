// Matched scale study and rubblePiles experiment (42.98). Run from the repository root.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { generate } from '../map/chain.ts';
import { DEFAULT_CELL_SIZE } from '../map/engines.ts';
import { liveChainParams, liveMapFromBuilt } from '../map/live.ts';
import { builtMapFrame } from '../map/micro/adapter.ts';
import { sweptClear } from '../shared/movement.ts';
import { composeRegions } from '../map/micro/compose.ts';
import { createAccessMask, createFillMask, elementShapes, findRegionRoutes, travelClear } from '../map/micro/geometry.ts';
import { microMetrics } from '../map/micro/metrics.ts';
import { portalStands, validatePortalReach } from '../map/micro/portals.ts';
import { regionExample, REGION_SHAPES } from '../map/micro/region-examples.ts';
import { buildRegion, REGION_TYPES } from '../map/micro/region-types.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { bounds, outline } from '../shared/shape.ts';
import { segmentShapeDistance } from '../shared/shape-queries.ts';

const cellSize = DEFAULT_CELL_SIZE;
const seed = 4217;
const output = 'test-results/region-geometry';
await mkdir(output, { recursive: true });
const example = (type, shape = 'rectangle', offset = 0) =>
  ({ ...regionExample({ type, shape, seed: seed + offset }), cellSize });
const trial = brief => ({ ...brief, parameters: { ...brief.parameters, rubblePiles: true } });
const solids = region => region.elements.flatMap(element => elementShapes(element));
const { contestant, gladiator } = defaultContent().actorPhysics.geometry;
const live = microMetrics({ cellSize });
const planning = microMetrics({ cellSize, bodyProfile: 'cell' });

// One common projection for every builder. Gates are movable and shown closed in amber.
function panel(region, index) {
  const shapes = region.elements.flatMap(element => elementShapes(element, true).map(shape =>
    `<polygon points="${outline(shape).map(p => `${p.x},${p.y}`).join(' ')}"/>`));
  const gates = region.elements.flatMap(({ x, y, template }) => template.parts.filter(p => p.part === 'gate')
    .map(p => `<rect x="${x + p.x - p.w / 2}" y="${y + p.y - p.h / 2}" width="${p.w}" height="${p.h}" fill="#ebaa52"/>`));
  const sites = region.coreElements.map(p => `<circle cx="${p.x}" cy="${p.y}" r="13" fill="#83f2cc"/>`);
  const label = region.brief.parameters?.rubblePiles ? 'rubble / trial' : region.brief.type;
  return `<g transform="translate(${16 + index % 4 * 312} ${65 + Math.floor(index / 4) * 256})">
    <text y="16" fill="#e0e9eb">${label}</text>
    <g transform="translate(0 26) scale(0.25)" fill="#b1c5c7">
      <rect width="1152" height="864" fill="url(#cells)"/>
      ${[...shapes, ...gates, ...sites].join('\n      ')}
    </g></g>`;
}

const regions = Object.keys(REGION_TYPES).map(type => buildRegion(example(type)));
regions.splice(2, 0, buildRegion(trial(example('rubble'))));
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1256" height="1350" font-family="sans-serif" font-size="16">
  <defs><pattern id="cells" width="48" height="48" patternUnits="userSpaceOnUse">
    <rect width="48" height="48" fill="#263743" stroke="#43545e" stroke-width="2"/>
  </pattern></defs>
  <rect width="100%" height="100%" fill="#15232c"/>
  <g fill="#e0e9eb">
    <text x="16" y="33" font-size="21">Last Exit   /   24 × 18 cells   /   seed ${seed}</text>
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

function measure(region, totals) {
  const { brief, loot } = region;
  const blockers = solids(region);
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
  const paths = findRegionRoutes(access, blockers, stands[0], loot, live.clearance.contestant);
  totals.lootMisses += paths.filter(path => !path).length;
  totals.loot += loot.length;
  totals.movementPinches += pinches(access, blockers, contestant.bodyRadius, gladiator.bodyRadius);
  totals.cellPinches += pinches(access, blockers, planning.body.contestant, planning.body.hunter);
  totals.obstacles += blockers.length;
  totals.vertices += blockers.reduce((sum, shape) => sum + outline(shape).length, 0);
  // Probe six-cell sightlines between cell centres on each axis.
  // Count geometric interception only, independent of observer visibility.
  if (brief.cells.length === 24 * 18) {
    for (let y = 0; y < 18; y++) for (let x = 0; x < 24; x++) {
      const a = { x: (x + 0.5) * cellSize, y: (y + 0.5) * cellSize };
      for (const [dx, dy] of [[6, 0], [0, 6]]) {
        if (x + dx >= 24 || y + dy >= 18) continue;
        const b = { x: a.x + dx * cellSize, y: a.y + dy * cellSize };
        if (blockers.some(shape => segmentShapeDistance(a, b, shape) === 0)) totals.intercepts++;
        totals.probes++;
      }
    }
  }
  totals.regions++;
}

function totals() {
  return { regions: 0, obstacles: 0, vertices: 0, loot: 0, lootMisses: 0, movementPinches: 0, cellPinches: 0, probes: 0, intercepts: 0 };
}
const before = totals(), after = totals();
for (const { id } of REGION_SHAPES) for (let i = 0; i < 6; i++) {
  const brief = example('rubble', id, i);
  measure(buildRegion(brief), before);
  const candidate = buildRegion(trial(brief));
  assert.deepEqual(candidate, buildRegion(trial(brief)));
  measure(candidate, after);
}
console.log({ before, after });

// Hold the actual layout fixed and change only rubble briefs, including their hints and margins.
const chain = generate(seed, liveChainParams());
for (const enabled of [false, true]) {
  const results = chain.results.map(r => enabled && r.brief.type === 'rubble' ? buildRegion(trial(r.brief)) : r);
  const built = composeRegions(results);
  const rubble = results.filter(r => r.brief.type === 'rubble');
  assert.ok(rubble.length);
  const map = liveMapFromBuilt(seed, built);
  const name = enabled ? 'trial' : 'default';
  const ids = new Set(rubble.map(r => r.brief.id));
  const seams = built.pairs.filter(pair => ids.has(pair.a) !== ids.has(pair.b));
  const { origin } = builtMapFrame(built);
  const stands = new Map(rubble.flatMap(r => portalStands(r.brief).map(s => [s.portal.id, s])));
  for (const { portal } of seams) {
    const { points, inward } = stands.get(portal);
    for (const { bodyRadius } of [contestant, gladiator]) {
      assert.ok(points.some(p => {
        const at = distance => ({ x: p.x + origin.x + inward.x * distance, y: p.y + origin.y + inward.y * distance });
        return sweptClear(map, at(-bodyRadius), at(bodyRadius), bodyRadius);
      }), `No direct crossing at ${portal} for radius ${bodyRadius}`);
    }
  }
  const occupied = rubble.filter(r => solids(r).length);
  const pileFields = rubble.filter(r => r.manifest.rubblePiles);
  const liveTotals = totals();
  for (const region of rubble) {
    if (region.brief.portals.length) measure(region, liveTotals);
  }
  console.log(name, liveTotals);
  console.log(name, { rubble: rubble.length, seams: seams.length, occupied: occupied.length, pileFields: pileFields.length,
    totalObstacles: map.obstacles.length, lootSites: rubble.reduce((n, r) => n + r.loot.length, 0) });
  await writeFile(`${output}/${name}.json`, JSON.stringify(map));
}
