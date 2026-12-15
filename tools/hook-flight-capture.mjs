// Directed hook lifecycle at native scale. Optional second argument serves the previous rope renderer.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';

const [label = 'current', revision] = process.argv.slice(2);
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
    for (const file of ['frame-drawing.js', 'effect-recipes.js']) {
      const body = execFileSync('git', ['show', `${revision}:public/${file}`]);
      await page.route(`**/${file}*`, route => route.fulfill({ contentType: 'application/javascript', body }));
    }
  }
  await page.goto(`${base}/wall-fixture`);
  await page.evaluate(async () => {
    const { makeArenaScene } = await import('/arena-scene.js');
    const { initCoreSight } = await import('/shared/sight-core.ts');
    const map = {
      seed: 1, width: 5000, height: 3000, hazards: [], gaps: [], stations: [], sensors: [], gates: [], buildings: [],
      playableArea: { cellSize: 40, rows: Array.from({ length: 75 }, (_, y) => ({ y, runs: [[0, 125]] })) },
      obstacles: [{ id: 'wall', x: 2220, y: 1590, w: 540, h: 12, kind: 'building' }],
    };
    const players = [
      ['caster', -188, -12, 'hook'], ['target', 178, 6], ['second', 187, -90, 'hook'],
      ['third', -175, 58, 'hook'], ['other', 143, 57], ['a', -85, -55],
      ['b', -47, 36], ['c', 92, -40], ['d', 45, 30], ['e', 10, -88],
    ].map(([id, dx, dy, kit], seat) => ({
      id, seat, kit, role: kit ? 'gladiator' : 'contestant', name: '', status: 'active',
      x: 2500 + dx, y: 1500 + dy, heading: dx > 0 ? Math.PI : 0, hp: 74, maxHp: 100,
    }));
    const state = { players, tick: 1, gates: [], items: [], projectiles: [], effects: [],
      traps: [{ id: 'crossing', kind: 'mine', x: 2410, y: 1493 }],
      bodies: players.map(({ id, x, y }) => ({ kind: 'actor', id, actorId: id, x, y, angle: 0,
        generation: 1, shape: { kind: 'circle', radius: 16 } })),
    };
    const fixture = window.fixture = { map, state, zoom: 1.12, players };
    const scene = makeArenaScene({ sight: await initCoreSight(), map: () => map, state: () => state, self: () => null,
      playerId: () => 'director', directed: () => true, palette: () => 'signature', follow: () => null, replay: () => false,
      director: { step() {}, viewer: () => null, fog: () => false, frame: () => ({ x: 2500, y: 1500, zoom: fixture.zoom }) },
      onFrame() {}, onReady(scene) { fixture.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => -1.57 });
    fixture.game = new Phaser.Game({ type: Phaser.WEBGL, width: 1920, height: 1080, audio: { noAudio: true },
      render: { preserveDrawingBuffer: true }, scene });
  });
  await page.waitForFunction(() => window.fixture.scene?.actors?.size === 10);
  for (const zoom of [1.12, .5, .2]) {
    for (const phase of ['flight', 'pull', 'release', 'lost-source', 'lost-target', 'clear']) {
      await page.evaluate(async ({ zoom, phase }) => {
        const { game, scene, state, players } = window.fixture;
        window.fixture.zoom = zoom;
        const roster = phase === 'clear' ? players.slice(0, 2) : players;
        state.players = roster.filter(p => !(phase === 'lost-source' && p.id === 'caster')
          && !(phase === 'lost-target' && p.id === 'target'));
        state.tethers = [{ a: 'third', b: 'other' }];
        state.hookFlights = [{ a: 'second', x: 2565, y: 1410, anchored: true }];
        if (phase === 'clear') {
          state.tethers = [];
          state.hookFlights = [{ a: 'caster', x: 2530, y: 1499 }];
        } else if (phase === 'flight') state.hookFlights.push({ a: 'caster', x: 2628, y: 1504 });
        else if (phase !== 'release') state.tethers.push({ a: 'caster', b: 'target' });
        state.tick++;
        for (const actor of scene.actors.values()) actor.name.setVisible(false);
        for (let i = 0; i < 4; i++) await new Promise(resolve => game.events.once('postrender', resolve));
      }, { zoom, phase });
      const width = Math.ceil(260 * zoom) * 2, height = Math.ceil(140 * zoom) * 2;
      await page.screenshot({ path: `test-results/${label}-${zoom}-${phase}.png`,
        clip: { x: 960 - width / 2, y: 540 - height / 2, width, height } });
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await close();
}
