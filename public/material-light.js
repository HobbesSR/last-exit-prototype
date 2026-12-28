// How glossy things answer the map's light (29.4.2 "Materials"). Light is multiplied into everything alike, which alone
// reads as a colour filter. Glass, metal and car paint also throw some of it back, in the light's own colour: a glint
// along the edges that face it, and a slanted sheen across a broad surface. Drawn after the light. Presentation only.
import { bounds, outline, shapeOf } from '../shared/shape.ts';
import { mix } from './palette.js';
import { lightHue } from './map-light.js';

/** How much of the light each glossy thing throws back, and how wide its glint is in world units. Matte things have no entry. */
export const GLOSS = Object.freeze({
  glass: { share: 1, width: 3 }, paint: { share: 0.9, width: 4, inset: 7 }, metal: { share: 0.7, width: 3 },
});
// How much white a glint has over its light's own colour, so it reads as shine on a surface of that colour too.
const WHITEN = 0.35;
// Lights hang up and to the left of what they light, as the ground shadows assume.
const FROM = { x: -Math.SQRT1_2, y: -Math.SQRT1_2 };
// A glint takes the light's colour again this often along an edge, so it follows a lamp's fade.
const STEP = 32, FAINTEST = 0.06;
// A sheen is a wide and a narrow slanted band, this far apart along the slant, on a surface at least this broad.
const SHEEN = Object.freeze({ every: 170, bands: [[0, 26], [34, 8]], broad: 30, alpha: 0.5 });

/** What an obstacle's surface is to light, or null for a matte one. */
export function glossOf(o) {
  const { car, material } = o.appearance ?? {};
  if (car) return GLOSS.paint;
  if (o.kind === 'window') return GLOSS.glass;
  return o.kind === 'container' || o.kind === 'pipe' || material === 'metal' ? GLOSS.metal : null;
}

const cross = (a, b) => a.x * b.y - b.x * a.y;
/** Whether an outline never turns back on itself. */
function convex(points) {
  const turns = points.map((a, i) => { const b = points[(i + 1) % points.length], c = points[(i + 2) % points.length]; return cross({ x: b.x - a.x, y: b.y - a.y }, { x: c.x - b.x, y: c.y - b.y }); });
  return turns.every(t => t >= -1e-6) || turns.every(t => t <= 1e-6);
}

/** The glints one obstacle shows under `light`: short strokes just inside its lit edges, each as strong as the light there. */
export function glints(o, light) {
  const gloss = glossOf(o);
  if (!gloss) return [];
  const points = outline(shapeOf(o)), marks = [], INSET = gloss.inset ?? 3;
  // Which way round the outline runs says which side of an edge is out, on a concave outline too.
  const turn = Math.sign(points.reduce((n, p, i) => n + cross(p, points[(i + 1) % points.length]), 0));
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length], length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 2 * INSET + 1) return;
    const along = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    const out = { x: along.y * turn, y: -along.x * turn };
    const facing = out.x * FROM.x + out.y * FROM.y;
    if (facing <= 0.2) return;
    const at = d => ({ x: a.x + along.x * d - out.x * INSET, y: a.y + along.y * d - out.y * INSET });
    const pieces = Math.ceil((length - 2 * INSET) / STEP), step = (length - 2 * INSET) / pieces;
    for (let n = 0; n < pieces; n++) {
      const from = at(INSET + n * step), to = at(INSET + (n + 1) * step), { color, strength } = lightHue(light((from.x + to.x) / 2, (from.y + to.y) / 2));
      const alpha = Math.min(1, gloss.share * strength * facing * 2);
      if (alpha >= FAINTEST) marks.push({ from, to, color: mix(color, 0xffffff, WHITEN), alpha, width: gloss.width });
    }
  });
  return marks;
}

/** A convex polygon's part between two slanted lines, `from` and `to` along the diagonal. */
function band(points, from, to) {
  const s = p => (p.x + p.y) * Math.SQRT1_2;
  for (const [limit, side] of [[from, 1], [to, -1]]) {
    const kept = [];
    points.forEach((a, i) => {
      const b = points[(i + 1) % points.length], da = (s(a) - limit) * side, db = (s(b) - limit) * side;
      if (da >= 0) kept.push(a);
      if (da >= 0 !== db >= 0) { const t = da / (da - db); kept.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }); }
    });
    points = kept;
  }
  return points;
}

/** The slanted sheen across a broad glossy surface: polygons, each in the colour of the light on it. A concave one has only its glints. */
export function sheens(o, light) {
  const gloss = glossOf(o);
  if (!gloss) return [];
  const { x, y, w, h } = bounds(shapeOf(o)), inset = gloss.inset ?? 3;
  if (Math.min(w, h) < SHEEN.broad || !convex(outline(shapeOf(o)))) return [];
  const cx = x + w / 2, cy = y + h / 2;
  const points = outline(shapeOf(o)).map(p => ({ x: cx + (p.x - cx) * (1 - 2 * inset / w), y: cy + (p.y - cy) * (1 - 2 * inset / h) }));
  const along = points.map(p => (p.x + p.y) * Math.SQRT1_2), low = Math.min(...along), length = Math.max(...along) - low, marks = [];
  const count = Math.max(1, Math.round(length / SHEEN.every));
  for (let n = 0; n < count; n++) for (const [offset, wide] of SHEEN.bands) {
    const from = low + length * (n + 0.35) / count + offset, shape = band(points, from, from + wide);
    if (shape.length < 3) continue;
    const { color, strength } = lightHue(light(shape.reduce((sum, p) => sum + p.x, 0) / shape.length, shape.reduce((sum, p) => sum + p.y, 0) / shape.length));
    const alpha = gloss.share * strength * SHEEN.alpha;
    if (alpha >= FAINTEST) marks.push({ points: shape, color: mix(color, 0xffffff, WHITEN), alpha });
  }
  return marks;
}

/** Record every glint and sheen over the lit tiles. */
export function recordGlints(cache, obstacles, light) {
  for (const o of obstacles) for (const { points, color, alpha } of sheens(o, light)) {
    const { x, y, w, h } = bounds({ kind: 'polygon', x: 0, y: 0, points }), g = cache.recordSign(x, y, x + w, y + h);
    g.fillStyle(color, alpha); g.fillPoints(points, true);
  }
  for (const o of obstacles) for (const { from, to, color, alpha, width } of glints(o, light)) {
    const g = cache.recordSign(Math.min(from.x, to.x) - width, Math.min(from.y, to.y) - width, Math.max(from.x, to.x) + width, Math.max(from.y, to.y) + width);
    g.lineStyle(width, color, alpha); g.lineBetween(from.x, from.y, to.x, to.y);
  }
}
