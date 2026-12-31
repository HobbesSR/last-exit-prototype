// Event-driven theatrical light (29.4 "Event light", 41.2, #594). Presentation only: turns the
// viewer's projected frame (effects, shots, firing traps) into a short, bounded list of flat glows
// drawn in a dynamic layer beneath actors and items. Never rebuilds static tiles, never reads
// simulation state beyond the projection, and never consumes RNG or allocates IDs.

import { drawGlow, effectRemaining, sampleTrack } from './effect-drawer.js';
import { EVENT_LIGHT_TINTS, SHOT_LIGHT as SHOT, FLAME_LIGHT as FLAME, GLOW } from './effect-recipes.js';
import { lineClear } from '../shared/sight.ts';
import { extent, fieldPath } from './attack-field.js';

export { EVENT_LIGHT_TINTS };

/**
 * Bounds for the dynamic light layer. `max` caps the glows drawn per frame; `peak` is the strongest
 * additive alpha of a glow's core; `radius` caps how far one event can light.
 */
export const EVENT_LIGHT = Object.freeze({ max: 12, peak: 0.18, radius: 240, minRadius: 72 });

const order = (a, b) => b.strength - a.strength || (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0);

// A jet holds its glow against the same walls as its flame. Reuse its four
// silhouettes until a change of map or known gate invalidates the field.
const glowCuts = new WeakMap();
function jetGlow(fields, light) {
  const field = fields.cone(light, 0, light.radius, Math.PI, light.id);
  if (glowCuts.has(field)) return glowCuts.get(field);
  const cut = field.rays.some(ray => ray.length < light.radius) ? {
    map: fields.map,
    paths: Array.from({ length: GLOW.steps }, (_, i) =>
      fieldPath(field, () => light.radius * (GLOW.steps - i) / GLOW.steps)),
  } : null;
  glowCuts.set(field, cut);
  return cut;
}

/**
 * Glows for one rendered frame, strongest first, at most `max`.
 *
 * Privacy (29.4 "Protect information and identity"): effects and shots reach the client by range,
 * not by sight, so every source must pass `lit(x, y)`, the same rule that decides whether the
 * renderer draws the effect itself. An unseen event never lights anything, even where its glow
 * would fall inside the viewer's sight.
 *
 * The result depends only on the frame and `alpha`, so it needs no reset on seek, cut or view change.
 */
export function resolveEventLights(frame, { lighting = true, lit = () => true, inView = () => true, alpha = 0, fields, max = EVENT_LIGHT.max } = {}) {
  if (lighting === false || !frame) return [];
  const lights = [];
  // `source` is the point the renderer tests to draw the event; the glow may sit elsewhere.
  const add = (id, x, y, radius, tint, strength, source = { x, y }) => {
    if (strength <= 0 || !lit(source.x, source.y) || !inView(x, y, radius)) return;
    const light = { id, x, y, radius, tint, strength: Number((EVENT_LIGHT.peak * strength).toFixed(4)) };
    lights.push(light);
    return light;
  };
  for (const e of frame.effects || []) {
    const tint = EVENT_LIGHT_TINTS[e.kind];
    if (tint === undefined) continue;
    const radius = Math.min(EVENT_LIGHT.radius, Math.max(EVENT_LIGHT.minRadius, (e.radius || 0) * GLOW.radiusScale));
    add(`fx:${e.id}`, e.x, e.y, radius, tint, sampleTrack(GLOW.alpha, effectRemaining(e.life, alpha)));
  }
  for (const b of frame.projectiles || []) {
    if (b.tool === 'throwing-star') continue;
    add(`shot:${b.id}`, b.x + (b.dx || 0) * alpha, b.y + (b.dy || 0) * alpha, SHOT.radius, SHOT.tint, SHOT.strength);
  }
  for (const trap of frame.traps || []) {
    if (trap.kind !== 'flame' || !trap.firing || trap.spent) continue;
    // The source is the nozzle, which is all the renderer tests before drawing the jet; the glow
    // sits a little way down the jet, so a seen flame firing into a wall still lights its side.
    const heading = trap.heading || 0;
    const reach = fields ? extent(fields.map, trap, heading, FLAME.reach) : FLAME.reach;
    const glow = add(`trap:${trap.id}`, trap.x + Math.cos(heading) * reach, trap.y + Math.sin(heading) * reach,
      FLAME.radius, FLAME.tint, FLAME.strength, trap);
    if (glow && fields) glow.cut = jetGlow(fields, glow);
  }
  lights.sort(order);
  return lights.length > max ? lights.slice(0, max) : lights;
}

/** Draw glows additively (the layer's blend mode is ADD). */
export function drawEventLights(g, lights) {
  g.clear();
  for (const light of lights) drawGlow(g, light);
}

const STEPS = GLOW.steps;

/** The light `drawEventLights` adds at a point, as an [r, g, b] lift, summed over glows. */
export function eventLightAt(lights, x, y) {
  let r = 0, g = 0, b = 0;
  for (const light of lights) {
    const d = Math.hypot(x - light.x, y - light.y);
    let discs = 0;
    for (let i = 0; i < STEPS; i++) if (d < light.radius * (STEPS - i) / STEPS) discs++;
    if (!discs || (light.cut && !lineClear(light.cut.map, light, { x, y }))) continue;
    const a = light.strength * discs / STEPS;
    r += (light.tint >> 16 & 255) * a; g += (light.tint >> 8 & 255) * a; b += (light.tint & 255) * a;
  }
  return [r, g, b];
}

/**
 * Lift a color drawn above the light layer by the light beneath it, so a prop brightens with the
 * ground it stands on instead of losing separation from it (29.4 virtual lighting).
 */
export function liftByEventLight(color, lift) {
  if (!lift[0] && !lift[1] && !lift[2]) return color;
  const ch = (shift, add) => Math.min(255, Math.round((color >> shift & 255) + add));
  return ch(16, lift[0]) << 16 | ch(8, lift[1]) << 8 | ch(0, lift[2]);
}
