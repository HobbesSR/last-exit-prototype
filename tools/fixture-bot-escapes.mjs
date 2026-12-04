// Continuity for a bot-behaviour recapture of the frozen fixture (31): in each stored bot match, which exits contestants
// escaped through and when, how many escaped or were eliminated, and how the match ended.
// With --seeds=<a>-<b>, it runs the same bot match on freshly generated live maps for those seeds instead, a wider sample
// for judging a bot change (about 25 s a seed); run it before and after the change, rebuilding the core each time.
// Usage: node tools/fixture-bot-escapes.mjs [--seeds=1-16]
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { deserialize } from 'node:v8';
import { pathToFileURL } from 'node:url';
const repo = process.cwd();
const { arenaFor, botTrace } = await import(pathToFileURL(`${repo}/tests/characterization-physics-scenarios.js`).href);
const range = process.argv.find(arg => arg.startsWith('--seeds='))?.slice('--seeds='.length).split('-').map(Number);
const arenas = range
  ? Object.fromEntries(Array.from({ length: range[1] - range[0] + 1 }, (_, i) => [range[0] + i, null]))
  : deserialize(gunzipSync(readFileSync(`${repo}/tests/fixtures/behavior-physics-1.v8.gz`))).arenas;
let total = 0, none = 0;
for (const seed of Object.keys(arenas)) {
  let last = null, prevSlots = null; const escapes = [];
  const chunks = await botTrace(Number(seed), arenas[seed] ?? arenaFor(Number(seed)), (s, frame) => {
    if (prevSlots) frame.exitSlots.forEach((n, i) => { if (n < prevSlots[i]) escapes.push({ tick: frame.tick, exit: i }); });
    prevSlots = frame.exitSlots; last = frame;
  });
  const status = {}; for (const p of last.players) if (p.role === 'contestant') status[p.status] = (status[p.status] ?? 0) + 1;
  total += escapes.length; if (!escapes.length) none++;
  console.log(`seed ${seed}: ${chunks.at(-1).tick} ticks, escapes ${JSON.stringify(escapes)}, contestants ${JSON.stringify(status)}, exitSlots ${JSON.stringify(last.exitSlots)}, phase ${last.phase}`);
}
if (range) console.log(`${total} escapes over ${Object.keys(arenas).length} matches; ${none} with none`);
