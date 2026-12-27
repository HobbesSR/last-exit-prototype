import express from 'express';
import { createServer as createHttpServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';
import { HZ } from '../shared/simulation/rules.ts';
import { contentById } from '../shared/simulation/content.ts';
import { parseClassStyles } from '../map/micro/building/styles.ts';
import { RUBBLE_SKINS } from '../map/micro/strategies/pile.ts';
import * as profiler from '../shared/profiler.ts';
import { createFileReplayStore } from './replay-store.js';
import { createRoomService } from './room-service.js';
import { createRoomDirectory } from './room-directory.js';
import { createMapGenerator } from './map-generator.js';
import { createMapPool, MAP_POOL_SIZE } from './map-pool.js';
import { installHttpApi } from './http-api.js';
import { attachEdgeLink } from './edge-link.js';
import { startScheduler } from './scheduler.js';
import { NOTICES_URL, serveSharedModules, VENDOR_DIRECTORIES, VENDOR_MODULES } from './shared-assets.js';
import { devToolsPolicy } from './protocol.js';
export { EMPTY_ROOM_GRACE_MS } from './room-service.js';
const ROOT = fileURLToPath(new URL('../', import.meta.url));

function lanUrls(port) {
  const urls = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) urls.push(`http://${entry.address}:${port}`);
    }
  }
  return urls;
}
function printListeningUrls(host, port, policy) {
  const localHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  const urlHost = localHost.includes(':') ? `[${localHost}]` : localHost;
  console.log(`Last Exit is running at http://${urlHost}:${port}`);
  if (policy !== 'none') {
    console.log(`Developer Portal is available at http://${urlHost}:${port}/dev`);
  }
  if (host === '0.0.0.0' || host === '::') {
    const urls = lanUrls(port);
    if (urls.length) {
      console.log('LAN clients can join at:');
      for (const url of urls) console.log(`  ${url}`);
    } else {
      console.log('No LAN IPv4 address was found. Check your network connection.');
    }
  }
}

/**
 * Each room runs on its own worker thread (#1089) unless `roomThreads` is false, which runs them all on this
 * thread: for tests and tools that reach into a live room through `rooms` (its `game`), which a threaded room
 * does not offer. `generateMap` replaces the worker, for tests that need to control generation. `mapPool` is how many maps
 * to keep ready per size (#266); none unless asked, so tests and benchmarks run without background generation.
 * `edgeLink` is the loopback TCP port (0 for any) where the Rust edge connects (24.5).
 * `content` supplies new rooms' content for tests. `contentId` pins a shipped set for rooms and map workers.
 */
