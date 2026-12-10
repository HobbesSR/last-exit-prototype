// Times region builders on cached sweep briefs, comparing two checkouts in alternated pairs (31, #1535).
// Usage: node tools/perf/brief-build-time.mjs --a=<checkout> --b=<checkout> [--types=rubble,park] [--maps=12]
//   [--pairs=3] [--cache=test-results/sweep-briefs]
//
// Capture the cache first (`sweep --capture-briefs`, 53.2). Each run is a child process that loads one
// checkout's builders (`map/engines.ts`), rebuilds the first `--maps` cached maps' briefs of each type
// in one thread, and reports wall and process CPU time, the machine's other load and a hash of every
// result. Runs alternate A, B, A, B… under the exclusive machine lock, and each pair's B/A ratio is
// the comparison. Equal hashes show both checkouts built the same regions.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { LOCK_ENV, acquireMachineLock, startContentionSample } from '../../tests/helpers/machine-lock.js';

const option = (name, fallback) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const here = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const cache = path.resolve(option('cache', path.join(here, 'test-results/sweep-briefs')));
const types = option('types', 'rubble,park,cover,depot,plant,ruins').split(',');
const maps = Number(option('maps', '12'));

if (process.argv.includes('--child')) {
  // One run: build, then print one JSON line.
  const root = path.resolve(option('root'));
  const { GAME_ENGINES } = await import(pathToFileURL(path.join(root, 'map/engines.ts')).href);
  const { contentHash } = await import(pathToFileURL(path.join(root, 'map/tools/sweep.mts')).href);
  const files = types.flatMap(type => {
    const dir = path.join(cache, 'regions', type);
    return fs.readdirSync(dir).flatMap(sub => fs.readdirSync(path.join(dir, sub)).map(f => path.join(dir, sub, f))).sort().slice(0, maps);
  });
  const records = files.flatMap(file => JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8')));
  const hash = createHash('sha256');
  const sample = startContentionSample();
  for (const { brief } of records) hash.update(contentHash(GAME_ENGINES.build(brief)));
  const { wallMs, selfCpuMs, otherBusyShare } = sample();
  console.log(JSON.stringify({ regions: records.length, wallMs: Math.round(wallMs), cpuMs: Math.round(selfCpuMs), otherBusyShare, hash: hash.digest('hex').slice(0, 16) }));
} else {
  const a = path.resolve(option('a')), b = path.resolve(option('b')), pairs = Number(option('pairs', '3'));
  const lock = await acquireMachineLock('bench');
  const run = root => {
    const out = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--child', `--root=${root}`, `--cache=${cache}`,
      `--types=${types.join(',')}`, `--maps=${maps}`], { encoding: 'utf8', env: { ...process.env, [LOCK_ENV]: 'exclusive', FORCE_COLOR: '0' } });
    if (out.status !== 0) throw new Error(`Run on ${root} failed:\n${out.stderr}`);
    return JSON.parse(out.stdout.trim().split('\n').at(-1));
  };
  const results = [];
  try {
    for (let i = 0; i < pairs; i++) {
      const ra = run(a), rb = run(b);
      results.push({ a: ra, b: rb, wall: +(rb.wallMs / ra.wallMs).toFixed(3), cpu: +(rb.cpuMs / ra.cpuMs).toFixed(3) });
      console.log(`pair ${i + 1}: A ${ra.wallMs} ms wall, ${ra.cpuMs} ms CPU, other ${ra.otherBusyShare} | B ${rb.wallMs} ms wall, ${rb.cpuMs} ms CPU, other ${rb.otherBusyShare} | B/A wall ${results.at(-1).wall}, CPU ${results.at(-1).cpu}`);
    }
  } finally { lock.release(); }
  const hashes = new Set(results.flatMap(r => [r.a.hash, r.b.hash]));
  console.log(JSON.stringify({ types, maps, regions: results[0]?.a.regions, sameResults: hashes.size === 1, pairs: results }));
}
