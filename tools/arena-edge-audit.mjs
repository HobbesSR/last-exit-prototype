// Measures maps with a rounded arena edge against the stepped map of the same seed (#2225, 42.101), and captures one.
//
//   node tools/arena-edge-audit.mjs [--edge=enclosing] [--size=12x6] [--seeds=1,2,3]
//   node tools/arena-edge-audit.mjs --detours [--edge=enclosing] [--size=12x6] [--seeds=1,2,3]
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
import { sealedShapes } from '../map/micro/sealed.ts';
import { arenaOutline } from '../map/macro/src/chain/arena-edge.ts';
import { mapViews } from '../map/macro/src/chain/map.ts';
import { layoutSlots } from '../map/macro/src/chain/zones.ts';
import { generate, generateMacro } from '../map/tools/core.ts';
import { bounds, circle } from '../shared/shape.ts';
import { cliArgs } from '../tests/helpers/args.js';
import { withMapViews } from './lib/map-views.mjs';

const args = cliArgs(), capture = args.has('capture'), edge = args.get('edge') ?? 'enclosing';
const [zoneWidth, zoneHeight] = (args.get('size') ?? '12x6').split('x').map(Number);
const seeds = (args.get('seeds') ?? (capture ? '7' : '1,2,3')).split(',').map(Number);
const paramsFor = arenaEdge => ({ ...liveChainParams(undefined, { zoneWidth, zoneHeight }), arenaEdge });

/** Depths inside the curve, in cells, at which a run along the wall is sampled; a contestant's radius in world units; and a doorway in cells. */
const LANES = [1.75, 3, 4, 5, 7], BODY = 12, DOORWAY = 2;
/** For walking: a contestant's clearance in world units, and grid points to a cell. */
const WALKER = 13.7, GRID = 3;
/** Directions within 80 degrees of straight out, as cosine and sine. */
const FAN = [-80, -60, -40, -20, 0, 20, 40, 60, 80].map(angle => [Math.cos(angle * Math.PI / 180), Math.sin(angle * Math.PI / 180)]);

/** Whether a contestant's body has room at a point, in cells, among the built regions: on their ground, clear of what stands there and of sealed cells, which are void (20.1). */
function roomIn(built) {
  const S = 48, owned = new Set(), near = new Map(), known = new Map();
  for (const region of built) {
    for (const { x, y } of region.brief.cells) owned.add(`${x},${y}`);
    for (const shape of [...region.elements.flatMap(element => elementShapes(element)), ...sealedShapes(region)]) {
      const box = bounds(shape);
      for (let x = Math.floor((box.x - WALKER) / S); x <= (box.x + box.w + WALKER) / S; x++) for (let y = Math.floor((box.y - WALKER) / S); y <= (box.y + box.h + WALKER) / S; y++) {
        const key = `${x},${y}`;
        near.has(key) ? near.get(key).push(shape) : near.set(key, [shape]);
      }
    }
  }
  // Points of a grid three to a cell, by whole numbers.
  return (i, j) => {
    const key = `${i},${j}`;
    if (!known.has(key)) {
      const x = (i + 0.5) / GRID, y = (j + 0.5) / GRID, cell = `${Math.floor(x)},${Math.floor(y)}`;
      known.set(key, owned.has(cell) && !(near.get(cell) ?? []).some(shape => shapesOverlap(shape, circle(x * S, y * S, WALKER))));
    }
    return known.get(key);
  };
}

/** The most of the curve, in cells, that a contestant can walk along without leaving the band. */
function longestWalk(built, outline) {
  const room = roomIn(built), sides = outline.map((a, i) => ({ a, b: outline[(i + 1) % outline.length] }));
  let round = 0;
  for (const side of sides) { side.at = round; side.length = Math.hypot(side.b.x - side.a.x, side.b.y - side.a.y); round += side.length; }
  const along = (x, y) => sides.reduce((best, { a, b, at, length }) => {
    const t = Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / (length * length)));
    const off = Math.hypot(x - a.x - (b.x - a.x) * t, y - a.y - (b.y - a.y) * t);
    return off < best.off ? { off, at: at + t * length } : best;
  }, { off: Infinity, at: 0 }).at;
  const seen = new Set();
  let most = 0;
  for (const { brief } of built) for (const cell of brief.cells) for (let k = 0; k < GRID * GRID; k++) {
    const start = [cell.x * GRID + k % GRID, cell.y * GRID + Math.floor(k / GRID)];
    if (seen.has(start.join()) || !room(...start)) continue;
    const todo = [start], stretches = new Set();
    seen.add(start.join());
    while (todo.length) {
      const [i, j] = todo.pop();
      if (i % GRID === 1 && j % GRID === 1) stretches.add(Math.floor(along(i / GRID, j / GRID) / 2));
      for (const next of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) if (!seen.has(next.join()) && room(...next)) { seen.add(next.join()); todo.push(next); }
    }
    most = Math.max(most, stretches.size * 2);
  }
  return most;
}

