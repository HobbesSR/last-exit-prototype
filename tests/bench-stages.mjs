// Per-tick stage attribution (#637, 42.22): runs whole rooms as the server loop does, without sockets or a clock.
// Each tick is the loop body of server/room-service.js for every room in turn: the match advances (step, snapshot),
// the frame goes to a replay writer and the spectator history, and broadcast projects, encodes and serializes it for
// every session. The writer's gzip output is discarded. Between ticks, outside the measured interval, the loop waits
// for the writer to drain, as the 50 ms gap between live ticks lets it; a run whose recorder drops a frame fails. Every tick's sim.* and loop.* timers are kept, not only the profiler's window, so
// any tick over budget can be attributed. Sessions are viewers attached to bot seats: a bot keeps deciding, which a
// joined player would not, so this is the bot room's cost plus the views.
//
// --size=12x6 --content=<id> --seed --ticks --rooms --clients=<player views> --spectators --no-record
// --arena-9 uses the frozen 12x6 seed-9 arena; --loot-containers enables experimental containers on generated maps.
// --wire-key=none projects internal IDs; by default each room draws a key, as production does (#1164).
// --tile=CxR repeats the --size map on a CxR grid at the same density (tests/helpers/tile-map.js), for sizes the
// protocol does not serve. --out=<file.json> keeps the raw per-tick series.
// --heap-profile=<file.heapprofile> samples allocations over the measured ticks (inspector sampling heap profiler,
// collected objects included, so it counts what was allocated, not what survived) and prints the top allocating
// functions; --heap-interval=<bytes> sets the mean sampling interval (default 32768). Sampling slows every stage, so
// a profiled run's times are not comparable with an unprofiled run's.
import { readFile, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { Writable } from 'node:stream';
import { PerformanceObserver } from 'node:perf_hooks';
import v8 from 'node:v8';
import { Session } from 'node:inspector/promises';
import { fileURLToPath } from 'node:url';
import { HZ, DURATION } from '../shared/simulation.ts';
import * as profiler from '../shared/profiler.ts';
import { acquireMachineLock } from './helpers/machine-lock.js';
import { generateLiveMap, liveZoneSize, zoneSizeName, DEFAULT_LIVE_ZONE_SIZE, LIVE_ZONE_SIZES } from '../map/live.ts';
import { contentById, CONTENT_ID } from '../shared/simulation/content.ts';
import { prebuiltTiles } from '../shared/simulation/bot-routes.ts';
import { adoptPackedTiles } from '../shared/free-space.ts';
import { createMatch } from '../server/match.js';
import { botCommandDigest } from '../server/bot-recording.js';
import { framesOf } from '../shared/simulation/tick.ts';
import { randomWireIdKey } from '../server/wire-key.js';
import { remember, broadcast, viewEncoders } from '../server/room-views.js';
import { createReplayWriter } from '../server/replay-writer.js';
import { minimumReaderForMatch } from '../shared/recording.ts';
import { tileMap } from './helpers/tile-map.js';
import { cliArgs } from './helpers/args.js';
import { attachPortalGraph } from '../shared/navigation/portal-graph.ts';

const args = cliArgs();
const number = (key, fallback) => Number(args.get(key) ?? fallback);
const frozenArena = args.has('arena-9'), lootContainers = args.has('loot-containers');
const seed = number('seed', frozenArena ? 9 : 4217), ticks = number('ticks', DURATION), roomCount = number('rooms', 1);
const clients = number('clients', 1), spectators = number('spectators', 0), recording = !args.has('no-record');
const budget = 1000 / HZ;
const [zoneWidth, zoneHeight] = (args.get('size') ?? (frozenArena ? '12x6' : zoneSizeName(DEFAULT_LIVE_ZONE_SIZE))).split('x').map(Number);
const size = liveZoneSize({ zoneWidth, zoneHeight });
if (!size) { console.error(`--size must be one of ${LIVE_ZONE_SIZES.map(zoneSizeName).join(', ')}`); process.exit(2); }
const [columns, rows] = (args.get('tile') ?? '1x1').split('x').map(Number);
if (frozenArena && (seed !== 9 || zoneSizeName(size) !== '12x6' || roomCount !== 1 || columns !== 1 || rows !== 1 || lootContainers))
  throw new Error('--arena-9 requires one untiled 12x6 room, seed 9, without --loot-containers');
if (args.has('maps-cache') && (frozenArena || lootContainers))
  throw new Error('--maps-cache supports standard generated maps; remove it to use --arena-9 or --loot-containers');
const label = columns * rows > 1 ? `${zoneWidth * columns}x${zoneHeight * rows} (${zoneSizeName(size)} tiled ${columns}x${rows})` : zoneSizeName(size);
const baseContent = contentById(args.get('content') ?? CONTENT_ID);
// Reuse one production-worker map for sequential comparisons, as frame-hashes and room-startup do.
// Use a fresh cache after any generation/content change; the cache deliberately pins source geometry.
const cache = args.has('maps-cache') ? v8.deserialize(await readFile(args.get('maps-cache'))) : undefined;
if (cache && (cache.size !== zoneSizeName(size) || cache.content !== baseContent.id
  || seed < cache.seed || seed + roomCount > cache.seed + cache.maps.length)) throw new Error('map cache seed/size/content mismatch');
// A bare flag parses as '1', which would write a file of that name.
if (args.get('heap-profile') === '1') { console.error('--heap-profile needs a file: --heap-profile=<file.heapprofile>'); process.exit(2); }

const lock = await acquireMachineLock('bench');
const arena = frozenArena
  ? v8.deserialize(gunzipSync(await readFile(new URL('./fixtures/behavior-physics-1.v8.gz', import.meta.url)))).arenas[9]
  : undefined;
const discard = () => new Writable({ write(_chunk, _encoding, done) { done(); } });
const populationTicks = new Set([1, 10, 30, 60, 100, 200, 400, 600]);
function population(match) {
  const byKind = {}, awakeByKind = {};
  for (const { body, sleeping } of framesOf(match.diagnosticState).poses.values()) {
    byKind[body.kind] = (byKind[body.kind] ?? 0) + 1;
    if (!sleeping) awakeByKind[body.kind] = (awakeByKind[body.kind] ?? 0) + 1;
  }
  return { byKind, awakeByKind };
}
async function buildRoom(i) {
  const entry = cache ? structuredClone(cache.maps[seed + i - cache.seed]) : undefined;
  let map = arena ? structuredClone(arena.map) : entry?.map ?? generateLiveMap(seed + i, baseContent, size, undefined, { lootContainers });
  if (arena) attachPortalGraph(map, structuredClone(arena.graph));
  if (entry?.navigation) attachPortalGraph(map, entry.navigation);
  for (const packed of entry?.tiles ?? []) adoptPackedTiles(map, packed);
  let content = baseContent;
  if (columns * rows > 1) {
    map = tileMap(map, columns, rows);
    // The synthetic map holds more ground items than any served size; only its capacity check is widened.
    const capacity = baseContent.itemInstances.groundCapacity;
    if (map.items.length > capacity) content = { ...baseContent, itemInstances: { ...baseContent.itemInstances, groundCapacity: 2 ** Math.ceil(Math.log2(map.items.length)) } };
  }
  const built = performance.now();
  for (const packed of prebuiltTiles(map, content)) adoptPackedTiles(map, packed);
  const tilesMs = performance.now() - built;
  const match = await createMatch(seed + i, size, map, content, { wireKey: args.get('wire-key') === 'none' ? null : randomWireIdKey() });
  match.start();
  const openingFrame = match.frame();
  const room = { match, history: [], clients: new Set(), ...viewEncoders(), items: match.diagnosticState.items.length, obstacles: map.obstacles.length, tilesMs };
  const players = match.diagnosticState.players;
  for (let c = 0; c < clients; c++) room.clients.add({ playerId: players[c % players.length].id, deliver: () => true });
  for (let c = 0; c < spectators; c++) room.clients.add({ playerId: undefined, deliver: () => true });
  if (recording) {
    const header = {
      version: match.version, schema: match.recordingSchema, minSchema: minimumReaderForMatch(),
      contentId: match.contentId, id: `bench-${i}`, seed: seed + i, hz: HZ, createdAt: 0,
      map: match.payloadMap('recording'), setup: match.recordingSetup(), botPlannerVersion: match.botPlannerVersion,
    };
    room.writer = createReplayWriter({ header,
      output: discard(), publish: async () => {}, onError: error => { throw error; } });
    room.writer.append(openingFrame, [{ type: 'start' }]);
  }
  remember(room, openingFrame);
  room.populations = { 0: population(match) };
  return room;
}
const rooms = [];
for (let i = 0; i < roomCount; i++) rooms.push(await buildRoom(i));

const gc = [];
const observer = new PerformanceObserver(list => { for (const e of list.getEntries()) gc.push({ at: e.startTime, ms: e.duration, kind: e.detail?.kind ?? e.kind }); });
observer.observe({ entryTypes: ['gc'] });
// Started after the rooms are built, so map generation and setup stay out of the profile.
const heapProfile = args.get('heap-profile');
const inspector = heapProfile ? new Session() : undefined;
if (inspector) {
  inspector.connect();
  await inspector.post('HeapProfiler.startSampling', { samplingInterval: number('heap-interval', 32768),
    includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
}
profiler.enable(true);
const totals = [], starts = [], frames = [], memory = [], tickNumbers = [], drains = [];
let completed = 0;
const runStarted = performance.now(), cpuStarted = process.cpuUsage();
for (let tick = 0; tick < ticks; tick++) {
  const before = performance.now();
  for (const room of rooms) {
    if (room.match.phase !== 'live') continue;
    profiler.start('sim.advance');
    const state = room.match.advance();
    profiler.stop('sim.advance');
    if (room.writer) {
      profiler.start('loop.record');
      room.writer.append(state, room.match.spent(), botCommandDigest(room.match.botCommands()));
      profiler.stop('loop.record');
    }
    profiler.start('loop.remember'); remember(room, state); profiler.stop('loop.remember');
    profiler.start('loop.broadcast'); broadcast(room, state); profiler.stop('loop.broadcast');
  }
  const after = performance.now();
  starts.push(before); totals.push(after - before); frames.push(profiler.frame()); tickNumbers.push(rooms[0].match.tick);
  for (const room of rooms) {
    if (populationTicks.has(room.match.tick) && !Object.hasOwn(room.populations, room.match.tick))
      room.populations[room.match.tick] = population(room.match);
    if (room.writer?.failed) throw room.writer.failed;
  }
  completed = tick + 1;
  if (tick % 250 === 0) memory.push({ tick, heapMB: process.memoryUsage().heapUsed / 2 ** 20, rssMB: process.memoryUsage().rss / 2 ** 20 });
  // Unpaced, the loop would outrun compression and the writer would drop frames, which a 20 Hz server does not.
  // Drain between ticks, outside the measured interval, so every frame is recorded as it would be live.
  const drainStarted = performance.now();
  while (rooms.some(r => r.writer?.blocked && !r.writer.failed)) await new Promise(resolve => setTimeout(resolve, 1));
  drains.push(performance.now() - drainStarted);
  if (rooms.every(r => r.match.phase !== 'live')) break;
}
const heap = inspector ? (await inspector.post('HeapProfiler.stopSampling')).profile : undefined;
const cpu = process.cpuUsage(cpuStarted), wallMs = performance.now() - runStarted;
inspector?.disconnect();
await new Promise(resolve => setTimeout(resolve, 50));
observer.disconnect();
const historyBytes = rooms.map(r => v8.serialize(r.history).byteLength);
const stateBytes = rooms.map(r => v8.serialize(r.history.at(-1)).byteLength);
const droppedFrames = rooms.map(r => r.writer?.droppedFrames ?? 0);
const recordingFailure = rooms.find(r => r.writer?.failed)?.writer.failed;
for (const room of rooms) { room.writer?.abort(new Error('bench finished')); room.match.dispose(); }
if (recordingFailure) throw recordingFailure;
if (droppedFrames.some(Boolean)) { console.error(`recorder dropped frames (${droppedFrames.join('/')}): the run does not measure healthy recording`); process.exit(1); }

// Attribute: every tick's series, the top-level stages that partition it, and what no timer covers.
const names = [...new Set(frames.flatMap(f => Object.keys(f ?? {})))].sort();
const series = Object.fromEntries(names.map(name => [name, frames.map(f => f?.[name] ?? 0)]));
const TOP = ['sim.advance', 'loop.record', 'loop.remember', 'loop.broadcast'];
const untimed = totals.map((t, i) => t - TOP.reduce((sum, name) => sum + (series[name]?.[i] ?? 0), 0));
const stats = values => {
  const sorted = [...values].sort((a, b) => a - b), at = q => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return { mean: values.reduce((a, b) => a + b, 0) / (values.length || 1), p50: at(0.5), p99: at(0.99), max: sorted.at(-1) ?? 0 };
};
const tickStats = stats(totals);
const counted = name => name.startsWith('work.') || name.startsWith('calls.') || name.startsWith('loop.views');
const stages = Object.fromEntries([...names, 'untimed'].map(name => {
  const values = name === 'untimed' ? untimed : series[name];
  const s = stats(values);
  return [name, { ...s, share: counted(name) ? null : s.mean / tickStats.mean }];
}));
// Ticks over budget: the stages that took them there and any collection that overlapped them.
const gcIn = (i) => gc.filter(e => e.at < starts[i] + totals[i] && e.at + e.ms > starts[i]);
// Keep the whole advance because the core has no child stage timers here.
const leaves = names.filter(n => !counted(n) && n !== 'loop.broadcast');
const over = totals.flatMap((t, i) => t <= budget ? [] : [{
  index: i, tick: tickNumbers[i], ms: t,
  top: Object.fromEntries([...TOP, 'untimed'].map(n => [n, n === 'untimed' ? untimed[i] : series[n]?.[i] ?? 0])),
  largest: leaves.map(n => [n, series[n][i]]).sort((a, b) => b[1] - a[1]).slice(0, 4),
  rekeys: Object.fromEntries(names.filter(n => n.startsWith('work.rekey.') && series[n][i]).map(n => [n.slice(11), series[n][i]])),
  gcMs: gcIn(i).reduce((sum, e) => sum + e.ms, 0),
}]);
// Self bytes by allocating function, and by the nearest frame in this repository's own code (built-ins, node: and
// node_modules charged to their caller), summed over every call path. The bytes are sampled estimates.
let heapTop;
if (heap) {
  await writeFile(heapProfile, JSON.stringify(heap));
  const slashes = path => decodeURI(path.replace(/^file:\/\/\/?/, '')).replace(/\\/g, '/').toLowerCase();
  const root = slashes(fileURLToPath(new URL('..', import.meta.url)));
  const where = ({ functionName, url, lineNumber }) => {
    const file = slashes(url);
    const own = file.startsWith(root) && !file.includes('/node_modules/');
    return { own, key: `${functionName || '(anonymous)'} ${file.split('/').pop() || '(native)'}${file ? `:${lineNumber + 1}` : ''}` };
  };
  const byFunction = new Map(), byOwn = new Map();
  const add = (map, key, bytes) => map.set(key, (map.get(key) ?? 0) + bytes);
  const visit = (node, owner) => {
    const at = where(node.callFrame);
    if (at.own) owner = at.key;
    add(byFunction, at.key, node.selfSize);
    add(byOwn, owner, node.selfSize);
    for (const child of node.children) visit(child, owner);
  };
  visit(heap.head, '(outside the repository)');
  const total = [...byFunction.values()].reduce((a, b) => a + b, 0);
  const top = map => [...map].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([fn, bytes]) => ({ fn, MB: bytes / 2 ** 20, share: bytes / total }));
  heapTop = { totalMB: total / 2 ** 20, perTickKB: total / 1024 / (completed || 1), self: top(byFunction), own: top(byOwn) };
}
const contention = lock.contention();
lock.release();
const result = {
  meta: { seed, content: baseContent.id, size: label, frozenArena, lootContainers, rooms: roomCount, clients, spectators, recording, ticks: completed, node: process.version,
    items: rooms.map(r => r.items), obstacles: rooms.map(r => r.obstacles), tilesMs: rooms.map(r => r.tilesMs), populations: rooms.map(r => r.populations) },
  tick: { ...tickStats, over: over.length }, stages, over,
  run: { wallMs, cpuMs: (cpu.user + cpu.system) / 1000, userCpuMs: cpu.user / 1000, systemCpuMs: cpu.system / 1000, contention },
  recorder: { droppedFrames, drainMs: stats(drains) },
  gc: { count: gc.length, ms: gc.reduce((a, e) => a + e.ms, 0), max: Math.max(0, ...gc.map(e => e.ms)) },
  memory: { samples: memory, historyFrames: rooms.map(r => r.history.length), historyBytes, stateBytes },
  ...(heapTop && { heap: heapTop }),
};
if (args.has('out')) await writeFile(args.get('out'), JSON.stringify({ ...result, raw: { totals, series, untimed, gc } }));

const ms = v => v.toFixed(2).padStart(7);
console.log(`Stage attribution — seed ${seed}, ${baseContent.id}, ${label}, ${roomCount} room(s), ${clients} viewer(s), ${spectators} spectator(s), recording ${recording ? 'on' : 'off'}, ${completed} ticks`);
console.log(`run wall ${wallMs.toFixed(0)} ms, CPU ${result.run.cpuMs.toFixed(0)} ms (user ${result.run.userCpuMs.toFixed(0)} ms, sys ${result.run.systemCpuMs.toFixed(0)} ms)${contention.contended ? `, CONTENDED ${(contention.otherBusyShare * 100).toFixed(1)}%` : ''}`);
console.log(`items ${result.meta.items.join('/')}  obstacles ${result.meta.obstacles.join('/')}`);
console.log(`tick       mean ${ms(tickStats.mean)}  p99 ${ms(tickStats.p99)}  max ${ms(tickStats.max)}  over ${budget} ms: ${over.length}`);
for (const [name, s] of Object.entries(stages).sort((a, b) => b[1].mean - a[1].mean)) {
  console.log(`${name.padEnd(28)} mean ${ms(s.mean)}  p99 ${ms(s.p99)}  max ${ms(s.max)}${s.share === null ? '' : `  ${(s.share * 100).toFixed(1).padStart(5)}%`}`);
}
for (const o of over) console.log(`over: tick ${o.tick} ${o.ms.toFixed(1)} ms  gc ${o.gcMs.toFixed(1)}  ${o.largest.map(([n, v]) => `${n} ${v.toFixed(1)}`).join(', ')}  ${JSON.stringify(o.rekeys)}`);
console.log(`recorder dropped ${droppedFrames.join('/')} frames; drain between ticks mean ${result.recorder.drainMs.mean.toFixed(1)} ms, max ${result.recorder.drainMs.max.toFixed(1)} ms (unmeasured)`);
console.log(`gc ${gc.length} pauses, ${result.gc.ms.toFixed(0)} ms total, max ${result.gc.max.toFixed(1)} ms; history ${result.memory.historyFrames.join('/')} frames, ${historyBytes.map(b => (b / 2 ** 20).toFixed(1)).join('/')} MiB serialized; state ${stateBytes.map(b => (b / 1024).toFixed(0)).join('/')} KiB`);
if (heapTop) {
  console.log(`heap profile ${heapProfile}: ${heapTop.totalMB.toFixed(0)} MiB allocated over the run (sampled), ${heapTop.perTickKB.toFixed(0)} KiB per tick`);
  for (const [title, list] of [['by allocating function', heapTop.self], ['by nearest repository frame', heapTop.own]]) {
    console.log(`top ${title}:`);
    for (const t of list) console.log(`  ${t.MB.toFixed(1).padStart(8)} MiB ${(t.share * 100).toFixed(1).padStart(5)}%  ${t.fn}`);
  }
}
