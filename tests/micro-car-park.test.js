import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAIN_LIBRARY, validateLibrary, withCarPark, withFullVehicles } from '../map/chain.ts';
import { buildRegion } from '../map/micro/region-types.ts';
import { capsule, elementShapes, shapesOverlap } from '../map/micro/geometry.ts';
import { validateFillConstraints } from '../map/micro/margins.ts';
import { hunterClearance, validatePortalReach } from '../map/micro/portals.ts';
import { bounds, circle, fieldsOf, rect, transform } from '../shared/shape.ts';
import { briefOf, MASKS } from './helpers/region-masks.js';
import { DEFAULT_CELL_SIZE as SIZE } from '../map/engines.ts';
import { cellsOf } from './helpers/cells.js';
import { openArea } from './helpers/arena.js';
import { createGame, disposePhysics, setInput, stateOf, step } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';
import { trunkContainers } from '../shared/simulation/containers.ts';

// The hall as a covered car park (#1831, 54.1), behind `hallLayout: 'car-park'`.

/** At the live map's scale, since whether a hunter fits past a car depends on it. */
const sized = brief => ({ ...brief, cellSize: SIZE });
const PARK = { hallLayout: 'car-park' };
const build = (seed, [cells, portals], parameters = PARK) => buildRegion(sized(briefOf('hall')('hall', seed, cells, portals, parameters)));
const portal = (axis, x, y) => ({ id: `${axis}${x}-${y}`, axis, x, y, length: 3 });
/** The two live hall shapes with the car park's four doors: a full 36 x 30 box, and the same box less a corner. */
const FULL = [cellsOf(36, 30), [portal('v', 0, 3), portal('h', 21, 0), portal('v', 36, 27), portal('h', 15, 30)]];
const NOTCHED = [cellsOf(36, 30).filter(c => c.x < 18 || c.y < 12), [portal('v', 36, 3), portal('h', 15, 0), portal('v', 0, 27), portal('h', 9, 30)]];
const named = (result, prefix) => result.elements.filter(e => e.label.startsWith(prefix));
const solids = result => result.elements.flatMap(e => elementShapes(e));
const cases = [['full', FULL], ['notched', NOTCHED], ['field', MASKS.field]].flatMap(([name, mask]) => [1, 2, 3].map(seed => ({ name: `${name} ${seed}`, mask, seed, result: build(seed, mask) })));

const marksOf = result => named(result, 'hall-lot').flatMap(e => e.template.appearance.commercial.map(m => ({ ...m, bounds: { ...m.bounds, x: m.bounds.x + e.x, y: m.bounds.y + e.y } })));
const shrunk = b => rect(b.x + 1, b.y + 1, b.w - 2, b.h - 2);

test('a hunter reaches every way in and gets round every parked vehicle, except between it and a pillar at its corner', () => {
  const r = hunterClearance(SIZE);
  for (const { name, result } of cases) {
    const solid = solids(result), cars = named(result, 'hall-car-'), pillars = named(result, 'hall-pillar-').flatMap(e => elementShapes(e));
    assert.deepEqual(validateFillConstraints(result.brief, solid), [], name);
    assert.deepEqual(validatePortalReach({ ...result.brief, blockers: solid }).errors, [], name);
    for (const car of cars) {
      const b = bounds(elementShapes(car)[0]);
      const ring = [[b.x - r, b.y - r], [b.x + b.w + r, b.y - r], [b.x + b.w + r, b.y + b.h + r], [b.x - r, b.y + b.h + r]].map(([x, y]) => ({ x, y }));
      const met = new Set();
      for (const [i, from] of ring.entries()) for (const lane of capsule(from, ring[(i + 1) % 4], r - 0.5)) for (const s of solid) if (shapesOverlap(s, lane)) met.add(s);
      for (const s of met) {
        assert.ok(pillars.some(p => shapesOverlap(p, s)), `${name}: ${car.label} is hemmed in by ${JSON.stringify(bounds(s))}`);
        // The space on the pillar's other side is empty, so the way round is past it.
        const p = bounds(s), upright = b.h > b.w, over = upright ? { x: 2 * (p.x + p.w / 2) - b.x - b.w, y: b.y, w: b.w, h: b.h } : { x: b.x, y: 2 * (p.y + p.h / 2) - b.y - b.h, w: b.w, h: b.h };
        assert.ok(!cars.some(c => shapesOverlap(elementShapes(c)[0], shrunk(over))), `${name}: ${car.label}`);
      }
    }
  }
});

