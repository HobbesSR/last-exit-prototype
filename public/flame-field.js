import { clearDepth, fieldPath, point, tongue } from './attack-field.js';
import { HUNTER_FX as fx } from './effect-recipes.js';
import { silhouetteWidth } from './silhouette-pen.js';

// Ripples travel down the cone and fade out at its sides. Preserve the caster's
// corner samples within each tongue instead of connecting tips across a wall.
export function drawPlume(g, field, tick, fine) {
  const f = fx.fire;
  const t = tick * f.rate;
  const reach = (u, phase) => {
    const wave = Math.sin(u * 19 - t + phase) + .52 * Math.sin(u * 33 + t * 1.63);
    return Math.max(0, Math.min(1, f.reach - .24 * u * u + f.swing * wave));
  };
  const layer = (color, opacity, scale, phase) => {
    const path = fieldPath(field, ray => ray.length * scale * reach(ray.u, phase));
    g.fillStyle(color, opacity).fillPoints(path, true);
  };
  layer(fx.orange, f.heat, 1, Math.PI);
  layer(fx.orange, f.plume, 1, 0);
  layer(fx.gold, f.middle, f.mid, 1.2);
  if (!fine) return;
  layer(fx.cream, f.root, f.core, 2.3);
  // Detached, staggered tongues. Sample the presentation clock so a seek or
  // paused frame reproduces every ember without a particle pool or game RNG.
  for (let i = 0; i < f.sparks; i++) {
    const age = (tick / f.cycle + i * .618) % 1;
    const u = .87 * Math.sin(i * 4.45) + .06 * Math.sin(t + i);
    const angle = field.heading + field.half * u;
    const d = field.range * (.35 + .64 * age);
    const width = f.width * (1.3 - age);
    const length = f.fleck * (1.4 - age);
    if (d + length > clearDepth(field, u, width / (field.half * d))) continue;
    tongue(g, point(field, angle, d), angle + .15 * Math.sin(t + i), length, width,
      i % 3 === 0 ? fx.cream : fx.gold, Math.sin(age * Math.PI));
  }
}

export function drawFlameField(g, trap, flame, view) {
  const { zoom = 1, tick = 0 } = view;
  const field = view.fields.cone(trap, trap.heading || 0, flame.range, Math.acos(flame.cone), trap.id);
  if (trap.firing) {
    drawPlume(g, field, tick, zoom > .5);
    return;
  }
  const warning = fx.warning;
  const limit = fieldPath(field, ray => ray.length);
  const pen = silhouetteWidth(zoom);
  g.fillStyle(fx.gold, warning.fill).fillPoints(limit, true);
  g.lineStyle(pen, fx.ink, warning.edge).strokePoints(limit, true);
  const stripe = fieldPath(field, ray => ray.length - warning.inset);
  g.lineStyle(pen * .72, fx.gold, warning.edge).strokePoints(stripe, true);
  if (zoom <= .5) return;
  for (let i = 0; i < warning.teeth; i++) {
    const u = (i + .5) * 2 / warning.teeth - 1;
    const angle = field.heading + field.half * u;
    if (clearDepth(field, u, warning.width / (field.half * field.range)) < field.range) continue;
    tongue(g, point(field, angle, field.range - 6), angle + Math.PI, warning.depth, warning.width, fx.gold, 1);
  }
}
