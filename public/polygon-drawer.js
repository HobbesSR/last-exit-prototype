import { part, shapesOf } from './svg-art.js';

// The Polygon drawer (#1695 E1; 29.4.1 "SVG art"): a filled outline with authored edge bands. The skin is a
// recipe rather than a picture: its SVG is read for parameters, and only the polygon itself is drawn.
//
// Schema:
// - `#fill`: one shape whose fill role fills the polygon. Its geometry is only a swatch.
// - `#edge`: an edge profile. x runs along an edge and y is the depth inward from it (0 on the edge, negative
//   outside). Each filled shape is a band from its top to its bottom; each line is a stroke at its depth, with its
//   own width. Bands and strokes are drawn in profile order, on exposed edges only, with mitred corners.

/** Read a polygon skin from compiled art: `{ fill, bands }`, each band `{ d0, d1, role, alpha }` or `{ d, width, role, alpha }`. */
export function readPolygonSkin(art) {
  const fillNode = part(art, 'fill'), edge = part(art, 'edge');
  if (!fillNode?.shape?.fill || !edge) throw new Error(`${art.file}: a polygon skin needs #fill and #edge`);
  const bands = [];
  for (const { shape, node } of shapesOf(edge)) {
    const ys = shape.subpaths.flatMap(s => s.points.map(p => p.y));
    const d0 = Math.min(...ys), d1 = Math.max(...ys);
    const filled = shape.fill && shape.subpaths.some(s => s.points.length > 2);
    if (filled) bands.push({ kind: 'band', d0, d1, role: shape.fill.role, alpha: shape.fill.alpha, id: node.id });
    else if (shape.stroke) bands.push({ kind: 'line', d: (d0 + d1) / 2, width: shape.stroke.width, role: shape.stroke.role, alpha: shape.stroke.alpha, id: node.id });
  }
  return { fill: { role: fillNode.shape.fill.role, alpha: fillNode.shape.fill.alpha }, bands };
}

const signedArea = points => points.reduce((a, p, i) => { const q = points[(i + 1) % points.length]; return a + p.x * q.y - q.x * p.y; }, 0) / 2;

/**
 * The polygon's vertices moved inward by `d` along its edge normals, mitred: each vertex where its two edges'
 * offset lines meet. A mitre longer than four times `d` is clipped back to the bisector, so a sharp corner can't spike.
 */
export function offsetPolygon(points, d) {
  const n = points.length, inward = signedArea(points) > 0 ? 1 : -1;
  const normals = points.map((p, i) => {
    const q = points[(i + 1) % n], len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    // In y-down screen space a positive signed area runs clockwise, so its inward normal is (-dy, dx).
    return { x: inward * -(q.y - p.y) / len, y: inward * (q.x - p.x) / len };
  });
  return points.map((p, i) => {
    const a = normals[(i - 1 + n) % n], b = normals[i];
    // The mitre: (a + b)·d / (1 + a·b), whose length is d / cos(θ/2). Clipped at 4d along the bisector.
    const bx = a.x + b.x, by = a.y + b.y, dot = 1 + a.x * b.x + a.y * b.y, len = Math.hypot(bx, by);
    if (len < 1e-9) return { x: p.x + b.x * d, y: p.y + b.y * d };
    if (2 / len > 4) return { x: p.x + bx / len * 4 * d, y: p.y + by / len * 4 * d };
    return { x: p.x + bx * d / dot, y: p.y + by * d / dot };
  });
}

/**
 * Draw a polygon with a skin into a recorder or Graphics: the fill, then each band and line on the edges marked in
 * `exposed` (all edges when omitted). `color(role)` resolves the skin's roles. A band whose edge has an unexposed
 * neighbour stops square at the shared vertex rather than mitring into an internal seam.
 */
/**
 * The box `drawPolygon` paints into for `points` with `skin`: the outline, each band's mitred offsets at both depths
 * and its square ends, and each line's offset padded by its width (a stroke's join reaches up to its width past the
 * line). A tile recorder needs this box, since an edge band may lie well outside the body (A7).
 */
export function polygonBounds(points, skin) {
  const n = points.length, inward = signedArea(points) > 0 ? 1 : -1;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (p, pad = 0) => { x0 = Math.min(x0, p.x - pad); y0 = Math.min(y0, p.y - pad); x1 = Math.max(x1, p.x + pad); y1 = Math.max(y1, p.y + pad); };
  points.forEach(p => add(p));
  const at = (d, pad) => {
    offsetPolygon(points, d).forEach(p => add(p, pad));
    // Square ends: each vertex moved along either neighbouring edge's normal.
    for (let i = 0; i < n; i++) {
      const p = points[i], q = points[(i + 1) % n], len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const nx = inward * -(q.y - p.y) / len, ny = inward * (q.x - p.x) / len;
      for (const v of [p, q]) add({ x: v.x + nx * d, y: v.y + ny * d }, pad);
    }
  };
  for (const band of skin.bands) {
    if (band.kind === 'band') { at(band.d0, 0); at(band.d1, 0); } else at(band.d, band.width);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function drawPolygon(g, points, skin, color, exposed = null) {
  const n = points.length, open = i => !exposed || exposed[i];
  g.fillStyle(color(skin.fill.role), skin.fill.alpha); g.fillPoints(points, true);
  const offsets = new Map(), at = d => { if (!offsets.has(d)) offsets.set(d, offsetPolygon(points, d)); return offsets.get(d); };
  // The square end of an edge's band at a vertex it shares with an unexposed edge.
  const square = (i, vertex, d) => {
    const p = points[i], q = points[(i + 1) % n], len = Math.hypot(q.x - p.x, q.y - p.y) || 1, inward = signedArea(points) > 0 ? 1 : -1;
    const nx = inward * -(q.y - p.y) / len, ny = inward * (q.x - p.x) / len, v = points[vertex];
    return { x: v.x + nx * d, y: v.y + ny * d };
  };
  const end = (i, vertex, d) => open(vertex === i ? (i - 1 + n) % n : vertex) ? at(d)[vertex] : square(i, vertex, d);
  for (const band of skin.bands) {
    if (band.kind === 'band') {
      g.fillStyle(color(band.role), band.alpha);
      for (let i = 0; i < n; i++) if (open(i)) {
        const j = (i + 1) % n;
        g.fillPoints([end(i, i, band.d0), end(i, j, band.d0), end(i, j, band.d1), end(i, i, band.d1)], true);
      }
    } else {
      g.lineStyle(band.width, color(band.role), band.alpha);
      if (!exposed || exposed.every(Boolean)) g.strokePoints(at(band.d), true);
      else for (let i = 0; i < n; i++) if (open(i)) { const j = (i + 1) % n; g.strokePoints([end(i, i, band.d), end(i, j, band.d)], false); }
    }
  }
}
