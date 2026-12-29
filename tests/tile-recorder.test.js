import assert from 'node:assert/strict';
import test from 'node:test';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';

// The browser modules import `/shared/...` by served path; point that at the repository for Node.
const root = new URL('..', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) { return next(s.startsWith('/shared/') ? ${JSON.stringify(root)} + s.slice(1) : s, c); }`));
const { TileCache, SHADOW_FLOOR } = await import('../public/tile-cache.js');
const { drawObstacle, wallColor } = await import('../public/static-drawing.js');
const { readPolygonSkin } = await import('../public/polygon-drawer.js');
const { silhouetteWidth } = await import('../public/silhouette-pen.js');
const { themeColors, groundShadowTiers, groundShadowTier } = await import('../public/palette.js');
const { SHADOW_TIERS, shadowPad, obstacleShadowTier } = await import('../public/ground-shadow.js');
const { compileCatalog } = await import('../public/art-catalog.js');
const art = compileCatalog((_id, svg) => readFileSync(new URL(svg.slice(1), new URL('../public/', import.meta.url)), 'utf8'));

/** Hold a camera until the cache has drawn its exact zoom. */
function settle(cache, camera) {
  for (let i = 0; i < 200; i++) { cache.update(camera); if (cache.settled) return; }
  assert.fail(`the tiles for ${camera.zoom}x never settled`);
}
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
    ...graphics, setOrigin() { return this; }, setVisible() { return this; }, setAlpha() { return this; }, beginDraw() { return this; }, batchDraw() {}, endDraw() {}, destroy() {},
  };
  const cache = new TileCache({
    make: { graphics: () => graphics }, add: { renderTexture: () => texture },
  }, { addAt() {}, sendToBack() {}, moveTo() {} }, {});
  const builds = [];
  cache.recordWall({ x: 200, y: 200, w: 100, h: 14 }, 14, (_, width, merged, detailed) => {
    builds.push([width, merged, detailed]);
  });
  const update = zoom => settle(cache, { width: 100, height: 100, scrollX: 200, scrollY: 150, zoom });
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
    setPosition() {}, setCrop() {}, beginDraw() { return this; }, batchDraw() {}, endDraw() {}, destroy() {} };
  const cache = new TileCache({ make: { graphics: () => graphics }, add: { renderTexture: () => texture } }, null, { roof: { add() {} } });
  const bounds = { x: 200, y: 200, w: 100, h: 100 };
  const group = cache.group('roof:test', 'roof', bounds);
  group.alpha = 0.5;
  const widths = [];
  cache.recordWall(bounds, Infinity, (_, width) => widths.push(width), 'roof:test');
  for (const zoom of [1.13, 1.18]) settle(cache, { width: 100, height: 100, scrollX: 200, scrollY: 150, zoom });
  assert.deepEqual(widths, [52 / 19, 48 / 19]);
  assert.equal(group.alpha, 0.5);
});

// Zooming (#1742): the ground on screen is one set of tiles, replaced whole. Rasterising is slowed to a tile a frame.
function zoomScene() {
  const ground = [];
  const graphics = { clear() { return this; }, setScale() { return this; }, fillRect() { return this; } };
  const world = {
    addAt(texture, at) { ground.splice(at, 0, texture); },
    moveTo(texture, at) { ground.splice(ground.indexOf(texture), 1); ground.splice(at, 0, texture); },
    sendToBack(texture) { ground.splice(ground.indexOf(texture), 1); ground.unshift(texture); },
  };
  const cache = new TileCache({ make: { graphics: () => graphics }, add: { renderTexture: (x, y, width, height) => {
    const texture = { x, y, width, height, visible: true, alpha: 1, scale: 1, clear() { return this; }, setOrigin() { return this; }, beginDraw() { return this; }, batchDraw() {}, endDraw() {},
      setScale(scale) { this.scale = scale; return this; }, setVisible(visible) { this.visible = visible; return this; },
      setAlpha(alpha) { this.alpha = alpha; return this; },
      destroy() { ground.splice(ground.indexOf(this), 1); } };
    return texture;
  } } }, world, {});
  cache.record(0, 0, 16384, 8192).fillRect(0, 0, 16384, 8192);
  const rasterise = cache.rasterise;
  let clock = 0;
  cache.rasterise = function (...args) { clock += 9; return rasterise.apply(this, args); };
  const at = (x, y) => ground.findLast(t => t.visible && x >= t.x && y >= t.y && x < t.x + t.width * t.scale && y < t.y + t.height * t.scale);
  /** How much of the void shows through the ground at a point: 0 behind any opaque tile. */
  const bare = (x, y) => ground.filter(t => t.visible && x >= t.x && y >= t.y && x < t.x + t.width * t.scale && y < t.y + t.height * t.scale)
    .reduce((left, t) => left * (1 - t.alpha), 1);
  /** Step one frame; the texel sizes of the ground drawn over the view, with 0 for a hole. */
  const frame = (zoom, x = 8192, y = 4096) => {
    const now = performance.now; performance.now = () => clock;
    try { cache.update({ width: 1000, height: 500, scrollX: x - 500, scrollY: y - 250, zoom }); } finally { performance.now = now; }
    const seen = new Set();
    for (let i = 0; i <= 20; i++) for (let j = 0; j <= 10; j++) {
      const wx = x + (i / 20 - 0.5) * 990 / zoom, wy = y + (j / 10 - 0.5) * 490 / zoom;
      if (wx > 0 && wy > 0 && wx < 16384 && wy < 8192) seen.add(bare(wx, wy) > 0 ? 0 : at(wx, wy).scale);
    }
    return [...seen];
  };
  const hold = (zoom, x, y) => { for (let i = 0; i < 300; i++) { const seen = frame(zoom, x, y); if (cache.settled) return seen; } assert.fail('never settled'); };
  /** Spend each frame's budget without finishing a tile, until the returned function is called. */
  const stall = () => { const build = cache.rasterise; cache.rasterise = () => { clock += 9; }; return () => { cache.rasterise = build; }; };
  return { cache, ground, frame, hold, stall };
}

test('zooming in keeps one whole set of tiles on screen until its replacement is complete', () => {
  const { cache, ground, frame, hold } = zoomScene();
  assert.deepEqual(hold(0.1), [8], 'the whole arena at 2/16');
  const shown = [];
  for (let i = 1; i <= 120; i++) {
    const seen = frame(0.1 * 10 ** (i / 120));
    assert.ok(seen.length === 1 && seen[0] > 0, `frame ${i} shows ${seen}`);
    if (shown.at(-1) !== seen[0]) shown.push(seen[0]);
  }
  assert.ok(shown.length > 2 && shown.length < 8, `a few whole swaps, not one per zoom step: ${shown}`);
  assert.deepEqual(hold(1), [1], 'a still camera gets a texel per pixel');
  assert.equal(new Set(cache.sets().flatMap(s => [...s.tiles.values()].map(t => t.texture).filter(Boolean))).size, ground.length, 'replaced tiles are released');
});

test('zooming out or cutting away never shows a hole once the arena has been seen', () => {
  const { frame, hold } = zoomScene();
  hold(0.1); hold(1);
  for (let i = 1; i <= 60; i++) assert.ok(!frame(10 ** (-i / 60)).includes(0), `hole on frame ${i}`);
  assert.deepEqual(hold(0.1), [8]);
  hold(1);
  assert.ok(!frame(0.1).includes(0), 'the arena is still held, so a cut back to it is immediate');
  for (let i = 0; i < 40; i++) assert.ok(!frame(1, 3000, 2000).includes(0), 'a cut to a close view elsewhere');
});

test('a small zoom scales the tiles, and redraws them only when it stops', () => {
  const { cache, frame, hold } = zoomScene();
  hold(1);
  let builds = 0; const rasterise = cache.rasterise;
  cache.rasterise = function (...args) { builds++; return rasterise.apply(this, args); };
  for (let i = 1; i <= 30; i++) frame(1 + i * 0.01);
  assert.equal(builds, 0); assert.equal(cache.settled, false, 'a capture must not mistake scaled tiles for finished ones');
  assert.deepEqual(hold(1.3), [16 / 21]);
});

test('new art fades in over what it replaces, never through to the void', () => {
  const { ground, frame, hold } = zoomScene();
  hold(1);
  const alphas = [];
  for (let i = 0; i < 80; i++) {
    assert.ok(!frame(1.3).includes(0), `frame ${i} shows the void`);
    alphas.push(Math.max(0, ...ground.filter(t => t.visible && t.scale === 16 / 21).map(t => t.alpha)));
  }
  const steps = alphas.slice(1).map((a, i) => a - alphas[i]);
  assert.ok(alphas.at(-1) === 1 && steps.every(step => step >= 0 && step < 0.1), `one even fade: ${alphas.filter(a => a > 0 && a < 1).map(a => a.toFixed(2))}`);
  assert.ok(ground.every(t => t.scale === 16 / 21), 'the replaced tiles are released after it');
});

test('a wall keeps its colors as it thins (11.2.2)', () => {
  const skin = readPolygonSkin(art.get('wall-building').art);
  const drawn = (zoom, detailed, thickness) => {
    const width = silhouetteWidth(zoom), merged = thickness < width + 4 / zoom, paint = { surface: 0x9a6a50, 'surface.outline': 0x1b2026, 'surface.accent': 0xd8b070 };
    const outline = skin.bands.find(b => b.id === 'outline'), stripes = skin.bands.filter(b => b !== outline);
    const color = wallColor(skin, outline, stripes, role => paint[role], thickness)(width, merged, detailed);
    // The mean over the wall's drawn width: contour, then stripes, then face.
    const ink = Math.min(2 * width, thickness + width), stripe = detailed && !merged ? 2 * stripes[0].width : 0, face = thickness + width - ink - stripe;
    return [16, 8, 0].map(shift => [['surface.outline', ink], ['surface.accent', stripe], ['surface', face]]
      .reduce((sum, [role, share]) => sum + (color(role) >> shift & 255) * share, 0) / (thickness + width));
  };
  // At whole-arena zoom the pen is wider than the wall, and covers all of it.
  for (const thickness of [12, 9]) {
    const near = drawn(1.12, true, thickness);
    for (const zoom of [0.45, 0.3, 0.2, 0.15, 0.1, 0.0625]) for (const [i, channel] of drawn(zoom, false, thickness).entries())
      assert.ok(Math.abs(channel - near[i]) < 12, `${thickness} thick, ${zoom}x channel ${i}: ${channel.toFixed(0)} against ${near[i].toFixed(0)} at play zoom`);
  }
});

test('a camera that stops at another tile size before its replacement has a tile starts a new one', () => {
  const { cache, frame, hold, stall } = zoomScene();
  // Near the origin, where a tile of either size has the same small coordinates and is not released as far away.
  hold(0.6, 1000, 500);
  // Nothing gets built while the camera cuts to one tile size and comes to rest at the next.
  const resume = stall();
  frame(0.38, 1000, 500);
  for (let i = 0; i < 20; i++) frame(0.24, 1000, 500);
  resume();
  hold(0.24, 1000, 500);
  assert.deepEqual([...new Set([...cache.tiles.values()].map(t => t.level))], [1], 'no tile of the other size is left behind');
  assert.ok([...cache.tiles.values()].every(t => t.empty || t.resolution > 0), 'and none is left unbuilt');
});

test('ground the backdrop already shows stays opaque when the new set takes it over', () => {
  const { cache, frame, hold } = zoomScene();
  hold(1);
  let covered = false;
  for (let i = 0; i < 160; i++) {
    // The second zoom is the one the backdrop was drawn for, reached with the replacement partly built.
    const whole = !frame(i < 35 ? 0.11 : 0.125).includes(0);
    assert.ok(whole || !covered, `frame ${i} shows the void again`);
    covered ||= whole;
  }
  assert.ok(covered && cache.settled);
});

test('the map light covers ground and objects, what shines is drawn over it, and a sign over both (29.4.2)', () => {
  const order = [], graphics = { clear() { return this; }, setScale() { return this; }, fillRect(name) { order.push(name); return this; } };
  const image = { setOrigin() { return this; }, setBlendMode(mode) { this.mode = mode; return this; }, setScale() { return this; }, destroy() {} };
  const texture = { clear() { return this; }, setScale() { return this; }, setOrigin() { return this; }, destroy() {},
    beginDraw() { return this; }, batchDraw(item) { if (item === image) order.push(image.mode); }, endDraw() { order.push('copy'); } };
  globalThis.ImageData ??= class {};
  const cache = new TileCache({
    make: { graphics: () => graphics, image: () => image }, add: { renderTexture: () => texture },
    renderer: { gl: {}, setBlendMode: mode => order.push(mode), addBlendMode: () => 'BRIGHT' },
    textures: { exists: () => false, createCanvas: () => ({ getContext: () => ({ putImageData() {} }), refresh() {} }), remove() {} },
  }, { addAt() {} }, {});
  cache.recordSign(0, 0, 10, 10).fillRect('sign');
  cache.recordShine(0, 0, 10, 10).fillRect('shine');
  cache.record(0, 0, 10, 10).fillRect('object');
  cache.recordGround(0, 0, 10, 10).fillRect('ground');
  const draw = () => { order.length = 0; cache.rasterise({ level: 0, tx: 0, ty: 0, group: null }, 1, {}); return [...order]; };
  cache.ground = () => [texture];
  cache.setLight({ size: 24, cols: 1, rows: 1, data: new Uint8ClampedArray(4), neutral: false });
  assert.deepEqual(draw(), ['ground', 'object', 'MULTIPLY', 0, 'shine', 'sign', 'copy'], 'and the copy to the tile is a plain blend');
  cache.setLight({ size: 24, cols: 1, rows: 1, data: new Uint8ClampedArray(4), neutral: false, bright: true });
  assert.deepEqual(draw(), ['ground', 'object', 'BRIGHT', 0, 'shine', 'sign', 'copy']);
  cache.setLight({ neutral: true });
  assert.deepEqual(draw(), ['ground', 'object', 'shine', 'sign', 'copy']);
});

test('light textures replace what a torn-down scene left, and go when the cache resets', () => {
  const live = new Map(), blank = { getContext: () => ({ putImageData() {} }), refresh() {} };
  // Phaser's manager belongs to the game: it answers null for a key that is taken.
  const textures = { exists: key => live.has(key), get: key => live.get(key), remove: key => live.delete(key), createCanvas: key => live.has(key) ? null : (live.set(key, blank), blank) };
  const image = { setOrigin() { return this; }, destroy() {} };
  const baked = { cols: 1, rows: 1, size: 32, data: new Uint8ClampedArray(4), neutral: false, bright: false };
  const had = globalThis.ImageData; globalThis.ImageData = class {};
  try {
    const open = () => { const cache = new TileCache({ textures, make: { graphics: () => ({}), image: () => image } }, null, {}); cache.setLight(baked, { ...baked }); return cache; };
    open();
    const cache = open();
    assert.equal(live.size, 2);
    cache.fineImage = (cache.canvasTexture('tile-cache-light-fine', 1, 1), image);
    cache.reset();
    assert.deepEqual([live.size, cache.fineImage], [0, null]);
  } finally { globalThis.ImageData = had; }
});
