import assert from 'node:assert/strict';
import test from 'node:test';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { contentById, defaultContent } from '../shared/simulation/content.ts';

// The Polygon and Run drawers (#1698 pilot; 29.4.1 "SVG art"): what each skin's schema reads, and the depot fenced
// lot's run (#1697's proof region) drawn with two skins over the same outline record.
const root = new URL('..', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) { return next(s.startsWith('/shared/') ? ${JSON.stringify(root)} + s.slice(1) : s, c); }`));
const { drawOpenedTrunks, staticUsePoints, nearbyTrunk, interactionHints, drawEffects, drawShots, drawTethers, drawHookFlights, drawItems } = await import('../public/frame-drawing.js');
const { resolveEventLights } = await import('../public/event-light.js');
const { AttackFields } = await import('../public/attack-field.js');
const { drawEffect } = await import('../public/effect-drawer.js');
const { EFFECTS, SHOTS, ROPE, HOOK } = await import('../public/effect-recipes.js');
const { boundsOf, compileSvg, part, shapesOf } = await import('../public/svg-art.js');
const { readPolygonSkin, offsetPolygon, drawPolygon } = await import('../public/polygon-drawer.js');
const { polygonExposure } = await import('../public/polygon-exposure.js');
const { resolveParams, polygonSkinWith } = await import('../public/art-params.js');
const { fitPoint, recordPoint, PointImages } = await import('../public/point-drawer.js');
const { readRunSkin, recordRun, missingRunPieces } = await import('../public/run-drawer.js');
const { claimRunColliders, runLegs, obstacleRun } = await import('../shared/run-geometry.ts');
const { coverFrame, fadeCovers, roofReveal } = await import('../public/covers.js');
const { FOG_CONCEALED, initCoreSight } = await import('../shared/sight-core.ts');
const { buildingOpenings, ROOF_REVEAL_RANGE } = await import('../shared/view.ts');
const { TileCache } = await import('../public/tile-cache.js');
const { ART_ASSETS, ART_BINDINGS, FURNITURE_BINDINGS, compileCatalog, decalBinding, runBinding } = await import('../public/art-catalog.js');
const { recordStatic, drawSalvageDetails } = await import('../public/static-drawing.js');
const { isFreightObstacle, freightProfile, freightWallPoints, recordFreight, drawFreightRoofDetails } = await import('../public/freight-drawing.js');
const { themeColors, mix } = await import('../public/palette.js');
const { contourStrength } = await import('../public/silhouette-pen.js');
const { arena } = await import('./helpers/arena.js');
const { compileAuthoredReference } = await import('../map/micro/authored-reference.ts');
const { stampBuiltMap } = await import('../map/micro/adapter.ts');
const { createGenerationContext } = await import('../shared/map/context.ts');

const asset = name => compileSvg(readFileSync(new URL(`../public/assets/art/${name}.svg`, import.meta.url), 'utf8'), `${name}.svg`);
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;
/** A recorder that keeps its calls as `[method, args]`. */
const recorder = (properties = {}) => {
  const calls = [];
  const g = new Proxy(properties, { get: (target, method) => target[method] ?? ((...args) => {
    calls.push([method, args]);
    return g;
  }) });
  return { g, calls };
};

test('freight folds stay inside straight bodies in either orientation and retain squared end posts', () => {
  for (const length of [8, 84, 480, 960]) {
    const profile = freightProfile(length, 3);
    assert.ok(profile.every(p => p.x >= 0 && p.x <= length && p.y >= 0 && p.y <= 3));
    assert.ok(profile.every((p, i) => !i || p.x >= profile[i - 1].x));
  }
  for (const [w, h] of [[480, 12], [12, 480], [84, 12]]) {
    const box = Object.freeze({ x: 10, y: 20, w, h }), points = freightWallPoints(box);
    assert.ok(points.every(p => p.x >= box.x && p.x <= box.x + w && p.y >= box.y && p.y <= box.y + h));
    assert.ok(points.length > 4);
    assert.deepEqual(points[0], { x: 10, y: 20 });
    assert.deepEqual(points.at(-1), w > h ? { x: 10, y: 20 + h } : { x: 10 + w, y: 20 });
  }
});

test('freight appearance follows its existing roofs and hinges while ordinary industrial props keep their skin', () => {
  const roofs = [{ bounds: { x: 100, y: 100, w: 480, h: 192 } }];
  const wall = { kind: 'container', x: 100, y: 100, w: 480, h: 12 };
  assert.equal(isFreightObstacle(wall, roofs), true);
  assert.equal(isFreightObstacle({ ...wall, y: 600 }, roofs), false);
  assert.equal(isFreightObstacle({ ...wall, w: 600 }, roofs), false);
  assert.equal(isFreightObstacle({ ...wall, kind: 'crate' }, roofs), false);
  assert.equal(isFreightObstacle({ ...wall, x: 84, y: 88, w: 84, appearance: { freightHinge: 'SW' } }, roofs), true);
  assert.equal(isFreightObstacle({ kind: 'container', x: 600, y: 600, w: 96, h: 48 }, roofs), false);
  for (const [w, h] of [[475.2, 187.2], [187.2, 955.2]]) {
    assert.equal(isFreightObstacle({ kind: 'container', x: 600, y: 600, w, h }, []), true);
    assert.equal(isFreightObstacle({ kind: 'container', x: 600, y: 600, w: w + 1, h }, []), false);
  }
});

test('freight wall LOD keeps its face and drops corrugation before the contour merges', () => {
  let draw;
  const cache = { recordWall(box, thickness, paint) { assert.equal(thickness, 12); draw = paint; } };
  recordFreight(cache, { x: 0, y: 0, w: 480, h: 12 }, 0x8090a0, 0x102030);
  for (const [merged, detailed] of [[false, true], [false, false], [true, false]]) {
    const { g, calls } = recorder();
    draw(g, 3, merged, detailed);
    const points = calls.find(([method]) => method === 'fillPoints')[1][0];
    assert.equal(points.length > 4, detailed);
    assert.equal(calls.find(([method]) => method === 'fillStyle')[1][0], 0x8090a0);
  }
});

test('freight lid details fit both orientations and sealed loads share the same reduced LOD', () => {
  for (const [w, h] of [[480, 192], [192, 480]]) {
    const { g, calls } = recorder();
    drawFreightRoofDetails(g, { x: 20, y: 30, w, h }, 0x8090a0);
    for (const [method, [points]] of calls) if (method === 'strokePoints' || method === 'fillPoints') {
      assert.ok(points.every(p => p.x >= 20 && p.x <= 20 + w && p.y >= 30 && p.y <= 30 + h));
    }
    let draw;
    recordFreight({ recordWall(box, thickness, paint) { draw = paint; } }, { x: 20, y: 30, w, h }, 0x8090a0, 0x102030);
    const reduced = recorder();
    draw(reduced.g, 3, false, false);
    assert.equal(reduced.calls.filter(([method]) => method === 'strokePoints').length, 1);
  }
});

test('hook contact keeps the flight pen and loses the tip, release and missing ends leave no geometry', () => {
  const { g, calls } = recorder();
  const bodies = new Map([[1, { x: 1, y: 2 }], [2, { x: 20, y: 8 }]]);
  const flight = { a: 1, x: 18, y: 8 };
  const tether = { a: 1, b: 2 };
  for (const [zoom, pixels] of [[1.12, 3], [0.5, 2], [0.2, 1]]) {
    const view = { zoom, nearView: () => true };
    drawHookFlights(g, [flight], bodies, view);
    assert.equal(calls[0][1][0], pixels / zoom);
    assert.deepEqual(calls.at(-1), ['fillCircle', [18, 8, HOOK[1].scale * (pixels / zoom / ROPE[0].width)]]);
    calls.length = 0;
    drawTethers(g, [tether], bodies, view);
    assert.equal(calls[0][1][0], pixels / zoom);
    assert.equal(calls.at(-1)[0], 'lineBetween');
    calls.length = 0;
    drawTethers(g, [], bodies, view);
    drawHookFlights(g, [], bodies, view);
    for (const missing of [1, 2]) {
      const visible = new Map(bodies);
      visible.delete(missing);
      drawTethers(g, [tether], visible, view);
      if (missing === 1) drawHookFlights(g, [flight], visible, view);
    }
    assert.deepEqual(calls, []);
  }
});

test('gate pen follows the short side in either orientation, then gives way to the marker', async () => {
  const { drawGates } = await import('../public/frame-drawing.js');
  const pens = [];
  const images = { begin() {}, end() {}, draw(...args) { pens.push(args[6].rimWidth); } };
  const door = { kind: 'door', x: 0, y: 0, w: 80, h: 14 };
  const gates = [door, { ...door, w: 14, h: 80, open: true }, { ...door, h: 24 }];
  const view = { light: () => 0xffffff, shine: (_x, _y, color = 0xffffff) => color, nearView: () => true, zoom: 0.35, medLod: true };
  drawGates(images, gates, view);
  drawGates(images, [door], { ...view, zoom: 0.19, lowLod: true });
  assert.deepEqual(pens, [17 / 6, 17 / 6, 4, undefined]);
});

function depotLot() {
  const doc = JSON.parse(readFileSync(new URL('./fixtures/authored-depot-fenced-lot.json', import.meta.url), 'utf8'));
  const { result } = compileAuthoredReference(doc);
  const context = createGenerationContext(1);
  stampBuiltMap(context, { cellSize: doc.brief.cellSize, regions: [result], pairs: [] }, { x: 0, y: 0 });
  return { map: context.map, outline: context.map.appearance.outlines.find(o => o.id === 'lot-fence') };
}

test('recordStatic applies material swatch overrides to named fence runs', () => {
  const { outline } = depotLot();
  outline.material = 'oxidizedMetal';
  const { map } = arena({ cols: 8, rows: 8 });
  map.appearance = { ...map.appearance, outlines: [outline] };
  const record = overrides => {
    const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
    recordStatic(cache, map, { ink: themeColors('signature'), art: fullCatalog, overrides }, new Map(), () => {});
    return cache.drawings.flat();
  };
  const original = record({});
  const changed = record({ swatches: { 'urban.oxidizedMetal': '#ff00ff', 'urban.structuralVoid': '#000000' } });
  assert.ok(!original.some(args => Array.isArray(args) && args.includes(0xff00ff)));
  assert.ok(changed.some(args => Array.isArray(args) && args.includes(0xff00ff)));
  const dark = mix(0xff00ff, 0x000000, 0.55);
  assert.ok(changed.some(args => Array.isArray(args) && args.includes(dark)));
});

test('case and sensor housings receive the camera pen above marker detail', async () => {
  const { drawContainers, drawSensors } = await import('../public/frame-drawing.js');
  const body = { owner: { kind: 'container' }, shape: { kind: 'box', hx: 20, hy: 8 }, x: 0, y: 0 };
  for (const [zoom, expected] of [[0.3, [20 / 6, 4]], [0.19, [undefined, undefined]]]) {
    const view = { light: () => 0xffffff, shine: (_x, _y, color = 0xffffff) => color, nearView: () => true, now: 0, zoom, medLod: true, lowLod: zoom < 0.2 };
    const { g, calls } = recorder();
    drawContainers(g, [body], view);
    const sensors = [{ x: 0, y: 0 }];
    view.fields = new AttackFields(null, { obstacles: [], gates: [], sensors });
    drawSensors(recorder().g, g, sensors, view);
    const pens = calls.filter(([method]) => method === 'draw').map(([, args]) => args[6].rimWidth);
    assert.deepEqual(pens, expected);
  }
});

test('an idle camera brackets to solid tall geometry with its lens at the sensor', async () => {
  const { drawSensors } = await import('../public/frame-drawing.js');
  const { recordCameraPlates } = await import('../public/camera-mount.js');
  const sensors = [{ x: 120, y: 100 }];
  const obstacles = [
    { kind: 'building', buildingId: 'depot', x: 26, y: 20, w: 80, h: 66 },
    { kind: 'crate', x: 110, y: 98, w: 3, h: 4 },
    { kind: 'window', x: 116, y: 87, w: 8, h: 3 },
  ];
  const fields = new AttackFields(null, { sensors, gates: [], obstacles });
  const view = { fields, zoom: 1.12, nearView: () => true, light: () => 0xffffff };
  const { g, calls } = recorder();
  drawSensors(g, g, sensors, view);
  const arm = calls.find(([op]) => op === 'lineBetween')[1];
  assert.ok(near(arm[0], 106) && near(arm[1], 86), 'the arm meets the building corner past low clutter and glass');
  assert.deepEqual(arm.slice(2), [120, 100]);
  assert.deepEqual(calls.find(([op]) => op === 'draw')[1].slice(3, 5), [120, 100]);
  assert.ok(!calls.some(([op]) => op.startsWith('fill')), 'idle hardware casts no field');

  const tiles = recorder(), cap = recorder();
  recordCameraPlates(tiles.g, fields.mounts, new Map([['depot', {}]]));
  const [, [, , drawPlate, key]] = tiles.calls.find(([op]) => op === 'recordWall');
  assert.equal(key, 'roof:depot', 'the plate fades with the roof that covers the bracket');
  drawPlate(cap.g, 2, false, true);
  const plate = cap.calls.find(([op]) => op === 'lineBetween')[1];
  assert.deepEqual(plate.slice(0, 2), arm.slice(0, 2), 'the eave and wall share a mounting point');
});

test('only the warning has an outline, moving fire draws last and a paused frame repeats', async () => {
  const { drawTraps } = await import('../public/frame-drawing.js');
  const warning = { kind: 'flame', x: 0, y: 0, heading: 0, warning: true };
  const active = { ...warning, x: 100, heading: Math.PI / 2, firing: true };
  const images = { begin() {}, draw() {}, end() {} };
  const view = { zoom: .5, tick: 9, fields: new AttackFields(null, { gates: [], obstacles: [] }),
    shine: () => 0xffffff, lit: x => x !== 1, nearView: (x, y, pad) => x < pad };
  const capture = traps => {
    const { g, calls } = recorder();
    drawTraps(g, g, images, traps, view);
    return calls;
  };
  const fire = capture([active]), tell = capture([warning]);
  assert.deepEqual(capture([active, warning, { ...active, x: 1 }, { ...active, x: 300 }, { ...warning, spent: true }]), [...tell, ...fire]);
  assert.deepEqual(capture([warning, active]), [...tell, ...fire]);
  assert.equal(tell.filter(([op]) => op === 'strokePoints').length, 2);
  assert.ok(fire.length && !fire.some(([op]) => op === 'strokePoints'));
  const coords = p => [Math.round(p.x), Math.round(p.y)];
  const arc = tell.find(([op]) => op === 'fillPoints')[1][0].slice(0, -1);
  assert.deepEqual(coords(arc[0]), [192, -144]);
  assert.deepEqual(coords(arc.at(-1)), [192, 144]);
  assert.deepEqual(coords(arc[(arc.length - 1) / 2]), [240, 0]);
  assert.ok(fire.find(([op]) => op === 'fillPoints')[1][0].some(p => Math.abs(p.x - 100) < 1e-6 && p.y > 140));
  view.tick += .5;
  assert.notDeepEqual(capture([active]), fire);
  view.zoom = 1.12;
  assert.equal(capture([warning]).filter(([op, args]) => op === 'fillPoints' && args[0].length === 3).length, 5);
  assert.deepEqual(capture([{ ...warning, warning: false }]), []);
});

test('the warning, fire and camera flash stop at cover and refresh when the known door opens', async () => {
  const { drawSensors, drawTraps } = await import('../public/frame-drawing.js');
  const sensors = [{ x: 20, y: 150 }];
  const gate = { id: 'door', kind: 'door', x: 110, y: 150, w: 6, h: 300, open: false };
  const fields = new AttackFields(await initCoreSight(), { sensors, gates: [gate], obstacles: [] });
  const view = { fields, zoom: 1.12, tick: 5, alpha: 0, nearView: () => true, lit: () => true, shine: () => 0xffffff, light: () => 0xffffff };
  const flash = { kind: 'camera-flash', x: 20.001, y: 150, radius: defaultContent().traps.camera.range, life: 12 };
  const trap = { id: 'jet', ...sensors[0], kind: 'flame', warning: true, heading: 0 };
  const paint = () => {
    const { g, calls } = recorder();
    drawSensors(g, g, sensors, view);
    drawEffects(g, [flash], view);
    drawTraps(g, g, g, [trap, { ...trap, firing: true }], view);
    assert.ok(!calls.some(([op]) => op === 'strokeCircle' || op === 'fillCircle'), 'no sweeping radar');
    return calls.filter(([op]) => op === 'fillPoints').flatMap(([, args]) => args[0]);
  };
  const closed = paint();
  assert.ok(closed.length && closed.every(p => p.x <= gate.x - gate.w / 2 + .01));
  fields.setGates([{ ...gate, open: true }]);
  assert.ok(paint().some(p => p.x > 400), 'the camera sees past the shorter flame sector');
  fields.setGates([gate]);
  assert.deepEqual(paint(), closed);

  const beam = (effect, overrides = {}, camera = defaultContent().traps.camera) => {
    const layer = recorder({ scene: { game: { renderer: { gl: {} } } } }), foreground = recorder();
    drawEffects(foreground.g, [effect], { ...view, ...overrides }, camera, layer.g);
    assert.deepEqual(foreground.calls, [], 'the cone uses the sight-masked layer without a separate burst');
    return layer.calls;
  };
  const opacity = calls => calls.find(([op]) => op === 'fillGradientStyle')[1][4];
  const onset = beam(flash);
  const fan = onset.filter(([op]) => op === 'fillTriangle');
  assert.ok(fan.length && fan.every(([, [x, y, ax, , bx]]) =>
    x === 20 && y === 150 && Math.max(ax, bx) <= gate.x - gate.w / 2 + .01), 'lit rays run from the camera to the closed door');
  assert.ok(opacity(onset) > opacity(beam({ ...flash, life: 6 })), 'the cone fades');
  assert.deepEqual(beam({ ...flash, x: 21 }), [], 'an unmatched origin cannot flash a nearby camera');
  assert.deepEqual(beam(flash, {}, null), [], 'directed playback omits personal feedback');
  assert.deepEqual(beam(flash, { lit: () => false }), [], 'a hidden sensor gives away no acquisition');
  assert.deepEqual(beam({ ...flash, life: 1 }, { alpha: 1 }), [], 'no cone after expiry');
  assert.deepEqual(beam(flash), onset, 'resampling a player frame restores the same flash');
});

test('remembered trap hardware stays shaded and frozen without live danger fields', async () => {
  const { drawTraps } = await import('../public/frame-drawing.js');
  const { g, calls: effects } = recorder(), bodies = [];
  const images = { begin() {}, end() {}, draw(...args) { bodies.push(args); } };
  const view = { tick: 500, alpha: .75, zoom: 1.12, lit: () => false, nearView: () => true,
    shine: (_x, _y, color = 0xffffff) => color };
  const trap = { x: 100, y: 100, homeX: 100, homeY: 100, heading: 1, remembered: true, lastSeenTick: 15 };
  drawTraps(g, g, images, [{ ...trap, kind: 'mine', warning: true, cooldown: 1 },
    { ...trap, kind: 'flame', firing: true }, { ...trap, kind: 'spider', x: 130 }], view);
  assert.equal(bodies.length, 4, 'mine, flame hardware and the old spider pose remain');
  assert.ok(bodies.every(args => args[8].alpha === .55), 'remembered hardware falls into shade');
  assert.deepEqual(effects, [], 'old fuse, flame field and home ring stay quiet');
  bodies.length = 0;
  drawTraps(g, g, images, [{ ...trap, kind: 'mine', spent: true }, { ...trap, kind: 'mine', remembered: false }], view);
  assert.deepEqual(bodies, [], 'observed spent traps and unobserved live traps remain hidden');

  const web = { seamA: { x: 0, y: -15 }, seamB: { x: 0, y: 15 }, footA: { x: 110, y: -66 },
    footB: { x: 110, y: 66 }, trip: { x: 75, y: 162 }, crawlTicks: 10 };
  const spider = { ...trap, kind: 'spider', x: 60, y: 0, homeX: 60, homeY: 0, web, awake: true, emergeAt: 20 };
  drawTraps(g, g, images, [spider], view);
  const old = structuredClone(bodies);
  assert.equal(bodies[0][3], 30, 'emergence holds its last seen pose');
  bodies.length = 0;
  drawTraps(g, g, images, [spider], { ...view, tick: 900, alpha: 0 });
  assert.deepEqual(bodies, old, 'hidden elapsed time cannot move the spider');
  assert.deepEqual(effects, [], 'hidden silk cannot acquire a warning');
});

test('a seen transit platform lights only while the server reports attendance or arrival', async () => {
  const { drawStationLights } = await import('../public/frame-drawing.js');
  const { g, calls } = recorder();
  const stations = [{ id: 'surface', x: 100, y: 80 }, { id: 'hidden', x: 300, y: 80 }];
  const view = { lit: x => x < 200, nearView: () => true };
  drawStationLights(g, stations, ['hidden'], view);
  drawStationLights(g, stations, undefined, view);
  assert.deepEqual(calls, []);
  drawStationLights(g, stations, ['surface', 'hidden'], view);
  assert.equal(calls.filter(([op]) => op === 'strokeRoundedRect').length, 1);
  assert.equal(calls.filter(([op, args]) => op === 'fillRoundedRect' && args[2] === 8).length, 6);
});

test('the turret rises from the hatch, holds, reverses continuously and freezes out of sight', async () => {
  const { drawTraps } = await import('../public/frame-drawing.js');
  const trap = { kind: 'turret', x: 100, y: 100, deployedAt: 20 };
  const render = (tick, state = {}) => {
    const bodies = [];
    const images = { begin() {}, end() {}, draw(binding, w, h, x, y, angle, ink, shadow, opts) {
      bodies.push([binding.asset, opts.scale ?? 1, x, y]);
    } };
    drawTraps(null, null, images, [{ ...trap, ...state }], {
      tick, alpha: tick % 1, nearView: () => true, lit: () => !state.remembered, shine: () => 0xffffff,
    });
    return bodies;
  };
  const closed = render(10), halfway = render(15), open = render(20, { aiming: true });
  assert.deepEqual(closed.map(([asset]) => asset), ['trap-hatch']);
  assert.deepEqual(halfway.map(([asset]) => asset), ['trap-hatch', 'trap-turret-base', 'trap-turret-barrel']);
  assert.ok(halfway[2][1] > 0 && halfway[2][1] < halfway[1][1] && halfway[1][1] < 1);
  assert.deepEqual(open.map(([asset]) => asset), ['trap-turret-base', 'trap-turret-barrel']);
  assert.deepEqual(render(40, { retractAt: 40 }), open);
  assert.deepEqual(render(45, { retractAt: 40 }), halfway);
  assert.deepEqual(render(45, { deployedAt: 50 }), halfway);
  assert.deepEqual(render(50, { retractAt: 40 }), closed);
  assert.deepEqual(render(500, { lastSeenTick: 15.5, remembered: true }), render(15.5));
  const shot = { cooldown: defaultContent().traps.turret.cooldown, aiming: true };
  assert.deepEqual(render(500, { ...shot, lastSeenTick: 20.25, remembered: true }), render(20.25, shot));
});

test('known opened trunks draw through fog while their interaction hint still needs sight', () => {
  const { g, calls } = recorder();
  const point = { index: 0, x: 100, y: 100, normal: { x: 1, y: 0 } };
  const view = { lit: () => false, nearView: () => true, light: () => 0xffffff };
  drawOpenedTrunks(g, [point], [0], view);
  assert.ok(calls.length > 0, 'the hatch is drawn beneath the normal static fog shade');
  assert.equal(nearbyTrunk([point], { role: 'contestant', status: 'active', x: 105, y: 100 }, view), undefined);
});

test('trap hardware uses the cached view pen and low LOD omits it', async () => {
  const { drawTraps } = await import('../public/frame-drawing.js');
  const { cachedPenWidth } = await import('../public/silhouette-pen.js');
  const calls = [];
  const images = { begin() {}, end() {}, draw(...args) { calls.push(args); } };
  const { g, calls: effects } = recorder();
  const traps = [
    { kind: 'mine', x: 0, y: 0 },
    { kind: 'spider', x: 0, y: 0, homeX: 0, homeY: 0 },
    { kind: 'turret', x: 0, y: 0 },
    { kind: 'flame', x: 0, y: 0, heading: Math.PI / 3 },
  ];
  const view = { fields: new AttackFields(null, { gates: [], obstacles: [] }),
    light: () => 0xffffff, shine: (_x, _y, color = 0xffffff) => color, zoom: 0.35, medLod: true, lit: () => true, nearView: () => true };
  drawTraps(g, g, images, traps, view);
  assert.equal(calls.length, 4);
  assert.deepEqual(calls.map(call => call[6].rimWidth),
    [28, 26, 38, 38].map(span => cachedPenWidth(view.zoom, span)));
  assert.ok(calls.slice(2).every(call => call[0].asset === 'trap-hatch' && !call[0].shadow && !call[7]));
  assert.equal(calls[1][7], null);
  assert.deepEqual(effects, [], 'a resting spider and idle mounts give no warning');
  calls.length = 0;
  const shadow = {};
  drawTraps(g, g, images, [{ ...traps[1], x: 25 }, { ...traps[2], aiming: true }, { ...traps[3], warning: true }], view, shadow);
  assert.ok(calls.length === 5 && calls.every(call => call[6].alert), 'roaming, aiming and warning light their hardware');
  assert.ok(calls.every(call => call[7] === shadow));
  assert.equal(calls[2][0].asset, 'trap-turret-barrel');
  assert.equal(calls[3][0].asset, 'trap-flame-base');
  assert.equal(calls[4][0].asset, 'trap-flame-nozzle');
  assert.equal(calls[4][5], Math.PI / 3);
  assert.equal(calls[4][6].trapKind, 'flame');
  assert.ok(effects.some(([op]) => op === 'strokeCircle'), 'the web shows once the spider leaves home');
  const loaded = defaultContent().traps.turret.cooldown;
  const extension = [0, 1, 3].map(age => {
    calls.length = 0;
    drawTraps(g, g, images, [{ ...traps[2], aiming: true, cooldown: loaded - age }], view, shadow);
    assert.equal(calls[0][3], 0, 'the base stays put');
    return calls[1][3];
  });
  assert.ok(extension[0] < extension[1] && extension[1] < extension[2] && extension[2] === 0);
  const { blast, fuse } = contentById('content-mine-fuse-1').traps.mine, discs = [];
  for (const cooldown of [fuse, 1]) {
    calls.length = effects.length = 0;
    drawTraps(g, g, images, [{ ...traps[0], warning: true, cooldown }], view, undefined, undefined, contentById('content-mine-fuse-1').traps);
    assert.equal(calls[0][6].alert, true, 'a lit mine lights its hardware');
    assert.equal(effects.find(([op]) => op === 'strokeCircle')[1][2], blast, 'the ring marks the blast');
    discs.push(effects.filter(([op]) => op === 'fillCircle').at(-1)[1][2]);
  }
  assert.ok(discs[0] === 0 && discs[1] > blast * 0.9, 'and fills as the fuse burns');
  const threads = () => effects.filter(([op]) => op === 'strokePoints');
  effects.length = 0;
  const roaming = [{ ...traps[1], x: 25 }];
  drawTraps(g, g, images, roaming, view);
  assert.equal(threads().length, 0, 'at distance the web keeps only the range ring');
  drawTraps(g, g, images, roaming, { ...view, zoom: 1.12, medLod: false });
  assert.equal(threads().length, 2);
  calls.length = 0;
  drawTraps(g, g, images, traps, { ...view, lowLod: true });
  assert.equal(calls.length, 4);
  assert.ok(calls.every(call => !call[6].alert), 'returning to an idle frame restores the resting art');
  for (const call of calls) assert.equal(call[6].rimWidth, undefined);
  for (const name of ['trap-mine', 'trap-spider', 'trap-turret-base', 'trap-turret-barrel', 'trap-flame-base', 'trap-flame-nozzle']) {
    const layout = fitPoint(asset(name), { x: -20, y: -20, w: 40, h: 40 }, { rimWidth: 4 });
    assert.equal(layout.items.find(item => item.node.id === 'rim').shape.stroke.width, 4);
  }
});

test('a quiet fan spans its pins and a spotted spider crawls from the seam on match time', async () => {
  const { drawTraps } = await import('../public/frame-drawing.js');
  const { trapSightPoints } = await import('../public/spider-web.js');
  const web = {
    seamA: { x: 0, y: -15 }, seamB: { x: 0, y: 15 }, footA: { x: 110, y: -66 },
    footB: { x: 110, y: 66 }, trip: { x: 75, y: 162 }, crawlTicks: 10,
  };
  const trap = { kind: 'spider', x: 60, y: 0, homeX: 60, homeY: 0, web, awake: false };
  const draw = (tick, visible = () => true, lowLod = false) => {
    const { g, calls } = recorder(), bodies = [];
    const points = trapSightPoints([trap], tick);
    const lit = (x, y) => {
      assert.ok(points.some(p => p.x === x && p.y === y), 'the fog pass sampled this position');
      return visible(x, y);
    };
    const images = { begin() {}, end() {}, draw(...args) { bodies.push(args); } };
    drawTraps(g, g, images, [trap], { tick, zoom: lowLod ? .15 : 1.12, lowLod, nearView: () => true, lit, shine: (_x, _y, c) => c });
    return { calls, bodies };
  };
  const rest = draw(10);
  assert.equal(rest.bodies.length, 0);
  assert.deepEqual(rest.calls.find(([op]) => op === 'strokePoints')[1][0], [web.seamA, web.seamB, web.footB, web.footA]);
  assert.deepEqual(rest.calls.find(([op]) => op === 'lineBetween')[1], [110, 66, 75, 162]);
  assert.ok(draw(10, undefined, true).calls.length < rest.calls.length);
  Object.assign(trap, { awake: true, emergeAt: 20 });
  assert.equal(draw(10).bodies[0][3], 0);
  const middle = draw(15);
  assert.equal(middle.bodies[0][3], 30);
  assert.deepEqual(draw(15), middle);
  assert.deepEqual(draw(15, () => false), { calls: [], bodies: [] });
  assert.equal(draw(15, x => x > 40).bodies.length, 0, 'the mesh can show without the moving body');
  assert.equal(draw(19).bodies[0][3], 54);
});

test('the snare closes on the projected hit and ends with it', () => {
  const { g, calls } = recorder();
  const hit = { kind: 'grapple', x: 10, y: 20, radius: 35 };
  const view = { alpha: 0, lit: () => true, nearView: (_x, _y, pad) => pad > 70 };
  const grip = life => {
    calls.length = 0;
    drawEffects(g, [{ ...hit, life }], view);
    const [, [points]] = calls.find(([op]) => op === 'strokePoints');
    const ends = calls.filter(([op]) => op === 'lineBetween');
    assert.equal(ends.length, 4);
    for (const [, [, , x, y]] of ends) assert.ok(Math.hypot(x - hit.x, y - hit.y) > 70);
    return points[0].x - hit.x;
  };
  assert.ok(grip(12) > hit.radius);
  assert.ok(grip(2) < hit.radius);
  calls.length = 0;
  drawEffects(g, [{ ...hit, life: 0 }], view);
  drawEffects(g, [{ ...hit, life: 12 }], { ...view, lit: () => false });
  assert.deepEqual(calls, []);
});

test('Effect redraws a sought frame from its lifetime and omits hidden sources and anchors', () => {
  const { g, calls } = recorder();
  const view = { alpha: 0.5, fogged: true, lit: x => x > 0, nearView: () => true };
  const burst = { kind: 'explosion', x: 5, y: 6, radius: 48, life: 8 };
  const render = life => {
    calls.length = 0;
    drawEffects(g, [{ ...burst, life }], view);
    return calls.slice();
  };
  const first = render(8);
  assert.deepEqual(first.at(-1), ['strokeCircle', [5, 6, 33]]);
  assert.deepEqual(first.at(-2), ['lineStyle', [2, 0xffe08a, 0.625]]);
  assert.notDeepEqual(render(2), first);
  assert.deepEqual(render(8), first);
  assert.deepEqual(render(0), []);
  calls.length = 0;
  drawEffects(g, [burst], { ...view, zoom: 0.2, lowLod: true });
  assert.equal(calls.filter(([method]) => method === 'lineBetween').length, 9);
  assert.equal(calls.some(([method]) => method === 'strokeCircle'), false, 'drop the decorative ring');
  calls.length = 0;
  drawEffects(g, [burst], { ...view, nearView: () => false });
  assert.deepEqual(calls, []);
  calls.length = 0;
  const hidden = { ...burst, x: -5, kind: 'prop' };
  const bodies = new Map([[1, burst], [2, hidden]]);
  drawEffects(g, [{ ...burst, x: -5 }], view);
  drawShots(g, [hidden], view);
  drawTethers(g, [{ a: 1, b: 2 }], bodies, view);
  drawHookFlights(g, [{ a: 1, ...hidden }], bodies, view);
  assert.deepEqual(calls, []);
});

test('crowded effects keep primary marks and spend accents only on visible live sources', () => {
  const { g, calls } = recorder();
  const view = { alpha: 0, lit: x => x > 0, nearView: x => x < 100 };
  const burst = { kind: 'explosion', y: 0, radius: 48, life: 8 };
  const bursts = [1, 2, 3, -1, 100].map(x => ({ ...burst, x }));
  bursts.push({ ...burst, x: 4, life: 0 });
  const positions = shape => calls.filter(([method]) => method === shape).map(([, args]) => args[0]);
  drawEffects(g, bursts, view);
  assert.deepEqual(positions('fillCircle'), [1, 2, 3]);
  assert.deepEqual(positions('strokeCircle'), [2, 3]);
  calls.length = 0;
  drawEffects(g, [bursts[0], { ...bursts[1], kind: 'concussion' }, bursts[2]], view);
  assert.deepEqual(positions('strokeCircle'), [2, 2, 3]);
});

test('effect pen selection is explicit and independent of layer width', () => {
  const { g, calls } = recorder();
  const layers = [
    { shape: 'ring', colour: 1, width: 3 },
    { shape: 'ring', colour: 2, width: 4, pen: true },
  ];
  drawEffect(g, layers, { x: 0, y: 0 }, { pen: 7 });
  assert.deepEqual(calls.filter(([method]) => method === 'lineStyle').map(([, args]) => args[0]), [3, 7]);
  for (const [kind, index] of [['shock', 0], ['scan', 0], ['loot', 0], ['stun-pulse', 1],
    ['dash', 1], ['explosion', 1], ['flash', 1], ['concussion', 1]]) {
    assert.equal(EFFECTS[kind][index].pen, true);
  }
  assert.equal(EFFECTS.explosion[2].pen, undefined);
  assert.equal(SHOTS.tracer[0].pen, true);
});

test('impact rings drop below half zoom while the tracer keeps its direction', async () => {
  const { FrameView } = await import('../public/frame-drawing.js');
  const { g, calls } = recorder();
  const view = new FrameView();
  const burst = { kind: 'explosion', x: 5, y: 6, radius: 48, life: 8 };
  const shot = { x: 5, y: 6, dx: 10, dy: 20 };
  for (const [zoom, detail] of [[0.499, false], [0.5, true], [0.501, true]]) {
    view.setCamera({ x: 0, y: 0, zoom }, 640, 360);
    calls.length = 0;
    drawEffects(g, [burst], view);
    assert.equal(calls.some(([method]) => method === 'strokeCircle'), detail);
    calls.length = 0;
    drawShots(g, [shot], view);
    assert.equal(calls.filter(([method]) => method === 'fillTriangle').length, 1);
  }
});

test('visible tethers, hook flights and shots draw their geometry', () => {
  const { g, calls } = recorder();
  const view = { fogged: true, lit: () => true, nearView: () => true };
  const bodies = new Map([[1, { x: 5, y: 6 }], [2, { kind: 'prop', x: 15, y: 16 }]]);
  drawTethers(g, [{ a: 1, b: 2 }], bodies, view);
  assert.deepEqual(calls.filter(([method]) => method === 'lineBetween'), [['lineBetween', [5, 6, 15, 16]]]);
  calls.length = 0;
  drawHookFlights(g, [{ a: 1, x: 25, y: 26 }], bodies, view);
  assert.deepEqual(calls.filter(([method]) => method === 'lineBetween'), [['lineBetween', [5, 6, 25, 26]]]);
  assert.deepEqual(calls.filter(([method]) => method === 'fillCircle'), [['fillCircle', [25, 26, 4]]]);
  calls.length = 0;
  drawShots(g, [{ x: 25, y: 26, dx: 10, dy: 20 }], view);
  const [, [ax, ay, bx, by, tailX, tailY]] = calls.find(([method]) => method === 'fillTriangle');
  assert.deepEqual([(ax + bx) / 2, (ay + by) / 2, tailX, tailY], [25, 26, 18, 12]);
  assert.ok(near((ax - bx) * 10 + (ay - by) * 20, 0), 'head spans across the velocity');
  calls.length = 0;
  drawShots(g, [{ x: 25, y: 26, dx: 0, dy: 0 }], view);
  assert.equal(calls.at(-1)[0], 'fillCircle');
});

test('inherited names use the unknown effect and shot fallbacks and produce no event glow', () => {
  const { g, calls } = recorder();
  const view = { lit: () => true, alpha: 0 };
  const effect = kind => {
    calls.length = 0;
    drawEffects(g, [{ kind, x: 5, y: 6, radius: 20, life: 8 }], view);
    return calls.slice();
  };
  const fallback = effect('unknown');
  assert.ok(fallback.some(([method]) => method === 'strokeCircle'));
  assert.deepEqual(effect('constructor'), fallback);
  const shot = tool => {
    calls.length = 0;
    drawShots(g, [{ tool, x: 5, y: 6, dx: 10, dy: 20 }], view);
    return calls.slice();
  };
  const tracer = shot('unknown');
  assert.ok(tracer.some(([method]) => method === 'fillTriangle'));
  assert.deepEqual(shot('constructor'), tracer);
  assert.deepEqual(resolveEventLights({ effects: [{ id: 1, kind: 'constructor', x: 5, y: 6, life: 8 }] }), []);
});

test('pickup badge pen and charge row clear each other at the high-detail zoom boundary', () => {
  const badge = fitPoint(asset('pickup-badge'), { x: -12, y: -12, w: 24, h: 24 }, { rimWidth: 4 });
  assert.equal(badge.items.find(item => item.node.id === 'rim').shape.stroke.width, 4);
  const images = { begin() {}, draw() {}, end() {} };
  const item = { id: 'cell', kind: 'cell', x: 0, y: 0, capacity: 3, charge: 2 };
  const draw = zoom => {
    const { g, calls } = recorder();
    drawItems(g, images, [item], new Map(), { light: () => 0xffffff, shine: (_x, _y, color = 0xffffff) => color, zoom, lowLod: false, medLod: zoom < 0.5, nearView: () => true, lit: () => true }, null, {});
    return calls;
  };
  for (const [zoom, y] of [[1.12, 17], [0.5, 19]]) {
    const marks = draw(zoom).filter(([method]) => method === 'fillCircle' || method === 'strokeCircle');
    assert.deepEqual(marks.map(([, args]) => args.slice(0, 2)), [[-6, y], [0, y], [6, y]]);
  }
  assert.equal(draw(0.49).filter(([method]) => method === 'fillCircle' || method === 'strokeCircle').length, 0);
});

test('a polygon skin reads its fill role and its edge profile as bands and lines by depth', () => {
  const skin = readPolygonSkin(asset('polygon-plain'));
  assert.deepEqual(skin.fill, { role: 'surface', alpha: 1 });
  assert.deepEqual(skin.bands.map(b => ({ ...b, ...(b.d0 !== undefined ? { d0: +b.d0.toFixed(3), d1: +b.d1.toFixed(3) } : {}) })), [
    { kind: 'band', d0: -1.5, d1: 1.5, role: 'surface.outline', alpha: 1, id: 'outline' },
    { kind: 'line', d: 0, width: 2, role: 'highlight', alpha: 0.22, id: 'highlight' },
  ]);
});

test('polygon offsets mitre inward whichever way the outline winds, and clip a sharp corner', () => {
  const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  for (const points of [square, [...square].reverse()]) {
    const inner = offsetPolygon(points, 2);
    for (const p of inner) assert.ok(near(Math.abs(p.x - 5), 3) && near(Math.abs(p.y - 5), 3), JSON.stringify(inner));
  }
  const sliver = [{ x: 0, y: 0 }, { x: 100, y: 5 }, { x: 0, y: 10 }];
  const tip = offsetPolygon(sliver, 1)[1];
  assert.ok(Math.hypot(tip.x - 100, tip.y - 5) <= 4 + 1e-9, 'a mitre is at most four times the depth');
});

test('a polygon draws its fill, then a mitred band per exposed edge, then its lines; an unexposed edge gets none', () => {
  const skin = readPolygonSkin(asset('polygon-plain'));
  const angled = [{ x: -60, y: 20 }, { x: 50, y: -40 }, { x: 65, y: -14 }, { x: -45, y: 46 }];
  const all = recorder();
  drawPolygon(all.g, angled, skin, role => ({ surface: 1, 'surface.outline': 2, highlight: 3 })[role]);
  assert.deepEqual(all.calls.map(([m]) => m), ['fillStyle', 'fillPoints', 'fillStyle', 'fillPoints', 'fillPoints', 'fillPoints', 'fillPoints', 'lineStyle', 'strokePoints']);
  const some = recorder();
  drawPolygon(some.g, angled, skin, () => 0, [true, false, true, true]);
  assert.equal(some.calls.filter(([m]) => m === 'fillPoints').length, 1 + 3, 'three edge bands');
  const strokes = some.calls.filter(([m]) => m === 'strokePoints');
  assert.equal(strokes.length, 1, 'one path across the three connected exposed edges');
  assert.equal(strokes[0][1][0].length, 4);
  assert.equal(strokes[0][1][1], false, 'no stroke across the hidden edge');
});

const boxPoints = (x, y, w, h) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];

test('a wall joint leaves only the exposed portions of a partially covered edge in the recorder', () => {
  const points = boxPoints(0, 0, 60, 20);
  const exposed = polygonExposure([{ key: 'wall', points }, { key: 'join', points: boxPoints(20, 20, 20, 30).reverse() }]);
  assert.deepEqual(exposed.get('wall'), [true, true, [[0, 1 / 3], [2 / 3, 1]], true]);
  const { g, calls } = recorder();
  drawPolygon(g, points, readPolygonSkin(asset('wall-building')), () => 0, exposed.get('wall'));
  const strokes = calls.filter(([method]) => method === 'strokePoints')
    .map(([, [path, closed]]) => [path.map(({ x, y }) => [x, y]), closed]);
  assert.deepEqual(strokes, [
    [[[20, 20], [0, 20], [0, 0], [60, 0], [60, 20], [40, 20]], false],
    [[[20, 17], [3, 17], [3, 3], [57, 3], [57, 17], [40, 17]], false],
  ]);
});

test('a void rib is clipped at box boundaries with a consistent world phase on both sides of a seam', () => {
  const entry = { art: asset('ground-void') };
  const binding = ART_BINDINGS.void;
  const skin = polygonSkinWith(readPolygonSkin(entry.art), resolveParams(entry, binding));
  const seam = 512;
  const ribEndpoints = (left, right) => {
    const { g, calls } = recorder();
    drawPolygon(g, boxPoints(left, 10, right - left, 120), skin, () => 0, null, { edges: false });
    const ribs = calls.filter(([method]) => method === 'fillPoints').flatMap(([, [path]]) => path);
    assert.ok(ribs.length > 0);
    assert.ok(ribs.every(p => p.x >= left - 1e-6 && p.x <= right + 1e-6 && p.y >= 10 - 1e-6 && p.y <= 130 + 1e-6));
    return ribs.filter(p => near(p.x, seam)).map(p => p.y.toFixed(6)).sort();
  };
  const before = ribEndpoints(470, seam);
  assert.ok(before.length > 0);
  assert.deepEqual(before, ribEndpoints(seam, 560));
});

test('a run skin reads gauge, rails, pattern tile, posts with spacing and named pieces', () => {
  const plain = readRunSkin(asset('fence-plain')), depot = readRunSkin(asset('fence-depot'));
  assert.equal(plain.thickness, 10); assert.equal(depot.thickness, 10);
  // Spacing has no picture, so it is the binding's (the hybrid; tests/art-params.test.js holds the table).
  assert.equal(plain.spacing, undefined); assert.equal(depot.spacing, undefined);
  // The razor-wire coil repeats over the top rail, one pair of blades on each half turn.
  assert.equal(depot.patternOver.w, 20);
  assert.ok(boundsOf(part(asset('fence-depot'), 'pattern-over-tile')).h > depot.thickness);
  // Each half of a turn carries its own blades, lit as that half: the lower half's in shade, the upper half's lit.
  const ids = depot.patternOver.items.map(i => i.node.id);
  assert.deepEqual(ids.filter(id => id.startsWith('coil')), ['coil-under', 'coil-over']);
  for (const item of depot.patternOver.items.filter(i => i.node.id.startsWith('blade'))) {
    assert.equal(item.shape.fill.role, item.node.id.startsWith('blade-under') ? 'material.dark' : 'material.light', item.node.id);
    assert.ok(ids.indexOf(item.node.id) > ids.indexOf(item.node.id.startsWith('blade-under') ? 'coil-under' : 'coil-over'), `${item.node.id} drawn with its half`);
  }
  assert.deepEqual(ids.filter(id => id.startsWith('blade')), ['blade-under-1a', 'blade-under-1b', 'blade-over-1a', 'blade-over-1b']);
  assert.ok(ids.indexOf('blade-under-1b') < ids.indexOf('coil-over'), 'the shaded half and its blades lie under the lit half');
  assert.deepEqual(depot.rail, [], 'the chain-link skin leaves the ground visible');
  assert.equal(plain.patternOver, null);
  assert.equal(plain.pattern, null); assert.equal(depot.pattern, null, 'no mesh band: the wire carries the look');
  // A post's cap is read apart from its body, to draw over the wire.
  assert.deepEqual(depot.post.map(i => i.node.id), ['post-body']); assert.deepEqual(depot.postTop.map(i => i.node.id), ['post-cap']);
  assert.deepEqual(plain.postTop, []);
  assert.deepEqual([...plain.pieces.keys()], ['gate', 'broken']);
  assert.deepEqual([...depot.pieces.keys()], ['gate', 'broken']);
  assert.deepEqual(depot.railOver.map(i => i.node.id), ['top-rail-line']);
});

test('the depot lot: the run claims its six solid stretches and their thickness; the shed is not claimed', () => {
  const { map, outline } = depotLot();
  const { claimed, thickness } = claimRunColliders(outline, map.obstacles);
  assert.equal(thickness, 10);
  assert.equal(claimed.size, 6);
  assert.ok([...claimed].every(o => o.kind === 'chain-link'));
  assert.ok(map.obstacles.filter(o => !claimed.has(o)).every(o => o.kind !== 'chain-link'), 'every fence collider is drawn by the run');
});

/** Where each kind of call lands, in path distance along the run, from a recorded run. */
function drawnAlong(outline, cache) {
  const legs = runLegs(outline.points), along = p => {
    for (const leg of legs) {
      const s = (p.x - leg.a.x) * leg.u.x + (p.y - leg.a.y) * leg.u.y, t = -(p.x - leg.a.x) * leg.u.y + (p.y - leg.a.y) * leg.u.x;
      if (s >= -8 && s <= leg.length + 8 && Math.abs(t) < 12) return leg.from + s;
    }
    return null;
  };
  return cache.drawings.flatMap(calls => calls.filter((_, i) => i % 2 === 0).map((m, i) => [m, calls[2 * i + 1]]))
    .filter(([m]) => m === 'fillPoints' || m === 'strokePoints').map(([, [points]]) => points.map(along).filter(d => d !== null));
}

// A thin run (11.2.2) keeps its face, and its contour gives way to it: a color between the two.
const thinInk = (face, ink, pen) => mix(face, ink, contourStrength(10, pen));
test('ruin camera pen changes only its contour', () => {
  const source = readFileSync(new URL('../public/assets/art/run-ruin.svg', import.meta.url), 'utf8')
    .replace('</g>\n  <g id="cap">', '<line data-stroke-role="material.light" x1="0" y1="0" x2="40" y2="0" stroke="#fff" stroke-width="3"/><rect data-role="material.dark" x="0" y="-2" width="40" height="2" fill="#333"/></g>\n  <g id="cap">');
  const skin = readRunSkin(compileSvg(source, 'themed-ruin.svg'));
  const walls = [];
  const cache = { wallCache: { recordWall(bounds, thickness, draw) { walls.push(draw); } } };
  const outline = { points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] };
  const colors = { surface: 0xc08040, 'surface.accent': 0x203040, 'material.light': 3, 'material.dark': 4 };
  recordRun(cache, outline, skin, role => colors[role], 10);
  for (const thinFace of [false, true]) {
    const { g, calls } = recorder();
    for (const draw of walls) draw(g, 7, thinFace);
    assert.ok(calls.some(([method, args]) => method === 'lineStyle' && args[0] === 7 && args[1] === (thinFace ? thinInk(0xc08040, 0x203040, 7) : 0x203040)));
    assert.ok(calls.some(([method, args]) => method === 'lineStyle' && args[0] === 3 && args[1] === 3));
    assert.ok(calls.some(([method, args]) => method === 'fillStyle' && args[0] === 0xc08040));
    assert.ok(calls.some(([method, args]) => method === 'fillStyle' && args[0] === 4));
  }
});

test('hedge camera pen and thin face keep the gap clear', () => {
  const skin = readRunSkin(asset('run-hedge'));
  const walls = [];
  const cache = { wallCache: { recordWall(bounds, thickness, draw) { walls.push(draw); } } };
  const outline = { points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], gaps: [{ at: 40, span: 20 }] };
  const colors = { surface: 0xc08040, 'surface.accent': 0x203040 };
  recordRun(cache, outline, skin, role => colors[role], 10);
  for (const thinFace of [false, true]) {
    const { g, calls } = recorder();
    for (const draw of walls) draw(g, 3, thinFace);
    assert.ok(calls.some(([method, args]) => method === 'lineStyle' && args[0] === 3 && args[1] === (thinFace ? thinInk(0xc08040, 0x203040, 3) : 0x203040)));
    assert.ok(calls.some(([method, args]) => method === 'fillStyle' && args[0] === 0xc08040));
    for (const [method, args] of calls) if (method === 'fillPoints') {
      const xs = args[0].map(point => point.x);
      assert.ok(Math.max(...xs) <= 40 || Math.min(...xs) >= 60);
    }
  }
});

test('pipe contour uses the camera pen and thin face while retaining its highlight', () => {
  const skin = readRunSkin(asset('run-pipe'));
  const walls = [];
  const cache = { contourRole: 'surface.outline', wallCache: { recordWall(bounds, thickness, draw) { walls.push(draw); } } };
  const outline = { points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], gaps: [{ at: 40, span: 20 }] };
  const colors = { surface: 0xc08040, 'surface.outline': 0x203040, 'surface.accent': 3 };
  recordRun(cache, outline, skin, role => colors[role], 10);
  for (const thinFace of [false, true]) {
    const { g, calls } = recorder();
    for (const draw of walls) draw(g, 3, thinFace);
    assert.ok(calls.some(([method, args]) => method === 'lineStyle' && args[0] === 3 && args[1] === (thinFace ? thinInk(0xc08040, 0x203040, 3) : 0x203040)));
    assert.ok(calls.some(([method, args]) => method === 'lineStyle' && args[0] === 2 && args[1] === 3), 'the highlight stays');
    assert.ok(calls.some(([method, args]) => method === 'fillStyle' && args[0] === 0xc08040));
    for (const [method, args] of calls) if (method === 'fillPoints') {
      const xs = args[0].map(point => point.x);
      assert.ok(Math.max(...xs) <= 40 || Math.min(...xs) >= 60);
    }
  }
});

for (const theme of ['plain', 'depot']) test(`the depot lot in the ${theme} skin: both openings stay clear of rails, and posts stand at the corners and the gap edges`, () => {
  const { map, outline } = depotLot();
  const skin = readRunSkin(asset(`fence-${theme}`));
  const { thickness } = claimRunColliders(outline, map.obstacles);
  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  recordRun(cache, outline, skin, () => 0xffffff, thickness, ART_BINDINGS[`run.${theme}`].params);
  // Layers of one drawing per leg: rails, pieces, post bodies; the depot skin adds its wire, then the post caps over it.
  const layers = theme === 'depot' ? ['rails', 'pieces', 'posts', 'wire', 'tops'] : ['rails', 'pieces', 'posts'];
  assert.equal(cache.drawings.length, 4 * layers.length);
  const layerOf = name => cache.drawings.slice(4 * layers.indexOf(name), 4 * layers.indexOf(name) + 4);
  // Rail bands are the long shapes; none lies inside a gap.
  for (const { at, span } of outline.gaps) {
    const inside = drawnAlong(outline, { drawings: layerOf('rails') }).filter(ds => ds.length && Math.min(...ds) > at + 1 && Math.max(...ds) < at + span - 1 && Math.max(...ds) - Math.min(...ds) > 20);
    const gate = theme === 'depot' && outline.pieces.some(p => p.at === at && p.name === 'gate');
    assert.equal(inside.length, 0, `nothing long fills the gap at ${at}${gate ? ' except swung-open leaves' : ''}`);
  }
  // Posts at both edges of each gap and at each corner (400, 720, 1120 = 0), all in the post layer, which is recorded
  // after every leg's rails, so a corner post stands over the next leg's rail (tiles replay in order).
  const centres = drawnAlong(outline, { drawings: layerOf('posts') }).filter(ds => ds.length > 3).map(ds => (Math.min(...ds) + Math.max(...ds)) / 2);
  for (const d of [0, 400, 720, 520, 600, 880, 960]) assert.ok(centres.some(c => Math.abs(c - d) < 1.5), `${theme}: a post at ${d}`);
  assert.equal(drawnAlong(outline, { drawings: layerOf('rails') }).filter(ds => ds.length > 3 && Math.max(...ds) - Math.min(...ds) < 8).length, 0, 'no post among the rails');
  if (theme === 'depot') {
    // The wire passes over every post body and under every post cap; the caps stand where the posts do.
    const caps = drawnAlong(outline, { drawings: layerOf('tops') }).map(ds => (Math.min(...ds) + Math.max(...ds)) / 2);
    const at = list => [...new Set(list.map(d => Math.round(d)))].sort((x, y) => x - y);
    assert.deepEqual(at(caps), at(centres), 'a cap on every post');
    assert.ok(caps.every(c => centres.some(d => Math.abs(c - d) < 0.5)), 'each cap on its post');
    assert.ok(drawnAlong(outline, { drawings: layerOf('wire') }).length > 100, 'the coil and its blades, between bodies and caps');
  }
  // Every leg has posts between its corners, the loop's closing leg (1120 to 1440) too.
  assert.ok(centres.some(c => c > 1130 && c < 1430), 'a post on the closing leg');
});

test('two skins over one record: both skins dress the gate and broken stretch', () => {
  const { map, outline } = depotLot();
  const { thickness } = claimRunColliders(outline, map.obstacles);
  const count = theme => {
    const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
    recordRun(cache, outline, readRunSkin(asset(`fence-${theme}`)), () => 0xffffff, thickness, ART_BINDINGS[`run.${theme}`].params);
    return { cache, spans: drawnAlong(outline, cache) };
  };
  const plain = count('plain'), depot = count('depot');
  // Gate leaves reach about 28 units outward across the gap; the plain skin draws its own pair of angled leaves.
  const leaves = cache => cache.drawings.flatMap(calls => calls.filter((c, i) => i % 2 === 1 && calls[i - 1] === 'fillPoints'))
    .filter(([points]) => points.some(p => p.y > 520 + 20));
  assert.ok(leaves(depot.cache).length >= 2, 'two gate leaves swing out of the south gap');
  assert.ok(leaves(plain.cache).length >= 2, 'the plain skin also dresses the gate');
  // The broken piece on the solid north stretch (160–240) clears the mesh under it but keeps the backing.
  const meshIn = spans => spans.filter(ds => ds.length === 2 && Math.min(...ds) > 170 && Math.max(...ds) < 230).length;
  assert.ok(meshIn(depot.spans) < 12, 'torn, not full mesh');
});

test('a run with no colliders draws at the skin\'s nominal thickness, and a skin without a piece leaves the gap plain', () => {
  const outline = { id: 'r', closed: false, points: [{ x: 0, y: 0 }, { x: 200, y: 0 }], gaps: [{ at: 80, span: 40 }], pieces: [{ name: 'gate', at: 80, span: 40 }] };
  const { claimed, thickness } = claimRunColliders(outline, []);
  assert.equal(claimed.size, 0); assert.equal(thickness, null);
  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  const skin = readRunSkin(asset('run-hedge'));
  assert.deepEqual(missingRunPieces(outline, skin), ['gate']);
  recordRun(cache, outline, skin, () => 0, thickness, ART_BINDINGS['run.hedge'].params);
  assert.ok(cache.drawings.at(-1).includes('strokePoints'), 'a cap draws without a post picture');
  const fills = cache.drawings[0].filter((_, i, a) => i % 2 === 1 && a[i - 1] === 'fillPoints').map(([p]) => p);
  const ys = fills.flatMap(p => p.map(q => q.y));
  assert.ok(Math.max(...ys) <= 5.5 + 1e-9 && Math.min(...ys) >= -5.5 - 1e-9, 'within the nominal 10 plus the posts');
  assert.ok(fills.every(p => !(Math.min(...p.map(q => q.x)) > 85 && Math.max(...p.map(q => q.x)) < 115)), 'the gap is plain');
});

test('a run claims only colliders tied to its solid stretches: a box in an opening or partway along is never claimed', () => {
  const outline = { id: 'r', closed: false, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], gaps: [{ at: 40, span: 20 }] };
  const walls = [{ id: 'w1', x: 0, y: -5, w: 40, h: 10 }, { id: 'w2', x: 60, y: -5, w: 40, h: 10 }];
  const inGap = { id: 'crate-gap', x: 45, y: -5, w: 10, h: 10 }, alongSolid = { id: 'crate-solid', x: 10, y: -3, w: 6, h: 6 };
  const both = claimRunColliders(outline, [inGap, alongSolid, ...walls]);
  assert.deepEqual([...both.claimed].map(o => o.id).sort(), ['w1', 'w2']);
  assert.equal(both.thickness, 10, 'the walls set the thickness, not the crates listed first');
  const loose = claimRunColliders(outline, [inGap, alongSolid]);
  assert.equal(loose.claimed.size, 0); assert.equal(loose.thickness, null);
  // A stretch built from two boxes end to end is claimed whole.
  const halves = claimRunColliders(outline, [{ id: 'a', x: 0, y: -5, w: 20, h: 10 }, { id: 'b', x: 20, y: -5, w: 20, h: 10 }, walls[1]]);
  assert.deepEqual([...halves.claimed].map(o => o.id).sort(), ['a', 'b', 'w2']);
});

test('a gap across a corner: the gate bends at the joint, each leg drawing only its slice, and no post stands in the opening', () => {
  const outline = { id: 'r', closed: false, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], gaps: [{ at: 80, span: 40 }], pieces: [{ name: 'gate', at: 80, span: 40 }] };
  const points = calls => calls.filter((_, i) => i % 2 === 1 && ['fillPoints', 'strokePoints'].includes(calls[i - 1])).flatMap(([p]) => p);
  for (const theme of ['depot', 'plain']) {
    const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
    recordRun(cache, outline, readRunSkin(asset(`fence-${theme}`)), () => 0xffffff, 10, ART_BINDINGS[`run.${theme}`].params);
    assert.equal(cache.drawings.length, theme === 'depot' ? 10 : 6, 'a layer of two legs for rails, pieces and posts, plus wire and caps for depot');
    if (theme === 'depot') {
      const first = points(cache.drawings[2]), second = points(cache.drawings[3]);
      assert.ok(first.length && second.length, 'each leg draws its part of the gate');
      assert.ok(first.every(p => p.x <= 100 + 1e-6), `leg 1's slice ends at the corner: max x ${Math.max(...first.map(p => p.x))}`);
      assert.ok(second.every(p => p.y >= -1e-6), `leg 2's slice starts at the corner: min y ${Math.min(...second.map(p => p.y))}`);
    }
    // Posts stand at the gap's edges (80 along the first leg, 20 down the second), never at the corner inside it.
    const posts = [4, 5].flatMap(i => cache.drawings[i].filter((_, j, a) => j % 2 === 1 && a[j - 1] === 'fillPoints').map(([p]) => ({ x: p.reduce((s, q) => s + q.x, 0) / p.length, y: p.reduce((s, q) => s + q.y, 0) / p.length })));
    assert.ok(!posts.some(c => Math.hypot(c.x - 100, c.y) < 10), `${theme}: no post at the corner inside the opening`);
    for (const [x, y] of [[80, 0], [100, 20]]) assert.ok(posts.some(c => Math.hypot(c.x - x, c.y - y) < 2), `${theme}: a post at the gap edge (${x}, ${y})`);
  }
});

