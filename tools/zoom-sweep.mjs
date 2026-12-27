// Zoom sweep (#1742; 29.4 "Tile retention"): what a watcher sees while a directed camera zooms over a real map.
//   node tools/zoom-sweep.mjs [--seed 1] [--tag before] [--ref <commit>] [--film] [--headed]
// Steps the production scene through one scripted sweep, frame by frame, and reports for each leg:
//   blank    the most of the view with no ground drawn on it, and the frames with any
//   mixed    frames showing ground drawn for two zooms at once, and the most of the view in the minority
//   partial  frames that redrew some of the ground on screen and left the rest: the piecemeal flicker
//   swaps    frames that redrew all of it at once
//   tiles    TileCache.update's time per frame, and how many frames went past 16 ms
// `--ref` draws with that commit's public/tile-cache.js, for a before and after. `--film` saves every tenth
// frame, and slows the run, so take timings without it. Output goes to test-results/zoom-sweep. It is a
// report: attach it to an issue and never commit it (33).
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { generate } from '../map/chain.ts';
import { liveChainParams, liveLibrary, liveMapFromBuilt } from '../map/live.ts';
import { composeRegions } from '../map/micro/compose.ts';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';

const { values: flags } = parseArgs({ options: { seed: { type: 'string', default: '1' }, tag: { type: 'string', default: 'run' },
  film: { type: 'boolean' }, headed: { type: 'boolean' }, ref: { type: 'string' } } });
