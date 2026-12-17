import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deserialize, serialize } from 'node:v8';
import { initCore } from '../../shared/core.ts';
import { freeTilesFor } from '../../shared/navigation/knowledge.ts';
import { defaultActorSizes } from '../../shared/simulation/content.ts';
import { attachPortalGraph } from '../../shared/navigation/portal-graph.ts';
import { uploadRuntimeNavigation } from '../../shared/navigation/runtime-map.ts';
import { runtimePortalGraphSections } from '../../shared/navigation/runtime-map-write.ts';
import { playableAreaOf } from '../../shared/playable-area.ts';
import { acquireMachineLock } from '../../tests/helpers/machine-lock.js';
import { buildTileRevision, decodeTileRevision, packTileRevisionNavigation, readTileRevision, tileRoles, writeTileRevision } from './tile-revision-cache.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function measure(phases, name, fn) {
  const start = performance.now(), cpu = process.cpuUsage();
  const result = fn();
  const { user, system } = process.cpuUsage(cpu);
  phases[name] = { wall: performance.now() - start, cpu: (user + system) / 1000 };
  return result;
}

function readUncached(file, bytes, digest) {
  const script = fileURLToPath(new URL('./read-uncached.ps1', import.meta.url));
  const result = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-File', script, file], { encoding: 'utf8' }));
  assert.equal(result.bytes, bytes);
  assert.equal(result.sha256, digest);
  return result.wall;
}

function prepare({ map, graph }, core, { oldFile, newFile, changes } = {}) {
  map = { ...map, ...changes };
  attachPortalGraph(map, graph);
  const phases = {};
  const result = measure(phases, 'total', () => {
    const saved = oldFile && measure(phases, 'fileRead', () => readTileRevision(oldFile));
    const previous = oldFile && measure(phases, 'decode', () => decodeTileRevision(saved));
    const revision = (oldFile || newFile) && measure(phases, 'tilesAndKeys', () => buildTileRevision(map, previous));
    const layers = revision ? revision.map(entry => entry.layer)
      : measure(phases, 'tiles', () => tileRoles.map(role => freeTilesFor(map, defaultActorSizes()[role], false)));
    const bytes = measure(phases, 'runtimePack', () => packTileRevisionNavigation(map, layers));
    measure(phases, 'upload', () => {
      uploadRuntimeNavigation(core, map, defaultActorSizes(), bytes[0], () => bytes[1], primary => {
        runtimePortalGraphSections(primary)?.map(section => Buffer.from(section.buffer, section.byteOffset, section.byteLength).toString('base64'));
      }).release();
    });
    const updatedBytes = newFile && measure(phases, 'packWrite', () => writeTileRevision(newFile, revision));
    return { bytes, layers, updatedBytes, hits: revision ? revision.map(entry => entry.hits) : [0, 0] };
  });
  return { phases, ...result };
}

function checkEdits(current, core, oldFile, reference, hits) {
  const { map } = current;
  const obstacles = [...map.obstacles].reverse();
  const reordered = prepare(current, core, { oldFile, changes: { obstacles } });
  assert.deepEqual(reordered.hits, hits);
  assert.deepEqual(reordered.bytes, reference);
  assert.deepEqual(prepare(current, core, { changes: { obstacles } }).bytes, reference);

  const gates = [...map.gates].reverse();
  assert.deepEqual(prepare(current, core, { oldFile, changes: { gates } }).bytes,
    prepare(current, core, { changes: { gates } }).bytes, 'door IDs must resolve to current slots');

  // Cut a small interior patch, using the current cache to isolate ground invalidation.
  const area = playableAreaOf(map);
  const col = Math.floor(map.width / (2 * area.cellSize)), row = Math.floor(map.height / (2 * area.cellSize));
  const rows = area.rows.map(({ y, runs }) => {
    if (y < row - 4 || y >= row + 4) return { y, runs };
    return { y, runs: runs.flatMap(([from, to]) => {
      if (to <= col - 4 || from >= col + 4) return [[from, to]];
      return [[from, col - 4], [col + 4, to]].filter(([left, right]) => left < right);
    }) };
  });
  const changes = { playableArea: { ...area, rows } };
  const changed = prepare(current, core, { oldFile, changes });
  const rebuilt = prepare(current, core, { changes });
  assert.deepEqual(changed.bytes, rebuilt.bytes);
  assert.ok(changed.hits.every((count, i) => count < rebuilt.layers[i].tiles.length));
  for (const [i, bytes] of changed.bytes.entries()) assert.notEqual(sha256(bytes), sha256(reference[i]), 'ground edit must change both packages');
  return { obstacleOrder: true, reversedGateSlots: true, playableGround: true };
}

