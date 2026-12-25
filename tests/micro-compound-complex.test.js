import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAIN_LIBRARY, withCompoundComplex } from '../map/chain.ts';
import { DEFAULT_CELL_SIZE as SIZE } from '../map/engines.ts';
import { buildRegion } from '../map/micro/region-types.ts';
import { buildCompound } from '../map/micro/strategies/compound.ts';
import { elementShapes, shapesOverlap } from '../map/micro/geometry.ts';
import { validateFillConstraints } from '../map/micro/margins.ts';
import { hunterClearance, validatePortalReach } from '../map/micro/portals.ts';
import { frontSide } from '../map/micro/placeables/furniture.ts';
import { bounds, circle } from '../shared/shape.ts';
import { briefOf } from './helpers/region-masks.js';
import { cellsOf } from './helpers/cells.js';

// The compound as a complex of large buildings (#1835, 54.2), behind `compoundLayout: 'complex'`.

const COMPLEX = { compoundLayout: 'complex' };
/** At the live map's scale, since whether a hunter fits past furniture depends on it. */
const briefFor = (seed, [cells, portals], parameters = COMPLEX) => ({ ...briefOf('compound')('compound', seed, cells, portals, parameters), cellSize: SIZE });
const build = (seed, mask, parameters) => buildRegion(briefFor(seed, mask, parameters));
const portal = (axis, x, y) => ({ id: `${axis}${x}-${y}`, axis, x, y, length: 3 });
/** The live shapes: the common 48 x 24 box, the 36 x 36 base and an L. */
const SITES = {
  barracks: [cellsOf(48, 24), [portal('v', 0, 3), portal('h', 27, 0), portal('v', 48, 15), portal('h', 9, 24)]],
  base: [cellsOf(36, 36), [portal('v', 0, 21), portal('h', 9, 0), portal('v', 36, 9), portal('h', 27, 36)]],
  ell: [cellsOf(60, 48).filter(c => c.x < 36 || c.y < 24), [portal('v', 0, 27), portal('h', 45, 0), portal('v', 60, 9), portal('h', 15, 48)]],
};
const buildAll = (sites, seeds) => Object.entries(sites).flatMap(([name, mask]) => seeds.map(seed => {
  let plan;
  const result = buildCompound(briefFor(seed, mask), seen => { plan = seen; });
  return { name: `${name} ${seed}`, result, spaces: plan.allocation.spaces, solid: result.elements.flatMap(e => elementShapes(e)) };
}));
/** Barracks 13 once opened a court to the street, and 12 closes a yard between its buildings. */
const cases = [...buildAll(SITES, [1, 2, 3]), ...buildAll({ barracks: SITES.barracks }, [12, 13])];
/** From the smallest ground a complex takes, 12 x 12 inside two clear cells, up to where it can first split in two. */
const small = buildAll(Object.fromEntries([[16, 16], [20, 20], [24, 24], [34, 24]].map(([w, h]) => [`${w} x ${h}`,
  [cellsOf(w, h), [portal('h', 6, 0), portal('h', w - 9, h), portal('v', 0, h - 9), portal('v', w, 6)]]])), [1, 2, 3, 4, 5, 6]);
const spaceAt = (spaces, x, y) => spaces.find(s => s.cells.some(c => c.x === Math.floor(x / SIZE) && c.y === Math.floor(y / SIZE)))?.id;

/** Points an eighth of a cell apart where a hunter's body stands clear, and those it reaches from the first portal. */
function hunterGround(result, solid) {
  const Q = 8, step = SIZE / Q, r = hunterClearance(SIZE), cells = result.brief.cells;
  const w = (Math.max(...cells.map(c => c.x)) + 1) * Q + 1, h = (Math.max(...cells.map(c => c.y)) + 1) * Q + 1, open = new Uint8Array(w * h);
  for (const c of cells) for (let j = 0; j <= Q; j++) for (let i = 0; i <= Q; i++) open[(c.y * Q + j) * w + c.x * Q + i] = 1;
  for (const s of solid) {
    const b = bounds(s);
    for (let j = Math.max(0, Math.floor((b.y - r) / step)); j <= Math.min(h - 1, Math.ceil((b.y + b.h + r) / step)); j++)
      for (let i = Math.max(0, Math.floor((b.x - r) / step)); i <= Math.min(w - 1, Math.ceil((b.x + b.w + r) / step)); i++)
        if (open[j * w + i] && shapesOverlap(s, circle(i * step, j * step, r))) open[j * w + i] = 0;
  }
  const door = result.brief.portals.find(p => p.axis === 'h' && p.y === 0), queue = [Math.round((door.x + door.length / 2) * Q)], reached = new Uint8Array(w * h);
  assert.ok(open[queue[0]], 'the flood starts on open ground');
  reached[queue[0]] = 1;
  for (let n = 0; n < queue.length; n++) for (const d of [1, -1, w, -w]) {
    const k = queue[n] + d;
    if (open[k] && !reached[k]) { reached[k] = 1; queue.push(k); }
  }
  return { at: (cell, inside) => {
    for (let j = 1; j < Q; j++) for (let i = 1; i < Q; i++) { const k = (cell.y * Q + j) * w + cell.x * Q + i; inside(open[k], reached[k]); }
  } };
}

