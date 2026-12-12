// Guards the wedge-culled visibility polygon, cast by the Rust core (#1175), against a brute-force
// implementation of the same rays.
// The optimisation must be exact: every vertex identical, not merely close.
import { generatedMap } from './helpers/room-harness.js';
import { canOccupy } from '../shared/movement.ts';
import { lineClear, reachClear, VISION } from '../shared/sight.ts';
import { passesSight } from '../shared/obstacle-types.ts';
import { FOG_LIT, initCoreSight } from '../shared/sight-core.ts';
import { outline, shapeOf } from '../shared/shape.ts';
import { voidEdges } from '../shared/playable-area.ts';
// Exact agreement needs the same trig as shared/; Math.* differs from it in the last bit on ARM (#566).
import { atan2, cos, sin } from '../shared/math.ts';
import assert from 'node:assert/strict';
import test from 'node:test';

const { visibilityPolygon, fogPoints } = await initCoreSight();
// The rays below are deliberately an independent implementation — that is what this test guards.
// What a shape *is* is deliberately not: a second description of that is the exact defect `shape.ts`
// exists to prevent, and this reference did carry one. It read every obstacle from raw `x/y/w/h`, so
// once generation began emitting polygons it compared correct output against a bounding box.
// The maps are the stored room arena, a chain map as live rooms play (#920 retired the street generator
// these cases once sampled seeds of); variety comes from the origins and gate states instead.
const pts = o => outline(shapeOf(o));
// Sight passes these types (`shared/obstacle-types.ts`, 20.8); chain maps grow hedges, which the street maps never had.
const seeThrough = o => passesSight(o.kind);
const edgesOf = o => { const p = pts(o); return p.map((a, i) => ({ a, b: p[(i + 1) % p.length] })); };
const gateShape = g => ({ x: g.x - (g.w ?? 26) / 2, y: g.y - (g.h ?? 54) / 2, w: g.w ?? 26, h: g.h ?? 54 });
function hitRay(o, dx, dy, e) {
  const sx = e.b.x - e.a.x, sy = e.b.y - e.a.y, cross = dx * sy - dy * sx;
  if (Math.abs(cross) < 1e-9) return Infinity;
  const ax = e.a.x - o.x, ay = e.a.y - o.y;
  const t = (ax * sy - ay * sx) / cross, u = (ax * dy - ay * dx) / cross;
  return t >= 0 && u >= 0 && u <= 1 ? t : Infinity;
}
const voidSegments = map => map.playableArea
  ? voidEdges(map).map(e => ({ a: { x: e.x1, y: e.y1 }, b: { x: e.x2, y: e.y2 } }))
  : [];
function reference(map, origin, radius = VISION) {
  const all = [...map.obstacles.filter(o => !seeThrough(o)).flatMap(edgesOf), ...voidSegments(map), ...map.gates.filter(g => !g.open).flatMap(g => edgesOf(gateShape(g)))];
  const segments = all.filter(({ a, b }) => Math.min(a.x, b.x) < origin.x + radius && Math.max(a.x, b.x) > origin.x - radius && Math.min(a.y, b.y) < origin.y + radius && Math.max(a.y, b.y) > origin.y - radius);
  const angles = Array.from({ length: 100 }, (_, i) => i * Math.PI / 50 - Math.PI);
  for (const edge of segments) for (const p of [edge.a, edge.b]) { const ang = atan2(p.y - origin.y, p.x - origin.x); angles.push(ang - 0.00001, ang, ang + 0.00001); }
  return angles.sort((a, b) => a - b).map(angle => {
    const dx = cos(angle), dy = sin(angle); let length = radius;
    for (const edge of segments) length = Math.min(length, hitRay(origin, dx, dy, edge));
    return { x: origin.x + dx * length, y: origin.y + dy * length };
  });
}
test('wedge-culled visibility polygons match a brute-force implementation exactly', () => {
let compared = 0, worst = 0;
{
  const map = generatedMap(9);
  // Gates are read open or closed as the query meets them, so some open and some closed too.
  for (const open of [false, true, 'alternate']) {
    map.gates.forEach((g, i) => { g.open = open === 'alternate' ? i % 2 === 0 : open; });
    const origins = [];
    for (let i = 0; i < 40; i++) origins.push({ x: 200 + (i * 7919) % (map.width - 400), y: 300 + (i * 271) % (map.height - 600) });
    // Include origins placed exactly on obstacle corners and edge midpoints, where the wedge is degenerate.
    for (const o of map.obstacles.filter((_, i) => i % 150 === 0)) {
      if (o.points) continue;
      if (o.r) origins.push({ x: o.x, y: o.y }, { x: o.x + o.r, y: o.y });
      else origins.push({ x: o.x, y: o.y }, { x: o.x, y: o.y + o.h / 2 }, { x: o.x + o.w / 2, y: o.y }, { x: o.x + o.w / 2, y: o.y + o.h / 2 });
    }
    for (const origin of origins) {
      const a = visibilityPolygon(map, origin), b = reference(map, origin);
      assert.equal(a.length, b.length, `vertex count origin ${origin.x},${origin.y}`);
      for (let k = 0; k < a.length; k++) worst = Math.max(worst, Math.hypot(a[k].x - b[k].x, a[k].y - b[k].y));
      compared++;
    }
  }
}
  assert.equal(worst, 0, `worst vertex deviation ${worst}`);
  assert.ok(compared > 300, `compared ${compared} polygons`);
});

