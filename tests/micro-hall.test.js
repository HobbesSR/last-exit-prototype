import { lootShape, lootReachable, lootRoofMap } from './helpers/loot-shape.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRegion } from '../map/micro/region-types.ts';
import { largestRectangle } from '../map/micro/bays.ts';
import { staggerStride } from '../map/micro/strategies/hall.ts';
import { createAccessMask, createFillMask, createRegionMask, elementShapes, shapesOverlap } from '../map/micro/geometry.ts';
import { portalStands, validatePortalReach } from '../map/micro/portals.ts';
import { microMetrics } from '../map/micro/metrics.ts';
import { bounds, circle } from '../shared/shape.ts';
import { cellsOf } from './helpers/cells.js';
import { briefOf, SIZE, SMALL_MASKS } from './helpers/region-masks.js';

const brief = briefOf('hall');

/** A yard, a wide field, an L, and a ring around a hole, with portals on several sides (shared with ruins). */
const MASKS = SMALL_MASKS;
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const blockers = result => result.elements.flatMap(element => elementShapes(element));

test('a hall region keeps the portal promise over seeds, masks and parameters', () => {
  for (const [name, [cells, portals]] of Object.entries(MASKS)) for (const seed of SEEDS)
    for (const parameters of [undefined, { spacing: 4 }, { spacing: 7, roofed: true }]) {
      const result = buildRegion(brief(name, seed, cells, portals, parameters));
      // The yard's four portals protect nearly all of it, so it may keep none.
      if (name !== 'yard') assert.ok(result.manifest.pillars > 0, `${name} seed ${seed} stood pillars`);
      const check = validatePortalReach({ ...result.brief, blockers: blockers(result) });
      assert.deepEqual(check.errors, [], `${name} seed ${seed} ${JSON.stringify(parameters)}`);
    }
});

test('halls are deterministic and independent of the order of the brief\'s cells', () => {
  const [cells, portals] = MASKS.field;
  for (const seed of SEEDS) {
    const result = buildRegion(brief('field', seed, cells, portals));
    assert.deepEqual(buildRegion(brief('field', seed, [...cells].reverse(), portals)).elements, result.elements);
  }
});

test('primary pillars stand on the largest contained rectangle and stay spaced apart', () => {
  const [cells, portals] = MASKS.ell;
  const mask = createRegionMask({ cells, cellSize: SIZE });
  assert.deepEqual(largestRectangle(mask, 6), { x: 0, y: 0, w: 18, h: 9 });
  assert.equal(largestRectangle(createRegionMask({ cells: cellsOf(20, 5), cellSize: SIZE }), 6), undefined);
  // Pillars stand on the reduced fill's rectangle, off every portal's clear margin (20.6).
  const fill = largestRectangle(createFillMask(brief('ell', 3, cells, portals)), 6);
  for (const spacing of [4, 6]) {
    const result = buildRegion(brief('ell', 3, cells, portals, { spacing }));
    const shapes = result.elements.filter(e => e.label === 'hall').flatMap(element => elementShapes(element));
    for (const shape of shapes) {
      const box = bounds(shape);
      assert.ok(box.x >= fill.x * SIZE && box.y >= fill.y * SIZE && box.x + box.w <= (fill.x + fill.w) * SIZE
        && box.y + box.h <= (fill.y + fill.h) * SIZE, 'inside the rectangle');
      // A pillar is 1½ cells, so the aisle to its neighbours is never under a doorway.
      for (const other of shapes) if (other !== shape) {
        const o = bounds(other);
        const gap = Math.max(o.x - (box.x + box.w), box.x - (o.x + o.w), o.y - (box.y + box.h), box.y - (o.y + o.h));
        assert.ok(gap >= (spacing - 1.5) * SIZE - 1e-6, `aisle ${gap / SIZE} at spacing ${spacing}`);
      }
    }
  }
});

test('the stagger breaks every sightline along its axis', () => {
  // A square deep enough for the stride to visit every phase: a period's worth of lines.
  for (const [spacing, side] of [[undefined, 24], [6, 48], [10, 110]]) {
    const cells = cellsOf(side, side);
    for (const seed of SEEDS) {
      const result = buildRegion(brief('square', seed, cells, [], spacing && { spacing }));
      const shapes = blockers(result).map(bounds);
      // Pillars on alternate lines are offset, so they don't all share one coordinate on either axis.
      const xs = new Set(shapes.map(s => s.x)), ys = new Set(shapes.map(s => s.y));
      const along = xs.size > ys.size ? 'x' : 'y', length = along === 'x' ? 'w' : 'h';
      // Every line of sight down the other axis, at each half cell, meets a pillar.
      for (let at = 3 * SIZE; at <= (side - 3) * SIZE; at += SIZE / 2)
        assert.ok(shapes.some(s => s[along] <= at && at <= s[along] + s[length]), `spacing ${spacing} seed ${seed}: line at ${at / SIZE} is blocked`);
    }
  }
});

