import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAIN_LIBRARY, withCityBlocks } from '../map/chain.ts';
import { DEFAULT_CELL_SIZE as SIZE } from '../map/engines.ts';
import { buildRegion } from '../map/micro/region-types.ts';
import { buildBlock } from '../map/micro/strategies/block.ts';
import { BLOCK, blockGrid, planCityBlock } from '../map/micro/strategies/block-city-plan.ts';
import { diagnoseRegion } from '../map/micro/diagnose.ts';
import { elementShapes, shapesOverlap } from '../map/micro/geometry.ts';
import { validateFillConstraints } from '../map/micro/margins.ts';
import { sealErrors, sealedShapes } from '../map/micro/sealed.ts';
import { rng } from '../map/micro/random.ts';
import { circle } from '../shared/shape.ts';
import { briefOf } from './helpers/region-masks.js';
import { cellsOf } from './helpers/cells.js';
import { hunterGround } from './helpers/hunter-ground.js';

// City blocks (#1835, 54.3), behind `blockLayout: 'city'`.

const CITY = { blockLayout: 'city' };
const portal = (axis, x, y) => ({ id: `${axis}${x}-${y}`, axis, x, y, length: 3 });
/** The live site is 72 x 24 with sixteen ways in, two to each side of a 12-cell tile. The rest are what other maps could ask for. */
const LIVE = [cellsOf(72, 24), [...[4, 16, 28, 40, 52, 64].flatMap(x => [portal('h', x, 0), portal('h', x, 24)]), ...[4, 16].flatMap(y => [portal('v', 0, y), portal('v', 72, y)])]];
const SITES = {
  one: [cellsOf(24, 24), [portal('h', 4, 0), portal('v', 24, 16)]],
  upright: [cellsOf(24, 48), [portal('h', 4, 0), portal('h', 16, 48), portal('v', 0, 22)]],
  square: [cellsOf(50, 49), [portal('v', 0, 3), portal('h', 27, 0), portal('v', 50, 40)]],
  ell: [cellsOf(60, 48).filter(c => c.x < 24 || c.y < 24), [portal('v', 0, 27), portal('h', 45, 0), portal('v', 60, 9), portal('h', 15, 48)]],
};
/** Ground with no room for a standard block. */
const TOO_SMALL = {
  short: [cellsOf(23, 40), [portal('h', 4, 0), portal('h', 16, 40)]],
  lot: [cellsOf(18, 18), [portal('h', 4, 0), portal('v', 18, 10)]],
  pocked: [cellsOf(36, 36).filter(c => !(c.x >= 14 && c.x < 22 && c.y >= 14 && c.y < 22)), [portal('v', 0, 21), portal('h', 9, 0), portal('v', 36, 9)]],
};
const briefFor = (seed, [cells, portals], parameters = CITY) => ({ ...briefOf('block')('block', seed, cells, portals, parameters), cellSize: SIZE });
const observed = (name, seed, mask) => {
  const spaces = [], result = buildBlock(briefFor(seed, mask), ({ allocation }) => spaces.push(...allocation.spaces));
  return { name: `${name} ${seed}`, result, spaces, solid: [...result.elements.flatMap(e => elementShapes(e)), ...sealedShapes(result)] };
};
const live = [1, 2, 3, 4, 5, 6].map(seed => observed('live', seed, LIVE));
const cases = [...live, ...Object.entries(SITES).flatMap(([name, mask]) => [1, 2].map(seed => observed(name, seed, mask)))];

