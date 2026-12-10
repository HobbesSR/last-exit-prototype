import { part, shapesOf } from './svg-art.js';

// The Polygon drawer (#1695 E1; 29.4.1 "SVG art"): a filled outline with authored edge bands. The skin is a
// recipe rather than a picture: its SVG is read for parameters, and only the polygon itself is drawn.
//
// Schema:
// - `#fill`: one shape whose fill role fills the polygon. Its geometry is only a swatch.
// - `#edge`: an edge profile. x runs along an edge and y is the depth inward from it (0 on the edge, negative
//   outside). Each filled shape is a band from its top to its bottom; each line is a stroke at its depth, with its
//   own width. Bands and strokes are drawn in profile order, on exposed edges only, with mitred corners.

function readBands(edge) {
  const bands = [];
  for (const { shape, node } of shapesOf(edge)) {
    const ys = shape.subpaths.flatMap(s => s.points.map(p => p.y));
    const d0 = Math.min(...ys), d1 = Math.max(...ys);
    const filled = shape.fill && shape.subpaths.some(s => s.points.length > 2);
    if (filled) bands.push({ kind: 'band', d0, d1, role: shape.fill.role, alpha: shape.fill.alpha, id: node.id });
    else if (shape.stroke) bands.push({ kind: 'line', d: (d0 + d1) / 2, width: shape.stroke.width, role: shape.stroke.role, alpha: shape.stroke.alpha, id: node.id });
  }
  return bands;
}

/** Read the swatch, exposed-edge profile, optional accent profile and optional repeating stroke. */
export function readPolygonSkin(art) {
  const fill = part(art, 'fill')?.shape?.fill, edge = part(art, 'edge');
  if (!fill || !edge) throw new Error(`${art.file}: a polygon skin needs #fill and #edge`);
  const accent = part(art, 'accent'), pattern = part(art, 'pattern');
  if (!pattern) return { fill, bands: readBands(edge), accents: accent ? readBands(accent) : [] };
  const stroke = pattern.shape?.stroke, paths = pattern.shape?.subpaths;
  if (!stroke || paths.length !== 1 || paths[0].points.length !== 2) {
    throw new Error(`${art.file}: #pattern needs one stroked line`);
  }
  const [a, b] = paths[0].points;
  const dx = b.x - a.x, dy = b.y - a.y;
  if (dx === 0 && dy === 0) throw new Error(`${art.file}: #pattern line needs two distinct points`);
  // Normalize by the dominant component, so a 45° pattern with a repeat of 48 recurs every 48 units along x.
  const nx = Math.abs(dy) >= Math.abs(dx) ? 1 : -dy / dx;
  const ny = Math.abs(dy) >= Math.abs(dx) ? -dx / dy : 1;
  return { fill, bands: readBands(edge), accents: accent ? readBands(accent) : [],
    pattern: { ...stroke, nx, ny, phase: nx * a.x + ny * a.y } };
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
 * The box `drawPolygon` paints into for `points` with `skin`: the outline, each band's mitred offsets at both depths
 * and its square ends, and each line's offset padded by its width (a stroke's join reaches up to its width past the
 * line). A tile recorder needs this box, since an edge band may lie well outside the body (A7).
 */
