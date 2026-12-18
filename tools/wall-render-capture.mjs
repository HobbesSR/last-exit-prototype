// Controlled wall, run and doorway captures through the production Phaser scene.
// Pass a label and optionally a base revision whose wall files should be served.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';
import { arena } from '../tests/helpers/arena.js';
import { createGame, disposePhysics, joinGame, setInput, stateOf, step } from '../shared/simulation.ts';
import { defaultContent } from '../shared/simulation/content.ts';

// --fence and --depot drive a contestant through the same 96-unit opening.
async function simulateCrossing(obstacles, x) {
  const { map: simulationMap } = arena({ cols: 125, rows: 75, cellSize: 40, obstacles,
    spawns: Array.from({ length: 16 }, (_, i) => ({ x: 500 + i * 100, y: 500 })),
    entry: { x: 500, y: 500 }, exit: { x: 4500, y: 2500 } });
  const simulation = await createGame(1, simulationMap, defaultContent());
  try {
    const contestant = joinGame(simulation, 'crossing', 'contestant', 'warden', 'Crossing');
    for (const player of simulation.players) {
      player.bot = false;
      player.input = {};
    }
    Object.assign(contestant, { x, y: 1460 });
    const crossing = [];
    const thresholds = [1465, 1544, 1610];
    for (let tick = 0; tick < 90; tick++) {
      setInput(simulation, contestant.id, { seq: tick + 1, y: 1 });
      step(simulation);
      const player = stateOf(simulation).players[simulation.players.indexOf(contestant)];
      if (player.y >= thresholds[crossing.length]) {
        crossing.push({ x: player.x, y: player.y, tick: tick + 1 });
      }
      if (crossing.length === thresholds.length) break;
    }
    assert.equal(crossing.length, 3, 'contestant crosses the fence opening');
    assert.ok(crossing.every(frame => Math.abs(frame.x - x) < 0.01), 'crossing stays on its approach line');
    return crossing;
  } finally {
    disposePhysics(simulation);
  }
}