test('every portal reaches every other, and a hunter walks all the clear floor of every room and street', () => {
  for (const { name, result, spaces, solid } of cases) {
    assert.deepEqual([...diagnoseRegion(result), ...sealErrors(result)], [], name);
    assert.deepEqual(validateFillConstraints(result.brief, result.elements.flatMap(e => elementShapes(e))), [], name);
    const ground = hunterGround(result, solid), rooms = new Set(spaces.flatMap(s => s.cells.map(c => `${c.x},${c.y}`))), shut = new Set(result.sealed.map(c => `${c.x},${c.y}`));
    for (const space of spaces) {
      let clear = 0, missed = 0;
      for (const cell of space.cells) ground.at(cell, (open, reached) => { clear += open; missed += open && !reached; });
      assert.ok(clear > 0 && missed === 0, `${name}: ${space.id} has ${clear} clear points and ${missed} cut off`);
    }
    // No street is dead: beside a parked car a sliver may be too narrow, but whole cells never are.
    for (const cell of result.brief.cells) {
      if (rooms.has(`${cell.x},${cell.y}`) || shut.has(`${cell.x},${cell.y}`)) continue;
      let clear = 0, reached = 0;
      ground.at(cell, (open, at) => { clear += open; reached += open && at; });
      assert.ok(clear < 49 || reached === 49, `${name}: street at ${cell.x},${cell.y}`);
    }
  }
});

test('blocks are one standard size in a grid, and three fill a live site', () => {
  for (const { name, result } of live) assert.equal(result.manifest.cityBlocks, 3, name);
  assert.deepEqual(Object.keys(SITES).map(name => cases.find(c => c.name === `${name} 1`).result.manifest.cityBlocks), [1, 2, 4, 3]);
  assert.deepEqual(blockGrid({ x: 2, y: 2, w: 68, h: 20 }).map(b => [b.x, b.y, b.w, b.h]), [[2, 2, 20, 20], [26, 2, 20, 20], [50, 2, 20, 20]]);
});

test('each block has rooms of varied depth round one sealed middle with no thin part', () => {
  const depths = new Set();
  for (let seed = 1; seed <= 200; seed++) {
    const { box, rooms, sealed } = planCityBlock({ x: 0, y: 0, w: BLOCK, h: BLOCK }, ['shop', 'office', 'store', 'flat'], rng(seed, 'test'), 'b');
    const shut = new Set(sealed.map(c => `${c.x},${c.y}`)), has = (x, y) => shut.has(`${x},${y}`);
    assert.ok(sealed.length >= 70, `${seed}: ${sealed.length}`);
    for (const { x, y } of sealed) {
      assert.ok(x > box.x && y > box.y && x < box.w - 1 && y < box.h - 1, `${seed}: the middle never meets the street`);
      const solid = [0, 1, 2, 3].some(dy => [0, 1, 2, 3].some(dx => [0, 1, 2, 3].every(j => [0, 1, 2, 3].every(i => has(x - dx + i, y - dy + j)))));
      assert.ok(solid, `${seed}: a sliver at ${x},${y}`);
    }
    const reached = [sealed[0]], left = new Set(shut);
    left.delete(`${sealed[0].x},${sealed[0].y}`);
    for (const { x, y } of reached) for (const [i, j] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) if (left.delete(`${i},${j}`)) reached.push({ x: i, y: j });
    assert.equal(left.size, 0, `${seed}: one middle`);
    for (const r of rooms) {
      assert.ok(Math.min(r.w, r.h) >= 4, `${seed}: ${r.id} is ${r.w} x ${r.h}`);
      if (r.faces.length === 1) depths.add(r.faces[0] === 'N' || r.faces[0] === 'S' ? r.h : r.w);
    }
  }
  assert.ok(Math.max(...depths) >= 8 && Math.min(...depths) === 4 && depths.size >= 5, [...depths].join());
});

test('loot is indoors and spread, with one small cache', () => {
  for (const { name, result, spaces, solid } of cases) {
    const held = new Map();
    for (const site of result.loot) {
      const room = spaces.find(s => s.cells.some(c => c.x === Math.floor(site.x / SIZE) && c.y === Math.floor(site.y / SIZE)));
      assert.ok(room, `${name}: ${site.id} is outdoors`);
      held.set(room.id, [...held.get(room.id) ?? [], site.kind]);
      assert.ok(!solid.some(s => shapesOverlap(s, circle(site.x, site.y, SIZE / 4))), `${name}: ${site.id} is clear of the furniture`);
    }
    assert.equal(result.loot.filter(site => site.kind === 'starred-case').length, 1, name);
    assert.ok(held.size >= Math.min(spaces.length, result.loot.length) / 2, `${name}: ${held.size} rooms`);
  }
});

