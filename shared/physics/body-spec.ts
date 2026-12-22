import { hypot } from '../math.ts';
import type { BodySpec as CoreBody } from '../simulation/tick-layout.generated.ts';
import { physicsSpeedLimit } from './motion-limits.ts';
import type { BodySpec, Point, QueryGroup } from './types.ts';

const MAX_MAGNITUDE = 1e9;
const STATIC_GROUP = 0x0001;
const ACTOR_GROUP = 0x0002;
const PROP_GROUP = 0x0004;
const LOOT_GROUP = 0x0008;
const QUERY_GROUP: Record<QueryGroup, number> = {
  seeThrough: 0x0010,
  obstacle: 0x0020,
  boundary: 0x0040,
  void: 0x0080,
  gate: 0x0100,
  solidProp: 0x0200,
  chainLink: 0x0400,
};
const KIND = { static: 0, actor: 1, prop: 2 } as const;
const SHAPE = { circle: 0, box: 1, convex: 2 } as const;
const solidMask = STATIC_GROUP | ACTOR_GROUP | PROP_GROUP;
const packGroups = (membership: number, mask: number): number => (membership << 16) | mask;
const finite = (n: number | undefined, fallback = 0): number => {
  const value = n ?? fallback;
  if (!Number.isFinite(value) || Math.abs(value) > MAX_MAGNITUDE)
    throw new TypeError('physics value must be finite and within representable bounds');
  return value;
};
const positive = (n: number | undefined, fallback?: number): number => {
  const value = finite(n, fallback);
  if (value <= 0) throw new RangeError('physics value must be positive');
  return value;
};
const nonnegative = (n: number | undefined, fallback = 0): number => {
  const value = finite(n, fallback);
  if (value < 0) throw new RangeError('physics value must be nonnegative');
  return value;
};
const dimension = (n: number | undefined): number => {
  const value = positive(n);
  if (value < 1e-6) throw new RangeError('physics dimension must be at least 1e-6');
  return value;
};
const mass = (n: number | undefined): number => {
  const value = positive(n, 1);
  if (value < 1e-6 || value > 1e6) throw new RangeError('physics mass must be within 1e-6..1e6');
  return value;
};
const vector = (value: Point): Point => ({ x: finite(value.x), y: finite(value.y) });
const validId = (id: string): string => {
  if (typeof id !== 'string' || !id.length) throw new TypeError('physics ID must be a nonempty string');
  return id;
};
function shapeRadii(shape: BodySpec['shape']): { minimum: number; tip: number } {
  if (shape.kind === 'circle') return { minimum: shape.radius, tip: 0 };
  if (shape.kind === 'box') return { minimum: Math.min(shape.hx, shape.hy), tip: hypot(shape.hx, shape.hy) };
  return {
    minimum: Math.min(...shape.vertices.map((point, i, vertices) => {
      const next = vertices[(i + 1) % vertices.length]!;
      return Math.abs(point.x * next.y - point.y * next.x) / hypot(next.x - point.x, next.y - point.y);
    })),
    tip: Math.max(...shape.vertices.map(point => hypot(point.x, point.y))),
  };
}

