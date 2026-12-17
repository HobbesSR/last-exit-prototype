// Client frame benchmark: drives a real match in installed Chrome with profiling enabled and reports
// the browser-side series: our per-frame JavaScript (render.frame), Phaser's own render pass
// (render.draw), and the observed gap between authoritative server states. GPU execution itself is
// not measured, and headless Chrome may use software GL; pass --headed for a real GPU.
// --viewport=WxH and --dpr=N match a reported device's window (a diagnostics download records both);
// --diagnostics=FILE also saves the player-facing Replays download at the end of the run.
// --software-gl disables the GPU, so WebGL runs on SwiftShader, one of the drawing paths #549 compared.
import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { createMapGenerator } from '../server/map-generator.js';
import { roomSize } from '../server/protocol.js';
import { createArenaServer } from '../server/index.js';
import { listen } from './helpers/listen.js';
import { spawnEdge } from './helpers/edge.js';
import { acquireMachineLock } from './helpers/machine-lock.js';
import { format } from '../shared/profiler.ts';
import { EFFECT_LIFE } from '../shared/simulation/rules.ts';
import { HZ } from '../shared/simulation.ts';
import { canOccupy } from '../shared/movement.ts';
import path from 'node:path';
import { arrangeCrowd } from './crowd-workload.mjs';
import { cliArgs } from './helpers/args.js';
import { contentById, defaultContent } from '../shared/simulation/content.ts';
import { buildCore } from '../tools/build-core.mjs';

import { bundledLibrary, generate } from '../map/chain.ts';
import { composeRegions } from '../map/micro/compose.ts';
import { liveChainParams, liveMapFromBuilt } from '../map/live.ts';
import { regionPilotLibrary } from '../map/region-pilot-library.ts';
import { prebuiltTiles } from '../shared/simulation/bot-routes.ts';
import { packMap } from '../server/map-pack.js';

const args = cliArgs();
if (args.has('keep-park') && !args.has('region-pilots')) throw new Error('--keep-park requires --region-pilots');
if (args.has('region-pilots') && !args.has('prebuild')) throw new Error('--region-pilots requires --prebuild');
const seconds = Number(args.get('seconds') ?? 12);
const [viewportWidth, viewportHeight] = (args.get('viewport') ?? '1440x1000').split('x').map(Number);
const deviceScaleFactor = Number(args.get('dpr') ?? 1);
const contentId = args.get('content') ?? defaultContent().id;
const seed = args.get('seed') ?? 4217;

// Match the Park control in tools/region-pilots.mjs without changing live worker options.
function prebuildParkControl(seed, content, size) {
  const params = liveChainParams(content, size);
  const library = regionPilotLibrary(bundledLibrary(params), { keepPark: true });
  const built = composeRegions(generate(seed, params, library).results);
  const map = liveMapFromBuilt(seed, built, content, true);
  return packMap(map, prebuiltTiles(map, content));
}

// Isolate steady-state rendering from long lobby waits on large maps. Use the same
// worker and packed representation as the room directory, before any client joins.
async function prebuildMap() {
  const size = roomSize({ size: args.get('size') });
  if (!size || !Number.isSafeInteger(Number(seed))) throw new Error('Prebuild needs an authored size and integer seed');
  const content = contentById(contentId);
  const generator = createMapGenerator(content, args.has('region-pilots'));
  try {
    const packed = args.has('keep-park')
      ? prebuildParkControl(Number(seed), content, size)
      : await generator.generate(Number(seed), size);
    return (requestedSeed, requestedSize) => {
      if (requestedSeed !== Number(seed) || requestedSize.zoneWidth !== size.zoneWidth || requestedSize.zoneHeight !== size.zoneHeight) {
        throw new Error('Room differs from prebuilt map');
      }
      return packed;
    };
  } finally {
    await generator.close();
  }
}

const lock = await acquireMachineLock('bench');
buildCore();
await mkdir('test-results', { recursive: true });
const generateMap = args.has('prebuild') ? await prebuildMap().catch(error => {
  lock.release();
  throw error;
}) : undefined;
const server = await createArenaServer({ generateMap,
  replayDir: path.resolve('test-results/replays'), roomThreads: false, strictProtocol: true,
  content: () => contentById(contentId),
  ...(args.has('server-profile') ? { profile: true, profileSummary: false } : {}) });
