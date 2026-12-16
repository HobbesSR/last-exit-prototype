import { lootShape } from './helpers/loot-shape.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildRegion } from '../map/micro/region-types.ts';
import { createAccessMask, createFillMask, elementShapes, shapesOverlap } from '../map/micro/geometry.ts';
import { microMetrics } from '../map/micro/metrics.ts';
import { circle, rect } from '../shared/shape.ts';
import { cellsOf } from './helpers/cells.js';

const size = 40;
const cells = cellsOf(30, 30, (x, y) => y < 14 || x < 14);
const brief = (seed = 7, owned = cells, extra = {}) => ({ id: 'ruins-infill', seed, type: 'ruins', cellSize: size, cells: owned,
  zones: [{ tier: 3, bonus: 0, cells: owned }], portals: [],
  hints: [{ axis: 'h', x: 0, y: 0, length: 30 }], ...extra });
const crates = r => r.elements.filter(e => e.label.startsWith('ruins-infill-crate-'));
const primary = r => r.elements.filter(e => !e.label.startsWith('ruins-infill-crate-'));
const digest = v => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const gap = (a, b) => Math.max(b.x - a.x - a.w, a.x - b.x - b.w, b.y - a.y - a.h, a.y - b.y - b.h);

test('infill retains pinned primary geometry and traces, with deterministic cell order', () => {
  for (const [seed, hash, trace] of [[1,'b60c9a07d8e4c217cb3c4912e5f645e436cf0e84ef11777e7e775ddc8516b508',[14,64,6,2]],
    [7,'33674e8799923d8e9ce157742e0a04372a8309ee91502545302e45faa224e6a8',[8,39,2,1]],
    [11,'4195bdae309cbb409e3e9bd5b6a5f8d216add3b873deee8d840e6b305c86c2f8',[12,59,3,2]]]) {
    const input = brief(seed), result = buildRegion(input);
    assert.equal(digest(primary(result)), hash);
    assert.deepEqual(['rooms','walls','debris','hintWalls'].map(k => result.manifest[k]), trace);

    assert.equal(result.manifest.infillCrates, crates(result).length);
    const reversed = buildRegion({ ...input, cells: [...cells].reverse() });
    assert.deepEqual(reversed.elements, result.elements);
    assert.deepEqual(reversed.loot, result.loot);
  }
});

test('infill respects reserved plots, bypass rings, spacing, and loot clearance', () => {
  // A dense, intact build reveals the plots even when a sparse or damaged build skips them.
  const intact = buildRegion(brief(7, cells, { parameters: { density: 1, decay: 0 } }));
  const plots = new Map();
  for (const { label, x, y, template } of intact.elements) {
    if (label.startsWith('ruins-house-')) plots.set([x, y].join(','), {
      x: x / size, y: y / size, w: template.w / size, h: template.h / size,
    });
  }
  assert.ok(plots.size);
  for (const density of [0.25, 1]) {
    const input = brief(7, cells, { parameters: { density, decay: 1 } }), result = buildRegion(input);
    const access = createAccessMask(input), mask = createFillMask(input), all = crates(result);
    assert.ok(all.length > 0);
    for (const crate of all) {
      const b = { x: crate.x/size, y: crate.y/size, w: 1, h: 1 };
      for (const plot of plots.values()) assert.ok(gap(b, plot) >= 2);
      assert.ok(mask.contains(rect(crate.x, crate.y, size, size)));
      assert.ok(access.contains(rect(crate.x-2*size, crate.y-2*size, 5*size, 5*size)));
      for (const other of all) if (other !== crate) assert.ok(gap(b, {x:other.x/size,y:other.y/size,w:1,h:1}) >= 2);
    }
    const shapes = result.elements.flatMap(e => elementShapes(e, true));
    const radius = microMetrics({ cellSize: size, bodyProfile: 'cell' }).lootRadius;
    for (const site of result.loot) assert.ok(shapes.every(shape => !shapesOverlap(lootShape(site, radius), shape)));
  }
});

test('zero density and small fallback preserve their original outputs', () => {
  const zero = buildRegion(brief(7, cells, { parameters: { density: 0 }, hints: [] }));
  assert.equal(zero.manifest.infillCrates, 0);
  assert.equal(zero.elements.length, 0);
  const fallback = buildRegion(brief(7, cellsOf(20, 2), { hints: [] }));
  assert.equal(fallback.manifest.infillCrates, undefined);
  assert.equal(fallback.elements.length, 0);
});
