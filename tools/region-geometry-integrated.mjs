// Joint adoption rehearsal, separate from the single-family probes in 42.98.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { generate } from '../map/chain.ts';
import { liveChainParams, liveMapFromBuilt } from '../map/live.ts';
import { createGenerationContext } from '../shared/map/context.ts';
import { regionExample } from '../map/micro/region-examples.ts';
import { DEFAULT_CELL_SIZE } from '../map/engines.ts';
import { builtMapFrame, builtPlayableArea, stampBuiltMap } from '../map/micro/adapter.ts';
import { composeRegions } from '../map/micro/compose.ts';
import { createAccessMask, createRegionRouteSearch, elementShapes, travelClear } from '../map/micro/geometry.ts';
import { portalStands, validatePortalReach } from '../map/micro/portals.ts';
import { buildRegion, REGION_TYPES } from '../map/micro/region-types.ts';
import { sweptClear } from '../shared/movement.ts';
import { defaultContent } from '../shared/simulation/content.ts';

const seed = 4217;
const output = 'test-results/integrated-geometry';
const options = new Map([
  ['rubble', 'rubblePiles'], ['ruins', 'ruinShells'], ['block', 'ruinShells'], ['depot', 'freightScale'],
]);
const { contestant, gladiator } = defaultContent().actorPhysics.geometry;
const radii = [contestant.bodyRadius, gladiator.bodyRadius];

function rebuild(region) {
  const { brief } = region;
  const option = options.get(brief.type);
  return option ? buildRegion({ ...brief, parameters: { ...brief.parameters, [option]: true } }) : region;
}

// Supplement the live sample with the four missing builders. End caps give
// each of them two portals. This street has no roster or live loot roll.
function street() {
  const types = ['open', 'hall', 'checkpoint', 'hut', 'landmark', 'open'];
  return composeRegions(types.map((type, index) => {
    const brief = regionExample({ type, seed });
    const cells = brief.cells.map(({ x, y }) => ({ x: x + index * 24, y }));
    const portals = brief.portals.flatMap((portal, side) => {
      const join = index + side;
      if (!join || join === types.length) return [];
      return [{ ...portal, id: 'join-' + join, x: join * 24 }];
    });
    return buildRegion({ ...brief, id: type + index, cellSize: DEFAULT_CELL_SIZE,
      cells, zones: [{ ...brief.zones[0], cells }], portals });
  }));
}

