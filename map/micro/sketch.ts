import type { Shape } from '../../shared/shape.ts';
import type { Vec2 } from '../../shared/types.ts';
import { capsule, travelClear } from './geometry.ts';
import type { RegionMask } from './types.ts';

type SketchPoint = Readonly<Vec2>;
export type SketchPrimitive =
  | { readonly kind: 'point'; readonly point: SketchPoint }
  | { readonly kind: 'polyline'; readonly points: readonly SketchPoint[] }
  | { readonly kind: 'quadratic'; readonly start: SketchPoint; readonly control: SketchPoint; readonly end: SketchPoint }
  | { readonly kind: 'polygon'; readonly points: readonly SketchPoint[] }
  | SketchBand;

export interface SketchBand {
  readonly kind: 'band';
  readonly points: readonly SketchPoint[];
  /** Full swept width in world units. */
  readonly width: number;
  readonly purpose: 'siting' | 'keep-clear';
}

export interface Sketch {
  readonly primitives: readonly SketchPrimitive[];
}

function copyPoint(point: SketchPoint): SketchPoint {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new TypeError('sketch points must have finite coordinates');
  return Object.freeze({ x: point.x, y: point.y });
}

function copyPoints(points: readonly SketchPoint[], minimum: number): readonly SketchPoint[] {
  if (!Array.isArray(points) || points.length < minimum) throw new RangeError(`sketch requires at least ${minimum} points`);
  return Object.freeze(points.map(copyPoint));
}

/**
 * Snapshot transient builder intent in world units. Lines are two-point polylines. Polygon
 * vertices and quadratic controls are retained as authored, without filling, flattening or
 * checking polygon topology. Sketches do not commit geometry or alter the region output.
 */
export function createSketch(primitives: readonly SketchPrimitive[]): Sketch {
  const copies = primitives.map((primitive): SketchPrimitive => {
    switch (primitive.kind) {
      case 'point': return Object.freeze({ kind: 'point', point: copyPoint(primitive.point) });
      case 'polyline': return Object.freeze({ kind: 'polyline', points: copyPoints(primitive.points, 2) });
      case 'quadratic': return Object.freeze({ kind: 'quadratic', start: copyPoint(primitive.start), control: copyPoint(primitive.control), end: copyPoint(primitive.end) });
      case 'polygon': return Object.freeze({ kind: 'polygon', points: copyPoints(primitive.points, 3) });
      case 'band':
        if (!Number.isFinite(primitive.width) || primitive.width <= 0) throw new RangeError('sketch band width must be positive and finite');
        if (primitive.purpose !== 'siting' && primitive.purpose !== 'keep-clear') throw new TypeError('invalid sketch band purpose');
        return Object.freeze({ kind: 'band', points: copyPoints(primitive.points, 2), width: primitive.width, purpose: primitive.purpose });
      default: throw new TypeError('invalid sketch primitive');
    }
  });
  return Object.freeze({ primitives: Object.freeze(copies) });
}

/** Capsule pieces for an explicit canvas access reservation. Does not reserve them itself. */
export function sketchBandShapes(band: SketchBand): Shape[] {
  return band.points.slice(1).flatMap((point, index) => capsule(band.points[index]!, point, band.width / 2));
}

/** Opt-in exact swept clearance against the supplied access mask and current blockers. */
export function sketchBandClear(band: SketchBand, mask: RegionMask, blockers: readonly Shape[]): boolean {
  return band.points.slice(1).every((point, index) => travelClear(mask, blockers, band.points[index]!, point, band.width / 2));
}