/** Cells of the band with room for a contestant in the middle that can't be reached from most of the built map's ground. */
function shutOff(built) {
  const room = roomIn(built), seen = new Set(), parts = [];
  const band = new Set(built.filter(({ brief }) => brief.type === 'edge').flatMap(({ brief }) => brief.cells.map(({ x, y }) => `${x * GRID + 1},${y * GRID + 1}`)));
  for (const { brief } of built) for (const cell of brief.cells) {
    const start = [cell.x * GRID + 1, cell.y * GRID + 1];
    if (seen.has(start.join()) || !room(...start)) continue;
    const todo = [start], part = { size: 0, band: 0 };
    seen.add(start.join());
    while (todo.length) {
      const [i, j] = todo.pop();
      part.size++;
      if (band.has(`${i},${j}`)) part.band++;
      for (const next of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) if (!seen.has(next.join()) && room(...next)) { seen.add(next.join()); todo.push(next); }
    }
    parts.push(part);
  }
  return parts.sort((a, b) => b.size - a.size).slice(1).filter(part => part.band).map(part => part.band);
}

/** The shortest way round each wall that crosses the band, in cells, through the whole built map, from one side of its foot to the other. */
function waysRound(built) {
  const S = 48, room = roomIn(built), ways = [];
  for (const wall of built.flatMap(({ elements }) => elements.filter(({ label }) => label.endsWith('-cross')))) {
    const [shape] = elementShapes(wall), points = shape.points.map(p => ({ x: (shape.x + p.x) / S, y: (shape.y + p.y) / S }));
    const mid = (p, q) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }), foot = mid(points[0], points[1]), end = mid(points[2], points[3]);
    const length = Math.hypot(end.x - foot.x, end.y - foot.y), out = [(end.x - foot.x) / length, (end.y - foot.y) / length];
    // Beside the wall, about two cells out from the curve's: where somebody hugging that is stopped.
    const beside = side => [2, 2.5, 1.5, 3, 3.5, 4].flatMap(d => [1, 1.4, 1.8, 2.2].map(s => [Math.floor((foot.x + out[0] * d - out[1] * s * side) * GRID), Math.floor((foot.y + out[1] * d + out[0] * s * side) * GRID)])).find(p => room(...p));
    const from = beside(1), to = beside(-1);
    if (!from || !to) { ways.push(Infinity); continue; }
    const best = new Map([[from.join(), 0]]), rings = [[[0, ...from]]];
    let found = Infinity;
    for (let ring = 0; ring < rings.length && found === Infinity; ring++) for (const [cost, i, j] of rings[ring] ?? []) {
      if (cost > best.get(`${i},${j}`)) continue;
      if (i === to[0] && j === to[1]) { found = cost; break; }
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        if (!room(i + di, j + dj) || di && dj && !(room(i + di, j) && room(i, j + dj))) continue;
        const next = cost + Math.hypot(di, dj), key = `${i + di},${j + dj}`;
        if (next < (best.get(key) ?? Infinity) - 1e-9) { best.set(key, next); (rings[Math.floor(next)] ??= []).push([next, i + di, j + dj]); }
      }
    }
    ways.push(found / GRID);
  }
  return ways.sort((a, b) => a - b);
}