test('a competing box on a short stretch never displaces the wall, whichever is listed first; an exact rival claims neither', () => {
  const outline = { id: 'r', closed: false, points: [{ x: 0, y: 0 }, { x: 20, y: 0 }] };
  const wall = { id: 'wall', kind: 'ruin-wall', x: 0, y: -5, w: 20, h: 10 };
  const crate = { id: 'crate', kind: 'crate', x: 2, y: -10, w: 16, h: 20 };
  for (const obstacles of [[crate, wall], [wall, crate]]) {
    const { claimed, thickness } = claimRunColliders(outline, obstacles);
    assert.deepEqual([...claimed].map(o => o.id), ['wall'], `order ${obstacles.map(o => o.id)}`);
    assert.equal(thickness, 10);
  }
  // A box covering exactly the same stretch is a rival: neither is claimed, so neither loses its drawing.
  const twin = { id: 'twin', kind: 'crate', x: 0, y: -10, w: 20, h: 20 };
  for (const obstacles of [[twin, wall], [wall, twin]]) {
    const { claimed, thickness } = claimRunColliders(outline, obstacles);
    assert.equal(claimed.size, 0, `order ${obstacles.map(o => o.id)}`); assert.equal(thickness, null);
  }
});

test('Run family and theme select independently, and unclaimed ruin walls stay Polygon inputs', () => {
  const wall = { kind: 'ruin-wall', x: 0, y: -5, w: 60, h: 10 };
  const rubble = { kind: 'ruin-wall', x: 80, y: 20, w: 30, h: 30 };
  assert.equal(obstacleRun(wall), null);
  assert.equal(obstacleRun(rubble), null);
  const outline = { runKind: 'ruin', points: [{ x: 0, y: 0 }, { x: 60, y: 0 }] };
  assert.deepEqual([...claimRunColliders(outline, [wall, rubble]).claimed], [wall]);
  assert.equal(claimRunColliders({ ...outline, runKind: 'trim' }, [wall]).claimed.size, 0);
  assert.equal(runBinding(undefined, 'depot').asset, 'fence-depot');
  assert.equal(runBinding('hedge', 'depot').asset, 'run-hedge');
  assert.equal(runBinding('ruin', 'depot').asset, 'run-ruin');
});

