// How the core's step grows with moving bodies (#1469): 0, 128, 256 and 512 extra bodies on live-size maps, asleep
// (scattered, left alone) and awake (clustered at the first spawn, elastic and undamped, with no floor drag, so they
// never settle).
//
//   node tools/perf/body-ceiling.mjs [--sizes=12x6,24x12,36x18] [--counts=0,128,256,512] [--kinds=crate,loot]
//     [--ticks=300] [--warmup=120] [--seed=4217] [--maps-cache=FILE] [--out=FILE]
//
// Each cell is one fresh match on the size's generated map with its ground loot cleared, so the extra bodies are the
// only loot or props with a body, and every actor stands still with its bot off. The timed span is `match.step()`, the
// whole core tick in WASM including its output decode, so a cell's cost over the size's zero-body cell is what the
// bodies add. The setup's body capacity is raised to fit each cell; the live capacity stays 128 (29.2 Bounds). The
// asleep cells first settle for `--warmup` ticks; every cell reports the share of its bodies awake over the measured
// ticks, which is the witness that the condition held. Results are in docs/42.x (#1469).
import { readFile, writeFile } from 'node:fs/promises';
import { serialize, deserialize } from 'node:v8';
import { createMapGenerator } from '../../server/map-generator.js';
import { unpackMap } from '../../server/map-pack.js';
import { liveZoneSize } from '../../map/live.ts';
import { acquireMachineLock } from '../../tests/helpers/machine-lock.js';
import { cliArgs } from '../../tests/helpers/args.js';
import { createGame, disposePhysics } from '../../shared/simulation.ts';
import { defaultContent } from '../../shared/simulation/content.ts';
import { matchSetup, TickMatch } from '../../shared/simulation/tick-match.ts';
import { templatesOf } from '../../shared/simulation/body-templates.ts';
import { canOccupy } from '../../shared/movement.ts';

const args = cliArgs();
const list = (key, fallback) => (args.get(key) ?? fallback).split(',').filter(Boolean);
const sizes = list('sizes', '12x6,24x12,36x18');
const counts = list('counts', '0,128,256,512').map(Number);
const kinds = list('kinds', 'crate,loot');
const ticks = Number(args.get('ticks') ?? 300), warmup = Number(args.get('warmup') ?? 120);
const seed = Number(args.get('seed') ?? 4217);
for (const kind of kinds) if (kind !== 'crate' && kind !== 'loot') throw new RangeError(`unknown --kinds entry ${kind}`);
if (!counts.every(n => Number.isSafeInteger(n) && n >= 0)) throw new RangeError('--counts must be non-negative integers');

