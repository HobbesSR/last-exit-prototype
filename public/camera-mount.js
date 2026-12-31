import { obstacleType } from '../shared/obstacle-types.ts';
import { nearBounds, shapeOf } from '../shared/shape.ts';
import { diskPenetration } from '../shared/shape-queries.ts';
import { resolveArtRole } from './appearance.js';
import { lightColor, NEUTRAL_LIGHT } from './map-light.js';
import { mix } from './palette.js';

// A generated camera stands just outside a roof corner. Reach the actual wall
// or freight skin, including angled corners, without moving the sensor.
const reach = 30;
export const CAMERA_MARGIN = reach + 8; // Include the mounting plate and its rim.
const edge = resolveArtRole('sensor.core');
const metal = resolveArtRole('sensor.body');
const fold = mix(metal, 0xffffff, .33);

export function cameraAnchor({ x, y }, obstacles) {
  let closest = null, buildingId;
  for (const obstacle of obstacles) {
    if (!nearBounds(obstacle, x, y, reach + (obstacle.r ?? 0))) continue;
    const type = obstacleType(obstacle.kind);
    if (type.height !== 'high' || type.sight !== 'block') continue;
    const hit = diskPenetration(x, y, reach, shapeOf(obstacle));
    if (hit && hit.depth < reach && hit.depth > (closest?.depth ?? 0)) {
      closest = hit;
      buildingId = obstacle.buildingId;
    }
  }
  // A standalone camera on an open map gets a short upright and a foot.
  if (!closest) return { x: x - 5, y: y + 22 };
  // The separating displacement points out of the support. Follow its
  // normal back from the sensor to the contact point on the surface.
  const scale = (reach - closest.depth) / closest.depth;
  return { x: x - closest.x * scale, y: y - closest.y * scale, buildingId };
}

// A closed roof covers the wall bracket. Carry the same plate across the
// eave on that roof's tile, so it fades with the roof as the wall appears.
export function recordCameraPlates(cache, mounts, roofs) {
  for (const { sensor, anchor } of mounts) {
    if (!roofs.has(anchor.buildingId)) continue;
    const dx = sensor.x - anchor.x, dy = sensor.y - anchor.y;
    const scale = Math.min(.5, 9 / Math.hypot(dx, dy));
    const tip = { x: anchor.x + dx * scale, y: anchor.y + dy * scale };
    const box = { x: anchor.x - 12, y: anchor.y - 12, w: 24, h: 24 };
    cache.recordWall(box, Infinity, (g, pen, merged, detailed) => {
      if (detailed) drawCameraMount(g, { sensor: tip, anchor }, NEUTRAL_LIGHT, pen, true);
    }, `roof:${anchor.buildingId}`);
  }
}

/** A short steel arm, with a folded mounting plate across its foot. The
 * housing swivels over its free end independently of the support angle. */
export function drawCameraMount(g, { sensor, anchor }, light, pen, fine) {
  const dx = sensor.x - anchor.x, dy = sensor.y - anchor.y;
  const length = Math.hypot(dx, dy);
  const x = dx / length, y = dy / length;
  const dark = lightColor(edge, light), face = lightColor(metal, light);
  g.lineStyle(4 + pen, dark).lineBetween(anchor.x, anchor.y, sensor.x, sensor.y);
  g.lineStyle(3, face).lineBetween(anchor.x, anchor.y, sensor.x, sensor.y);
  if (!fine) return;
  const leftX = anchor.x - y * 5, leftY = anchor.y + x * 5;
  const rightX = anchor.x + y * 5, rightY = anchor.y - x * 5;
  g.lineStyle(6 + pen, dark).lineBetween(leftX, leftY, rightX, rightY);
  g.lineStyle(5, face).lineBetween(leftX, leftY, rightX, rightY);
  const lip = lightColor(fold, light);
  g.lineStyle(1.5, lip).lineBetween(anchor.x - y * 4, anchor.y + x * 4, anchor.x + y * 4, anchor.y - x * 4);
  g.lineStyle(1, lip).lineBetween(anchor.x + y, anchor.y - x, sensor.x + y, sensor.y - x);
}
