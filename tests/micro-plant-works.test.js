import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAIN_LIBRARY, withPlantWorks } from '../map/chain.ts';
import { buildRegion } from '../map/micro/region-types.ts';
import { hunterClearance, validatePortalReach } from '../map/micro/portals.ts';
import { circle, rect } from '../shared/shape.ts';
import { overlaps } from '../shared/shape-queries.ts';
import { brief, blockers, MASKS, SIZE } from './helpers/plant-fixtures.js';
import { cellsOf } from './helpers/cells.js';

// `plant`'s works layout (54.2, #1834), off by default: machines and closed lanes round a charging court.

const WORKS = { plantLayout: 'works', extraChargers: 1 };
// The commonest live plant: 36 x 18 cells, with gates on every side.
const LIVE = [cellsOf(36, 18), [
  { id: 'n1', axis: 'h', x: 8, y: 0, length: 2 }, { id: 'n2', axis: 'h', x: 26, y: 0, length: 2 },
  { id: 's1', axis: 'h', x: 8, y: 18, length: 2 }, { id: 's2', axis: 'h', x: 26, y: 18, length: 2 },
  { id: 'w', axis: 'v', x: 0, y: 8, length: 2 }, { id: 'e', axis: 'v', x: 36, y: 8, length: 2 }]];
const works = (seed, parameters = WORKS, [cells, portals] = LIVE) => buildRegion(brief('works', seed, cells, portals, parameters));
const labelled = (result, prefix) => result.elements.filter(element => element.label.startsWith(`works-${prefix}`));

test('a works joins every gate to its one charger by hunter-wide ways, whatever its seed closes', () => {
  for (const seed of [1, 2, 3, 4]) {
    const result = works(seed), [station, ...others] = result.coreElements;
    assert.deepEqual([station.kind, others.length], ['extra-charger', 0]);
    assert.ok(!blockers(result).some(shape => overlaps(circle(station.x, station.y, 1.5 * SIZE), shape)), `seed ${seed}: the charger has standing room`);
    assert.deepEqual(validatePortalReach({ ...result.brief, blockers: blockers(result) }, { search: 'thorough' }).errors, []);
    // Every gate's own ground reaches the station: walk a hunter on a half-cell grid from it.
    const solid = blockers(result), half = SIZE / 2, seen = new Set(), from = [Math.round(station.x / half), Math.round(station.y / half)], queue = [from];
    const free = ([x, y]) => x > 0 && y > 0 && x < 72 && y < 36 && !solid.some(shape => overlaps(circle(x * half, y * half, hunterClearance(SIZE) - 0.5), shape));
    seen.add(from.join());
    for (const [x, y] of queue) for (const next of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]])
      if (!seen.has(next.join()) && free(next)) { seen.add(next.join()); queue.push(next); }
    for (const p of LIVE[1]) {
      const [x, y] = p.axis === 'h' ? [2 * p.x + 2, p.y ? 34 : 2] : [p.x ? 70 : 2, 2 * p.y + 2];
      assert.ok(seen.has(`${x},${y}`), `seed ${seed}: gate ${p.id} reaches the station`);
    }
  }
});

test('a works closes lanes into dead ends, and keeps two roads and its court clear of loot', () => {
  for (const seed of [1, 2, 3, 4]) {
    const result = works(seed), station = result.coreElements[0];
    assert.equal(result.manifest.roads, 2, 'two ways to the station, to different gates');
    assert.ok(result.manifest.blind > 0 && result.manifest.deepest >= 4, `seed ${seed}: a wrong turn can end blind`);
    assert.ok(labelled(result, 'pipes').length > 0);
    for (const pipe of labelled(result, 'pipes')) for (const part of pipe.template.parts) assert.equal(part.kind, 'pipe', 'which pass sight and shots');
    assert.ok(result.loot.length <= 3, 'little loot');
    assert.ok(result.loot.filter(site => site.kind).length <= 1, 'at most one starred case');
    const court = rect(station.x - 1.5 * SIZE, station.y - 1.5 * SIZE, 3 * SIZE, 3 * SIZE);
    assert.ok(!result.loot.some(site => overlaps(circle(site.x, site.y, 1), court)));
    for (const barrel of labelled(result, 'explosive-barrel'))
      assert.ok(Math.hypot(barrel.x + SIZE / 2 - station.x, barrel.y + SIZE / 2 - station.y) > 160, 'no barrel blast reaches the station');
  }
  assert.deepEqual(works(3), works(3));
});

