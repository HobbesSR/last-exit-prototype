import { bodyRelations } from '../shared/relational-frame.ts';

// The frame drawn at a playhead between two recorded or received ones. The live receive buffer
// (snapshot-buffer.js) and the replay timeline (replay-timeline.js) both read motion through here, so
// a replay moves as the live view did. It knows nothing of clocks or of where frames come from.

const lerp = (a, b, t) => a + (b - a) * t;
/** Shortest arc, so a heading crossing +-pi turns the short way instead of unwinding. */
export function lerpAngle(a, b, t) {
  let delta = (b - a) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return a + delta * t;
}

/** One player or trap: position and facing are interpolated, and `discrete` names the frame all else is read from. */
function interpolateRow(a, b, t, discrete) {
  if (!b || b === a) return a;
  return { ...(discrete === 'later' ? b : a), x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), heading: lerpAngle(a.heading ?? 0, b.heading ?? 0, t) };
}

/**
 * The frame at `tick`, from `a` at or before it and `b` at or after it (the same frame when held).
 *
 * `discrete` is the frame that state which cannot be interpolated — health, status, cloak — is read
 * from. The live view takes the later one, so gameplay feedback is not held back by its presentation
 * delay, and shows a player only that frame carries. A replay has no such delay: it takes the
 * earlier one, the tick on its clock, so nothing is shown before the recording says it happened.
 */
export function interpolateFrames(a, b, tick, { discrete = 'later' } = {}) {
  const t = b.tick === a.tick ? 0 : (tick - a.tick) / (b.tick - a.tick);
  // Held at either end of the buffer, nothing has elapsed since `a`, so anything the consumer
  // advances from alpha holds with it instead of running on past the last state actually received.
  const alpha = a === b ? 0 : tick - a.tick;
  const later = new Map((b.players || []).map(p => [p.id, p]));
  const players = (a.players || []).map(p => interpolateRow(p, later.get(p.id), t, discrete));
  // In the live view a player the earlier frame did not carry — newly in range, or newly revealed — is
  // shown at the later frame's position rather than withheld for a further two ticks.
  if (discrete === 'later') {
    const shown = new Set(players.map(p => p.id));
    for (const p of b.players || []) if (!shown.has(p.id)) players.push(p);
  }
  const laterTraps = new Map((b.traps || []).map(trap => [trap.id, trap]));
  const traps = (a.traps || []).map(trap => interpolateRow(trap, laterTraps.get(trap.id), t, discrete));
  // A physics projection is a complete authorized list. Its IDs and geometry are never inferred
  // from the simulation or a later frame. Skipped ticks and profile/lifecycle boundaries cut per
  // body, while an unrelated body appearing or disappearing need not interrupt existing motion.
  let bodies = a.bodies;
  let tethers = a.tethers;
  if (Array.isArray(a.bodies)) {
    const adjacent = b !== a && b.tick === a.tick + 1 && a.physicsProfile === b.physicsProfile &&
      Array.isArray(b.bodies) &&
      (a.tethers || []).length === (b.tethers || []).length &&
      (a.tethers || []).every((rope, i) => rope.id === b.tethers[i].id && rope.a === b.tethers[i].a && rope.b === b.tethers[i].b);
    const laterBodies = adjacent && Array.isArray(b.bodies) ? new Map(b.bodies.map(body => [body.id, body])) : null;
    bodies = a.bodies.map(body => {
      const next = laterBodies?.get(body.id);
      if (!next || next.kind !== body.kind || next.generation !== body.generation || next.discontinuity) return body;
      return { ...body, x: lerp(body.x, next.x, t), y: lerp(body.y, next.y, t), angle: lerpAngle(body.angle, next.angle, t) };
    });
    const shownBodies = new Set(bodies.map(body => body.id));
    tethers = (a.tethers || []).filter(tether => shownBodies.has(tether.a) && shownBodies.has(tether.b));
  }
  const relations = bodyRelations(bodies);
  const alignedPlayers = players.map(p => { const body = relations.byActor(p.playerIdx ?? p.id); return body ? { ...p, x: body.x, y: body.y } : p; });
  const items = bodies?.length ? (a.items || []).map(item => {
    const body = relations.byItem(item.id); return body ? { ...item, x: body.x, y: body.y } : item;
  }) : a.items;
  return { ...a, players: alignedPlayers, items, traps,
    ...(Array.isArray(a.bodies) ? { bodies, tethers } : {}),
    hazardX: a.hazardX == null ? a.hazardX : lerp(a.hazardX, b.hazardX ?? a.hazardX, t), alpha };
}