test('core illumination agrees with the fog it is derived from, to within its own edge', () => {
  const depths = [];
  let samples = 0;
  const map = generatedMap(9);
  for (let row = 0; row < 6; row++) {
    for (let i = 0; i < 12; i++) {
      const origin = { x: map.width * (0.2 + i * 0.05), y: map.height * (row + 0.5) / 6 + (i % 3 - 1) * 170 };
      if (!canOccupy(map, origin.x, origin.y, 12)) continue; // A player can never stand inside geometry.
      const poly = visibilityPolygon(map, origin);
      const points = Array.from({ length: 400 }, (_, k) => {
        // Offset samples from exact radius/vertex coincidences, which are boundary-ambiguous.
        const a = k * 2.39996, r = ((k % 40) + 0.37) * (VISION / 38);
        return { x: origin.x + Math.cos(a) * r, y: origin.y + Math.sin(a) * r, r };
      });
      const { flags } = fogPoints(map, origin, points, poly);
      for (let k = 0; k < points.length; k++) {
        const p = points[k];
        samples++;
        if ((p.r < VISION && lineClear(map, origin, p)) === !!(flags[k] & FOG_LIT)) continue;
        // Where they differ, the point must be sitting on the drawn boundary rather than deep either side.
        const angle = Math.atan2(p.y - origin.y, p.x - origin.x);
        let lo = 0, hi = poly.length - 1;
        if (angle >= poly[0].angle && angle <= poly[hi].angle) while (hi - lo > 1) { const m = (lo + hi) >> 1; if (poly[m].angle <= angle) lo = m; else hi = m; }
        else { lo = poly.length - 1; hi = 0; }
        // Distance to that drawn edge, not along the ray: a shadow's edge runs radially, so a point a
        // hair beside one is far from it along the ray (#920 met 0.001 px off a corner reading 44 px).
        const from = poly[lo], ex = poly[hi].x - from.x, ey = poly[hi].y - from.y, span = ex * ex + ey * ey;
        const t = span ? Math.max(0, Math.min(1, ((p.x - from.x) * ex + (p.y - from.y) * ey) / span)) : 0;
        depths.push(Math.hypot(p.x - from.x - t * ex, p.y - from.y - t * ey));
      }
    }
  }
  assert.ok(samples > 10000, `sampled ${samples} points`);
  assert.ok(depths.length / samples < 0.03, `${depths.length} of ${samples} disagreed with a ray cast`);
  assert.ok(Math.max(...depths) < 8, `deepest disagreement ${Math.max(...depths)} px from the drawn edge`);
});
test('an eye buried in geometry lights nothing', () => {
  const map = generatedMap(9);
  const wall = map.obstacles.find(o => !o.r && !o.points && !seeThrough(o) && o.w > 60 && o.w < 180 && o.h > 60 && o.h < 180);
  const inside = { x: wall.x + wall.w / 2, y: wall.y + wall.h / 2 };
  const poly = visibilityPolygon(map, inside);
  const points = [{ x: inside.x + 200, y: inside.y }, { x: inside.x, y: inside.y + 200 }];
  assert.ok(fogPoints(map, inside, points, poly).flags.every(flag => !(flag & FOG_LIT)));
});

