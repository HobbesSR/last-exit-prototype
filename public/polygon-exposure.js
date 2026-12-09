// Distances smaller than this are treated as coincident when clipping outlines.
const EPSILON = 1e-8;

function cross(ax, ay, bx, by) {
  return ax * by - ay * bx;
}

function describe(polygon) {
  const { points } = polygon;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    const next = points[(i + 1) % points.length];
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
    area += cross(point.x - points[0].x, point.y - points[0].y,
      next.x - points[0].x, next.y - points[0].y);
  }
  return { polygon, minX, minY, maxX, maxY, winding: Math.sign(area), neighbors: [] };
}

// Clip an edge against a convex polygon's interior half-planes.
function coveredInterval(start, end, other) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  let first = 0;
  let last = 1;
  const points = other.polygon.points;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const length = Math.hypot(ex, ey);
    if (length === 0) continue;
    const distance = other.winding * cross(ex, ey, start.x - a.x, start.y - a.y) / length;
    const slope = other.winding * cross(ex, ey, dx, dy) / length;
    if (Math.abs(slope) < EPSILON) {
      if (distance < -EPSILON) return null;
      continue;
    }
    const boundary = -distance / slope;
    if (slope > 0) first = Math.max(first, boundary);
    else last = Math.min(last, boundary);
    if (first >= last) return null;
  }
  return [Math.max(0, first), Math.min(1, last)];
}

/** Return exposed portions of each edge for outlines with hidden portions. */
export function polygonExposure(polygons) {
  const outlines = polygons.map(describe);
  const sorted = outlines.slice().sort((a, b) => a.minX - b.minX);
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    for (let j = i + 1; j < sorted.length && sorted[j].minX <= a.maxX + EPSILON; j++) {
      const b = sorted[j];
      if (b.minY > a.maxY + EPSILON || b.maxY < a.minY - EPSILON) continue;
      a.neighbors.push(b);
      b.neighbors.push(a);
    }
  }

  const result = new Map();
  for (const outline of outlines) {
    const points = outline.polygon.points;
    const edges = [];
    let masked = false;
    for (let i = 0; i < points.length; i++) {
      const start = points[i];
      const end = points[(i + 1) % points.length];
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const length = Math.hypot(dx, dy);
      const hidden = [];
      if (length > 0 && outline.winding) {
        for (const other of outline.neighbors) {
          if (!other.winding) continue;
          // The other polygon must occupy the exterior side of this edge.
          const extendsOutside = other.polygon.points.some(point =>
            -outline.winding * cross(dx, dy, point.x - start.x, point.y - start.y) / length > EPSILON
          );
          if (!extendsOutside) continue;
          const interval = coveredInterval(start, end, other);
          if (interval && (interval[1] - interval[0]) * length > EPSILON) hidden.push(interval);
        }
      }
      if (!hidden.length) {
        edges.push(true);
        continue;
      }
      hidden.sort((a, b) => a[0] - b[0]);
      const exposed = [];
      let cursor = 0;
      for (const [first, last] of hidden) {
        if ((first - cursor) * length > EPSILON) exposed.push([cursor, first]);
        cursor = Math.max(cursor, last);
      }
      if ((1 - cursor) * length > EPSILON) exposed.push([cursor, 1]);
      edges.push(exposed.length ? exposed : false);
      masked = true;
    }
    if (masked) result.set(outline.polygon.key, edges);
  }
  return result;
}
