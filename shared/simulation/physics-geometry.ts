import { SCALE } from '../config/scale.ts';
import { gateShape } from '../gate-index.ts';
import { voidBoxes } from '../playable-area.ts';
import { convex, shapeOf } from '../shape.ts';
import type { Shape } from '../shape.ts';
import type { CollisionMap, Gate, Vec2 } from '../types.ts';
import type { BodyDefinition } from '../physics/types.ts';

/**
 * The largest map side physics accepts, in world units: an extent guard kept from the earlier `f32` engine
 * (`42.22`; Rapier now runs in `f64`, `#1475`).
 */
export const MAX_PHYSICS_EXTENT = 2 ** 18;
const MAX_BODIES = 100000;
const MAX_VERTICES = 64;
const WALL = SCALE.wallThickness;

const valid = (n: number): boolean => Number.isFinite(n);
const positive = (n: number): boolean => valid(n) && n > 0;
const box = (id: string, x: number, y: number, w: number, h: number): BodyDefinition => {
  if (![x, y, w, h].every(valid) || w <= 0 || h <= 0) throw new RangeError(`Invalid physics box ${id}`);
  return { id, kind: 'static', x: x + w / 2, y: y + h / 2, shape: { kind: 'box', hx: w / 2, hy: h / 2 } };
};

function descriptor(id: string, shape: Shape): BodyDefinition {
  if (!valid(shape.x) || !valid(shape.y)) throw new RangeError(`Invalid physics position ${id}`);
  if (shape.kind === 'circle') {
    if (!positive(shape.r)) throw new RangeError(`Invalid physics circle ${id}`);
    return { id, kind: 'static', x: shape.x, y: shape.y, shape: { kind: 'circle', radius: shape.r } };
  }
  if (shape.kind === 'rect') return box(id, shape.x, shape.y, shape.w, shape.h);
  if (shape.points.length < 3 || shape.points.length > MAX_VERTICES ||
    !shape.points.every(p => valid(p.x) && valid(p.y)) || !strictConvex(shape.points)) {
    throw new RangeError(`Invalid physics polygon ${id}`);
  }
  return centeredPolygon(id, shape.x, shape.y, shape.points);
}

function strictConvex(points: Vec2[]): boolean {
  if (!convex(points)) return false;
  let winding = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length], c = points[(i + 2) % points.length];
    const turn = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(turn) <= 1e-8 || (winding && Math.sign(turn) !== winding)) return false;
    winding = Math.sign(turn);
  }
  return true;
}

function centeredPolygon(id: string, x: number, y: number, points: Vec2[]): BodyDefinition {
  const meanX = points.reduce((sum, p) => sum + p.x, 0) / points.length;
  const meanY = points.reduce((sum, p) => sum + p.y, 0) / points.length;
  return { id, kind: 'static', x: x + meanX, y: y + meanY,
    shape: { kind: 'convex', vertices: points.map(p => ({ x: p.x - meanX, y: p.y - meanY })) } };
}

/** A closed gate uses the same centre and fallback dimensions as movement's `gateShape`. */
export function physicsGate(gate: Gate): BodyDefinition {
  return descriptor(`gate:${gate.id}`, shapeOf(gateShape(gate)));
}

/** Build immutable-in-practice, engine-free static footprints for one map revision. Gates are separate. */
export function buildPhysicsGeometry(map: CollisionMap): BodyDefinition[] {
  const { width, height } = map;
  if (!positive(width) || !positive(height) || width > MAX_PHYSICS_EXTENT || height > MAX_PHYSICS_EXTENT) {
    throw new RangeError('Invalid physics map extent');
  }
  const result: BodyDefinition[] = [];
  const add = (entry: BodyDefinition): void => {
    if (result.length === MAX_BODIES) throw new RangeError('Physics static body capacity exceeded');
    result.push(entry);
  };
  const ids = new Set<string>();
  for (const obstacle of map.obstacles) {
    const id = obstacle.id;
    if (typeof id !== 'string' || !id || ids.has(id)) throw new RangeError('Invalid or duplicate physics obstacle ID');
    ids.add(id);
    // Explicitly reject malformed optional forms; shapeOf otherwise falls back to a box.
    if ((obstacle.r !== undefined && !positive(obstacle.r)) ||
      (obstacle.points !== undefined && !obstacle.points.length)) throw new RangeError(`Invalid physics obstacle ${id}`);
    add(descriptor(`obstacle:${id}`, shapeOf(obstacle)));
  }

  // Actual outer contact surfaces sit at x=0/width and y=0/height.
  add(box('boundary:left', -WALL, -WALL, WALL, height + 2 * WALL));
  add(box('boundary:right', width, -WALL, WALL, height + 2 * WALL));
  add(box('boundary:top', 0, -WALL, width, WALL));
  add(box('boundary:bottom', 0, height, width, WALL));

  for (const v of voidBoxes(map)) add(box(`void:${v.key}`, v.x, v.y, v.w, v.h));
  return result;
}
