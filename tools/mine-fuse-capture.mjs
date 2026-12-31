// A runner crossing a mine with a fuse, as the live scene draws it: node tools/mine-fuse-capture.mjs
// The states come from a simulated match on content-mine-fuse-1, so the ring, the disc and the runner keep their true timing.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';
import { openField } from '../tests/helpers/arena.js';
import { createGame, disposePhysics, setInput, snapshot, step } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';

const OUT = 'test-results/issue-2228', MINE = { x: 600, y: 400 }, PANEL = { w: 380, h: 340 }, ZOOM = 1.12;
await mkdir(OUT, { recursive: true });

const content = structuredClone(contentById('content-mine-fuse-1')), { fuse } = content.traps.mine;
content.roster = { contestants: ['Runner'], gladiators: [] };
const { map: field } = openField(1200, { rows: 5, spawns: [{ x: MINE.x - 110, y: MINE.y }],
  traps: [{ id: 'mine', kind: 'mine', ...MINE, homeX: MINE.x, homeY: MINE.y, heading: 0, offset: 0, cooldown: 0, spent: false }] });
const game = await createGame(1, field, content), frames = [];
try {
  game.players[0].bot = false;
  for (let tick = 1; !frames.at(-1)?.traps[0].spent; tick++) {
    assert.ok(tick < 100, 'the mine never blew');
    setInput(game, game.players[0].id, { seq: tick, x: 1 });
    step(game);
    frames.push(structuredClone(snapshot(game)));
  }
} finally { disposePhysics(game); }
const lit = frames.findIndex(f => f.traps[0].warning);
assert.equal(frames.length - 1 - lit, fuse);
// At rest, just lit, then a third, two thirds and all but the last tick of the fuse.
const shown = [lit - 1, lit, lit + Math.round(fuse / 3), lit + Math.round(2 * fuse / 3), lit + fuse - 1];

const { close, base, browser } = await serveWithBrowser({ profileSummary: false, edge: false });
try {
  const page = await browser.newPage({ viewport: { width: PANEL.w * shown.length, height: PANEL.h }, deviceScaleFactor: 1 }), errors = [];
  collectBrowserErrors(page, errors, { consoleErrors: true });
  await page.route('**/mine-witness', route => route.fulfill({ contentType: 'text/html',
    body: '<body style="margin:0;display:flex"><script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script><script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>' }));
  await page.goto(base + '/mine-witness');
  await page.evaluate(async ({ panels, panel, zoom, mine }) => {
    const { makeArenaScene } = await import('/arena-scene.js');
    const { initCoreSight } = await import('/shared/sight-core.ts');
    const map = { seed: 17, width: 1200, height: 800, hazards: [], gaps: [], stations: [], sensors: [], gates: [], buildings: [], obstacles: [],
      playableArea: { cellSize: 40, rows: Array.from({ length: 20 }, (_, y) => ({ y, runs: [[0, 30]] })) } };
    let state = panels[0], ready;
    const drawn = new Promise(resolve => { ready = resolve; });
    const scene = makeArenaScene({
      sight: await initCoreSight(), map: () => map, state: () => state, self: () => null, presentation: () => ({ contentId: 'content-mine-fuse-1' }),
      playerId: () => 'director', directed: () => true, palette: () => 'signature', follow: () => null, replay: () => false,
      director: { step() {}, viewer: () => null, fog: () => false, frame: () => ({ ...mine, zoom }) },
      onFrame() {}, onReady: ready, onFire() {}, frameAlpha: () => 0, aim: () => 0,
    });
    const game = new Phaser.Game({ type: Phaser.WEBGL, width: panel.w, height: panel.h, audio: { noAudio: true }, render: { preserveDrawingBuffer: true }, scene });
    await drawn;
    for (const next of panels) {
      state = next;
      // The first frames still load tiles and fit art.
      for (let i = 0; i < 30; i++) await new Promise(resolve => game.events.once('postrender', resolve));
      const still = new Image();
      still.src = game.canvas.toDataURL();
      await still.decode();
      document.body.append(still);
    }
    game.canvas.style.display = 'none';
  }, { panels: shown.map(i => frames[i]), panel: PANEL, zoom: ZOOM, mine: MINE });
  await page.screenshot({ path: `${OUT}/mine-fuse.png` });
  assert.deepEqual(errors, []);
  console.log(`Captured ${OUT}/mine-fuse.png: ticks from lighting ${shown.map(i => i - lit).join(', ')} of ${fuse}`);
} finally { await close(); }