// lineClear and reachClear look edges up by bucket (#639); every edge of the map must still give the same answer.
test('bucketed sight and reach checks match testing every edge', () => {
  const crosses = (a, b, L, e) => {
    const dx = (b.x - a.x) / L, dy = (b.y - a.y) / L;
    return Math.max(e.a.x, e.b.x) >= Math.min(a.x, b.x) && Math.min(e.a.x, e.b.x) <= Math.max(a.x, b.x)
      && Math.max(e.a.y, e.b.y) >= Math.min(a.y, b.y) && Math.min(e.a.y, e.b.y) <= Math.max(a.y, b.y) && hitRay(a, dx, dy, e) < L - 0.1;
  };
  let compared = 0, blocked = 0;
  const map = generatedMap(9);
  for (const seed of [4217, 11, 777]) { // Seeds of the segment sampler, not of maps.
    const solid = [...map.obstacles.filter(o => !seeThrough(o)).flatMap(edgesOf), ...voidSegments(map)];
    const clear = map.obstacles.filter(seeThrough).flatMap(edgesOf);
    let state = seed;
    const random = () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
    const vertices = solid.flatMap(e => [e.a, e.b]);
    // Endpoints on obstacle corners and on bucket borders (200) as well as anywhere.
    const point = () => { const r = random();
      if (r < 0.3) return vertices[Math.floor(random() * vertices.length)];
      if (r < 0.5) return { x: Math.round(random() * map.width / 200) * 200, y: random() * map.height };
      return { x: random() * map.width, y: random() * map.height }; };
    for (let round = 0; round < 4; round++) {
      for (const g of map.gates) g.open = random() < 0.5;
      const gates = map.gates.filter(g => !g.open).map(g => ({ id: g.id, edges: edgesOf(gateShape(g)) }));
      for (let i = 0; i < 600; i++) {
        const a = point(), angle = random() * 2 * Math.PI, length = random() < 0.2 ? random() * 5 : random() * 700;
        const b = random() < 0.3 ? point() : { x: a.x + Math.cos(angle) * length, y: a.y + Math.sin(angle) * length };
        const ignore = random() < 0.2 && map.gates.length ? map.gates[Math.floor(random() * map.gates.length)].id : null;
        const L = Math.hypot(b.x - a.x, b.y - a.y);
        const sight = L < 0.01 || !solid.some(e => crosses(a, b, L, e)) && !gates.some(g => g.id !== ignore && g.edges.some(e => crosses(a, b, L, e)));
        const reach = (L < 0.01 || !solid.some(e => crosses(a, b, L, e)) && !gates.some(g => g.edges.some(e => crosses(a, b, L, e))))
          && (L < 0.01 || !clear.some(e => hitRay(a, (b.x - a.x) / L, (b.y - a.y) / L, e) < L));
        assert.equal(lineClear(map, a, b, ignore), sight, `sight ${JSON.stringify([a, b, ignore])} seed ${seed}`);
        assert.equal(reachClear(map, a, b), reach, `reach ${JSON.stringify([a, b])} seed ${seed}`);
        compared++; if (!sight) blocked++;
      }
    }
  }
  assert.ok(blocked > compared / 10 && blocked < compared * 0.9, `a mix of blocked and clear segments (${blocked} of ${compared})`);
});


test('delayed viewer identity follows captured slots across session seat reassignment', async () => {
  const { createGameRecord, joinGame, snapshot, playerView } = await import('../shared/simulation.ts');
  const { changeSeat } = await import('../shared/simulation/state.ts');
  const { defaultContent } = await import('../shared/simulation/content.ts');
  const { openField } = await import('./helpers/arena.js');
  const { map } = openField(2000);
  map.spawns = [{ x: 300, y: 500 }]; map.hunterSpawns = [{ x: 600, y: 500 }];
  const content = { ...defaultContent(), roster: { contestants: ['C'], gladiators: [{ name: 'G', kit: 'hook' }] } };
  const s = createGameRecord(7, map, content);
  joinGame(s, 'session', 'contestant', 'runner', 'Human');
  const old = snapshot(s);
  changeSeat(s, 'session', 'gladiator', 'hook');
  const current = snapshot(s);
  for (const frame of [old, structuredClone(old)]) {
    const own = playerView(s, frame, 'session').self;
    assert.equal(own.playerIdx, 0);
    assert.equal(own.x, 300);
    assert.ok(playerView(s, frame, 'g0').self, 'a player view');
  }
  assert.equal(playerView(s, current, 'session').self.playerIdx, 1);
  assert.equal(Object.hasOwn(playerView(s, current, 'g0'), 'self'), false, 'a directed view');
});


test('directed views bypass roster lookup and unknown labels allocate no frame label table', async () => {
  const { createGameRecord, snapshot, playerView } = await import('../shared/simulation.ts');
  const { openField } = await import('./helpers/arena.js');
  const { map } = openField(2000);
  const s = createGameRecord(7, map);
  const noRoster = { ...s, get players() { throw new Error('directed view read live roster'); } };
  for (const id of [null, undefined, 'spectator', 'unknown']) {
    // Fresh snapshots reproduce the per-tick allocation path; no test-only production hooks needed.
    const frame = snapshot(s);
    if (id == null) Object.defineProperty(frame.players, 'find', { value() { throw new Error('directed view searched captured roster'); } });
    assert.equal(Object.hasOwn(playerView(id == null ? noRoster : s, frame, id), 'self'), false);
  }
});