test('Run rails meet at a non-right-angle corner and claim an aligned rotated collider', () => {
  const points = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 108, y: 36 }];
  const outline = { points };
  const skew = { kind: 'pipe', x: 57, y: -4, w: 54, h: 44,
    points: [{ x: 6, y: 0 }, { x: 54, y: 36 }, { x: 48, y: 44 }, { x: 0, y: 8 }] };
  const straight = { kind: 'pipe', x: 0, y: -5, w: 60, h: 10 };
  const { claimed, thickness } = claimRunColliders(outline, [straight, skew]);
  assert.deepEqual([...claimed], [straight, skew]);
  assert.equal(thickness, 10);
  assert.deepEqual(obstacleRun(skew).outline.points, points.slice(1));
  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  recordRun(cache, outline, readRunSkin(asset('run-pipe')), () => 0xffffff, thickness);
  const fills = cache.drawings.slice(0, 2).map(calls => calls[calls.indexOf('fillPoints') + 1][0]);
  assert.ok(Math.hypot(fills[0][1].x - fills[1][0].x, fills[0][1].y - fills[1][0].y) < 1e-6);
  assert.ok(Math.hypot(fills[0][2].x - fills[1][3].x, fills[0][2].y - fills[1][3].y) < 1e-6);
});

const fullCatalog = compileCatalog((_id, svg) => readFileSync(new URL(`../public${svg}`, import.meta.url), 'utf8'));

