/**
 * Light a builder draws for mood and theme (29.4.2 "Drawn light"). Behind the `moodLights` brief parameter while it is
 * an experiment. Presentation only: it stands on nothing, and it takes no number from a layout's random streams.
 */
import { cos, hypot, sin } from '../../shared/math.ts';
import type { ColourName } from '../../shared/appearance-names.ts';
import { polygon, type Shape } from '../../shared/shape.ts';
import type { Box, LightingFieldAppearance, LightingOval, ObstacleKind, Vec2 } from '../../shared/types.ts';
import type { PlacedBuildingOpening } from './building/openings.ts';
import { elementShapes, shapesOverlap } from './geometry.ts';
import type { Side } from './port-terms.ts';
import type { RegionBrief, RegionElement } from './types.ts';

/** One lit area, in cells. Later lights of a builder paint over its earlier ones. */
export interface MoodLight {
  /** A box, a polygon's corners in order, or a lamp's oval (`lamp`). */
  shape: Box | LightingOval | readonly Vec2[];
  tint: ColourName;
  /** 0 to about 0.6, where light takes most of the other colours away. */
  intensity: number;
  /** 1 only colours. A lamp takes 1.5 or more, so its pool is brighter than the dark round it. */
  brightness?: number;
  /** How far it fades out past its shape: 0 is a sharp edge, 0.3 a crisp one, 2 a wide glow. An oval has its own gradient. */
  edge?: number;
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
    const corners = 'rx' in shape ? ovalRing(shape).map(p => local(p.x, p.y)) : 'w' in shape ? [local(shape.x, shape.y), local(shape.x + shape.w, shape.y + shape.h)] : shape.map(p => local(p.x, p.y));
    const x = Math.min(...corners.map(p => p.x)), y = Math.min(...corners.map(p => p.y));
    const bounds = { x, y, w: Math.max(...corners.map(p => p.x)) - x, h: Math.max(...corners.map(p => p.y)) - y };
    if (!bounds.w || !bounds.h) return [];
    const oval = 'rx' in shape ? { ...shape, x: Math.round((shape.x - left) * size), y: Math.round((shape.y - top) * size), rx: Math.round(shape.rx * size), ry: Math.round(shape.ry * size) } : null;
    return [{ id: `${brief.id}:mood-${i + 1}`, bounds, ...(oval ? { oval } : 'w' in shape ? {} : { points: corners }), tint, intensity, ...(brightness ? { brightness } : {}), falloff: Math.round((edge ?? 0) * size), ...(indoor ? { indoor } : {}) }];
  });
  if (!fields.length) return [];
  return [{ label: `${brief.type}-light`, x: left * size, y: top * size, template: { w: (right - left) * size, h: (bottom - top) * size, parts: [], appearance: { lighting: { fields } } } }];
}

const ANGLE: Readonly<Record<Side, number>> = { E: 0, S: Math.PI / 2, W: Math.PI, N: -Math.PI / 2 };
/** Points round an oval's rim, for its box and for testing what it covers. */
export const ovalRing = ({ x, y, rx, ry, angle }: LightingOval): Vec2[] => Array.from({ length: 24 }, (_, i) => {
  const u = rx * cos(i * Math.PI / 12), v = ry * sin(i * Math.PI / 12);
  return { x: x + u * cos(angle) - v * sin(angle), y: y + u * sin(angle) + v * cos(angle) };
});

/**
 * The oval a lamp at `x`, `y` throws on the ground when it is tilted toward a side (or an angle in radians): brightest near
 * the lamp and fading over `reach` cells, `wide` across.
 */
export const lamp = (x: number, y: number, toward: Side | number, reach: number, wide: number, core?: number): LightingOval => {
  const angle = typeof toward === 'number' ? toward : ANGLE[toward];
  return { x: x + cos(angle) * reach / 2, y: y + sin(angle) * reach / 2, rx: reach / 2, ry: wide / 2, angle, hot: -0.55, ...(core === undefined ? {} : { core }) };
};

/** What would throw a big shadow under a lamp. Light may cross low things, such as crates, fences and window walls. */
const TALL: ReadonlySet<ObstacleKind> = new Set(['ruin-wall', 'building', 'container', 'tree', 'hedge']);

const SEEN = 0.8, SCALES = [1, 0.85, 0.7, 0.55, 0.4, 0.3];
const FITS = SCALES.flatMap(scale => SCALES.map(narrow => ({ scale, narrow }))).sort((a, b) => b.scale * b.narrow - a.scale * a.narrow || b.scale - a.scale);

/**
 * The lamp's light where nothing tall stands in it, or none. The engine casts no shadows from drawn light, so a builder gives
 * its lamps through this: each narrows and shrinks toward its foot until it is clear of `standing` and inside the region's own ground.
 */
export function clearLamp(brief: RegionBrief, standing: readonly RegionElement[], light: Omit<MoodLight, 'shape'> & { shape: LightingOval }): MoodLight[] {
  const size = brief.cellSize, owned = new Set(brief.cells.map(c => `${c.x},${c.y}`)), { shape } = light;
  const tall: Shape[] = standing.flatMap(e => elementShapes({ ...e, template: { ...e.template, parts: e.template.parts.filter(p => p.part !== 'obstacle' || TALL.has(p.kind)) } }));
  const foot = { x: shape.x - cos(shape.angle) * shape.rx, y: shape.y - sin(shape.angle) * shape.rx };
  const xs = brief.cells.map(c => c.x), ys = brief.cells.map(c => c.y), left = Math.min(...xs), top = Math.min(...ys), right = Math.max(...xs) + 1, bottom = Math.max(...ys) + 1;
  // `moodLights` stops a shape at the region's extent, which would cut a faint straight line through a rim beyond it.
  const whole = (oval: LightingOval) => ovalRing(oval).every(p => p.x >= left && p.x <= right && p.y >= top && p.y <= bottom);
  // The largest that fits.
  for (const { scale, narrow } of FITS) {
    const oval = { ...shape, rx: shape.rx * scale, ry: shape.ry * narrow, x: foot.x + cos(shape.angle) * shape.rx * scale, y: foot.y + sin(shape.angle) * shape.rx * scale };
    // The rim is all but dark, so what counts is the part of it anyone can see is lit.
    const ring = ovalRing({ ...oval, rx: oval.rx * SEEN, ry: oval.ry * SEEN }), body = polygon(0, 0, ring.map(p => ({ x: p.x * size, y: p.y * size })));
    if (whole(oval) && ring.every(p => owned.has(`${Math.floor(p.x)},${Math.floor(p.y)}`)) && !tall.some(s => shapesOverlap(s, body))) return [{ ...light, shape: oval }];
  }
  return [];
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
