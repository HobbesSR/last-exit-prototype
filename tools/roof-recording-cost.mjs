import { acquireMachineLock } from '../tests/helpers/machine-lock.js';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { generateLiveMap, LIVE_ZONE_SIZES } from '../map/live.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { initCore } from '../shared/core.ts';
const root = new URL('..', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s,c,next){return next(s.startsWith('/shared/') ? ${JSON.stringify(root)} + s.slice(1) : s,c)}`));
const { TileCache } = await import('../public/tile-cache.js');
const { recordStatic } = await import('../public/static-drawing.js');
const { themeColors } = await import('../public/palette.js');
const { ART_BINDINGS, compileCatalog } = await import('../public/art-catalog.js');
const art = compileCatalog((_id, svg) => readFileSync(new URL(svg.slice(1), new URL('../public/', import.meta.url)), 'utf8'));
const options = { ink: themeColors('signature'), palette: 'signature', lighting: true, wear: true, art };

// Bracket the roof block in recordStatic, from its first skin lookup to
// the following gap pass. Include fitting selection and uncovered buildings.
let roofStart, roofEnd;
art.get = function (key) {
  if (key === ART_BINDINGS.roof.asset) roofStart ??= performance.now();
  return Map.prototype.get.call(this, key);
};

const lock = await acquireMachineLock('bench');
try {
  await initCore();
  const size = LIVE_ZONE_SIZES.at(-1);
  const map = generateLiveMap(1, defaultContent(), size);
  const measured = {
    ...map,
    get gaps() {
      if (roofStart !== undefined) roofEnd ??= performance.now();
      return map.gaps;
    },
  };
  const times = [];
  for (let i = 0; i < 6; i++) {
    const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
    roofStart = roofEnd = undefined;
    const start = performance.now();
    recordStatic(cache, measured, options, new Map(), () => {});
    const total = performance.now() - start;
    if (!(roofEnd > roofStart)) throw new Error('Roof recording boundaries changed');
    times.push({ total, roofs: roofEnd - roofStart });
  }
  const cells = map.roofs.reduce((n, roof) => n + roof.cells.length, 0);
  console.log(JSON.stringify({ size, roofs: map.roofs.length, cells, times, contention: lock.contention() }, null, 2));
} finally {
  await lock.release();
}
