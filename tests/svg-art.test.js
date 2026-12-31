import assert from 'node:assert/strict';
import test from 'node:test';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';

// The SVG art compiler, the art catalog and the Point drawer (#1698, #1695 A5–A8, E1, E6; 29.4.1 "SVG art").
const root = new URL('..', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) { return next(s.startsWith('/shared/') ? ${JSON.stringify(root)} + s.slice(1) : s, c); }`));
const { compileSvgArt, compileSvg, part, boundsOf, rolesOf, unroledShapes, SvgArtError } = await import('../public/svg-art.js');
const { ART_ASSETS, ART_BINDINGS, ASSET_FIELDS, BINDING_FIELDS, PLANES, DRAWERS, compileCatalog, containerBinding, gateBinding, pickupBinding } = await import('../public/art-catalog.js');
const { fitPoint, recordPoint, pointKey, pointTexture } = await import('../public/point-drawer.js');
const { artRoleKnown, resolveArtRole } = await import('../public/appearance.js');
const { cachedPenWidth, minimumSpan } = await import('../public/silhouette-pen.js');
const { TileCache } = await import('../public/tile-cache.js');
const { SHADOW_TIERS, shadowPad } = await import('../public/ground-shadow.js');
const { themeColors, THEMES } = await import('../public/palette.js');

const served = path => readFileSync(new URL(`../public${path}`, import.meta.url), 'utf8');
const catalog = compileCatalog((id, svg) => served(svg));
const svg = body => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${body}</svg>`;
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;

test('errors name the file and the element: unsupported elements, attributes, paint and data names', () => {
  const { errors } = compileSvgArt(svg(`<text id="label">x</text><rect id="r" x="0" y="0" width="1" height="1" filter="url(#f)" data-role="a"/>
    <circle id="c" cx="1" cy="1" r="1" fill="url(#g)" data-role="a"/><path id="p" d="M0 0 L1 1" data-colour="red" data-role="a"/><defs><linearGradient id="g"/></defs>`), 'bad.svg');
  assert.deepEqual(errors, [
    'bad.svg #label: unsupported element <text>',
    'bad.svg #r: unsupported attribute filter',
    'bad.svg #c: unsupported fill "url(#g)" (gradients and patterns are not read)',
    'bad.svg #p: unsupported attribute data-colour',
    'bad.svg <defs> at line 2: definitions are not read',
  ]);
  assert.throws(() => compileSvg(svg('<image id="i"/>'), 'img.svg'), e => e instanceof SvgArtError && e.message === 'img.svg: img.svg #i: unsupported element <image>');
  assert.match(compileSvgArt('<svg/><svg/>', 'two.svg').errors[0], /^two\.svg document: the file must hold exactly one <svg> root/);
});

test('editor bookkeeping is skipped: Inkscape namespaces, named views, metadata, empty defs and default-valued styles', () => {
  const inkscape = `<?xml version="1.0" encoding="UTF-8"?>
<!-- Created with Inkscape -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"
  viewBox="0 0 10 10" version="1.1" sodipodi:docname="a.svg" inkscape:version="1.4.2">
  <sodipodi:namedview id="namedview1" pagecolor="#ffffff"><inkscape:page x="0" y="0" width="10" height="10" id="page2"/></sodipodi:namedview>
  <defs id="defs1"/>
  <metadata><rdf:RDF xmlns:rdf="x"/></metadata>
  <g inkscape:label="Layer 1" inkscape:groupmode="layer" id="layer1" transform="translate(2,3)">
    <rect id="r" data-role="a" style="fill:#273947;fill-opacity:1;stroke:none;stroke-dasharray:none;paint-order:normal" x="0" y="0" width="2" height="1" sodipodi:nodetypes="cccc"/>
  </g>
</svg>`;
  const { art, errors } = compileSvgArt(inkscape, 'ink.svg');
  assert.deepEqual(errors, []);
  assert.deepEqual(boundsOf(part(art, 'r')), { x: 2, y: 3, w: 2, h: 1 }, 'the layer transform applies');
  assert.deepEqual(compileSvgArt(svg('<rect id="r" style="stroke-dasharray:4,2" data-role="a" width="1" height="1"/>'), 's.svg').errors, ['s.svg #r: unsupported style stroke-dasharray:4,2']);
});

