// Recapture the frozen characterization fixture, `tests/fixtures/behavior-physics-1.v8.gz`, at a named checkpoint
// (tests/fixtures README, "Physics behavior baseline"). A recapture is a decision, never a way to make a refactor pass
// (docs/31 "The frozen fixture"): run it only in the PR that lands a decided change, with its continuity evidence.
// The stored arenas and portal graphs are carried forward, so generation never moves the traces. It prints the digests
// the README records. `--check` recomputes and compares without replacing the fixture.
// Usage: node tools/capture-physics-fixture.mjs --checkpoint=<name> [--refresh-arenas] [--check] [--navigation-cache=<dir>]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { deserialize, serialize } from 'node:v8';
import { gunzipSync, gzipSync } from 'node:zlib';
import { CONTENT, botTrace, scriptedTrace, seeds, traceArenas } from '../tests/characterization-physics-scenarios.js';
import { PHYSICS_VERSION } from '../shared/simulation.ts';
import { initCore } from '../shared/core.ts';
import { buildCore } from './build-core.mjs';
import { prepareTileRevisionNavigation } from './navigation/tile-revision-cache.mjs';

const FILE = 'tests/fixtures/behavior-physics-1.v8.gz';
const checkpoint = process.argv.find(a => a.startsWith('--checkpoint='))?.split('=')[1];
if (!checkpoint) throw new Error('Name the checkpoint: --checkpoint=<name>');
const cacheDir = process.argv.find(a => a.startsWith('--navigation-cache='))?.slice('--navigation-cache='.length);
if (cacheDir === '') throw new Error('Name a directory: --navigation-cache=<dir>');
buildCore(); // A stale core would freeze old rules (27.4).
if (cacheDir) mkdirSync(cacheDir, { recursive: true });
const cacheCore = cacheDir ? await initCore() : undefined;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function prepareFor(seed) {
  if (!cacheDir) return;
  return map => {
    const file = join(cacheDir, `${seed}-${map.width}x${map.height}.tiles`);
    const { pointer, release } = prepareTileRevisionNavigation(cacheCore, map, file);
    return { map, navigation: pointer, release };
  };
}

const previous = deserialize(gunzipSync(readFileSync(FILE)));
const arenas = process.argv.includes('--refresh-arenas') ? traceArenas() : previous.arenas;
const bots = {};
for (const seed of seeds) bots[seed] = await botTrace(seed, arenas[seed], undefined, prepareFor(seed));
const scripted = JSON.parse(JSON.stringify(await scriptedTrace(arenas[4217], undefined, prepareFor(4217))));
const fixture = { checkpoint, version: PHYSICS_VERSION, content: CONTENT, arenas, bots, scripted };

const gz = gzipSync(serialize(fixture));
console.log(`checkpoint ${checkpoint}, ${PHYSICS_VERSION}, ${CONTENT}`);
console.log(`arenas serialized SHA-256 ${sha(serialize(arenas))}`);
console.log(`scripted JSON SHA-256 ${sha(JSON.stringify(scripted))}`);
for (const seed of seeds) console.log(`seed ${seed}: ${bots[seed].at(-1).tick} ticks`);
if (process.argv.includes('--check')) {
  const same = JSON.stringify({ bots: previous.bots, scripted: previous.scripted }) === JSON.stringify({ bots, scripted });
  console.log(same ? 'the stored traces match' : 'the stored traces differ');
  process.exitCode = same ? 0 : 1;
} else {
  writeFileSync(FILE, gz);
  console.log(`gzip SHA-256 ${sha(gz)}`);
}