test('one drive doubles back through the lot and stays clear, with marked spaces three cells wide along it', () => {
  for (const { name, result } of cases) {
    const { spaces, vehicles, turns } = result.manifest, marks = marksOf(result), runs = marks.filter(m => m.kind === 'parking-stripes');
    if (!name.startsWith('field')) assert.ok(turns >= 2, `${name}: ${turns}`);
    assert.ok(vehicles < spaces && vehicles >= spaces / 4, `${name}: ${vehicles} in ${spaces}`);
    for (const m of marks.filter(m => m.kind === 'lane-arrows')) assert.ok(!solids(result).some(s => shapesOverlap(s, rect(m.bounds.x, m.bounds.y, m.bounds.w, m.bounds.h))), name);
    assert.equal(runs.reduce((n, m) => n + m.count, 0), spaces);
    for (const m of runs) assert.equal((m.head === 'N' || m.head === 'S' ? m.bounds.w : m.bounds.h) / m.count, 3 * SIZE);
    const within = (b, a) => b.x >= a.x - 1 && b.y >= a.y - 1 && b.x + b.w <= a.x + a.w + 1 && b.y + b.h <= a.y + a.h + 1;
    for (const car of named(result, 'hall-car-')) assert.ok(runs.some(m => within(bounds(elementShapes(car)[0]), m.bounds)), `${name}: ${car.label}`);
  }
});

test('pillars are slim and stand on the line between two spaces, at one end of it', () => {
  for (const { name, result } of cases) {
    const runs = marksOf(result).filter(m => m.kind === 'parking-stripes'), pillars = named(result, 'hall-pillar-').map(e => bounds(elementShapes(e)[0]));
    assert.ok(pillars.length >= 1, name);
    for (const p of pillars) {
      assert.deepEqual([p.w, p.h], [SIZE / 2, SIZE / 2]);
      const x = p.x + p.w / 2, y = p.y + p.h / 2;
      assert.ok(runs.some(({ bounds: b, head }) => {
        const [along, across, long, deep] = head === 'N' || head === 'S' ? [x - b.x, y - b.y, b.w, b.h] : [y - b.y, x - b.x, b.h, b.w];
        return along > 0 && along < long && along % (3 * SIZE) === 0 && Math.min(Math.abs(across), Math.abs(across - deep)) <= SIZE / 4;
      }), `${name}: ${JSON.stringify(p)}`);
    }
  }
});

test('loot is sparse: a searchable trunk or two, and a starred case in an empty space clear of everything', () => {
  for (const { name, result } of cases) {
    const stars = result.loot.filter(l => l.kind === 'starred-case'), solid = solids(result);
    assert.ok(stars.length >= 1 && stars.length <= 2 && result.loot.length <= 4, `${name}: ${JSON.stringify(result.loot)}`);
    for (const star of stars) {
      assert.deepEqual([...star.labels].sort(), ['tool', 'weapon']);
      assert.ok(!solid.some(s => shapesOverlap(s, circle(star.x, star.y, SIZE))), `${name}: the case stands clear`);
    }
    // Only a shut boot is worth searching, and a shut boot always is.
    for (const { template: { parts: [part] } } of named(result, 'hall-car-')) assert.equal(part.interaction?.table, part.appearance.carEmptied ? undefined : 'general');
  }
});