test('low LOD open door paints two jambs with a clear middle', () => {
  const { g, calls } = recorder();
  const texture = { getContext: () => g, add() {} };
  const textures = { exists: () => false, createCanvas: () => texture };
  const images = new PointImages({ textures }, null, null, fullCatalog);
  images.texture(fullCatalog.get('gate-door-open'), 80, 14, { ink: themeColors('signature') }, 'low');
  assert.deepEqual(calls.filter(([method]) => method === 'fillRect'), [
    ['fillRect', [0, 0, 7, 14]],
    ['fillRect', [73, 0, 7, 14]],
  ]);
});

function setVentSpacing(t, every) {
  const binding = ART_BINDINGS['roof.vent'];
  const original = binding.params;
  binding.params = { ...original, 'spacing.every': every };
  t.after(() => { binding.params = original; });
}

test('roof vent spacing thins eligible roofs by stable id', t => {
  setVentSpacing(t, 3);
  const buildings = ['building-1408', 'building-103'].map((id, i) =>
    ({ id, x: 100 + 200 * i, y: 100, w: 160, h: 120 }));
  const { map } = arena({ cols: 4, rows: 3, buildings });
  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art: fullCatalog }, new Map(), () => {});
  const count = id => new Set([...cache.overheadByCell.values()].flatMap(cell => cell.get('roof:' + id) || [])).size;
  assert.equal(count('building-1408'), 2, 'roof and vent');
  assert.equal(count('building-103'), 1, 'roof alone');
});