// --pipe changes the two runs and the long collider, retaining the wall control.
const pipe = process.argv.includes('--pipe');
const depot = process.argv.includes('--depot');
const fence = depot || process.argv.includes('--fence');
assert.ok(!(pipe && fence), 'choose a pipe or fence study');
const [label = 'current', revision] = process.argv.slice(2).filter(arg => arg !== '--pipe' && arg !== '--depot' && arg !== '--fence');
const fenceWalls = fence ? [
  { id: 'left', kind: depot ? 'chain-link' : 'fence', x: 2240, y: 1544, w: 201, h: 12 },
  { id: 'right', kind: depot ? 'chain-link' : 'fence', x: 2537, y: 1544, w: 160, h: 12 },
  { id: 'return', kind: depot ? 'chain-link' : 'fence', x: 2691, y: 1550, w: 12, h: 100 },
] : null;
const crossing = fence ? await simulateCrossing(fenceWalls, 2489) : null;
if (crossing) {
  console.log('centre crossing', crossing);
  console.log('near left cap', await simulateCrossing(fenceWalls, 2461));
}
await mkdir('test-results', { recursive: true });
const { close, base, browser } = await serveWithBrowser({ profileSummary: false, edge: false });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  collectBrowserErrors(page, errors, { consoleErrors: true });
  await page.route('**/wall-fixture', route => route.fulfill({
    contentType: 'text/html',
    body: '<body style="margin:0"><script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script><script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>',
  }));
  if (revision) {
    const files = fence ? ['assets/art/fence-plain.svg', 'assets/art/fence-depot.svg']
      : pipe ? ['static-drawing.js', 'art-catalog.js', 'run-drawer.js', 'assets/art/run-pipe.svg']
      : ['static-drawing.js', 'assets/art/run-ruin.svg'];
    for (const file of files) {
      const body = execFileSync('git', ['show', `${revision}:public/${file}`]);
      await page.route(`**/${file}*`, route => route.fulfill({
        contentType: file.endsWith('.js') ? 'application/javascript' : 'image/svg+xml', body,
      }));
    }
  }
  await page.goto(`${base}/wall-fixture`);
  await page.evaluate(async ({ pipe, fenceWalls, depot }) => {
    const { makeArenaScene } = await import('/arena-scene.js');
    const { initCoreSight } = await import('/shared/sight-core.ts');
    const map = {
      seed: 1, width: 5000, height: 3000, hazards: [], gaps: [], stations: [], sensors: [], gates: [], buildings: [],
      playableArea: { cellSize: 40, rows: Array.from({ length: 75 }, (_, y) => ({ y, runs: [[0, 125]] })) },
      obstacles: (fenceWalls ?? [
        { kind: 'building', x: 2240, w: 108 }, { kind: 'window', x: 2348, w: 64 },
        { kind: 'building', x: 2412, w: 45 }, { kind: 'building', x: 2521, w: 104 },
        { kind: 'ruin-wall', x: 2689, w: 71 },
      ].map((o, i) => ({ ...o, id: `w${i}`, h: 12, y: 1544 }))).concat([
        { id: 'long-run-collider', kind: pipe ? 'pipe' : 'ruin-wall', x: 500, y: 992, w: 4000, h: 16 },
        { id: 'long-polygon', kind: 'building', x: 500, y: 1060, w: 4000, h: 16 },
      ]),
      appearance: {
        outlines: [
          ...(fenceWalls ? [{ id: 'fence', runKind: 'fence', theme: depot ? 'depot' : 'plain',
            points: [{ x: 2240, y: 1550 }, { x: 2697, y: 1550 }, { x: 2697, y: 1650 }],
            gaps: [{ at: 201, span: 96 }] }] : []),
          { id: 'run', runKind: pipe ? 'pipe' : 'ruin', points: [{ x: 2250, y: 1450 }, { x: 2350, y: 1450 }, { x: 2400, y: 1400 }], gaps: [{ at: 55, span: 30 }] },
          { id: 'long-run', runKind: pipe ? 'pipe' : 'ruin', points: [{ x: 500, y: 1000 }, { x: 4500, y: 1000 }], gaps: [] }],
        lighting: { fields: [{ id: 'cool', bounds: { x: 2600, y: 1200, w: 400, h: 520 }, tint: 'cobaltBlue', intensity: .42, falloff: 50 }] },
        marks: [{ id: 'patch', kind: 'patch-repair', bounds: { x: 2260, y: 1489, w: 85, h: 30 } }],
      },
    };
    const player = { id: 'self', name: '', role: 'contestant', x: 2489, y: 1515, heading: 0, status: 'active', hp: 100, maxHp: 100 };
    const state = { tick: 1, players: [player], items: [{ id: 'kit', kind: 'bandage', x: 2514, y: 1510 }], traps: [], projectiles: [], effects: [],
      gates: fenceWalls ? [] : [{ id: 'd', kind: 'door', x: 2489, y: 1550, w: 64, h: 12, side: 'N', open: true, locked: false },
        { id: 'e', kind: 'door', x: 2657, y: 1550, w: 64, h: 12, side: 'N', open: true, locked: false }],
      bodies: [[-220, 16 / 1.12, 16 / 1.12], [-175, 32, 24, .25], [-93, 80, 46], [-5, 32], [81, 105, 16, .41], [176, 32, 24, .25], [242, 72]]
        .map(([dx, w, h, angle], i) => ({ id: `p${i}`, kind: 'prop', x: 2500 + dx, y: 1468, angle: angle || 0, generation: 1,
          shape: h ? { kind: 'box', hx: w / 2, hy: h / 2 } : { kind: 'circle', radius: w / 2 } })),
    };
    state.bodies.push({ id: 'cask', kind: 'prop', x: 2593, y: 1514, angle: .3, generation: 1,
      shape: { kind: 'circle', radius: 16 }, owner: { kind: 'prop', profile: 'explosive-barrel' } });
    const fixture = window.fixture = { map, player, state, zoom: 1.12 };
    const scene = makeArenaScene({ sight: await initCoreSight(), map: () => map, state: () => state, self: () => null,
      playerId: () => 'director', directed: () => true, palette: () => 'signature', follow: () => null, replay: () => false,
      director: { step() {}, viewer: () => null, fog: () => false, frame: () => ({ x: player.x, y: player.y, zoom: fixture.zoom }) },
      onFrame() {}, onReady(scene) { fixture.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => -1.57 });
    fixture.game = new Phaser.Game({ type: Phaser.WEBGL, width: 1920, height: 1080, audio: { noAudio: true },
      render: { preserveDrawingBuffer: true }, scene });
  }, { pipe, fenceWalls, depot });
  await page.waitForFunction(() => window.fixture.scene?.propImages?.used > 0);
  assert.ok(await page.evaluate(() => window.fixture.scene.tileCache.drawings.filter(d => d.wall?.thickness === 16).length) >= (pipe && revision ? 1 : 2),
    'expected a 16-unit polygon and, for camera-aware skins, a 16-unit run');
  console.log('drawings', await page.evaluate(() => {
    const { drawings, shadows } = window.fixture.scene.tileCache;
    return { base: drawings.length, zoomSensitive: drawings.filter(drawing => drawing.wall).length, shadows: shadows.length };
  }));
  for (const zoom of [1.12, .5, .2]) {
    for (const { x, y, tick } of crossing ?? [1515, 1545, 1575].map(y => ({ y }))) {
      await page.evaluate(({ zoom, x, y, tick }) => {
        const fixture = window.fixture;
        fixture.zoom = zoom;
        fixture.player.y = y;
        if (x != null) fixture.player.x = x;
        fixture.state.tick = tick ?? fixture.state.tick + 1;
      }, { zoom, x, y, tick });
      await page.waitForTimeout(600);
      await page.screenshot({ path: `test-results/1881-${label}-${zoom}-${tick ?? y}.png`, clip: { x: 568, y: 320, width: 752, height: 440 } });
    }
  }
  // Both 16-unit faces reach four screen pixels after the pen at zoom 1/3.
  // These views remain within one cache resolution and level.
  for (const [name, zoom] of [['below', 1 / 3 - .001], ['at', 1 / 3], ['above', 1 / 3 + .001]]) {
    await page.evaluate(({ zoom }) => { const f = window.fixture; f.zoom = zoom; f.player.x = 2500; f.player.y = 1030; f.state.tick++; }, { zoom });
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `test-results/1881-${label}-face-${name}.png`, clip: { x: 568, y: 450, width: 752, height: 180 } });
  }
  // Count actual tile rasterisations, including prefetch, rather than inferring them from tile positions.
  await page.evaluate(() => {
    const f = window.fixture, cache = f.scene.tileCache;
    f.zoom = 1.12; f.player.x = 1024; f.player.y = 1030; f.state.tick++;
    const rasterise = cache.rasterise;
    f.builds = [];
    cache.rasterise = function(tile, ...args) {
      f.builds.push({ x: tile.tx, y: tile.ty, level: tile.level, group: tile.group });
      return rasterise.call(this, tile, ...args);
    };
  });
  await page.waitForTimeout(1800);
  const pan = [];
  for (const x of [1024, 1536, 2048, 2560]) {
    await page.evaluate(x => { const f = window.fixture; f.builds.length = 0; f.player.x = x; f.state.tick++; }, x);
    await page.waitForTimeout(1400);
    const builds = await page.evaluate(() => window.fixture.builds.slice());
    await page.evaluate(() => { window.fixture.builds.length = 0; });
    await page.waitForTimeout(800);
    const afterSettle = await page.evaluate(() => window.fixture.builds.length);
    const left = x + (568 - 960) / 1.12, right = x + (1320 - 960) / 1.12;
    const seams = Math.floor(right / 512) - Math.ceil(left / 512) + 1;
    pan.push({ x, tileSeamsInCapture: seams, rasterisationsDuringPanAndSettle: builds.length, rasterisationsAfterSettle: afterSettle, tiles: builds });
    await page.screenshot({ path: `test-results/1881-${label}-pan-${x}.png`, clip: { x: 568, y: 320, width: 752, height: 440 } });
  }
  await writeFile(`test-results/1881-${label}-pan.json`, JSON.stringify(pan, null, 2));
  const faceImages = await Promise.all(['below', 'at', 'above'].map(async name =>
    (await readFile(`test-results/1881-${label}-face-${name}.png`)).toString('base64')));
  await page.setContent('<body style="margin:0;background:#20272d"><canvas width="752" height="600"></canvas></body>');
  await page.evaluate(async images => {
    const canvas = document.querySelector('canvas'), context = canvas.getContext('2d');
    context.fillStyle = '#20272d'; context.fillRect(0, 0, 752, 600);
    context.font = '12px sans-serif'; context.fillStyle = '#fff';
    for (const [index, data] of images.entries()) {
      const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode();
      const y = index * 200;
      context.fillText(['below 4 px', 'at 4 px', 'above 4 px'][index], 8, y + 14);
      context.drawImage(image, 0, y + 20);
    }
  }, faceImages);
  await page.locator('canvas').screenshot({ path: `test-results/1881-${label}-face-strip.png` });
  assert.deepEqual(errors, []);
} finally {
  await close();
}