const position = ({ x, y }) => `${x},${y}`;
const covered = new Set();
async function audit(name, built, map) {
  const { origin } = builtMapFrame(built);
  const world = point => ({ x: point.x + origin.x, y: point.y + origin.y });
  await writeFile(`${output}/${name}.json`, JSON.stringify(map));
  const types = new Map(built.regions.map(({ brief }) => [brief.id, brief.type]));
  const stands = new Map();
  const counts = {};
  // Loot paths may use doorways. Keep the original gate state for portal checks.
  const openMap = { ...map, gates: map.gates.map(gate => ({ ...gate, open: true })) };
  const reached = new Set();
  let routes = 0;
  let witnesses = 0;
  for (const { brief, elements, loot, coreElements } of built.regions) {
    covered.add(brief.type);
    const stats = counts[brief.type] ??= { regions: 0, solids: 0, loot: 0 };
    const blockers = elements.flatMap(element => elementShapes(element));
    stats.regions++;
    stats.solids += blockers.length;
    stats.loot += loot.length;
    const portals = portalStands(brief);
    for (const stand of portals) {
      const other = stands.get(stand.portal.id);
      if (other) {
        assert.deepEqual(stand.points, other.points, stand.portal.id);
        assert.equal(stand.inward.x + other.inward.x, 0);
        assert.equal(stand.inward.y + other.inward.y, 0);
      } else {
        stands.set(stand.portal.id, stand);
      }
    }
    const targets = [...loot, ...coreElements.filter(site => site.kind === 'starter-tool')];
    if (targets.length) {
      const access = createAccessMask(brief);
      const radius = contestant.bodyRadius;
      // Constrain the path to this region, taking all collisions from the stamped map.
      const clear = (a, b) => travelClear(access, [], a, b, radius)
        && sweptClear(openMap, world(a), world(b), radius);
      assert.ok(portals[0]?.points.length, `${brief.id} has loot but no portal stand`);
      const route = createRegionRouteSearch(access, [], portals[0].points[0], radius, clear);
      for (const site of targets) {
        assert.ok(route(site), `${brief.id} loot at ${site.x},${site.y}`);
        reached.add(position(world(site)));
      }
    }
    const reach = validatePortalReach({ ...brief, blockers }, { search: 'thorough' });
    assert.deepEqual(reach.errors, [], brief.id);
    routes += reach.routes.length;
    witnesses += reach.joins.length;
    for (const { points } of reach.joins) {
      assert.ok(points, brief.id);
      for (let i = 1; i < points.length; i++) {
        for (const radius of radii) {
          assert.ok(sweptClear(map, world(points[i - 1]), world(points[i]), radius),
            `${brief.id} route segment ${i} at radius ${radius}`);
        }
      }
    }
  }
  for (const target of [...map.items, ...(map.containers ?? [])]) {
    assert.ok(reached.has(position(target)), `Unverified live loot at ${position(target)}`);
  }
  let unlike = 0;
  for (const { portal, a, b } of built.pairs) {
    const { points, inward } = stands.get(portal);
    if (types.get(a) !== types.get(b)) unlike++;
    if (options.has(types.get(a)) && options.has(types.get(b))) {
      console.log(portal, types.get(a), types.get(b), world(points[0]));
    }
    for (const radius of radii) {
      assert.ok(points.some(point => {
        const at = distance => world({ x: point.x + inward.x * distance, y: point.y + inward.y * distance });
        return sweptClear(map, at(-radius), at(radius), radius);
      }), `${portal} crossing at radius ${radius}`);
    }
  }
  console.log(name, counts, {
    routes, witnesses, reachablePositions: reached.size, joins: built.pairs.length, unlike, obstacles: map.obstacles.length,
    buildings: map.buildings.length, gates: map.gates.length, containers: map.containers?.length ?? 0,
    items: map.items.length, chargers: map.chargers.length, stations: map.stations.length,
  });
}

export function integratedGeometry() {
  const { results } = generate(seed, liveChainParams());
  const baseline = composeRegions(results);
  const candidate = composeRegions(results.map(rebuild));
  assert.deepEqual(candidate.pairs, baseline.pairs);
  const current = liveMapFromBuilt(seed, baseline);
  const trial = liveMapFromBuilt(seed, candidate);
  return { baseline, candidate, current, trial };
}

if (import.meta.main) {
  await mkdir(output, { recursive: true });
  const strip = street();
  const context = createGenerationContext(seed);
  const { width, height, origin } = builtMapFrame(strip);
  Object.assign(context.map, { width, height, playableArea: builtPlayableArea(strip, origin) });
  stampBuiltMap(context, strip, origin);
  await audit('street', strip, context.map);

  const { baseline, candidate, current, trial } = integratedGeometry();
  await audit('default', baseline, current);
  await audit('trial', candidate, trial);

  // Content IDs shift with obstacle count. Compare locations in world space.
  const positions = sites => new Set(sites.map(position));
  for (const key of ['chargers', 'stations', 'exits', 'spawns', 'hunterSpawns']) {
    assert.deepEqual(positions(current[key]), positions(trial[key]), key);
  }
  for (const key of ['items', 'containers']) {
    const before = positions(current[key]);
    const after = positions(trial[key]);
    console.log(key, { before: before.size, after: after.size, shared: before.intersection(after).size });
  }
  assert.deepEqual(covered, new Set(Object.keys(REGION_TYPES)));
}