const viewport = { width: 1920, height: 1080 }, folder = 'test-results/zoom-sweep', seed = Number(flags.seed);
const params = liveChainParams(), { results } = generate(seed, params, liveLibrary(params, {}));
const map = liveMapFromBuilt(seed, composeRegions(results));
const whole = Math.min((viewport.width - 40) / map.width, (viewport.height - 150) / map.height);
// Frames at 60 a second. A leg eases between two zooms by equal ratios; `notch` holds each wheel step for some frames.
const legs = [
  { name: 'settle', from: whole, to: whole, frames: 240 },
  { name: 'in', from: whole, to: 1.12, frames: 120 }, { name: 'hold in', from: 1.12, to: 1.12, frames: 60 },
  { name: 'out', from: 1.12, to: whole, frames: 120 }, { name: 'hold out', from: whole, to: whole, frames: 60 },
  { name: 'wheel in', from: whole, to: 1.12, frames: 160, notch: 10 }, { name: 'wheel hold', from: 1.12, to: 1.12, frames: 60 },
  { name: 'pulse', from: 1.12, to: 0.45, frames: 40 }, { name: 'pulse back', from: 0.45, to: 1.12, frames: 40 },
  { name: 'pulse hold', from: 1.12, to: 1.12, frames: 60 },
  { name: 'jump out', from: whole, to: whole, frames: 60 },
];
await mkdir(folder, { recursive: true });
const { base, browser: unused, close } = await serveWithBrowser({ profileSummary: false, edge: false });
await unused.close();
const browser = await chromium.launch({ channel: 'chrome', headless: !flags.headed });
try {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 }), errors = [];
  collectBrowserErrors(page, errors, { consoleErrors: true });
  await page.exposeFunction('saveFrame', (name, data) => writeFile(`${folder}/${flags.tag}-${name}.jpg`, Buffer.from(data.split(',')[1], 'base64')));
  await page.route('**/zoom-sweep', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><link rel="icon" href="data:,"><body style="margin:0;overflow:hidden">
    <script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script><script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>` }));
  await page.goto(`${base}/zoom-sweep`);
  if (flags.ref) await page.route('**/tile-cache.js', route => route.fulfill({ contentType: 'text/javascript', body: execFileSync('git', ['show', `${flags.ref}:public/tile-cache.js`], { encoding: 'utf8' }) }));
  const report = await page.evaluate(async ({ map, viewport, legs, film }) => {
    const { makeArenaScene } = await import('/arena-scene.js');
    const { initCoreSight } = await import('/shared/sight-core.ts');
    const state = { tick: 1, players: [], gates: map.gates, items: [], bodies: [], traps: [], projectiles: [], effects: [] };
    const camera = { x: map.width / 2, y: map.height / 2, zoom: legs[0].from };
    let scene;
    const made = makeArenaScene({ sight: await initCoreSight(), map: () => map, state: () => state, self: () => null, playerId: () => 'director',
      palette: () => 'signature', directed: () => true, follow: () => null, replay: () => false,
      director: { step() {}, viewer: () => null, fog: () => false, followId: () => null, frame: () => camera },
      onFrame() {}, onReady(s) { scene = s; }, onFire() {}, frameAlpha: () => 0, aim: () => 0 });
    const game = new Phaser.Game({ type: Phaser.WEBGL, ...viewport, audio: { noAudio: true }, render: { preserveDrawingBuffer: true }, scene: made });
    while (!scene?.ready) await new Promise(requestAnimationFrame);
    game.loop.stop();
    const gl = game.renderer.gl, info = gl.getExtension('WEBGL_debug_renderer_info');
    const cache = scene.tileCache, rasterise = cache.rasterise, update = cache.update;
    let cost = 0, builds = [], stamp = 0;
    cache.rasterise = function (tile, resolution, walls, ...rest) {
      const started = performance.now(), result = rasterise.call(this, tile, resolution, walls, ...rest);
      builds.push(performance.now() - started);
      if (tile.texture && tile.group === null) { tile.texture.spec = `${tile.level}/${resolution}/${walls.width}/${walls.detailed}`; tile.texture.stamp = ++stamp; }
      return result;
    };
    cache.update = function (...args) { const started = performance.now(); update.apply(this, args); cost = performance.now() - started; };
    // The topmost ground texture at each of a grid of screen points that fall on the map, now and in the last frame.
    const COLS = 48, ROWS = 27;
    const topmost = (shown, x, y) => shown.findLast(o => x >= o.x && y >= o.y && x < o.right && y < o.bottom);
    let prior = null;
    const look = () => {
      const shown = scene.world.list.filter(o => o.type === 'RenderTexture' && o.visible)
        .map(o => ({ x: o.x, y: o.y, right: o.x + o.displayWidth, bottom: o.y + o.displayHeight, spec: o.spec, stamp: o.stamp }));
      const specs = new Map();
      let blank = 0, points = 0, redrawn = 0, both = 0;
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
        const x = camera.x + ((c + 0.5) / COLS - 0.5) * viewport.width / camera.zoom, y = camera.y + ((r + 0.5) / ROWS - 0.5) * viewport.height / camera.zoom;
        if (x < 0 || y < 0 || x >= map.width || y >= map.height) continue;
        points++;
        const top = topmost(shown, x, y);
        if (top) specs.set(top.spec, (specs.get(top.spec) ?? 0) + 1); else blank++;
        const was = prior && Math.abs(x - camera.x) < prior.w && Math.abs(y - camera.y) < prior.h ? topmost(prior.shown, x, y) : null;
        if (was || prior && top && Math.abs(x - camera.x) < prior.w && Math.abs(y - camera.y) < prior.h) { both++; if (was?.stamp !== top?.stamp) redrawn++; }
      }
      prior = { shown, w: viewport.width / 2 / camera.zoom, h: viewport.height / 2 / camera.zoom };
      const drawn = points - blank;
      return { blank: blank / points, minority: drawn ? 1 - Math.max(...specs.values()) / drawn : 0, redrawn: both ? redrawn / both : 0 };
    };
    const rows = []; let time = performance.now(), n = 0;
    for (const leg of legs) {
      const row = { leg: leg.name, frames: leg.frames, blankFrames: 0, maxBlank: 0, mixedFrames: 0, maxMinority: 0, partialFrames: 0, swapFrames: 0, builds: 0, buildMs: 0, maxBuildMs: 0, updates: [], steps: [], textures: 0, megatexels: 0 };
      for (let i = 1; i <= leg.frames; i++, n++) {
        await new Promise(requestAnimationFrame);
        const t = leg.notch ? Math.ceil(i / leg.notch) / Math.ceil(leg.frames / leg.notch) : i / leg.frames;
        camera.zoom = leg.from * (leg.to / leg.from) ** t;
        builds = [];
        const started = performance.now();
        game.step(time += 1000 / 60, 1000 / 60);
        gl.finish();
        row.steps.push(performance.now() - started); row.updates.push(cost);
        row.builds += builds.length; row.buildMs += builds.reduce((a, b) => a + b, 0); row.maxBuildMs = Math.max(row.maxBuildMs, ...builds);
        const { blank, minority, redrawn } = look();
        if (blank > 0) row.blankFrames++; row.maxBlank = Math.max(row.maxBlank, blank);
        if (minority > 0) row.mixedFrames++; row.maxMinority = Math.max(row.maxMinority, minority);
        if (redrawn === 1) row.swapFrames++; else if (redrawn > 0) row.partialFrames++;
        const held = []; const walk = o => o.list ? o.list.forEach(walk) : o.type === 'RenderTexture' && held.push(o); walk(scene.world);
        row.textures = Math.max(row.textures, held.length);
        row.megatexels = Math.max(row.megatexels, held.reduce((a, o) => a + o.width * o.height, 0) / 1e6);
        if (film && i % 10 === 0) await window.saveFrame(`${String(n).padStart(4, '0')}-${leg.name.replace(' ', '_')}-${camera.zoom.toFixed(3)}`, game.canvas.toDataURL('image/jpeg', 0.8));
      }
      const stat = list => { const s = [...list].sort((a, b) => a - b); return { p50: s[s.length >> 1], p95: s[Math.floor(s.length * 0.95)], max: s.at(-1), over16: s.filter(v => v > 16).length }; };
      row.updates = stat(row.updates); row.steps = stat(row.steps); rows.push(row);
    }
    return { gpu: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unknown', drawings: cache.drawings.length, map: [map.width, map.height], rows };
  }, { map, viewport, legs, film: !!flags.film });
  if (errors.length) throw new Error(errors.join('\n'));
  await writeFile(`${folder}/${flags.tag}.json`, JSON.stringify(report, null, 1));
  const f = v => v.toFixed(1), ms = s => `${f(s.p50)} / ${f(s.p95)} / ${f(s.max)}`;
  console.log(`seed ${seed}, map ${report.map.join('x')}, ${report.drawings} ground drawings, ${report.gpu}\n`);
  console.log('| Leg | Frames | Most blank | Blank frames | Mixed frames | Most mixed | Partial redraws | Whole swaps | Tiles built | Slowest tile ms | Tile update ms p50 / p95 / max | Over 16 ms | Step ms p50 / p95 / max | Textures | Mtexels |\n|' + ' --- |'.repeat(15));
  for (const r of report.rows) console.log(`| ${r.leg} | ${r.frames} | ${Math.round(r.maxBlank * 100)}% | ${r.blankFrames} | ${r.mixedFrames} | ${Math.round(r.maxMinority * 100)}% | ${r.partialFrames} | ${r.swapFrames} | ${r.builds} | ${f(r.maxBuildMs)} | ${ms(r.updates)} | ${r.updates.over16} | ${ms(r.steps)} | ${r.textures} | ${f(r.megatexels)} |`);
} finally { await browser.close(); await close(); }
