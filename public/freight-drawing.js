import { FREIGHT } from './freight-recipes.js';
import { contourStrength } from './silhouette-pen.js';
import { mix } from './palette.js';

/** Existing roof appearance and door hinges identify live freight without adding serialized fields. */
export function isFreightObstacle(obstacle, roofs) {
  if (obstacle.kind !== 'container' || obstacle.r || obstacle.points?.length) return false;
  if (obstacle.appearance?.freightHinge) return true;
  const length = Math.max(obstacle.w, obstacle.h), width = Math.min(obstacle.w, obstacle.h);
  // Older standalone loads have no freight appearance tag. Compare only the two authored footprints.
  if (FREIGHT.sealedBodies.some(body => Math.abs(length - body.length) < 1e-8 && Math.abs(width - body.width) < 1e-8)) return true;
  return roofs.some(({ bounds }) => obstacle.x >= bounds.x && obstacle.y >= bounds.y
    && obstacle.x + obstacle.w <= bounds.x + bounds.w
    && obstacle.y + obstacle.h <= bounds.y + bounds.h);
}

const axes = box => {
  const horizontal = box.w >= box.h;
  return { length: horizontal ? box.w : box.h, thickness: horizontal ? box.h : box.w,
    at: (along, across) => horizontal ? { x: box.x + along, y: box.y + across } : { x: box.x + across, y: box.y + along } };
};

/** Repeat full pressed folds between the square end posts. All points remain inside the solid box. */
export function freightProfile(length, depth) {
  const end = Math.min(FREIGHT.end, length / 2);
  const points = [{ x: 0, y: 0 }, { x: end, y: 0 }];
  const count = Math.max(0, Math.floor((length - 2 * end) / FREIGHT.pitch));
  const start = (length - count * FREIGHT.pitch) / 2;
  for (let i = 0; i < count; i++) for (const [along, inward] of FREIGHT.profile) {
    points.push({ x: start + (i + along) * FREIGHT.pitch, y: inward * depth });
  }
  points.push({ x: length - end, y: 0 }, { x: length, y: 0 });
  return points;
}

/** The shallow corrugated top section of a side wall, including its squared hinge posts. */
export function freightWallPoints(box) {
  const { length, thickness, at } = axes(box);
  const depth = Math.min(FREIGHT.wallDepth, thickness / 4);
  const profile = freightProfile(length, depth);
  const inner = profile.toReversed().map(p => at(p.x,
    p.x <= FREIGHT.end || p.x >= length - FREIGHT.end ? thickness : thickness - depth + p.y));
  return [...profile.map(p => at(p.x, p.y)), ...inner];
}

/** Shared roof/lid cue. Recorded with its host so it follows that host's LOD and fade. */
export function drawFreightRoofDetails(g, box, color) {
  const { length, thickness, at } = axes(box), { roof, casting } = FREIGHT;
  if (thickness <= 2 * roof.ribInset) return;
  g.lineStyle(roof.width, color, roof.alpha);
  const profile = freightProfile(length - 2 * roof.inset, roof.depth);
  for (const side of [roof.inset, thickness - roof.inset - roof.depth]) {
    g.strokePoints(profile.map(p => at(p.x + roof.inset, side + p.y)), false);
  }
  g.lineStyle(roof.ribWidth, color, roof.ribAlpha);
  const count = Math.max(0, Math.floor((length - 2 * FREIGHT.end) / FREIGHT.pitch));
  const start = (length - count * FREIGHT.pitch) / 2;
  for (let i = 0; i < count; i++) {
    const x = start + (i + 0.5) * FREIGHT.pitch;
    g.strokePoints([at(x, roof.ribInset), at(x, thickness - roof.ribInset)], false);
  }
  g.fillStyle(color, casting.alpha);
  for (const x of [casting.inset, length - casting.inset - casting.length]) {
    for (const y of [casting.inset, thickness - casting.inset - casting.width]) {
      g.fillPoints([at(x, y), at(x + casting.length, y), at(x + casting.length, y + casting.width), at(x, y + casting.width)], true);
    }
  }
}

/** Freight obstacles retain straight physics and shadow footprints and use the camera's wall pen. */
export function recordFreight(cache, box, fill, outline) {
  const thickness = Math.min(box.w, box.h), wall = thickness <= FREIGHT.wallMaxThickness;
  const straight = [{ x: box.x, y: box.y }, { x: box.x + box.w, y: box.y },
    { x: box.x + box.w, y: box.y + box.h }, { x: box.x, y: box.y + box.h }];
  const folded = wall ? freightWallPoints(box) : straight;
  cache.recordWall({ x: box.x - 4, y: box.y - 4, w: box.w + 8, h: box.h + 8 }, thickness, (g, width, merged, detailed) => {
    const points = detailed && !merged ? folded : straight;
    g.fillStyle(fill);
    g.fillPoints(points, true);
    g.lineStyle(width, merged ? mix(fill, outline, contourStrength(thickness, width)) : outline);
    g.strokePoints(points, true);
    if (!wall && detailed && !merged) drawFreightRoofDetails(g, box, outline);
  });
}