test('in a match, opening a trunk drops its loot on clear ground behind the car', async t => {
  const result = build(1, FULL), solid = solids(result);
  const obstacles = result.elements.flatMap(e => e.template.parts.filter(p => p.part === 'obstacle').map((p, i) => ({ ...fieldsOf(transform(p.shape, e.x, e.y)), id: `${e.label}:${i}`, kind: p.kind, ...(p.interaction ? { interaction: p.interaction } : {}) })));
  const containers = trunkContainers(obstacles);
  assert.equal(containers.length, result.manifest.trunks);
  const width = 36 * SIZE, height = 30 * SIZE, behind = c => ({ x: c.x + 40 * c.normal.x, y: c.y + 40 * c.normal.y });
  const content = { ...structuredClone(contentById('content-7')), roster: { contestants: containers.map((_, i) => `C${i}`), gladiators: [] }, discovery: false };
  const s = await createGame(17, { width, height, playableArea: openArea(width, height, 100), obstacles, gates: [], hazards: [], spawns: containers.map(behind), stations: [], chargers: [],
    sensors: [], items: [], traps: [], buildings: [], exit: { x: 60, y: 60 }, entry: { x: 60, y: 60 }, gaps: [], containers }, content);
  t.after(() => disposePhysics(s));
  // The first input starts the match, so nobody may be a bot by then.
  for (const p of s.players) Object.assign(p, { bot: false, input: {} });
  for (const p of s.players) {
    const id = containers.findIndex(c => Math.hypot(c.x - p.x, c.y - p.y) < 45);
    setInput(s, p.id, { seq: 1, interact: true, target: { kind: 'container', id } });
  }
  step(s);
  const { items, containers: opened } = stateOf(s);
  assert.deepEqual(opened, containers.map(() => ({ opened: true })));
  assert.equal(items.length, containers.length, 'every trunk gave one item');
  for (const { x, y } of items) {
    assert.ok(containers.some(c => Math.hypot(c.x - x, c.y - y) < 40), 'it lies by its trunk');
    assert.ok(!solid.some(o => shapesOverlap(o, circle(x, y, 6))), 'and outside the car');
  }
});

test('it is all indoors: one roof over every cell, opening from every way in, and walls along the rest', () => {
  for (const { name, result } of cases) {
    const [roof, ...others] = result.elements.flatMap(e => (e.template.roofs ?? []).map(r => ({ ...r, x: e.x / SIZE, y: e.y / SIZE })));
    assert.deepEqual(others, [], name);
    const on = cells => new Set(cells.map(c => `${c.x + roof.x},${c.y + roof.y}`)), covered = on(roof.cells), opens = on(roof.thresholds), owned = new Set(result.brief.cells.map(c => `${c.x},${c.y}`));
    assert.deepEqual([...covered].sort(), [...owned].sort(), name);
    for (const { axis, x, y, length } of result.brief.portals) for (let i = 0; i < length; i++) {
      const sides = axis === 'h' ? [[x + i, y], [x + i, y - 1]] : [[x, y + i], [x - 1, y + i]];
      assert.ok(sides.some(c => opens.has(c.join(','))), `${name}: a door`);
    }
    // A wall may stop a cell short of a door. Nothing else is open.
    assert.ok(opens.size <= result.brief.portals.reduce((n, p) => n + p.length + 2, 0), `${name}: ${opens.size} open cells`);
  }
});

test('ground too small for a row and its lane becomes cover', () => {
  for (const [w, h] of [[8, 30], [11, 11]]) {
    const cells = cellsOf(w, h), portals = [portal('h', 2, 0), portal('h', 2, h)];
    const result = build(1, [cells, portals]), cover = buildRegion(sized(briefOf('cover')('hall', 1, cells, portals, PARK)));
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

test('a car park hall opens on four doors, one each way, and changes no other set piece', () => {
  const library = withCarPark(CHAIN_LIBRARY);
  assert.deepEqual(validateLibrary(library), { valid: true, errors: [] });
  const tiles = new Map(library.tiles.map(t => [t.id, t])), sets = new Map(library.tileSets.map(set => [set.id, set.members]));
  let halls = 0;
  for (const [i, piece] of library.setPieces.entries()) {
    if (piece.primaryRegionClass !== 'hall') { assert.equal(piece, CHAIN_LIBRARY.setPieces[i], piece.id); continue; }
    halls++;
    const doors = piece.tiles.flatMap(slot => sets.get(slot.tileSetId).flatMap(id => id.startsWith(`${piece.id}-park-`)
      ? Object.entries(tiles.get(id).segments).filter(([, s]) => s.passability === 'passable').map(([key]) => key.split(',')[0]) : []));
    assert.deepEqual(doors.sort(), ['h:0', 'h:6', 'v:0', 'v:6'].flatMap(side => [side, side, side]), piece.id);
  }
  assert.equal(halls, 2);
});