function run(core, inputs, rounds, directory, cold) {
  const revisions = inputs.map(file => deserialize(readFileSync(file)));
  const { seed, size } = revisions[0];
  assert.ok(revisions.every(({ seed: s, size: z, graph }) => s === seed && z === size && graph),
    'all revisions need one seed and size and their own portal graphs');
  let oldFile, newFile = path.join(directory, 'first');
  const transitions = [];
  for (const [i, current] of revisions.entries()) {
    const previous = revisions[i - 1], samples = [];
    const priorBytes = oldFile && readFileSync(oldFile);
    const priorHash = priorBytes && sha256(priorBytes);
    let reference, layers, updatedBytes;
    for (let round = 0; round <= rounds; round++) {
      const order = round % 2 ? ['reuse', 'rebuild'] : ['rebuild', 'reuse'];
      const result = {};
      const coldRead = cold && priorBytes && round ? readUncached(oldFile, priorBytes.byteLength, priorHash) : undefined;
      for (const method of order) {
        globalThis.gc();
        result[method] = prepare(current, core, method === 'reuse' ? { oldFile, newFile } : {});
      }
      assert.deepEqual(result.reuse.bytes, result.rebuild.bytes, 'both compact packages must match exactly');
      reference ??= result.rebuild.bytes;
      layers ??= result.rebuild.layers.map(({ clearance, tiles }, layer) => ({
        role: tileRoles[layer], clearance, tiles: tiles.length, hits: result.reuse.hits[layer],
        packageBytes: reference[layer].byteLength, sha256: sha256(reference[layer]),
      }));
      assert.deepEqual(result.reuse.hits, layers.map(layer => layer.hits));
      updatedBytes = result.reuse.updatedBytes;
      if (round) samples.push({ order, coldRead, rebuild: result.rebuild.phases, reuse: result.reuse.phases });
    }
    const checks = i ? checkEdits(current, core, newFile, reference, layers.map(layer => layer.tiles)) : undefined;
    const oldSlots = new Map(previous?.map.gates.map(({ id }, slot) => [id, slot]));
    const shiftedGateSlots = current.map.gates.filter(({ id }, slot) => oldSlots.has(id) && oldSlots.get(id) !== slot).length;
    const groundChanged = previous && !serialize(playableAreaOf(current.map)).equals(serialize(playableAreaOf(previous.map)));
    transitions.push({ layers, updatedBytes, groundChanged, shiftedGateSlots, checks, packagesIdentical: true, samples });
    [oldFile, newFile] = [newFile, oldFile ?? path.join(directory, 'second')];
  }
  return { seed, size, revisions: revisions.map(({ revision, content, map }) => ({
    revision, content, obstacles: map.obstacles.length, gates: map.gates.length, width: map.width, height: map.height,
  })), transitions };
}

const [count, ...inputs] = process.argv.slice(2), rounds = Number(count);
const cold = inputs[0] === '--cold';
if (cold) inputs.shift();
assert.ok(Number.isSafeInteger(rounds) && rounds > 0 && inputs.length >= 2 && globalThis.gc,
  'usage: node --expose-gc tools/navigation/tile-content-timing.mjs <rounds> [--cold] <map.v8> <map.v8> [...]');
const lock = await acquireMachineLock('bench');
const directory = mkdtempSync(path.join(os.tmpdir(), 'last-exit-content-tiles-'));
try {
  const result = run(await initCore(), inputs, rounds, directory, cold);
  console.log(JSON.stringify({ ...result, node: process.version, cpu: os.cpus()[0].model, contention: lock.contention(),
    coldReadMethod: cold ? 'Windows FILE_FLAG_NO_BUFFERING' : undefined }, null, 2));
} finally {
  lock.release();
  rmSync(directory, { recursive: true, force: true });
}