/** The ground outside the buildings, in connected stretches: the street, then each court or closed yard. */
function openGround(result, spaces) {
  const built = new Set(spaces.flatMap(s => s.cells.map(c => `${c.x},${c.y}`))), left = new Map(result.brief.cells.map(c => [`${c.x},${c.y}`, c]).filter(([key]) => !built.has(key)));
  const stretches = [];
  for (const [key, start] of left) {
    left.delete(key);
    const stretch = [start];
    for (const { x, y } of stretch) for (const next of [`${x + 1},${y}`, `${x - 1},${y}`, `${x},${y + 1}`, `${x},${y - 1}`]) if (left.has(next)) { stretch.push(left.get(next)); left.delete(next); }
    stretches.push(stretch);
  }
  return stretches;
}

test('every way in is reachable, and a hunter walks all the clear floor of every room and hallway', () => {
  for (const { name, result, spaces, solid } of [...cases, ...small]) {
    assert.deepEqual(validateFillConstraints(result.brief, solid), [], name);
    assert.deepEqual(validatePortalReach({ ...result.brief, blockers: solid }).errors, [], name);
    const ground = hunterGround(result, solid);
    for (const yard of openGround(result, spaces)) {
      let reached = 0;
      for (const cell of yard) ground.at(cell, (_, at) => { reached += at; });
      assert.ok(reached > 0, `${name}: no way into ${yard.length} cells of open ground`);
    }
    for (const space of spaces) {
      let clear = 0, missed = 0;
      for (const cell of space.cells) ground.at(cell, (open, reached) => { clear += open; missed += open && !reached; });
      assert.ok(clear > 0 && missed === 0, `${name}: ${space.id} has ${clear} clear points and ${missed} cut off`);
    }
  }
});

test('buildings are large and joined inside, with few ways in', () => {
  for (const { name, result: { manifest: m, brief } } of cases) {
    assert.equal(m.sealed, 0, name);
    assert.equal(m.compoundGates, name.startsWith('ell') ? 4 : 3, name);
    assert.ok(m.rooms >= 8 && m.halls >= 2, `${name}: ${JSON.stringify(m)}`);
    assert.ok(m.largestRoom >= 30, `${name}: ${JSON.stringify(m)}`);
    assert.ok(m.parts <= 2 && m.outside >= brief.cells.length / 200, `${name}: ${JSON.stringify(m)}`);
  }
  const counts = new Set(cases.map(c => c.result.manifest.buildings));
  assert.ok(counts.size > 1, 'some sites hold one structure and some several');
});

test('courts stay closed: from the street, only an opening in a building leads into one', () => {
  for (const { name, result, spaces } of [...cases, ...small]) {
    const sizes = openGround(result, spaces).map(stretch => stretch.length);
    assert.equal(sizes.length - 1, result.manifest.courts, `${name}: ${sizes}`);
  }
});

test('small ground holds a sound complex: no sliver rooms or hallways, every room open, and a cache', () => {
  for (const { name, result, spaces } of small) {
    assert.ok(result.manifest.buildings >= 1, `${name}: a complex, not the ring`);
    assert.equal(result.manifest.sealed, 0, name);
    for (const { id, cells } of spaces) {
      const spans = ['x', 'y'].map(axis => Math.max(...cells.map(c => c[axis])) - Math.min(...cells.map(c => c[axis])) + 1);
      assert.ok(Math.min(...spans) >= 3, `${name}: ${id} is ${spans}`);
    }
    const kinds = result.loot.map(site => site.kind);
    assert.equal(kinds.filter(kind => kind === 'starred-case').length, 1, name);
    assert.ok(kinds.includes('gun-case'), name);
  }
});

