import { bounds, shapeOf } from '../shape.ts';
import type { Box, Obstacle, Vec2 } from '../types.ts';

// Rear geometry in world units (20.8). The builder reserves more room than
// the loot disk needs. ContainerKind::spill and placement::LOOT_RADIUS mirror
// the interaction dimensions in the Rust core.
export const TRUNK_MARKER_OFFSET = 1;
export const TRUNK_SPILL_OFFSET = 30;
export const TRUNK_CLEARANCE_RADIUS = 12;
export const TRUNK_LOOT_RADIUS = 6;

// The saved car parameter selects a preset. Its schedule and eligible labels are independent inputs.
const mixedLabels = ['weapon', 'tool', 'health', 'ammo', 'battery'] as const;
export const TRUNK_LOOT = {
  general: { schedule: 'general', labels: mixedLabels },
  starter: { schedule: 'starter', labels: mixedLabels },
  common: { schedule: 'common', labels: ['common'] },
} as const;

type Side = NonNullable<Obstacle['interaction']>['side'];

// Centre-relative attachment in the chassis axes. Builders use cells, stamped bodies use world units.
export function trunkFace({ w, h }: Pick<Box, 'w' | 'h'>, side: Side) {
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    throw new RangeError('A trunk needs a finite rectangular chassis with positive dimensions');
  }
  switch (side) {
    case 'W': return { x: -w / 2, y: 0, normal: { x: -1, y: 0 } };
    case 'E': return { x: w / 2, y: 0, normal: { x: 1, y: 0 } };
    case 'N': return { x: 0, y: -h / 2, normal: { x: 0, y: -1 } };
    case 'S': return { x: 0, y: h / 2, normal: { x: 0, y: 1 } };
    default: throw new RangeError('Unknown trunk face');
  }
}

export function trunkMarker(body: Obstacle, side: Side) {
  // The rear face is the outline's own box's, so an outline must fill the body's box.
  const box = bounds(shapeOf(body)), fills = (['x', 'y', 'w', 'h'] as const).every(k => Math.abs(box[k] - body[k]) < 1e-6);
  if (!fills) {
    throw new RangeError(`Invalid trunk chassis ${body.id}`);
  }
  const face = trunkFace(body, side);
  // Offset in the local frame before translating, preserving setup's floating-point order.
  return {
    x: body.x + body.w / 2 + (face.x + face.normal.x * TRUNK_MARKER_OFFSET),
    y: body.y + body.h / 2 + (face.y + face.normal.y * TRUNK_MARKER_OFFSET),
    normal: face.normal,
  };
}

export function trunkSpill(marker: Vec2 & { normal: Vec2 }): Vec2 {
  const distance = TRUNK_SPILL_OFFSET - TRUNK_MARKER_OFFSET;
  return { x: marker.x + distance * marker.normal.x, y: marker.y + distance * marker.normal.y };
}
