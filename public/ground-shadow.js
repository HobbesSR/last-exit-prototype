import { shapeOf, outline } from '/shared/shape.ts';

// Ground-sitting shadows (#1695 A2–A4, B3, C1–C2; 29.4 "Drawing planes"). A ground object's shadow is its own
// silhouette scaled about an anchor, p' = c + s·(p − c), drawn flat on the ground beneath it. It has no
// offset and no light direction, so the band is wider on the side further from the anchor. Ground-painted
// pads and decals and overhead roofs and canopies cast none.

/**
 * Scale factors. They are placeholders until the art catalog's bindings carry them (#1698), and paired
 * captures settle them. The Zombs reference reads ~1.10 on props and ~1.05 on buildings (#1695 comment 24256).
 */
export const GROUND_SHADOW_SCALE = Object.freeze({ object: 1.10, building: 1.05 });

const scaleAbout = (points, cx, cy, s) => points.map(p => ({ x: cx + s * (p.x - cx), y: cy + s * (p.y - cy) }));

/**
 * The silhouette an obstacle casts, or null when it casts none: a window is glass in a wall, and a piece of a
 * building casts nothing of its own because the building casts its footprint (B3). Each free-standing piece
 * scales about its own centre. A box is cast from the outlined box the drawer fills (2 units proud of the body,
 * with rounded corners). The result is `{ kind: 'circle', x, y, r }`, `{ kind: 'rounded', x, y, w, h, radius }`
 * or `{ kind: 'points', points }`, with its world `bounds`.
 */
export function obstacleShadow(o, buildingsById, s = GROUND_SHADOW_SCALE.object) {
  if (o.kind === 'window' || (o.buildingId && buildingsById?.has(o.buildingId))) return null;
  if (!o.points?.length && o.r) {
    const r = o.r * s;
    return { kind: 'circle', x: o.x, y: o.y, r, bounds: { x: o.x - r, y: o.y - r, w: r * 2, h: r * 2 } };
  }
  let points;
  if (o.points?.length) points = outline(shapeOf(o));
  else if (o.kind === 'pipe' || o.kind === 'hedge' || o.kind === 'ruin-wall') {
    // Filled to the body, square cornered.
    points = [{ x: o.x, y: o.y }, { x: o.x + o.w, y: o.y }, { x: o.x + o.w, y: o.y + o.h }, { x: o.x, y: o.y + o.h }];
  } else {
    // The outlined box: 2 units beyond the body, corner radius 6 (`drawObstacle`).
    const w = (o.w + 4) * s, h = (o.h + 4) * s, x = o.x + o.w / 2 - w / 2, y = o.y + o.h / 2 - h / 2;
    return { kind: 'rounded', x, y, w, h, radius: 6 * s, bounds: { x, y, w, h } };
  }
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const p of points) { left = Math.min(left, p.x); right = Math.max(right, p.x); top = Math.min(top, p.y); bottom = Math.max(bottom, p.y); }
  const cx = (left + right) / 2, cy = (top + bottom) / 2;
  const scaled = scaleAbout(points, cx, cy, s);
  const half = { w: (right - left) * s / 2, h: (bottom - top) * s / 2 };
  return { kind: 'points', points: scaled, bounds: { x: cx - half.w, y: cy - half.h, w: half.w * 2, h: half.h * 2 } };
}

/**
 * A building's shadow (B3, C2): its `extent` box scaled about the building's own centre, drawn under its floor.
 * The extent is what the building shows from outside, its walls plus the roof's overhang, because a 1.05 band
 * from the walls alone would lie under the 12-unit overhang on any building narrower than ~480 units.
 */
export function buildingShadow(building, extent = building, s = GROUND_SHADOW_SCALE.building) {
  const cx = building.x + building.w / 2, cy = building.y + building.h / 2;
  const [a, b] = scaleAbout([{ x: extent.x, y: extent.y }, { x: extent.x + extent.w, y: extent.y + extent.h }], cx, cy, s);
  const box = { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
  return { kind: 'points', points: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], bounds: box };
}

/** Fill a shadow silhouette into a recorder or Graphics in one flat colour; the caller sets the alpha. */
export function fillShadow(g, shadow, color, alpha = 1) {
  g.fillStyle(color, alpha);
  if (shadow.kind === 'circle') g.fillCircle(shadow.x, shadow.y, shadow.r);
  else if (shadow.kind === 'rounded') g.fillRoundedRect(shadow.x, shadow.y, shadow.w, shadow.h, shadow.radius);
  else g.fillPoints(shadow.points, true);
}
