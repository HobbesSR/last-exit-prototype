import type { Vec2 } from '../types.ts';

// Rear geometry in world units (20.8). The builder reserves more room than
// the loot disk needs. ContainerKind::spill and placement::LOOT_RADIUS mirror
// the interaction dimensions in the Rust core.
export const TRUNK_MARKER_OFFSET = 1;
export const TRUNK_SPILL_OFFSET = 30;
export const TRUNK_CLEARANCE_RADIUS = 12;
export const TRUNK_LOOT_RADIUS = 6;

export function trunkSpill(marker: Vec2 & { normal: Vec2 }): Vec2 {
  const distance = TRUNK_SPILL_OFFSET - TRUNK_MARKER_OFFSET;
  return { x: marker.x + distance * marker.normal.x, y: marker.y + distance * marker.normal.y };
}
