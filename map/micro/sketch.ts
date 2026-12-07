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

function validatePoint(point: SketchPoint): void {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new TypeError('sketch points must have finite coordinates');
}

function copyPoint(point: SketchPoint): SketchPoint {
  validatePoint(point);
  return Object.freeze({ x: point.x, y: point.y });
}

function validatePointCount(points: readonly SketchPoint[], minimum: number): void {
  if (!Array.isArray(points) || points.length < minimum) throw new RangeError(`sketch requires at least ${minimum} points`);
}

function copyPoints(points: readonly SketchPoint[], minimum: number): readonly SketchPoint[] {
  validatePointCount(points, minimum);
  return Object.freeze(points.map(copyPoint));
}

function validateBand(band: SketchBand): void {
  if (band.kind !== 'band') throw new TypeError('expected a sketch band');
  if (!Number.isFinite(band.width) || band.width / 2 <= 0) throw new RangeError('sketch band radius must be positive and finite');
  if (band.purpose !== 'siting' && band.purpose !== 'keep-clear') throw new TypeError('invalid sketch band purpose');
  validatePointCount(band.points, 2);
  for (const point of band.points) validatePoint(point);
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
        validateBand(primitive);
        return Object.freeze({
          kind: 'band', points: Object.freeze(primitive.points.map(({ x, y }) => Object.freeze({ x, y }))),
          width: primitive.width, purpose: primitive.purpose,
        });
      default: throw new TypeError('invalid sketch primitive');
    }
  });
  return Object.freeze({ primitives: Object.freeze(copies) });
}

/** Capsule pieces for an explicit canvas access reservation. Does not reserve them itself. */
export function sketchBandShapes(band: SketchBand): Shape[] {
  validateBand(band);
  return band.points.slice(1).flatMap((point, index) => capsule(band.points[index]!, point, band.width / 2));
}

/** Opt-in exact swept clearance against the supplied access mask and current blockers. */
export function sketchBandClear(band: SketchBand, mask: RegionMask, blockers: readonly Shape[]): boolean {
  validateBand(band);
  return band.points.slice(1).every((point, index) => travelClear(mask, blockers, band.points[index]!, point, band.width / 2));
}
