import { EntityId, ObservationId, PresenceId } from '../enum-tables.ts';
import { queueInput, queueSanitizedInput, consumeInput, resetInput, takeQueued } from './input.ts';
import type { SanitizedInput } from './input.ts';
import { createGame } from './game.ts';
import { makePlayer } from './state.ts';
import { MAX_PLAYER_NAME, PHYSICS_VERSION } from './rules.ts';
import { observed } from './visibility.ts';
import { ownPlayerFields, physicsBodyFields } from './projection-contract.ts';
import { defaultContent } from './content.ts';
import { predictionConstants } from './physics-presentation.ts';
import { rollMargin } from './tick-boundary.ts';
import { actorWord, bodyKey, emptyInput } from './tick-codec.ts';
import { matchSetup, TickMatch } from './tick-match.ts';
import { BodyLives } from './tick-records.ts';
import { templatesOf } from './body-templates.ts';
import { wireIds, type WireIdKey, type WireIds } from './wire-ids.ts';
import type { BodyRef, CompletedTick, Inbound, Observation, Pose, Row } from './tick-codec.ts';
import type { BodyShape, PhysicsBodyView } from '../physics/types.ts';
import type { GameMap, Kit, MatchContent, Player, PlayerId, PlayerIdx, PlayerInput, Role, Tick } from '../types.ts';

/**
 * Where people wait before a match starts (#236, 22.5): a small simulation of its own that the room runs
 * until the start. Movement only, on the core's match tick with default actor physics (#1428 stage 2): an
 * endless match with no extraction, hazard, loot or bots, whose actors are the yard's seats. A seat is absent
 * until someone takes it (`Arrive`, placed at the nearest clear spot) and absent again when they go (`Depart`).
 * Nobody can be harmed: only movement, aim and sneak reach the core. It shares no state, IDs or randomness with
 * the match and is never recorded, so the match, its recording and the fixture are the same with or without it.
 * At the start everyone moves to the match's own spawns.
 */

const ACTOR_PHYSICS = defaultContent().actorPhysics;
/** The yard's prediction constants, sent with its map as a match's are (24.3 proposal 3). */
export const waitingConstants = () => predictionConstants(PHYSICS_VERSION, ACTOR_PHYSICS);
/** The largest tick the core counts to: the yard runs until the start, never to a time limit. */
const YARD_TIME_LIMIT = 2 ** 32 - 1;

/** A waiting area: a map with no exit, entry or objectives, since nothing happens there but walking. */
export type WaitingMap = Omit<GameMap, 'exit' | 'entry'>;

/** How many people of each role the yard has seats for: the room's roster. */
export interface WaitingCapacity { contestants: number; gladiators: number }

/** The yard's match: the core's, what it last reported of each seat, and the tick it started at. */
interface YardMatch {
  match: TickMatch;
  /** The yard's tick when the match started at its tick 0. */
  base: Tick;
  shapes: Record<Role, BodyShape>;
  lives: BodyLives;
  /** Each seated body's last pose, by actor word. */
  poses: Map<number, Row<BodyRef, Pose>>;
  /** Actor words active as of the last completed tick. */
  active: Set<number>;
}

export interface Waiting {
  tick: Tick;
  map: WaitingMap;
  /** People only, in arrival order. */
  players: Player[];
  /** Each waiting player's slot (`playerIdx`): fixed for as long as they stay, with gaps where people left. */
  slots: Map<PlayerId, PlayerIdx>;
  /** Each player's seat in the yard's match, an actor word; none until the match is ready or a seat is free. */
  seats: Map<PlayerId, number>;
  /** Seats given up since the last step, which the core frees at its end, so none is taken again before then. */
  released: Set<number>;
  /**
   * Input taken while a person's seat was still arriving, which the core could not spend: it becomes their command on
   * the first tick their body is in, unless a newer one is due then.
   */
  carried: Map<PlayerId, PlayerInput>;
  capacity: WaitingCapacity;
  /** The roster `waitingSeats` last built, kept until someone arrives, changes or leaves, so an unchanged yard
   * hands out the same array and its serialized seats message is reused (server/room-views.js). */
  roster: WaitingSeat[] | null;
  /** How many have arrived so far, which picks the next arrival point. */
  arrivals: number;
  core: YardMatch | null;
  /** The yard's outward body IDs (#1164): its own key, drawn by the room like a match's. */
  wire: WireIds;
  ready: Promise<void>;
  disposed: boolean;
  dispose(): void;
}

