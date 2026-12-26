import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAIN_LIBRARY, withDemolishedRuins } from '../map/chain.ts';
import { DEFAULT_CELL_SIZE as SIZE } from '../map/engines.ts';
import { regionExample } from '../map/micro/region-examples.ts';
import { buildRegion } from '../map/micro/region-types.ts';
import { buildRuins } from '../map/micro/strategies/ruins.ts';
import { elementShapes, shapesOverlap } from '../map/micro/geometry.ts';
import { validateFillConstraints } from '../map/micro/margins.ts';
import { validatePortalReach } from '../map/micro/portals.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { circle } from '../shared/shape.ts';
import { cellsOf } from './helpers/cells.js';
import { lootShape } from './helpers/loot-shape.js';
import { hunterGround } from './helpers/hunter-ground.js';
import { briefOf } from './helpers/region-masks.js';

// Ruins as demolished buildings (#1830, 54.1), behind `ruinsLayout: 'demolished'`.

const portal = (axis, x, y) => ({ id: `${axis}${x}-${y}`, axis, x, y, length: 3 });
/** The one live site, 30 x 24 with ten ways in, and a block's smaller lot. */
const SITES = {
  live: [cellsOf(30, 24), [portal('v', 0, 3), portal('v', 0, 15), portal('v', 30, 3), portal('v', 30, 15), ...[3, 13, 24].flatMap(x => [portal('h', x, 0), portal('h', x, 24)])]],
  lot: [cellsOf(14, 12), [portal('h', 5, 0), portal('v', 0, 4), portal('v', 14, 4)]],
};
const briefFor = (seed, [cells, portals], parameters = { ruinsLayout: 'demolished' }) => ({ ...briefOf('ruins')('ruins', seed, cells, portals, parameters), cellSize: SIZE });
const observed = (name, brief) => {
  const rooms = [], result = buildRuins(brief, ({ allocation }) => rooms.push(...allocation.spaces));
  return { name, brief, result, rooms, solid: result.elements.flatMap(e => elementShapes(e)) };
};
const cases = Object.entries(SITES).flatMap(([name, site]) => [1, 2, 3, 4, 5, 6].map(seed => observed(`${name} ${seed}`, briefFor(seed, site))));
const live = cases.filter(c => c.name.startsWith('live'));
const parts = result => result.elements.flatMap(e => e.template.parts);

test('ways in join, and a hunter gets into every room without a squeeze', () => {
  for (const { name, brief, result, rooms, solid } of cases) {
    assert.deepEqual(validateFillConstraints(brief, solid), [], name);
    assert.deepEqual(validatePortalReach({ ...brief, blockers: solid }, { search: 'thorough' }).errors, [], name);
    const ground = hunterGround({ brief }, solid);
    for (const { id, cells } of rooms) {
      let reached = 0;
      for (const cell of cells) ground.at(cell, (_, at) => { reached += at; });
      assert.ok(reached > 0, `${name}: ${id}`);
    }
    assert.equal(result.manifest.unreached, 0, name);
  }
});

test('containers and junk together never close a room to a hunter', () => {
  for (const { name, brief, result, rooms, solid } of cases) {
    const ground = hunterGround({ brief }, [...solid, ...result.loot.filter(l => l.kind).map(l => lootShape(l, 0))]);
    for (const { id, cells } of rooms) {
      let clear = 0, reached = 0;
      for (const cell of cells) ground.at(cell, (open, at) => { clear += open; reached += at; });
      assert.ok(reached > 0 && reached >= clear * 0.9, `${name}: ${id} has ${reached} of ${clear} clear points reached`);
    }
  }
});

test('a site mixes standing, half fallen and roofless buildings, with every kind of doorway', () => {
  const total = {};
  for (const { name, result: { manifest: m } } of live) {
    assert.ok(m.partial > 0 && m.standing + m.partial + m.shell === m.buildings, `${name}: ${JSON.stringify(m)}`);
    for (const key of ['standing', 'shell', 'doors', 'brokenDoors', 'emptyDoorways', 'squeezes', 'piles', 'junk']) total[key] = (total[key] ?? 0) + m[key];
  }
  for (const [key, count] of Object.entries(total)) assert.ok(count > 0, key);
  const roofs = live.flatMap(c => c.result.elements.flatMap(e => e.template.roofs ?? []));
  assert.ok(roofs.some(r => r.appearance?.torn) && roofs.some(r => !r.appearance?.torn), 'some roofs are torn and some whole');
});

test('a broken roof opens at its torn edge, and never covers a cell it lost', () => {
  for (const { name, result } of live) for (const { template: { w, h, roofs = [] } } of result.elements) for (const roof of roofs) for (const cell of roof.appearance?.torn ?? []) {
    // A lost cell past the room's own wall shows as a torn edge, but the wall still hides what is inside.
    if (cell.x < 0 || cell.y < 0 || cell.x >= w / SIZE || cell.y >= h / SIZE) continue;
    assert.ok(!roof.cells.some(c => c.x === cell.x && c.y === cell.y), `${name}: ${roof.id}`);
    assert.ok(roof.thresholds.some(c => c.x === cell.x && c.y === cell.y), `${name}: ${roof.id} opens at ${cell.x},${cell.y}`);
  }
});

