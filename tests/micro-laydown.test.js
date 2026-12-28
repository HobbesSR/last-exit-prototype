import test from 'node:test';
import assert from 'node:assert/strict';
import { liveCord } from '../map/micro/sdk.ts';
import { stockSpareGround } from '../map/micro/strategies/laydown.ts';
import { buildRegion } from '../map/micro/region-types.ts';
import { elementShapes, shapesOverlap } from '../map/micro/geometry.ts';
import { validateFillConstraints } from '../map/micro/margins.ts';
import { validatePortalReach } from '../map/micro/portals.ts';
import { bounds, rect } from '../shared/shape.ts';
import { briefOf, MASKS, SIZE, SMALL_MASKS } from './helpers/region-masks.js';
import { cellsOf } from './helpers/cells.js';

// `laydown` (54.2): the yard a depot or plant spreads its stock over, by itself and on the ground they leave.

const build = (type, id, seed, [cells, portals], parameters) => buildRegion(briefOf(type)(id, seed, cells, portals, parameters));
const solid = result => result.elements.flatMap(element => elementShapes(element));
const stock = result => result.elements.filter(element => element.label.startsWith('laydown-'));
const sound = (result, name) => {
  assert.deepEqual(validateFillConstraints(result.brief, solid(result)), [], name);
  assert.deepEqual(validatePortalReach({ ...result.brief, blockers: solid(result) }, { search: 'thorough' }).errors, [], name);
};
/** Whether each later piece keeps a hunter's doorway, two cells, from every earlier one, as the canvas measures it. */
const clear = (earlier, later) => later.every(shape => {
  const box = bounds(shape), gap = 2 * SIZE - 1e-3;
  const grown = rect(box.x - gap, box.y - gap, box.w + 2 * gap, box.h + 2 * gap);
  return !earlier.some(other => shapesOverlap(grown, other));
});

test('a laydown yard fills small and awkward ground, keeps the portal promise, and leaves a hunter\'s way round each group', () => {
  for (const [name, mask] of [...Object.entries(SMALL_MASKS), ['strip', [cellsOf(4, 14), [{ id: 'n', axis: 'h', x: 0, y: 0, length: 2 }]]]])
    for (const goods of ['freight', 'works']) {
      const result = build('laydown', name, 2, mask, { stock: goods }), groups = new Map();
      assert.ok(stock(result).length > 0, `${name} ${goods} has stock`);
      sound(result, `${name} ${goods}`);
      for (const element of result.elements) {
        const group = element.label.replace(/-\d+$/, '');
        groups.set(group, [...groups.get(group) ?? [], ...elementShapes(element)]);
      }
      const all = [...groups.values()];
      all.forEach((group, i) => all.slice(i + 1).forEach(other => assert.ok(clear(group, other), `${name}: two clear cells between groups`)));
    }
});

test('each stock lays out its own goods, with at most one forklift', () => {
  const seen = { freight: new Set(), works: new Set() };
  for (const goods of ['freight', 'works']) for (const seed of [1, 2, 3]) {
    const result = build('laydown', 'field', seed, MASKS.field, { stock: goods });
    for (const { label } of result.elements) seen[goods].add(label.split('-')[1]);
    assert.ok((result.manifest.forklift ?? 0) <= 1);
  }
  assert.deepEqual([...seen.freight].sort(), ['crates', 'debris', 'forklift', 'pallets']);
  assert.deepEqual([...seen.works].sort(), ['debris', 'pipes', 'reels', 'spare']);
  assert.throws(() => build('laydown', 'yard', 1, MASKS.yard, { stock: 'fish' }), /stock must be freight or works/);
});

test('a depot or plant hands over ground its own layout cannot use', () => {
  const small = [cellsOf(8, 9), [{ id: 'w', axis: 'v', x: 0, y: 4, length: 2 }, { id: 'e', axis: 'v', x: 8, y: 2, length: 2 }]];
  for (const [type, goods] of [['depot', 'freight'], ['plant', 'works']]) {
    const taken = build(type, 'lot', 4, small);
    assert.ok(stock(taken).length > 0, type);
    assert.deepEqual(taken.elements, build('laydown', 'lot', 4, small, { stock: goods }).elements);
    sound(taken, type);
  }
  // A works with room for its court but no gate to run a road to.
  const shut = build('plant', 'shut', 3, [MASKS.field[0], []]);
  assert.ok(stock(shut).length > 0 && !shut.manifest.machines, 'a works with no road hands its ground over');
});

test('stock on spare ground stands clear of a depot\'s or plant\'s own pieces', () => {
  for (const type of ['depot', 'plant'])
    for (const mask of ['field', 'ell']) {
      const stocked = build(type, mask, 3, MASKS[mask], type === 'plant' ? { extraChargers: 1 } : undefined), added = stock(stocked);
      const own = stocked.elements.filter(element => !added.includes(element));
      assert.ok(own.length > 0 && (added.length > 0 || type === 'plant'), `${type} ${mask}`);
      assert.ok(clear(own.flatMap(e => elementShapes(e)), added.flatMap(e => elementShapes(e))), `${type} ${mask}: a hunter passes between`);
      sound(stocked, `${type} ${mask}`);
    }
});

test('a second pass numbers its groups after the highest so far and lays no second forklift', () => {
  for (const seed of [1, 2, 3, 4]) {
    const cord = liveCord(briefOf('depot')('twice', seed, ...MASKS.field), 'Depot');
    // Group 7 of a pass whose others were refused.
    assert.ok(cord.commit({ elements: [{ label: 'laydown-forklift-7-1', x: 10 * SIZE, y: 10 * SIZE,
      template: { w: SIZE, h: SIZE, parts: [{ part: 'obstacle', kind: 'crate', shape: rect(0, 0, SIZE, SIZE) }] } }] }));
    assert.ok(stockSpareGround(briefOf('depot')('twice', seed, ...MASKS.field), cord, 'freight', { density: 0.3 }) > 3);
    const later = cord.elements.slice(1).map(e => e.label.split('-'));
    assert.ok(later.every(([, group, number]) => group !== 'forklift' && Number(number) > 7), `seed ${seed}`);
  }
});