/** What the band's builder made: how much of the curve inside each region has the wall along it, and what it cost. */
function wallOf(band, outline) {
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
  // How a contestant fares beside the wall: the longest clear run of samples along the curve at fixed
  // depths inside it, round its turns too, and the way left past each spur and heap.
  const runs = Object.fromEntries(LANES.map(lane => [lane, 0]));
  const stand = { spur: 0, heap: 0 }, tight = { spur: 0, heap: 0 };
  for (const { brief, elements } of built) {
    const { cellSize: S, outline } = brief, owned = new Set(brief.cells.map(cell => `${cell.x},${cell.y}`));
    const has = (x, y) => owned.has(`${Math.floor(x / S)},${Math.floor(y / S)}`);
    const solids = elements.flatMap(element => elementShapes(element).map(shape => ({ shape, box: bounds(shape) })));
    const blocked = (x, y) => solids.some(({ shape, box }) => x > box.x - BODY && x < box.x + box.w + BODY && y > box.y - BODY && y < box.y + box.h + BODY && shapesOverlap(shape, circle(x, y, BODY)));
    for (const lane of LANES) for (const line of outline) {
      let run = 0;
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1], b = line[i], length = Math.hypot(b.x - a.x, b.y - a.y), steps = Math.ceil(length / S * 4);
        for (let k = 0; k < steps; k++) {
          const x = a.x + (b.x - a.x) * k / steps - (b.y - a.y) / length * lane * S, y = a.y + (b.y - a.y) * k / steps + (b.x - a.x) / length * lane * S;
          run = has(x, y) && !blocked(x, y) ? run + length / steps / S : 0;
          runs[lane] = Math.max(runs[lane], run);
        }
      }
    }
    // From points all along a spur's end and a heap's front, corners and between: whether the ground on the open side is the region's own for a doorway.
    for (const element of elements) {
      const [, line, turn, kind] = element.label.match(/edge-wall-(\d+)-(\d+)-(spur|heap)$/) ?? [];
      if (!kind) continue;
      const into = (p, q) => { const length = Math.hypot(q.x - p.x, q.y - p.y); return [(p.y - q.y) / length, (q.x - p.x) / length]; };
      const at = Number(turn), panels = outline[line], v = into(panels[at], panels[at + 1]), u = kind === 'spur' ? into(panels[at - 1], panels[at]) : v;
      const length = Math.hypot(u[0] + v[0], u[1] + v[1]), out = [(u[0] + v[0]) / length, (u[1] + v[1]) / length], from = p => (p.x * out[0] + p.y * out[1]) / S;
      const rings = elementShapes(element).map(shape => shape.points.map(p => ({ x: shape.x + p.x, y: shape.y + p.y }))), reach = rings.flat().map(from);
      const front = kind === 'spur' ? Math.max(...reach) - 0.75 : Math.min(...reach) + 0.1;
      const clear = (x, y) => FAN.every(([c, s]) => {
        for (let d = DOORWAY - 0.01; d > 0; d -= 0.05) if (!has(x + (out[0] * c - out[1] * s) * d * S, y + (out[1] * c + out[0] * s) * d * S)) return false;
        return true;
      });
      stand[kind]++;
      if (!rings.every(ring => ring.every((p, i) => {
        const q = ring[(i + 1) % ring.length];
        if (from(p) < front || from(q) < front) return true;
        const steps = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / S * 10);
        for (let k = 0; k <= steps; k++) if (!clear(p.x + (q.x - p.x) * k / steps, p.y + (q.y - p.y) * k / steps)) return false;
        return true;
      }))) tight[kind]++;
    }
  }
  const percent = share => Math.round(share * 1000) / 10;
  return { 'wall % of curve': percent(shares.reduce((sum, share) => sum + share, 0) / shares.length), 'least walled %': percent(Math.min(...shares)),
    pieces: built.reduce((sum, region) => sum + region.elements.length, 0), failures: built.reduce((sum, region) => sum + diagnoseRegion(region).length, 0), 'build ms': Math.round(ms), crossings: built.flatMap(region => region.elements).filter(({ label }) => label.endsWith('-cross')).length, 'longest walk in the band': longestWalk(built, outline),
    spurs: stand.spur, heaps: stand.heap, 'spurs short of a doorway': tight.spur, 'heaps short of a doorway': tight.heap,
    ...Object.fromEntries(LANES.map(lane => [`run at ${lane}`, Math.round(runs[lane] * 4) / 4])) };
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
} else if (args.has('detours')) {
  console.table(seeds.map(seed => {
    const { results } = generate(seed, paramsFor(edge), undefined, 48), ways = waysRound(results), at = share => Math.round(ways[Math.floor((ways.length - 1) * share)]);
    return { seed, regions: results.length, failures: results.reduce((sum, region) => sum + diagnoseRegion(region).length, 0), crossings: ways.length, 'shortest way round': at(0), median: at(0.5), longest: at(1), 'under 10 cells': ways.filter(way => way < 10).length, 'band cells shut off': shutOff(results).join(' + ') || 0 };
  }));
} else {
  const rows = [], walls = [], cellsOf = briefs => briefs.reduce((sum, brief) => sum + brief.cells.length, 0);
  for (const seed of seeds) {
    const [stepped, round] = ['stepped', edge].map(kind => mapViews(generateMacro(String(seed), paramsFor(kind))).briefs);
    const band = round.filter(brief => brief.type === 'edge');
    rows.push({ seed, 'added cells %': Math.round((cellsOf(round) / cellsOf(stepped) - 1) * 1000) / 10, regions: `${stepped.length} -> ${round.length}`, 'edge regions': band.length,
      'most edge cells': Math.max(...band.map(brief => brief.cells.length)), 'most edge portals': Math.max(...band.map(brief => brief.portals.length)) });
    walls.push({ seed, ...wallOf(band, arenaOutline(paramsFor(edge))) });
  }
  // Times are this machine's, one build after another in one process.
  console.log(`${edge} ${zoneWidth}x${zoneHeight}: ${layoutSlots(paramsFor('stepped')).length} -> ${layoutSlots(paramsFor(edge)).length} tiles`);
  console.table(rows);
  console.table(walls);
}
