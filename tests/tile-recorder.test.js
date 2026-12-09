import assert from 'node:assert/strict';
import test from 'node:test';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';

// The browser modules import `/shared/...` by served path; point that at the repository for Node.
const root = new URL('..', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) { return next(s.startsWith('/shared/') ? ${JSON.stringify(root)} + s.slice(1) : s, c); }`));
const { TileCache } = await import('../public/tile-cache.js');
const { drawObstacle } = await import('../public/static-drawing.js');
const { themeColors } = await import('../public/palette.js');
const { compileCatalog } = await import('../public/art-catalog.js');
const art = compileCatalog((_id, svg) => readFileSync(new URL(svg.slice(1), new URL('../public/', import.meta.url)), 'utf8'));

// A recorded drawing must hold every call the obstacle makes, in order; a round focal rim is a path.
for (const side of ['N', 'S', 'W', 'E']) test(`a round obstacle's focal rim records on the ${side} side`, () => {
  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  const tree = { id: 't', kind: 'tree', x: 600, y: 600, r: 20, appearance: { focalRim: { side, color: 'sodiumAmber' } } };
  const ink = themeColors('prototype');
  drawObstacle(cache.record(560, 560, 640, 640), tree, ink, {}, { palette: 'prototype' });
  const calls = cache.drawings[0].filter((_, i) => i % 2 === 0);
  const rim = calls.lastIndexOf('beginPath');
  assert.ok(rim > calls.lastIndexOf('fillCircle'), 'the rim is drawn after the trunk');
  assert.deepEqual(calls.slice(rim), ['beginPath', 'arc', 'strokePath']);
});

// Ground-sitting shadows (#1695 slice 1): who casts, from what, and in which pass. Centred, with no offset.
test('static shadows: buildings cast from their roof extent, free-standing objects from themselves', async () => {
  const { recordStatic } = await import('../public/static-drawing.js');
  const { SHADOW_PASSES } = await import('../public/tile-cache.js');
  const { arena } = await import('./helpers/arena.js');
  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  const { map } = arena({ cols: 4, rows: 3, buildings: [{ id: 'b', x: 100, y: 100, w: 200, h: 100 }], obstacles: [
    { id: 'wall', kind: 'building', buildingId: 'b', x: 100, y: 100, w: 200, h: 18 },
    { id: 'pane', kind: 'window', x: 400, y: 100, w: 40, h: 10 },
    { id: 'crate', kind: 'crate', color: 0, x: 500, y: 300, w: 40, h: 40 },
  ] });
  recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art }, new Map(), () => {});
  const passes = cache.shadowPass.slice();
  assert.deepEqual(passes, [SHADOW_PASSES.footprint, SHADOW_PASSES.floor, SHADOW_PASSES.object], 'the wall piece and the window cast nothing');
  const fill = calls => calls.find((_, i) => i > 0 && ['fillRect', 'fillRoundedRect'].includes(calls[i - 1]));
  // The roof overhangs 12 on every side; that extent scales by 1.05 about the building's centre (200, 150).
  const [fx, fy] = fill(cache.shadows[0]);
  assert.deepEqual([fx, fy], [200 - 224 * 1.05 / 2, 150 - 124 * 1.05 / 2]);
  // The crate's outlined box (2 proud) scales by 1.10 about the crate's own centre (520, 320).
  const [x, y, w, h] = fill(cache.shadows[2]);
  assert.deepEqual([x + w / 2, y + h / 2], [520, 320], 'centred: no drop offset');
  assert.ok(Math.abs(w - 44 * 1.1) < 1e-9 && Math.abs(h - 44 * 1.1) < 1e-9);
  assert.notEqual(cache.layerOf[0], cache.layerOf.at(-1), 'the ground fill and the last obstacle lie in different layers');
  assert.equal(cache.shadowAlpha, 0.22);
});

// A declared roof casts its eave cell by cell (review 1477): a recess wider than two overhangs stays unshadowed.
test('static shadows: a declared roof casts its eaves, keeping a recess open', async () => {
  const { recordStatic } = await import('../public/static-drawing.js');
  const { arena } = await import('./helpers/arena.js');
  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  // Cells (0,0) and (2,0) of a 40-unit grid, with the middle cell empty: a 40-unit recess between two 12-unit overhangs.
  const roof = { id: 'r', buildingId: 'b', groupId: 'b', bounds: { x: 100, y: 100, w: 120, h: 40 }, origin: { x: 100, y: 100 }, cellSize: 40,
    cells: [{ x: 0, y: 0 }, { x: 2, y: 0 }] };
  const { map } = arena({ cols: 4, rows: 3, buildings: [{ id: 'b', x: 100, y: 100, w: 120, h: 40 }], roofs: [roof] });
  recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art }, new Map(), () => {});
  const calls = cache.shadows[0], rects = calls.filter((_, i) => calls[i - 1] === 'fillRect');
  const covers = (x, y) => rects.some(([rx, ry, rw, rh]) => x >= rx && x <= rx + rw && y >= ry && y <= ry + rh);
  assert.ok(covers(100 - 12, 120) && covers(220 + 12, 120), 'the outer eaves cast');
  assert.ok(!covers(160, 120), 'the middle of the recess stays open');
});
