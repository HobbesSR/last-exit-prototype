/** Light drawn in the Region Editor (29.4.2 "Drawn light", #1743): one area each, in the reference's world units. */
import { isAppearanceName, type ColourName } from '../../shared/appearance-names.ts';
import { hypot } from '../../shared/math.ts';
import type { LightingFieldAppearance, LightingOval, Vec2 } from '../../shared/types.ts';
import { ovalRing } from './mood.ts';
import type { RegionElement } from './types.ts';

export interface AuthoredLight {
  id: string;
  /** The lit area's corners in order, or a lamp's oval. One of the two. */
  points?: Vec2[];
  oval?: LightingOval;
  tint: ColourName;
  /** 0 to 1: how much of the other colours it removes. */
  intensity: number;
  /** 1 to 2. Absent is 1, which only colours. */
  brightness?: number;
  /** How far an area fades past its shape, in world units. 0 is a sharp edge. An oval has its own gradient. */
  falloff?: number;
  indoor?: boolean;
  note?: string;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const between = (value: unknown, low: number, high: number) => finite(value) && value >= low && value <= high;
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));

const boxOf = (points: readonly Vec2[]) => {
  const x = Math.min(...points.map(p => p.x)), y = Math.min(...points.map(p => p.y));
  return { x, y, w: Math.max(...points.map(p => p.x)) - x, h: Math.max(...points.map(p => p.y)) - y };
};

export function authoredLightErrors(value: unknown, label: string): string[] {
  if (!isRecord(value)) return [`${label} must be an object.`];
  const errors: string[] = [], { points, oval, tint, intensity, brightness, falloff, indoor, note } = value;
  if ((points === undefined) === (oval === undefined)) errors.push(`${label} needs points or an oval, not both.`);
  if (points !== undefined) {
    if (!Array.isArray(points) || points.length < 3 || !points.every(p => isRecord(p) && finite(p.x) && finite(p.y))) errors.push(`${label} needs at least 3 finite points.`);
    else {
      const { w, h } = boxOf(points as Vec2[]);
      if (!(w > 0 && h > 0)) errors.push(`${label} has no area.`);
    }
  }
  if (oval !== undefined && !(isRecord(oval) && finite(oval.x) && finite(oval.y) && finite(oval.angle) && finite(oval.rx) && oval.rx > 0
    && finite(oval.ry) && oval.ry > 0 && between(oval.hot, -0.95, 0.95) && (oval.core === undefined || between(oval.core, 0, 0.95)))) {
    errors.push(`${label} needs an oval with a centre, an angle, lengths above 0, a brightest point from -0.95 to 0.95 and a core from 0 to 0.95.`);
  }
  if (typeof tint !== 'string' || !isAppearanceName('colour', tint)) errors.push(`${label} needs a tint from the colour names, not ${JSON.stringify(tint)}.`);
  if (!between(intensity, 0, 1)) errors.push(`${label} intensity must be from 0 to 1.`);
  if (brightness !== undefined && !between(brightness, 1, 2)) errors.push(`${label} brightness must be from 1 to 2.`);
  if (falloff !== undefined && !(finite(falloff) && falloff >= 0)) errors.push(`${label} edge must be 0 or more.`);
  if (indoor !== undefined && typeof indoor !== 'boolean') errors.push(`${label} indoor must be true or false.`);
  if (note !== undefined && typeof note !== 'string') errors.push(`${label} note must be a string.`);
  return errors;
}

/** The element that carries a fill's lights, or none. They paint in list order. */
export function compileLights(lights: readonly AuthoredLight[]): RegionElement[] {
  if (!lights.length) return [];
  const fields = lights.map(({ id, points, oval, tint, intensity, brightness, falloff, indoor }): LightingFieldAppearance => ({
    id, bounds: boxOf(points ?? ovalRing(oval!)), ...(oval ? { oval: { ...oval } } : { points: structuredClone(points!) }), tint, intensity,
    ...(brightness === undefined ? {} : { brightness }), falloff: falloff ?? 0, ...(indoor ? { indoor } : {}),
  }));
  const { x, y, w, h } = boxOf(fields.flatMap(({ bounds: b }) => [b, { x: b.x + b.w, y: b.y + b.h }]));
  return [{ label: 'authored-lights', x: 0, y: 0, template: { w: Math.max(1, x + w), h: Math.max(1, y + h), parts: [], appearance: { lighting: { fields } } } }];
}

