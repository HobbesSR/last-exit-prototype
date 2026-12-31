import assert from 'node:assert/strict';
import test from 'node:test';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';

// The editor round trip (#1698; 29.4.1 "SVG art"; #1695 comment 24390). `tools/inkscape-roundtrip.mjs` had Inkscape
// make one artist-style edit to each pilot asset and save it as Inkscape SVG and as plain SVG; the exports are
// committed. This holds what the compiler and drawers read from them, with no Inkscape needed.
const root = new URL('..', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) { return next(s.startsWith('/shared/') ? ${JSON.stringify(root)} + s.slice(1) : s, c); }`));
const { compileSvgArt, compileSvg, part, boundsOf, nodesOf, unroledShapes } = await import('../public/svg-art.js');
const { readPolygonSkin } = await import('../public/polygon-drawer.js');
const { readRunSkin } = await import('../public/run-drawer.js');
const { readOverdrawSkin } = await import('../public/overdraw-drawer.js');
const { fitPoint } = await import('../public/point-drawer.js');
const { ART_ASSETS } = await import('../public/art-catalog.js');

const dir = new URL('./fixtures/art/inkscape/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
const source = asset => compileSvg(readFileSync(new URL(`../public/assets/art/${asset}.svg`, import.meta.url), 'utf8'), `${asset}.svg`);
const exported = (asset, edit, kind) => compileSvgArt(readFileSync(new URL(`${asset}--${edit}--${kind}.svg`, dir), 'utf8'), `${asset}--${edit}--${kind}.svg`);
const near = (a, b, e = 1e-3) => Math.abs(a - b) < e;
const sameBox = (a, b, e = 1e-3) => near(a.x, b.x, e) && near(a.y, b.y, e) && near(a.w, b.w, e) && near(a.h, b.h, e);
const movedBand = (art, src, id) => {
  const band = skin => readPolygonSkin(skin).bands.find(item => item.id === id);
  const a = band(art), b = band(src);
  if (a.kind === 'line') assert.ok(near(a.d, b.d + 1), `${id} moved one unit`);
  else assert.ok(near(a.d0, b.d0 + 1) && near(a.d1, b.d1 + 1), `${id} moved one unit`);
};

test('every catalog asset has an editor round trip, and every edit has an expectation', () => {
  const edited = new Set(manifest.edits.map(e => e.asset));
  assert.deepEqual(Object.keys(ART_ASSETS).filter(id => !edited.has(id)), [], 'assets with no edit in tools/inkscape-roundtrip.mjs');
  assert.deepEqual(manifest.edits.map(e => `${e.asset}/${e.edit}`).filter(k => !EXPECT[k]), [], 'edits with no expectation');
});

/** What each edit should change; everything else must read as the source does. */
const EXPECT = {
  'charger-pad/resave': (art, src) => {
    const a = fitPoint(art, { x: 0, y: 0, w: 70, h: 60 }).bounds, b = fitPoint(src, { x: 0, y: 0, w: 70, h: 60 }).bounds;
    assert.ok(sameBox(a, b), 'the same fitted layout');
  },
  'case-closed/raise-handle': art => {
    assert.ok(near(boundsOf(part(art, 'handle')).y, -15), 'the handle moved up one unit');
    assert.equal(part(art, 'handle').data.fit, 'pin-n', 'its fit rule survives');
  },
  'case-starred-closed/grow-star': (art, src) => {
    const a = boundsOf(part(art, 'star')), b = boundsOf(part(src, 'star'));
    assert.ok(near(a.w, b.w * 1.2, 0.01) && near(a.h, b.h * 1.2, 0.01), `the star grew 1.2: ${a.w} vs ${b.w}`);
    assert.equal(part(art, 'star').data.fit, 'pin', 'its fit rule survives');
  },
  'case-open/lower-lid': (art, src) => {
    assert.ok(near(boundsOf(part(art, 'lid')).y, boundsOf(part(src, 'lid')).y + 1), 'the lid moved down one unit');
    assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint'))), 'the footprint stays');
  },
  'polygon-plain/move-outline-band': art => {
    const band = readPolygonSkin(art).bands.find(b => b.id === 'outline');
    assert.ok(near(band.d0, -0.5) && near(band.d1, 2.5), `the band moved one unit inward: ${band.d0}..${band.d1}`);
  },
  'wall-building/move-wall-face': (art, src) => movedBand(art, src, 'wall-face'),
  'wall-ruin/move-ruin-edge': (art, src) => movedBand(art, src, 'ruin-edge'),
  'ground-surface/move-fill': (art, src) => {
    assert.ok(near(boundsOf(part(art, 'fill')).y, boundsOf(part(src, 'fill')).y + 1), 'the swatch moved one unit');
    assert.deepEqual(readPolygonSkin(art).fill, readPolygonSkin(src).fill, 'the polygon fill remains the same');
  },
  'ground-curb/move-curb': (art, src) => movedBand(art, src, 'curb'),
  'ground-hazard/move-warning-edge': (art, src) => movedBand(art, src, 'warning-edge'),
  'ground-void/move-coping': (art, src) => movedBand(art, src, 'coping'),
  'fence-plain/thicker-rail': (art, src) => {
    // The rail is a band read from its geometry: scaled about its centre, it is 1.2 times as deep.
    const band = s => { const ys = readRunSkin(s).rail.find(i => i.node.id === 'rail-north').shape.subpaths[0].points.map(p => p.y); return Math.max(...ys) - Math.min(...ys); };
    assert.ok(near(band(art), band(src) * 1.2, 0.01), `rail depth ${band(art)} vs ${band(src)}`);
  },
  'fence-depot/thicker-gauge': art => assert.ok(near(readRunSkin(art).thickness, 12), 'the gauge scaled 1.2'),
  'fence-depot/move-leaf': (art, src) => {
    const a = boundsOf(part(art, 'leaf-w')), b = boundsOf(part(src, 'leaf-w'));
    assert.ok(near(a.x, b.x + 2) && near(a.y, b.y), 'the leaf moved two units along');
  },
  'fence-depot/group-top-rail': art => assert.deepEqual(readRunSkin(art).railOver.map(i => i.node.id), ['top-rail-line'], 'still read inside its new group'),
  'fence-depot/post-to-path': (art, src) => {
    assert.ok(sameBox(boundsOf(part(art, 'post-body')), boundsOf(part(src, 'post-body')), 0.01), 'the converted path keeps the circle');
  },
  'gate-door-closed/move-handle': (art, src) => {
    assert.ok(near(boundsOf(part(art, 'handle')).x, boundsOf(part(src, 'handle')).x - 2), 'the handle moved left two units');
    assert.equal(part(art, 'handle').data.fit, 'pin-e', 'its pin-e fit survives');
  },
  'gate-door-open/scale-leaf': (art, src) => {
    const a = boundsOf(part(art, 'leaf')), b = boundsOf(part(src, 'leaf'));
    assert.ok(near(a.w, b.w * 1.1, 0.02), 'the leaf scaled');
    assert.equal(part(art, 'leaf').data.fit, 'pin-w', 'its pin-w fit survives');
  },
  'gate-exit-closed/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'gate-exit-unknown/move-badge': (art, src) => assert.ok(near(boundsOf(part(art, 'badge-dot')).y, boundsOf(part(src, 'badge-dot')).y + 1)),
  'gate-exit-open/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'trap-mine/grow-core': (art, src) => assert.ok(near(boundsOf(part(art, 'core')).w, boundsOf(part(src, 'core')).w * 1.25, 0.02)),
  'trap-spider/move-eye': (art, src) => assert.ok(near(boundsOf(part(art, 'eye')).x, boundsOf(part(src, 'eye')).x + 1)),
  'trap-hatch/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'trap-turret-base/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'trap-turret-barrel/move-shine': (art, src) => assert.ok(near(boundsOf(part(art, 'shine')).x, boundsOf(part(src, 'shine')).x + 1)),
  'trap-flame-base/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'trap-flame-nozzle/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'concrete-barrier/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'sensor-node/grow-core': (art, src) => assert.ok(near(boundsOf(part(art, 'core')).w, boundsOf(part(src, 'core')).w * 1.25, 0.02)),
  'prop-circle-fill/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'prop-circle-rim/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'prop-box-fill/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'prop-box-rim/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'pickup-badge/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'pickup-pistol/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'pickup-rifle/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'pickup-shotgun/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'pickup-smg/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'pickup-ammo-pistol/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'pickup-ammo-automatic/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'pickup-ammo-shotgun/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'pickup-cell/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'pickup-medkit/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'pickup-bandage/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'pickup-shield-projector/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'pickup-stun-pulse/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'pickup-dash/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'pickup-explosive-grenade/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'pickup-flashbang/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'pickup-concussion-grenade/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'pickup-throwing-star/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'pickup-grappling-hook/resave': (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  'pickup-access/move-blade': (art, src) => assert.ok(near(boundsOf(part(art, 'blade')).x, boundsOf(part(src, 'blade')).x + 1)),
  'pickup-unknown/grow-triangle': (art, src) => assert.ok(near(boundsOf(part(art, 'triangle')).w, boundsOf(part(src, 'triangle')).w * 1.1, 0.02)),
  ...Object.fromEntries(['run-pipe', 'run-hedge', 'run-ruin', 'run-trim', 'awning'].map(id => [
    id + '/thicker-gauge', (art, src) => assert.ok(near(readRunSkin(art).thickness, readRunSkin(src).thickness * 1.2, 0.01), 'the gauge scaled 1.2'),
  ])),
  'roof/move-eave': (art, src) => movedBand(art, src, 'eave'),
  'roof-vent/move-louvers': (art, src) => assert.ok(near(boundsOf(part(art, 'louvers')).y, boundsOf(part(src, 'louvers')).y + 1)),
  'roof-sign/move-stripe': (art, src) => assert.ok(near(boundsOf(part(art, 'stripe')).y, boundsOf(part(src, 'stripe')).y - 1)),
  'masonry-break/grow-chunk': (art, src) => {
    const chunk = a => readOverdrawSkin(a).get('chunk', 'piece')[0];
    assert.ok(near(chunk(art).r, chunk(src).r * 1.2, 0.15), 'the chunk grew 1.2');
  },
  'rubble-skins/grow-plank': (art, src) => {
    const plank = a => readOverdrawSkin(a).get('waste-big', 'piece')[0];
    assert.ok(near(plank(art).r, plank(src).r * 1.2, 0.15), 'the plank grew 1.2');
  },
  'roof-torn/move-eave': (art, src) => assert.ok(near(boundsOf(part(art, 'eave-1')).y, boundsOf(part(src, 'eave-1')).y + 2) && readOverdrawSkin(art).get('eave', 'strip').length === 4, 'the part moved with its frame and keeps its contract'),
  'tree-canopy/grow-mid': (art, src) => assert.ok(near(boundsOf(part(art, 'mid')).w, boundsOf(part(src, 'mid')).w * 1.1, 0.25)),
  'mark-impact-crater/grow-core': (art, src) => assert.ok(near(boundsOf(part(art, 'core')).w, boundsOf(part(src, 'core')).w * 1.2, 0.25)),
  ...Object.fromEntries([
    'mark-patch-repair', 'mark-pavement-crack', 'mark-vegetation-patch', 'mark-drain-stain',
    'derelict-car', 'car-hatchback', 'car-sedan', 'car-pickup', 'car-van', 'car-open-hatchback', 'car-open-sedan', 'car-open-pickup', 'car-open-van', 'crane-tracks', 'crane-boom',
    'bed-made', 'bed-slept', 'bed-stripped', 'lockers-shut', 'lockers-open', 'lockers-dented', 'desk-computer', 'desk-paperwork', 'desk-ransacked', 'table-bare', 'table-meal', 'table-cards', 'shelves-boxes', 'shelves-tins', 'shelves-sparse',
    'mark-floor-stain', 'mark-faded-panel', 'mark-scorch-group',
    'decal-window', 'decal-window-broken', 'decal-door-hut', 'freight-hinge', 'decal-door-freight', 'decal-door-depot', 'decal-door-compound', 'decal-door-plain',
  ].map(id => [
    `${id}/resave`, (art, src) => assert.ok(sameBox(boundsOf(part(art, 'footprint')), boundsOf(part(src, 'footprint')))),
  ])),
};

for (const { asset, edit } of manifest.edits) for (const kind of ['inkscape', 'plain']) test(`${manifest.inkscape}: ${asset} after "${edit}", saved as ${kind} SVG`, () => {
  const { art, errors } = exported(asset, edit, kind);
  assert.deepEqual(errors, [], 'the whitelist reads the export');
  const src = source(asset);
  // Converting a shape to a path drops its data-* attributes (Inkscape 1.4.2): the validator must name the shape.
  if (edit === 'post-to-path') assert.deepEqual(unroledShapes(art.root), ['post-body'], 'the lost roles are caught, naming the element');
  else assert.deepEqual(unroledShapes(art.root), [], 'every painted shape keeps its role');
  // Every id and data-* attribute in the source survives, unless the edit replaced the element.
  for (const node of nodesOf(src.root)) if (node.id) {
    const after = part(art, node.id);
    assert.ok(after, `#${node.id} survives`);
    const expected = node.data;
    if (!(edit === 'post-to-path' && node.id === 'post-body')) assert.deepEqual(after.data, expected, `#${node.id}'s data-* attributes`);
  }
  EXPECT[`${asset}/${edit}`](art, src);
});
