// Capture named live-world cameras at play size, with the production arena scene.
// node tools/region-street-capture.mjs --seed=1 --views=test-results/views.json [--size=12x6] [--preview] [--out=test-results/street]
// --preview turns on the region switches only, not dev:preview's rounded arena edge: that edge moves the map's origin and
// plan, so recorded views would no longer show what they were set up for.
// Views are [{"name":"street","x":1000,"y":1000,"zoom":1.12,"gray":false}].
// Add "actor":{"x":1000,"y":1000},"tick":45 to simulate a stationary
// contestant through that match tick. Actor positions must be occupiable; ticks
// range from 0 to 1000. Repeated views of the same actor share one match.
// With "fog":true, follow that contestant's sight and roof reveal at the requested camera.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_LIVE_ZONE_SIZE, generateLiveMap, LIVE_ZONE_SIZES, liveSeed, zoneSizeName } from '../map/live.ts';
import { PREVIEW_EXPERIMENTS } from '../map/tools/lab-state.ts';
import { canOccupy } from '../shared/movement.ts';
import { disposePhysics, snapshot, step } from '../shared/simulation.ts';
import { contentSizes, defaultContent } from '../shared/simulation/content.ts';
import { authoredProps } from '../shared/simulation/body-templates.ts';
import { containerBody } from '../shared/simulation/containers.ts';
import { cliArgs } from '../tests/helpers/args.js';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';
import { stagePhysics } from '../tests/helpers/scenario.js';

