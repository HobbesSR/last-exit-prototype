// #1552: measure a disk-backed reuse candidate without changing the runtime tile builder.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deserialize, serialize } from 'node:v8';
import { DEFAULT_LIVE_ZONE_SIZE, generateLiveMap, liveZoneSize, zoneSizeName } from '../../map/live.ts';
import { initCore } from '../../shared/core.ts';
import { discoveryGrid } from '../../shared/discovery.ts';
import { adoptPackedTiles, freeSpaceTileReader, packTiles, tileReach } from '../../shared/free-space.ts';
import { gateShape } from '../../shared/gate-index.ts';
import { freeTilesFor } from '../../shared/navigation/knowledge.ts';
import { attachPortalGraph, portalGraphOf } from '../../shared/navigation/portal-graph.ts';
import { uploadRuntimeNavigation } from '../../shared/navigation/runtime-map.ts';
import { packRuntimeNavigation, runtimePortalGraphSections } from '../../shared/navigation/runtime-map-write.ts';
import { playableAreaOf } from '../../shared/playable-area.ts';
import { outline, shapeOf } from '../../shared/shape.ts';
import { defaultActorSizes, defaultContent } from '../../shared/simulation/content.ts';
import { acquireMachineLock } from '../../tests/helpers/machine-lock.js';

const roles = ['gladiator', 'contestant'];
// The probe reuses the worker format (gate IDs), then packs compact runtime navigation v2 (slots).
const versions = ['tile-input-key-2', 'free-space-tile-1', 'worker-tiles-1', 'runtime-navigation-2'];
const obstacleBucket = 192;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function bucketKeys(x, y, right, bottom) {
  const keys = [];
  for (let bx = Math.floor(x / obstacleBucket); bx <= Math.floor(right / obstacleBucket); bx++) {
    for (let by = Math.floor(y / obstacleBucket); by <= Math.floor(bottom / obstacleBucket); by++) {
      keys.push(`${bx},${by}`);
    }
  }
  return keys;
}

function cellBoxes(map) {
  const { size, cols, rows } = discoveryGrid(map);
  return Array.from({ length: cols * rows }, (_, cell) => {
    const x = (cell % cols) * size, y = Math.floor(cell / cols) * size;
    return { x, y, w: Math.min(size, map.width - x), h: Math.min(size, map.height - y) };
  });
}

function inputKeys(map) {
  // Select the builder's whole obstacle candidates from intersecting buckets. Hash geometry,
  // since array indices can shift across revisions.
  const buckets = new Map();
  const shapes = map.obstacles.map(shapeOf);
  for (const [index, shape] of shapes.entries()) {
    const points = outline(shape), xs = points.map(p => p.x), ys = points.map(p => p.y);
    const pad = shape.kind === 'circle' ? shape.r : 0;
    const keys = bucketKeys(Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad);
    for (const key of keys) {
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(index);
    }
  }
  const shapeKeys = shapes.map(shape => sha256(JSON.stringify(shape)));
  const area = playableAreaOf(map);
  const doors = map.gates.map(gate => ({ id: gate.id, ...gateShape(gate) }))
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const boxes = cellBoxes(map);
  return roles.map(role => {
    const clearance = defaultActorSizes()[role].clearance, reach = tileReach(clearance), widen = clearance + 0.2;
    const zones = doors.map(({ id, x, y, w, h }) => ({ id, x: x - widen, y: y - widen, w: w + 2 * widen, h: h + 2 * widen }));
    return boxes.map(box => {
      const x = box.x - reach, y = box.y - reach, w = box.w + 2 * reach, h = box.h + 2 * reach;
      const obstacles = new Set();
      for (const key of bucketKeys(x, y, x + w, y + h)) {
        for (const index of buckets.get(key) ?? []) obstacles.add(index);
      }
      const size = area.cellSize;
      // Keep ordered runs after the same window clipping as openGround. The deterministic
      // overlap and vertical extent in the builder follow from these rows and the map extent.
      const ground = [];
      for (const row of area.rows) {
        if ((row.y + 1) * size < y || row.y * size > y + h) continue;
        const runs = row.runs.map(([from, to]) => [Math.max(from * size, x - size),
          Math.min(to * size, x + w + size, map.width)]).filter(([left, right]) => right > left);
        if (runs.length) ground.push([row.y, runs]);
      }
      const gates = zones.filter(d => d.x <= box.x + box.w && box.x <= d.x + d.w &&
        d.y <= box.y + box.h && box.y <= d.y + d.h);
      // The builder canonicalizes rings before triangulation. Preserve duplicate shapes while
      // keeping equivalent obstacle orderings from invalidating the key.
      const obstacleKeys = Array.from(obstacles, index => shapeKeys[index]).sort();
      return sha256(JSON.stringify([versions, box, map.width, map.height, clearance, size, ground, obstacleKeys, gates]));
    });
  });
}

