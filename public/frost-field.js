import { lineClear } from '../shared/sight.ts';
import { clearDepth, extent, fieldPath, point } from './attack-field.js';
import { drawShard } from './effect-drawer.js';
import { CRYSTAL, HUNTER_FX as fx } from './effect-recipes.js';

export function drawSpray(g, field, tick, fine) {
  const s = fx.spray;
  const mist = fieldPath(field, ray => ray.length * (.86 + .13 * Math.sin(tick + ray.u * 11)));
  g.fillStyle(fx.ice, s.mist).fillPoints(mist, true);
  const core = fieldPath(field, ray => ray.length * s.core * (1 + .25 * Math.cos(tick - ray.u * 8)));
  g.fillStyle(fx.snow, s.mist * 3).fillPoints(core, true);
  for (let i = 0; i < s.count; i += fine ? 1 : 2) {
    const age = (tick / s.cycle + i * .618) % 1;
    const u = .82 * Math.sin(i * 1.73) + .09 * Math.sin(age * 6 + i);
    const angle = field.heading + field.half * u;
    const d = field.range * (.14 + .84 * age);
    const width = s.width * (.6 + age), length = s.size * (1.35 - age);
    const drift = field.muzzle ? fx.pose.gripY * (1 - age) ** 2 : 0;
    const depth = clearDepth(field, u, (s.puff + drift) / (field.half * d));
    if (d + Math.max(length, s.puff) + drift > depth) continue;
    const root = point(point(field, angle, d), field.heading + Math.PI / 2, drift);
    const alpha = Math.sin(Math.PI * age) * s.opacity;
    if (i % 3 === 0) {
      if (fine) g.fillStyle(fx.ice, alpha * .22).fillCircle(root.x, root.y, s.puff);
      g.fillStyle(fx.snow, alpha).fillCircle(root.x, root.y, width * .65);
    } else {
      drawShard(g, root, angle, length, width, alpha);
    }
  }
}

// The hit is instantaneous. Its short-lived wake has no access to target
// locations. Only known cover can shorten the path of the visible lance.
export function drawSpike(g, map, at, hunter, age, ticks, pen) {
  const s = fx.spike, angle = hunter.attackAim;
  const reach = extent(map, at, angle, hunter.reach);
  const tip = Math.min(reach, fx.pose.nozzle + s.speed * (age + 1));
  const tail = Math.max(fx.pose.nozzle, tip - s.length);
  if (tip <= tail) return;
  const alpha = Math.min(1, (ticks - age) / s.fade);
  const muzzle = point(point(at, angle, fx.pose.nozzle), angle + Math.PI / 2, fx.pose.gripY);
  const root = point(at, angle, tail);
  if (lineClear(map, at, muzzle) && lineClear(map, muzzle, root)) {
    g.lineStyle(s.trail, fx.ice, .72 * alpha * (1 - age / ticks)).lineBetween(muzzle.x, muzzle.y, root.x, root.y);
  }
  drawShard(g, root, angle, tip - tail, Math.min(s.width, (tip - tail) / 3), alpha, pen);
}

export function drawColdFront(g, fields, h, tick, tuning, pen, fine) {
  const at = { x: h.waveX, y: h.waveY }, w = fx.wave;
  const field = fields.cone(at, h.waveAim, tuning.waveRange, Math.acos(tuning.waveCos));
  const age = (tick - h.ultimateAt + 1) / Math.max(1, h.ultimateUntil - h.ultimateAt);
  const radius = tuning.waveRange * Math.min(1, age);
  // Trail the advancing edge. As it crosses a wall the band pinches shut.
  const band = (color, alpha, width, uneven = 0) => {
    const path = fieldPath(field, () => radius,
      ray => radius - width - uneven * Math.sin(ray.u * w.teeth + tick));
    g.fillStyle(color, alpha).fillPoints(path, true);
  };
  band(CRYSTAL.side, .32, w.trail, w.swing);
  band(fx.ink, w.edge, w.width + pen);
  band(fx.ice, w.opacity, w.width);
  band(fx.snow, 1, pen);
  for (let i = 0; i < w.teeth; i += fine ? 1 : 2) {
    const u = (i + .5) * 2 / w.teeth - 1;
    const angle = field.heading + field.half * u;
    const length = Math.min(radius * .68, w.tooth + w.swing * Math.sin(i * 2.4 + tick * .65));
    const width = Math.min(w.root, radius * field.half / w.teeth);
    if (radius > clearDepth(field, u, width / (field.half * (radius - length)))) continue;
    drawShard(g, point(field, angle, radius - length), angle, length, width, w.opacity);
  }
}

/** Facets wrap the costume while its identity colors and health stay legible. */
export function drawIceShell(g, tick) {
  const f = fx.frost, center = { x: 0, y: 0 };
  const corners = [];
  for (let i = 0; i < f.facets; i++) {
    const angle = Math.PI * (2 * i + .25) / f.facets;
    corners.push(point(center, angle, f.radius + (i % 2 ? 3 : 0)));
  }
  g.lineStyle(4, fx.ink, f.edge).strokePoints(corners, true);
  g.fillStyle(fx.ice, f.shell).fillPoints(corners, true);
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i], b = corners[(i + 1) % corners.length];
    const seam = { x: (a.x + b.x) * .26, y: (a.y + b.y) * .26 };
    g.fillStyle(i % 2 ? fx.snow : CRYSTAL.side, .45 + f.flare * Math.sin(tick * .36 + i));
    g.fillPoints([a, b, seam], true);
  }
  g.lineStyle(2, fx.snow, f.edge).strokePoints(corners, true);
}