/** A seeded uniform draw in [0, 1): mulberry32, so every run places the same bodies. */
function random(start) {
  let a = start >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `count` clear points at least `gap` apart: anywhere on the map, or growing outward from `around`. */
function points(map, count, radius, gap, rng, around) {
  const found = [];
  const clear = (x, y) => canOccupy(map, x, y, radius) && found.every(p => (p.x - x) ** 2 + (p.y - y) ** 2 >= gap * gap);
  let reach = gap * 2, misses = 0;
  while (found.length < count) {
    const x = around ? around.x + (rng() * 2 - 1) * reach : rng() * map.width;
    const y = around ? around.y + (rng() * 2 - 1) * reach : rng() * map.height;
    if (clear(x, y)) { found.push({ x, y }); misses = 0; continue; }
    if (++misses > 200) { reach *= 1.25; misses = 0; }
    if (reach > Math.max(map.width, map.height) * 4) throw new Error(`only ${found.length} of ${count} clear points`);
  }
  return found;
}

function bodies(s, kind, count, awake, rng) {
  const prop = s.content.worldPhysics.prop, loot = templatesOf(s).loot;
  const radius = kind === 'crate' ? Math.hypot(prop.hx, prop.hy) : loot.shape.radius;
  const spawn = s.map.spawns[0];
  return points(s.map, count, radius, radius * 2 + 4, rng, awake ? spawn : undefined).map((at, i) => {
    const heading = rng() * Math.PI * 2, speed = awake ? 150 + rng() * 150 : 0;
    const motion = { vx: Math.cos(heading) * speed, vy: Math.sin(heading) * speed };
    const elastic = awake ? { friction: 0, restitution: 1, linearDamping: 0, angularDamping: 0 } : {};
    if (kind === 'loot') return { ...loot, id: `bench-${i}`, x: at.x, y: at.y, ...motion, ...elastic };
    return { id: `bench-${i}`, kind: 'prop', shape: { kind: 'box', hx: prop.hx, hy: prop.hy }, x: at.x, y: at.y, angle: rng() * Math.PI,
      mass: prop.mass, friction: prop.friction, linearDamping: prop.linearDamping, angularDamping: prop.angularDamping, ...motion, ...elastic };
  });
}

/** The instrumented core's marks, in mark order (tests/bench-body-attribution.py). */
const STAGES = ['bots', 'beforeSolve', 'solve', 'resolve', 'apply', 'output', 'core'];
const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
const round = v => Math.round(v * 1000) / 1000;

async function cell(map, size, kind, count, awake) {
  const s = await createGame(seed, { ...map, items: [] }, defaultContent());
  const match = (() => {
    for (const p of s.players) p.bot = false;
    const extra = bodies(s, kind, count, awake, random(seed ^ count ^ (awake ? 0x9e37 : 0) ^ (kind === 'loot' ? 0x51 : 0)));
    const { setup, ids } = matchSetup(s, extra);
    const drops = setup.tuning.items.drops;
    drops.bodyCapacity = drops.optionalBodyCapacity = Math.max(drops.bodyCapacity, count + s.players.length + (s.map.physicsProps?.length ?? 0));
    setup.hazardWall = null; setup.state.extraction = null;
    // Floor drag scales each class's base damping, so awake cells zero the bases to keep their bodies moving.
    if (awake) setup.floorBases = { loot: [0, 0], prop: [0, 0] };
    return { core: new TickMatch(s, setup, ids), ids };
  })();
  const isBench = (pose) => pose.body.kind === 'prop' && match.ids.propLabels[pose.body.id]?.startsWith('bench-');
  try {
    for (let t = 0; t < (awake ? 10 : warmup); t++) match.core.step();
    // An instrumented core (tests/bench-body-attribution.py) accumulates its stage marks here.
    const marks = globalThis.__bodyMarks;
    marks?.fill(0);
    const times = [];
    let awakeSum = 0, samples = 0;
    for (let t = 0; t < ticks; t++) {
      const start = performance.now();
      match.core.step();
      times.push(performance.now() - start);
      if (count && t % 30 === 0) {
        const poses = match.core.snapshot().poses.filter(isBench);
        awakeSum += poses.filter(p => !p.sleeping).length / poses.length; samples++;
      }
    }
    times.sort((a, b) => a - b);
    const mean = times.reduce((a, b) => a + b, 0) / times.length;
    return { size, kind, count, condition: awake ? 'awake' : 'asleep', ticks, actors: s.players.length,
      staticObstacles: s.map.obstacles.length, meanMs: round(mean), p50Ms: round(quantile(times, 0.5)), p95Ms: round(quantile(times, 0.95)),
      p99Ms: round(quantile(times, 0.99)), maxMs: round(times.at(-1)), awakeShare: samples ? round(awakeSum / samples) : null,
      ...(marks ? { stagesMs: Object.fromEntries(STAGES.map((name, i) => [name, round(marks[i] / ticks)])) } : {}) };
  } finally { match.core.dispose(); disposePhysics(s); }
}

async function mapsFor() {
  const content = defaultContent().id;
  if (args.has('maps-cache')) {
    try {
      const bundle = deserialize(await readFile(args.get('maps-cache')));
      if (bundle.seed === seed && bundle.content === content && sizes.every(size => bundle.maps[size])) return bundle.maps;
      throw new Error('map cache seed/sizes/content mismatch; use a fresh cache path after code/content changes');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const generator = createMapGenerator(), maps = {};
  try {
    for (const size of sizes) {
      const [zoneWidth, zoneHeight] = size.split('x').map(Number);
      const zone = liveZoneSize({ zoneWidth, zoneHeight });
      if (!zone) throw new RangeError(`unsupported size ${size}`);
      maps[size] = unpackMap(await generator.generate(seed, zone));
    }
  } finally { await generator.close(); }
  if (args.has('maps-cache')) await writeFile(args.get('maps-cache'), serialize({ seed, content, maps }));
  return maps;
}

const maps = await mapsFor();
const lock = await acquireMachineLock('bench');
const results = [];
try {
  for (const size of sizes) for (const kind of kinds) for (const awake of [false, true]) for (const count of counts) {
    if (count === 0 && (awake || kind !== kinds[0])) continue;
    const row = await cell(maps[size], size, kind, count, awake);
    results.push(row);
    console.log(`${size} ${kind.padEnd(5)} ${row.condition.padEnd(6)} ${String(count).padStart(4)}: mean ${row.meanMs} p50 ${row.p50Ms} p95 ${row.p95Ms} p99 ${row.p99Ms} ms, awake ${row.awakeShare ?? '-'}`
      + (row.stagesMs ? `
    stages ${JSON.stringify(row.stagesMs)}` : ''));
  }
} finally {
  const contention = lock.contention();
  lock.release();
  const report = { seed, ticks, warmup, node: process.version, contention, results };
  console.log(`contention: other busy ${contention.otherBusyShare}${contention.contended ? ' (contended)' : ''}`);
  if (args.has('out')) await writeFile(args.get('out'), JSON.stringify(report, null, 2));
}
