// Compare two frozen characterization fixtures for a projection-only recapture (#1538): core snapshots must be equal,
// and frames and projections may differ only in the named fields. Usage:
//   node tools/compare-physics-fixture.mjs <old.v8.gz> <new.v8.gz> [field,field,...]
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { deserialize } from 'node:v8';
const [oldPath, newPath] = process.argv.slice(2);
const load = p => deserialize(gunzipSync(readFileSync(p)));
const a = load(oldPath), b = load(newPath);
const MOVED = new Set((process.argv[4] ?? 'charging,channel,cellChargeTicks,exitSlots').split(','));
const strip = v => Array.isArray(v) ? v.map(strip) : v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(v).filter(([k]) => !MOVED.has(k)).map(([k, x]) => [k, strip(x)])) : v;
const diffs = [];
const walk = (x, y, path) => {
  if (JSON.stringify(x) === JSON.stringify(y)) return;
  if (x && y && typeof x === 'object' && typeof y === 'object') {
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) walk(x[k], y[k], `${path}.${k}`);
  } else diffs.push(path);
};
console.log('checkpoints', a.checkpoint, '->', b.checkpoint, '| version', a.version, b.version, '| content', a.content, b.content);
console.log('arenas equal', JSON.stringify(a.arenas) === JSON.stringify(b.arenas));
console.log('scripted labels', a.scripted.length, b.scripted.length);
const keys = Object.keys(a.scripted[0]);
console.log('capture keys', keys.join(' '));
let core = 0, other = 0;
a.scripted.forEach((cap, i) => {
  const nb = b.scripted[i];
  if (cap.label !== nb.label) diffs.push(`label ${i}`);
  for (const k of Object.keys(cap)) {
    const raw = JSON.stringify(cap[k]) === JSON.stringify(nb[k]);
    if (/core/i.test(k)) { if (!raw) { core++; walk(cap[k], nb[k], `${cap.label}.${k}`); } }
    else { if (!raw) other++; walk(strip(cap[k]), strip(nb[k]), `${cap.label}.${k}`); }
  }
});
console.log('core captures changed', core, '| frame/projection captures changed (raw)', other);
console.log('differences outside the moved fields:', diffs.length ? diffs.slice(0, 20) : 'none');
const moved = new Set();
const find = (x, y) => { if (x && typeof x === 'object') for (const k of Object.keys(x)) { if (MOVED.has(k)) moved.add(k); find(x[k]); } };
for (const cap of b.scripted) find(cap); for (const cap of a.scripted) find(cap);
console.log('moved fields seen', [...moved].join(' '));
console.log('bot ticks', Object.values(a.bots).map(t => t.at(-1).tick), '->', Object.values(b.bots).map(t => t.at(-1).tick));
