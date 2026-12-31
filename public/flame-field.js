import { CONTENT_ID, contentById, defaultContent } from '/shared/simulation/content.ts';
import { resolveArtRole } from './appearance.js';
import { silhouetteWidth } from './silhouette-pen.js';

const segments = 16;
const warning = resolveArtRole('effect.warning');
const fire = resolveArtRole('effect.blast');
const outline = resolveArtRole('effect.shell');
const flash = resolveArtRole('effect.flash');
let cachedId, cachedField;

// Phaser copies the coordinates to its command buffer. Each path keeps its local outline and
// one reusable world-space copy for all visible nozzles, including after a replay seek.
function path(local) {
  return { local, world: local.map(() => ({ x: 0, y: 0 })) };
}

function sector(range, halfAngle, inset) {
  const radius = range - inset;
  const angle = halfAngle - Math.asin(inset / radius);
  const arc = Array.from({ length: segments + 1 }, (_, i) => {
    const a = angle * (2 * i / segments - 1);
    return { x: radius * Math.cos(a), y: radius * Math.sin(a) };
  });
  return path([{ x: inset / Math.sin(halfAngle), y: 0 }, ...arc]);
}

function teeth(range, halfAngle) {
  return Array.from({ length: 5 }, (_, i) => {
    const a = (i - 2) * halfAngle * 0.4, c = Math.cos(a), s = Math.sin(a);
    const point = (x, y) => ({ x: c * x - s * y, y: s * x + c * y });
    return path([point(range - 5, -7), point(range - 23, 0), point(range - 5, 7)]);
  });
}

// Live and replay presentations name the shipped set. Unrecognised recordings
// have no client tuning, so use the same fallback as an unlabelled scene.
export function flameField(contentId = CONTENT_ID) {
  if (cachedField && cachedId === contentId) return cachedField;
  let content;
  try {
    content = contentById(contentId);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    content = defaultContent();
  }
  const { flame: { range, cone }, mine } = content.traps;
  const halfAngle = Math.acos(cone);
  // Keep the cuts in the jet inside the actual sector. The tips stop well short of
  // the far edge, leaving a clear band in which an actor and the limit both read.
  const jet = points => path(points.map(([u, v]) => ({ x: u * range, y: v * range * Math.sin(halfAngle) })));
  cachedId = contentId;
  cachedField = {
    mine: { blast: mine.blast, fuse: mine.fuse ?? 1 },
    range, boundary: sector(range, halfAngle, 0), stripe: sector(range, halfAngle, 4),
    teeth: teeth(range, halfAngle),
    jet: jet([[0.08, 0], [0.21, -0.14], [0.3, -0.1], [0.49, -0.24], [0.43, -0.07],
      [0.58, 0.02], [0.34, 0.06], [0.43, 0.17], [0.24, 0.11], [0.16, 0.09]]),
    heart: jet([[0.1, 0], [0.23, -0.07], [0.27, -0.02], [0.4, -0.04], [0.24, 0.06]]),
  };
  return cachedField;
}

function aim({ local, world }, x, y, cos, sin) {
  for (let i = 0; i < local.length; i++) {
    world[i].x = x + cos * local[i].x - sin * local[i].y;
    world[i].y = y + sin * local[i].x + cos * local[i].y;
  }
  return world;
}

export function drawFlameField(g, trap, field, zoom = 1) {
  const { x, y, heading = 0, firing } = trap;
  const cos = Math.cos(heading), sin = Math.sin(heading);
  const boundary = aim(field.boundary, x, y, cos, sin);
  g.fillStyle(firing ? fire : warning, firing ? 0.65 : 0.18);
  g.fillPoints(boundary, true);
  g.lineStyle(silhouetteWidth(zoom), outline, 1);
  g.strokePoints(boundary, true);
  g.lineStyle(zoom > 0.5 ? 3 : 5, firing ? flash : warning, 1);
  g.strokePoints(aim(field.stripe, x, y, cos, sin), true);
  if (firing) {
    g.fillStyle(warning, 1);
    g.fillPoints(aim(field.jet, x, y, cos, sin), true);
    g.fillStyle(flash, 1);
    g.fillPoints(aim(field.heart, x, y, cos, sin), true);
  } else if (zoom > 0.5) {
    g.fillStyle(warning, 1);
    for (const tooth of field.teeth) g.fillPoints(aim(tooth, x, y, cos, sin), true);
  }
}