test('loot is indoors: one small cache, and the rest spread a find or two to a room', () => {
  for (const { name, result, spaces, solid } of cases) {
    const held = new Map();
    for (const site of result.loot) {
      const id = spaceAt(spaces, site.x, site.y);
      assert.match(id ?? 'outdoors', /^room-/, `${name}: ${site.id}`);
      held.set(id, [...held.get(id) ?? [], site.kind]);
      assert.ok(!solid.some(s => shapesOverlap(s, circle(site.x, site.y, SIZE / 4))), `${name}: ${site.id} is clear of the furniture`);
    }
    const [cache, ...others] = [...held.values()].sort((a, b) => b.includes('starred-case') - a.includes('starred-case'));
    assert.ok(cache.includes('starred-case') && cache.includes('gun-case') && cache.length <= 4, `${name}: ${cache}`);
    assert.ok(others.every(kinds => !kinds.includes('starred-case') && kinds.length <= 2), name);
    assert.ok(held.size >= Math.min(result.manifest.rooms, result.loot.length - cache.length) / 2, `${name}: ${held.size} rooms`);
  }
});

test('few rooms hold neither furniture nor loot', () => {
  for (const { name, result, spaces } of cases) {
    const used = new Set([...result.loot.map(site => spaceAt(spaces, site.x, site.y)),
      ...result.elements.filter(e => /^compound-(beds|lockers|desks|tables|shelves)-/.test(e.label)).map(e => spaceAt(spaces, e.x + e.template.w / 2, e.y + e.template.h / 2))]);
    const rooms = spaces.filter(s => s.id.startsWith('room-')), bare = rooms.filter(s => !used.has(s.id));
    assert.ok(bare.length <= rooms.length / 4, `${name}: ${bare.length} of ${rooms.length}`);
  }
});

test('furniture faces the room: beds and lockers from their wall, and every desk with room for its chair', () => {
  const seen = new Set();
  for (const { name, result } of cases) {
    const parts = result.elements.flatMap(e => e.template.parts.filter(p => p.part === 'obstacle').map(p => ({ ...p, box: { ...p.shape, x: e.x + p.shape.x, y: e.y + p.shape.y } })));
    const walls = parts.filter(p => p.kind === 'building').map(p => p.box);
    for (const { box: b, turn = 0, appearance } of parts.filter(p => p.appearance?.furniture)) {
      const { piece } = appearance.furniture, side = 'ESWN'.indexOf(frontSide(piece, turn));
      seen.add(piece);
      // Half a cell of floor past its front.
      const reach = SIZE / 2, front = [{ x: b.x + b.w, y: b.y, w: reach, h: b.h }, { x: b.x, y: b.y + b.h, w: b.w, h: reach },
        { x: b.x - reach, y: b.y, w: reach, h: b.h }, { x: b.x, y: b.y - reach, w: b.w, h: reach }][side];
      assert.ok(!walls.some(o => o.x < front.x + front.w && front.x < o.x + o.w && o.y < front.y + front.h && front.y < o.y + o.h), `${name}: a ${piece} at ${b.x},${b.y} faces a wall`);
    }
  }
  assert.deepEqual([...seen].sort(), ['bed', 'desk', 'lockers', 'shelves', 'table']);
});

test('ground too narrow for a structure keeps the ring', () => {
  const small = [cellsOf(14, 14), [portal('h', 5, 0), portal('h', 5, 14)]];
  const { brief: _a, ...asked } = build(1, small), { brief: _b, ...ring } = build(1, small, {});
  assert.deepEqual(asked, ring);
  assert.ok(asked.manifest.rooms > 0);
  assert.equal(asked.manifest.buildings, undefined, 'it counts as a ring');
});

test('the complex is off by default, checked by name, and given to compounds alone', () => {
  assert.equal(build(1, SITES.barracks, {}).manifest.buildings, undefined, 'a plain compound is a ring');
  assert.deepEqual(build(1, SITES.barracks, { compoundLayout: 'ring' }).elements, build(1, SITES.barracks, {}).elements);
  assert.throws(() => build(1, SITES.barracks, { compoundLayout: 'maze' }), /compoundLayout must be ring or complex/);
  for (const [name, cls] of Object.entries(withCompoundComplex(CHAIN_LIBRARY).cellClasses)) {
    if (cls.regionType === 'compound') assert.equal(cls.params.compoundLayout, 'complex', name);
    else assert.equal(cls, CHAIN_LIBRARY.cellClasses[name], name);
  }
});