function validateBody(input: BodySpec): BodySpec {
  validId(input.id);
  if (!['actor', 'prop', 'static'].includes(input.kind)) throw new TypeError('invalid body kind');
  const shape = input.shape;
  let checked: BodySpec['shape'];
  if (shape.kind === 'circle') checked = { kind: 'circle', radius: dimension(shape.radius) };
  else if (shape.kind === 'box') checked = { kind: 'box', hx: dimension(shape.hx), hy: dimension(shape.hy) };
  else if (shape.kind === 'convex') {
    if (!Array.isArray(shape.vertices) || shape.vertices.length < 3 || shape.vertices.length > 64) throw new RangeError('convex body needs 3..64 vertices');
    checked = { kind: 'convex', vertices: shape.vertices.map(vector) };
    const vertices = checked.vertices;
    const area = vertices.reduce((sum, p, i) => {
      const q = vertices[(i + 1) % vertices.length]!;
      return sum + p.x * q.y - q.x * p.y;
    }, 0);
    if (Math.abs(area) < 1e-6) throw new RangeError('convex body has zero area');
    const winding = Math.sign(area);
    for (let i = 0; i < vertices.length; i++) {
      const a = vertices[i]!, b = vertices[(i + 1) % vertices.length]!, c = vertices[(i + 2) % vertices.length]!;
      const turn = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      const centerSide = (b.x - a.x) * -a.y - (b.y - a.y) * -a.x;
      if (turn * winding <= 1e-8 || centerSide * winding <= 1e-8)
        throw new RangeError('convex body must be strictly convex and centered around origin');
    }
  } else throw new TypeError('invalid body shape');
  const result: BodySpec = { id: input.id, kind: input.kind, shape: checked,
    x: finite(input.x), y: finite(input.y), angle: finite(input.angle),
    vx: finite(input.vx), vy: finite(input.vy), omega: finite(input.omega),
    mass: mass(input.mass), friction: nonnegative(input.friction, 0.5),
    restitution: nonnegative(input.restitution) };
  if (input.collisionProfile !== undefined) {
    if (input.collisionProfile !== 'loot' || input.kind !== 'prop')
      throw new TypeError('invalid physics collision profile');
    result.collisionProfile = input.collisionProfile;
  }
  if (input.mapGeometry !== undefined) {
    if (input.mapGeometry !== true || input.kind !== 'static') throw new TypeError('only static bodies can be map geometry');
    result.mapGeometry = true;
  }
  if (input.queryGroup !== undefined) result.queryGroup = input.queryGroup;
  if (input.linearDamping !== undefined) result.linearDamping = nonnegative(input.linearDamping);
  if (input.angularDamping !== undefined) result.angularDamping = nonnegative(input.angularDamping);
  if (result.restitution! > 1) throw new RangeError('restitution must be <= 1');
  if (input.maxSpeed !== undefined) result.maxSpeed = positive(input.maxSpeed);
  if (result.kind === 'static' && (result.vx || result.vy || result.omega)) throw new RangeError('static body cannot move');
  if (result.kind !== 'static') {
    const { minimum, tip } = shapeRadii(checked);
    const speed = hypot(result.vx!, result.vy!) + Math.abs(result.omega!) * tip;
    const limit = Math.min(result.maxSpeed ?? Infinity, physicsSpeedLimit(minimum));
    if (speed > limit) throw new RangeError('initial physics speed requires swept-query-or-explicit-teleport');
  }
  return result;
}


/** Validate a game body and derive the material, shape and speed fields the tick solver admits. */
export function setupBody(input: BodySpec): CoreBody {
  const spec = validateBody(input), shape = spec.shape;
  const { minimum, tip } = shapeRadii(shape);
  const loot = spec.collisionProfile === 'loot';
  const queryBit = spec.queryGroup ? QUERY_GROUP[spec.queryGroup] : 0;
  const groups = loot ? packGroups(LOOT_GROUP, STATIC_GROUP)
    : spec.kind === 'static' ? packGroups(STATIC_GROUP | queryBit, solidMask | LOOT_GROUP)
      : spec.kind === 'actor' ? packGroups(ACTOR_GROUP | queryBit, solidMask)
        : packGroups(PROP_GROUP | queryBit, solidMask);
  return {
    params: { kind: KIND[spec.kind], mapGeometry: spec.mapGeometry === true,
      pose: [spec.x, spec.y, spec.angle!, spec.vx!, spec.vy!, spec.omega!],
      material: [spec.mass!, spec.friction!, spec.restitution!],
      damping: [spec.linearDamping ?? null, spec.angularDamping ?? null], groups },
    shape: SHAPE[shape.kind],
    dimensions: shape.kind === 'circle' ? [shape.radius, 0] : shape.kind === 'box' ? [shape.hx, shape.hy] : [0, 0],
    vertices: shape.kind === 'convex' ? shape.vertices.flatMap(({ x, y }) => [x, y]) : [],
    speedLimit: Math.min(spec.maxSpeed ?? Infinity, physicsSpeedLimit(minimum)), tipRadius: tip,
  };
}