/** An element's lights as authored ones, and the element without them, or null when it held nothing else. */
export function liftLights(element: RegionElement, name: (index: number) => string): { element: RegionElement | null; lights: AuthoredLight[] } {
  const { x, y, template } = element, fields = template.appearance?.lighting?.fields ?? [];
  if (!fields.length) return { element, lights: [] };
  const lights = fields.map(({ bounds: b, points, oval, tint, intensity, brightness, falloff, indoor }, i): AuthoredLight => ({
    id: name(i),
    ...(oval ? { oval: { ...oval, x: oval.x + x, y: oval.y + y } }
      : { points: (points ?? [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h }]).map(p => ({ x: p.x + x, y: p.y + y })) }),
    tint: tint ?? 'cobaltBlue', intensity: intensity ?? 0.35, ...(brightness === undefined ? {} : { brightness }),
    ...(oval || falloff === undefined ? {} : { falloff }), ...(indoor ? { indoor } : {}),
  }));
  const { lighting: _, ...appearance } = template.appearance!;
  const { appearance: __, ...bare } = template;
  const onlyLight = !template.parts.length && !template.roofs?.length && !Object.keys(appearance).length;
  return { element: onlyLight ? null : { ...element, template: { ...bare, ...(Object.keys(appearance).length ? { appearance } : {}) } }, lights };
}

/** Where a light can be dragged: an area's corners, or a lamp's foot, far end and side. */
export function lightHandles({ points, oval }: Pick<AuthoredLight, 'points' | 'oval'>): Vec2[] {
  if (!oval) return points ?? [];
  const along = { x: Math.cos(oval.angle), y: Math.sin(oval.angle) }, at = (u: number, v: number) => ({ x: oval.x + u * along.x - v * along.y, y: oval.y + u * along.y + v * along.x });
  return [at(-oval.rx, 0), at(oval.rx, 0), at(0, oval.ry)];
}

/** The light with one of its handles at `p`. */
export function moveLightHandle<T extends Pick<AuthoredLight, 'points' | 'oval'>>(light: T, index: number, p: Vec2): T {
  const { oval } = light;
  if (!oval) return { ...light, points: light.points!.map((q, i) => i === index ? p : q) };
  if (index === 2) return { ...light, oval: { ...oval, ry: Math.max(MIN_HALF, Math.abs((p.y - oval.y) * Math.cos(oval.angle) - (p.x - oval.x) * Math.sin(oval.angle))) } };
  const ends = lightHandles(light);
  return { ...light, oval: ovalBetween(index ? ends[0]! : p, index ? p : ends[1]!, oval) };
}

const MIN_HALF = 8;
/** An oval from a lamp's foot to the far end of its light, with the width and gradient of `like`. */
export function ovalBetween(foot: Vec2, tip: Vec2, like: Pick<LightingOval, 'ry' | 'hot' | 'core'>): LightingOval {
  return { x: (foot.x + tip.x) / 2, y: (foot.y + tip.y) / 2, rx: Math.max(MIN_HALF, hypot(tip.x - foot.x, tip.y - foot.y) / 2), ry: like.ry,
    angle: Math.atan2(tip.y - foot.y, tip.x - foot.x), hot: like.hot, ...(like.core === undefined ? {} : { core: like.core }) };
}

/** The light's outline, for drawing and picking it. */
export const lightOutline = ({ points, oval }: Pick<AuthoredLight, 'points' | 'oval'>): Vec2[] => oval ? ovalRing(oval) : points ?? [];

export function moveLight<T extends Pick<AuthoredLight, 'points' | 'oval'>>(light: T, dx: number, dy: number): T {
  return light.oval ? { ...light, oval: { ...light.oval, x: light.oval.x + dx, y: light.oval.y + dy } }
    : { ...light, points: light.points!.map(p => ({ x: p.x + dx, y: p.y + dy })) };
}

/** A quarter turn clockwise about the middle of its box. */
export function turnLight<T extends Pick<AuthoredLight, 'points' | 'oval'>>(light: T): T {
  if (light.oval) return { ...light, oval: { ...light.oval, angle: Math.atan2(Math.cos(light.oval.angle), -Math.sin(light.oval.angle)) } };
  const { x, y, w, h } = boxOf(light.points!), cx = x + w / 2, cy = y + h / 2;
  return { ...light, points: light.points!.map(p => ({ x: cx - (p.y - cy), y: cy + (p.x - cx) })) };
}
