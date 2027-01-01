import { SILK } from './effect-recipes.js';
import { silhouetteWidth } from './silhouette-pen.js';

const between = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

// Render the warning on match time. The spider stays at home in the simulation
// until it can chase. Sight must sample the position the player actually sees.
export function spiderPose(trap, tick) {
  if (trap.emergeAt == null) return trap;
  const { seamA, seamB, crawlTicks } = trap.web;
  const mount = between(seamA, seamB, .5);
  const fraction = Math.max(0, Math.min(1, 1 - (trap.emergeAt - tick) / crawlTicks));
  const heading = Math.atan2(trap.homeY - mount.y, trap.homeX - mount.x);
  const at = between(mount, trap, fraction);
  const { steps, sway, turn } = SILK.crawl;
  const scuttle = Math.sin(fraction * steps * Math.PI);
  return {
    x: at.x - Math.sin(heading) * scuttle * sway,
    y: at.y + Math.cos(heading) * scuttle * sway,
    heading: heading + scuttle * turn,
    fraction,
  };
}

export function trapSightPoints(traps, tick, memory) {
  const points = [];
  for (const trap of traps) {
    if (!trap.web) { points.push(trap); continue; }
    const { seamA, seamB, footA, footB, trip } = trap.web;
    points.push(spiderPose(trap, tick), { x: trap.homeX, y: trap.homeY }, seamA, seamB, footA, footB, trip);
  }
  // A moving or omitted body may have left a remembered position in the viewer's sight.
  if (memory?.size) {
    const current = new Set(traps.map(trap => trap.id));
    for (const trap of memory.values()) {
      if (trap.kind === 'spider') points.push(spiderPose(trap, trap.lastSeenTick));
      else if (!current.has(trap.id)) points.push(trap);
    }
  }
  return points;
}

function loops(g, hub, pins, tension) {
  for (const scale of SILK.loops) {
    const ring = [];
    for (const [i, pin] of pins.entries()) {
      const next = pins[(i + 1) % pins.length];
      ring.push(between(hub, pin, scale));
      // Each short hanging thread straightens under tension.
      ring.push(between(hub, between(pin, next, .5), scale * (1 - SILK.sag * (1 - tension))));
    }
    g.strokePoints(ring, true);
  }
}

/** The floor silk and the mobile body can enter sight independently. The scene
 * clips this layer to the sight polygon, including partially exposed strands. */
export function drawSilk(g, trap, pose, view, lod) {
  const { seamA, seamB, footA, footB, trip } = trap.web;
  const anchors = [seamA, seamB, footB, footA];
  if (!view.nearView(trap.homeX, trap.homeY, 190)) return;
  if (!view.lit(trap.homeX, trap.homeY) && !view.lit(trip.x, trip.y)
      && !anchors.some(p => view.lit(p.x, p.y))) return;
  const warning = pose.fraction != null;
  const tension = warning ? Math.sin(Math.PI * pose.fraction) : 0;
  const thread = warning ? SILK.taut : view.shine(trap.homeX, trap.homeY, SILK.thread);
  const alpha = warning ? SILK.warning : SILK.rest;
  const pen = silhouetteWidth(view.zoom);
  const width = Math.max(pen * SILK.penScale, SILK.minPixels / view.zoom);
  g.setVisible(true);
  const edge = (thickness, color, opacity) => {
    g.lineStyle(thickness, color, opacity);
    g.strokePoints(anchors, true);
    g.lineBetween(footB.x, footB.y, trip.x, trip.y);
  };
  edge(pen, SILK.edge, alpha * SILK.edgeAlpha);
  edge(width, thread, alpha);
  if (lod === 'low') return;
  const { seam, floor, depth } = SILK.hub;
  const hub = between(between(seamA, seamB, seam), between(footA, footB, floor), depth);
  const detailed = lod === 'high' && Math.hypot(footA.x - footB.x, footA.y - footB.y) * view.zoom > 44;
  const pins = detailed ? [
    seamA, seamB, between(seamB, footB, SILK.pins.right), footB,
    ...SILK.pins.floor.map(position => between(footB, footA, position)),
    footA, between(footA, seamA, SILK.pins.left),
  ] : anchors;
  g.lineStyle(width, thread, alpha * SILK.strandAlpha);
  for (const pin of pins) g.lineBetween(hub.x, hub.y, pin.x, pin.y);
  if (detailed) loops(g, hub, pins, tension);
  const r = SILK.anchorRadius;
  g.fillStyle(warning ? SILK.knot : thread, alpha);
  for (const pin of [...anchors, trip]) g.fillCircle(pin.x, pin.y, r);
  if (warning) {
    const signal = between(trip, footB, pose.fraction);
    g.fillCircle(signal.x, signal.y, r * (1 + tension));
  }
}
