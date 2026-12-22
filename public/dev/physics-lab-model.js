import { createFrameNormalizer, bodyRelations } from '../../shared/relational-frame.ts';
import { EntityId } from '../../shared/enum-tables.ts';
import { hypot } from '../../shared/math.ts';
import { bodyShape } from '../../shared/physics/presentation-geometry.ts';
import { openPlayableArea } from '../../shared/playable-area.ts';
import { createGame } from '../../shared/simulation.ts';
import { contentById } from '../../shared/simulation/content.ts';
import { HZ } from '../../shared/simulation/rules.ts';
import { closedGateShapes, firstContact, staticShapes } from '../../shared/simulation/swept.ts';
import { RoomMatch } from '../../shared/simulation/room-match.ts';
import { TickBoundary } from '../../shared/simulation/tick-boundary.ts';
import { matchSetup, TickMatch } from '../../shared/simulation/tick-match.ts';
import { stepTick } from '../../shared/simulation/tick-step.ts';
import { SQUISH, squishShell, stepSquish } from './squish-shell.js';

const LAB_FORMAT = 'last-exit-physics-lab-2';
export const TICK_HZ = HZ;
export const TICK_MS = 1000 / HZ;
export const MAX_TICKS = 2400;
const MAX_ACTIONS = 4800;
// Slits of 140 down to 28 units, so the squish shell flattens a little more at each. A contestant core is 22.6 wide.
const SLITS = [140, 90, 60, 44, 34, 28].flatMap((gap, i) => {
  const x = 180 + i * 80, top = 400 - gap / 2, bottom = 400 + gap / 2;
  return [{ id: `slit-${i}-top`, x, y: 0, w: 40, h: top }, { id: `slit-${i}-bottom`, x, y: bottom, w: 40, h: 800 - bottom }];
});
/**
 * The recorded jelly of 42.21 (core and a ring of nodes on springs, same 2000/60 spring) built from ordinary world
 * bodies. The production world allows 8 constraints in total, and the recorded jelly's 16 joints do not fit, so this
 * one has the 8 spokes only: no edge springs between neighbouring nodes. A lab object, never admitted by the game.
 */
export const JELLY = Object.freeze({ nodes: 8, ring: 24, nodeRadius: 4, coreRadius: 12, stiffness: 2000, damping: 60, maxForce: 20000 });
const round = value => Math.round(value * 1e4) / 1e4; // Chrome and Node trig differ in the last bits.
function jellyBodies(at) {
  const bodies = [{ id: 'jelly:core', kind: 'prop', shape: { kind: 'circle', radius: JELLY.coreRadius }, x: at.x, y: at.y, mass: 4, linearDamping: 2 }];
  for (let i = 0; i < JELLY.nodes; i++) {
    const angle = i * 2 * Math.PI / JELLY.nodes;
    bodies.push({ id: `jelly:n${i}`, kind: 'prop', shape: { kind: 'circle', radius: JELLY.nodeRadius },
      x: at.x + round(JELLY.ring * Math.cos(angle)), y: at.y + round(JELLY.ring * Math.sin(angle)), mass: 2, linearDamping: 4 });
  }
  return bodies;
}

function startLab(s, props) {
  const { setup, ids } = matchSetup(s, props);
  // Free practice keeps the advancing hazard and extraction out of these small test arenas.
  setup.wall = null;
  setup.timeLimit = MAX_TICKS + 1;
  // All Lab actors are manual, so match setup needs no navigation world.
  const match = new TickMatch(s, setup, ids, 0);
  try {
    if (props.length) {
      const core = ids.propNumber.get(props[0].id);
      for (const prop of props.slice(1))
        match.labSpring(core, ids.propNumber.get(prop.id), JELLY.ring, JELLY.stiffness, JELLY.damping, JELLY.maxForce);
    }
    return { s, match, boundary: new TickBoundary(s, match), room: new RoomMatch(s, match, { extraProps: props.map(prop => prop.shape) }) };
  } catch (error) { match.dispose(); throw error; }
}