/** The yard's content: default actor physics, a roster sized to the room's, and nothing to discover. */
function yardContent(capacity: WaitingCapacity): MatchContent {
  const content = structuredClone(defaultContent()), kits = content.roster.gladiators.map(g => g.kit);
  content.roster = { contestants: Array.from({ length: capacity.contestants }, (_, i) => `seat-${i}`),
    gladiators: Array.from({ length: capacity.gladiators }, (_, i) => ({ name: `seat-${i}`, kit: kits[i % kits.length]! })) };
  content.discovery = false;
  return content;
}

/** Start the yard's match: every seat absent, no exit, wall, loot or bots, and only the time limit to end it. */
async function startYard(map: WaitingMap, capacity: WaitingCapacity): Promise<{ match: TickMatch; shapes: Record<Role, BodyShape> }> {
  const spawns = structuredClone(map.spawns);
  // The setup reads an entry and exit, which the yard lacks; the exits are dropped below, so they stand nowhere real.
  const game = await createGame(0, { ...structuredClone(map), hunterSpawns: spawns, entry: spawns[0]!, exit: spawns[0]! } as GameMap,
    yardContent(capacity));
  const { setup, ids } = matchSetup(game);
  setup.timeLimit = YARD_TIME_LIMIT;
  setup.endless = true;
  setup.wall = null;
  setup.state.exits = [];
  setup.state.items = [];
  setup.bots.roster = [];
  for (const entry of setup.state.actors) entry.value = { ...entry.value, presence: PresenceId.pending, respawnAt: null, bot: false };
  // Nobody is a bot, so the match needs no navigation.
  const match = new TickMatch(game, setup, ids, 0);
  const t = templatesOf(game);
  return { match, shapes: { contestant: t.actor.contestant.shape, gladiator: t.actor.gladiator.shape } };
}

export function createWaiting(map: WaitingMap, { wireKey = null, capacity }: { wireKey?: WireIdKey | null; capacity?: WaitingCapacity } = {}): Waiting {
  const roster = defaultContent().roster;
  const w: Waiting = {
    tick: 0,
    map,
    players: [],
    slots: new Map(),
    seats: new Map(),
    released: new Set(),
    carried: new Map(),
    capacity: capacity ?? { contestants: roster.contestants.length, gladiators: roster.gladiators.length },
    roster: null,
    arrivals: 0,
    core: null,
    wire: wireIds(wireKey),
    ready: null!,
    disposed: false,
    dispose() {
      if (this.disposed) return;
      this.disposed = true;
      this.core?.match.dispose();
      this.core = null;
      this.players = [];
      this.slots.clear();
      this.seats.clear();
      this.carried.clear();
      this.roster = null;
    }
  };
  w.ready = startYard(map, w.capacity).then(({ match, shapes }) => {
    if (w.disposed) { match.dispose(); return; }
    const core: YardMatch = { match, base: w.tick, shapes, lives: new BodyLives(), poses: new Map(), active: new Set() };
    match.follow(t => follow(w, core, t));
    w.core = core;
    // Those who arrived while the match was being built take their seats where they were shown.
    seatAll(w);
  });
  return w;
}

/** Take one completed tick: who is active, where each body stands, its lifetime, and each person's place and aim. */
function follow(w: Waiting, core: YardMatch, t: CompletedTick): void {
  for (const e of t.changes.actors) if (e.value.presence === PresenceId.active) core.active.add(e.id); else core.active.delete(e.id);
  for (const marker of t.discontinuities) if (marker.kind === 'removed' && marker.body.kind === EntityId.actor) core.poses.delete(marker.body.id);
  core.lives.take(t.discontinuities);
  for (const pose of t.changes.poses) if (pose.id.kind === EntityId.actor) core.poses.set(pose.id.id, pose);
  const aims = new Map(t.changes.actors.map(e => [e.id, e.value.aim] as const));
  for (const p of w.players) {
    const word = w.seats.get(p.id);
    if (word === undefined) continue;
    const pose = core.poses.get(word);
    if (pose) { [p.x, p.y] = pose.value.at; }
    const aim = aims.get(word);
    if (aim !== undefined) p.heading = aim;
  }
}

/** Queue observation rows for the yard's next tick. */
function observe(w: Waiting, ...observations: Observation[]): void {
  const core = w.core;
  if (!core || w.disposed || !observations.length) return;
  const rows: Inbound[] = observations.map(observation => ({ kind: 'observation', observation }));
  if (!core.match.submit(w.tick + 1 - core.base, rows).every(Boolean)) throw new Error('waiting: the yard refused an observation');
}

