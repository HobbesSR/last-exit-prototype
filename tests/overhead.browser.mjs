// Retained overhead art: real Phaser pixels and texture lifecycle on a small controlled map.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { collectBrowserErrors, serveWithBrowser } from './helpers/browser.js';
import { generateLiveMap } from '../map/live.ts';
import { CANOPY_REVEALED_ALPHA } from '../shared/view.ts';

await mkdir('test-results', { recursive: true });
const { server, base, browser } = await serveWithBrowser({ profileSummary: false });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  collectBrowserErrors(page, errors);
  await page.route('**/overhead-fixture', route => route.fulfill({ contentType: 'text/html', body: '<html><body style="margin:0"><script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script><script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body></html>' }));
  await page.goto(`${base}/overhead-fixture`);
  await page.evaluate(async () => {
    const { makeArenaScene } = await import('/arena-scene.js');
    const map = { seed: 1, width: 5000, height: 3000, hazards: [], gaps: [], stations: [], sensors: [], gates: [],
      playableArea: { cellSize: 40, rows: Array.from({ length: 75 }, (_, y) => ({ y, runs: [[0, 125]] })) },
      // The roof ends exactly at a tile boundary: seam indexing also visits an empty cropped tile.
      buildings: [{ id: 'house', x: 100, y: 100, w: 412, h: 200 }], obstacles: [
        { id: 'tree', kind: 'tree', x: 450, y: 400, r: 40 },
        { id: 'second', kind: 'tree', x: 620, y: 400, r: 40 },
      ] };
    const player = { id: 'self', name: 'Tester', role: 'contestant', x: 750, y: 400, heading: 0, status: 'active', hp: 100, maxHp: 100 };
    const under = { id: 'under', name: 'Under', role: 'contestant', x: 512, y: 400, heading: 0, status: 'active', hp: 100, maxHp: 100 };
    const state = { tick: 1, players: [player, under], gates: [], items: [], traps: [], projectiles: [], effects: [] };
    const { initCoreSight } = await import('/shared/sight-core.ts');
    const api = { sight: await initCoreSight(), map: () => window.fixture.map, state: () => state, self: () => player, playerId: () => player.id, directed: () => false,
      follow: () => null, replay: () => false, onFrame() {}, onReady(scene) { window.fixture.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => 0 };
    window.fixture = { map, player, state };
    window.fixture.game = new Phaser.Game({ type: Phaser.WEBGL, width: 900, height: 700, audio: { noAudio: true }, render: { preserveDrawingBuffer: true }, scene: makeArenaScene(api) });
  });
  await page.waitForFunction(() => window.fixture.scene?.tileCache?.groups.size && window.fixture.scene.tileCache.groups.get('canopy:tree')?.textures.size);
  await page.waitForTimeout(300);
  // Checks below use actual cached textures, not the Graphics command list.
  const initial = await page.evaluate(() => {
    const s = window.fixture.scene;
    return { groups: [...s.tileCache.groups].map(([id, g]) => ({ id, layer: g.layer, textures: [...g.textures].map(t => t.type) })),
      roof: s.roofs.get('house').visible };
  });
  const canopy = initial.groups.find(g => g.id === 'canopy:tree');
  assert.ok(canopy?.textures.length > 0, 'the canopy has cached textures');
  assert.ok(canopy.textures.every(t => t === 'RenderTexture'));
  assert.equal(initial.roof, true, 'outside roof remains visible');
  await page.screenshot({ path: 'test-results/overhead-canopy.png' });
  await page.evaluate(() => {
    const f = window.fixture, s = f.scene;
    s.scene.pause();
    // Frames are stepped by hand from here. The scene takes a hidden page's frame at the length it is given, not
    // the real time since the last, so a busy machine can't finish a fade early.
    Object.defineProperty(document, 'hidden', { get: () => true });
    f.textures = [...s.tileCache.groups.get('canopy:tree').textures];
    f.rasterisations = 0;
    const rasterise = s.tileCache.rasterise.bind(s.tileCache);
    s.tileCache.rasterise = (...args) => { f.rasterisations++; return rasterise(...args); };
    f.pixel = (wx = 500, wy = 400) => {
      const c = s.cameras.main, gl = f.game.renderer.gl, rgba = new Uint8Array(4);
      const px = Math.round((wx - c.worldView.x) * c.zoom), py = Math.round((wy - c.worldView.y) * c.zoom);
      gl.readPixels(px, gl.drawingBufferHeight - py - 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      return [...rgba];
    };
  });
  // A contestant stands under the first crown at the x=512 tile seam (the second crown starts at 544).
  // Compare the actual blend against its endpoints, including the pixels where both tile gutters land.
  const sample = () => page.evaluate(() => [-4, -1, 0, 1, 4].map(dx => window.fixture.pixel(512 + dx, 400)));
  const covered = await sample();
  await page.evaluate(() => window.fixture.scene.tileCache.setGroup('canopy:tree', true, 0));
  await page.waitForTimeout(60);
  const uncovered = await sample();
  assert.notDeepEqual(covered, uncovered, 'crown extends past trunk and covers the ground beneath it');
  await page.evaluate(() => window.fixture.scene.tileCache.setGroup('canopy:tree', true, 0.4));
  await page.waitForTimeout(60);
  const faded = await sample();
  assert.notDeepEqual(faded, covered, 'group alpha changes the rendered crown');
  assert.notDeepEqual(faded, uncovered, 'intermediate alpha retains overhead art');
  const retained = await page.evaluate(() => {
    const f = window.fixture, g = f.scene.tileCache.groups.get('canopy:tree');
    return { same: f.textures.every(t => g.textures.has(t)), alpha: [...g.textures].map(t => t.alpha), rasterisations: f.rasterisations };
  });
  assert.equal(retained.same, true, 'alpha changes reuse textures');
  assert.ok(retained.alpha.every(a => a === 0.4));
  assert.equal(retained.rasterisations, 0, 'fading does not rasterise');
  for (const [i, pixel] of faded.entries()) {
    for (let channel = 0; channel < 3; channel++) {
      const expected = 0.6 * uncovered[i][channel] + 0.4 * covered[i][channel];
      assert.ok(Math.abs(pixel[channel] - expected) <= 2, 'one canopy fade across the tile seam');
    }
  }
  const roofAlpha = await page.evaluate(() => {
    const s = window.fixture.scene, group = s.roofs.get('house'), textures = [...group.textures];
    s.tileCache.setGroup('roof:house', true, 0.5);
    return textures.length > 0 && textures.every(t => group.textures.has(t) && t.alpha === 0.5);
  });
  assert.equal(roofAlpha, true, 'roof groups also reuse textures for alpha changes');
  // A palette restyle (11.1, #582) re-records the art but keeps a group part way through its fade.
  await page.evaluate(() => window.fixture.scene.setPalette('signature'));
  // The scene is paused. Advance its budgeted rebuild until both sides of the seam are ready.
  await page.waitForFunction(() => {
    const s = window.fixture.scene;
    s.tileCache.update(s.cameras.main);
    return s.tileCache.settled && s.tileCache.groups.get('canopy:tree').textures.size === 2;
  });
  await page.waitForTimeout(60);
  assert.equal(await page.evaluate(() => window.fixture.scene.tileCache.groups.get('canopy:tree').alpha), 0.4, 'a restyle keeps the fade');
  assert.deepEqual(await sample(), faded, 'and draws the same crown at the same alpha');
  // Canopy fade: each tree stays opaque outside, thins when stepping near/under it, and leaves other trees opaque.
  await page.evaluate(() => { const f = window.fixture; f.player.x = 750; f.player.y = 400; });
  const canopyFrames = (n = 60, id = 'canopy:tree') => page.evaluate(async ([n, id]) => {
    const s = window.fixture.scene; s.cutTo();
    for (let i = 0; i < n; i++) { s.update(performance.now(), 16); await new Promise(r => setTimeout(r, 20)); }
    const g = s.tileCache.groups.get(id);
    return { alpha: g.alpha, visible: g.visible };
  }, [n, id]);
  assert.equal((await canopyFrames()).alpha, 1, 'a canopy away from the viewer stays opaque');
  await page.evaluate(() => { const f = window.fixture; f.player.x = 450; f.player.y = 400; });
  const canopyCrossing = await canopyFrames(4);
  assert.ok(canopyCrossing.alpha < 1 && canopyCrossing.alpha > CANOPY_REVEALED_ALPHA, `stepping under a canopy starts a fade (${canopyCrossing.alpha})`);
  const canopyNear = await canopyFrames();
  assert.equal(canopyNear.alpha, CANOPY_REVEALED_ALPHA, 'under the canopy the fade stops at the partial reveal');
  assert.equal(canopyNear.visible, true, 'a revealed canopy is still drawn');
  assert.equal((await canopyFrames(1, 'canopy:second')).alpha, 1, 'an unrelated tree canopy stays opaque');
  // Roof fade and inside zoom: the viewer walks to the door, then in, then out again.
  const frames = (n = 60, id = 'house') => page.evaluate(async ([n, id]) => { const s = window.fixture.scene; s.cutTo(); for (let i = 0; i < n; i++) { s.update(performance.now(), 16); await new Promise(r => setTimeout(r, 20)); } const g = s.roofs.get(id);
    return { alpha: g.alpha, visible: g.visible, zoom: s.cameras.main.zoom, textures: [...g.textures].map(t => t.alpha) }; }, [n, id]);
  await page.evaluate(() => { const f = window.fixture; f.map.gates.push({ id: 'door', x: 280, y: 296, w: 40, h: 18, open: false, locked: false, kind: 'door', buildingId: 'house' }); f.player.x = 700; f.player.y = 700; });
  const far = await frames();
  assert.equal(far.alpha, 1, 'a roof away from every opening stays opaque');
  await page.evaluate(() => { const f = window.fixture; f.player.x = 300; f.player.y = 420; });
  assert.equal((await frames()).alpha, 1, 'nearing a door outside the reveal zone holds nothing partial');
  await page.evaluate(() => { const f = window.fixture; f.player.x = 300; f.player.y = 340; });
  const crossing = await frames(4);
  assert.ok(crossing.alpha < 1 && crossing.alpha > 0, `crossing into the reveal zone starts a fade (${crossing.alpha})`);
  assert.ok(crossing.textures.every(a => a === crossing.alpha), 'fading reuses the cached textures');
  const near = await frames();
  assert.equal(near.alpha, 0, 'at a door the fade completes to revealed');
  await page.evaluate(() => { const f = window.fixture; f.player.x = 300; f.player.y = 200; });
  const inside = await frames();
  assert.equal(inside.alpha, 0); assert.equal(inside.visible, false, 'a roof fully faded stops being drawn');
  assert.ok(inside.zoom > far.zoom * 1.1, `the camera eases closer indoors (${far.zoom} -> ${inside.zoom})`);
  await page.evaluate(() => { const f = window.fixture; f.player.x = 700; f.player.y = 700; });
  const out = await frames();
  assert.equal(out.alpha, 1); assert.equal(out.visible, true); assert.ok(Math.abs(out.zoom / far.zoom - 1) < 0.01, `leaving restores the zoom (${far.zoom} -> ${out.zoom})`);
  // A declared L-shaped roof beside the plain building (#292). Its id is its building's, as stamping
  // gives it, so the plain-building passes must skip the building it covers. A new map object, as
  // the client's changeMap gives, since the roof index is cached per map.
  await page.evaluate(() => { const f = window.fixture;
    f.map = { ...f.map, buildings: [...f.map.buildings, { id: 'hall', x: 1000, y: 100, w: 80, h: 80 }],
      roofs: [{ id: 'hall', groupId: 'hall', buildingId: 'hall', bounds: { x: 1000, y: 100, w: 80, h: 80 }, origin: { x: 1000, y: 100 }, cellSize: 40, cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] }] };
    f.scene.buildMap(); });
  const mixed = await frames(60, 'hall'), plain = await frames(1);
  assert.equal(mixed.alpha, 1, 'a declared roof away from its openings stays opaque');
  assert.equal(plain.alpha, 1, 'the plain building keeps its own roof on a mixed map');
  await page.evaluate(() => { const f = window.fixture; f.player.x = 1060; f.player.y = 160; });
  assert.equal((await frames(60, 'hall')).alpha, 1, 'the notch of the L is outside the declared roof');
  await page.evaluate(() => { const f = window.fixture; f.player.x = 1020; f.player.y = 160; });
  const underL = await frames(60, 'hall');
  assert.equal(underL.alpha, 0, 'inside a declared roof fades it away');
  assert.equal((await frames(1)).alpha, 1, 'the plain building stays roofed while inside the declared one');
  await page.evaluate(() => { const f = window.fixture; f.player.x = 700; f.player.y = 700; });

  // Two physically abutting declared roofs with different fade groups (#349).
  // Roof west at (2000, 100), 40x40, groupId: 'group-w'.
  // Roof east at (2040, 100), 40x40, groupId: 'group-e'.
  await page.evaluate(() => {
    const f = window.fixture;
    f.map = {
      ...f.map,
      buildings: [],
      roofs: [
        { id: 'room-w', groupId: 'group-w', bounds: { x: 2000, y: 100, w: 40, h: 40 }, origin: { x: 2000, y: 100 }, cellSize: 40, cells: [{ x: 0, y: 0 }] },
        { id: 'room-e', groupId: 'group-e', bounds: { x: 2040, y: 100, w: 40, h: 40 }, origin: { x: 2040, y: 100 }, cellSize: 40, cells: [{ x: 0, y: 0 }] },
      ],
    };
    f.scene.buildMap();
    f.scene.cutTo();
    f.player.x = 2020; f.player.y = 300;
  });
  const bothOpaque = await frames(30, 'room-w');
  const eastOpaque = await frames(1, 'room-e');
  assert.equal(bothOpaque.alpha, 1);
  assert.equal(eastOpaque.alpha, 1);
  // The scene is paused, so step it until the restyled ground and roofs have been drawn and faded in.
  const restyle = palette => page.evaluate(async palette => {
    const s = window.fixture.scene; s.setPalette(palette);
    for (let i = 0; i < 100 && !s.tileCache.settled; i++) { s.update(performance.now(), 16); await new Promise(requestAnimationFrame); }
    if (!s.tileCache.settled) throw new Error(`the ${palette} tiles never settled`);
  }, palette);
  // Assert continuous fill at the shared wall (x=2040) between abutting roofs (#349).
  // Declared roofs draw in the palette's colors under a restyle too, not in an unset (black) fill.
  await restyle('signature');
  await page.waitForTimeout(60);
  const { THEMES } = await import('../public/palette.js');
  const signatureRoof = THEMES.signature.colors.roof;
  const { resolveBuildingAppearance } = await import('../public/appearance.js');
  const { roofRim } = resolveBuildingAppearance({ x: 2000, y: 100, w: 40, h: 40 }, null, { palette: 'prototype' });
  const perimeterRgb = [roofRim >> 16 & 255, roofRim >> 8 & 255, roofRim & 255];
  assert.deepEqual((await page.evaluate(() => window.fixture.pixel(2020, 120))).slice(0, 3), [signatureRoof >> 16 & 255, signatureRoof >> 8 & 255, signatureRoof & 255], 'a declared roof takes the palette roof color');
  await restyle('prototype');
  await page.waitForTimeout(60);
  const interiorPixel = await page.evaluate(() => window.fixture.pixel(2020, 120));
  const seamPixel = await page.evaluate(() => window.fixture.pixel(2040, 120));
  const westOfSeam = await page.evaluate(() => window.fixture.pixel(2038, 120));
  const eastOfSeam = await page.evaluate(() => window.fixture.pixel(2042, 120));
  const westOuterPixel = await page.evaluate(() => window.fixture.pixel(1994, 120));
  assert.deepEqual(westOfSeam.slice(0, 3), interiorPixel.slice(0, 3), 'west side of shared wall matches interior fill');
  assert.deepEqual(eastOfSeam.slice(0, 3), interiorPixel.slice(0, 3), 'east side of shared wall matches interior fill');
  // A seam pixel straddles two fills, so the GPU may round it a step or two off the fill (#818);
  // a stroke or dark base seam sits tens of steps away. Judge it against the fill this run drew.
  const assertFill = (pixel, claim) => {
    const off = Math.max(...interiorPixel.slice(0, 3).map((c, i) => Math.abs(pixel[i] - c)));
    assert.ok(off <= 8, `${claim}: got rgb ${pixel.slice(0, 3)}, roof fill rgb ${interiorPixel.slice(0, 3)}, stroke rgb ${perimeterRgb} (${off} steps off the fill)`);
  };
  assertFill(seamPixel, 'shared seam has continuous fill, no stroke or dark seam');
  assert.deepEqual(westOuterPixel.slice(0, 3), perimeterRgb, `outer exterior roof edge retains perimeter line stroke (got rgb ${westOuterPixel.slice(0,3)})`);
  await page.screenshot({ path: 'test-results/overhead-abutting-roofs.png' });

  // Staggered abutting roofs: verify contacted portion has continuous fill while exposed portions retain overhang & strokes (#349)
  await page.evaluate(async () => {
    const f = window.fixture, s = f.scene;
    f.map = {
      ...f.map,
      buildings: [],
      roofs: [
        { id: 'stag-w', groupId: 'g-sw', bounds: { x: 3000, y: 100, w: 40, h: 40 }, origin: { x: 3000, y: 100 }, cellSize: 40, cells: [{ x: 0, y: 0 }] },
        { id: 'stag-e', groupId: 'g-se', bounds: { x: 3040, y: 110, w: 40, h: 40 }, origin: { x: 3040, y: 110 }, cellSize: 40, cells: [{ x: 0, y: 0 }] },
      ],
    };
    f.player.x = 3020; f.player.y = 70;
    s.buildMap();
    s.cutTo();
  });
  await frames(30, 'stag-w');
  const stagContactSeam = await page.evaluate(() => window.fixture.pixel(3040, 125));
  const stagWestSide = await page.evaluate(() => window.fixture.pixel(3038, 125));
  const stagEastSide = await page.evaluate(() => window.fixture.pixel(3042, 125));
  const stagWestOuterStroke = await page.evaluate(() => window.fixture.pixel(2994, 120));
  const stagEastExposedOverhang = await page.evaluate(() => window.fixture.pixel(3034, 145));
  assert.deepEqual(stagWestSide.slice(0, 3), interiorPixel.slice(0, 3), 'west side of contacted staggered edge matches interior fill');
  assert.deepEqual(stagEastSide.slice(0, 3), interiorPixel.slice(0, 3), 'east side of contacted staggered edge matches interior fill');
  assertFill(stagContactSeam, 'contacted portion of staggered edge has continuous fill');
  assert.deepEqual(stagWestOuterStroke.slice(0, 3), perimeterRgb, 'outer west perimeter of stag-w retains stroke');
  assert.deepEqual(stagEastExposedOverhang.slice(0, 3), perimeterRgb, 'partially exposed west segment of stag-e retains overhang stroke');

  // North/South staggered abutting roofs at distinct X/Y origins (#349 review)
  await page.evaluate(async () => {
    const f = window.fixture, s = f.scene;
    f.map = {
      ...f.map,
      buildings: [],
      roofs: [
        { id: 'stag-s', groupId: 'g-ss', bounds: { x: 3000, y: 100, w: 40, h: 40 }, origin: { x: 3000, y: 100 }, cellSize: 40, cells: [{ x: 0, y: 0 }] },
        { id: 'stag-n', groupId: 'g-sn', bounds: { x: 3020, y: 60, w: 40, h: 40 }, origin: { x: 3020, y: 60 }, cellSize: 40, cells: [{ x: 0, y: 0 }] },
      ],
    };
    f.player.x = 3020; f.player.y = 30;
    s.buildMap();
    s.cutTo();
  });
  await frames(30, 'stag-s');
  const nsContactSeam = await page.evaluate(() => window.fixture.pixel(3030, 100));
  const nsNorthSide = await page.evaluate(() => window.fixture.pixel(3030, 98));
  const nsSouthSide = await page.evaluate(() => window.fixture.pixel(3030, 102));
  const nsSouthExposedOverhang = await page.evaluate(() => window.fixture.pixel(3004, 94));
  const nsNorthExposedOverhang = await page.evaluate(() => window.fixture.pixel(3056, 106));
  assert.deepEqual(nsNorthSide.slice(0, 3), interiorPixel.slice(0, 3), 'north side of contacted NS edge matches interior fill');
  assert.deepEqual(nsSouthSide.slice(0, 3), interiorPixel.slice(0, 3), 'south side of contacted NS edge matches interior fill');
  assertFill(nsContactSeam, 'contacted portion of NS edge has continuous fill');
  assert.deepEqual(nsSouthExposedOverhang.slice(0, 3), perimeterRgb, 'exposed north overhang of stag-s retains stroke');
  assert.deepEqual(nsNorthExposedOverhang.slice(0, 3), perimeterRgb, 'exposed south overhang of stag-n retains stroke');

  // Inside room-w fades room-w, while room-e in group-e stays opaque
  await page.evaluate(() => {
    const f = window.fixture;
    f.map = {
      ...f.map,
      buildings: [],
      roofs: [
        { id: 'room-w', groupId: 'group-w', bounds: { x: 2000, y: 100, w: 40, h: 40 }, origin: { x: 2000, y: 100 }, cellSize: 40, cells: [{ x: 0, y: 0 }] },
        { id: 'room-e', groupId: 'group-e', bounds: { x: 2040, y: 100, w: 40, h: 40 }, origin: { x: 2040, y: 100 }, cellSize: 40, cells: [{ x: 0, y: 0 }] },
      ],
    };
    f.scene.buildMap();
    f.scene.cutTo();
    f.player.x = 2020; f.player.y = 120;
  });
  const westFaded = await frames(60, 'room-w');
  const eastStillOpaque = await frames(1, 'room-e');
  assert.equal(westFaded.alpha, 0, 'inside room-w fades room-w');
  assert.equal(eastStillOpaque.alpha, 1, 'room-e in another group remains opaque');
  await page.evaluate(() => { const f = window.fixture; f.player.x = 700; f.player.y = 700; });

  // Screenshot a multi-room compound (#349). Which seeds hold one moves with layout content (#686
  // dropped seed 1's), so take the first seed whose compound roofs share a group across rooms.
  let compoundMap, firstCompound;
  for (let seed = 1; seed <= 8 && !firstCompound; seed++) {
    compoundMap = generateLiveMap(seed);
    const rooms = new Map();
    for (const r of compoundMap.roofs) if (r.groupId.includes('compound')) rooms.set(r.groupId, [...(rooms.get(r.groupId) ?? []), r]);
    firstCompound = [...rooms.values()].find(group => group.length > 1)?.[0];
  }
  assert.ok(firstCompound, 'a live map within seeds 1-8 has a multi-room compound roof group');
  await page.evaluate(async ({ map, roof }) => {
    const f = window.fixture, s = f.scene;
    f.map = map;
    f.player.x = roof.bounds.x + roof.bounds.w / 2;
    f.player.y = roof.bounds.y - 120;
    s.buildMap();
    s.cutTo();
    for (let i = 0; i < 40; i++) {
      s.update(performance.now(), 16);
      await new Promise(r => setTimeout(r, 20));
    }
  }, { map: compoundMap, roof: firstCompound });
  const compoundOverheadCount = await page.evaluate(() => {
    const s = window.fixture.scene;
    let count = 0;
    for (const [key, g] of s.tileCache.groups) {
      if (key.startsWith('roof:') && g.visible && g.textures.size > 0) count++;
    }
    return count;
  });
  assert.ok(compoundOverheadCount > 0, 'compound roof overhead textures are built and visible');
  await page.screenshot({ path: 'test-results/overhead-compound.png' });
  // Restore a single canopy near the contestant for texture lifecycle cleanup checks
  await page.evaluate(() => {
    const f = window.fixture;
    f.map = {
      seed: 1, width: 5000, height: 3000, hazards: [], gaps: [], stations: [], sensors: [], gates: [],
      playableArea: { cellSize: 40, rows: Array.from({ length: 75 }, (_, y) => ({ y, runs: [[0, 125]] })) },
      buildings: [{ id: 'house', x: 100, y: 100, w: 412, h: 200 }], obstacles: [{ id: 'tree', kind: 'tree', x: 450, y: 400, r: 32 }],
    };
    f.scene.buildMap();
    f.scene.cutTo();
  });

  // Pan far enough to release the original textures, then rebuild the map with no overhead art.
  const cleanup = await page.evaluate(() => {
    const f = window.fixture, s = f.scene;
    s.cameras.main.centerOn(4500, 2500); s.tileCache.update(s.cameras.main);
    const released = f.textures.every(t => !t.scene);
    const remaining = [...s.tileCache.overheadTiles.values()].filter(t => t.texture).length;
    s.cameras.main.centerOn(500, 400);
    for (let i = 0; i < 8; i++) s.tileCache.update(s.cameras.main);
    const rebuilt = [...s.tileCache.groups.values()].flatMap(g => [...g.textures]);
    f.map = { ...f.map, obstacles: [], buildings: [], roofs: [] }; s.buildMap();
    return { released, remaining, mapReleased: rebuilt.length > 0 && rebuilt.every(t => !t.scene), roofCount: s.roofs.size, tileCount: s.tileCache.overheadTiles.size, drawings: s.tileCache.overheadDrawings.length };
  });
  assert.deepEqual(cleanup, { released: true, remaining: 0, mapReleased: true, roofCount: 0, tileCount: 0, drawings: 0 });
  assert.deepEqual(errors, []);
  console.log('Overhead browser checks passed');
} finally {
  await browser.close();
  await server.close();
}
