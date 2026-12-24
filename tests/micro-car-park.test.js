import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAIN_LIBRARY, withCarPark, withFullVehicles } from '../map/chain.ts';
import { buildRegion } from '../map/micro/region-types.ts';
import { capsule, elementShapes, shapesOverlap } from '../map/micro/geometry.ts';
import { validateFillConstraints } from '../map/micro/margins.ts';
import { hunterClearance, validatePortalReach } from '../map/micro/portals.ts';
import { bounds, circle, rect } from '../shared/shape.ts';
import { briefOf, MASKS, SIZE } from './helpers/region-masks.js';
import { cellsOf } from './helpers/cells.js';

// The hall as a partly covered car park (#1831, 54.1), behind `hallLayout: 'car-park'`.

const PARK = { hallLayout: 'car-park' };
const build = (seed, [cells, portals], parameters = PARK) => buildRegion(briefOf('hall')('hall', seed, cells, portals, parameters));
const portal = (axis, x, y) => ({ id: `${axis}${x}-${y}`, axis, x, y, length: 3 });
/** The two live hall shapes: a full 36 x 30 box, and the same box less a corner. */
const FULL = [cellsOf(36, 30), [...[3, 15, 27].flatMap(x => [portal('h', x, 0), portal('h', x, 30)]), ...[3, 15, 27].flatMap(y => [portal('v', 0, y), portal('v', 36, y)])]];
const NOTCHED = [cellsOf(36, 30).filter(c => c.x < 18 || c.y < 12), [portal('h', 3, 0), portal('h', 27, 0), portal('v', 0, 3), portal('v', 0, 27), portal('v', 36, 3), portal('h', 15, 30)]];
/** The full lot with its neighbours' walls asked for along every edge between the ways in. */
const WALLED = { ...briefOf('hall')('hall', 3, ...FULL, PARK), hints: ['h', 'v'].flatMap(axis => [0, axis === 'h' ? 30 : 36].flatMap(line =>
  [[0, 3], [6, 9], [18, 9], ...(axis === 'h' ? [[30, 6]] : [])].map(([at, length]) => ({ axis, x: axis === 'h' ? at : line, y: axis === 'h' ? line : at, length, kind: 'wall' })))) };
const named = (result, prefix) => result.elements.filter(e => e.label.startsWith(prefix));
const solids = result => result.elements.flatMap(e => elementShapes(e));
const cases = [['full', FULL], ['notched', NOTCHED], ['field', MASKS.field]].flatMap(([name, mask]) => [1, 2, 3].map(seed => ({ name: `${name} ${seed}`, mask, seed, result: build(seed, mask) })));

test('a hunter reaches every way in and can walk right round every parked vehicle, walls and all', () => {
  const r = hunterClearance(SIZE), walls = buildRegion(WALLED);
  assert.ok(walls.manifest.hintWalls > 0);
  for (const { name, result } of [...cases, { name: 'walled', result: walls }]) {
    const solid = solids(result), cars = named(result, 'hall-car-');
    assert.deepEqual(validateFillConstraints(result.brief, solid), [], name);
    assert.deepEqual(validatePortalReach({ ...result.brief, blockers: solid }).errors, [], name);
    assert.ok(cars.length > 0, name);
    for (const car of cars) {
      const b = bounds(elementShapes(car)[0]);
      const ring = [[b.x - r, b.y - r], [b.x + b.w + r, b.y - r], [b.x + b.w + r, b.y + b.h + r], [b.x - r, b.y + b.h + r]].map(([x, y]) => ({ x, y }));
      for (const [i, from] of ring.entries()) for (const lane of capsule(from, ring[(i + 1) % 4], r - 0.5))
        assert.deepEqual(solid.filter(s => shapesOverlap(s, lane)).map(bounds), [], `${name}: ${car.label}`);
    }
  }
});

