import { shapeOf, outline } from '/shared/shape.ts';

// Ground-sitting shadows (#1695 A2–A4, B2–B3; #1721; 29.4 "Drawing planes").
// Each casting object names a height tier (`prop`, `wall`, `roof`). A per-theme table in `public/palette.js`
// turns each tier into `{ width, softness, alpha }`: uniform outward perimeter dilation + Gaussian softness.
// Within a tier silhouettes merge before widening and softening; across tiers the darker value wins (never summed).

/** Height tiers ordered from tallest to lowest. */
export const SHADOW_TIERS = Object.freeze(['roof', 'wall', 'prop']);

/**
 * World-unit margin around a silhouette needed so uniform dilation + Gaussian blur (~2.5σ tail) never clip
 * at tile seams or dynamic texture edges (#1695 A7, #1721).
 */
export function shadowPad(spec) {
  if (!spec) return 0;
  return Math.ceil((spec.width ?? 0) + (spec.softness ?? 0) * 2.5);
}

/** Widest halo margin across all tiers in a theme's tier table. */
export const maxShadowPad = tiers => Math.max(0, ...SHADOW_TIERS.map(t => shadowPad(tiers?.[t])));

/**
 * Height tier for a procedural obstacle without a catalog binding.
 * Trees, boulders/rocks, and free-standing walls cast at `wall`; crates, fences, hedges, pipes cast at `prop`.
 * Windows cast nothing.
 */
export function obstacleShadowTier(o) {
  if (o.kind === 'window') return null;
  if (o.kind === 'tree' || o.kind === 'rock' || o.kind === 'building' || o.kind === 'ruin-wall') return 'wall';
  return 'prop';
}

/**
 * The un-dilated silhouette an obstacle casts, or null when it casts none: a window is glass in a wall, and a
 * piece of a building casts nothing of its own because the building casts its roof extent (B3). A box is cast
 * from the outlined box the drawer fills (2 units proud of the body, with rounded corners). `pad` expands `bounds`
 * by the tier's halo reach so every tile the halo touches replays the silhouette (A7).
 */
export function obstacleShadow(o, buildingsById, pad = 0, footprint = false) {
  if (o.kind === 'window' || (o.buildingId && buildingsById?.has(o.buildingId))) return null;
  if (!o.points?.length && o.r) {
    return { kind: 'circle', x: o.x, y: o.y, r: o.r, bounds: { x: o.x - o.r - pad, y: o.y - o.r - pad, w: (o.r + pad) * 2, h: (o.r + pad) * 2 } };
  }
  let points;
  if (footprint || o.points?.length || o.kind === 'building' || o.kind === 'ruin-wall' ||
      o.kind === 'low-rubble' || o.kind === 'pipe' || o.kind === 'hedge') points = outline(shapeOf(o));
  else {
    // The outlined box: 2 units beyond the body, corner radius 6 (`drawObstacle`).
    const x = o.x - 2, y = o.y - 2, w = o.w + 4, h = o.h + 4;
    return { kind: 'rounded', x, y, w, h, radius: 6, bounds: { x: x - pad, y: y - pad, w: w + pad * 2, h: h + pad * 2 } };
  }
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const p of points) { left = Math.min(left, p.x); right = Math.max(right, p.x); top = Math.min(top, p.y); bottom = Math.max(bottom, p.y); }
  return { kind: 'points', points, bounds: { x: left - pad, y: top - pad, w: right - left + pad * 2, h: bottom - top + pad * 2 } };
}

/**
 * A building's shadow silhouette (B3, #1721): its roof extent (declared eaves cell by cell, or walls plus
 * plain roof overhang), un-dilated; the tile cache widens the merged union once at the `roof` tier and erases
 * every building's floor. `pad` expands `bounds` by the `roof` tier's halo reach.
 */
export function buildingShadow(_building, extent, pad = 0) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const r of extent) {
    left = Math.min(left, r.x); top = Math.min(top, r.y);
    right = Math.max(right, r.x + r.w); bottom = Math.max(bottom, r.y + r.h);
  }
  return { kind: 'rects', rects: extent, bounds: { x: left - pad, y: top - pad, w: right - left + pad * 2, h: bottom - top + pad * 2 } };
}

/** Fill a shadow silhouette into a recorder or Graphics in one flat colour; the tile cache applies tier width/blur/alpha. */
export function fillShadow(g, shadow, color, alpha = 1) {
  g.fillStyle(color, alpha);
  if (shadow.kind === 'circle') g.fillCircle(shadow.x, shadow.y, shadow.r);
  else if (shadow.kind === 'rounded') g.fillRoundedRect(shadow.x, shadow.y, shadow.w, shadow.h, shadow.radius);
  else if (shadow.kind === 'rects') for (const r of shadow.rects) g.fillRect(r.x, r.y, r.w, r.h);
  else g.fillPoints(shadow.points, true);
}

/**
 * A Graphics-shaped adapter over a 2D canvas context that draws silhouettes uniformly dilated outward by
 * `dilate` world units (Minkowski sum with a disk of radius `dilate`) in one flat `color`.
 */
export function shadowCanvasGraphics(ctx, dilate = 0, color = '#000000') {
  let curLineWidth = 1;
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const path = (points, close) => {
    ctx.beginPath();
    for (let i = 0; i < points.length; i++) {
      if (i === 0) ctx.moveTo(points[i].x, points[i].y);
      else ctx.lineTo(points[i].x, points[i].y);
    }
    if (close) ctx.closePath();
  };
  return {
    fillStyle() { ctx.fillStyle = color; },
    lineStyle(width) { curLineWidth = width; ctx.strokeStyle = color; },
    fillCircle(x, y, r) {
      ctx.beginPath();
      ctx.arc(x, y, r + dilate, 0, Math.PI * 2);
      ctx.fill();
    },
    fillRect(x, y, w, h) {
      if (dilate > 0) {
        ctx.beginPath();
        ctx.roundRect(x - dilate, y - dilate, w + dilate * 2, h + dilate * 2, dilate);
        ctx.fill();
      } else {
        ctx.fillRect(x, y, w, h);
      }
    },
    fillRoundedRect(x, y, w, h, radius) {
      ctx.beginPath();
      ctx.roundRect(x - dilate, y - dilate, w + dilate * 2, h + dilate * 2, radius + dilate);
      ctx.fill();
    },
    fillPoints(points) {
      path(points, true);
      ctx.fill();
      if (dilate > 0) { ctx.lineWidth = dilate * 2; ctx.stroke(); }
    },
    strokePoints(points, close) {
      path(points, close);
      ctx.lineWidth = curLineWidth + dilate * 2;
      ctx.stroke();
    },
    fillEllipse(x, y, w, h) {
      ctx.beginPath();
      ctx.ellipse(x, y, w / 2 + dilate, h / 2 + dilate, 0, 0, Math.PI * 2);
      ctx.fill();
    },
    fillTriangle(x0, y0, x1, y1, x2, y2) {
      path([{ x: x0, y: y0 }, { x: x1, y: y1 }, { x: x2, y: y2 }], true);
      ctx.fill();
      if (dilate > 0) { ctx.lineWidth = dilate * 2; ctx.stroke(); }
    },
    lineBetween(x0, y0, x1, y1) {
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
      ctx.lineWidth = curLineWidth + dilate * 2;
      ctx.stroke();
    },
  };
}
