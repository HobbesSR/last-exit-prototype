// How the core's step grows with moving bodies (#1469): 0, 128, 256 and 512 extra bodies on live-size maps, in three
// conditions. `asleep`: scattered and left alone. `mixed`: the same sleepers plus two crates a lab spring keeps
// oscillating, so a moving prop's redraw is measured against a growing set of sleeping ones. `awake`: clustered at the first
// spawn, elastic and undamped, with no floor drag, so they never settle.
//
//   node tools/perf/body-ceiling.mjs [--sizes=12x6,24x12,36x18] [--counts=0,128,256,512] [--kinds=crate,loot]
//     [--conditions=asleep,mixed,awake] [--ticks=300] [--warmup=120] [--seed=4217] [--maps-cache=FILE] [--out=FILE]
//
// Each cell is one fresh match on the size's generated map with its ground loot cleared, so the extra bodies are the
// only loot or props with a body, and every actor stands still with its bot off. The timed span is `match.step()`, the
// whole core tick in WASM including its output decode, so a cell's cost over the size's zero-body cell is what the
// bodies add. The setup's body capacity is set to fit each cell, up to the core's hard guard of 2,048
// (also the live cap, 29.2 Bounds). The
// asleep cells first settle for `--warmup` ticks; every cell reports the share of its bodies awake over the measured
// ticks, and the mixed cells whether their mover stayed awake: the witness that the condition held. The awake share
// says nothing about how dense the contacts were. A cell fails if the match ends or a counted body goes missing.
// Results are in docs/42.85 (#1469).
import { EntityId } from '../../shared/enum-tables.ts';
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
const conditions = list('conditions', 'asleep,mixed,awake');
for (const condition of conditions) if (!['asleep', 'mixed', 'awake'].includes(condition)) throw new RangeError(`unknown --conditions entry ${condition}`);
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
    return crateSpec(prop, `bench-${i}`, at, rng() * Math.PI, { ...motion, ...elastic });
  });
}

function crateSpec(prop, id, at, angle, extra) {
  return { id, kind: 'prop', shape: { kind: 'box', hx: prop.hx, hy: prop.hy }, x: at.x, y: at.y, angle,
    mass: prop.mass, friction: prop.friction, linearDamping: prop.linearDamping, angularDamping: prop.angularDamping, ...extra };
}

/**
 * The mixed cells' movers: two crates 100 units apart, clear of the map and of `others`, which a lab spring with an 80-unit
 * rest length keeps oscillating in place. Undamped and touching nothing, they never settle.
 */
function movers(s, others, rng) {
  const prop = s.content.worldPhysics.prop, radius = Math.hypot(prop.hx, prop.hy);
  const clear = (x, y) => canOccupy(s.map, x, y, radius) && others.every(o => (o.x - x) ** 2 + (o.y - y) ** 2 >= (radius * 3) ** 2);
  for (let tries = 0; tries < 100_000; tries++) {
    const x = rng() * s.map.width, y = rng() * s.map.height;
    if (!clear(x, y) || !clear(x + 100, y) || !clear(x + 50, y)) continue;
    const still = { friction: 0, restitution: 1, linearDamping: 0, angularDamping: 0 };
    return [crateSpec(prop, 'mover-a', { x, y }, 0, still), crateSpec(prop, 'mover-b', { x: x + 100, y }, 0, still)];
  }
  throw new Error('no clear place for the movers');
}

/** The instrumented core's marks, in mark order (tests/bench-body-attribution.py). */
const STAGES = ['bots', 'beforeSolve', 'solve', 'resolve', 'apply', 'output', 'core'];
const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
const round = v => Math.round(v * 1000) / 1000;

async function cell(map, size, kind, count, condition) {
  const awake = condition === 'awake', moving = condition !== 'asleep';
  const s = await createGame(seed, { ...map, items: [] }, defaultContent());
  const match = (() => {
    for (const p of s.players) p.bot = false;
    const rng = random(seed ^ count ^ (awake ? 0x9e37 : 0) ^ (kind === 'loot' ? 0x51 : 0));
    const extra = bodies(s, kind, count, awake, rng);
    if (condition === 'mixed') extra.push(...movers(s, extra, rng));
    const { setup, ids } = matchSetup(s, extra);
    const drops = setup.combat.items.drops;
    drops.bodyCapacity = drops.optionalBodyCapacity = Math.max(drops.bodyCapacity, extra.length + s.players.length + (s.map.physicsProps?.length ?? 0));
    setup.wall = null; setup.state.exits = [];
    // Floor drag scales each body's own damping, so cells with movers zero it to keep them moving.
    if (moving) for (const { value: { params } } of setup.bodies) params.damping = params.damping.map(d => d === null ? null : 0);
    const core = new TickMatch(s, setup, ids);
    if (condition === 'mixed') core.labSpring(ids.propNumber.get('mover-a'), ids.propNumber.get('mover-b'), 80, 400, 0, 1e6);
    return { core, ids };
  })();
  const label = (pose) => pose.id.kind === EntityId.prop ? match.ids.propLabels[pose.id.id] : undefined;
  const step = () => { if (!match.core.step()) throw new Error(`${size} ${kind} ${condition} ${count}: the match ended`); };
  try {
    for (let t = 0; t < (awake ? 10 : warmup); t++) step();
    // An instrumented core (tests/bench-body-attribution.py) accumulates its stage marks here.
    const marks = globalThis.__bodyMarks;
    marks?.fill(0);
    const times = [];
    let awakeSum = 0, moverAwake = 0, samples = 0;
    for (let t = 0; t < ticks; t++) {
      const start = performance.now();
      step();
      times.push(performance.now() - start);
      if (t % 30 === 0) {
        const poses = match.core.snapshot().poses;
        const counted = poses.filter(p => label(p)?.startsWith('bench-'));
        if (counted.length !== count) throw new Error(`${size} ${kind} ${condition} ${count}: ${counted.length} counted bodies`);
        if (count) awakeSum += counted.filter(p => !p.value.sleeping).length / count;
        if (condition === 'mixed') moverAwake += poses.filter(p => label(p)?.startsWith('mover-') && !p.value.sleeping).length / 2;
        samples++;
      }
    }
    times.sort((a, b) => a - b);
    const mean = times.reduce((a, b) => a + b, 0) / times.length;
    return { size, kind, count, condition, ticks, actors: s.players.length,
      staticObstacles: s.map.obstacles.length, meanMs: round(mean), p50Ms: round(quantile(times, 0.5)), p95Ms: round(quantile(times, 0.95)),
      p99Ms: round(quantile(times, 0.99)), maxMs: round(times.at(-1)), awakeShare: count ? round(awakeSum / samples) : null,
      ...(condition === 'mixed' ? { moverAwakeShare: round(moverAwake / samples) } : {}),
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
  for (const size of sizes) for (const kind of kinds) for (const condition of conditions) for (const count of counts) {
    if (count === 0 && (condition === 'awake' || kind !== kinds[0])) continue;
    const row = await cell(maps[size], size, kind, count, condition);
    results.push(row);
    console.log(`${size} ${kind.padEnd(5)} ${row.condition.padEnd(6)} ${String(count).padStart(4)}: mean ${row.meanMs} p50 ${row.p50Ms} p95 ${row.p95Ms} p99 ${row.p99Ms} ms, awake ${row.awakeShare ?? '-'}`
      + (row.moverAwakeShare !== undefined ? `, mover awake ${row.moverAwakeShare}` : '')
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
