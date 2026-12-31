import type { Box, GameMap, Vec2 } from './types.ts';

/**
 * The shared spatial reward/danger selector (F-12, F-15; 14.1 "Weapon quality").
 *
 * The map's bounding rectangle is split into five virtual columns and five rows. These are
 * distribution zones, not map tiles: a live chain map's frame is exactly the diamond plan's 5 x 5
 * zone grid (55), so its columns agree with the generator's zone tiers; any other map gets the same
 * proportional split of whatever rectangle it has.
 * Horizontal progress supplies the base mix and distance from the middle row adds 0/1/2, capped at 5.
 *
 * A map with a `tierField` grades smoothly across it instead, and each site rolls which neighbouring mix it takes ({@link siteMix}).
 *
 * Rewards and danger read the same selector but own their curves. Novelty is a separate vertical
 * axis; its catalogue is empty until special items are authored, so nothing reads it yet.
 */
const TIER_GRID = 5;
const MIDDLE = (TIER_GRID - 1) / 2;

export interface VirtualZone { col: number; row: number }

const band = (value: number, extent: number): number =>
  extent > 0 && Number.isFinite(value) ? Math.min(TIER_GRID - 1, Math.max(0, Math.floor(value * TIER_GRID / extent))) : 0;

/** The virtual zone a point falls in. Points on or past an edge clamp into the outer zone; a map without extent is all column 0, middle row. */
export function virtualZone(map: Pick<GameMap, 'width' | 'height'>, point: Vec2): VirtualZone {
  return { col: band(point.x, map.width), row: map.height > 0 ? band(point.y, map.height) : MIDDLE };
}

/** Mix 1..5: column + 1, plus 0/1/2 away from the middle row, capped at 5. */
export function spatialMix(zone: VirtualZone): number {
  return Math.min(TIER_GRID, zone.col + 1 + Math.abs(zone.row - MIDDLE));
}

/**
 * The mix as a continuous field over the zone grid `field`: each zone's own mix at its centre, and straight lines between
 * them. A point past an outer zone's centre keeps that zone's column or row.
 */
export function smoothMix(field: Box, point: Vec2): number {
  const across = (point.x - field.x) * TIER_GRID / field.w, down = (point.y - field.y) * TIER_GRID / field.h;
  const column = Number.isFinite(across) ? Math.min(TIER_GRID, Math.max(1, across + 0.5)) : 1;
  const out = Number.isFinite(down) ? Math.min(MIDDLE, Math.abs(down - TIER_GRID / 2)) : 0;
  return Math.min(TIER_GRID, column + out);
}

/**
 * The mix 1..5 a site takes. On a map with a smooth field it is one of the two whole mixes beside the field's value, each as
 * likely as the value is near it: at 1.5, half the sites take 1 and half take 2 (Corey, 2026-12-29). The roll is keyed by
 * the match seed and the site's id, so a site keeps its mix for the match.
 */
export function siteMix(map: Pick<GameMap, 'width' | 'height' | 'tierField'>, seed: number, site: Vec2 & { id: string }): number {
  if (!map.tierField) return spatialMix(virtualZone(map, site));
  const mix = smoothMix(map.tierField, site), low = Math.floor(mix);
  return low + (itemRoll(seed, JSON.stringify([site.id, 'mix'])) < mix - low ? 1 : 0);
}

/** The vertical novelty axis, 0 in the middle row to 2 at the top and bottom; separate from quality. */
export function noveltyBand(zone: VirtualZone): number {
  return Math.abs(zone.row - MIDDLE);
}

/** Quality 1..5 drawn from one mix's weights by `u` in [0, 1). */
export function qualityFromWeights(weights: readonly number[], u: number): number {
  const total = weights.reduce((sum, w) => sum + w, 0);
  let at = u * total;
  for (const [i, w] of weights.entries()) { if (at < w) return i + 1; at -= w; }
  return weights.findLastIndex(w => w > 0) + 1;
}

/** Tier 0..5 drawn from one 6-slot weight row by `u` in [0, 1), or undefined when no weight is positive. */
export function tierFromWeights(weights: readonly number[], u: number): number | undefined {
  const total = weights.reduce((sum, w) => sum + w, 0);
  if (!(total > 0)) return undefined;
  let at = u * total;
  for (const [i, w] of weights.entries()) { if (at < w) return i; at -= w; }
  const last = weights.findLastIndex(w => w > 0);
  return last >= 0 ? last : undefined;
}

/**
 * A uniform [0, 1) value from the match seed and an item's id: FNV-1a then a murmur finalizer.
 * Keyed by id rather than drawn from the match RNG, so quality consumes no match RNG and an item's
 * roll does not depend on how many items precede it.
 */
export function itemRoll(seed: number, id: string): number {
  let h = 0x811c9dc5 ^ (seed >>> 0);
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return (h >>> 0) / 0x100000000;
}

/** The spawn kit is placed within this distance of a contestant spawn and stays quality 1. */
export const STARTER_RESERVE = 100;