test('shops have wide fronts, some smashed open, and an awning never covers a way in', () => {
  let awnings = 0, smashed = 0, wide = 0;
  for (const { name, result } of cases) {
    assert.equal(result.manifest.missedOpenings, 0, name);
    const decals = result.elements.flatMap(e => (e.template.decals ?? []).map(d => ({ ...d, x: d.x + e.x, y: d.y + e.y }))), ways = decals.filter(d => d.marks === 'door' || d.theme === 'broken');
    for (const d of decals) {
      if (d.marks === 'awning') {
        awnings++;
        assert.ok(!ways.some(o => o.x < d.x + d.w && d.x < o.x + o.w && o.y < d.y + d.h && d.y < o.y + o.h), `${name}: an awning over a way in`);
      } else if (d.marks === 'window') {
        if (d.theme === 'broken') smashed++;
        wide += Math.max(d.w, d.h) > 3 * SIZE;
      }
    }
  }
  assert.ok(awnings >= cases.length && smashed >= cases.length && wide >= cases.length, `${awnings} awnings, ${smashed} smashed, ${wide} wide`);
});

test('a car stays off ground kept clear between two blocks', () => {
  // The run splits the site into two bays a street apart, and nothing may stand on the ground it keeps clear.
  const mask = [cellsOf(50, 24), [portal('v', 0, 10), portal('v', 50, 10)]], kept = [{ axis: 'v', x: 23, y: 0, length: 24 }];
  for (let seed = 1; seed <= 6; seed++) {
    const { manifest } = buildBlock({ ...briefFor(seed, mask), internalGuaranteed: kept });
    assert.deepEqual([manifest.cityBlocks, manifest.cars], [2, 0], `${seed}`);
  }
});

test('a build repeats, and its blocks and other seeds differ', () => {
  assert.deepEqual(buildRegion(briefFor(1, LIVE)), buildRegion(briefFor(1, LIVE)));
  const shapes = ({ result }) => [0, 1, 2].map(i => result.sealed.filter(c => c.x >= 2 + 24 * i && c.x < 22 + 24 * i).map(c => `${c.x - 24 * i},${c.y}`).join());
  const seen = live.map(shapes);
  for (const [i, three] of seen.entries()) assert.equal(new Set(three).size, 3, live[i].name);
  assert.ok(new Set(seen.flat()).size >= 14, 'other seeds plan other blocks');
  for (const { name, result } of live) assert.equal(new Set(result.elements.filter(e => e.label.startsWith('block-') && e.template.roofs).map(e => e.template.appearance.building.style)).size, 3, `${name}: three styles`);
});

test('ground too small or broken up keeps the lots', () => {
  for (const [name, mask] of Object.entries(TOO_SMALL)) {
    const { brief: _a, ...asked } = buildRegion(briefFor(1, mask)), { brief: _b, ...lots } = buildRegion(briefFor(1, mask, {}));
    assert.deepEqual(asked, lots, name);
    assert.equal(asked.sealed, undefined, name);
  }
});

test('city blocks are off by default, checked by name, and given to blocks alone', () => {
  assert.equal(buildRegion(briefFor(1, LIVE, {})).sealed, undefined);
  assert.deepEqual(buildRegion(briefFor(1, LIVE, { blockLayout: 'lots' })).elements, buildRegion(briefFor(1, LIVE, {})).elements);
  assert.throws(() => buildRegion(briefFor(1, LIVE, { blockLayout: 'maze' })), /blockLayout must be lots or city/);
  for (const [name, cls] of Object.entries(withCityBlocks(CHAIN_LIBRARY).cellClasses)) {
    if (cls.regionType === 'block') assert.equal(cls.params.blockLayout, 'city', name);
    else assert.equal(cls, CHAIN_LIBRARY.cellClasses[name], name);
  }
});