test('roof signs reserve six units before a vent can be drawn', t => {
  setVentSpacing(t, 1);
  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  // Both vents start at y + 70. The signs end at y + 65 and y + 64.
  const buildings = [45, 44].map((dy, index) => ({
    id: `building-${index}`, x: 100 + index * 200, y: 100, w: 160, h: 120,
    appearance: { style: 'teal-shopfront', roofSign: { dx: 60, dy, w: 80, h: 20 } },
  }));
  const { map } = arena({ cols: 12, rows: 6, buildings });
  recordStatic(cache, map, { ink: themeColors('signature'), art: fullCatalog }, new Map(), () => {});
  const count = key => new Set([...cache.overheadByCell.values()].flatMap(cell => cell.get(key) || [])).size;
  assert.equal(count('roof:building-0'), 2, 'five units leaves just the roof and sign');
  assert.equal(count('roof:building-1'), 3, 'six units also fits the vent');
});

test('slice 6 roofs: Polygon skin reads fill/eave/rim/ridges, roofCellBorders trims exposed edges only, primary roof gets marks, no shadow cast', t => {
  setVentSpacing(t, 1);
  const skin = readPolygonSkin(asset('roof'));
  assert.equal(skin.fill.role, 'roof.fill');
  assert.deepEqual(skin.bands.map(b => b.id), ['eave', 'eave-fill', 'rim']);
  assert.equal(skin.pattern.role, 'roof.ridge');
  assert.equal(skin.pattern.phase, 16);

  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  const building = {
    id: 'b-main', x: 100, y: 100, w: 160, h: 120,
    appearance: {
      style: 'teal-shopfront',
      roofSign: { dx: 16, dy: 12, w: 80, h: 20 },
      neglect: { impactCrater: { dx: 120, dy: 80, w: 32, h: 24 } },
    },
  };
  const { map } = arena({
    cols: 4, rows: 3,
    buildings: [building, { id: 'plain', x: 300, y: 120, w: 80, h: 80 }],
    roofs: [
      { id: 'r-primary', buildingId: 'b-main', groupId: 'g1', overhang: 12, bounds: { x: 100, y: 100, w: 160, h: 120 }, origin: { x: 100, y: 100 }, cellSize: 40,
        cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }, { x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 }] },
      { id: 'r-annex', buildingId: 'b-main', groupId: 'g2', bounds: { x: 260, y: 100, w: 40, h: 40 }, origin: { x: 260, y: 100 }, cellSize: 40,
        cells: [{ x: 0, y: 0 }] },
      { id: 'r-awning', groupId: 'g3', bounds: { x: 400, y: 100, w: 40, h: 40 }, origin: { x: 400, y: 100 }, cellSize: 40, overhang: 0,
        cells: [{ x: 0, y: 0 }] },
    ],
  });
  const authoredRoofs = structuredClone(map.roofs);
  const shadowsBefore = cache.shadows.length;
  recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: true, art: fullCatalog }, new Map(), () => {});
  // Only the building footprint + floor erase sit in shadows; roofs themselves cast no ground shadow (A4).
  assert.equal(cache.shadows.length - shadowsBefore, 4, 'one footprint and floor erase per building');
  assert.ok(cache.groups.has('roof:r-primary') && cache.groups.has('roof:r-annex') && cache.groups.has('roof:r-awning'));
  // The fallback vent position intersects the sign, so the primary roof draws 11 cells, the sign and crater.
  const countInGroup = g => [...cache.overheadByCell.values()].reduce((s, m) => {
    for (const id of m.get(g) || []) s.add(id);
    return s;
  }, new Set()).size;
  assert.equal(countInGroup('roof:r-primary'), 13, 'primary roof omits a vent overlapping its sign');
  assert.equal(countInGroup('roof:r-annex'), 1, 'non-primary roof carries no marks or vent');
  assert.equal(countInGroup('roof:r-awning'), 1, 'overhang-0 awning skips eave and vent');
  assert.deepEqual(map.roofs, authoredRoofs, 'visual eaves preserve authored 12 and zero overhang records');
  const crater = cache.overheadDrawings[11];
  const fragments = crater.flatMap((op, i) => op === 'fillPoints' ? [crater[i + 1][0]] : []);
  assert.ok(fragments.length && fragments.some(points => points.some(p => p.y > 180)), 'retain wear below the elbow');
  assert.ok(fragments.every(points => points.every(p => p.x <= 220) || points.every(p => p.y <= 180)),
    'each rotated crater fragment stays on one side of the recess');
  // At x = 260 (abutting seam between r-primary cell (3,0) and r-annex cell (0,0)), no rim stroke lies on x = 260 + 6 or x = 260 - 6.
  const annexIds = [...cache.overheadByCell.values()].flatMap(m => m.get('roof:r-annex') || []);
  const annex = recorder();
  cache.overheadDrawings[annexIds[0]].wall.draw(annex.g, 3, false, true);
  const strokes = annex.calls.filter(([method]) => method === 'strokePoints').map(([, [pts]]) => pts);
  assert.ok(!strokes.some(pts => pts.some(p => Math.abs(p.x - 254) < 1e-6)), 'no west overhang rim along abutting east/west seam');
  const plainId = [...cache.overheadByCell.values()].flatMap(m => m.get('roof:plain') || [])[0];
  const plain = recorder();
  cache.overheadDrawings[plainId].wall.draw(plain.g, 3, false, true);
  const west = plain.calls.flatMap(([op, [points]]) => op === 'strokePoints' ? points.filter(p => p.x === 294) : []);
  assert.equal(Math.min(...west.map(p => p.y)), 140, 'plain roof resumes its west rim exactly where the annex ends');
});

test('slice 6 canopies, wear marks and decals: overhead canopy casts no shadow, wear:false strips marks, decals orient by side', () => {
  const { map } = arena({
    cols: 4, rows: 3,
    obstacles: [{ id: 'tree-1', kind: 'tree', x: 200, y: 200, r: 22 }],
    decals: [
      { theme: 'hut', marks: 'door', side: 'N', x: 100, y: 76, w: 44, h: 24 },
      { theme: 'depot', marks: 'door', side: 'E', x: 200, y: 100, w: 24, h: 44 },
      { theme: 'compound', marks: 'door', side: 'S', x: 300, y: 200, w: 44, h: 24 },
      { theme: 'plain', marks: 'window', side: 'W', x: 76, y: 100, w: 24, h: 44 },
    ],
    appearance: {
      wear: [
        { id: 'w1', kind: 'patch-repair', bounds: { x: 400, y: 100, w: 30, h: 20 } },
        { id: 'w2', kind: 'pavement-crack', bounds: { x: 440, y: 100, w: 30, h: 20 } },
        { id: 'w3', kind: 'vegetation-patch', bounds: { x: 480, y: 100, w: 30, h: 15 } },
        { id: 'w4', kind: 'drain-stain', bounds: { x: 520, y: 100, w: 36, h: 22 } },
        { id: 'w5', kind: 'faded-panel', bounds: { x: 560, y: 100, w: 30, h: 20 } },
      ],
      scars: [
        { id: 's1', kind: 'scorch-group', bounds: { x: 600, y: 100, w: 36, h: 24 } },
        { id: 's2', kind: 'impact-crater', bounds: { x: 650, y: 100, w: 34, h: 26 } },
      ],
    },
  });
  const cacheOn = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  const prior = new Map([['canopy:tree-1', { visible: true, alpha: 0.4 }]]);
  recordStatic(cacheOn, map, { ink: themeColors('signature'), palette: 'signature', lighting: true, wear: true, art: fullCatalog }, prior, () => {});
  assert.equal(cacheOn.groups.get('canopy:tree-1').alpha, 0.4, 'canopy preserves prior fade alpha');
  assert.equal(cacheOn.shadows.length, 1, 'only trunk casts a ground shadow; canopy casts none');

  const cacheOff = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  recordStatic(cacheOff, map, { ink: themeColors('signature'), palette: 'signature', lighting: true, wear: false, art: fullCatalog }, new Map(), () => {});
  assert.equal(cacheOn.drawings.length - cacheOff.drawings.length, 7, 'wear:false omits all 7 cosmetic wear/scar mark drawings');
  assert.equal(decalBinding({ marks: 'window', theme: 'depot' }).asset, 'decal-window');
  assert.equal(decalBinding({ marks: 'window', theme: 'broken' }).asset, 'decal-window-broken');
  assert.equal(decalBinding({ marks: 'awning', theme: 'fadedMint' }).asset, 'awning');
  assert.equal(decalBinding({ marks: 'door', theme: 'unknown' }).asset, 'decal-door-plain');
});

