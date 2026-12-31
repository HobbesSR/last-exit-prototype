import { EFFECT_LIFE } from '../shared/simulation/rules.ts';
import { mix } from './palette.js';
import { CRYSTAL, GLOW } from './effect-recipes.js';
import { fieldPath } from './attack-field.js';

export const effectRemaining = (life, alpha) => Math.min(1, Math.max(0, life - alpha) / EFFECT_LIFE);

export function sampleTrack(track, remaining) {
  return Array.isArray(track) ? track[1] + (track[0] - track[1]) * remaining : track;
}

export function sampleColour(track, age) {
  if (!Array.isArray(track)) return track;
  if (age <= track[0][0]) return track[0][1];
  for (let i = 1; i < track.length; i++) {
    const [end, to] = track[i];
    if (age > end) continue;
    const [start, from] = track[i - 1];
    return mix(from, to, (age - start) / (end - start));
  }
  return track.at(-1)[1];
}

// Broken impact edge. Bake the three unequal groups once. The open gaps
// distinguish spent contact from a continuous area that can still hurt.
const fragments = [0, 0.34, 0.73, 1.09, 1.96, 2.31, 2.67, 3.75, 4.13, 4.47, 4.83, 5.18]
  .map(angle => ({ x: Math.cos(angle), y: Math.sin(angle) }));

// Eight knots meet the spokes. The thread bows towards the centre between knots.
// Use the same silhouette on the nest and on the brief snare at the hit position.
const strand = Array.from({ length: 32 }, (_, i) => {
  const angle = i * Math.PI / 16;
  const radius = [1, 0.86, 0.82, 0.86][i % 4];
  return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) };
});
const thread = strand.map(() => ({ x: 0, y: 0 }));

// A long cut face, dark underside and a sliver of reflected light. The same
// cut appears in the spray, the spike and the fragments that fly off a shatter.
export function drawShard(g, root, angle, length, width, alpha, pen = 0) {
  const dx = Math.cos(angle), dy = Math.sin(angle);
  const vertex = (along, across) => ({
    x: root.x + dx * along * length - dy * across * width,
    y: root.y + dy * along * length + dx * across * width,
  });
  const tip = vertex(1, 0), left = vertex(.28, -1), right = vertex(.4, 1);
  const hull = [root, left, tip, right];
  if (pen) g.lineStyle(pen * 2, CRYSTAL.edge, alpha).strokePoints(hull, true);
  g.fillStyle(CRYSTAL.side, alpha).fillPoints(hull, true);
  g.fillStyle(CRYSTAL.light, alpha).fillPoints([root, left, tip], true);
  if (pen) {
    g.fillStyle(CRYSTAL.face, alpha).fillPoints([root, vertex(.38, -.22), tip, vertex(.42, .46)], true);
    g.fillStyle(CRYSTAL.shine, alpha).fillPoints([left, vertex(.32, -.52), tip], true);
  }
}

// The clipped rays form a fan. A short ray ends at a brighter part of the
// flash, so an obstruction never casts a dark stripe back towards the lens.
function drawField(g, field, colour, alpha, sourceColour, sourceAlpha) {
  const points = fieldPath(field, ray => ray.length);
  if (!g.scene?.game?.renderer?.gl) {
    // Phaser's Canvas renderer only supports solid fills.
    g.fillPoints(points, true);
    return;
  }
  let previousColour, previousAlpha;
  for (let i = 0; i < field.rays.length; i++) {
    const fraction = field.rays[i].length / field.range;
    const tint = mix(sourceColour, colour, fraction);
    const opacity = sourceAlpha + (alpha - sourceAlpha) * fraction;
    if (i) {
      g.fillGradientStyle(sourceColour, previousColour, tint, tint, sourceAlpha, previousAlpha, opacity, opacity);
      g.fillTriangle(field.x, field.y, points[i - 1].x, points[i - 1].y, points[i].x, points[i].y);
    }
    previousColour = tint;
    previousAlpha = opacity;
  }
}