function cappedImpulse(x, y, limit) {
  const length = hypot(x, y);
  const scale = length > limit ? limit / length : 1;
  return [x * scale, y * scale];
}
const SCENES = Object.freeze({
  A: { name: 'A · character collision and crowd', spawns: [{ x: 240, y: 400 }, { x: 350, y: 400 }, { x: 460, y: 400 }, { x: 350, y: 500 }],
    obstacles: [{ id: 'doorway-top', x: 540, y: 0, w: 20, h: 370 }, { id: 'doorway-bottom', x: 540, y: 430, w: 20, h: 370 }], props: [], hook: false },
  B: { name: 'B · physical prop', spawns: [{ x: 220, y: 400 }], props: [{ id: 'crate', profile: 'crate', x: 370, y: 400, angle: Math.PI / 8 }], hook: false },
  C: { name: 'C · hook', spawns: [{ x: 320, y: 400 }], props: [], hook: true },
  D: { name: 'D · squeeze gauntlet', spawns: [{ x: 100, y: 400 }, { x: 100, y: 450 }], obstacles: SLITS, props: [], hook: false },
  E: { name: 'E · jelly', spawns: [{ x: 220, y: 400 }], obstacles: [{ id: 'jelly-wall', x: 560, y: 0, w: 20, h: 800 }], props: [], hook: false,
    jelly: { x: 420, y: 400 } },
});

/** The first physics content set; the lab's scenes need nothing later sets add. */
const LAB_CONTENT = 'content-6';

export function sceneConfig(scene = 'A', seed = 449, tuning = {}) {
  if (!Object.hasOwn(SCENES, scene) || !Number.isSafeInteger(seed) || seed < 0) throw new RangeError('invalid lab scene or seed');
  const spec = SCENES[scene];
  const map = { seed, width: 800, height: 800,
    playableArea: openPlayableArea(800, 800, 100),
    buildings: [], obstacles: structuredClone(spec.obstacles ?? []), gates: [], hazards: [], gaps: [], stations: [],
    chargers: [], sensors: [], items: [], traps: [],
    physicsProps: structuredClone(spec.props), entry: { x: 80, y: 400 }, exit: { x: 750, y: 400 },
    spawns: structuredClone(spec.spawns), hunterSpawns: spec.hook ? [{ x: 120, y: 400 }] : [],
  };
  const content = structuredClone(contentById(LAB_CONTENT));
  content.roster = { contestants: spec.spawns.map((_, i) => `C${i + 1}`),
    gladiators: spec.hook ? [{ name: 'Hook', kit: 'hook' }] : [] };
  content.discovery = false;
  for (const field of ['acceleration', 'braking', 'maxImpulse', 'maxSpeed']) {
    if (Object.hasOwn(tuning, field)) content.actorPhysics[field] = Number(tuning[field]);
  }
  if (Object.hasOwn(tuning, 'hookCooldown')) {
    // The hook and kit tables repeat this number, so keep the exported content consistent.
    content.hook.cooldownTicks = content.kits.hook.cooldown = Number(tuning.hookCooldown);
  }
  for (const role of ['contestant', 'gladiator']) {
    if (Object.hasOwn(tuning, `${role}BodyRadius`)) content.actorPhysics.geometry[role].bodyRadius = Number(tuning[`${role}BodyRadius`]);
  }
  return { scene, seed, map, content };
}