test('slice 6 resized roof vent respects recesses using resolved footprint, and fitPoint rotates geometry and shadow together', t => {
  setVentSpacing(t, 1);
  // Resize roof-vent SVG footprint & housing to 90x40 (keeping fullCatalog unmodified).
  const resizedCatalog = new Map(fullCatalog);
  const resizedVentSvg = readFileSync(new URL('../public/assets/art/roof-vent.svg', import.meta.url), 'utf8')
    .replaceAll('x="-30" y="-20" width="60" height="40"', 'x="-45" y="-20" width="90" height="40"');
  resizedCatalog.set('roof-vent', { ...fullCatalog.get('roof-vent'), art: compileSvg(resizedVentSvg, 'roof-vent.svg') });

  // Case A: 200x120 L-ish declared roof with recess at (2..3, 1..2): only row 0 has width >= 90, but 40px vent at +10 inset reaches y=50 (row 1 col 2 recess) -> must omit vent.
  const noFitCells = [
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }, { x: 4, y: 0 },
    { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 4, y: 1 },
    { x: 0, y: 2 }, { x: 1, y: 2 }, { x: 4, y: 2 },
  ];
  // Case B: 200x120 declared roof with recess only at (2..4, 2): (70,70) fails against row-2 recess at 90x40, fallback (10,10) fits cols 0..2 x rows 0..1 at 90x40.
  const shiftedCells = [
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }, { x: 4, y: 0 },
    { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }, { x: 4, y: 1 },
    { x: 0, y: 2 }, { x: 1, y: 2 },
  ];
  const countGroup = (cache, g) => [...cache.overheadByCell.values()].reduce((s, m) => {
    for (const id of m.get(g) || []) s.add(id);
    return s;
  }, new Set()).size;

  const { map: mapA } = arena({
    cols: 4, rows: 3,
    buildings: [{ id: 'b-fallback', x: 300, y: 100, w: 140, h: 120 }],
    roofs: [{ id: 'r-no-fit', bounds: { x: 40, y: 100, w: 200, h: 120 }, origin: { x: 40, y: 100 }, cellSize: 40, cells: noFitCells }],
  });
  const cacheA = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  recordStatic(cacheA, mapA, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art: resizedCatalog }, new Map(), () => {});
  assert.equal(countGroup(cacheA, 'roof:r-no-fit'), noFitCells.length, 'resized 90x40 vent omitted instead of entering (2,1) recess');
  assert.equal(countGroup(cacheA, 'roof:b-fallback'), 1, '140x120 fallback building omits resized 90x40 vent instead of overhanging');

  const { map: mapB } = arena({
    cols: 4, rows: 3,
    roofs: [{ id: 'r-shift', bounds: { x: 40, y: 100, w: 200, h: 120 }, origin: { x: 40, y: 100 }, cellSize: 40, cells: shiftedCells }],
  });
  const cacheB = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  recordStatic(cacheB, mapB, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art: resizedCatalog }, new Map(), () => {});
  assert.equal(countGroup(cacheB, 'roof:r-shift'), shiftedCells.length + 1, 'resized 90x40 vent places onto covered (10,10)..(100,50) span');
  const ventIds = [...cacheB.overheadByCell.values()].flatMap(m => m.get('roof:r-shift') || []);
  const ventCalls = cacheB.overheadDrawings[ventIds[ventIds.length - 1]];
  const ventXs = ventCalls.filter(c => Array.isArray(c)).flat().map(p => p.x).filter(Number.isFinite);
  assert.ok(Math.min(...ventXs) >= 40 + 10 - 1 && Math.max(...ventXs) <= 40 + 10 + 90 + 1, 'vent draws inside resolved 90x40 box');

  // Verify fitPoint({ angle }) rotates drawn bounds and ground-object shadows consistently.
  const rectBox = { x: 80, y: 80, w: 40, h: 20 };
  const unrot = fitPoint(fullCatalog.get('roof-vent').art, rectBox);
  const rot90 = fitPoint(fullCatalog.get('roof-vent').art, rectBox, { angle: Math.PI / 2 });
  assert.ok(near(rot90.bounds.w, unrot.bounds.h, 1e-6) && near(rot90.bounds.h, unrot.bounds.w, 1e-6), '90-degree rotation swaps aspect in fitPoint bounds');

  const shadowCache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  const boxBinding = ART_BINDINGS['prop.box'];
  const rotatedShadowBounds = recordPoint(shadowCache, fullCatalog.get(boxBinding.asset), boxBinding,
    { x: 200, y: 200 }, { ink: themeColors('signature'), variant: 0 }, { x: 180, y: 190, w: 40, h: 20 }, null, { angle: Math.PI / 2 });
  assert.ok(rotatedShadowBounds.h > rotatedShadowBounds.w, 'rotated ground-object shadow + draw union reflects rotated aspect');
});


test('exterior window reflections share the roof fade while the revealed pane stays flat', () => {
  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  const { map } = arena({ cols: 4, rows: 3,
    buildings: [{ id: 'glass-room', x: 100, y: 100, w: 160, h: 120 }],
    obstacles: [{ id: 'pane', kind: 'window', buildingId: 'glass-room', x: 120, y: 100, w: 80, h: 12 }],
    decals: [{ marks: 'window', theme: 'plain', side: 'N', x: 120, y: 76, w: 80, h: 24 }],
  });
  recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art: fullCatalog }, new Map(), () => {});
  const ids = [...new Set([...cache.overheadByCell.values()].flatMap(m => m.get('roof:glass-room') || []))];
  const pane = recorder();
  // The roof paints across the inner side of the glass.
  cache.overheadDrawings[ids[0]].wall.draw(pane.g, 3, false, true);
  assert.equal(pane.calls.filter(([method]) => method === 'fillRect').length, 1, 'one unsplit exterior pane');
  assert.equal(pane.calls.filter(([method]) => method === 'lineBetween').length, 1, 'one restrained reflection in the roof group');
  const flatPane = cache.drawings.find(calls => Array.isArray(calls) && calls.some((args, i) =>
    calls[i - 1] === 'fillRect' && args[0] === 120 && args[1] === 100 && args[2] === 80 && args[3] === 12));
  assert.deepEqual(flatPane.filter((_, i) => i % 2 === 0), ['fillStyle', 'fillRect']);
});

test('window decals on an uncovered wall, a shared edge and an exposed multi-cell edge', () => {
  const room = { id: 'room', x: 120, y: 120, w: 120, h: 40 };
  const roof = { id: 'top', buildingId: room.id, origin: { x: 120, y: 120 }, bounds: room, cellSize: 40,
    cells: [0, 1, 2].map(x => ({ x, y: 0 })) };
  const record = decals => {
    const { map } = arena({ cols: 3, rows: 3, roofs: [roof], decals,
      buildings: [room, { id: 'neighbor', x: 200, y: 160, w: 80, h: 80 }] });
    const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
    recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art: fullCatalog }, new Map(), () => {});
    return [cache.drawings.length, cache.overheadDrawings.length];
  };
  const [ground, overhead] = record([]);
  const decal = { marks: 'window', theme: 'plain', side: 'S', x: 140, y: 160, w: 60, h: 24 };
  assert.deepEqual(record([decal]), [ground, overhead + 1], 'ends flush at the neighbor and spans two cells');
  assert.deepEqual(record([{ ...decal, x: 160 }]), [ground, overhead], 'partial abutment cannot project onto a neighbor');
  assert.deepEqual(record([{ ...decal, x: 320 }]), [ground + 1, overhead], 'one ground spill away from roofs');
});

test('smashed glass lies on the ground, and an awning hangs from its roof over whole glass', () => {
  const record = decals => {
    const { map } = arena({ cols: 4, rows: 3, buildings: [{ id: 'shop', x: 100, y: 100, w: 240, h: 240 }], decals });
    const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
    recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art: fullCatalog }, new Map(), () => {});
    return cache;
  };
  const counts = cache => [cache.drawings.length, cache.overheadDrawings.length], rects = cache => cache.shadows.flat().filter(call => call === 'fillRect').length;
  const plain = record([]), [ground, overhead] = counts(plain);
  for (const side of ['N', 'E', 'S', 'W']) {
    const flat = side === 'N' || side === 'S', at = (long, deep) => ({ side, x: side === 'E' ? 340 : side === 'W' ? 100 - deep : 160, y: side === 'S' ? 340 : side === 'N' ? 100 - deep : 160, w: flat ? long : deep, h: flat ? deep : long });
    assert.deepEqual(counts(record([{ ...at(96, 24), marks: 'window', theme: 'broken' }])), [ground + 1, overhead], side);
    const pane = { ...at(96, 24), marks: 'window', theme: 'plain' }, awning = { ...at(96, 36), marks: 'awning', theme: 'weatheredCoral' };
    const hung = record([pane, awning]);
    assert.equal(counts(hung)[0], ground, `${side}: nothing on the ground`);
    assert.ok(counts(hung)[1] > overhead, `${side}: in the roof's group`);
    assert.equal(hung.shadows.length, plain.shadows.length, `${side}: one shadow with the building's`);
    assert.equal(rects(hung), rects(plain) + 1, side);
    assert.deepEqual(counts(record([awning])), [ground, overhead], `${side}: an awning needs a window under it`);
    const { bounds } = hung.groups.get('roof:shop');
    assert.ok(bounds.x <= awning.x && bounds.y <= awning.y && bounds.x + bounds.w >= awning.x + awning.w && bounds.y + bounds.h >= awning.y + awning.h, `${side}: the group holds it all`);
  }
  // Round a corner from its own window, an awning leaves the other window's pane alone, and one over two windows hangs once.
  const south = { side: 'S', marks: 'window', theme: 'plain', x: 240, y: 340, w: 96, h: 24 }, east = { side: 'E', marks: 'window', theme: 'plain', x: 340, y: 240, w: 24, h: 96 };
  const past = { side: 'S', marks: 'awning', theme: 'weatheredCoral', x: 230, y: 330, w: 120, h: 36 }, only = record([south, past]), both = record([south, east, past]);
  assert.equal(counts(both)[1], counts(only)[1] + 1, 'the east pane is still drawn');
  assert.equal(rects(both), rects(only), 'and the awning casts once');
  const halves = [240, 296].map(x => ({ ...south, x, w: 40 }));
  assert.deepEqual([counts(record([...halves, past])), rects(record([...halves, past]))], [counts(only), rects(only)], 'one awning over two windows');
});

test('a pocket of void beside a roof raises its edge over the roof, and the map\'s own edge does not', () => {
  const S = 40, drawn = (width, holes) => {
    const cells = [0, 1].map(x => ({ x, y: 0 })), rows = Array.from({ length: 6 }, (_, y) => ({ y, runs: holes(y) }));
    const { map } = arena({ cols: 3, rows: 3, roofs: [{ id: 'r', buildingId: 'b', origin: { x: 80, y: 80 }, bounds: { x: 80, y: 80, w: 80, h: 40 }, cellSize: S, cells, overhang: 0 }], buildings: [{ id: 'b', x: 80, y: 80, w: 80, h: 40 }] });
    const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
    recordStatic(cache, { ...map, width, height: 240, playableArea: { cellSize: S, rows } }, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art: fullCatalog }, new Map(), () => {});
    return { count: cache.overheadDrawings.length, bounds: cache.groups.get('roof:r').bounds };
  };
  const { count: plain } = drawn(240, () => [[0, 6]]), pocket = drawn(240, y => y === 3 ? [[0, 2], [4, 6]] : [[0, 6]]);
  assert.ok(pocket.count >= plain + 2, 'an edge over each of the two roof cells');
  assert.ok(pocket.bounds.y + pocket.bounds.h >= 130, 'and the group holds all 10 units of coping');
  assert.equal(drawn(240, y => y >= 3 ? [[0, 2], [4, 6]] : [[0, 6]]).count, plain, 'void that runs out to the edge of the map stays as it was');
});

test('salvage draws distinct fitted details in both orientations', () => {
  const points = [{ x: 10, y: 20 }, { x: 50, y: 20 }, { x: 50, y: 60 }, { x: 10, y: 60 }];
  const ink = themeColors('prototype');
  for (const piece of ['bank', 'heap', 'large-heap', 'tall']) for (const turned of [false, true]) {
    for (const variant of [0, 1, 2]) {
      const { g, calls } = recorder();
      drawSalvageDetails(g, points, { piece, variant, turned }, ink);
      assert.ok(calls.some(([method]) => method === 'fillPoints'));
      const round = piece === 'tall' || (piece !== 'bank' && variant === 1);
      assert.equal(calls.some(([method]) => method === 'fillCircle'), round);
      for (const [method, args] of calls) {
        if (method === 'fillPoints') for (const { x, y } of args[0]) {
          assert.ok(x >= 10 && x <= 50 && y >= 20 && y <= 60);
        }
      }
    }
  }
});
test('diagonal bale straps follow the collision face', async () => {
  const { salvageAt } = await import('../map/micro/placeables/salvage.ts');
  const angle = .53;
  const { template } = salvageAt('bale', 'bank', 0, { x: 90, y: 50 }, angle, 48);
  const { shape, appearance } = template.parts[0];
  const { g, calls } = recorder();
  drawSalvageDetails(g, shape.points, appearance.salvage, themeColors('signature'));
  const origin = shape.points[0];
  const patches = calls.filter(([method]) => method === 'fillPoints');
  assert.ok(patches.length);
  for (const [, [points]] of patches) for (const p of points) {
    const dx = p.x - origin.x, dy = p.y - origin.y;
    const along = dx * Math.cos(angle) + dy * Math.sin(angle);
    const across = dy * Math.cos(angle) - dx * Math.sin(angle);
    assert.ok(along > 0 && along < 48 && across > 0 && across < 48 * .6);
  }
});