// Layers are local to the supplied anchor. A line ends there and starts at the
// authorized source, or trails along the projected velocity. No retained clock.
export function drawEffect(g, layers, point, { remaining = 1, radius = 1, angle = 0, source, field, zoom = 1, lowLod, pen } = {}) {
  const { x, y } = point;
  for (const layer of layers) {
    if (layer.detail && lowLod) continue;
    const colour = sampleColour(layer.colour, 1 - remaining);
    const alpha = sampleTrack(layer.alpha ?? 1, remaining);
    const size = radius * sampleTrack(layer.scale ?? 1, remaining);
    if (layer.width) g.lineStyle(pen && layer.pen ? pen : layer.width / zoom, colour, alpha);
    else g.fillStyle(colour, alpha);
    switch (layer.shape) {
      case 'disc':
        g.fillCircle(x + (layer.x ?? 0), y + (layer.y ?? 0), size);
        break;
      case 'ring':
        g.strokeCircle(x, y, size);
        break;
      case 'line':
        if (source) g.lineBetween(source.x, source.y, x, y);
        else g.lineBetween(x, y, x - point.dx * layer.trail, y - point.dy * layer.trail);
        break;
      case 'wake': {
        // Keep the wide end at the moving point at every detail level.
        const speed = Math.sqrt(point.dx * point.dx + point.dy * point.dy);
        const half = (layer.pen && pen ? pen : 3) * 0.8;
        if (speed * layer.trail < half) {
          g.fillCircle(x, y, half);
          break;
        }
        const nx = -point.dy * half / speed, ny = point.dx * half / speed;
        g.fillTriangle(x + nx, y + ny, x - nx, y - ny,
          x - point.dx * layer.trail, y - point.dy * layer.trail);
        break;
      }
      case 'field':
        drawField(g, field, colour, alpha, layer.sourceColour, sampleTrack(layer.sourceAlpha, remaining));
        break;
      case 'cone':
        g.fillTriangle(x, y,
          x + Math.cos(angle - layer.spread) * size, y + Math.sin(angle - layer.spread) * size,
          x + Math.cos(angle + layer.spread) * size, y + Math.sin(angle + layer.spread) * size);
        break;
      case 'fragments':
        for (let i = 1; i < fragments.length; i++) {
          if (i === 4 || i === 7) continue;
          const a = fragments[i - 1], b = fragments[i];
          g.lineBetween(x + a.x * size, y + a.y * size, x + b.x * size, y + b.y * size);
        }
        break;
      case 'shards':
        for (let i = 0; i < layer.count; i += lowLod ? 2 : 1) {
          const a = i * 2 * Math.PI / layer.count + layer.spread * Math.sin(i * 4);
          const d = size * (.58 + .26 * Math.cos(i * 2.5));
          const scale = .75 + .25 * Math.sin(i * 1.7);
          const rotation = a + layer.tumble * Math.sin(i) * (1 - remaining);
          const root = { x: x + Math.cos(a) * d, y: y + Math.sin(a) * d };
          drawShard(g, root, rotation, radius * layer.length * scale * (.6 + remaining * .4),
            radius * layer.widthRatio * scale, alpha, lowLod ? 0 : (pen ?? 0) * .55);
        }
        break;
      case 'strand':
        for (let i = 0; i < strand.length; i++) {
          thread[i].x = x + strand[i].x * size;
          thread[i].y = y + strand[i].y * size;
        }
        g.strokePoints(thread, true);
        if (layer.ends) {
          // Pull from the four diagonal knots, clear of the name and health bar.
          const outer = radius * layer.ends;
          for (let i = 4; i < strand.length; i += 8) {
            g.lineBetween(thread[i].x, thread[i].y, x + strand[i].x * outer, y + strand[i].y * outer);
          }
        }
        break;
      case 'spokes': {
        let turn = angle;
        if (layer.spin) turn += (x + y) * layer.spin;
        const step = (layer.diameter ? Math.PI : 2 * Math.PI) / layer.count;
        for (let i = 0; i < layer.count; i++) {
          const dx = Math.cos(turn + i * step) * size, dy = Math.sin(turn + i * step) * size;
          g.lineBetween(layer.diameter ? x - dx : x, layer.diameter ? y - dy : y, x + dx, y + dy);
        }
        break;
      }
      default: throw new Error('Unknown effect shape ' + layer.shape);
    }
  }
}

// Reuse the polygon vertices across all additive glows in a frame.
const unit = Array.from({ length: GLOW.sides }, (_, i) => {
  const angle = i * 2 * Math.PI / GLOW.sides;
  return { x: Math.cos(angle), y: Math.sin(angle) };
});
const scratch = unit.map(() => ({ x: 0, y: 0 }));

export function drawGlow(g, light) {
  g.fillStyle(light.tint, light.strength / GLOW.steps);
  if (light.cut) {
    for (const path of light.cut.paths) g.fillPoints(path, true);
    return;
  }
  for (let i = 0; i < GLOW.steps; i++) {
    const r = light.radius * (GLOW.steps - i) / GLOW.steps;
    for (let k = 0; k < unit.length; k++) {
      scratch[k].x = light.x + unit[k].x * r;
      scratch[k].y = light.y + unit[k].y * r;
    }
    g.fillPoints(scratch, true);
  }
}