function editNearDoor(map) {
  const slot = map.gates.findIndex(gate => gate.w && gate.h && gate.x > map.width / 4 &&
    gate.x < map.width * 3 / 4 && gate.y > map.height / 4 && gate.y < map.height * 3 / 4);
  assert.ok(slot >= 0, 'sample needs an interior door');
  const gate = map.gates[slot];
  const axis = gate.w < gate.h ? 'w' : 'h';
  const gates = map.gates.map((item, index) => index === slot ? { ...item, id: `${item.id}-1552`, [axis]: item[axis] + 8 } : item);
  // A local blocker edit in the same patch. Keep slot order, world extent and playable area.
  const obstacle = { x: gate.x + 32, y: gate.y + 32, w: 24, h: 24 };
  return { revised: { ...map, gates, obstacles: [...map.obstacles, obstacle] },
    edit: { slot, before: gate, after: gates[slot], obstacle } };
}

function measure(phases, name, fn) {
  const started = performance.now(), cpu = process.cpuUsage();
  const result = fn();
  const { user, system } = process.cpuUsage(cpu);
  phases[name] = { wall: performance.now() - started, cpu: (user + system) / 1000 };
  return result;
}

function saveRevision(map, file) {
  const phases = {};
  const keys = measure(phases, 'keys', () => inputKeys(map));
  const layers = roles.map(role => freeTilesFor(map, defaultActorSizes()[role], false));
  const bytes = measure(phases, 'packWrite', () => {
    const packed = layers.map(({ tiles, clearance, size, cols }) => packTiles(tiles, clearance, size, cols));
    const bytes = serialize({ keys, packed });
    writeFileSync(file, bytes);
    return bytes.byteLength;
  });
  return { phases, bytes, layers };
}

function prepare(map, core, file) {
  const phases = {};
  const hits = roles.map(() => 0);
  const result = measure(phases, 'total', () => {
    const keys = file ? measure(phases, 'keys', () => inputKeys(map)) : undefined;
    const cache = file ? measure(phases, 'read', () => deserialize(readFileSync(file))) : undefined;
    const layers = measure(phases, 'tiles', () => {
      if (!cache) return roles.map(role => freeTilesFor(map, defaultActorSizes()[role], false));
      const carrier = { ...map, obstacles: [], gates: [] };
      for (const packed of cache.packed) adoptPackedTiles(carrier, packed);
      const { size, cols } = discoveryGrid(map), boxes = cellBoxes(map);
      return roles.map((role, layer) => {
        const clearance = defaultActorSizes()[role].clearance;
        const read = freeSpaceTileReader(map, clearance, false);
        const restore = freeSpaceTileReader(carrier, clearance, false);
        const tiles = boxes.map((box, cell) => {
          if (keys[layer][cell] !== cache.keys[layer][cell]) return read(box);
          const tile = restore(box);
          assert.equal(tile.points.buffer, cache.packed[layer].floats.buffer, 'cache hit must use stored bytes');
          hits[layer]++;
          return tile;
        });
        return { clearance, size, cols, tiles };
      });
    });
    const bytes = measure(phases, 'runtimePack', () => layers.map((layer, index) =>
      packRuntimeNavigation(map, [layer], { compact: true, includeGraph: index === 0 })));
    measure(phases, 'upload', () => {
      const handle = uploadRuntimeNavigation(core, map, defaultActorSizes(), bytes[0], () => bytes[1], primary => {
        const graph = runtimePortalGraphSections(primary);
        graph?.map(section => Buffer.from(section.buffer, section.byteOffset, section.byteLength).toString('base64'));
      });
      handle.release();
    });
    return { layers, bytes };
  });
  return { phases, hits, ...result };
}