test('salvage production recording keeps detail inside the zoom-sensitive polygon', () => {
  for (const piece of ['bank', 'heap', 'tall']) {
    const appearance = { material: 'oxidizedMetal', salvage: { piece, variant: 0, turned: false } };
    const obstacle = { id: piece, kind: piece === 'tall' ? 'container' : 'low-rubble', x: 20, y: 20, w: 40, h: 40,
      points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }], appearance };
    const { map } = arena({ cols: 4, rows: 3, obstacles: [obstacle] });
    const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
    const ink = themeColors('signature');
    recordStatic(cache, map, { ink, palette: 'signature', lighting: false, wear: false, art: fullCatalog }, new Map(), () => {});
    const wall = cache.drawings.find(entry => entry.wall)?.wall;
    assert.ok(wall);
    const detailed = recorder(), distant = recorder();
    wall.draw(detailed.g, 3, false, true);
    wall.draw(distant.g, 3, false, false);
    assert.ok(detailed.calls.length > distant.calls.length, `${piece} detail is omitted at distance`);
    assert.equal(detailed.calls.some(([method]) => method === 'fillCircle'), piece === 'tall');
  }
});

test('a parked car casts one prop shadow fitted to the rotated bodywork', () => {
  for (const [car, looks] of [['E'], ['S'], ['W'], ['N'], ['E', { carForm: 'van', material: 'awningsYellow' }], ['S', { carForm: 'pickup', material: 'oxidizedMetal', carEmptied: true }]]) {
    const horizontal = car === 'E' || car === 'W', [long, wide] = looks ? [234, 98] : [120, 58], mirror = looks ? 4.2 : 0;
    const w = horizontal ? long : wide, h = horizontal ? wide : long;
    const obstacle = { id: 'sedan', kind: 'container', x: 160, y: 160, w, h, appearance: { car, ...looks } };
    const { map } = arena({ cols: 12, rows: 12, obstacles: [obstacle] });
    const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
    const ink = themeColors('signature');
    recordStatic(cache, map, { ink, palette: 'signature', lighting: false, wear: false, art: fullCatalog }, new Map(), () => {});
    assert.equal(cache.shadows.length, 1);
    assert.equal(cache.shadowTier[0], 'prop');
    const calls = cache.shadows[0];
    const points = calls.filter((_, i) => calls[i - 1] === 'fillPoints').flatMap(([polygon]) => polygon);
    assert.ok(points.length > 4);
    const [mx, my] = horizontal ? [0, mirror] : [mirror, 0];
    assert.ok(points.every(p => p.x >= 159.99 - mx && p.x <= 160.01 + w + mx && p.y >= 159.99 - my && p.y <= 160.01 + h + my));
  }
});

test('each vehicle form is as solid as its drawn bodywork: only the mirrors stand out of it', async () => {
  const { CAR_FORMS, carOutline } = await import('../map/micro/placeables/derelict-car.ts');
  for (const form of CAR_FORMS) {
    const art = asset(`car-${form}`), box = boundsOf(part(art, 'footprint'));
    const body = shapesOf(art.root, new Set(['footprint']))[0].shape.subpaths[0].points;
    const solid = carOutline(form, 'E').map(p => ({ x: p.x * 48 + box.x + box.w / 2, y: p.y * 48 + box.y + box.h / 2 }));
    for (const p of solid) assert.ok(body.some(q => Math.hypot(p.x - q.x, p.y - q.y) < 0.01), `${form}: the art has no corner at ${p.x},${p.y}`);
    // Every other corner of the art is a mirror's: on the flank, or outside it.
    const mirrors = body.filter(q => !solid.some(p => Math.hypot(p.x - q.x, p.y - q.y) < 0.01));
    assert.ok(mirrors.length === 8 && mirrors.every(q => q.y <= box.y || q.y >= box.y + box.h), form);
    assert.deepEqual(boundsOf(part(asset(`car-open-${form}`), 'footprint')), box, `${form}: the open boot fits the same body`);
  }
});

test('each furniture drawing is authored at its body size, and draws on that body whichever way it faces', async () => {
  const { FURNITURE_PIECES, FURNITURE_VARIANTS } = await import('../map/micro/placeables/furniture.ts');
  assert.deepEqual(Object.keys(FURNITURE_BINDINGS).sort(), Object.keys(FURNITURE_PIECES).sort());
  for (const [piece, { kind, long, deep }] of Object.entries(FURNITURE_PIECES)) {
    const w = Math.round(long * 48), h = Math.round(deep * 48);
    assert.equal(FURNITURE_BINDINGS[piece].length, FURNITURE_VARIANTS);
    for (const [variant, binding] of FURNITURE_BINDINGS[piece].entries()) {
      const box = boundsOf(part(asset(ART_BINDINGS[binding].asset), 'footprint'));
      assert.deepEqual([box.w, box.h], [w, h], binding);
      const turn = variant + 1, size = turn % 2 ? { w: h, h: w } : { w, h };
      const { map } = arena({ cols: 12, rows: 12, obstacles: [{ id: piece, kind, x: 160, y: 160, ...size, turn, appearance: { material: 'metal', furniture: { piece, variant } } }] });
      const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
      recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art: fullCatalog }, new Map(), () => {});
      const calls = cache.shadows[0], points = calls.filter((_, i) => calls[i - 1] === 'fillPoints').flatMap(([polygon]) => polygon);
      assert.ok(points.length > 4 && points.every(p => p.x >= 160 - 12 && p.x <= 160 + size.w + 12 && p.y >= 160 - 12 && p.y <= 160 + size.h + 12), `${binding} turned ${turn}`);
    }
  }
});

test('concrete barriers fit both axes, cast one contact shadow and share the camera pen', () => {
  for (const length of [96, 132, 216]) for (const vertical of [false, true]) {
    const obstacle = { id: 'divider', kind: 'concrete-barrier', x: 160, y: 160,
      w: vertical ? 28.8 : length, h: vertical ? length : 28.8,
      appearance: { material: 'dirtyCream', weathered: true } };
    const { map } = arena({ cols: 12, rows: 12, obstacles: [obstacle] });
    const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
    recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, art: fullCatalog }, new Map(), () => {});
    const walls = cache.drawings.filter(drawing => drawing.wall);
    assert.equal(walls.length, 1);
    assert.equal(cache.shadows.length, 1);
    for (const width of [3 / 1.12, 2 / 0.5, 1 / 0.2]) {
      const { g, calls } = recorder();
      walls[0].wall.draw(g, width);
      assert.deepEqual(calls.filter(([method]) => method === 'lineStyle').map(([, args]) => args[0]), [width]);
      const rim = calls.find(([method]) => method === 'strokePoints')[1][0];
      const xs = rim.map(p => p.x), ys = rim.map(p => p.y);
      assert.ok(near(Math.min(...xs), obstacle.x) && near(Math.max(...xs), obstacle.x + obstacle.w));
      assert.ok(near(Math.min(...ys), obstacle.y) && near(Math.max(...ys), obstacle.y + obstacle.h));
      assert.equal(rim.length, 8);
    }
  }
});

test('furniture this client does not know is drawn as a plain obstacle, not as some other piece', () => {
  const drawn = appearance => {
    const { map } = arena({ cols: 12, rows: 12, obstacles: [{ id: 'piece', kind: 'crate', x: 160, y: 160, w: 96, h: 48, appearance: { material: 'metal', ...appearance } }] });
    const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
    recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art: fullCatalog }, new Map(), () => {});
    return JSON.stringify([cache.drawings, cache.shadows]);
  };
  assert.equal(drawn({ furniture: { piece: 'piano', variant: 0 } }), drawn({}));
  assert.equal(drawn({ furniture: { piece: 'bed', variant: 9 } }), drawn({ furniture: { piece: 'bed', variant: 0 } }));
  assert.notEqual(drawn({ furniture: { piece: 'bed', variant: 0 } }), drawn({}));
});

test('a full-size car shows the same open boot once searched as one that starts emptied', () => {
  const car = extra => ({ id: 'car', kind: 'container', x: 100, y: 100, w: 234, h: 98, appearance: { car: 'E', carForm: 'van', material: 'awningsYellow', ...extra } });
  const drawn = (o, opened, nearView = () => true) => {
    const { map } = arena({ cols: 12, rows: 12, obstacles: [o] });
    const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
    const { openBoots } = recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art: fullCatalog }, new Map(), () => {});
    const { g, calls } = recorder();
    drawOpenedTrunks(g, [{ id: 'car', index: 0, x: 99, y: 149, normal: { x: -1, y: 0 } }], opened, { light: () => 0xffffff, shine: (_x, _y, color = 0xffffff) => color, lit: () => true, nearView }, openBoots);
    return { calls: calls.map(([method, args]) => JSON.stringify([method, args])), recorded: cache.drawings.map(list => list.flatMap((m, i) => i % 2 ? [] : [JSON.stringify([m, list[i + 1]])])) };
  };
  // What a client is told of a trunk: its kind and side, never its table.
  const searched = car(), emptied = drawn(car({ carEmptied: true }), []).recorded;
  searched.interaction = { kind: 'trunk', side: 'W' };
  assert.deepEqual(drawn(searched, []).calls, [], 'shut until opened');
  const { calls } = drawn(searched, [0]);
  assert.ok(calls.length > 6 && emptied.some(list => JSON.stringify(list) === JSON.stringify(calls)));
  // The view's left edge at `left`: the pickup's rear, at x 100, is off it while its open bed still shows.
  const pickup = { ...searched, appearance: { ...searched.appearance, carForm: 'pickup' } };
  const from = left => drawn(pickup, [0], (x, y, reach) => x + reach > left).calls.length;
  assert.ok(from(170) > 6, 'an open bed still on screen stays drawn');
  assert.equal(from(400), 0, 'and is skipped once all of it is off');
});

test('a static trunk offers its visible rear face to a nearby contestant', () => {
  const points = staticUsePoints([{ id: 'sedan', kind: 'trunk', x: 59, y: 109, normal: { x: -1, y: 0 } }]);
  const me = { x: 30, y: 109, role: 'contestant', status: 'active' };
  const view = { lit: () => true };
  assert.equal(nearbyTrunk(points, me, view)?.id, 'sedan');
  assert.equal(nearbyTrunk(points, me, view, [0]), undefined);
  assert.equal(nearbyTrunk(points, me, { lit: () => false }), undefined);
  assert.equal(nearbyTrunk(points, { ...me, x: 78, y: 60 }, view), undefined);
  assert.equal(nearbyTrunk(points, { ...me, role: 'gladiator' }, view), undefined);
});

test('trunk hints respect competing interaction distance and charging eligibility', () => {
  const points = staticUsePoints([{ kind: 'trunk', x: 140, y: 100, normal: { x: -1, y: 0 } }]);
  const me = { x: 100, y: 100, role: 'contestant', status: 'active', inventory: [], keys: 0 };
  const view = { lit: () => true, nearView: () => true };
  const map = { ...arena({ cols: 4, rows: 4 }).map, exits: [], chargers: [{ x: 110, y: 100 }] };
  const state = { gates: [], openedTrunks: [] };
  const select = (cases, player = me) => interactionHints(cases, points, [], new Map(), player, view, map, state, {});
  assert.equal(select([]).kind, 'trunk');
  // Spill at (111, 100). The prop clips the six-unit disk without crossing the sight line.
  const prop = { owner: { kind: 'prop' }, x: 111, y: 109, angle: 0, shape: { kind: 'box', hx: 4, hy: 4 } };
  assert.equal(select([prop]).kind, undefined);
  assert.equal(select([{ ...prop, y: 111 }]).kind, 'trunk');
  assert.equal(select([{ ...prop, owner: { kind: 'item' } }]).kind, 'trunk');
  assert.equal(select([{ x: 120, y: 100, owner: { kind: 'container', opened: false } }]).kind, 'case');
  assert.equal(select([], { ...me, inventory: [{ kind: 'cell', charge: 0, capacity: 1 }] }).kind, undefined);
  // Without explicit capacity, battery capacity defaults to 1 (never quality), matching Rust catalogue.rs.
  assert.equal(select([], { ...me, inventory: [{ kind: 'cell', charge: 1, quality: 2 }] }).kind, 'trunk');
  // Static geometry overlapping the spill at (111, 100) also blocks the trunk hint.
  const { map: blockedMap } = arena({
    cols: 4, rows: 4,
    obstacles: [{ x: 107, y: 96, w: 8, h: 8, kind: 'wall' }],
  });
  assert.equal(interactionHints([], points, [], new Map(), me, view, blockedMap, state, {}).kind, undefined);
});

test('the tracked base casts one shadow and its raised boom fades over the aisle', () => {
  for (const [crane, dx, dy] of [['E', 1, 0], ['S', 0, 1], ['W', -1, 0], ['N', 0, -1]]) {
    const obstacle = { id: 'tracks', kind: 'container', x: 160, y: 160, w: 80, h: 80, appearance: { crane } };
    const { map } = arena({ cols: 12, rows: 12, obstacles: [obstacle] });
    const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
    const ink = themeColors('signature');
    const { covers } = recordStatic(cache, map, { ink, palette: 'signature', lighting: false, wear: false, art: fullCatalog }, new Map(), () => {});
    assert.equal(cache.shadows.length, 1);
    const boom = covers.find(c => c.group === cache.groups.get('boom:tracks'));
    assert.ok(boom && boom.group.layer === 'canopy');
    const view = { fogged: true, nearView: () => true };
    assert.equal(boom.group.alpha, .8);
    for (const [offset, alpha] of [[120, .4], [-120, .8]]) {
      fadeCovers([boom], { eye: { x: 200 + dx * offset, y: 200 + dy * offset } }, 1000, view);
      assert.equal(boom.group.alpha, alpha);
    }
    assert.ok(boom.reveals({ eye: { x: 200 + dx * 120, y: 200 + dy * 120 } }));
    assert.ok(!boom.reveals({ eye: { x: 200 - dx * 120, y: 200 - dy * 120 } }));
  }
});

test('a roof wider than the screen is drawn as soon as its edge comes into view (#1831)', async () => {
  const { FrameView } = await import('../public/frame-drawing.js');
  const roof = { id: 'park', groupId: 'park', x: 0, y: 0, origin: { x: 0, y: 0 }, cellSize: 48, bounds: { x: 0, y: 0, w: 1728, h: 1440 },
    cells: Array.from({ length: 36 * 30 }, (_, i) => ({ x: i % 36, y: Math.floor(i / 36) })), thresholds: [] };
  const { map } = arena({ cols: 32, rows: 8, roofs: [roof] });
  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  const { covers, roofCovers } = recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art: fullCatalog }, new Map(), () => {});
  const view = Object.assign(new FrameView(), { fogged: true, halfWidth: 600, halfHeight: 400, cy: 720 });
  const drawn = cx => {
    view.cx = cx;
    fadeCovers(covers, { map, eye: { x: cx, y: 720 }, openings: new Map(), insideGroupIds: new Set(), insideIds: new Set() }, 1000, view);
    return roofCovers.get('park').group.visible;
  };
  assert.ok(drawn(1728 + 600), 'its edge is at the edge of the screen');
  assert.ok(!drawn(5000), 'far away it is not drawn');
});