export class PhysicsLab {
  constructor() {
    this.game = null; this.session = null; this.config = null; this.trace = []; this.frames = []; this.contacts = []; this.forces = []; this.selected = null; this.lastImpulse = null; this.lastCast = null;
    // Squish is a read-only view of the latest frame: outside the recording, rederived on every tick and on import.
    this.squishTuning = { thickness: SQUISH.thickness, holdTicks: SQUISH.holdTicks };
    this.shells = new Map(); this.squishState = new Map(); this.squishEvents = [];
  }
  async start(config) {
    const copy = structuredClone(config);
    if (copy.content?.id !== LAB_CONTENT) throw new RangeError(`lab requires ${LAB_CONTENT}`);
    // The game takes its map's live stores (#1211), so it gets its own copy; `copy.map` stays the initial map export writes.
    const next = await createGame(copy.seed, structuredClone(copy.map), copy.content);
    const at = SCENES[copy.scene]?.jelly, props = at ? jellyBodies(at) : [];
    next.players.forEach(player => { player.bot = false; });
    const session = startLab(next, props);
    this.dispose();
    this.game = next;
    this.session = session;
    this.springs = props.map(prop => prop.id).slice(1);
    this.impulses = new Map();
    this.config = copy;
    this.stateExtensions = undefined;
    this.selected = next.players.find(player => player.role === 'contestant')?.id ?? next.players[0]?.id;
    this.trace = [];
    this.lastImpulse = null;
    this.lastCast = null;
    this.normalizer = createFrameNormalizer(copy.map);
    this.frames = [this.capture()];
    this.contacts = [[]];
    this.forces = [[]];
    this.squishState = new Map(); this.squishEvents = [];
    this.updateShells(false);
    return this.frame();
  }
  frame() { return this.frames.at(-1); }
  capture() {
    const frame = this.session.room.frame();
    if (this.springs.length) {
      const bodies = bodyRelations(frame.bodies);
      const core = this.propBody('jelly:core', bodies);
      this.springs.forEach((node, i) => {
        // Reserve IDs above the core's 32-bit hook IDs for the Lab's links.
        frame.tethers.push({ id: 2 ** 32 + i, a: core.id, b: this.propBody(node, bodies).id });
      });
    }
    return this.normalizer.normalize(frame);
  }
  propBody(id, bodies = bodyRelations(this.frame().bodies)) {
    return bodies.byProp(this.session.match.ids.propNumber.get(id) + 1);
  }
  blockers() {
    const frame = this.frame(), map = this.game.map;
    const props = frame.bodies.filter(body => body.owner.kind === 'prop').map(bodyShape);
    return [...staticShapes(map, false), ...closedGateShapes(map.gates, frame.gates), ...props];
  }
  diagnostics() {
    const { match } = this.session, ids = match.ids;
    const name = ({ kind, id }) => {
      switch (kind) {
        case EntityId.actor: return `actor:${ids.playerOfActor.get(id)}`;
        case EntityId.prop: return ids.propLabels[id].startsWith('jelly:') ? ids.propLabels[id] : `prop:${ids.propLabels[id]}`;
        case EntityId.gate: return `gate:${ids.gateIds[id]}`;
        case EntityId.geometry: return ids.geometryIds[id];
        default: return `item:${id}`;
      }
    };
    const { contacts, forces } = match.labDiagnostics();
    this.contacts.push(contacts.map(sample => ({ ...sample, a: name(sample.a), b: name(sample.b) })));
    this.forces.push(forces.map(({ body, ...sample }) => ({ id: name(body), ...sample })));
  }
  /** Rebuild every active actor's shell from the current world; `advance` also steps the crush rule one tick. */
  updateShells(advance) {
    const blockers = this.blockers(), geometry = this.game.content.actorPhysics.geometry;
    const actors = this.frame().bodies.filter(body => body.kind === 'actor').flatMap(body => {
      const player = this.frame().players.find(p => p.playerIdx === body.owner.playerIdx);
      return player?.status === 'active' ? [{ id: player.id, x: body.x, y: body.y, radius: geometry[player.role].bodyRadius }] : [];
    });
    this.shells = new Map();
    for (const actor of actors) {
      const shell = squishShell(actor, actor.radius, this.squishTuning.thickness, blockers, actors.filter(other => other !== actor));
      let state = this.squishState.get(actor.id) ?? { held: 0, crushed: false };
      if (advance) {
        const next = stepSquish(state, shell.squeeze, { ...SQUISH, holdTicks: this.squishTuning.holdTicks });
        if (next.crushed !== state.crushed)
          this.squishEvents.push({ tick: this.game.tick, actorId: actor.id, type: next.crushed ? 'crushed' : 'recovered' });
        state = next; this.squishState.set(actor.id, state);
      }
      this.shells.set(actor.id, { ...shell, ...state, x: actor.x, y: actor.y, radius: actor.radius });
    }
  }
  setSquishTuning(tuning) {
    for (const key of ['thickness', 'holdTicks']) if (Number.isFinite(tuning[key]) && tuning[key] > 0) this.squishTuning[key] = tuning[key];
    if (this.game) this.updateShells(false);
  }
  tick(input = {}) {
    if (!this.game) throw new Error('start the lab first');
    if (this.game.tick >= MAX_TICKS) throw new RangeError(`recording limit reached (${MAX_TICKS} ticks)`);
    if (this.trace.length >= MAX_ACTIONS) throw new RangeError('recording action limit reached');
    const player = this.game.players.find(p => p.id === this.selected);
    if (!player) throw new Error('selected actor is unavailable');
    const command = { seq: this.game.tick + 1, x: Number(input.x) || 0, y: Number(input.y) || 0,
      aim: Number(input.aim) || 0, skill: !!input.skill, attack: !!input.attack,
      interact: !!input.interact };
    const { boundary, match } = this.session;
    if (this.game.phase !== 'live') throw new Error('the lab match has finished');
    boundary.input(player.id, command);
    for (const [id, impulse] of this.impulses) match.labImpulse(id, impulse);
    stepTick(this.session);
    this.impulses.clear();
    this.trace.push({ tick: this.game.tick, actorId: player.id, input: command });
    this.frames.push(this.capture());
    this.diagnostics();
    this.updateShells(true);
    return this.frame();
  }
  impulse(value) {
    if (!this.game) throw new Error('start the lab first');
    if (this.trace.length >= MAX_ACTIONS) throw new RangeError('recording action limit reached');
    if (![value.x, value.y].every(n => Number.isFinite(n) && Math.abs(n) <= 1e9)) throw new RangeError('representable finite impulse required');
    const actorId = this.selected;
    const player = this.game.players.find(p => p.id === actorId);
    if (!player || !this.session.boundary.active(player)) throw new RangeError('selected actor is unavailable');
    const max = this.game.content.actorPhysics.maxImpulse;
    const [x, y] = cappedImpulse(value.x, value.y, max), previous = this.impulses.get(actorId);
    this.impulses.set(actorId, previous ? cappedImpulse(previous[0] + x, previous[1] + y, max) : [x, y]);
    this.trace.push({ kind: 'impulse', tick: this.game.tick, actorId, value: { ...value } });
    this.lastImpulse = { actorId, value: { ...value } };
  }
  /** Read-only solid-geometry query. This neither advances gameplay nor queues a solver command. */
  cast(aim) {
    if (!this.game) throw new Error('start the lab first');
    if (this.trace.length >= MAX_ACTIONS) throw new RangeError('recording action limit reached');
    if (!Number.isFinite(aim)) throw new RangeError('finite cast aim required');
    const actorId = this.selected, player = this.game.players.find(p => p.id === actorId);
    const playerIdx = this.frame().players.find(player => player.id === actorId)?.playerIdx;
    const body = bodyRelations(this.frame().bodies).byActor(playerIdx);
    if (!player || !body) throw new RangeError('selected actor is unavailable');
    const from = { x: body.x, y: body.y };
    const to = { x: from.x + 200 * Math.cos(aim), y: from.y + 200 * Math.sin(aim) };
    const radius = this.game.content.actorPhysics.geometry[player.role].bodyRadius;
    const fractionValue = firstContact(from, to, this.blockers(), radius);
    const fraction = Number.isFinite(fractionValue) ? fractionValue : null;
    const point = fraction === null ? { ...to } :
      { x: from.x + (to.x - from.x) * fraction, y: from.y + (to.y - from.y) * fraction };
    const result = { tick: this.game.tick, actorId, from, to, radius, fraction, point };
    this.trace.push({ kind: 'cast', aim, result });
    this.lastCast = result;
    return structuredClone(result);
  }
  export() {
    if (!this.game) throw new Error('start the lab first');
    return structuredClone({ format: LAB_FORMAT, scene: this.config.scene, seed: this.config.seed,
      map: this.config.map, content: this.config.content, selected: this.selected,
      trace: this.trace, frames: this.frames, contacts: this.contacts, forces: this.forces });
  }
  async import(record) {
    if (record?.format === 'last-exit-physics-lab-1') throw new RangeError('open this v1 recording in the Physics Lab at revision 38cbd27e');
    if (record?.format !== LAB_FORMAT || !Array.isArray(record.trace) || !Array.isArray(record.frames)
      || record.trace.length > MAX_ACTIONS || record.frames.length > MAX_TICKS + 1) throw new RangeError('invalid lab recording');
    await this.start({ scene: record.scene, seed: record.seed, map: record.map, content: record.content });
    return this.replay(record, true);
  }
  /** A shareable view carries the ordered inputs, never the derived frame history. */
  getState() {
    const { scene, seed, content } = this.config;
    const { acceleration, braking, maxImpulse, maxSpeed, geometry } = content.actorPhysics;
    const tuning = { acceleration, braking, maxImpulse, maxSpeed, hookCooldown: content.hook.cooldownTicks,
      contestantBodyRadius: geometry.contestant.bodyRadius, gladiatorBodyRadius: geometry.gladiator.bodyRadius };
    const trace = this.trace.map(action => action.kind === 'cast'
      ? { kind: 'cast', aim: action.aim, tick: action.result.tick, actorId: action.result.actorId } : action);
    return structuredClone({ ...this.stateExtensions, tool: 'physics', version: 1, scene, seed, tuning, trace, selected: this.selected, squish: this.squishTuning });
  }
  async loadState(state) {
    if (state?.tool !== 'physics' || state.version !== 1) throw new Error('Expected physics state version 1');
    const { scene, seed, tuning = {}, trace = [], selected, squish } = state;
    if (!Array.isArray(trace) || trace.length > MAX_ACTIONS) throw new RangeError('Invalid physics trace');
    const config = sceneConfig(scene, seed, tuning);
    if (squish) this.setSquishTuning(squish);
    await this.start(config);
    this.stateExtensions = structuredClone(state);
    return this.replay({ trace, selected }, false);
  }
  describe() {
    const frame = this.frame();
    return { scene: this.config.scene, seed: this.config.seed, selected: this.selected,
      tick: frame.tick, bodies: frame.bodies?.length ?? 0, contacts: this.contacts.at(-1)?.length ?? 0,
      tethers: frame.tethers?.length ?? 0, actions: this.trace.length, lastCast: this.lastCast,
      players: frame.players.map(({ id, x, y, role }) => ({ id, x, y, role })) };
  }
  replay(record, verify) {
    for (const action of record.trace) {
      if (action.kind === 'cast') {
        if (verify && (!action.result || typeof action.result !== 'object')) throw new RangeError('invalid ordered cast');
        if ((action.result?.tick ?? action.tick) !== this.game.tick || !this.game.players.some(p => p.id === (action.result?.actorId ?? action.actorId))) throw new RangeError('invalid ordered cast');
        this.selected = (action.result?.actorId ?? action.actorId);
        const cast = this.cast(action.aim);
        if (verify && JSON.stringify(cast) !== JSON.stringify(action.result)) throw new Error('rerun differs from diagnostic cast');
        continue;
      }
      if (action.kind === 'impulse') {
        if (action.tick !== this.game.tick || !this.game.players.some(p => p.id === action.actorId)) throw new RangeError('invalid ordered impulse');
        this.selected = action.actorId;
        this.impulse(action.value);
        continue;
      }
      if (action.tick !== this.game.tick + 1 || !this.game.players.some(p => p.id === action.actorId)) throw new RangeError('invalid ordered trace');
      this.selected = action.actorId;
      this.tick(action.input);
    }
    if (verify && JSON.stringify(this.frames) !== JSON.stringify(record.frames)) throw new Error('rerun differs from retained frames');
    if (!verify && record.selected === undefined) return this.frame();
    if (!this.game.players.some(p => p.id === record.selected)) throw new RangeError('invalid selected actor');
    this.selected = record.selected;
    return this.frame();
  }
  dispose() { this.session?.room.dispose(); this.session?.match.dispose(); this.session = null; this.game = null; }
}
