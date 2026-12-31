// Compare search loot (#2252) and check web spans (#2258) on the same generated rooms.
import assert from 'node:assert/strict';
import { obstacleShapesNear, sweptClear } from '../shared/movement.ts';
import { polygon } from '../shared/shape.ts';
import { contains, overlaps, segmentShapeDistance } from '../shared/shape-queries.ts';
import { spiderWebs } from '../shared/simulation/spider-web.ts';
import { DEFAULT_LIVE_ZONE_SIZE, GAME_ZONE_SIZE, generateLiveChain, liveMapFromBuilt, zoneSizeName } from '../map/live.ts';
import { composeRegions } from '../map/micro/compose.ts';
import { tierField } from '../map/tier-field.ts';
import { contentById } from '../shared/simulation/content.ts';
import { itemCatalogue } from '../shared/simulation/item-catalogue.ts';
import { rollLoot } from '../shared/simulation/loot-tables.ts';
import { acquireMachineLock } from '../tests/helpers/machine-lock.js';

const before = contentById('content-25'), after = contentById('content-26');
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mean = values => values.reduce((a, b) => a + b, 0) / values.length;
function measure(seed, map, content) {
  const catalogue = itemCatalogue(content);
  const loose = map.items.filter(p => p.kind === 'weapon');
  const cases = map.containers.filter(site => rollLoot(catalogue, map, seed, site)?.kind === 'weapon');
  const guns = [...loose, ...cases];
  const nearest = map.spawns.map(p => Math.min(...guns.map(g => dist(g, p))));
  const stars = map.containers.filter(c => c.kind === 'starred-case');
  return {
    seats: map.spawns.length, guns: guns.length, stars: stars.length,
    starGuns: cases.filter(c => c.kind === 'starred-case').length,
    high: stars.filter(c => c.schedule === 'high').length,
    early: guns.filter(g => map.spawns.some(p => dist(g, p) <= after.searchLoot.starterRadius)).length,
    nearest,
  };
}

function checkSilk(map, widths) {
  const closed = { ...map, gates: map.gates.map(gate => ({ ...gate, open: false })) };
  for (const { id, value } of spiderWebs(map, map.traps, after.spiderWeb)) {
    const { homeX: x, homeY: y } = map.traps[id];
    const { seamA: a, seamB: b, footA: d, footB: c, trip } = value;
    const solids = obstacleShapesNear(closed, x, y, 200);
    const mesh = polygon(0, 0, [a, b, c, d]);
    assert.ok(contains(mesh, x, y) && !contains(mesh, trip.x, trip.y));
    assert.ok(solids.some(s => segmentShapeDistance(a, b, s) <= 1.51));
    assert.ok(!solids.some(s => overlaps(mesh, s)));
    for (const [p, q] of [[a, b], [b, c], [c, d], [d, a], [c, trip]]) {
      assert.ok(sweptClear(closed, p, q, .5));
    }
    const width = Math.round(dist(c, d));
    widths[width] = (widths[width] ?? 0) + 1;
  }
}

function compare(size) {
  const widths = {};
  const rows = [[], []];
  for (let seed = 1; seed <= 16; seed++) {
    const chain = generateLiveChain(seed, before, size);
    const built = composeRegions(chain.results);
    const field = tierField(chain.layout.params, built.cellSize);
    for (const [index, content] of [before, after].entries()) {
      const map = liveMapFromBuilt(seed, built, content, {}, field);
      rows[index].push(measure(seed, map, content));
      if (content === after) checkSilk(map, widths);
    }
  }
  console.log(zoneSizeName(size), 'mesh width counts', widths);
  for (const [index, sample] of rows.entries()) {
    const nearest = sample.flatMap(row => row.nearest).sort((a, b) => a - b);
    const total = key => sample.reduce((sum, row) => sum + row[key], 0);
    const seed9 = sample[8];
    console.log(zoneSizeName(size), index ? after.id : before.id, {
      seats: total('seats'), guns: total('guns'), perContestant: total('guns') / total('seats'),
      stars: total('stars'), starGuns: total('starGuns'), high: total('high'),
      earlyPerMap: total('early') / sample.length,
      meanDistance: mean(nearest), medianDistance: nearest[Math.ceil(nearest.length / 2) - 1],
      p90Distance: nearest[Math.ceil(.9 * nearest.length) - 1],
      seed9: { ...seed9, nearest: mean(seed9.nearest) },
    });
  }
}

const lock = await acquireMachineLock('bench', { mode: 'shared' });
try {
  for (const size of [DEFAULT_LIVE_ZONE_SIZE, GAME_ZONE_SIZE]) compare(size);
} finally { lock.release(); }