export async function createArenaServer({ replayDir = path.join(ROOT, 'replays'), profile = process.env.PROFILE === '1', profileSummary = true, devTools = process.env.DEV_TOOLS, generateMap, regionParams = undefined, mapPool = 0, content, contentId, matchFactory, strictProtocol = false, roomThreads = true, wireKey = 'random', edgeLink = 0 } = {}) {
  if (content && contentId) throw new Error('Choose either content or contentId.');
  const selectedContent = contentId ? contentById(contentId) : undefined;
  profiler.enable(profile);
  const policy = devToolsPolicy(devTools);
  const replays = await createFileReplayStore(replayDir);
  // Maps are generated on a worker thread, so creating a room never stalls the others (#253).
  const maps = generateMap ? null : createMapGenerator(selectedContent, regionParams);
  // The pool refills on its own worker, so a room asking for a particular seed never queues behind it.
  const poolMaps = mapPool > 0 && !generateMap ? createMapGenerator(selectedContent, regionParams) : null;
  const pool = mapPool > 0 ? createMapPool({ generate: generateMap ?? poolMaps.generate, perSize: mapPool }) : null;
  const service = createRoomService({ replays, devTools: policy, content: selectedContent ? () => selectedContent : content, matchFactory, strictProtocol, threads: roomThreads, wireKey });
  const directory = createRoomDirectory({ host: service, generateMap: generateMap ?? maps.generate, pool, devTools: policy });
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2kb', inflate: false }));
  for (const [url, directory] of Object.entries(VENDOR_DIRECTORIES))
    app.use(url, express.static(path.join(ROOT, 'node_modules', directory)));
  // Their licences and notices, which the minified bundles do not carry themselves (#551).
  app.get(NOTICES_URL, (req, res) => res.type('text/plain').sendFile('THIRD-PARTY-NOTICES.txt', { root: ROOT }));

  // The game client maps bare `sat` through an import map. Only the dev labs, whose workers cannot use
  // one, need the imports rewritten, so a server without dev tools serves the shared modules untouched.
  app.use('/shared', serveSharedModules(path.join(ROOT, 'shared'), policy !== 'none'));
  // The configuration those modules read at run time (#1982), as JSON modules.
  app.get(/^\/shared\/config\/(?:[\w-]+\/)*[\w-]+\.json$/, (req, res) => res.type('application/json').sendFile(req.path.slice(1), { root: ROOT }));

  // Developer-only diagnostics stay gated even via their static filenames.
  app.use(['/dev/art', '/dev/art.html', '/dev/art-lab.css', '/dev/art-lab.js', '/dev/art-preview.js', '/dev/art-scene.js', '/dev/arena.js',
    '/dev/physics-lab.css', '/dev/physics', '/dev/physics-lab.html', '/dev/physics-lab.js', '/dev/physics-lab-model.js', '/dev/squish-shell.js'],
    (req, res, next) => policy === 'none' ? res.sendStatus(404) : next());

  if (policy !== 'none') {
    for (const [name, url] of Object.entries(VENDOR_MODULES))
      app.get(url, async (req, res) => { const { vendorModule } = await import('./vendor-modules.js'); res.type('application/javascript').send(vendorModule(name)); });

    app.use('/map/micro', serveSharedModules(path.join(ROOT, 'map/micro'), true));
    app.use('/map/kernel', serveSharedModules(path.join(ROOT, 'map/kernel'), true));
    app.use('/map/macro', serveSharedModules(path.join(ROOT, 'map/macro'), true));
    app.use('/map/macro/content', express.static(path.join(ROOT, 'map/macro/content')));
    // Covers the modules under map/tools/lab too; that folder's other files are served as they are.
    app.use('/map/tools', serveSharedModules(path.join(ROOT, 'map/tools'), true));
    app.use('/map/tools/lab', express.static(path.join(ROOT, 'map/tools/lab')));
    // The top-level map files the lab imports (chain.ts, engines.ts and so on).
    app.get(/^\/map\/[^/]+\.ts$/, serveSharedModules(ROOT, true));
    app.get('/dev', (req, res) => res.sendFile('public/dev/index.html', { root: ROOT }));
    app.get('/dev/art', (req, res) => res.sendFile('public/dev/art.html', { root: ROOT }));
    app.get('/dev/physics', (req, res) => res.sendFile('public/dev/physics-lab.html', { root: ROOT }));
    // What the labs open with, so they build what this server's rooms do (22.3). Building styles have no lab control.
    app.get('/dev/experiments.json', (req, res) => { const { buildingStyles: _, ...experiments } = regionParams ?? {}; res.json(experiments); });
    app.get('/dev/map', (req, res) => res.sendFile('map/tools/lab/index.html', { root: ROOT }));
    app.get('/dev/micro', (req, res) => res.sendFile('public/micro-lab.html', { root: ROOT }));
    app.get('/dev/micro/editor', (req, res) => res.sendFile('public/region-editor.html', { root: ROOT }));
    app.get('/dev/micro/decomposition', (req, res) => res.sendFile('public/decomposition-lab.html', { root: ROOT }));
    app.get('/dev/micro/generation', (req, res) => res.sendFile('public/generation-demo.html', { root: ROOT }));
    app.get('/dev/micro/placeables', (req, res) => res.sendFile('map/tools/lab/placeables.html', { root: ROOT }));
  }
  app.use(express.static(path.join(ROOT, 'public')));
  let edge = null;
  installHttpApi(app, service, directory, replays, pool, () => edge?.info() ?? null);
  const http = createHttpServer(app);
  const stopScheduler = startScheduler(service.advance);
  edge = attachEdgeLink({
    service: { connect: service.connect, receive: directory.receive, acknowledge: service.acknowledge, disconnect: service.disconnect },
    port: edgeLink, httpPort: () => http.address()?.port,
  });
  const linkReady = edge.listening;
  // The host thread's series, then each threaded room's own (#1115).
  const summary = setInterval(() => {
    if (!profileSummary || !profiler.profiling()) return;
    if (profiler.frameCount()) console.log(`\nprofile: ${profiler.frameCount()} loop frames, budget ${(1000 / HZ).toFixed(1)} ms${profiler.format()}`);
    void service.roomProfiles().then(rooms => {
      for (const room of rooms) if (room.frames) console.log(`\nprofile, room ${room.id}: ${room.frames} loop frames${profiler.format(room.series)}`);
    }, () => {});
  }, 10000);
  summary.unref?.();
  let closing;
  function close() {
    if (!closing) {
      stopScheduler(); clearInterval(summary);
      // Stop admitting connections before waiting for potentially slow archive publication.
      const httpClosed = http.listening ? new Promise(resolve => http.close(resolve)) : Promise.resolve();
      pool?.close();
      const linkClosed = edge?.close();
      closing = Promise.all([service.close(), httpClosed, linkClosed, maps?.close(), poolMaps?.close()]).then(() => undefined);
    }
    return closing;
  }
  try { await linkReady; } catch (error) { await close(); throw error; }
  return { http, close, rooms: service.rooms, profiler, policy, edgeLink: edge };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // `--dev-tools=all` (what `npm run dev` passes) outranks DEV_TOOLS from the environment or .env.local.
  const devTools = process.argv.find(arg => arg.startsWith('--dev-tools='))?.slice('--dev-tools='.length);
  // MAP_POOL sets how many maps are kept ready per size (#266); 0 turns the pool off.
  const mapPool = process.env.MAP_POOL ? Number(process.env.MAP_POOL) : MAP_POOL_SIZE;
  // EDGE_LINK_PORT is where `last-exit-edge` connects, on loopback (24.5); unset picks any free port.
  const edgeLink = process.env.EDGE_LINK_PORT !== undefined && process.env.EDGE_LINK_PORT !== ''
    ? Number(process.env.EDGE_LINK_PORT) : 0;
  if (!(Number.isInteger(edgeLink) && edgeLink >= 0 && edgeLink <= 65535)) {
    console.error(`EDGE_LINK_PORT must be a port number from 0 to 65535, not ${JSON.stringify(process.env.EDGE_LINK_PORT)}.`); process.exit(1);
  }
  // A process-wide opt-in pins both rooms and freshly generated maps to the same shipped content.
  const contentId = process.env.LAST_EXIT_CONTENT || undefined;
  const stylePrefix = '--building-styles=', skinsPrefix = '--rubble-skins=';
  const args = process.argv.slice(2);
  const unknown = args.find(arg => arg !== '--lan' && !arg.startsWith('--dev-tools=') && !arg.startsWith(stylePrefix) && arg !== '--shipyard-fences=strong' && arg !== '--plant-layout=works' && arg !== '--spare-ground=laydown' && arg !== '--depot-layout=compound' && arg !== '--hall-layout=car-park' && arg !== '--compound-layout=complex' && arg !== '--ruins-layout=demolished' && arg !== '--block-layout=city' && arg !== '--district-layout=irregular' && arg !== '--loot-profile=search' && !(arg.startsWith(skinsPrefix) && RUBBLE_SKINS.includes(arg.slice(skinsPrefix.length))) && arg !== '--vehicles=full');
  if (unknown) throw new Error(`Unknown argument ${JSON.stringify(unknown)}. Use --building-styles=class:style for a style override, --shipyard-fences=strong for the #2050 preview, --plant-layout=works for the #1834 preview, --spare-ground=laydown for the laydown yard preview, --depot-layout=compound for the #1833 preview, --compound-layout=complex for the #1835 preview, --ruins-layout=demolished for the #1830 preview, --block-layout=city for the #1835 preview, --district-layout=irregular for the #2211 preview, --loot-profile=search for the #2211 preview, --rubble-skins=mixed (or ${RUBBLE_SKINS.slice(1).join(', ')}) for the #1829 preview, or --hall-layout=car-park and --vehicles=full for the #1831 preview.`);
  const styleArgs = args.filter(arg => arg.startsWith(stylePrefix));
  if (styleArgs.length > 1) throw new Error('Pass --building-styles only once.');
  const buildingStyles = styleArgs[0]?.slice(stylePrefix.length);
  if (buildingStyles !== undefined) parseClassStyles(buildingStyles);
  const shipyardFences = args.includes('--shipyard-fences=strong') ? 'strong' : undefined;
  const plantLayout = args.includes('--plant-layout=works') ? 'works' : undefined;
  const spareGround = args.includes('--spare-ground=laydown') ? 'laydown' : undefined;
  const depotLayout = args.includes('--depot-layout=compound') ? 'compound' : undefined;
  const compoundLayout = args.includes('--compound-layout=complex') ? 'complex' : undefined;
  const ruinsLayout = args.includes('--ruins-layout=demolished') ? 'demolished' : undefined;
  const blockLayout = args.includes('--block-layout=city') ? 'city' : undefined;
  const districtLayout = args.includes('--district-layout=irregular') ? 'irregular' : undefined;
  const lootProfile = args.includes('--loot-profile=search') ? 'search' : undefined;
  const rubbleSkins = args.find(arg => arg.startsWith(skinsPrefix))?.slice(skinsPrefix.length);
  const hallLayout = args.includes('--hall-layout=car-park') ? 'car-park' : undefined, vehicles = args.includes('--vehicles=full') ? 'full' : undefined;
  const arena = await createArenaServer({ devTools, mapPool, edgeLink, contentId, regionParams: { buildingStyles, shipyardFences, plantLayout, spareGround, depotLayout, hallLayout, compoundLayout, ruinsLayout, blockLayout, districtLayout, lootProfile, rubbleSkins, vehicles } });
  const lan = process.argv.includes('--lan') || process.env.LAN === '1';
  const host = process.env.HOST || (lan ? '0.0.0.0' : '127.0.0.1');
  // The default starts at 3100, clear of the commonly taken 3000. An explicit PORT (e.g. a worktree's .env.local) is
  // honoured exactly: drifting upward would land on another agent's assigned port.
  const explicit = process.env.PORT !== undefined && process.env.PORT !== '';
  const firstPort = explicit ? Number(process.env.PORT) : 3100;
  let port = firstPort;
  arena.http.on('error', error => {
    if (error.code === 'EADDRINUSE' && !explicit && port < firstPort + 9) arena.http.listen(++port, host);
    else if (error.code === 'EADDRINUSE') { console.error(`Port ${port} is in use${explicit ? ' (set by PORT)' : ''}. Stop the server holding it, or choose another port; PORT=0 picks any free one.`); process.exit(1); }
    else { console.error(error); process.exit(1); }
  });
  // The bound port, not the requested one: PORT=0 asks the OS for any free port.
  arena.http.on('listening', () => {
    printListeningUrls(host, arena.http.address().port, arena.policy);
    // The bound port, so EDGE_LINK_PORT=0 still tells the edge where to connect.
    console.log(`Edge link on 127.0.0.1:${arena.edgeLink.port} (npm run edge -- --link 127.0.0.1:${arena.edgeLink.port})`);
  });
  arena.http.listen(port, host);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { await arena.close(); process.exit(0); });
}