const base = await listen(server);
const edge = await spawnEdge(server);
const browser = await chromium.launch({ channel: 'chrome', headless: !args.has('headed'), args: args.has('software-gl') ? ['--disable-gpu'] : [] });
try {
  const page = await browser.newPage({ viewport: { width: viewportWidth, height: viewportHeight }, deviceScaleFactor });
  await page.goto(`${base}/?profile=1&seed=${seed}${args.has('size') ? `&size=${args.get('size')}` : ''}`);
  const spectator = args.has('spectator') || args.get('mode') === 'spectator';
  // Install before the match starts so the initial tiles are included even when frame profiling resets.
  const tileBuild = args.has('tile-build') ? await page.evaluateHandle(async () => {
    const { TileCache } = await import('/tile-cache.js');
    const rasterise = TileCache.prototype.rasterise;
    const samples = [];
    TileCache.prototype.rasterise = function (...args) {
      const start = performance.now();
      const result = rasterise.apply(this, args);
      if (!args[0].empty) samples.push(performance.now() - start);
      return result;
    };
    return samples;
  }) : null;
  let workload;
  // The lobby opens while the map generates (#258); the match to arrange exists only once it is built.
  const builtMatch = async () => {
    await page.waitForFunction(() => window.arenaDebug?.().me);
    const info = await page.evaluate(() => window.arenaDebug()), room = server.rooms.get(info.room);
    while (!room.game) await new Promise(resolve => setTimeout(resolve, 50));
    return { info, game: room.game };
  };
  if (['crowded', 'offscreen'].includes(args.get('location')) && !spectator) {
    const { info, game } = await builtMatch();
    workload = arrangeCrowd(game, info.me.id, { location: args.get('location'), ai: args.get('actors') !== 'idle' });
  }
  if (args.get('location') === 'effects' && !spectator) {
    const { info, game } = await builtMatch();
    const player = game.players.find(p => p.id === info.me.id);
    const match = server.rooms.get(info.room).match;
    const project = match.project.bind(match);
    const kinds = ['explosion', 'dash', 'flash', 'concussion', 'stun-pulse', 'scan'];
    workload = { location: 'effects', count: 36, kinds };
    // Decorate only the benchmark player's outgoing view. The core's admission
    // list would filter synthetic effects added before projection.
    match.project = (frame, id) => {
      const view = project(frame, id);
      if (id !== info.me.id) return view;
      const effects = Array.from({ length: workload.count }, (_, i) => ({
        id: 1000000 + i, kind: kinds[i % kinds.length], life: EFFECT_LIFE - (frame.tick + i) % EFFECT_LIFE,
        x: player.x + (i % 6 - 2.5) * 24, y: player.y + (Math.floor(i / 6) - 2.5) * 24, radius: 42,
      }));
      return { ...view, effects };
    };
  }
  if (args.get('location') === 'dense' && !spectator) {
    const { info, game } = await builtMatch();
    const player = game.players.find(p => p.id === info.me.id);
    const site = game.items.filter(item => item.buildingId && canOccupy(game.map, item.x, item.y, player.role === 'gladiator' ? 23 : 12))
      .sort((a, b) => Math.abs(a.x - game.map.width / 2) - Math.abs(b.x - game.map.width / 2))[0];
    if (!site) throw new Error('Dense benchmark needs a usable building interior');
    Object.assign(player, { x: site.x, y: site.y });
  }
  await page.getByRole('button', { name: 'Start match', exact: true }).click({ timeout: 60000 });
  // A 36 × 18 map can still be generating for half a minute after the start (42.2).
  await page.waitForFunction(() => window.arenaDebug?.().phase === 'live' && window.arenaDebug().tick > 3, null, { timeout: 90000 });
  if (spectator) {
    await page.evaluate(() => window.arenaSpectate());
    await page.waitForFunction(() => document.getElementById('connection-text').textContent === 'SPECTATING' && window.arenaDebug().tick > 5);
  }
  await page.evaluate(() => { window.arenaProfiling(false); window.arenaProfiling(true); });
  if (args.has('server-profile')) server.profiler.reset();
  const measuredAt = performance.now(), cpuStarted = process.cpuUsage();
  if (!workload && !spectator) await page.keyboard.down('KeyD');
  await page.waitForTimeout(seconds * 1000);
  if (!workload && !spectator) await page.keyboard.up('KeyD');
  const { frames, series } = await page.evaluate(() => window.arenaProfile());
  const tileSamples = tileBuild ? await tileBuild.jsonValue() : [];
  tileSamples.sort((a, b) => a - b);
  const tileTotal = tileSamples.reduce((total, ms) => total + ms, 0);
  const tiles = tileBuild ? { count: tileSamples.length, totalMs: tileTotal,
    meanMs: tileSamples.length ? tileTotal / tileSamples.length : null,
    p95Ms: tileSamples.length ? tileSamples[Math.ceil(tileSamples.length * 0.95) - 1] : null } : undefined;
  const physics = !spectator && await page.evaluate(() => {
    const debug = window.arenaDebug();
    return { version: debug.version, prediction: debug.physicsPrediction };
  });
  const elapsedSeconds = (performance.now() - measuredAt) / 1000, cpu = process.cpuUsage(cpuStarted);
  const cpuMs = (cpu.user + cpu.system) / 1000, contention = lock.contention();
  const find = name => series.find(s => s.name === name);
  if (workload?.location === 'effects' && !(find('work.eventLights')?.mean > 0)) {
    throw new Error('Effects benchmark did not render any event lights');
  }
  const delta = find('render.delta'), gap = find('net.stateGap'), bytes = find('net.stateBytes');
  const crowd = workload && await page.evaluate(() => {
    const d = window.arenaDebug();
    return { tick: d.tick, transmittedActors: d.actorCount, visibleActors: d.actors.filter(a => a.visible).length, camera: d.camera, cameraWidth: d.cameraWidth };
  });
  const serverProfile = args.has('server-profile') ? { frames: server.profiler.frameCount(), series: server.profiler.report() } : undefined;
  if (args.has('diagnostics')) {
    await page.getByRole('button', { name: 'Replays', exact: true }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download performance diagnostics', exact: true }).click();
    await mkdir(path.dirname(path.resolve(args.get('diagnostics'))), { recursive: true });
    await (await download).saveAs(path.resolve(args.get('diagnostics')));
  }
  if (args.has('json')) console.log(JSON.stringify({ frames, wallMs: elapsedSeconds * 1000, cpuMs, contention, series, tiles, ...(physics ? { physics, content: contentId } : {}), ...(workload ? { workload, crowd } : {}), ...(serverProfile ? { server: serverProfile } : {}) }, null, 2));
  else {
    const benchmarkLabel = spectator ? 'spectator (whole arena)' : args.get('location') || 'entry';
    console.log(`Last Exit client benchmark — ${benchmarkLabel}, ${elapsedSeconds.toFixed(2)}s (Node process CPU ${cpuMs.toFixed(0)} ms${contention.contended ? `, CONTENDED ${(contention.otherBusyShare * 100).toFixed(1)}%` : ''}), ${frames} rendered frames (${(frames / elapsedSeconds).toFixed(1)} fps average)`);
    if (delta) console.log(`frame time  mean ${delta.mean.toFixed(2)} ms   p50 ${delta.p50.toFixed(2)}   p95 ${delta.p95.toFixed(2)}   max ${delta.max.toFixed(2)}   (60 fps budget 16.7 ms)`);
    if (gap) console.log(`state gap   mean ${gap.mean.toFixed(1)} ms   p50 ${gap.p50.toFixed(1)}   p95 ${gap.p95.toFixed(1)}   max ${gap.max.toFixed(1)}   over ${gap.calls} packets   (server ${HZ} Hz = ${(1000 / HZ).toFixed(1)} ms)`);
    if (bytes) console.log(`state size  mean ${(bytes.mean / 1024).toFixed(1)} KiB, p95 ${(bytes.p95 / 1024).toFixed(1)} KiB per authoritative frame`);
    console.log(format(series.filter(s => s !== delta && s !== gap && s !== bytes)));
    console.log('\nrender.frame is inclusive: camera, vision, cover, world and actors are counted inside it.');
    console.log('Headless Chrome may fall back to software GL, so treat GPU-bound draw cost as a ceiling.');
    if (physics) console.log('Physics workload:', JSON.stringify({ content: contentId, ...physics }));
    if (workload) console.log(workload.location === 'effects' ? 'Effects workload:' : 'Crowd workload:', JSON.stringify({ ...workload, ...crowd }));
    if (tiles) console.log('Tile builds:', JSON.stringify(tiles));
    if (serverProfile) console.log('Server profile:\n' + format(serverProfile.series));
  }
} finally {
  lock.release();
  await browser.close();
  await edge.stop();
  await server.close();
}