/** Give `p` the lowest free seat of its role, if any, and bring its body in at its place. */
function seat(w: Waiting, p: Player): void {
  if (!w.core || w.seats.has(p.id)) return;
  const taken = new Set([...w.seats.values(), ...w.released]);
  const count = p.role === 'gladiator' ? w.capacity.gladiators : w.capacity.contestants;
  for (let i = 0; i < count; i++) {
    const word = actorWord(p.role, i);
    if (taken.has(word)) continue;
    w.seats.set(p.id, word);
    // The body faces the person's own way, not the seat's last occupant's.
    observe(w, { kind: ObservationId.arrive, actor: word, at: [p.x, p.y], aim: p.heading });
    return;
  }
}
const seatAll = (w: Waiting) => { for (const p of w.players) seat(w, p); };

/** Give up `id`'s seat: its body leaves at the end of the next tick. */
function unseat(w: Waiting, id: PlayerId): void {
  const word = w.seats.get(id);
  if (word === undefined) return;
  w.seats.delete(id);
  w.released.add(word);
  observe(w, { kind: ObservationId.depart, actor: word });
}

/**
 * Bring someone into the waiting area on a new connection: a join, or a resume, which may replace a
 * connection still attached. Their input starts afresh, since the new connection numbers its inputs
 * from zero. Someone already there keeps where they stand.
 */
export function enterWaiting(w: Waiting, id: PlayerId, role: Role, kit: Kit, name: string): Player {
  return place(w, id, role, kit, name, false);
}

/**
 * Show a change of role or kit (#235) on someone already waiting, over the same connection, so their
 * input queue and its sequence numbers carry on and prediction is undisturbed.
 */
export function changeWaiting(w: Waiting, id: PlayerId, role: Role, kit: Kit): Player | null {
  const old = w.players.find(p => p.id === id);
  return old ? place(w, id, role, kit, old.name, true) : null;
}

// Someone already there keeps where they stand: a new role's body enters at the nearest clear spot to it.
function place(w: Waiting, id: PlayerId, role: Role, kit: Kit, name: string, continuing: boolean): Player {
  const old = w.players.find(p => p.id === id);
  const p = makePlayer(id, name.slice(0, MAX_PLAYER_NAME), role, kit, 0);
  p.bot = false; resetInput(p);
  const at = old ?? w.map.spawns[w.arrivals++ % w.map.spawns.length]!;
  p.x = at.x; p.y = at.y;
  if (old) {
    p.heading = old.heading;
    if (continuing) Object.assign(p, { input: old.input, lastSeq: old.lastSeq, receivedSeq: old.receivedSeq, inputQueue: old.inputQueue, inputTick: old.inputTick, inputStalled: old.inputStalled });
    // Timing metadata only when present, so an unstamped waiting player carries no trace of it.
    if (continuing) for (const key of ['inputMargin', 'inputMarginNext', 'inputLeadTicks'] as const) if (old[key] !== undefined) p[key] = old[key];
    w.players[w.players.indexOf(old)] = p;
    if (!continuing) w.carried.delete(id);
    if (old.role !== role) unseat(w, id);
    else if (!continuing && w.seats.has(id)) observe(w, { kind: ObservationId.join, actor: w.seats.get(id)!, kit: null, botLabel: null });
  } else {
    w.players.push(p);
    let slot = 0;
    const taken = new Set(w.slots.values());
    while (taken.has(slot as PlayerIdx)) slot++;
    w.slots.set(id, slot as PlayerIdx);
  }
  w.roster = null;
  seat(w, p);
  return p;
}

export function leaveWaiting(w: Waiting, id: PlayerId): void {
  w.players = w.players.filter(p => p.id !== id);
  w.slots.delete(id);
  w.carried.delete(id);
  w.roster = null;
  unseat(w, id);
}

const slotOf = (w: Waiting, id: PlayerId): PlayerIdx => w.slots.get(id)!;

type WaitingSeat = { playerIdx: PlayerIdx; id: PlayerId; name: string; role: Role; kit: Kit; seat?: number };
/** The yard's roster for the wire: one entry per person at their own slot, ascending, gaps where people left. */
export function waitingSeats(w: Waiting): WaitingSeat[] {
  return w.roster ??= w.players.map(p => ({ playerIdx: slotOf(w, p.id), id: p.id, name: p.name, role: p.role, kit: p.kit,
    ...(p.seat !== undefined ? { seat: p.seat } : {}) })).sort((a, b) => a.playerIdx - b.playerIdx);
}

/** Queue one input from someone waiting; false when it is refused. Only movement, aim and sneak are spent. */
export function waitingInput(w: Waiting, id: PlayerId, input: PlayerInput | null | undefined): boolean {
  const p = w.players.find(p => p.id === id);
  return !!p && !!queueInput(p, input, w.tick);
}

