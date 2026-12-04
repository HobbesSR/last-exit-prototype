// Continuity for a bot-behaviour recapture of the frozen fixture (31): in each stored bot match, which exits contestants
// escaped through and when, how many escaped or were eliminated, and how the match ended. Usage: node tools/fixture-bot-escapes.mjs
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { deserialize } from 'node:v8';
import { pathToFileURL } from 'node:url';
const repo = process.cwd();
const { botTrace } = await import(pathToFileURL(`${repo}/tests/characterization-physics-scenarios.js`).href);
const fixture = deserialize(gunzipSync(readFileSync(`${repo}/tests/fixtures/behavior-physics-1.v8.gz`)));
for (const seed of Object.keys(fixture.arenas)) {
  let last = null, prevSlots = null; const escapes = [];
  const chunks = await botTrace(Number(seed), fixture.arenas[seed], (s, frame) => {
    if (prevSlots) frame.exitSlots.forEach((n, i) => { if (n < prevSlots[i]) escapes.push({ tick: frame.tick, exit: i }); });
    prevSlots = frame.exitSlots; last = frame;
  });
  const status = {}; for (const p of last.players) if (p.role === 'contestant') status[p.status] = (status[p.status] ?? 0) + 1;
  console.log(`seed ${seed}: ${chunks.at(-1).tick} ticks, escapes ${JSON.stringify(escapes)}, contestants ${JSON.stringify(status)}, exitSlots ${JSON.stringify(last.exitSlots)}, phase ${last.phase}`);
}
