// Project fields against the same walls, voids and known doors as the eye.
// The sight caster samples both sides of every corner. Retain those rays so a
// thin pillar cuts a real notch, even between two widely spaced flame tips.
import { lineClear } from '../shared/sight.ts';
import { cameraHeadings } from '../shared/simulation/security-cameras.ts';
import { cameraAnchor } from './camera-mount.js';

const turn = 2 * Math.PI;
export const point = (at, angle, d) => ({ x: at.x + Math.cos(angle) * d, y: at.y + Math.sin(angle) * d });

/** Trim a single projectile or the exact end of a sector between sight rays. */
export function extent(map, at, angle, range) {
  if (lineClear(map, at, point(at, angle, range))) return range;
  let lo = 0, hi = range;
  while (hi - lo > .25) {
    const mid = (lo + hi) / 2;
    if (lineClear(map, at, point(at, angle, mid))) lo = mid;
    else hi = mid;
  }
  // lineClear admits a 0.1-unit endpoint tolerance for point queries.
  return Math.max(0, lo - .1);
}

export class AttackFields {
  constructor(sight, map) {
    this.sight = sight;
    this.map = { ...map, gates: map.gates.map(gate => ({ ...gate })) };
    this.mounts = (map.sensors ?? []).map(sensor => ({
      sensor, anchor: cameraAnchor(sensor, map.obstacles), heading: 0,
    }));
    this.fixed = new Map();
  }

  setGates(gates) {
    const current = this.map.gates;
    for (let i = 0; i < current.length; i++) {
      if (current[i].open === gates[i].open) continue;
      current[i].open = gates[i].open;
      this.fixed.clear();
    }
  }

  cameras(range) {
    if (this.cameraRange !== range) {
      this.cameraRange = range;
      const headings = cameraHeadings(this.map, range);
      for (const [i, mount] of this.mounts.entries()) mount.heading = headings[i];
    }
    return this.mounts;
  }

  cameraFlash(at, camera) {
    // The effect carries only the origin. Allow for the live wire's 1/256-unit position grid.
    const mount = this.cameras(camera.range).find(({ sensor }) =>
      Math.abs(sensor.x - at.x) <= 1 / 256 && Math.abs(sensor.y - at.y) <= 1 / 256);
    if (!mount) return null;
    return this.cone(mount.sensor, mount.heading, camera.range, Math.acos(camera.cone), mount.sensor);
  }

  // A held weapon sits beside the actor. Join its muzzle to the clipped field
  // only when both sides are clear. Tight cover falls back to the true origin.
  stream(at, angle, profile, nozzle, offset) {
    const field = this.cone(at, angle, profile.range, Math.acos(profile.arcCos));
    const muzzle = point(point(at, angle, nozzle), angle + Math.PI / 2, offset);
    const clear = ray => lineClear(this.map, muzzle, {
      x: field.x + ray.dx * ray.length, y: field.y + ray.dy * ray.length,
    });
    if (field.rays.every(ray => ray.length > nozzle * 2) && lineClear(this.map, at, muzzle)
      && clear(field.rays[0]) && clear(field.rays.at(-1))) field.muzzle = muzzle;
    return field;
  }

  cone(at, heading, range, half, fixedId) {
    const previous = this.fixed.get(fixedId);
    if (previous && previous.x === at.x && previous.y === at.y && previous.heading === heading
      && previous.range === range && previous.half === half) return previous;
    const rays = [];
    const add = (u, angle, length) => {
      rays.push({ u, length, dx: Math.cos(angle), dy: Math.sin(angle) });
    };
    if (!this.map.obstacles.length && !this.map.gates.length && !this.map.playableArea) {
      for (let i = -12; i <= 12; i++) add(i / 12, heading + half * i / 12, range);
    } else {
      // Read the borrowed WASM buffer entirely before making any other core calls.
      const polygon = this.sight.visibilityPolygonFlat(this.map, at, range);
      for (let i = 0; i < polygon.length; i += 4) {
        const angle = polygon[i + 2];
        const offset = angle - heading - turn * Math.round((angle - heading) / turn);
        if (Math.abs(offset) < half) add(offset / half, angle, polygon[i + 3]);
      }
      for (const side of [-1, 1]) {
        const angle = heading + side * half;
        add(side, angle, extent(this.map, at, angle, range));
      }
    }
    rays.sort((a, b) => a.u - b.u || a.length - b.length);
    // Coincident edges produce duplicate vertices. Keep the nearer limit.
    const unique = rays.filter((ray, i) => !i || ray.u !== rays[i - 1].u);
    const field = { x: at.x, y: at.y, heading, range, half, rays: unique };
    if (fixedId != null) this.fixed.set(fixedId, field);
    return field;
  }
}

/** A radial strip. Both moving edges are cut by cover before they are joined. */
export function fieldPath(field, outer, inner) {
  const points = [];
  const append = (ray, distance) => {
    const d = Math.max(0, Math.min(ray.length, distance));
    points.push({ x: field.x + ray.dx * d, y: field.y + ray.dy * d });
  };
  for (const ray of field.rays) append(ray, outer(ray));
  if (inner) {
    for (let i = field.rays.length - 1; i >= 0; i--) append(field.rays[i], inner(field.rays[i]));
  } else if (field.half < Math.PI) {
    points.push(field.muzzle ?? { x: field.x, y: field.y });
  }
  return points;
}

/** Conservative depth under the full width of a detached spark or crystal. */
export function clearDepth(field, u, width) {
  let depth = field.range;
  for (let i = 0; i < field.rays.length; i++) {
    const ray = field.rays[i];
    if (field.rays[i + 1]?.u < u - width) continue;
    depth = Math.min(depth, ray.length);
    if (ray.u >= u + width) break;
  }
  return depth;
}

export function tongue(g, at, angle, size, width, color, alpha) {
  const base = angle + Math.PI / 2;
  g.fillStyle(color, alpha).fillPoints([point(at, base, -width), point(at, angle, size), point(at, base, width)], true);
}
