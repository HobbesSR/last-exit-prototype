import assert from 'node:assert/strict';
import test from 'node:test';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';

// The browser modules import `/shared/...` by served path; point that at the repository for Node.
const root = new URL('..', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) { return next(s.startsWith('/shared/') ? ${JSON.stringify(root)} + s.slice(1) : s, c); }`));
const { TileCache, SHADOW_FLOOR } = await import('../public/tile-cache.js');
const { drawObstacle } = await import('../public/static-drawing.js');
const { themeColors, groundShadowTiers, groundShadowTier } = await import('../public/palette.js');
const { SHADOW_TIERS, shadowPad, obstacleShadowTier } = await import('../public/ground-shadow.js');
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

test('wall tiles track the four-pixel face cutoff, detail and quantized stroke independently', () => {
  const graphics = { clear() { return this; }, setScale() { return this; } };
  const texture = {
    ...graphics, setOrigin() { return this; }, setVisible() {}, draw() {}, destroy() {},
  };
  const cache = new TileCache({
    make: { graphics: () => graphics }, add: { renderTexture: () => texture },
  }, { addAt() {} }, {});
  const builds = [];
  cache.recordWall({ x: 200, y: 200, w: 100, h: 14 }, 14, (_, width, merged, detailed) => {
    builds.push([width, merged, detailed]);
  });
  const update = zoom => cache.update({ width: 100, height: 100, scrollX: 200, scrollY: 150, zoom });
  for (const zoom of [0.4, 0.399, 0.398, 0.4]) update(zoom);
  assert.deepEqual(builds.splice(0), [[4, false, false], [4, true, false], [4, false, false]]);

  for (const zoom of [0.5, 0.501, 0.55]) update(zoom);
  assert.deepEqual(builds.splice(0), [[4, false, false], [4, false, true]]);

  // Same 19/16 resolution, different quarter-texel steps.
  update(1.13);
  update(1.18);
  assert.deepEqual(builds.splice(0), [[52 / 19, false, true], [48 / 19, false, true]]);

  // At arena zoom a small change in world width stays in the same tile step.
  update(0.19);
  update(0.2);
  assert.deepEqual(builds, [[5, true, false]]);
});

// Ground-sitting shadows (#1695 slice 1, #1721): who casts, from what, and in which named height tier.
test('static shadows: buildings cast in roof tier, free-standing objects in wall or prop tier, un-dilated', async () => {
  const { recordStatic } = await import('../public/static-drawing.js');
  const { arena } = await import('./helpers/arena.js');
  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  const { map } = arena({ cols: 4, rows: 3, buildings: [{ id: 'b', x: 100, y: 100, w: 200, h: 100 }], obstacles: [
    { id: 'wall', kind: 'building', buildingId: 'b', x: 100, y: 100, w: 200, h: 18 },
    { id: 'pane', kind: 'window', x: 400, y: 100, w: 40, h: 10 },
    { id: 'tree', kind: 'tree', x: 450, y: 200, r: 20 },
    { id: 'crate', kind: 'crate', color: 0, x: 500, y: 300, w: 40, h: 40 },
  ] });
  recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art }, new Map(), () => {});
  const tiers = cache.shadowTier.slice();
  assert.deepEqual(tiers, ['roof', SHADOW_FLOOR, 'wall', 'prop'], 'the building wall piece and the window cast nothing');
  const fill = calls => calls.find((_, i) => i > 0 && ['fillRect', 'fillRoundedRect'].includes(calls[i - 1]));
  // The roof visual eave is capped at 6 on every side; recorded un-dilated so the tile cache widens the merged tier uniformly.
  const [fx, fy, fw, fh] = fill(cache.shadows[0]);
  assert.deepEqual([fx, fy, fw, fh], [94, 94, 212, 112]);
  // The crate's outlined box (2 proud) is recorded un-dilated about its centre (520, 320).
  const [x, y, w, h] = fill(cache.shadows[3]);
  assert.deepEqual([x + w / 2, y + h / 2], [520, 320], 'centred: no drop offset');
  assert.deepEqual([w, h], [44, 44], 'un-dilated outlined box; tile cache dilates uniformly by tier');
  assert.notEqual(cache.layerOf[0], cache.layerOf.at(-1), 'the ground fill and the last obstacle lie in different layers');
  assert.deepEqual(cache.shadowTiers, groundShadowTiers('signature'));
});

test('shadow tier table: every tier resolves to width, softness and alpha; unknown tier throws', () => {
  for (const tier of SHADOW_TIERS) {
    const spec = groundShadowTier('signature', tier);
    assert.ok(spec.width > 0 && spec.softness > 0 && spec.alpha > 0 && spec.alpha <= 1, `${tier}: valid spec`);
    assert.ok(shadowPad(spec) >= spec.width + spec.softness * 2, `${tier}: pad covers dilation + blur tail`);
  }
  assert.ok(groundShadowTier('signature', 'roof').width > groundShadowTier('signature', 'wall').width);
  assert.ok(groundShadowTier('signature', 'wall').width > groundShadowTier('signature', 'prop').width);
  assert.throws(() => groundShadowTier('signature', 'bogus'), /Unknown ground shadow tier/);
  assert.equal(obstacleShadowTier({ kind: 'tree' }), 'wall');
  assert.equal(obstacleShadowTier({ kind: 'rock' }), 'wall');
  assert.equal(obstacleShadowTier({ kind: 'crate' }), 'prop');
  assert.equal(obstacleShadowTier({ kind: 'window' }), null);
});

// A declared roof casts its eave cell by cell (review 1477): a recess wider than two overhangs stays unshadowed.
test('static shadows: a declared roof casts its eaves, keeping a recess open', async () => {
  const { recordStatic } = await import('../public/static-drawing.js');
  const { arena } = await import('./helpers/arena.js');
  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  // Cells (0,0) and (2,0) of a 40-unit grid, with the middle cell empty: a 40-unit recess between two 6-unit visual overhangs.
  const roof = { id: 'r', buildingId: 'b', groupId: 'b', bounds: { x: 100, y: 100, w: 120, h: 40 }, origin: { x: 100, y: 100 }, cellSize: 40,
    cells: [{ x: 0, y: 0 }, { x: 2, y: 0 }] };
  const { map } = arena({ cols: 4, rows: 3, buildings: [{ id: 'b', x: 100, y: 100, w: 120, h: 40 }], roofs: [roof] });
  recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art }, new Map(), () => {});
  const calls = cache.shadows[0], rects = calls.filter((_, i) => calls[i - 1] === 'fillRect');
  const covers = (x, y) => rects.some(([rx, ry, rw, rh]) => x >= rx && x <= rx + rw && y >= ry && y <= ry + rh);
  assert.ok(covers(100 - 6, 120) && covers(220 + 6, 120), 'the outer eaves cast');
  assert.ok(!covers(160, 120), 'the middle of the recess stays open');
});


test('overhead pen refreshes within a resolution bucket and preserves its fade', () => {
  const graphics = { clear() { return this; }, setScale() { return this; } };
  const texture = { ...graphics, setOrigin() { return this; }, setVisible() { return this; }, setAlpha() { return this; },
    setPosition() {}, setCrop() {}, draw() {}, destroy() {} };
  const cache = new TileCache({ make: { graphics: () => graphics }, add: { renderTexture: () => texture } }, null, { roof: { add() {} } });
  const bounds = { x: 200, y: 200, w: 100, h: 100 };
  const group = cache.group('roof:test', 'roof', bounds);
  group.alpha = 0.5;
  const widths = [];
  cache.recordWall(bounds, Infinity, (_, width) => widths.push(width), 'roof:test');
  for (const zoom of [1.13, 1.18]) cache.update({ width: 100, height: 100, scrollX: 200, scrollY: 150, zoom });
  assert.deepEqual(widths, [52 / 19, 48 / 19]);
  assert.equal(group.alpha, 0.5);
});
