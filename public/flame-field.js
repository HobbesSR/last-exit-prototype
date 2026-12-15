import { CONTENT_ID, contentById, defaultContent } from '/shared/simulation/content.ts';
import { resolveArtRole } from './appearance.js';
import { silhouetteWidth } from './silhouette-pen.js';

const segments = 16;
const warning = resolveArtRole('effect.warning');
const fire = resolveArtRole('effect.blast');
let cachedId, cachedField;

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
  const { range, cone } = content.traps.flame;
  const halfAngle = Math.acos(cone);
  const arc = Array.from({ length: segments + 1 }, (_, i) => {
    const angle = halfAngle * (2 * i / segments - 1);
    return { x: range * Math.cos(angle), y: range * Math.sin(angle) };
  });
  cachedId = contentId;
  cachedField = { range, arc };
  return cachedField;
}

// Phaser copies point coordinates into its command buffer synchronously.
const points = Array.from({ length: segments + 2 }, () => ({ x: 0, y: 0 }));

export function drawFlameField(g, trap, field, zoom = 1) {
  const { x, y, heading = 0, firing } = trap;
  const cos = Math.cos(heading), sin = Math.sin(heading);
  points[0].x = x;
  points[0].y = y;
  for (let i = 0; i < field.arc.length; i++) {
    const local = field.arc[i], p = points[i + 1];
    p.x = x + cos * local.x - sin * local.y;
    p.y = y + sin * local.x + cos * local.y;
  }
  g.fillStyle(firing ? fire : warning, firing ? 0.66 : 0.17);
  g.fillPoints(points, true);
  g.lineStyle(silhouetteWidth(zoom), firing ? 0xffe098 : warning, firing ? 1 : 0.8);
  g.strokePoints(points, true);
}