function summarize(baseline, reuse, oldLayers) {
  return roles.map((role, i) => {
    const { clearance, tiles } = baseline.layers[i];
    let unchanged = 0;
    for (const [cell, tile] of tiles.entries()) {
      // Compare the whole tile, including typed data, locators and door IDs.
      if (serialize(tile).equals(serialize(oldLayers[i].tiles[cell]))) unchanged++;
    }
    assert.ok(unchanged < tiles.length, `${role}: edit must change at least one tile`);
    assert.ok(unchanged >= reuse.hits[i], `${role}: key hits exceed unchanged tiles`);
    return { role, clearance, tiles: tiles.length, unchanged, hits: reuse.hits[i],
      packageBytes: baseline.bytes[i].byteLength, sha256: sha256(baseline.bytes[i]) };
  });
}

const [seedArg = '1', sizeArg = zoneSizeName(DEFAULT_LIVE_ZONE_SIZE), roundsArg = '5'] = process.argv.slice(2);
const [zoneWidth, zoneHeight] = sizeArg.split('x').map(Number);
const size = liveZoneSize({ zoneWidth, zoneHeight }), seed = Number(seedArg), rounds = Number(roundsArg);
assert.ok(size && Number.isSafeInteger(seed) && seed > 0 && Number.isSafeInteger(rounds) && rounds > 0 && globalThis.gc,
  'usage: node --expose-gc tools/navigation/tile-revision-timing.mjs [seed] [live-size] [rounds]');

const lock = await acquireMachineLock('bench');
const directory = mkdtempSync(path.join(os.tmpdir(), 'last-exit-tile-revision-'));
const file = path.join(directory, 'tiles');
try {
  const core = await initCore(), content = defaultContent();
  const original = generateLiveMap(seed, content, size);
  const graph = portalGraphOf(original);
  assert.ok(graph, 'sample needs a portal graph');
  const { revised, edit } = editNearDoor(original);
  const mapWithGraph = (obstacles = revised.obstacles) => {
    const map = { ...revised, obstacles };
    attachPortalGraph(map, graph);
    return map;
  };
  const saved = saveRevision(original, file), samples = [];
  let layers, reference;
  for (let round = 0; round <= rounds; round++) {
    const result = {};
    for (const method of round % 2 ? ['reuse', 'rebuild'] : ['rebuild', 'reuse']) {
      globalThis.gc();
      result[method] = prepare(mapWithGraph(), core, method === 'reuse' ? file : undefined);
    }
    assert.deepEqual(result.reuse.bytes, result.rebuild.bytes, 'both compact packages must match exactly');
    layers ??= summarize(result.rebuild, result.reuse, saved.layers);
    reference ??= result.rebuild.bytes;
    if (round) samples.push({ order: Object.keys(result), rebuild: result.rebuild.phases, reuse: result.reuse.phases });
  }
  const contention = lock.contention();
  // Check a full reversal outside the timings so it cannot affect the alternated pairs.
  const reversed = [...revised.obstacles].reverse();
  const reorderedRebuild = prepare(mapWithGraph(reversed), core);
  const reorderedReuse = prepare(mapWithGraph(reversed), core, file);
  assert.deepEqual(reorderedRebuild.bytes, reference, 'reversing obstacles must preserve rebuilt bytes');
  assert.deepEqual(reorderedReuse.bytes, reference, 'reversing obstacles must preserve cached bytes');
  assert.deepEqual(reorderedReuse.hits, layers.map(({ hits }) => hits), 'reversing obstacles must preserve reuse counts');
  const obstacleOrderCheck = { obstacles: reversed.length, hits: reorderedReuse.hits, packagesIdentical: true };
  const { phases: seedCache, bytes: cacheBytes } = saved;
  console.log(JSON.stringify({ seed, size: sizeArg, content: content.id, node: process.version, cpu: os.cpus()[0].model,
    contention, edit, seedCache, cacheBytes, layers, packagesIdentical: true, samples, obstacleOrderCheck }, null, 2));
} finally {
  lock.release();
  rmSync(file, { force: true });
  rmdirSync(directory);
}
