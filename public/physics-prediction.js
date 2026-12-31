import { bodyRelations, mergeGateGeometry } from '../shared/relational-frame.ts';
import { initCore } from '../shared/core.ts';
import { TOOL_SLOT } from '../shared/equipment.ts';
import { setupBody } from '../shared/physics/body-spec.ts';
import { createPredictor } from '../shared/physics/predictor-core.ts';
import { buildPhysicsGeometry, physicsGate } from '../shared/simulation/physics-geometry.ts';
import { motorSurfaces, motorTuning } from '../shared/motor-core.ts';
import { contentById } from '../shared/simulation/content.ts';
import { KitId } from '../shared/simulation/tick-layout.generated.ts';
import { CardId } from '../shared/gladiator-cards.ts';

const still = { vx: 0, vy: 0 };

function hunterMotion(content, player, tick) {
  const { kit, build, hunter } = player;
  const profile = content?.kits[kit]?.profile;
  if (!profile || !hunter || !build) return null;
  const { jet, punch } = content.gladiators;
  const rank = card => build.cards.filter(id => id === card).length;
  return {
    drive: {
      kit: KitId[kit], profile, jet, punch, boostAim: hunter.boostAim, boostUntil: hunter.boostUntil,
      ultimateUntil: hunter.ultimateUntil, ultimateAt: hunter.ultimateAt, skillAt: hunter.skillAt,
      lungeUntil: hunter.lungeUntil, steeringRank: rank(CardId.THRUST_VANES),
      paceRank: rank(CardId.RUNNING_GEAR), brakeRank: rank(CardId.BRAKE_SHOES)
    },
    skillReadyAt: tick + (player.cooldown ?? 0), ultimateReadyAt: tick + build.ultimateCd,
    weaponReadyAt: tick + (player.attackCd ?? 0), lunges: hunter.lunges,
    followUntil: build.followUntil, triggerDown: build.triggerDown
  };
}

/**
 * The local player's movement, predicted by the core (29.2). This turns the frames and inputs the client has into the core's
 * records, and gathers what each frame corrected for the eye (25). No inventory, damage or joint owner is imported.
 */
export async function createPhysicsPrediction(map, playerId, contentId) {
  const core = await initCore();
  let content;
  if (contentId) {
    try { content = contentById(contentId); } catch { /* Unknown recorded content has no local kit tuning. */ }
  }
  const wall = spec => setupBody({ ...spec, mapGeometry: true });
  const predictor = createPredictor(core, {
    walls: buildPhysicsGeometry(map).map(wall),
    gates: (map.gates ?? []).map(gate => setupBody(physicsGate(gate))),
    surfaces: motorSurfaces(map.motorSurfaces),
    impacts: content?.gladiators?.impact ?? null,
  });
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
    value = { ...authority, x: predicted.at[0], y: predicted.at[1] };
    if (predicted.steering != null) value.steering = predicted.steering;
    return value;
  }
  function correct(frame) {
    if (last && frame.tick <= frames) return value;
    const player = frame.players.find(p => p.id === playerId), motor = frame.predictionMotor;
    const own = player && bodyRelations(frame.bodies).byActor(player.playerIdx ?? playerId);
    if (!player) return value;
    authority = player; frames = frame.tick;
    const body = motor && player.status === 'active' && Number.isFinite(own?.vx) && Number.isFinite(own?.vy) ? own : null;
    const dashes = player.inventory?.[TOOL_SLOT]?.tool === 'dash';
    const hunter = hunterMotion(content, player, frame.tick);
    const predicted = predictor.correct({
      webs: player.role === 'contestant' ? (frame.traps ?? []).flatMap(trap => trap.web ? [trap.web] : []) : [],
      hunter, frost: player.frost && content?.gladiators ? {
        chillThrough: player.chillThrough ?? [], slowPerMark: content.gladiators.ice.slowPerMark,
        frozenUntil: player.frozenUntil ?? null,
      } : null,
      launchUntil: player.launchUntil ?? null,
      tick: frame.tick, spent: player.lastSeq >= 0 ? player.lastSeq : null, kind: player.role, at: [body?.x ?? player.x, body?.y ?? player.y],
      body: body && { id: body.id, generation: body.generation, placed: Boolean(body.discontinuity),
        spec: setupBody({ ...still, id: 'own', kind: 'actor', shape: body.shape, x: body.x, y: body.y, angle: body.angle, vx: body.vx, vy: body.vy,
          friction: 0, restitution: 0, mass: hunter?.drive.profile.mass ?? 1, maxSpeed: motor.maxSpeed }) },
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
    input: ({ seq, tick, x, y, aim = 0, skill = false, ultimate = false, attack = false, slot, drop = false }) =>
      // As the room reads it (`spent`, rust/room/src/intake.rs): a slot sent with a drop is the one dropped, not a selection.
      show(predictor.input({ seq, tick, movement: [x ?? 0, y ?? 0], aim, skill: Boolean(skill),
        ultimate: Boolean(ultimate), attack: Boolean(attack),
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
