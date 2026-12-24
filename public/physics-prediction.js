import { bodyRelations, mergeGateGeometry } from '../shared/relational-frame.ts';
import { initCore } from '../shared/core.ts';
import { TOOL_SLOT } from '../shared/equipment.ts';
import { setupBody } from '../shared/physics/body-spec.ts';
import { createPredictor } from '../shared/physics/predictor-core.ts';
import { buildPhysicsGeometry, physicsGate } from '../shared/simulation/physics-geometry.ts';
import { motorSurfaces, motorTuning } from '../shared/motor-core.ts';

const still = { vx: 0, vy: 0 };

/**
 * The local player's movement, predicted by the core (29.2). This turns the frames and inputs the client has into the core's
 * records, and gathers what each frame corrected for the eye (25). No inventory, damage or joint owner is imported.
 */
export async function createPhysicsPrediction(map, playerId) {
  const core = await initCore();
  const wall = spec => setupBody({ ...spec, mapGeometry: true });
  const predictor = createPredictor(core, { walls: buildPhysicsGeometry(map).map(wall),
    gates: (map.gates ?? []).map(gate => setupBody(physicsGate(gate))), surfaces: motorSurfaces(map.motorSurfaces) });
  let authority, value, last = null, frames = 0, corrections = 0, error = null, replayed = 0;
  let conceal = { x: 0, y: 0 }, placed = false;

  /** Solid bodies the player sees: a prop, a container or another player, but never loot. */
  const others = (frame, own) => frame.bodies.filter(b => b !== own && b.owner?.kind !== 'item' && b.itemId === undefined)
    .map(b => setupBody({ id: String(b.id), kind: 'static', shape: b.shape, x: b.x, y: b.y, angle: b.angle, friction: 0 }));
  function show(predicted) {
    if (!predicted) return value;
    last = predicted; replayed = predicted.replayed;
    if (predicted.correction) {
      const { by: [x, y], cause } = predicted.correction;
      corrections++;
      if (cause === 'placed') { placed = true; conceal = { x: 0, y: 0 }; }
      else if (cause !== 'world') conceal = { x: conceal.x + x, y: conceal.y + y };
    }
    return value = { ...authority, x: predicted.at[0], y: predicted.at[1] };
  }
  function correct(frame) {
    if (last && frame.tick <= frames) return value;
    const player = frame.players.find(p => p.id === playerId), motor = frame.predictionMotor;
    const own = player && bodyRelations(frame.bodies).byActor(player.playerIdx ?? playerId);
    if (!player) return value;
    authority = player; frames = frame.tick;
    const body = motor && player.status === 'active' && Number.isFinite(own?.vx) && Number.isFinite(own?.vy) ? own : null;
    const dashes = player.inventory?.[TOOL_SLOT]?.tool === 'dash';
    const predicted = predictor.correct({
      tick: frame.tick, spent: player.lastSeq >= 0 ? player.lastSeq : null, kind: player.role, at: [body?.x ?? player.x, body?.y ?? player.y],
      body: body && { id: body.id, generation: body.generation, placed: Boolean(body.discontinuity),
        spec: setupBody({ ...still, id: 'own', kind: 'actor', shape: body.shape, x: body.x, y: body.y, angle: body.angle, vx: body.vx, vy: body.vy,
          friction: 0, restitution: 0, mass: 1, maxSpeed: motor.maxSpeed }) },
      tethered: Boolean(frame.predictionTethered || frame.tethers?.some(t => t.a === own?.id || t.b === own?.id)),
      tuning: motorTuning(motor ?? { acceleration: 0, braking: 0 }), boost: player.boost ?? 0, stun: player.stun ?? 0,
      dash: player.dash ?? null, fling: player.fling ? { until: player.fling.until, velocity: [player.fling.vx, player.fling.vy] } : null, dashReadyAt: dashes ? frame.tick + (player.cooldown ?? 0) : null, selected: player.selectedSlot ?? 0,
      closedGates: mergeGateGeometry(map, frame.gates).flatMap((gate, i) => gate.open ? [] : [i]),
      others: body ? others(frame, own) : [] });
    error = predicted.error;
    return show(predicted);
  }
  return {
    correct,
    input: ({ seq, tick, x, y, aim = 0, sneak = false, skill = false, slot, drop = false }) =>
      // As the room reads it (`spent`, rust/room/src/intake.rs): a slot sent with a drop is the one dropped, not a selection.
      show(predictor.input({ seq, tick, movement: [x ?? 0, y ?? 0], aim, sneak: Boolean(sneak), skill: Boolean(skill),
        slot: drop ? null : slot ?? null, drop: !drop ? null : slot === undefined ? { kind: 'selected' } : { kind: 'slot', slot } })),
    value: () => value,
    /**
     * What to hide of the corrections since the last call: how far they moved the player by being wrong, and whether the
     * server put them somewhere instead. One it knew better than the client (a shove, a blast) is left to be seen.
     */
    takeCorrection() {
      const taken = { x: conceal.x, y: conceal.y, placed };
      conceal = { x: 0, y: 0 }; placed = false;
      return taken;
    },
    stats: () => ({ hold: last?.hold ?? null, tick: last?.tick ?? null, replayed, corrections, error }),
    dispose: predictor.dispose,
  };
}
