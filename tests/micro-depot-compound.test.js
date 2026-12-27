import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAIN_LIBRARY, withDepotCompound } from '../map/chain.ts';
import { buildRegion } from '../map/micro/region-types.ts';
import { elementShapes, shapesOverlap } from '../map/micro/geometry.ts';
import { validateFillConstraints } from '../map/micro/margins.ts';
import { validatePortalReach } from '../map/micro/portals.ts';
import { bounds, rect } from '../shared/shape.ts';
import { briefOf, MASKS, SIZE } from './helpers/region-masks.js';
import { cellsOf } from './helpers/cells.js';

// The depot as a fenced compound (#1833, 54.2), behind `depotLayout: 'compound'`.

const COMPOUND = { depotLayout: 'compound' };
const build = (id, seed, [cells, portals], parameters = COMPOUND) => buildRegion(briefOf('depot')(id, seed, cells, portals, parameters));
/** A `w` x `h` lot with a way in on each side named. */
const lot = (w, h, sides = 'NESW') => [cellsOf(w, h), [...sides].map(side => side === 'N' || side === 'S'
  ? { id: side, axis: 'h', x: Math.floor(w / 2), y: side === 'N' ? 0 : h, length: 3 }
  : { id: side, axis: 'v', x: side === 'W' ? 0 : w, y: Math.floor(h / 2), length: 3 })];
const named = (result, prefix) => result.elements.filter(e => e.label.startsWith(prefix));
const boxOf = elements => {
  const all = elements.flatMap(e => elementShapes(e)).map(bounds), x = Math.min(...all.map(b => b.x)), y = Math.min(...all.map(b => b.y));
  return { x, y, w: Math.max(...all.map(b => b.x + b.w)) - x, h: Math.max(...all.map(b => b.y + b.h)) - y };
};
const inside = (a, b) => a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.w <= b.x + b.w + 1 && a.y + a.h <= b.y + b.h + 1;
const sound = (result, name) => {
  const solid = result.elements.flatMap(e => elementShapes(e));
  assert.deepEqual(validateFillConstraints(result.brief, solid), [], name);
  assert.deepEqual(validatePortalReach({ ...result.brief, blockers: solid }, { search: 'thorough' }).errors, [], name);
};

test('a roomy depot is one fenced site: a large warehouse inside, smaller buildings, loads and cars', () => {
  for (const seed of [1, 2, 3]) {
    const result = build('roomy', seed, lot(46, 40)), { manifest } = result, fence = boxOf(named(result, 'depot-fence'));
    sound(result, `seed ${seed}`);
    assert.equal(manifest.warehouses, 1);
    assert.ok(manifest.sheds >= 3 && manifest.loads >= 1 && manifest.vehicles >= 1, JSON.stringify(manifest));
    const hall = boxOf(named(result, 'depot-warehouse')), sheds = named(result, 'depot-shed').map(e => boxOf([e]));
    for (const box of [hall, ...sheds, ...named(result, 'depot-load').map(e => boxOf([e])), ...named(result, 'depot-car').map(e => boxOf([e]))])
      assert.ok(inside(box, fence), 'it stands inside the fence');
    assert.ok(sheds.every(s => s.w * s.h < hall.w * hall.h / 2), 'the warehouse is much the largest building');
    // Near the middle: its box holds the centre of the site.
    const x = fence.x + fence.w / 2, y = fence.y + fence.h / 2;
    assert.ok(hall.x < x && hall.x + hall.w > x && hall.y < y && hall.y + hall.h > y, 'the warehouse is central');
  }
});

test('the fence has a wide vehicle gate and two more ways through, all clear, and can be seen and shot through', () => {
  const result = build('gates', 4, lot(40, 36)), fence = named(result, 'depot-fence'), shapes = fence.flatMap(e => elementShapes(e)).map(bounds);
  assert.ok(fence.every(e => e.template.parts.every(p => p.kind === 'chain-link')));
  const box = boxOf(fence), solid = result.elements.flatMap(e => elementShapes(e)), gaps = [];
  for (const [axis, line] of [['h', box.y], ['h', box.y + box.h], ['v', box.x], ['v', box.x + box.w]]) {
    const flat = axis === 'h', start = flat ? box.x : box.y, end = start + (flat ? box.w : box.h);
    const on = shapes.filter(s => flat ? s.w > s.h && Math.abs(s.y - line) < 10 : s.h > s.w && Math.abs(s.x - line) < 10)
      .map(s => flat ? [s.x, s.x + s.w] : [s.y, s.y + s.h]).sort((a, b) => a[0] - b[0]);
    let at = start + 10;
    for (const [from, to] of [...on, [end, end]]) { if (from - at > SIZE) gaps.push({ flat, line, from: at, to: from }); at = Math.max(at, to); }
  }
  const wide = gaps.map(g => Math.round((g.to - g.from) / SIZE)).sort();
  assert.deepEqual(wide, [2, 2, 4]);
  for (const g of gaps) {
    const passage = g.flat ? rect(g.from + 1, g.line - SIZE, g.to - g.from - 2, 2 * SIZE) : rect(g.line - SIZE, g.from + 1, 2 * SIZE, g.to - g.from - 2);
    assert.ok(!solid.some(s => shapesOverlap(passage, s)), 'the way through is clear');
  }
});

test('a smaller site gives up its small buildings, then its fence, and then is a laydown yard', () => {
  const counts = [[46, 40], [22, 24], [16, 18], [8, 9]].map(([w, h]) => {
    const result = build('shrink', 2, lot(w, h, 'EW')); sound(result, `${w} x ${h}`);
    return { ...result.manifest, laid: named(result, 'laydown-').length };
  });
  assert.ok(counts[0].sheds > counts[1].sheds && counts[1].fences > 0, JSON.stringify(counts[1]));
  assert.ok(counts[2].warehouses === 1 && !counts[2].fences && !counts[2].sheds, JSON.stringify(counts[2]));
  assert.ok(!counts[3].warehouses && counts[3].laid > 0, JSON.stringify(counts[3]));
});