test('a works keeps the portal promise on every mask, and ground with no court is left open without a charger', () => {
  for (const [name, mask] of Object.entries(MASKS)) for (const seed of [1, 2]) {
    const result = works(seed, WORKS, mask);
    assert.deepEqual(validatePortalReach({ ...result.brief, blockers: blockers(result) }, { search: 'thorough' }).errors, [], `${name} ${seed}`);
  }
  const thin = works(1, WORKS, [cellsOf(9, 9), [{ id: 'w', axis: 'v', x: 0, y: 4, length: 2 }]]);
  assert.deepEqual([thin.elements.length, thin.coreElements.length], [0, 0]);
});

test('a stepped works fits a charging court between its two missing corners', () => {
  const steps = cellsOf(30, 24).filter(({ x, y }) => (y >= 6 || x < 18) && (y < 18 || x >= 18));
  const gates = [
    { id: 'west', x: 0, y: 10, axis: 'v', length: 3 },
    { id: 'east', x: 30, y: 10, axis: 'v', length: 3 },
  ];
  const result = works(4, { ...WORKS, districtLayout: 'irregular' }, [steps, gates]);
  assert.equal(result.coreElements[0]?.kind, 'extra-charger');
  assert.equal(result.manifest.roads, 2);
  assert.deepEqual(validatePortalReach({ ...result.brief, blockers: blockers(result) }, { search: 'thorough' }).errors, []);
});

test('a charging court in a wing keeps an escape road past the long machine', () => {
  // The narrow return of 12 × 6 seed 33, with every gate on the far side of the works.
  const cells = cellsOf(30, 24, (x, y) => (y >= 6 || x < 18) && (y < 18 || x >= 18) && (y < 21 || x < 24));
  const gates = [
    { id: 'south', x: 27, y: 21, axis: 'h', length: 3 },
    { id: 'inner', x: 12, y: 18, axis: 'h', length: 6 },
    { id: 'return', x: 18, y: 18, axis: 'v', length: 6 },
    { id: 'east', x: 30, y: 9, axis: 'v', length: 3 },
  ];
  const result = works(1, { ...WORKS, districtLayout: 'irregular' }, [cells, gates]);
  assert.equal(result.manifest.roads, 2);
  assert.equal(result.coreElements[0]?.kind, 'extra-charger');
});

test('a works two tiles wide still fits its court and charger, as does every length a lattice could fill exactly', () => {
  for (const [w, h] of [[12, 18], [12, 24], [18, 12], [17, 18], [22, 18]]) for (const seed of [1, 2, 3, 4]) {
    const gates = [{ id: 'n', axis: 'h', x: 2, y: 0, length: 2 }, { id: 's', axis: 'h', x: 2, y: h, length: 2 }];
    const result = works(seed, WORKS, [cellsOf(w, h), gates]);
    assert.deepEqual(result.coreElements.map(site => site.kind), ['extra-charger'], `${w} x ${h} seed ${seed}`);
  }
});

test('the works is asked for by name, and sites a charger only when asked', () => {
  assert.equal(works(1, { plantLayout: 'works' }).coreElements.length, 0);
  assert.throws(() => works(1, { plantLayout: 'maze' }), /plantLayout must be works/);
  assert.throws(() => works(1, { plantLayout: 'works', extraChargers: 2 }), /0 or 1 extraChargers/);
  assert.throws(() => works(1, { extraChargers: 1 }), /a machinery yard none/);
  // Bad parameters are refused where the region is too small to build, too.
  const small = [cellsOf(6, 6), [{ id: 'w', axis: 'v', x: 0, y: 2, length: 2 }]];
  assert.throws(() => works(1, { plantLayout: 'maze' }, small), /plantLayout must be works/);
  assert.throws(() => works(1, { plantLayout: 'works', extraChargers: 2 }, small), /0 or 1 extraChargers/);
  const library = withPlantWorks(CHAIN_LIBRARY);
  for (const [name, cls] of Object.entries(library.cellClasses)) {
    if (cls.regionType === 'plant') assert.deepEqual([cls.params.plantLayout, cls.params.extraChargers], ['works', 1], name);
    else assert.equal(cls, CHAIN_LIBRARY.cellClasses[name], `${name} is untouched`);
  }
  assert.ok(Object.values(CHAIN_LIBRARY.cellClasses).every(cls => cls.params?.extraChargers === undefined), 'the bundled library is untouched');
});
