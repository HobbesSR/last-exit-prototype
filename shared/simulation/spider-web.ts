import { cos, sin } from '../math.ts';
import { gateShape, gatesNear } from '../gate-index.ts';
import { obstacleShapesNear, sweptClear } from '../movement.ts';
import { edgesOf, polygon, shapeOf, type Edge } from '../shape.ts';
import { contains, overlaps, prepare } from '../shape-queries.ts';
import { distance } from '../vector.ts';
import type { CollisionMap, MatchContent, Trap, Vec2 } from '../types.ts';
import type { SpiderWeb } from './tick-layout.generated.ts';

type Tuning = NonNullable<MatchContent['spiderWeb']>;
type Mount = { centre: Vec2; normal: Vec2; half: number; range: number };
const REACH = 160;
const along = (p: Vec2, v: Vec2, step: number): Vec2 => ({ x: p.x + v.x * step, y: p.y + v.y * step });
const dot = (p: Vec2, q: Vec2, v: Vec2) => (p.x - q.x) * v.x + (p.y - q.y) * v.y;

// A short seam on the nearest usable part of the edge. Lift the endpoints just
// off the face so a line along it clears the supporting solid too.
function mount(home: Vec2, { a, b }: Edge): Mount[] {
  const length = distance(a, b);
  if (length < 6) return [];
  const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  const normal = { x: -u.y, y: u.x };
  if (dot(home, a, normal) < 0) { normal.x *= -1; normal.y *= -1; }
  if (dot(home, a, normal) < 4) return [];
  const half = Math.min(19, length * .4);
  const centre = along(along(a, u, Math.max(half, Math.min(length - half, dot(home, a, u)))), normal, 1.5);
  const range = distance(home, centre);
  return range <= REACH ? [{ centre, normal, half, range }] : [];
}

function anchor(map: CollisionMap, trap: Trap, tuning: Tuning): SpiderWeb {
  const home = { x: trap.homeX, y: trap.homeY };
  const obstacles = obstacleShapesNear(map, home.x, home.y, REACH);
  const mounts = obstacles.flatMap(shape => edgesOf(shape).flatMap(edge => mount(home, edge)));
  mounts.sort((a, b) => a.range - b.range);
  const gates = gatesNear(map, home.x - REACH, home.y - REACH, home.x + REACH, home.y + REACH);
  const solids = [...obstacles, ...gates.map(g => shapeOf(gateShape(g)))];
  const clear = (a: Vec2, b: Vec2) => sweptClear(map, a, b, .5);
  function fan({ centre, normal, half }: Mount, size: number): SpiderWeb | undefined {
    const side = { x: normal.y, y: -normal.x };
    const base = along(home, normal, 58 * size);
    const seamA = along(centre, side, -half), seamB = along(centre, side, half);
    const footA = along(base, side, -66 * size), footB = along(base, side, 66 * size);
    const mesh = polygon(0, 0, [seamA, seamB, footB, footA]);
    const prepared = prepare(mesh);
    if (!contains(mesh, home.x, home.y, prepared) || !clear(seamA, seamB) || !clear(seamA, footA)
        || !clear(footA, footB) || !clear(footB, seamB) || solids.some(s => overlaps(mesh, s, prepared))) return;
    // Try both sides before shortening the signal strand. B always names its root.
    for (const length of [96, 62, 32]) {
      for (const sign of [1, -1]) {
        const pin = sign === 1 ? footB : footA;
        const trip = along(along(pin, side, sign * length * size), normal, -length * size * .36);
        if (!clear(pin, trip)) continue;
        return sign === 1 ? { seamA, seamB, footA, footB, trip, ...tuning }
          : { seamA: seamB, seamB: seamA, footA: footB, footB: footA, trip, ...tuning };
      }
    }
  }
  for (const edge of mounts) {
    if (!clear(edge.centre, home)) continue;
    for (const size of [1, .72, .5, .32]) {
      const web = fan(edge, size);
      if (web) return web;
    }
  }
  // An open scenario can have no supporting edge. Stake the short seam into
  // the floor along the authored bearing, inside the spider's clear mount.
  const normal = { x: cos(trap.heading), y: sin(trap.heading) };
  for (const size of [1, .5, .25, .1]) {
    const web = fan({ centre: along(home, normal, -42 * size), normal, half: 16 * size, range: 42 * size }, size);
    if (web) return web;
  }
  throw new Error(`Spider ${trap.id} needs clear floor at its home`);
}

/** Anchor once at match start. Even a gate which is open now can close across a strand later. */
export function spiderWebs(map: CollisionMap, traps: Trap[], tuning?: Tuning) {
  if (!tuning) return [];
  const closed = map.gates.some(g => g.open) ? { ...map, gates: map.gates.map(g => ({ ...g, open: false })) } : map;
  return traps.flatMap((trap, id) => trap.kind === 'spider' ? [{ id, value: anchor(closed, trap, tuning) }] : []);
}