test('a narrow site stands its warehouse to one side and its small buildings on the other', () => {
  const shifted = { low: 0, high: 0 };
  for (const w of [24, 25, 26]) for (const seed of [1, 2, 3, 4]) {
    // Ways in at the south only, so the flanks are west and east.
    const [cells] = lot(w, 40), result = build('narrow', seed, [cells, [4, 14].map(x => ({ id: `s${x}`, axis: 'h', x, y: 40, length: 3 }))]);
    const fence = boxOf(named(result, 'depot-fence')), hall = boxOf(named(result, 'depot-warehouse'));
    const low = hall.x - fence.x, high = fence.x + fence.w - hall.x - hall.w, open = low > high ? 'low' : 'high';
    shifted[open]++;
    const flank = named(result, 'depot-shed').map(e => boxOf([e])).filter(s => s.y < hall.y + hall.h && s.y + s.h > hall.y);
    assert.ok(flank.length > 0, `${w} wide, seed ${seed}: small buildings stand beside the warehouse`);
    assert.ok(flank.every(s => open === 'low' ? s.x + s.w < hall.x : s.x > hall.x + hall.w), 'on the open side');
    sound(result, `${w} wide, seed ${seed}`);
  }
  assert.ok(shifted.low && shifted.high, JSON.stringify(shifted));
});

test('ground a parent keeps clear moves the fence in, and never drops it', () => {
  const [cells, portals] = lot(40, 36), kept = c => c.y === 1 && c.x >= 6 && c.x < 14;
  const brief = { ...briefOf('depot')('kept', 2, cells.filter(c => !kept(c)), portals, COMPOUND), clearCells: cells.filter(kept) };
  const result = buildRegion(brief);
  assert.ok(result.manifest.fences > 0, JSON.stringify(result.manifest));
  sound(result, 'kept');
});

test('every mark on a small building lies on it', () => {
  const sheds = named(build('marks', 1, lot(46, 40)), 'depot-shed').filter(e => e.template.appearance?.building?.roofSign);
  assert.ok(sheds.length > 0);
  for (const { template: { w, h, appearance: { building: { roofSign, neglect = {} } } } } of sheds) {
    // A sign is placed by its corner, and a stain by its middle.
    assert.ok(roofSign.dx + roofSign.w <= w && roofSign.dy + roofSign.h <= h);
    for (const m of Object.values(neglect)) assert.ok(m.dx + m.w / 2 <= w && m.dy + m.h / 2 <= h, JSON.stringify(m));
  }
});

test('odd shapes keep every way in reachable, and the vehicle gate faces the side most ways in lie on', () => {
  for (const mask of ['field', 'ell']) for (const seed of [1, 2, 3]) sound(build(mask, seed, MASKS[mask]), `${mask} ${seed}`);
  const [cells] = lot(40, 40), doors = [4, 14, 24, 34].map(x => ({ id: `s${x}`, axis: 'h', x, y: 40, length: 2 }));
  const result = build('front', 5, [cells, doors]), fence = boxOf(named(result, 'depot-fence'));
  for (const car of named(result, 'depot-car').map(e => boxOf([e]))) assert.ok(car.y > fence.y + fence.h - 6 * SIZE, 'cars stand by the south fence');
});

test('good loot is under a roof, with one case out in the yard', () => {
  const { loot, elements } = build('loot', 3, lot(46, 40));
  const hall = boxOf(elements.filter(e => e.label.startsWith('depot-warehouse')));
  const star = loot.find(l => l.id.endsWith('starred') || l.kind === 'starred-case' || l.container === 'starred-case');
  assert.ok(star && star.x > hall.x && star.x < hall.x + hall.w && star.y > hall.y && star.y < hall.y + hall.h, 'the starred case is in the warehouse');
  assert.ok(loot.some(l => l.id.includes('dock-case')));
});

test('the search profile reserves the warehouse prize and limits premium trunks', () => {
  const result = build('roomy', 1, lot(46, 40), { ...COMPOUND, lootProfile: 'search' });
  const hall = boxOf(named(result, 'depot-warehouse'));
  const cache = result.loot.find(l => l.kind === 'starred-case');
  assert.deepEqual(cache.labels, ['tool']);
  assert.ok(inside({ ...cache, w: 0, h: 0 }, hall));
  const cars = named(result, 'depot-car-').map(e => e.template.parts[0].interaction.table);
  assert.ok(cars.includes('common') && cars.filter(t => t === 'general').length === 1);
  const cells = result.loot.filter(l => l.labels.includes('battery'));
  assert.ok(cells.length && cells.every(l => l.labels.length === 1));
});

test('the compound is off by default, checked by name, and reaches depots and blocks', () => {
  const plain = build('plain', 1, MASKS.field, {});
  assert.deepEqual(build('plain', 1, MASKS.field, { depotLayout: 'yard' }).elements, plain.elements);
  assert.equal(named(plain, 'depot-fence').length, 0);
  assert.throws(() => build('plain', 1, lot(8, 9), { depotLayout: 'maze' }), /depotLayout must be yard or compound/);
  for (const [name, cls] of Object.entries(withDepotCompound(CHAIN_LIBRARY).cellClasses)) {
    if (['depot', 'block'].includes(cls.regionType)) assert.equal(cls.params.depotLayout, 'compound', name);
    else assert.equal(cls, CHAIN_LIBRARY.cellClasses[name], name);
  }
});
