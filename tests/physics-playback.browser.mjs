// Physics presentation is drawn from a retained frame, without loading a physics engine.
import assert from 'node:assert/strict';
import { collectBrowserErrors, serveWithBrowser } from './helpers/browser.js';

const { server, base, browser } = await serveWithBrowser({ profileSummary: false });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  const errors = [];
  collectBrowserErrors(page, errors);
  await page.route('**/physics-playback-fixture', route => route.fulfill({ contentType: 'text/html', body:
    '<html><body style="margin:0"><script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script><script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body></html>' }));
  await page.goto(`${base}/physics-playback-fixture`);
  await page.evaluate(async () => {
    const { makeArenaScene } = await import('/arena-scene.js');
    const map = { seed: 1, width: 5000, height: 3000, hazards: [], gaps: [], stations: [], sensors: [], gates: [], buildings: [], obstacles: [],
      playableArea: { cellSize: 40, rows: Array.from({ length: 75 }, (_, y) => ({ y, runs: [[0, 125]] })) } };
    const player = { id: 'self', name: 'Viewer', role: 'contestant', x: 500, y: 400, heading: 0, status: 'active', hp: 100, maxHp: 100 };
    const near = (id, x, y, shape) => ({ id, kind: 'prop', x, y, angle: 0.5, vx: 0, vy: 0, omega: 0, sleeping: false, generation: 1, shape });
    const cloaked = { id: 'cloaked', name: 'Hidden', role: 'contestant', x: 575, y: 440, heading: 0, status: 'active', hp: 100, maxHp: 100, cloak: true };
    const state = { tick: 1, physicsProfile: 'test', players: [player, cloaked], gates: [], items: [{ id: 'med-1', kind: 'med', x: 700, y: 400 }], traps: [], projectiles: [], effects: [],
      bodies: [near('circle', 550, 400, { kind: 'circle', radius: 15 }), near('box', 600, 400, { kind: 'box', hx: 18, hy: 12 }),
        { ...near('med-body', 650, 400, { kind: 'circle', radius: 10 }), itemId: 'med-1' },
        { ...near('actor-body', 520, 400, { kind: 'circle', radius: 20 }), kind: 'actor', actorId: 'self' },
        { ...near('cloaked-body', 575, 440, { kind: 'circle', radius: 20 }), kind: 'actor', actorId: 'cloaked' },
        near('hidden', 4000, 2500, { kind: 'circle', radius: 30 })], tethers: [{ id: 'r1', a: 'circle', b: 'box' },
        { id: 'cloaked-rope', a: 'circle', b: 'cloaked-body' }, { id: 'hidden-rope', a: 'circle', b: 'hidden' }] };
    const { initCoreSight } = await import('/shared/sight-core.ts');
    const api = { sight: await initCoreSight(), map: () => map, state: () => state, self: () => player, playerId: () => player.id, directed: () => false,
      follow: () => null, replay: () => true, onFrame() {}, onReady(scene) { window.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => 0 };
    window.fixture = { map, player, state, api };
    window.game = new Phaser.Game({ type: Phaser.WEBGL, width: 900, height: 700, audio: { noAudio: true }, scene: makeArenaScene(api) });
  });
  await page.waitForFunction(() => window.scene?.ready && window.scene.dynamic);
  const result = await page.evaluate(() => {
    const scene = window.scene, calls = [];
    for (const method of ['lineBetween', 'fillCircle', 'fillPoints', 'fillRect', 'fillRoundedRect']) {
      const original = scene.dynamic[method].bind(scene.dynamic);
      scene.dynamic[method] = (...args) => { calls.push([method, args]); return original(...args); };
    }
    for (const [poolName, pool] of [['propDraw', scene.propImages], ['pickupDraw', scene.pickupImages]]) {
      const original = pool.draw.bind(pool);
      pool.draw = (...args) => { calls.push([poolName, [args[0]?.asset, ...args.slice(1, 6)]]); return original(...args); };
    }
    scene.update(performance.now(), 16);
    return { calls, actorX: scene.actors.get('self').container.x,
      predictionLoaded: performance.getEntriesByType('resource').some(entry => /physics-prediction\.js|physics\/predictor-core\.ts/i.test(entry.name)) };
  });
  assert.ok(result.calls.some(([method, args]) => method === 'propDraw' && args[0] === 'prop-circle-fill' && args[3] === 550 && args[4] === 400), 'visible circle uses recorded pose');
  assert.ok(result.calls.some(([method, args]) => method === 'propDraw' && args[0] === 'prop-box-fill' && args[1] === 36 && args[2] === 24 && args[3] === 600 && args[4] === 400 && args[5] === 0.5), 'rotated box uses recorded shape');
  assert.ok(result.calls.some(([method, args]) => method === 'lineBetween' && args[0] === 550 && args[2] === 600), 'authorized rope uses endpoint poses');
  assert.ok(!result.calls.some(([method, args]) => method === 'lineBetween' && args[0] === 550 && args[2] === 575), 'cloaked nearby actor does not reveal its tether');
  assert.equal(result.actorX, 520, 'actor art uses the authoritative body position');
  assert.ok(result.calls.some(([method, args]) => method === 'pickupDraw' && args[3] === 650 && args[4] === 400), 'item art uses its linked body position');
  assert.ok(!result.calls.some(([, args]) => args.includes(4000) || args.includes(2500)), 'hidden body and rope are withheld');
  assert.equal(result.predictionLoaded, false);
  const edge = await page.evaluate(() => {
    const { map, state } = window.fixture, scene = window.scene;
    map.obstacles.push({ id: 'edge-wall', kind: 'wall', x: 700, y: 300, w: 10, h: 200 });
    state.bodies.push({ id: 'edge-circle', kind: 'prop', x: 715, y: 400, angle: 0, shape: { kind: 'circle', radius: 25 } });
    state.bodies.push({ id: 'occluded-circle', kind: 'prop', x: 750, y: 400, angle: 0, shape: { kind: 'circle', radius: 10 } });
    state.tethers.push({ id: 'edge-rope', a: 'circle', b: 'edge-circle' });
    const calls = [], propImages = scene.propImages, original = propImages.draw.bind(propImages);
    const lines = [], graphics = scene.dynamic, originalLine = graphics.lineBetween.bind(graphics);
    graphics.lineBetween = (...args) => { lines.push(args); return originalLine(...args); };
    propImages.draw = (...args) => { calls.push([args[0]?.asset, ...args.slice(1, 6)]); return original(...args); };
    scene.update(performance.now(), 16);
    return { calls, lines };
  });
  assert.ok(edge.calls.some(args => args[0] === 'prop-circle-fill' && args[3] === 715 && args[4] === 400), 'visible prop edge draws when its center is behind a sight wall');
  assert.ok(!edge.calls.some(args => args[3] === 750 && args[4] === 400), 'wholly occluded prop stays hidden');
  assert.ok(!edge.lines.some(args => args[2] === 715 && args[3] === 400), 'visible prop edge does not reveal its hidden tether anchor');
  const revealed = await page.evaluate(() => {
    window.fixture.player.role = 'gladiator';
    window.fixture.state.players[1].revealed = 1;
    const calls = [], graphics = window.scene.dynamic, original = graphics.lineBetween.bind(graphics);
    graphics.lineBetween = (...args) => { calls.push(args); return original(...args); };
    window.scene.update(performance.now(), 16);
    return calls;
  });
  assert.ok(revealed.some(args => args[0] === 550 && args[2] === 575), 'gladiator reveal permits the same cloaked actor tether');
  const cut = await page.evaluate(() => {
    const scene = window.scene, state = window.fixture.state;
    const ownBody = state.bodies.find(body => body.id === 'actor-body');
    ownBody.x = 600; ownBody.generation++;
    scene.update(performance.now(), 16);
    const first = { eyeX: scene.eye.x, actorX: scene.actors.get('self').container.x,
      cameraX: scene.cameras.main.scrollX + scene.cameras.main.width / 2 };
    ownBody.x = 620;
    scene.update(performance.now(), 16);
    const sameGenerationEyeX = scene.eye.x;
    ownBody.x = 650; ownBody.discontinuity = 'placed'; state.tick++;
    scene.update(performance.now(), 16);
    const placementEyeX = scene.eye.x;
    ownBody.x = 670;
    scene.update(performance.now(), 16);
    return { first, sameGenerationEyeX, placementEyeX, samePlacementEyeX: scene.eye.x };
  });
  assert.deepEqual(cut.first, { eyeX: 600, actorX: 600, cameraX: 600 }, 'generation change cuts the own actor and camera over a short move');
  assert.ok(cut.sameGenerationEyeX > 600 && cut.sameGenerationEyeX < 620, 'ordinary body motion still eases');
  assert.equal(cut.placementEyeX, 650, 'new placement marker cuts without generation change');
  assert.ok(cut.samePlacementEyeX > 650 && cut.samePlacementEyeX < 670, 'placement marker does not reset the eye every animation frame');
  const local = await page.evaluate(() => {
    const { map, state, player, api } = window.fixture, scene = window.scene;
    api.localPhysics = () => true;
    api.takeCorrection = () => ({ x: 0, y: 0, placed: true });
    player.x = 600; player.y = 400;
    scene.update(performance.now(), 16);
    const first = { x: scene.eye.x, sprite: scene.actors.get('self').container.x };
    api.takeCorrection = () => null;
    // The render body's retained pose is still 670. Only the local character uses prediction.
    map.obstacles.push({ id: 'correction-wall', x: 625, y: 300, w: 10, h: 200 });
    player.x = 660;
    scene.update(performance.now(), 16);
    return { first, afterWall: scene.eye.x, sprite: scene.actors.get('self').container.x,
      renderBody: state.bodies.find(b => b.actorId === 'self').x };
  });
  assert.deepEqual(local.first, { x: 600, sprite: 600 }, 'local eye and sprite use prediction rather than the delayed render body');
  assert.deepEqual([local.afterWall, local.sprite, local.renderBody], [660, 660, 670], 'wall-crossing correction snaps the shared eye without changing the retained body');
  const reloadBar = await page.evaluate(() => {
    const { state, player, api } = window.fixture, scene = window.scene;
    api.presentation = () => ({ contentId: 'content-18' });
    player.role = 'contestant';
    // The reveal check used a gladiator. Switching back replaces the actor and its bar.
    // Install the recorder on the contestant before advancing the reload.
    scene.update(performance.now(), 16);
    player.inventory = [{ kind: 'weapon', weaponType: 'pistol', ammo: 3 }];
    player.reload = { slot: 0, until: state.tick + 20 };
    state.players[1].cloak = 0;
    state.players[1].reload = { slot: 0, until: state.tick + 20 };
    state.tick += 10;
    const ownBar = scene.actors.get('self').bar, otherBar = scene.actors.get('cloaked').bar;
    const ownRects = [], otherRects = [];
    const origOwn = ownBar.fillRect.bind(ownBar), origOther = otherBar.fillRect.bind(otherBar);
    ownBar.fillRect = (...args) => { ownRects.push(args); return origOwn(...args); };
    otherBar.fillRect = (...args) => { otherRects.push(args); return origOther(...args); };
    scene.update(performance.now(), 16);
    player.reload = null;
    const afterCancel = [];
    ownBar.fillRect = (...args) => { afterCancel.push(args); return origOwn(...args); };
    scene.update(performance.now(), 16);
    api.directed = () => true;
    api.director = { fog: () => true, followId: () => 'cloaked', viewer: () => state.players[1], frame: () => ({ x: 575, y: 440, zoom: 1 }), step() {} };
    api.follow = () => state.players[1];
    const directedFollowedRects = [];
    otherBar.fillRect = (...args) => { directedFollowedRects.push(args); return origOther(...args); };
    scene.update(performance.now(), 16);
    return { ownRects, otherRects, afterCancel, directedFollowedRects };
  });
  assert.ok(reloadBar.ownRects.some(r => r[0] === -17 && r[1] === 36 && r[2] === 17 && r[3] === 2), 'own actor draws reload progress bar at 50%');
  assert.ok(!reloadBar.otherRects.some(r => r[1] === 35 || r[1] === 36), 'other actors never draw reload bars');
  assert.ok(!reloadBar.afterCancel.some(r => r[1] === 35 || r[1] === 36), 'cancelled reload removes actor reload bar');
  assert.ok(!reloadBar.directedFollowedRects.some(r => r[1] === 35 || r[1] === 36), 'fogged directed follower never draws reload bar for non-own actor');
  assert.deepEqual(errors, []);
  await page.close();
} finally {
  await browser.close();
  await server.close();
}
