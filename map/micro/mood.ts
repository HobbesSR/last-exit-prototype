/**
 * Light a builder draws for mood and theme (29.4.2 "Drawn light"). Behind the `moodLights` brief parameter while it is
 * an experiment. Presentation only: it stands on nothing, and it takes no number from a layout's random streams.
 */
import { cos, hypot, sin } from '../../shared/math.ts';
import type { ColourName } from '../../shared/appearance-names.ts';
import type { Box, LightingFieldAppearance, Vec2 } from '../../shared/types.ts';
import type { PlacedBuildingOpening } from './building/openings.ts';
import type { Side } from './port-terms.ts';
import type { RegionBrief, RegionElement } from './types.ts';

/** One lit area, in cells. Later lights of a builder paint over its earlier ones. */
export interface MoodLight {
  /** A box, or a polygon's corners in order. */
  shape: Box | readonly Vec2[];
  tint: ColourName;
  /** 0 to about 0.6, where light takes most of the other colours away. */
  intensity: number;
  /** 1 only colours. A lamp takes 1.5 or more, so its pool is brighter than the dark round it. */
  brightness?: number;
  /** How far it fades out past its shape: 0 is a sharp edge, 0.3 a crisp one, 2 a wide glow. */
  edge: number;
  /** Inside a building, so it stays off the roof. */
  indoor?: boolean;
}

/** Whether the brief asks its builder for drawn light. */
export function moodAsked(brief: RegionBrief): boolean {
  const value = brief.parameters?.moodLights;
  if (value !== undefined && value !== 'on') throw new Error(`moodLights must be on, not ${JSON.stringify(value)}.`);
  return value === 'on';
}

/** The element that carries a region's drawn light, or none. A builder adds it after everything that stands. */
export function moodLights(brief: RegionBrief, lights: () => readonly MoodLight[]): RegionElement[] {
  if (!moodAsked(brief)) return [];
  const size = brief.cellSize, left = Math.min(...brief.cells.map(c => c.x)), top = Math.min(...brief.cells.map(c => c.y));
  const right = Math.max(...brief.cells.map(c => c.x)) + 1, bottom = Math.max(...brief.cells.map(c => c.y)) + 1;
  // A shape stops at the region's extent. Only its fade reaches a neighbour.
  const local = (x: number, y: number): Vec2 => ({ x: Math.round((Math.max(left, Math.min(right, x)) - left) * size), y: Math.round((Math.max(top, Math.min(bottom, y)) - top) * size) });
  const fields = lights().flatMap(({ shape, tint, intensity, brightness, edge, indoor }, i): LightingFieldAppearance[] => {
    const corners = 'w' in shape ? [local(shape.x, shape.y), local(shape.x + shape.w, shape.y + shape.h)] : shape.map(p => local(p.x, p.y));
    const x = Math.min(...corners.map(p => p.x)), y = Math.min(...corners.map(p => p.y));
    const bounds = { x, y, w: Math.max(...corners.map(p => p.x)) - x, h: Math.max(...corners.map(p => p.y)) - y };
    if (!bounds.w || !bounds.h) return [];
    return [{ id: `${brief.id}:mood-${i + 1}`, bounds, ...('w' in shape ? {} : { points: corners }), tint, intensity, ...(brightness ? { brightness } : {}), falloff: Math.round(edge * size), ...(indoor ? { indoor } : {}) }];
  });
  if (!fields.length) return [];
  return [{ label: `${brief.type}-light`, x: left * size, y: top * size, template: { w: (right - left) * size, h: (bottom - top) * size, parts: [], appearance: { lighting: { fields } } } }];
}

/** A round pool of light. */
export const pool = (x: number, y: number, r: number): Vec2[] => Array.from({ length: 16 }, (_, i) => ({ x: x + r * cos(i * Math.PI / 8), y: y + r * sin(i * Math.PI / 8) }));

/** Light falling out of an opening `wide` across whose middle is at `x`, `y`, toward `side`, spreading as it goes. */
export function spill(x: number, y: number, side: Side, wide: number, reach: number, spread = 0.45): Vec2[] {
  const [dx, dy] = side === 'N' ? [0, -1] : side === 'S' ? [0, 1] : side === 'W' ? [-1, 0] : [1, 0], near = wide / 2, far = near + reach * spread;
  return [[-near, 0], [near, 0], [far, reach], [-far, reach]].map(([along, out]) => ({ x: x + dx! * out! - dy! * along!, y: y + dy! * out! + dx! * along! }));
}

/** Light out of a building's outside opening, away from `room`, the space it belongs to. */
export function openingSpill({ run, center, length }: PlacedBuildingOpening, room: Box, reach: number, spread?: number): Vec2[] {
  return run.axis === 'h' ? spill(run.x + center, run.y, run.y <= room.y ? 'N' : 'S', length, reach, spread)
    : spill(run.x, run.y + center, run.x <= room.x ? 'W' : 'E', length, reach, spread);
}

/** The box round some cells, and the one nearest its middle. */
export function middleOf(cells: readonly Vec2[]): Vec2 {
  const x = cells.reduce((n, c) => n + c.x + 0.5, 0) / cells.length, y = cells.reduce((n, c) => n + c.y + 0.5, 0) / cells.length;
  const near = cells.reduce((a, b) => hypot(b.x + 0.5 - x, b.y + 0.5 - y) < hypot(a.x + 0.5 - x, a.y + 0.5 - y) ? b : a);
  return { x: near.x + 0.5, y: near.y + 0.5 };
}
