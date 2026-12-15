import assert from 'node:assert/strict';
import test from 'node:test';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';

// Art parameters, the hybrid (#1698; #1695 comment 24391; 29.4.1 "SVG art"): numbers an artist can see are SVG
// geometry, extracted by name; numbers with no picture are the binding's, and a binding may override an extracted one.
const root = new URL('..', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) { return next(s.startsWith('/shared/') ? ${JSON.stringify(root)} + s.slice(1) : s, c); }`));
const { compileSvgArt, compileSvg } = await import('../public/svg-art.js');
const { ART_BINDINGS, compileCatalog } = await import('../public/art-catalog.js');
const { resolveParams, paramNameProblems, extractParams, polygonSkinWith } = await import('../public/art-params.js');
const { readPolygonSkin, drawPolygon, polygonBounds } = await import('../public/polygon-drawer.js');
const { recordPoint, PointImages, pointBindingSize } = await import('../public/point-drawer.js');
const { themeColors, groundShadowTiers } = await import('../public/palette.js');
const { readRunSkin, recordRun } = await import('../public/run-drawer.js');
const { TileCache } = await import('../public/tile-cache.js');
const { artParamsText } = await import('../tools/lib/art-params-text.js');

const catalog = compileCatalog((id, svg) => readFileSync(new URL(`../public${svg}`, import.meta.url), 'utf8'));

test('public/assets/art/params.json is current with the SVGs and the bindings', () => {
  assert.equal(readFileSync(new URL('../public/assets/art/params.json', import.meta.url), 'utf8'), artParamsText(),
    'stale: run node tools/art-params.mjs and commit public/assets/art/params.json');
});

test('a binding sets only numbers its drawer has: extracted ones it overrides, and its own', () => {
  for (const [id, binding] of Object.entries(ART_BINDINGS)) assert.deepEqual(paramNameProblems(catalog.get(binding.asset), binding), [], id);
  assert.deepEqual(resolveParams(catalog.get('fence-depot'), ART_BINDINGS['run.depot']), { thickness: 10, 'pattern-over.repeat': 14, spacing: 120 });
  const charger = ART_BINDINGS.charger, chargerPad = catalog.get('charger-pad');
  assert.deepEqual(paramNameProblems(chargerPad, { ...charger, params: { spacing: 3 } }), ['params.spacing is not a point parameter']);
  // A body-fitted case takes its size from the body, so its footprint is not the binding's to set.
  assert.deepEqual(paramNameProblems(catalog.get('case-closed'), { ...ART_BINDINGS['container.closed'], params: { 'footprint.width': 60 } }),
    ['params.footprint.width cannot be set: the body sets its size']);
  assert.throws(() => resolveParams(chargerPad, { ...charger, params: { spacing: 3 } }, 'charger'), /art binding charger \(charger-pad\): params\.spacing is not a point parameter/);
});

test('values are checked at the one resolver: finite, sizes positive, a band from before its to; the binding is named', () => {
  const plain = catalog.get('fence-plain'), run = ART_BINDINGS['run.plain'];
  for (const [params, message] of [
    [{ thickness: NaN }, /art binding run\.plain \(fence-plain\): params\.thickness must be a finite number, not NaN/],
    [{ thickness: -4 }, /params\.thickness must be positive, not -4/],
    [{ spacing: 0 }, /params\.spacing must be positive, not 0/],
    [{ spacing: Infinity }, /params\.spacing must be a finite number, not Infinity/],
    [{ spacing: '80' }, /params\.spacing must be a finite number, not 80/],
  ]) assert.throws(() => resolveParams(plain, { ...run, params }, 'run.plain'), message, JSON.stringify(params));
  const vent = ART_BINDINGS['roof.vent'];
  for (const every of [0, 1.5]) {
    assert.throws(() => resolveParams(catalog.get(vent.asset), { ...vent, params: { 'spacing.every': every } }), /positive integer/);
  }
  const polygon = catalog.get('polygon-plain'), binding = ART_BINDINGS['polygon.plain'];
  assert.throws(() => resolveParams(polygon, { ...binding, params: { 'outline.from': 2 } }, 'polygon.plain'), /params\.outline\.from must lie before params\.outline\.to/);
  assert.throws(() => resolveParams(polygon, { ...binding, params: { 'highlight.width': 0 } }, 'polygon.plain'), /params\.highlight\.width must be positive/);
});

test('extracted numbers keep full precision; only the published table rounds', () => {
  const art = compileSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><rect id="gauge" x="0" y="-5.0002" width="40" height="10.0004" fill="none"/></svg>', 'fine.svg');
  assert.equal(extractParams({ art }, 'run').thickness, 10.0004);
});

test('every override draws: run thickness, spacing and repeat; polygon band depth; point footprint', () => {
  // Run: no colliders, so the nominal is the binding's: every rail band spans 16 across, not the gauge's 10.
  const plain = catalog.get('fence-plain');
  const runParams = resolveParams(plain, { ...ART_BINDINGS['run.plain'], params: { thickness: 16, spacing: 50 } }, 'test');
  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  recordRun(cache, { id: 'r', closed: false, points: [{ x: 0, y: 0 }, { x: 200, y: 0 }] }, readRunSkin(plain.art), () => 0, null, runParams);
  const fills = calls => calls.filter((_, i, a) => i % 2 === 1 && a[i - 1] === 'fillPoints').map(([p]) => p);
  const ys = fills(cache.drawings[0]).flatMap(p => p.map(q => q.y));
  assert.ok(Math.max(...ys) > 5.5 && Math.max(...ys) <= 8 + 1e-6, `drawn at 16, not 10: max y ${Math.max(...ys)}`);
  assert.equal(fills(cache.drawings[1]).length, 5, 'posts every 50 or less over 200: the ends and three between');
  // Run: the coil repeats every 28 instead of 14, so half as many turns, each the same size.
  const depot = catalog.get('fence-depot'), coil = repeat => {
    const params = resolveParams(depot, { ...ART_BINDINGS['run.depot'], params: { spacing: 120, ...(repeat ? { 'pattern-over.repeat': repeat } : {}) } }, 'test');
    const c = new TileCache({ make: { graphics: () => ({}) } }, null, {});
    recordRun(c, { id: 'r', closed: false, points: [{ x: 0, y: 0 }, { x: 280, y: 0 }] }, readRunSkin(depot.art), () => 0, 10, params);
    return c.drawings[2].filter((m, i, a) => i % 2 === 0 && m === 'strokePoints').length;
  };
  assert.equal(coil(28) * 2, coil(null), `turns at 28: ${coil(28)}, at 14: ${coil(null)}`);
  // Polygon: the outline band moved inward to 0..3 draws there.
  const poly = catalog.get('polygon-plain'), square = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }];
  const band = params => {
    const calls = []; const g = new Proxy({}, { get: (_, m) => (...args) => { calls.push([m, args]); return g; } });
    drawPolygon(g, square, polygonSkinWith(readPolygonSkin(poly.art), resolveParams(poly, { ...ART_BINDINGS['polygon.plain'], params }, 'test')), () => 0);
    return calls.filter(([m]) => m === 'fillPoints')[1][1][0];
  };
  assert.ok(band({}).some(p => p.y < 0), 'the authored band straddles the edge');
  assert.ok(band({ 'outline.from': 0, 'outline.to': 3 }).every(p => p.y >= -1e-9), 'the overridden band lies inside');
  // Point: the charger pad drawn at a 140×120 footprint instead of 70×60.
  const pad = catalog.get('charger-pad'), boundsAt = params => recordPoint(new TileCache({ make: { graphics: () => ({}) } }, null, {}), pad, ART_BINDINGS.charger, { x: 0, y: 0 }, { ink: themeColors('signature') }, null, params);
  const authored = boundsAt(resolveParams(pad, ART_BINDINGS.charger)), doubled = boundsAt(resolveParams(pad, { ...ART_BINDINGS.charger, params: { 'footprint.width': 140, 'footprint.height': 120 } }, 'test'));
  assert.ok(doubled.w > authored.w * 1.8 && doubled.h > authored.h * 1.8, `${authored.w}×${authored.h} → ${doubled.w}×${doubled.h}`);
  // Dynamic footprint-fitted point (`PointImages.draw` with omitted w/h) uses `resolveParams` overrides too.
  const mineOverride = { ...ART_BINDINGS['trap.mine'], params: { 'footprint.width': 40, 'footprint.height': 40 } };
  assert.deepEqual(pointBindingSize(catalog.get('trap-mine'), mineOverride), { w: 40, h: 40 });
  const prevDoc = globalThis.document;
  const stubCtx = () => ({ setTransform() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {} });
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: stubCtx }) };
  try {
    const keys = new Set(), drawn = [];
    const img = () => ({ texture: { key: '' }, setTexture(k) { this.texture = { key: k }; return this; }, setOrigin() { return this; }, setScale() { return this; }, setPosition() { return this; }, setRotation() { return this; }, setVisible() { return this; }, setTint() { return this; }, setAlpha() { return this; } });
    const scene = { textures: { exists: k => keys.has(k), addCanvas: k => keys.add(k) }, add: { image: (x, y, k) => { const o = img().setTexture(k); drawn.push(o); return o; } } };
    const layer = { add() {}, setVisible() {} };
    new PointImages(scene, layer, layer, catalog).draw(mineOverride, null, null, 0, 0, 0, { ink: themeColors('signature') }, { color: 0, tiers: groundShadowTiers('signature') });
    assert.match(drawn[1].texture.key, /:40x40$/, 'dynamic footprint-fitted PointImages draws at overridden 40x40 size');
  } finally { globalThis.document = prevDoc; }
});

test('an SVG that still carries data-spacing is told where spacing lives now', () => {
  const { errors } = compileSvgArt('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><g id="post" data-spacing="60"/></svg>', 'old.svg');
  assert.match(errors.join(' '), /old\.svg #post: data-spacing is a binding parameter now/);
});

test('a polygon records the box its bands paint: an outward override across a tile edge is replayed by both tiles', () => {
  const poly = catalog.get('polygon-plain'), binding = ART_BINDINGS['polygon.plain'];
  // Review 1491: a square whose right edge is at x = 490 with its outline band moved 29–32 units outside.
  const skin = polygonSkinWith(readPolygonSkin(poly.art), resolveParams(poly, { ...binding, params: { 'outline.from': -32, 'outline.to': -29 } }, 'test'));
  const acute = [{ x: 100, y: 100 }, { x: 300, y: 110 }, { x: 100, y: 120 }];
  for (const points of [[{ x: 450, y: 100 }, { x: 490, y: 100 }, { x: 490, y: 140 }, { x: 450, y: 140 }], acute]) {
    const calls = []; const g = new Proxy({}, { get: (_, m) => (...args) => { calls.push([m, args]); return g; } });
    drawPolygon(g, points, skin, () => 0);
    const box = polygonBounds(points, skin);
    // Every vertex drawn lies in the box; a stroke's vertices lie a stroke width inside it.
    let width = 0;
    for (const [m, args] of calls) {
      if (m === 'lineStyle') width = args[0];
      if (m === 'fillPoints' || m === 'strokePoints') for (const p of args[0]) {
        const pad = m === 'strokePoints' ? width : 0;
        assert.ok(p.x - pad >= box.x - 1e-9 && p.x + pad <= box.x + box.w + 1e-9 && p.y - pad >= box.y - 1e-9 && p.y + pad <= box.y + box.h + 1e-9, `${m} (${p.x}, ${p.y}) in ${JSON.stringify(box)}`);
      }
    }
  }
  const square = [{ x: 450, y: 100 }, { x: 490, y: 100 }, { x: 490, y: 140 }, { x: 450, y: 140 }], box = polygonBounds(square, skin);
  assert.ok(box.x + box.w >= 522 - 1e-9, `reaches the band at x = 522: ${box.x + box.w}`);
  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  cache.record(box.x - 1, box.y - 1, box.x + box.w + 1, box.y + box.h + 1);
  assert.deepEqual(['0,0', '1,0'].map(key => cache.drawingsByCell.get(key)?.includes(0) ?? false), [true, true], 'both tiles replay it');
});