test('the stagger stride shares no factor with the period, and stays as near half of it as that allows', () => {
  const gcd = (a, b) => b ? gcd(b, a % b) : a;
  assert.deepEqual([4, 5, 6, 7, 8, 9, 10, 12].map(staggerStride), [3, 2, 5, 3, 5, 4, 7, 7]);
  for (let spacing = 4; spacing <= 40; spacing++) assert.equal(gcd(staggerStride(spacing), spacing), 1);
});

test('a roofed hall is one enclosing element over its rectangle', () => {
  const [cells, portals] = MASKS.field;
  const roofed = buildRegion(brief('field', 2, cells, portals, { roofed: true }));
  assert.equal(roofed.elements.length, 1);
  assert.equal(roofed.elements[0].template.encloses, true);
  const fill = largestRectangle(createFillMask(brief('field', 2, cells, portals)), 6);
  assert.deepEqual([roofed.elements[0].x, roofed.elements[0].y, roofed.elements[0].template.w, roofed.elements[0].template.h],
    [fill.x * SIZE, fill.y * SIZE, fill.w * SIZE, fill.h * SIZE]);
  assert.equal(roofed.manifest.structures, 1);
  const open = buildRegion(brief('field', 2, cells, portals));
  assert.equal(open.elements[0].template.encloses, undefined);
  assert.deepEqual(blockers(open), blockers(roofed));
  assert.throws(() => buildRegion(brief('field', 2, cells, portals, { spacing: 3 })), /spacing/);
  assert.throws(() => buildRegion(brief('field', 2, cells, portals, { roofed: 'yes' })), /roofed/);
});

test('a roofed hall walls its hints, and its lone pillar stands where the cord passes it', () => {
  const cells = cellsOf(8, 6);
  const portals = [{ id: 'west', axis: 'v', x: 0, y: 2, length: 2 }, { id: 'east', axis: 'v', x: 8, y: 2, length: 2 }];
  const result = buildRegion({ ...brief('hinted', 1, cells, portals, { roofed: true }),
    zones: [{ tier: 3, bonus: 0, cells }], hints: [{ axis: 'h', x: 0, y: 0, length: 8 }] });
  // A frozen route once took the pillar away; the live cord bends round it (#787).
  assert.deepEqual([result.manifest.structures, result.manifest.pillars, result.manifest.hintWalls], [1, 1, 1]);
  assert.equal(result.elements[0].template.encloses, true);
});

test('every aisle is open to a contestant', () => {
  const radius = microMetrics({ cellSize: SIZE, bodyProfile: 'cell' }).clearance.contestant;
  const containerRadius = microMetrics({ cellSize: SIZE, bodyProfile: 'live' }).clearance.contestant;
  for (const [name, [cells, portals]] of Object.entries(MASKS)) for (const seed of SEEDS.slice(0, 3)) {
    const input = brief(name, seed, cells, portals, { spacing: 4 });
    const result = buildRegion(input), access = createAccessMask(input), shapes = blockers(result);
    const from = portalStands(input)[0].points[0];
    const roofMap = lootRoofMap(result.elements);
    for (const site of [...result.loot.filter(site => !site.kind).filter((_, i) => i % 7 === 0), ...result.loot.filter(site => site.kind).filter((_, i) => i % 7 === 0)])
      assert.ok(lootReachable(access, shapes, result.loot, from, site, site.kind ? containerRadius : radius, roofMap), `${name} ${seed}: ${site.x},${site.y} is reachable`);
  }
});

test('halls roll loot by zone and keep every site clear of pillars', () => {
  const [cells, portals] = MASKS.field;
  const input = brief('field', 11, cells, portals);
  input.zones = [{ tier: 2, bonus: 0, cells: cells.filter(c => c.y < 9) },
    { tier: 5, bonus: 0, cells: cells.filter(c => c.y >= 9) }];
  const result = buildRegion(input), mask = createRegionMask(input), shapes = blockers(result);
  const radius = microMetrics({ cellSize: SIZE, bodyProfile: 'cell' }).lootRadius;
  assert.ok(result.loot.length > 0);
  for (const site of result.loot) {
    assert.ok(typeof site.table === 'string');
    const disc = lootShape(site, radius);
    assert.ok(mask.contains(disc));
    assert.ok(shapes.every(shape => !shapesOverlap(disc, shape)));
  }
});

test('a hall region with no contained 6 × 6 goes to open', () => {
  const result = buildRegion(brief('thin', 1, cellsOf(20, 5), [{ id: 'west', axis: 'v', x: 0, y: 0, length: 2 }]));
  assert.equal(result.manifest.pillars, undefined);
  assert.equal(result.elements.length, 0);
});