const args = cliArgs();
const seed = liveSeed(args.get('seed') ?? '1');
const size = args.has('size') ? LIVE_ZONE_SIZES.find(s => zoneSizeName(s) === args.get('size')) : DEFAULT_LIVE_ZONE_SIZE;
const out = path.resolve(args.get('out') ?? 'test-results/street');
if (seed === null) throw new Error('--seed must be a room seed');
if (!size) throw new Error('--size must be one of ' + LIVE_ZONE_SIZES.map(zoneSizeName).join(', '));
if (!args.has('views')) throw new Error('--views must name a JSON file');
const views = JSON.parse((await readFile(args.get('views'), 'utf8')).replace(/^\uFEFF/, ''));
if (!Array.isArray(views) || !views.length) throw new Error('views must be a nonempty array');
const names = new Set();
for (const view of views) {
  if (!view || typeof view.name !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(view.name) || names.has(view.name)
    || ![view.x, view.y, view.zoom].every(Number.isFinite) || view.zoom <= 0
    || (view.gray !== undefined && typeof view.gray !== 'boolean')
    || (view.fog !== undefined && (typeof view.fog !== 'boolean' || (view.fog && !view.actor)))
    || ((view.actor === undefined) !== (view.tick === undefined))
    || (view.actor !== undefined && (!view.actor || ![view.actor.x, view.actor.y].every(Number.isFinite)
      || !Number.isInteger(view.tick) || view.tick < 0 || view.tick > 1000))) throw new Error('invalid or duplicate view');
  names.add(view.name);
}
const preview = args.has('preview');
const content = defaultContent();
const radius = contentSizes(content).contestant.hurt;
const map = generateLiveMap(seed, content, size, preview ? PREVIEW_EXPERIMENTS : {});
const bodies = [
  ...authoredProps({ map, content }).map(({ spec, profile }) => ({ ...spec, owner: { kind: 'prop', profile } })),
  ...(map.containers ?? []).filter(c => c.kind !== 'trunk').map(c => ({
    ...containerBody(c), owner: { kind: 'container', variant: c.kind, opened: false },
  })),
];
const staticState = { tick: 1, players: [], gates: map.gates, items: map.items, traps: map.traps, bodies, projectiles: [], effects: [] };
const states = new Map();
const positions = Map.groupBy(views.filter(v => v.actor), v => `${v.actor.x},${v.actor.y}`);
for (const group of positions.values()) {
  const [view] = group;
  const { x, y } = view.actor;
  if (x < radius || y < radius || x > map.width - radius || y > map.height - radius || !canOccupy(map, x, y, radius)) {
    throw new Error(`view ${view.name}: actor position is not occupiable`);
  }
  const other = map.spawns.find(spawn => Math.hypot(spawn.x - x, spawn.y - y) >= 4 * radius && canOccupy(map, spawn.x, spawn.y, radius));
  if (!other) throw new Error(`view ${view.name}: no separate contestant spawn`);
  // stagePhysics sets spawns on its map, so isolate each run from the displayed map.
  const { s } = await stagePhysics(structuredClone(map), { content, seed, actors: [
    { role: 'contestant', bot: false, x, y },
    { role: 'contestant', bot: false, x: other.x, y: other.y },
  ] });
  try {
    let tick = 0;
    for (const [at, angles] of Map.groupBy(group.sort((a, b) => a.tick - b.tick), v => v.tick)) {
      for (; tick < at; tick++) step(s);
      const state = structuredClone(snapshot(s));
      for (const angle of angles) states.set(angle, state);
    }
  } finally {
    disposePhysics(s);
  }
}
const viewport = { width: 1100, height: 700 };
await mkdir(out, { recursive: true });
const { base, browser, close } = await serveWithBrowser({ profileSummary: false, edge: false });
try {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  const errors = [];
  collectBrowserErrors(page, errors, { consoleErrors: true });
  await page.route('**/street-capture', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><link rel="icon" href="data:,"><body style="margin:0"><script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script><script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>` }));
  await page.goto(`${base}/street-capture`);
  await page.evaluate(async ({ map, state, viewport, first }) => {
    const { makeArenaScene } = await import('/arena-scene.js');
    const { initCoreSight } = await import('/shared/sight-core.ts');
    const fixture = window.fixture = { camera: { x: first.x, y: first.y, zoom: first.zoom }, state, fog: !!first.fog };
    const follow = () => fixture.fog ? fixture.state.players[0] : null;
    const scene = makeArenaScene({ sight: await initCoreSight(), map: () => map, state: () => fixture.state,
      self: () => null, playerId: () => 'director', palette: () => 'signature', directed: () => true,
      follow, replay: () => false,
      director: { step() {}, viewer: follow, followId: () => follow()?.id, fog: () => fixture.fog, frame: () => fixture.camera },
      onFrame() {}, onReady(ready) { fixture.scene = ready; }, onFire() {}, frameAlpha: () => 0, aim: () => 0 });
    fixture.game = new Phaser.Game({ type: Phaser.WEBGL, ...viewport, audio: { noAudio: true },
      render: { preserveDrawingBuffer: true }, scene });
  }, { map, state: states.get(views[0]) ?? staticState, viewport, first: views[0] });
  await page.waitForFunction(() => window.fixture.scene?.ready);
  for (const view of views) {
    await page.evaluate(async ({ view, state }) => {
      window.fixture.state = state;
      window.fixture.fog = !!view.fog;
      window.fixture.scene.eye = null;
      Object.assign(window.fixture.camera, { x: view.x, y: view.y, zoom: view.zoom });
      window.fixture.game.canvas.style.filter = view.gray ? 'grayscale(1)' : '';
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, { view, state: states.get(view) ?? staticState });
    await page.waitForFunction(() => {
      const { scene, camera, fog } = window.fixture;
      const current = scene.cameraView();
      if (current.x !== camera.x || current.y !== camera.y || current.zoom !== camera.zoom) return false;
      if (scene.view.fogged !== fog || (fog && !scene.eye)) return false;
      if (scene.covers.some(cover => cover.group.alpha !== cover.revealedAlpha &&
          (!fog || cover.group.alpha !== (cover.coveredAlpha ?? 1)))) return false;
      const { tiles, overheadTiles, groups } = scene.tileCache;
      const ready = tile => tile.empty || tile.resolution > 0;
      return scene.tileCache.settled !== false && tiles.size > 0 && [...tiles.values()].every(ready)
        && [...overheadTiles.values()].every(tile => !groups.get(tile.group).visible || ready(tile));
    }, null, { timeout: 60000 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({ path: path.join(out, `${view.name}.png`) });
  }
  assert.deepEqual(errors, []);
  const meta = { seed, preview, generator: map.generator, size: [map.width, map.height], viewport, views };
  await writeFile(path.join(out, 'capture.json'), `${JSON.stringify(meta, null, 2)}\n`);
  console.log(JSON.stringify(meta));
} finally {
  await close();
}