test('vehicles stand in marked spaces three cells wide, some empty, and pillars stand between the spaces', () => {
  for (const { name, result } of cases) {
    const { spaces, vehicles, pillars, trunks } = result.manifest;
    assert.ok(vehicles < spaces && vehicles >= spaces / 4, `${name}: ${vehicles} in ${spaces}`);
    assert.ok(pillars >= 2 && trunks >= 1 && trunks < vehicles, `${name}: ${JSON.stringify(result.manifest)}`);
    const marks = named(result, 'hall-lot-').flatMap(e => e.template.appearance.commercial.map(m => ({ ...m, bounds: { ...m.bounds, x: m.bounds.x + e.x, y: m.bounds.y + e.y } })));
    const runs = marks.filter(m => m.kind === 'parking-stripes');
    assert.equal(runs.reduce((n, m) => n + m.count, 0), spaces);
    for (const m of runs) assert.equal((m.head === 'N' || m.head === 'S' ? m.bounds.w : m.bounds.h) / m.count, 3 * SIZE);
    const within = (b, a) => b.x >= a.x - 1 && b.y >= a.y - 1 && b.x + b.w <= a.x + a.w + 1 && b.y + b.h <= a.y + a.h + 1;
    for (const car of named(result, 'hall-car-')) assert.ok(runs.some(m => within(bounds(elementShapes(car)[0]), m.bounds)), `${name}: ${car.label}`);
    for (const pillar of named(result, 'hall-pillar-').flatMap(e => elementShapes(e))) assert.ok(!runs.some(m => shapesOverlap(pillar, rect(m.bounds.x + 1, m.bounds.y + 1, m.bounds.w - 2, m.bounds.h - 2))), name);
  }
});

test('loot is sparse: a searchable trunk or two, and a starred case in an empty space clear of everything', () => {
  for (const { name, result } of cases) {
    const stars = result.loot.filter(l => l.kind === 'starred-case');
    assert.ok(stars.length >= 1 && stars.length <= 2 && result.loot.length <= 4, `${name}: ${JSON.stringify(result.loot)}`);
    for (const star of stars) {
      assert.deepEqual([...star.labels].sort(), ['tool', 'weapon']);
      assert.ok(!solids(result).some(s => shapesOverlap(s, circle(star.x, star.y, SIZE))), `${name}: the case stands clear`);
    }
    // Only a shut boot is worth searching, and a shut boot always is.
    for (const { template: { parts: [part] } } of named(result, 'hall-car-')) assert.equal(part.interaction?.table, part.appearance.carEmptied ? undefined : 'general');
  }
});

test('the roof is partial: separate pieces, each on a pillar, and none over a lane', () => {
  for (const { name, result } of cases) {
    const roofs = named(result, 'hall-roof-'), lanes = named(result, 'hall-lot-').flatMap(e => e.template.appearance.commercial.filter(m => m.kind === 'lane-arrows')
      .map(m => rect(m.bounds.x + e.x, m.bounds.y + e.y, m.bounds.w, m.bounds.h)));
    assert.ok(roofs.length >= 1, name);
    const pillars = named(result, 'hall-pillar-').flatMap(e => elementShapes(e)), boxes = roofs.map(e => rect(e.x, e.y, e.template.w, e.template.h));
    for (const [i, box] of boxes.entries()) {
      assert.ok(pillars.some(p => shapesOverlap(p, box)), `${name}: a roof rests on a pillar`);
      assert.ok(![...lanes, ...boxes.slice(0, i)].some(o => shapesOverlap(o, rect(box.x + 1, box.y + 1, box.w - 2, box.h - 2))), name);
    }
    assert.equal(new Set(roofs.flatMap(e => e.template.roofs.map(r => r.groupId ?? e.label))).size, roofs.length, 'each opens alone');
  }
});

test('ground too small for a row and its lane becomes cover', () => {
  for (const [w, h] of [[8, 30], [11, 11]]) {
    const cells = cellsOf(w, h), portals = [portal('h', 2, 0), portal('h', 2, h)];
    const result = build(1, [cells, portals]), cover = buildRegion(briefOf('cover')('hall', 1, cells, portals, PARK));
    assert.equal(named(result, 'hall-').length, 0);
    assert.deepEqual(result.elements, cover.elements);
    assert.deepEqual(validatePortalReach({ ...result.brief, blockers: solids(result) }).errors, []);
  }
});

test('the car park and full-size junkyard vehicles are off by default and checked by name', () => {
  assert.deepEqual(build(1, MASKS.field, { hallLayout: 'pillars' }).elements, build(1, MASKS.field, {}).elements);
  assert.throws(() => build(1, MASKS.field, { hallLayout: 'maze' }), /hallLayout must be pillars or car-park/);
  for (const [library, type, key, value] of [[withCarPark(CHAIN_LIBRARY), 'hall', 'hallLayout', 'car-park'], [withFullVehicles(CHAIN_LIBRARY), 'junkyard', 'vehicles', 'full']])
    for (const [name, cls] of Object.entries(library.cellClasses)) {
      if (cls.regionType === type) assert.equal(cls.params[key], value, name);
      else assert.equal(cls, CHAIN_LIBRARY.cellClasses[name], name);
    }
});