test('what is under a roof shows exactly while the drawing opens that roof, before the eye crosses the threshold', async () => {
  const core = await initCoreSight();
  const { map } = arena({ cols: 12, rows: 12, buildings: [{ id: 'room', x: 192, y: 192, w: 144, h: 144 }, { id: 'other', x: 384, y: 192, w: 96, h: 96 }],
    gates: [{ id: 'door', buildingId: 'room', x: 192, y: 240, w: 8, h: 48, open: true }] });
  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  const { covers, roofCovers, roofMembers } = recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art: fullCatalog }, new Map(), () => {});
  const items = [{ x: 264, y: 264 }, { x: 432, y: 240 }], view = { fogged: true, nearView: () => true };
  const look = eye => {
    const frameFor = roof => coverFrame(map, eye, roof, buildingOpenings(map), roofMembers);
    const { roof, flags } = core.fogPoints(map, eye, items, [], roofReveal(roofCovers, frameFor));
    fadeCovers(covers, frameFor(roof), 1000, view);
    return { inside: roof?.id ?? null, shown: [...flags].map(flag => !(flag & FOG_CONCEALED)), open: ['room', 'other'].map(id => roofCovers.get(id).group.alpha === 0) };
  };
  assert.deepEqual(look({ x: 192 - ROOF_REVEAL_RANGE - 1, y: 264 }), { inside: null, shown: [false, false], open: [false, false] });
  assert.deepEqual(look({ x: 192 - ROOF_REVEAL_RANGE, y: 264 }), { inside: null, shown: [true, false], open: [true, false] }, 'at the door, still outside');
  assert.deepEqual(look({ x: 300, y: 300 }), { inside: 'room', shown: [true, false], open: [true, false] }, 'indoors');
});

test('declared roofs sharing a group show what is under them together, and one reveal follows a moving eye roof', async () => {
  const core = await initCoreSight();
  const roof = (id, groupId, x) => ({ id, groupId, origin: { x, y: 192 }, bounds: { x, y: 192, w: 96, h: 96 }, cellSize: 48,
    cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }], thresholds: id === 'hall' ? [{ x: -1, y: 0 }] : [] });
  const { map } = arena({ cols: 12, rows: 12, roofs: [roof('hall', 'house', 192), roof('back', 'house', 288), roof('shed', 'shed', 480)] });
  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  const { roofCovers, roofMembers } = recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art: fullCatalog }, new Map(), () => {});
  const items = [{ x: 240, y: 264 }, { x: 336, y: 264 }, { x: 528, y: 264 }];
  let eye;
  const reveal = roofReveal(roofCovers, eyeRoof => coverFrame(map, eye, eyeRoof, buildingOpenings(map), roofMembers));
  const shown = at => { eye = at; return [...core.fogPoints(map, at, items, [], reveal).flags].map(flag => !(flag & FOG_CONCEALED)); };
  assert.deepEqual(shown({ x: 60, y: 216 }), [false, false, false], 'away from every opening');
  assert.deepEqual(shown({ x: 336, y: 240 }), [true, true, false], 'under one room, the other room of its group shows too');
  assert.deepEqual(shown({ x: 528, y: 240 }), [false, false, true], 'the same reveal, under another roof');
  const atDoor = { x: 130, y: 216 };
  const fresh = roofReveal(roofCovers, eyeRoof => coverFrame(map, atDoor, eyeRoof, buildingOpenings(map), roofMembers));
  assert.deepEqual([...core.fogPoints(map, atDoor, items, [], fresh).flags].map(flag => !(flag & FOG_CONCEALED)), [true, true, false], 'outside at the threshold, the whole group shows');
});

test('known weapons enlarge and carry tier across the body until marker zoom', async () => {
  const { resolveArtRole } = await import('../public/appearance.js');
  const items = ['pistol', 'smg', 'rifle', 'shotgun', 'future'].map((weaponType, id) =>
    ({ id, kind: 'weapon', weaponType, quality: id + 1, x: 0, y: 0 }));
  items.push({ id: 5, kind: 'cell', x: 0, y: 0 });
  for (const zoom of [1.12, 0.3, 0.16]) {
    const draws = [];
    const images = {
      begin() {}, end() {},
      draw(binding, w, h, x, y, angle, context, shadow, options) {
        draws.push({ w, h, under: options.under });
        if (context.tier) assert.equal(resolveArtRole('pickup.gun.body', context), context.tier.rgb);
      },
    };
    const { g } = recorder();
    drawItems(g, images, items, new Map(), {
      light: () => 0xffffff, shine: (_x, _y, color = 0xffffff) => color, zoom, lowLod: zoom < 0.2, medLod: zoom < 0.5, nearView: () => true, lit: () => true,
    }, null, {});
    assert.equal(draws.length, 6);
    const size = zoom >= 0.2 ? 36 : null;
    for (const draw of draws.slice(0, 4)) assert.deepEqual(draw, { w: size, h: size, under: undefined });
    for (const draw of draws.slice(4)) {
      assert.equal(draw.w, null);
      assert.equal(Boolean(draw.under), zoom >= 0.2);
    }
  }
});

test('broken masonry is drawn ragged and joined to its rubble, the same way each time', () => {
  const hull = [[8, 0], [40, 0], [48, 8], [48, 40], [40, 48], [8, 48], [0, 40], [0, 8]].map(([x, y]) => ({ x: x - 24, y: y - 24 }));
  const drawn = (torn, masonry, roofTorn) => {
    const { map } = arena({ cols: 12, rows: 12, obstacles: [
      { id: 'wall', kind: 'ruin-wall', x: 160, y: 200, w: 96, h: 12, appearance: { material: 'dirtyCream', ...(torn ? { torn } : {}) } },
      { id: 'pile', kind: 'low-rubble', x: 180, y: 206, w: 48, h: 48, points: hull, appearance: { masonry } },
    ] });
    map.roofs = [{ id: 'roof', groupId: 'roof', bounds: { x: 336, y: 336, w: 96, h: 48 }, origin: { x: 336, y: 336 }, cellSize: 48, cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }], thresholds: [],
      appearance: roofTorn ? { torn: [{ x: 2, y: 0 }] } : {} }];
    const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
    recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art: fullCatalog }, new Map(), () => {});
    const walls = [...cache.drawings, ...cache.overheadDrawings].filter(d => d.wall).map(({ wall }) => { const { g, calls } = recorder(); wall.draw(g, 1, false, true); return calls; });
    return JSON.stringify([cache.drawings, walls]);
  };
  const plain = drawn(undefined, false, false);
  for (const [name, args] of Object.entries({ torn: [['E'], false, false], seam: [undefined, true, false], roof: [undefined, false, true] })) {
    const text = drawn(...args);
    assert.ok(text !== plain, `${name} changes the drawing`);
    assert.ok(text === drawn(...args), `${name}: a restyle draws the same stones`);
  }
});

test('the stones at a torn end are low: under every wall, with a low shadow, and the wall stays inside its solid', () => {
  const box = { x: 160, y: 200, w: 96, h: 12 };
  const { map } = arena({ cols: 12, rows: 12, obstacles: [{ id: 'joined', kind: 'ruin-wall', x: 150, y: 212, w: 12, h: 60, appearance: { material: 'dirtyCream' } }, { id: 'wall', kind: 'ruin-wall', ...box, appearance: { material: 'dirtyCream', torn: ['E'] } }] });
  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art: fullCatalog }, new Map(), () => {});
  const filled = cache.drawings.filter(d => d.wall).map(({ wall }) => { const { g, calls } = recorder(); wall.draw(g, 1, false, true); return calls.filter(([m]) => m === 'fillPoints').flatMap(([, [points]]) => points.map(p => p.x)); });
  assert.equal(filled.length, 3);
  const [stones, ...walls] = filled.map(xs => Math.max(...xs));
  assert.ok(stones > box.x + box.w && stones <= box.x + box.w + 8, `the stones come first and spill out a little: ${stones}`);
  assert.ok(walls.every(x => x <= box.x + box.w), 'no wall is drawn past its solid');
  assert.ok(cache.shadowTier.includes('prop'), 'the stones cast a low shadow');
});

test('a skinned pile keeps to its solid shape, is the same each time, and is one plain shape zoomed out', async () => {
  const { RUBBLE_MIXES } = await import('../public/art-catalog.js');
  const hull = [[10, 0], [70, 0], [84, 8], [84, 24], [66, 40], [12, 40], [0, 30], [0, 12]].map(([x, y]) => ({ x, y }));
  const drawn = (rubble, detailed) => {
    const { map } = arena({ cols: 12, rows: 12, obstacles: [{ id: 'pile', kind: 'low-rubble', x: 180, y: 206, w: 84, h: 40, points: hull, appearance: { rubble } }] });
    const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
    recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art: fullCatalog }, new Map(), () => {});
    return cache.drawings.filter(d => d.wall).flatMap(({ wall }) => { const { g, calls } = recorder(); wall.draw(g, 1, false, detailed); return calls; });
  };
  const plain = drawn(undefined, true), looks = new Set();
  assert.deepEqual(drawn('marble', true), plain, 'a skin this client does not know is the plain boulder');
  for (const skin of RUBBLE_MIXES.mixed.skins) {
    const calls = drawn(skin, true);
    looks.add(JSON.stringify(calls));
    assert.deepEqual(calls, drawn(skin, true));
    for (const [m, [points]] of calls) if (m === 'fillPoints' || m === 'strokePoints') for (const p of points)
      assert.ok(p.x > 176 && p.x < 268 && p.y > 202 && p.y < 250, `${skin} is drawn within 4 units of its solid: ${p.x}, ${p.y}`);
    assert.equal(drawn(skin, false).filter(([m]) => m === 'fillPoints').length, 1, `${skin} is one shape from afar`);
  }
  assert.equal(looks.size, 4);
});

test('piles that lie together wear one skin, whatever order they come in', async () => {
  const { rubbleSkins } = await import('../public/rubble-skins.js'), { RUBBLE_MIXES } = await import('../public/art-catalog.js');
  const at = (x, y, rubble = 'mixed', w = 40) => ({ x, y, w, h: 30, appearance: { rubble } });
  // Heaps of three on a wide grid, so many straddle a change of ground.
  const heaps = Array.from({ length: 400 }, (_, i) => { const x = (i % 20) * 200, y = Math.floor(i / 20) * 200; return [at(x, y), at(x + 38, y + 10, 'mixed', 60), at(x + 60, y + 45)]; });
  const all = heaps.flat(), worn = rubbleSkins(all), back = rubbleSkins([...all].reverse());
  for (const heap of heaps) assert.equal(new Set(heap.map(o => worn.get(o))).size, 1);
  assert.ok(all.every(o => worn.get(o) === back.get(o)));
  assert.deepEqual(new Set(worn.values()), new Set(RUBBLE_MIXES.mixed.skins));
  const fallen = heaps.map(([o]) => at(o.x, o.y, 'fallen'));
  assert.ok(![...rubbleSkins(fallen).values()].includes('earth'));
});

test('zoomed out, a torn wall keeps its face as long as the wall beside it does', () => {
  const spans = torn => {
    const { map } = arena({ cols: 12, rows: 12, obstacles: [{ id: 'wall', kind: 'ruin-wall', x: 160, y: 200, w: 96, h: 12, appearance: { material: 'dirtyCream', ...torn } }] });
    const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
    recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art: fullCatalog }, new Map(), () => {});
    return cache.drawings.filter(d => d.wall).map(d => d.wall.thickness);
  };
  assert.deepEqual([...new Set(spans({ torn: ['E', 'W'] }))], spans({}));
});

test('a torn roof has room for its ragged edge, whatever its overhang', () => {
  for (const overhang of [0, 6]) for (const torn of [undefined, [{ x: 1, y: 0 }]]) {
    const { map } = arena({ cols: 12, rows: 12 });
    map.roofs = [{ id: 'roof', groupId: 'roof', bounds: { x: 336, y: 336, w: 48, h: 48 }, origin: { x: 336, y: 336 }, cellSize: 48, overhang, cells: [{ x: 0, y: 0 }], thresholds: [], appearance: { torn } }];
    const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
    recordStatic(cache, map, { ink: themeColors('signature'), palette: 'signature', lighting: false, wear: false, art: fullCatalog }, new Map(), () => {});
    const { bounds } = cache.groups.get('roof:roof'), reach = [];
    for (const { wall } of cache.overheadDrawings.filter(d => d.wall)) {
      const { g, calls } = recorder();
      wall.draw(g, 16, false, true);
      let pen = 0;
      for (const [method, args] of calls) {
        if (method === 'lineStyle') [pen] = args;
        else if (method === 'lineBetween') reach.push(args[2] + pen / 2);
        else if (method === 'strokePoints') reach.push(...args[0].map(p => p.x + pen / 2));
      }
    }
    assert.ok(Math.max(...reach) <= bounds.x + bounds.w, `overhang ${overhang}, ${torn ? 'torn' : 'whole'}: ${Math.max(...reach)} in ${bounds.x + bounds.w}`);
    if (!torn) assert.equal(bounds.w, 48 + 2 * (overhang + 8), 'a whole roof keeps its texture size');
  }
});

test('a torn end stays inside its wall, and only a straight wall has one', async () => {
  const { tornOutline, tornEdges } = await import('../public/broken-masonry.js'), { readOverdrawSkin } = await import('../public/overdraw-drawer.js');
  const entry = fullCatalog.get('masonry-break'), sheet = { skin: readOverdrawSkin(entry.art), params: resolveParams(entry, ART_BINDINGS['break.end']) };
  const wall = { kind: 'ruin-wall', x: 160, y: 200, w: 96, h: 12, appearance: { torn: ['W', 'E'] } };
  const points = tornOutline(wall, sheet);
  assert.ok(points.length > 4 && points.every(p => p.x >= 160 && p.x <= 256 && p.y >= 200 && p.y <= 212));
  assert.ok(!points.some(p => p.x === 160 && p.y === 200), 'the broken corners are gone');
  assert.ok(Math.max(...points.map(p => p.x)) - Math.min(...points.map(p => p.x)) >= 96 - 14, 'an end loses at most the bite');
  const box = tornOutline({ ...wall, appearance: {} }, sheet);
  assert.equal(box.length, 4);
  // A pier meets the middle of its south side: the join stays open, in the same place, and both breaks are outlined.
  const south = points.findIndex((p, i) => p.y === 212 && points[(i + 1) % points.length].y === 212 && Math.abs(p.x - points[(i + 1) % points.length].x) > 48);
  const edges = tornEdges(box, points, [true, true, [[0, 0.25], [0.5, 1]], true]), from = points[south].x, to = points[(south + 1) % points.length].x;
  assert.deepEqual(edges[south].map(span => span.map(t => Math.round(from + (to - from) * t))), [[Math.round(from), 232], [208, Math.round(to)]]);
  assert.ok(edges.every((e, i) => i === south || e === true));
});