export function polygonBounds(points, skin, { edges = true, accent = null } = {}) {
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
  for (const band of [...(edges ? skin.bands : []), ...(accent ? skin.accents : [])]) {
    if (band.kind === 'band') { if (band.d0 < band.d1) { at(band.d0, 0); at(band.d1, 0); } }
    else at(band.d, band.width);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function clipAt(points, nx, ny, edge) {
  const clipped = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const da = nx * a.x + ny * a.y - edge, db = nx * b.x + ny * b.y - edge;
    if (da >= 0) clipped.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const t = da / (da - db);
      clipped.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return clipped;
}

function drawPattern(g, points, pattern, color) {
  const { nx, ny, width, repeat, phase, inset } = pattern;
  const inward = signedArea(points) > 0 ? 1 : -1;
  let area = points;
  if (inset > 0) for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (!length) continue;
    const x = inward * (a.y - b.y) / length, y = inward * (b.x - a.x) / length;
    area = clipAt(area, x, y, x * a.x + y * a.y + inset);
  }
  if (area.length < 3) return;
  const values = area.map(p => nx * p.x + ny * p.y);
  const half = width * Math.hypot(nx, ny) / 2;
  const first = Math.ceil((Math.min(...values) - half - phase) / repeat);
  const last = Math.floor((Math.max(...values) + half - phase) / repeat);
  g.fillStyle(color(pattern.role), pattern.alpha);
  for (let i = first; i <= last; i++) {
    const centre = i * repeat + phase;
    const strip = clipAt(clipAt(area, nx, ny, centre - half), -nx, -ny, -(centre + half));
    if (strip.length >= 3) g.fillPoints(strip, true);
  }
}

function drawBand(g, band, color, spans, alpha = 1) {
  if (band.kind === 'band' && !(band.d0 < band.d1)) return;
  const ink = color(band.role);
  if (band.kind === 'band') {
    g.fillStyle(ink, band.alpha * alpha);
    for (const at of spans) g.fillPoints([at(0, band.d0), at(1, band.d0), at(1, band.d1), at(0, band.d1)], true);
  } else {
    g.lineStyle(band.width, ink, band.alpha * alpha);
    for (const at of spans) g.strokePoints([at(0, band.d), at(1, band.d)], false);
  }
}

const WHOLE_EDGE = [[0, 1]];
const spansOf = extent => extent === true ? WHOLE_EDGE : extent || [];
const along = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** Draw a supplied exposed perimeter segment, with its normal pointing into the filled side. */
export function recordPolygonEdge(record, { x1, y1, x2, y2, nx, ny }, skin, color) {
  const pad = skin.bands.reduce((p, b) => Math.max(p, b.kind === 'band'
    ? Math.max(Math.abs(b.d0), Math.abs(b.d1)) : Math.abs(b.d) + b.width), 0) + 1;
  const g = record(Math.min(x1, x2) - pad, Math.min(y1, y2) - pad,
    Math.max(x1, x2) + pad, Math.max(y1, y2) + pad);
  const at = (t, d) => ({ x: x1 + (x2 - x1) * t + nx * d, y: y1 + (y2 - y1) * t + ny * d });
  for (const band of skin.bands) drawBand(g, band, color, [at]);
}

/**
 * Draw a filled outline, its clipped pattern and its exposed edges. `exposed` can supply partial edge intervals.
 * Mitre where exposed spans meet at a vertex. Trim stops square where exposure ends.
 */
export function drawPolygon(g, points, skin, color, exposed = null, { accent = null, fillAlpha = 1, edges: trim = true, body = true } = {}) {
  if (points.length < 3) return;
  const n = points.length;
  if (body && fillAlpha > 0) {
    const [a, b, c, d] = points;
    g.fillStyle(color(skin.fill.role), skin.fill.alpha * fillAlpha);
    if ((!trim || !skin.bands.length) && n === 4 && a.x < c.x && a.y < c.y && a.y === b.y && b.x === c.x && c.y === d.y && d.x === a.x) {
      g.fillRect(a.x, a.y, c.x - a.x, c.y - a.y);
    } else g.fillPoints(points, true);
  }
  if (body && skin.pattern) drawPattern(g, points, skin.pattern, color);
  if ((!trim || !skin.bands.length) && !accent) return;

  const intervals = points.map((_, i) => spansOf(exposed ? exposed[i] : true));
  const joins = intervals.map((spans, i) => spans[0]?.[0] === 0 && intervals[(i - 1 + n) % n].at(-1)?.[1] === 1);
  const inward = signedArea(points) > 0 ? 1 : -1;
  const offsets = new Map(), at = d => { if (!offsets.has(d)) offsets.set(d, offsetPolygon(points, d)); return offsets.get(d); };
  const edges = points.map((p, i) => {
    const j = (i + 1) % n, q = points[j], len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const nx = inward * (p.y - q.y) / len, ny = inward * (q.x - p.x) / len;
    return intervals[i].map(([start, end]) => ({
      joinsPrevious: start === 0 && joins[i],
      point(t, depth) {
        const u = t ? end : start;
        if (u === 0 && joins[i]) return at(depth)[i];
        if (u === 1 && joins[j]) return at(depth)[j];
        const v = along(p, q, u);
        return { x: v.x + nx * depth, y: v.y + ny * depth };
      },
    }));
  });
  const spans = edges.flat();
  const firstBreak = spans.findIndex(span => !span.joinsPrevious);
  for (const band of trim ? skin.bands : []) {
    if (band.kind === 'band') {
      drawBand(g, band, color, spans.map(span => span.point));
      continue;
    }
    if (!spans.length) continue;
    g.lineStyle(band.width, color(band.role), band.alpha);
    if (firstBreak === -1) {
      g.strokePoints(at(band.d), true);
      continue;
    }
    // Begin at a gap so any exposed path wrapping around vertex zero retains its joins.
    let path = [];
    for (let i = 0; i < spans.length; i++) {
      const span = spans[(firstBreak + i) % spans.length];
      if (!span.joinsPrevious) {
        if (path.length) g.strokePoints(path, false);
        path = [span.point(0, band.d)];
      }
      path.push(span.point(1, band.d));
    }
    g.strokePoints(path, false);
  }
  if (accent) {
    const spans = (edges[accent.edge] ?? []).map(span => span.point);
    for (const band of skin.accents) drawBand(g, band, color, spans, accent.alpha);
  }
}