/** Every crack a contestant squeezes through: a gap of 0.625 cells between two broken ends. */
const GAP = 0.625 * SIZE;
const cracksOf = result => result.elements.flatMap(({ x, y, template }) => {
  const torn = side => template.parts.filter(p => p.appearance?.torn?.includes(side)).map(p => p.shape), found = [];
  for (const a of torn('E')) for (const b of torn('W')) if (a.y === b.y && Math.abs(b.x - a.x - a.w - GAP) < 1e-6) found.push({ x: x + a.x + a.w + GAP / 2, y: y + a.y + a.h / 2, flat: true });
  for (const a of torn('S')) for (const b of torn('N')) if (a.x === b.x && Math.abs(b.y - a.y - a.h - GAP) < 1e-6) found.push({ x: x + a.x + a.w / 2, y: y + a.y + a.h + GAP / 2, flat: false });
  return found;
});

test('a cracked wall leaves a gap a contestant fits through and a hunter does not', () => {
  const { contestant, gladiator: hunter } = defaultContent().actorPhysics.geometry;
  assert.ok(2 * contestant.headRadius < GAP && GAP < 2 * hunter.bodyRadius);
  const cracks = cases.flatMap(c => cracksOf(c.result));
  assert.ok(cracks.length > cases.length / 2, `${cracks.length} cracks`);
});

test('a roof opens to someone at a crack in its wall, from the street or an unroofed room', () => {
  let checked = 0;
  for (const { name, result } of cases) {
    const at = (e, c) => `${c.x + e.x / SIZE},${c.y + e.y / SIZE}`;
    const roofs = result.elements.flatMap(e => (e.template.roofs ?? []).map(r => ({ cells: new Set(r.cells.map(c => at(e, c))), opens: new Set((r.thresholds ?? []).map(c => at(e, c))) })));
    for (const { x, y, flat } of cracksOf(result)) {
      const sides = [-0.6, 0.6].map(d => `${Math.floor(x / SIZE + (flat ? 0 : d))},${Math.floor(y / SIZE + (flat ? d : 0))}`);
      for (const [inner, outer] of [sides, [...sides].reverse()]) {
        const roof = roofs.find(r => r.cells.has(inner));
        if (!roof || roofs.some(r => r.cells.has(outer))) continue;
        assert.ok(roof.opens.has(outer), `${name}: the crack at ${x},${y}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 0, 'some cracks lead under a roof from outside it');
});

test('loot is in the rooms, mostly naked and low tier, and there is no furniture', () => {
  for (const { name, brief, result, rooms, solid } of cases) {
    const inside = new Set(rooms.flatMap(r => r.cells.map(c => `${c.x},${c.y}`)));
    for (const site of result.loot) {
      assert.ok(inside.has(`${Math.floor(site.x / SIZE)},${Math.floor(site.y / SIZE)}`), `${name}: ${site.id} is indoors`);
      assert.ok(!solid.some(s => shapesOverlap(s, circle(site.x, site.y, SIZE / 4))), `${name}: ${site.id} is clear`);
    }
    const plain = result.loot.filter(l => l.kind !== 'starred-case'), held = plain.filter(l => l.kind);
    assert.ok(result.loot.length - plain.length <= 1 && held.length <= 2, name);
    assert.ok(plain.every(l => l.table === 'starter' || l.table === 'common'), name);
    if (brief.cells.length > 700) assert.ok(plain.filter(l => l.table === 'common').length > held.length, name);
    assert.ok(!parts(result).some(p => p.appearance?.furniture), name);
  }
});

test('the yard above a cutout stays open to both ways in (seed 4222)', () => {
  const brief = { ...regionExample({ type: 'ruins', shape: 'hole', seed: 4222 }), cellSize: SIZE, parameters: { ruinsLayout: 'demolished' } };
  const { result, solid } = observed('hole', brief), ground = hunterGround({ brief }, solid);
  assert.ok(result.manifest.buildings > 0, 'not the shells it falls back to');
  assert.deepEqual(validatePortalReach({ ...brief, blockers: solid }, { search: 'thorough' }).errors, []);
  let reached = 0;
  ground.at({ x: 12, y: 1 }, (_, at) => { reached += at; });
  assert.ok(reached > 0);
});

test('a ruin and its shells mark their piles as fallen building, and keep the seam mark', () => {
  for (const ruinsLayout of ['demolished', 'shells']) {
    const low = [1, 2, 3, 4].flatMap(seed => buildRegion(briefFor(seed, SITES.live, { ruinsLayout, rubbleSkins: 'mixed' })).elements.flatMap(e => e.template.parts).filter(p => p.kind === 'low-rubble' && !p.appearance?.salvage));
    assert.ok(low.length, ruinsLayout);
    assert.ok(low.every(p => p.appearance.rubble === 'fallen' && !!p.appearance.masonry === (ruinsLayout === 'demolished')), ruinsLayout);
  }
});

test('demolished buildings are off by default, checked by name, and given to ruins and the ruin lots of blocks', () => {
  const plain = buildRegion(briefFor(1, SITES.live, {}));
  assert.equal(plain.manifest.buildings, undefined);
  assert.deepEqual(buildRegion(briefFor(1, SITES.live, { ruinsLayout: 'shells' })).elements, plain.elements);
  assert.throws(() => buildRegion(briefFor(1, SITES.live, { ruinsLayout: 'maze' })), /ruinsLayout must be shells or demolished/);
  for (const [name, cls] of Object.entries(withDemolishedRuins(CHAIN_LIBRARY).cellClasses)) {
    if (cls.regionType === 'ruins' || cls.regionType === 'block') assert.equal(cls.params.ruinsLayout, 'demolished', name);
    else assert.equal(cls, CHAIN_LIBRARY.cellClasses[name], name);
  }
  const narrow = [cellsOf(9, 9), [portal('h', 3, 0), portal('h', 3, 9)]];
  assert.equal(buildRegion(briefFor(1, narrow)).manifest.buildings, undefined, 'ground too narrow for a building keeps the shells');
});
