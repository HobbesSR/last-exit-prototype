// 11.2, One pen per view. Interpolate through the directed samples, then
// hold at three screen pixels throughout the normal outdoor/indoor zoom.
export function silhouetteWidth(zoom, propSpan = Infinity) {
  const pixels = Math.max(1, Math.min(4 * zoom, 1 + 2 * zoom, 3));
  const tiny = propSpan * zoom - pixels < 4;
  return (tiny ? Math.max(1, pixels - 1) : pixels) / zoom;
}

// Half a high-detail texel per step. Never put the continuous camera zoom
// into a retained texture key. Below 0.2 props switch to the marker atlas.
export function cachedPenWidth(zoom, shortSide = Infinity) {
  return Math.round(silhouetteWidth(zoom, shortSide) * 6) / 6;
}

// The narrowest distance between parallel supports of a convex footprint.
// Measuring in edge space keeps the cutoff independent of rotation.
export function minimumSpan(points) {
  let span = Infinity;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const dx = b.x - a.x, dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (!length) continue;
    let depth = 0;
    for (const p of points) {
      depth = Math.max(depth, Math.abs(dx * (p.y - a.y) - dy * (p.x - a.x)));
    }
    span = Math.min(span, depth / length);
  }
  return span;
}