/** Queue an input already validated and sanitized at the protocol boundary. */
export function waitingSanitizedInput(w: Waiting, id: PlayerId, input: SanitizedInput): boolean {
  const p = w.players.find(p => p.id === id);
  return !!p && !!queueSanitizedInput(p, input, w.tick);
}

/**
 * One tick: each seated person's due input goes to the core as a match's would, the core walks everyone, and what it
 * spent is acknowledged on each connection. Nothing else happens. Until the match is ready, input is spent standing still.
 * A person whose seat is still freeing or arriving cannot spend this tick, so their due input is carried to the first
 * tick their body is in, and the
 * connection keeps its acknowledgement across the change of seat.
 */
export function stepWaiting(w: Waiting): void {
  w.tick++;
  const core = w.core;
  if (!core || w.disposed) {
    for (const p of w.players) p.heading = consumeInput(p, w.tick).aim || 0;
    return;
  }
  const tick = w.tick - core.base, rows: Inbound[] = [];
  for (const p of w.players) {
    // Taken for everyone first: a person still waiting for a seat to free, or for its body to arrive, keeps it.
    const due = takeQueued(p, w.tick), held = w.carried.get(p.id);
    const input = held && (!due || (due.seq ?? -1) <= (held.seq ?? -1)) ? held : due;
    const word = w.seats.get(p.id);
    if (word === undefined || !core.active.has(word)) { if (input) w.carried.set(p.id, input); continue; }
    w.carried.delete(p.id);
    if (input) rows.push({ kind: 'command', command: { actor: word, source: 'player', tick, seq: input.seq!,
      input: { ...emptyInput(), movement: [input.x ?? 0, input.y ?? 0], aim: input.aim ?? null, sneak: input.sneak === true } } });
  }
  core.match.submit(tick, rows);
  core.match.step();
  // As a match's receive boundary acknowledges (`tick-boundary.ts`), by seat rather than roster label.
  for (const p of w.players) {
    // A seat the core has spent nothing for yet (a new one, after a resume's reset or a role change) keeps what the
    // connection last had acknowledged.
    const word = w.seats.get(p.id), sequence = (word === undefined ? null : core.match.acknowledgedActor(word)) ?? p.lastSeq;
    if (sequence !== p.lastSeq) p.inputStalled = 0;
    else if (word !== undefined && core.active.has(word)) p.inputStalled = (p.inputStalled ?? 0) + 1;
    p.lastSeq = sequence;
    rollMargin(p);
  }
  w.released.clear();
  // Anyone left without a seat while one was being freed takes it now.
  seatAll(w);
}

/**
 * What one person waiting is sent: everyone there, since the yard is small and the lobby already lists
 * them, in the frame shape a match's player view has, with bodies for client Rapier prediction (#975); its
 * physics profile and prediction motor come once, with the yard's map (`waitingConstants`). Others are described by the same fields a match shows of a player
 * in sight.
 */
export function waitingView(w: Waiting, id: PlayerId) {
  const viewer = w.players.find(p => p.id === id), core = w.core;
  const bodies: PhysicsBodyView[] = [];
  if (core && !w.disposed) for (const p of [...w.players].sort((a, b) => slotOf(w, a.id) - slotOf(w, b.id))) {
    const word = w.seats.get(p.id), pose = word === undefined ? undefined : core.poses.get(word);
    if (!pose || !core.active.has(word!)) continue;
    const key = bodyKey(pose.id), { at, angle, velocity } = pose.value, life = core.lives.get(key)!;
    bodies.push(physicsBodyFields({
      id: life.id,
      kind: 'actor',
      shape: core.shapes[p.role],
      x: at[0], y: at[1], angle, vx: velocity[0], vy: velocity[1],
      generation: life.generation,
      owner: { kind: 'actor', playerIdx: slotOf(w, p.id) },
      ...(core.lives.placed(key) ? { discontinuity: 'placed' as const } : {})
    }, p.id === id, w.wire));
  }

  // A player with a body carries its pose there only (24.4): records are built without it, as in a match.
  const bodyPlayers = new Set(bodies.map(body => body.owner.kind === 'actor' ? body.owner.playerIdx : undefined));
  const posed = (playerIdx: PlayerIdx) => !bodyPlayers.has(playerIdx);
  return {
    tick: w.tick,
    phase: 'waiting' as const,
    bodies,
    ...(viewer ? { self: ownPlayerFields(viewer, undefined, undefined, slotOf(w, id), w.wire, posed(slotOf(w, id))) } : {}),
    players: w.players.flatMap(p => p.id === id ? [] : [observed(p, slotOf(w, p.id), posed(slotOf(w, p.id)))]),
    items: [],
    gates: [],
    traps: [],
    projectiles: [],
    effects: [],
    events: []
  };
}
