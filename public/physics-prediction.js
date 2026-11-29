import { bodyRelations, mergeGateGeometry } from '../shared/relational-frame.ts';
import { createPhysicsWorldFactory } from '../shared/physics/world.ts';
import { buildPhysicsGeometry, physicsGate } from '../shared/simulation/physics-geometry.ts';
import { createMotorQuery } from '../shared/motor-core.ts';
import { MOVEMENT_SPEED } from '../shared/movement.ts';
import { HZ } from '../shared/simulation/rules.ts';
import { REPEAT_TICKS } from '../shared/simulation/input.ts';
import { bodyRadius } from '../shared/physics/presentation-geometry.ts';

import { PREDICTION_LIMITS } from './physics-prediction-limits.js';
export { PREDICTION_LIMITS } from './physics-prediction-limits.js';

/** Approximate local motor only. No simulation, inventory, damage or joint owner is imported. */
export async function createPhysicsPrediction(map, playerId, { clock = () => performance.now(), observeStep } = {}) {
  const [factory, motorQuery] = await Promise.all([createPhysicsWorldFactory(), createMotorQuery(map.motorSurfaces)]);
  const geometry = buildPhysicsGeometry(map);
  // `floor` is the newest stamp a cut took from `inputs`: ticks up to it no longer count as pending.
  let world, authority, own, motor, tuning, value, tick, receivedAt = -Infinity, floor = -1, newestSeq = -1;
  // `dropped` keeps what a cut took out of `inputs`: the server still spends those on their ticks, so a
  // replay steps them there, though they no longer count as pending.
  let inputs = [], frames = [], identity, held = null, retired = null, dropped = [];
  const poses = new Map();
  let lastReason = 'initial', replayed = 0, rebuilds = 0, cuts = 0, error = 0;
  const close = () => { world?.dispose(); world = null; };
  // Entire maximum-speed replay horizon, including speculative contact distance.
  const near = body => {
    const reach = bodyRadius(own.shape) + motor.maxSpeed * PREDICTION_LIMITS.replay / HZ + 48;
    const radius = bodyRadius(body.shape);
    return Math.abs(body.x - own.x) <= reach + radius && Math.abs(body.y - own.y) <= reach + radius;
  };
  // Prediction-world names come from owners, never from wire body IDs: those are keyed per match (#1164),
  // and the world orders bodies by name, so naming by ID would make insertion order and contact order,
  // and possibly results, differ from match to match. Unowned (legacy) bodies keep their own ID.
  const worldId = b => b.owner?.kind === 'actor' ? `actor:${b.owner.playerIdx}` : b.owner?.kind === 'prop' ? `prop:${b.owner.propId}` : String(b.id);
  const proxiesFor = frame => frame.bodies.filter(b => b.id !== own.id && b.owner?.kind !== 'item' && b.itemId === undefined && near(b));
  // Inputs are reconciled by their stamps (#1096): the frame for tick T has spent, or discarded,
  // everything stamped T or earlier, and will spend each later stamp on its own tick.
  const corrected = () => frames.at(-1)?.tick ?? -1;
  const pending = () => inputs.filter(i => i.tick > Math.max(floor, corrected()));
  // Ticks a replay steps: every tick up to the newest stamp, including those no input was sent for.
  const span = () => { const last = pending().at(-1); return last ? last.tick - corrected() : 0; };
  const cut = reason => {
    close(); lastReason = reason; cuts++;
    floor = Math.max(floor, ...inputs.map(i => i.tick));
    dropped = [...dropped, ...inputs].slice(-PREDICTION_LIMITS.inputs);
    inputs = []; value = authority && { ...authority, ...(own ? { x: own.x, y: own.y } : {}) }; tick = frames.at(-1)?.tick;
  };
  // A tick with no pending input for it spends what the server will spend there: an input a cut
  // dropped, else a repeat of the last input's movement.
  function fill(context) {
    const known = dropped.find(i => i.tick === tick + 1);
    // The server stops repeating once the last input it spent is REPEAT_TICKS old.
    const holding = held && tick + 1 - held.tick <= REPEAT_TICKS;
    if (known) { step(known, context); held = known; } else step(holding ? { x: held.x, y: held.y, sneak: held.sneak } : {}, context);
  }
  /** Steps up to and including the input's own tick; returns how many ticks that took. */
  function advance(input, context) {
    let steps = 1;
    while (tick + 1 < input.tick) { fill(context); steps++; }
    step(input, context); held = input;
    return steps;
  }
  const motorTuning = m => ({
    baseSpeed: [MOVEMENT_SPEED.contestant * HZ, MOVEMENT_SPEED.gladiator * HZ],
    boost: [MOVEMENT_SPEED.contestantBoost, MOVEMENT_SPEED.gladiatorBoost],
    stun: MOVEMENT_SPEED.stun,
    sneak: MOVEMENT_SPEED.sneak,
    acceleration: m.acceleration,
    braking: m.braking,
  });
  function step(input, context) {
    // Timers precede motors on authority too. Ability activation waits for authority.
    value.boost = Math.max(0, (value.boost ?? 0) - 1);
    value.stun = Math.max(0, (value.stun ?? 0) - 1);
    world.setMotor(worldId(own), motorQuery.eval(tuning,
      { role: value.role, x: value.x, y: value.y, input, boost: value.boost, stun: value.stun }, Boolean(motor.surfaces)));
    world.step();
    const contacts = world.drainContacts();
    Object.assign(value, world.getTransform(worldId(own))); tick++;
    poses.set(tick, { x: value.x, y: value.y });
    while (poses.size > PREDICTION_LIMITS.frames) poses.delete(poses.keys().next().value);
    // Notify after publishing the completed pose/tick. Ordinary prediction does no debug contact query.
    if (observeStep) observeStep({ tick, seq: input.seq, context, contacts: structuredClone(contacts) });
  }
  function rebuild(frame) {
    close();
    // Include each footprint intersecting the entire replay horizon; large walls
    // and void rectangles must be considered even when their centres are distant.
    const statics = [...geometry, ...mergeGateGeometry(map, frame.gates).filter(g => !g.open).map(physicsGate)].filter(near);
    const proxies = proxiesFor(frame);
    if (statics.length > PREDICTION_LIMITS.statics || proxies.length > PREDICTION_LIMITS.proxies) return cut('capacity');
    world = factory(); rebuilds++;
    try {
      const bodies = [...statics, ...proxies.map(b => ({ id: `proxy:${worldId(b)}`, kind: 'static', shape: b.shape, x: b.x, y: b.y, angle: b.angle, friction: 0 })),
        { id: worldId(own), kind: 'actor', shape: own.shape, x: own.x, y: own.y, angle: own.angle, vx: own.vx, vy: own.vy,
          friction: 0, restitution: 0, mass: 1, maxSpeed: motor.maxSpeed }];
      bodies.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      for (const body of bodies) world.queueAddBody(body);
      world.commitMutations();
      value = { ...authority, x: own.x, y: own.y }; tick = frame.tick;
      held = retired;
      for (const input of pending()) replayed += advance(input, 'replay');
    } catch (e) { close(); throw e; }
  }
  function correct(frame) {
    if (frames.length && frame.tick <= frames.at(-1).tick) return value;
    frame = structuredClone(frame);
    const previousTick = frames.at(-1)?.tick, previousPose = poses.get(frame.tick);
    authority = frame.players.find(p => p.id === playerId);
    own = bodyRelations(frame.bodies).byActor(authority?.playerIdx ?? playerId);
    motor = frame.predictionMotor;
    tuning = motor && motorTuning(motor);
    receivedAt = clock(); replayed = 0;
    // Retain detached, tick-indexed projected history only. Never read render frames.
    frames.push(frame); frames = frames.slice(-PREDICTION_LIMITS.frames);
    // A passed stamp can have been discarded. Only the acknowledged input supplies held movement;
    // tick still retires every past stamp, including those the server never spent.
    retired = [...dropped, ...inputs, ...(retired ? [retired] : [])]
      .find(i => i.seq === authority?.lastSeq && i.tick <= frame.tick) ?? null;
    inputs = inputs.filter(i => i.tick > frame.tick);
    dropped = dropped.filter(i => i.tick > frame.tick);
    const nextIdentity = own && JSON.stringify([frame.physicsProfile, own.id, own.generation, own.shape, motor]);
    let reason;
    if (!authority || authority.status !== 'active' || !own || !motor || !Number.isFinite(own.vx) || !Number.isFinite(own.vy)) reason = 'unsupported';
    else if (frame.predictionTethered || frame.tethers?.some(t => t.a === own.id || t.b === own.id)) reason = 'tethered';
    else if (identity !== undefined && nextIdentity !== identity) reason = 'profile-or-generation';
    else if (own.discontinuity) reason = 'placement';
    else if (previousTick !== undefined && frame.tick !== previousTick + 1) reason = 'frame-gap';
    else if (span() > PREDICTION_LIMITS.replay) reason = 'replay-cap';
    identity = nextIdentity;
    error = previousPose && authority ? Math.hypot(previousPose.x - authority.x, previousPose.y - authority.y) : null;
    if (reason) cut(reason);
    else { lastReason = null; rebuild(frame); }
    return value;
  }
  function input(input) {
    if (!Number.isSafeInteger(input.seq) || input.seq <= newestSeq || !Number.isSafeInteger(input.tick) || input.tick <= corrected()) return value;
    newestSeq = input.seq;
    // A stamp at or before one already predicted is the client's clock stepping back. The server lets it
    // supersede what it buffered for those ticks, so prediction drops them too and replays from authority.
    const back = input.tick <= Math.max(floor, inputs.at(-1)?.tick ?? -1);
    if (back) {
      inputs = inputs.filter(i => i.tick < input.tick); dropped = dropped.filter(i => i.tick < input.tick);
      floor = Math.min(floor, input.tick - 1);
    }
    inputs.push({ seq: input.seq, tick: input.tick, x: input.x, y: input.y, sneak: input.sneak });
    if (inputs.length > PREDICTION_LIMITS.inputs) { cut('input-cap'); return value; }
    if (clock() - receivedAt > PREDICTION_LIMITS.staleMs) { cut('stale-authority'); return value; }
    if (span() > PREDICTION_LIMITS.replay) { cut('replay-cap'); return value; }
    if (world && back) rebuild(frames.at(-1));
    else if (world) advance(inputs.at(-1), 'input');
    return value;
  }
  return { correct, input, dispose: () => { close(); motorQuery.dispose(); }, value: () => value,
    stats: () => ({ reason: lastReason, replayed, rebuilds, cuts, error, tick, inputs: inputs.length, frames: frames.length }) };
}
