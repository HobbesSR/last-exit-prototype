import { mix } from './palette.js';
import { GLOW } from './effect-recipes.js';

// Simulation events start with twelve ticks left (shared/simulation/event-records.ts).
export const effectRemaining = (life, alpha) => Math.min(1, Math.max(0, life - alpha) / 12);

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

// Layers are local to the supplied anchor. A line ends there and starts at the
// authorized source, or trails along the projected velocity. No retained clock.
export function drawEffect(g, layers, point, { remaining = 1, radius = 1, angle = 0, source, zoom = 1, lowLod, now } = {}) {
  const { x, y } = point;
  for (const layer of layers) {
    if (layer.detail && lowLod) continue;
    const colour = sampleColour(layer.colour, 1 - remaining);
    const alpha = sampleTrack(layer.alpha ?? 1, remaining);
    const size = radius * sampleTrack(layer.scale ?? 1, remaining);
    if (layer.width) g.lineStyle(layer.width / zoom, colour, alpha);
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
      case 'cone':
        g.fillTriangle(x, y,
          x + Math.cos(angle - layer.spread) * size, y + Math.sin(angle - layer.spread) * size,
          x + Math.cos(angle + layer.spread) * size, y + Math.sin(angle + layer.spread) * size);
        break;
      case 'spokes': {
        let turn = angle;
        if (layer.spin) turn += (x + y) * layer.spin;
        if (layer.msPerRadian) turn += now / layer.msPerRadian;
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
  for (let i = 0; i < GLOW.steps; i++) {
    const r = light.radius * (GLOW.steps - i) / GLOW.steps;
    for (let k = 0; k < unit.length; k++) {
      scratch[k].x = light.x + unit[k].x * r;
      scratch[k].y = light.y + unit[k].y * r;
    }
    g.fillPoints(scratch, true);
  }
}
