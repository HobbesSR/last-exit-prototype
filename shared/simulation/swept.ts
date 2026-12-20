import { buildPhysicsGeometry, physicsGate } from './physics-geometry.ts';
import { bounds, circle, polygon, rect } from '../shape.ts';
import { segmentShapeDistance } from '../shape-queries.ts';
import type { Shape } from '../shape.ts';
import { passesShots } from '../obstacle-types.ts';
import type { BodyDefinition } from '../physics/types.ts';
import { bodyShape } from '../physics/presentation-geometry.ts';
import { authoredProps } from './body-templates.ts';
import type { CollisionMap, Game, Gate, Vec2 } from '../types.ts';

// The physics lab and squish shell cast against a full list. Live hooks and projectiles
// query the Rust physics scene (27.3). Keep list order: earlier hits bound later bisections.
const BISECTION_STEPS = 26;

// Queries borrow immutable descriptors. A gate's position is fixed, but its open state is live.
const staticDescriptors = new WeakMap<CollisionMap, { shots?: Shape[]; solids?: Shape[] }>();
const gateDescriptors = new WeakMap<Gate, Shape>();

function shapeOfBody(body: BodyDefinition): Shape {
  if (body.shape.kind === 'circle') return circle(body.x, body.y, body.shape.radius);
  if (body.shape.kind === 'box') return rect(body.x - body.shape.hx, body.y - body.shape.hy,
    body.shape.hx * 2, body.shape.hy * 2);
  return polygon(body.x, body.y, body.shape.vertices);
}

/**
 * Static physics geometry as query shapes. Shots pass see-through obstacles (windows); a
 * tether is physical and does not, so `passSeeThrough` is the caller's stated policy.
 */
export function staticShapes(map: CollisionMap, passSeeThrough: boolean): Shape[] {
  const policy = passSeeThrough ? 'shots' : 'solids';
  const cached = staticDescriptors.get(map) ?? {};
  if (cached[policy]) return cached[policy];
  const passable = passSeeThrough
    ? new Set(map.obstacles.filter(o => passesShots(o.kind)).map(o => `obstacle:${o.id}`)) : new Set<string>();
  const shapes = buildPhysicsGeometry(map).filter(body => !passable.has(body.id)).map(shapeOfBody);
  cached[policy] = shapes;
  staticDescriptors.set(map, cached);
  return shapes;
}

/** The lab supplies frame states in map order so the gate objects retain their geometry identity. */
export function closedGateShapes(gates: readonly Gate[], states: readonly Pick<Gate, 'open'>[] = gates): Shape[] {
  const shapes: Shape[] = [];
  for (const [i, gate] of gates.entries()) {
    if (states[i]!.open) continue;
    let shape = gateDescriptors.get(gate);
    if (!shape) {
      shape = shapeOfBody(physicsGate(gate));
      gateDescriptors.set(gate, shape);
    }
    shapes.push(shape);
  }
  return shapes;
}

/** The authored solid props where a game arranged before its start holds them, as query shapes. A started match's are
 * the core's (`tick/solve.rs`). */
function solidProps(game: Game): Shape[] {
  return authoredProps(game).map(({ spec }) => bodyShape({ x: spec.x, y: spec.y, angle: spec.angle ?? 0, shape: spec.shape }));
}

/** Solid geometry for diagnostic casts and tests. Cached shapes are read-only. */
export function solidBlockers(game: Game): Shape[] {
  return [...staticShapes(game.map, false), ...closedGateShapes(game.map.gates), ...solidProps(game)];
}

/** First contact of a radius-`radius` point swept from a to b with any shape; Infinity when clear. */
export function firstContact(a: Vec2, b: Vec2, shapes: readonly Shape[], radius: number): number {
  const left = Math.min(a.x, b.x) - radius;
  const right = Math.max(a.x, b.x) + radius;
  const top = Math.min(a.y, b.y) - radius;
  const bottom = Math.max(a.y, b.y) + radius;
  let first = Infinity;
  for (const shape of shapes) {
    const box = bounds(shape);
    if (box.x > right || box.y > bottom || box.x + box.w < left || box.y + box.h < top) continue;
    if (segmentShapeDistance(a, b, shape) > radius) continue;
    if (segmentShapeDistance(a, a, shape) <= radius) return 0;
    let lo = 0, hi = first < Infinity ? first : 1;
    // A prior collider may already be earlier than this one.
    const clipped = { x: a.x + (b.x - a.x) * hi, y: a.y + (b.y - a.y) * hi };
    if (segmentShapeDistance(a, clipped, shape) > radius) continue;
    for (let i = 0; i < BISECTION_STEPS; i++) {
      const mid = (lo + hi) / 2;
      const end = { x: a.x + (b.x - a.x) * mid, y: a.y + (b.y - a.y) * mid };
      if (segmentShapeDistance(a, end, shape) <= radius) hi = mid;
      else lo = mid;
    }
    // The lower bracket is conservatively before contact, so a mathematically
    // simultaneous actor and wall hit is awarded to geometry despite rounding.
    first = Math.min(first, lo);
  }
  return first;
}
