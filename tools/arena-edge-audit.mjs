// Measures maps with a rounded arena edge against the stepped map of the same seed (#2225, 42.101), and captures one.
//
//   node tools/arena-edge-audit.mjs [--edge=enclosing] [--size=12x6] [--seeds=1,2,3]
//   node tools/arena-edge-audit.mjs --capture [--edge=enclosing] [--size=12x6] [--seeds=7] [--out=test-results/arena-edge]
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { liveChainParams, liveMapFromBuilt } from '../map/live.ts';
import { macroLighting } from '../map/macro-light.ts';
import { builtMapFrame } from '../map/micro/adapter.ts';
import { composeRegions } from '../map/micro/compose.ts';
import { diagnoseRegion } from '../map/micro/diagnose.ts';
import { elementShapes, shapesOverlap } from '../map/micro/geometry.ts';
import { buildRegion } from '../map/micro/region-types.ts';
import { mapViews } from '../map/macro/src/chain/map.ts';
import { layoutSlots } from '../map/macro/src/chain/zones.ts';
import { generate, generateMacro } from '../map/tools/core.ts';
import { circle } from '../shared/shape.ts';
import { cliArgs } from '../tests/helpers/args.js';
import { withMapViews } from './lib/map-views.mjs';

const args = cliArgs(), capture = args.has('capture'), edge = args.get('edge') ?? 'enclosing';
const [zoneWidth, zoneHeight] = (args.get('size') ?? '12x6').split('x').map(Number);
const seeds = (args.get('seeds') ?? (capture ? '7' : '1,2,3')).split(',').map(Number);
const paramsFor = arenaEdge => ({ ...liveChainParams(undefined, { zoneWidth, zoneHeight }), arenaEdge });

/** What the band's builder made: how much of the curve inside each region has the wall along it, and what it cost. */
function wallOf(band) {
  const started = performance.now(), built = band.map(brief => buildRegion(brief)), ms = performance.now() - started;
  const shares = built.map(({ brief, elements }) => {
    const { cellSize: S, outline } = brief, owned = new Set(brief.cells.map(cell => `${cell.x},${cell.y}`)), solids = elements.flatMap(element => elementShapes(element));
    let inside = 0, walled = 0;
    // One cell in from the curve is the middle of the wall.
    for (const line of outline) for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], length = Math.hypot(b.x - a.x, b.y - a.y), steps = Math.ceil(length / S * 2);
      for (let k = 0.5; k < steps; k++) {
        const x = a.x + (b.x - a.x) * k / steps - (b.y - a.y) / length * S, y = a.y + (b.y - a.y) * k / steps + (b.x - a.x) / length * S;
        if (!owned.has(`${Math.floor(x / S)},${Math.floor(y / S)}`)) continue;
        inside++;
        if (solids.some(solid => shapesOverlap(solid, circle(x, y, 1)))) walled++;
      }
    }
    return walled / inside;
  });
  const percent = share => Math.round(share * 1000) / 10;
  return { 'wall % of curve': percent(shares.reduce((sum, share) => sum + share, 0) / shares.length), 'least walled %': percent(Math.min(...shares)),
    pieces: built.reduce((sum, region) => sum + region.elements.length, 0), failures: built.reduce((sum, region) => sum + diagnoseRegion(region).length, 0), 'build ms': Math.round(ms) };
}

if (capture) {
  const out = path.resolve(args.get('out') ?? 'test-results/arena-edge'), SIZE = { width: 1500, height: 850 }, NEAR = 0.7, PLAY = 1.12;
  await mkdir(out, { recursive: true });
  for (const seed of seeds) {
    const chain = generate(seed, paramsFor(edge), undefined, 48), built = composeRegions(chain.results);
    const map = liveMapFromBuilt(seed, built, undefined, macroLighting(chain, builtMapFrame(built).origin)), { width: W, height: H } = map;
    const views = [['map', W / 2, H / 2, Math.min(SIZE.width / W, SIZE.height / H) * 0.98], ['slope', W * 0.27, H * 0.2, NEAR], ['tip', W * 0.05, H / 2, NEAR],
      ['top', W / 2, H * 0.05, NEAR], ['play', W * 0.3, H * 0.16, PLAY]];
    await withMapViews(map, views, SIZE, async shots => {
      for (const [name, shot] of Object.entries(shots)) await writeFile(path.join(out, `${edge}-${seed}-${name}.png`), shot);
    });
    const meta = { edge, seed, zones: [zoneWidth, zoneHeight], size: [W, H], obstacles: map.obstacles.length, views };
    await writeFile(path.join(out, `${edge}-${seed}.json`), `${JSON.stringify(meta, null, 2)}\n`);
    console.log(JSON.stringify(meta));
  }
} else {
  const rows = [], walls = [], cellsOf = briefs => briefs.reduce((sum, brief) => sum + brief.cells.length, 0);
  for (const seed of seeds) {
    const [stepped, round] = ['stepped', edge].map(kind => mapViews(generateMacro(String(seed), paramsFor(kind))).briefs);
    const band = round.filter(brief => brief.id.startsWith('edge@'));
    rows.push({ seed, 'added cells %': Math.round((cellsOf(round) / cellsOf(stepped) - 1) * 1000) / 10, regions: `${stepped.length} -> ${round.length}`, 'edge regions': band.length,
      'most edge cells': Math.max(...band.map(brief => brief.cells.length)), 'most edge portals': Math.max(...band.map(brief => brief.portals.length)) });
    walls.push({ seed, ...wallOf(band) });
  }
  // Times are this machine's, one build after another in one process.
  console.log(`${edge} ${zoneWidth}x${zoneHeight}: ${layoutSlots(paramsFor('stepped')).length} -> ${layoutSlots(paramsFor(edge)).length} tiles`);
  console.table(rows);
  console.table(walls);
}