test('transforms compose, and stroke widths scale with them', () => {
  const { art } = compileSvgArt(svg(`<g transform="translate(10 0) scale(2)"><g transform="matrix(1,0,0,1,1,1)">
    <line id="l" x1="0" y1="0" x2="1" y2="0" stroke="#000" stroke-width="1.5" data-stroke-role="a"/></g></g>
    <rect id="turned" transform="rotate(90)" x="0" y="0" width="2" height="1" data-role="a"/>`), 't.svg');
  const l = part(art, 'l').shape;
  assert.deepEqual(l.subpaths[0].points, [{ x: 12, y: 2 }, { x: 14, y: 2 }]);
  assert.equal(l.stroke.width, 3);
  const b = boundsOf(part(art, 'turned'));
  assert.ok(near(b.x, -1) && near(b.y, 0) && near(b.w, 1) && near(b.h, 2), JSON.stringify(b));
});

test('path data: absolute and relative commands, implicit repeats, curves, arcs with packed flags, and closing', () => {
  const { art, errors } = compileSvgArt(svg(`<path id="p" data-role="a" d="m 1,1 4,0 v 4 h -4 z M 10 10 C 10 12 12 14 14 14 S 18 12 18 10 Q 20 8 22 10 T 26 10 a2 2 0 012 2 l0 0z"/>`), 'p.svg');
  assert.deepEqual(errors, []);
  const [square, curve] = part(art, 'p').shape.subpaths;
  assert.deepEqual(square, { points: [{ x: 1, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 5 }, { x: 1, y: 5 }], closed: true });
  assert.equal(curve.closed, true);
  const last = curve.points.at(-1);
  assert.ok(near(last.x, 28) && near(last.y, 12), 'the packed arc ends at its endpoint');
  assert.ok(curve.points.some(p => near(p.x, 14) && near(p.y, 14)), 'the cubic reaches its end');
  assert.match(compileSvgArt(svg('<path id="q" d="M0 0 X 1"/>'), 'q.svg').errors[0], /^q\.svg #q: path data: unknown command X|q\.svg #q: path data/);
});

test('path data: exponents are numbers, and a draw after a close starts from the closed subpath start', () => {
  const exp = compileSvgArt(svg('<path id="e" data-stroke-role="a" fill="none" stroke="#000" d="M1e1 1 H2E1 v-1e-1"/>'), 'e.svg');
  assert.deepEqual(exp.errors, []);
  assert.deepEqual(part(exp.art, 'e').shape.subpaths[0].points, [{ x: 10, y: 1 }, { x: 20, y: 1 }, { x: 20, y: 0.9 }]);
  const reopened = compileSvgArt(svg('<path id="z" data-stroke-role="a" fill="none" stroke="#000" d="M0 0 L2 0 Z L5 0"/>'), 'z.svg');
  assert.deepEqual(reopened.errors, []);
  assert.deepEqual(part(reopened.art, 'z').shape.subpaths[1], { points: [{ x: 0, y: 0 }, { x: 5, y: 0 }], closed: false });
  // A number straight after a close is malformed: it is named, never looped on.
  const stray = compileSvgArt(svg('<path id="s" data-role="a" d="M0 0 L2 0 L2 2 Z 5 5"/>'), 's.svg');
  assert.match(stray.errors.join(' '), /s\.svg #s: path data: a number follows a close \(Z\) with no command/);
});

test('a transform on the root svg applies to everything under it', () => {
  const { art, errors } = compileSvgArt('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" transform="translate(5 0)"><rect id="r" data-role="a" x="0" y="0" width="2" height="2"/></svg>', 'root.svg');
  assert.deepEqual(errors, []);
  const b = boundsOf(part(art, 'r'));
  assert.deepEqual(b, { x: 5, y: 0, w: 2, h: 2 });
});

test('the catalog: assets hold geometry, roles and origin; bindings hold drawer, plane, fit and shadow (A8)', () => {
  for (const [id, asset] of Object.entries(ART_ASSETS)) {
    assert.deepEqual(Object.keys(asset).filter(k => !ASSET_FIELDS.includes(k)), [], `${id}: asset fields only`);
    assert.ok(asset.lod?.outer && asset.lod?.inner, `${id}: the E6 record names outer and inner marker roles`);
  }
  for (const [id, binding] of Object.entries(ART_BINDINGS)) {
    assert.deepEqual(Object.keys(binding).filter(k => !BINDING_FIELDS.includes(k)), [], `${id}: binding fields only`);
    assert.ok(Object.hasOwn(ART_ASSETS, binding.asset), `${id}: names an asset`);
    assert.ok(DRAWERS.includes(binding.drawer) && PLANES.includes(binding.plane), `${id}: a known drawer and plane`);
    // Only ground objects cast (A4); layered overlays and opt-out families (open doors, mines, badged pickups) cast nothing (#1721).
    if (binding.plane !== 'ground-object') assert.equal(binding.shadow, null, `${id}: a ${binding.plane} casts nothing`);
    else if (binding.overlay) assert.equal(binding.shadow, null, `${id}: an overlay casts nothing`);
    else assert.ok(binding.shadow === null || SHADOW_TIERS.includes(binding.shadow?.tier), `${id}: a ground object's shadow is null or a named height tier`);
  }
  // #1721 family defaults: open doors, mines, barrel overlay and badged pickups cast nothing; walls/ruins use `wall`; props/containers/traps/sensors use `prop`.
  for (const id of ['gate.door.open', 'sensor.node', 'trap.mine', 'trap.hatch', 'trap.turret.barrel', 'trap.flame.nozzle', 'pickup.badge', 'pickup.pistol']) {
    assert.equal(ART_BINDINGS[id].shadow, null, `${id}: casts no ground shadow`);
  }
  for (const id of ['wall.building', 'wall.ruin', 'run.ruin']) {
    assert.equal(ART_BINDINGS[id].shadow?.tier, 'wall', `${id}: wall tier`);
  }
  for (const id of ['container.closed', 'prop.circle', 'prop.box', 'trap.spider', 'trap.turret.base', 'trap.flame.base', 'run.plain', 'run.depot', 'run.hedge', 'run.pipe', 'polygon.plain', 'rubble.low']) {
    assert.equal(ART_BINDINGS[id].shadow?.tier, 'prop', `${id}: prop tier`);
  }
  for (const variant of ['gun-case', 'starred-case', 'ammo-canister']) for (const opened of [false, true]) assert.ok(containerBinding(variant, opened), `${variant} ${opened}`);
  assert.equal(containerBinding('starred-case', false).asset, 'case-starred-closed');
});

test('every catalog asset compiles, paints only named roles, lists exactly those roles, and every role resolves in every theme', () => {
  for (const [id, entry] of catalog) {
    assert.deepEqual(unroledShapes(entry.art.root), [], `${id}: every painted shape names a role (A5)`);
    assert.deepEqual([...rolesOf(entry.art.root)].sort(), [...entry.roles].sort(), `${id}: its role list`);
    for (const role of [...entry.roles, entry.lod.outer, entry.lod.inner]) for (const theme of Object.keys(THEMES)) assert.ok(artRoleKnown(role, themeColors(theme)), `${id}: ${role} in ${theme}`);
    if (ART_BINDINGS[Object.keys(ART_BINDINGS).find(k => ART_BINDINGS[k].asset === id)]?.drawer === 'point') assert.ok(part(entry.art, 'footprint'), `${id}: a point asset has a footprint`);
  }
  assert.equal(resolveArtRole('charger.body', {}), 0x273947, 'today\'s charger colours under role names (#1527 open)');
  assert.equal(resolveArtRole('charger.bolt', {}), 0xffe98a);
  assert.equal(resolveArtRole('theme.fence', { ink: themeColors('signature') }), themeColors('signature').fence);
  assert.notEqual(resolveArtRole('case.body', { variant: 'starred-case' }), resolveArtRole('case.body', { variant: 'gun-case' }));
  // Slice 3b (#1699): prop tints, pickup bindings across every category and E6 weapon tier/kind markers.
  assert.equal(resolveArtRole('prop.tint', {}), 0xffffff);
  assert.equal(pickupBinding({ kind: 'weapon' }, { weaponType: 'rifle' }), ART_BINDINGS['pickup.rifle']);
  assert.equal(pickupBinding({ kind: 'ammo' }, { ammoFamily: 'shotgun' }), ART_BINDINGS['pickup.ammo.shotgun']);
  assert.equal(pickupBinding({ kind: 'tool', tool: 'grappling-hook' }), ART_BINDINGS['pickup.tool.grappling-hook']);
  assert.equal(pickupBinding({ kind: 'med' }), ART_BINDINGS['pickup.med']);
  assert.equal(pickupBinding({ kind: 'bandage' }), ART_BINDINGS['pickup.bandage']);
  assert.equal(pickupBinding({ kind: 'cell' }), ART_BINDINGS['pickup.cell']);
  assert.equal(pickupBinding({ kind: 'access' }), ART_BINDINGS['pickup.access']);
  assert.equal(pickupBinding({ kind: 'mystery' }), ART_BINDINGS['pickup.unknown']);
  assert.equal(resolveArtRole('pickup.tier', { kind: 'weapon', tier: { tier: 5, rgb: 0xffb428 } }), 0xffb428);
  assert.equal(resolveArtRole('pickup.kind', { kind: 'weapon' }), 0x8bd9f0);
  assert.equal(resolveArtRole('pickup.badge.fill', { kind: 'med' }), 0x28473f);
  assert.equal(resolveArtRole('pickup.badge.fill', { kind: 'weapon', tier: { tier: 1, rgb: 0x6239dc } }), 0x192a37);
});

test('point fit: stretch scales, pin keeps size and moves the centre, pin-<edge> keeps the distance from that edge', () => {
  const art = catalog.get('case-closed').art;
  for (const [hx, hy] of [[18, 8], [26, 12]]) {
    const { items } = fitPoint(art, { x: -hx, y: -hy, w: 2 * hx, h: 2 * hy });
    const box = id => { const it = items.find(i => i.node.id === id); const pts = it.shape.subpaths[0].points.map(it.map);
      const xs = pts.map(p => p.x), ys = pts.map(p => p.y); return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }; };
    const hull = box('hull'), latch = box('latch-e'), handle = box('handle');
    assert.ok(near(hull.w, 2 * hx) && near(hull.h, 2 * hy), 'the hull stretches to the body');
    assert.ok(near(latch.w, 4) && near(latch.h, 8.4), 'a pinned latch keeps its size');
    assert.ok(near(latch.x + 2, 13 * hx / 26), 'and its centre moves as a stretched point');
    assert.ok(near(handle.y, -hy - 2) && near(handle.w, 10.4), 'the pinned handle stays 2 above the north edge');
  }
});

test('fitted prop lids keep equal corner cuts and reduce to the body alone', () => {
  const box = catalog.get('prop-box-fill');
  for (const [w, h] of [[105, 16], [24, 80], [32, 24]]) {
    const { items, bounds } = pointTexture(box, w, h, {}).layout;
    assert.ok(near(bounds.w, w) && near(bounds.h, h));
    const lid = items.find(item => item.node.id === 'pressing');
    const [, a, b] = lid.shape.subpaths[0].points.map(lid.map);
    assert.ok(near(b.x - a.x, b.y - a.y), 'the clipped corner stays diagonal');
  }
  for (const entry of [box, catalog.get('prop-circle-fill')]) {
    assert.ok(part(entry.art, 'silhouette').shape.fill, 'the hidden caster needs a fill');
    for (const [size, lod] of [[14, 'high'], [32, 'med']]) {
      const { items } = pointTexture(entry, size, size, {}, lod).layout;
      assert.deepEqual(items.map(item => item.node.id), ['body']);
    }
  }
});

test('a fitted prop rim reserves its screen pen without changing the shared SVG or the low marker', () => {
  for (const id of ['prop-circle-rim', 'prop-box-rim']) {
    const entry = catalog.get(id);
    const widths = new Set();
    for (const [zoom, pixels] of [[1.12, 3], [1.288, 3], [0.5, 2], [0.2, 1]]) {
      const rimWidth = cachedPenWidth(zoom, 16);
      assert.ok(Math.abs(rimWidth * zoom - pixels) < 0.02);
      const t = pointTexture(entry, 16, 16, { rimWidth });
      widths.add(t.key);
      assert.equal(t.layout.items[0].shape.stroke.width, rimWidth);
      assert.ok(Math.abs(t.layout.bounds.w - 16 - rimWidth) < 1e-6);
    }
    assert.equal(widths.size, 4);
    assert.equal(part(entry.art, 'rim').shape.stroke.width, 2);
    assert.equal(pointKey(entry, 16, 16, {}, 'low').key, pointKey(entry, 16, 16, { rimWidth: 5 }, 'low').key);
  }
  assert.equal(cachedPenWidth(0.5, 12), 4);
  assert.equal(cachedPenWidth(0.5, 11.9), 2);
  assert.equal(minimumSpan([{ x: 0, y: 0 }, { x: 60, y: 80 }, { x: 52, y: 86 }, { x: -8, y: 6 }]), 10);
});

test('the long door at two real widths: hinges and handle keep their size, strokes keep their width, and exact-size textures are cheap', () => {
  const door = { id: 'long-door', roles: ['material', 'material.edge', 'material.light', 'material.dark'], art: compileSvg(readFileSync(new URL('./fixtures/art/long-door.svg', import.meta.url), 'utf8'), 'long-door.svg') };
  const sizes = [60, 160].map(w => {
    const { items, bounds } = fitPoint(door.art, { x: -w / 2, y: -6, w, h: 12 });
    const hinge = items.find(i => i.node.id === 'hinge'), handle = items.find(i => i.node.id === 'handle'), stripe = items.find(i => i.node.id === 'stripe');
    const xs = it => it.shape.subpaths[0].points.map(it.map).map(p => p.x);
    return { w, bounds, hinge: Math.max(...xs(hinge)) - Math.min(...xs(hinge)), hingeAt: Math.min(...xs(hinge)), handleEnd: Math.max(...xs(handle)), stripe: stripe.shape.stroke.width };
  });
  for (const s of sizes) {
    assert.equal(s.hinge, 6); assert.equal(s.hingeAt, -s.w / 2); assert.equal(s.handleEnd, s.w / 2 - 7); assert.equal(s.stripe, 1.5);
  }
  // Exact-size keys: one texture per distinct footprint. At 3 texels a unit a 160-unit door is about 486×42 RGBA (~80 KB);
  // bucketing would stretch a raster afterwards, which B1 forbids, so exact sizes are the policy.
  const a = pointTexture(door, 60, 12, {}), b = pointTexture(door, 160, 12, {}), again = pointTexture(door, 60.1, 12, {});
  assert.notEqual(a.key, b.key); assert.equal(a.key, again.key, 'sizes quantise to a quarter unit');
});

test('the charger pad records on the ground layer with no shadow; its record bound covers its strokes (A4, A7)', () => {
  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  const ink = themeColors('signature');
  const bounds = recordPoint(cache, catalog.get('charger-pad'), ART_BINDINGS.charger, { x: 600, y: 400 }, { ink });
  assert.equal(cache.layerOf[0], 0, 'ground layer');
  assert.equal(cache.shadows.length, 0, 'a ground pad casts nothing');
  assert.ok(near(bounds.x, 565) && near(bounds.y, 370) && near(bounds.w, 70) && near(bounds.h, 60), JSON.stringify(bounds));
  const fills = cache.drawings[0].filter((_, i, a) => i % 2 === 1 && a[i - 1] === 'fillStyle').map(([c]) => c);
  assert.deepEqual([...new Set(fills)], [0x273947, 0xffe98a]);
});

test('a static ground object records its un-dilated silhouette in its height tier with halo-padded bounds', () => {
  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  const ink = themeColors('signature');
  const binding = ART_BINDINGS['container.closed'];
  const bounds = recordPoint(cache, catalog.get('case-closed'), binding, { x: 300, y: 300 }, { ink, variant: 'gun-case' });
  assert.deepEqual(cache.shadowTier, ['prop']);
  const pts = cache.shadows[0].filter((_, i, a) => i % 2 === 1 && a[i - 1] === 'fillPoints').flatMap(([p]) => p);
  const xs = pts.map(p => p.x);
  assert.ok(near(Math.min(...xs), 300 - 26) && near(Math.max(...xs), 300 + 26), 'recorded un-dilated; the tile cache widens the tier');
  const pad = shadowPad(cache.shadowTiers.prop);
  assert.ok(bounds.w >= 52 + pad * 2, 'the record bound includes the tier halo reach');
  const colours = cache.shadows[0].filter((_, i, a) => i % 2 === 1 && (a[i - 1] === 'fillStyle' || a[i - 1] === 'lineStyle')).map(args => args.length === 2 ? args[0] : args[1]);
  assert.deepEqual([...new Set(colours)], [ink.groundShadow], 'drawn opaque in the shadow colour; the tile applies tier blur and alpha');
});

test('gates, traps and sensors: bindings, fitted doors, dynamic state roles and E6 LOD keys', () => {
  assert.equal(gateBinding({ kind: 'door', open: false }).asset, 'gate-door-closed');
  assert.equal(gateBinding({ kind: 'door', open: true }).asset, 'gate-door-open');
  assert.equal(gateBinding({ open: true }).asset, 'gate-exit-open');
  assert.equal(gateBinding({ open: false, stale: false, known: true }).asset, 'gate-exit-closed');
  assert.equal(gateBinding({ open: false, stale: true, known: false }).asset, 'gate-exit-unknown');

  const closedDoor = catalog.get('gate-door-closed').art;
  for (const w of [40, 120]) {
    const { items } = fitPoint(closedDoor, { x: -w / 2, y: -7, w, h: 14 });
    const xs = id => { const it = items.find(i => i.node.id === id); return it.shape.subpaths[0].points.map(it.map).map(p => p.x); };
    assert.ok(near(Math.max(...xs('hinge')) - Math.min(...xs('hinge')), 4), `hinge width stays 4 at w=${w}`);
    assert.ok(near(Math.max(...xs('handle')) - Math.min(...xs('handle')), 5), `handle width stays 5 at w=${w}`);
    assert.ok(near(Math.max(...xs('handle')), w / 2 - 4), `handle stays pinned to east edge at w=${w}`);
  }

  assert.equal(resolveArtRole('trap.mine.core', { blink: true }), resolveArtRole('trap.mine.core', { blink: false }));
  assert.notEqual(resolveArtRole('trap.turret.ring', { trapKind: 'turret' }), resolveArtRole('trap.turret.ring', { trapKind: 'flame' }));
  assert.notEqual(resolveArtRole('gate.door.fill', { stale: false }), resolveArtRole('gate.door.fill', { stale: true }));

  const exitEntry = catalog.get('gate-exit-closed');
  assert.match(pointKey(exitEntry, 26, 54, { stale: false }, 'low').key, /^lod:gate-exit-closed:/);
  assert.notEqual(pointKey(exitEntry, 26, 54, { stale: false }, 'low').key, pointKey(exitEntry, 26, 54, { stale: true }, 'low').key);
  assert.match(pointKey(exitEntry, 26, 54, { stale: false }, 'med').key, /:med$/);
  // Passable open gates and doors mark `hollow: true` so low LOD renders an outline instead of a filled block.
  for (const id of ['gate-door-open', 'gate-exit-open']) {
    const entry = catalog.get(id);
    assert.equal(entry.lod.hollow, true, `${id}: open marker is hollow`);
    assert.match(pointKey(entry, 30, 58, {}, 'low').key, new RegExp(`^lod:${id}:hollow:`));
  }
});
