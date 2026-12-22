import { CONTAINER_BODIES } from './containers.ts';
import { authoredProps, templatesOf } from './body-templates.ts';
import { EntityId, FactId, ObservationId, PresenceId } from '../enum-tables.ts';
import { compactItems, omitBodyPose } from '../relational-frame.ts';
import { settledLayer } from '../frame-layers.ts';
import { publishBodies } from './frame-bodies.ts';
import { shareGatePublication } from './frame-gates.ts';
import { addItems, groundItem, indexGround, publishItems, removeItem, replaceItem, shareItemPublication } from './ground-items.ts';
import { bodyKey, bodyOrder, PRESENTS_NOTHING } from './tick-codec.ts';
import { bloodRemains } from '../blood.ts';
import { event } from './event-records.ts';
import { BodyLives, contextOf, groundOf, participantOf, present, projectileOf, writeActor, writeTrap } from './tick-records.ts';
import type { FramePresentation } from './visibility.ts';
import type { BodyShape, NumericHookFlight, NumericPhysicsBody, NumericPhysicsTether, PhysicsBodyOwner } from '../physics/types.ts';
import type { Actor, BloodEntry, BodyRef, DecodedTick, Hook, Inbound, Point, PoseEntry, Presented, Projectile as CoreProjectile, Snapshot as CoreSnapshot, Tick,
  Trap as CoreTrap } from './tick-codec.ts';
import type { BodyLife, Cast, Context, Stage } from './tick-records.ts';
import type { TickMatch } from './tick-match.ts';
import type { BloodDrop, Effect, Game, GameEvent, GameEventPayload, GateIdx, GateState, GroundItem, ItemId, Player, PlayerIdx, PropId, Snapshot, TetherId, Trap } from '../types.ts';

// The new tick's frames (docs/27.3 "Frames"), built from the core's output: the `Snapshot` the recording writer stores and
// `playerView` projects. The store follows the match's completed ticks (`TickMatch.follow`) and keeps the records it last
// received, so the frame of a tick is the previous one with that tick's change list applied (27.2 "Output (3c)"). It does
// not read the `Game`'s simulation fields (#1284). From the game it reads only what the core does not hold:
// - at the start, the content's constants, the traps' static fields, the order of the map's loot, and where an actor
//   without a body stands;
// - each frame, the roster's identity (name, role, kit, seat) and the receive boundary's per-player state (`lastSeq`,
//   `inputStalled`, `inputMargin`, `inputLeadTicks`), which `tick-boundary.ts` keeps on the player.
//
// - **Players** are written in one order (`PLAYER_ORDER`), so a frame's JSON does not depend on the history of writes.
//   The boundary's internals (its queue and sequence counters) are not frame fields.
// - **Body identity and generations** are `BodyLives`: a new ID per lifetime, a generation within it renewed by a warp,
//   and `placed` on the tick a body enters the world.
// - **Shapes** are the specs the loader uploads: the actor templates, the loot template and the authored props, copied
//   once and frozen, so no frame can change another's or what the loader uploads.
// - **Tethers** are the hooks pulling, from caster (`a`) to target (`b`); **flights** are the hooks flying. A tether's ID
//   is the hook's ID, which the core allocates from 1 and keeps for the hook's life (review 1047).
// - **No private `physics` block**, RNG or scatter serial: the new tick keeps none (review 1047).

type Shape = Readonly<BodyShape>;

/** A detached, frozen copy of a shape, its vertices included. */
/** The frame's `slots`: every exit's remaining slots summed, or `fallback` for a match without an exit. */
function totalSlots(exits: readonly { slots: number }[], fallback: number): number {
  return exits.length ? exits.reduce((sum, exit) => sum + exit.slots, 0) : fallback;
}

function frozenShape(shape: BodyShape): Shape {
  return Object.freeze(shape.kind === 'convex'
    ? { kind: 'convex', vertices: Object.freeze(shape.vertices.map(v => Object.freeze({ x: v.x, y: v.y }))) } as BodyShape
    : { ...shape });
}

/**
 * A frame player's fields, in order. Absent optional fields are left out, so a field `writeActor` sets reaches a frame
 * only when it is listed here: `bleed` (#1558 step 3) and `burnt` (step 5) are present only once they apply.
 */
const PLAYER_ORDER = ['id', 'name', 'role', 'kit', 'bot', 'x', 'y', 'hp', 'maxHp', 'shield', 'keys', 'weapon', 'kills', 'level', 'status',
  'cooldown', 'attackCd', 'railCd', 'cloak', 'revealed', 'boost', 'stun', 'heading', 'input', 'lastSeq', 'seat', 'inventory', 'selectedSlot',
  'reserves', 'inputStalled', 'inputMargin', 'inputLeadTicks', 'viewLagTicks', 'reload', 'reloadsCompleted', 'channel', 'bleed', 'burnt', 'bleedDrained', 'hitDamaged', 'projector', 'respawnAt', 'transit',
  'aggressor', 'aggressionUntil'] as const;
/** What a frame player takes from the roster and the receive boundary, not from the core. */
const ROSTER = new Set(['name', 'role', 'kit', 'seat', 'lastSeq', 'inputStalled', 'inputMargin', 'inputLeadTicks']);

/** A whole state's records, as the store keeps them and as a snapshot maps (`recordsOf`), comparable field by field. */
export interface FrameRecords {
  tick: Tick;
  players: Record<string, unknown>[];
  items: GroundItem[];
  projectiles: ReturnType<typeof projectileOf>[];
  gates: { open: boolean; locked: boolean }[];
  /** Each map container's state, by core ID (`MatchIds.containerIds`); its place is its body's pose (#1468). */
  containers: { opened: boolean }[];
  traps: Trap[];
  slots: number;
  /** Each exit's unclaimed slots, in the map's exit order. */
  exitSlots: number[];
  hazardX: number;
  /** Blood in flight and landed, by ID (#1558 step 4). */
  blood: BloodDrop[];
}

/** A frame's record of the core's blood: where it lands and from where, and its ticks. */
function bloodOf(e: BloodEntry): BloodDrop {
  const b = e.blood;
  return { id: e.id, x: b.at[0], y: b.at[1], fromX: b.from[0], fromY: b.from[1], thrown: b.thrown, landed: b.landed, until: b.until, radius: b.radius };
}

/** The ground list holder the ground-list helpers edit: the store's own, never the game's. */
type Ground = Pick<Game, 'items'>;

/** The frames of one match. Construct it on the game the match was set up from, before the first step. */
export class TickFrames {
  readonly s: Game;
  readonly match: TickMatch;
  readonly ctx: Context;
  readonly #shapes: { actor: Record<'contestant' | 'gladiator', Shape>; loot: Shape; props: Shape[]; containers: (Shape | undefined)[] };
  #tick: Tick;
  /** The last actor record received per actor word, and where each actor last stood. */
  readonly #actors = new Map<number, Actor>();
  readonly #at = new Map<number, Point>();
  readonly #ground: Ground = { items: [] };
  #itemSerial: number | undefined;
  readonly #projectiles = new Map<number, CoreProjectile>();
  /** Blood in ID order, replaced rather than edited, so frames may share it; its records are frozen. */
  #blood: readonly BloodDrop[] = [];
  /** Each trap's static fields, from the game, and its last core record. */
  readonly #trapBase: readonly Trap[];
  readonly #traps: CoreTrap[] = [];
  readonly #gates: { open: boolean; locked: boolean }[];
  #gateList: GateState[] | null = null;
  readonly #opened: boolean[];
  readonly #propProfiles: readonly ('crate' | 'explosive-barrel')[];
  readonly #barrelFuses = new Map<number, number | null>();
  #slots: number;
  /** Replaced, never edited, when an exit's slots change, so frames may share it. */
  #exitSlots: readonly number[];
  #hazardX: number;
  #phase: Game['phase'];
  /** Contestants the room stranded when it ended the match. */
  readonly #stranded = new Set<number>();
  /**
   * Seat changes queued for a tick not yet completed, by actor word. The receive boundary hands a seat over at once, so
   * a frame captured before that tick shows the seat as the tick will leave it: under its new controller, its lag and
   * held input cleared, as the core clears them on the observation. The completed tick's records replace it (review 1102).
   */
  readonly #seats = new Map<number, { tick: Tick; kind: typeof ObservationId.join | typeof ObservationId.leave }>();
  readonly #stage: Stage;
  /** The frames this store gave out, with the tick and stranded state each was made under. */
  readonly #given = new WeakMap<object, { tick: Tick; stranded: boolean }>();
  /** Each stage effect's expiry, the core's deadline: its `life` is this less the frame's tick. */
  readonly #expiry = new WeakMap<object, Tick>();
  readonly #cast: Cast;
  /** Hooks and every dynamic body's whole pose (keyed `kind:id`) and lifetime. */
  readonly hooks = new Map<number, Hook>();
  readonly poses = new Map<string, PoseEntry>();
  readonly lives = new BodyLives();
  /**
   * The presentation's bodies, kept from tick to tick (#1374): each drawn body's frozen record by key, the keys in body
   * order, and the published list. A tick builds records only for the bodies it names (`#dirty`) and never re-sorts the
   * whole list. A changed tick still copies the list (one slice, or a rebuild from the keys when bodies enter or leave),
   * so that copy stays linear in the drawn bodies; an unchanged tick shares it. The list is replaced, never edited, once
   * a frame holds it.
   */
  readonly #records = new Map<string, NumericPhysicsBody>();
  #keys: string[] = [];
  #index: Map<string, number> | null = null;
  #bodies: NumericPhysicsBody[] = [];
  readonly #dirty = new Set<string>();

  constructor(s: Game, match: TickMatch, extraPropShapes: readonly BodyShape[] = []) {
    this.s = s; this.match = match;
    const ctx = this.ctx = contextOf(s, match), t = templatesOf(s);
    const authored = authoredProps(s);
    this.#propProfiles = authored.map(p => p.profile);
    this.#shapes = { actor: { contestant: frozenShape(t.actor.contestant.shape), gladiator: frozenShape(t.actor.gladiator.shape) },
      loot: frozenShape(t.loot.shape), props: [...authored.map(p => p.spec.shape), ...extraPropShapes].map(frozenShape),
      containers: (s.map.containers ?? []).map(c => c.kind === 'trunk' ? undefined : frozenShape({ kind: 'box', hx: CONTAINER_BODIES[c.kind].hx, hy: CONTAINER_BODIES[c.kind].hy } as BodyShape)) };
    const snap = match.snapshot(), at = poseMap(snap.poses);
    this.#tick = snap.tick;
    for (const e of snap.state.actors) {
      this.#actors.set(e.word, e.actor);
      const p = s.players[ctx.ids.slotOfActor.get(e.word)!]!;
      this.#at.set(e.word, at.get(`actor:${e.word}`) ?? [p.x, p.y]);
      this.#carried(e.actor);
    }
    // The map's loot in the game's order, then any record only the core holds.
    const byId = new Map(snap.state.items.map(e => [e.id, e] as const)), ground: GroundItem[] = [];
    const place = (id: number, fallback?: Point) => {
      const e = byId.get(id)!;
      ground.push(groundOf(ctx, id, e.item, at.get(`item:${id}`) ?? e.item.unplacedAt ?? fallback!));
      byId.delete(id);
    };
    for (const item of s.items) if (byId.has(item.id)) place(item.id, [item.x, item.y]);
    for (const id of [...byId.keys()]) place(id);
    addItems(this.#ground as Game, ...ground);
    // Published first, so the records are frozen and enter their cells now; a mutable record would wait loose and move
    // to its cell on the first query, one search of the loose list per record (review 1102).
    indexGround(publishItems(this.#ground as Game));
    this.#itemSerial = s.itemSerial;
    this.#trapBase = s.traps.map(trap => Object.freeze({ ...trap }));
    for (const e of snap.state.traps) this.#traps[e.id] = e.trap;
    this.#gates = s.gates.map(() => ({ open: false, locked: false }));
    for (const e of snap.state.gates) this.#gates[e.id] = { open: e.gate.open, locked: e.gate.locked };
    this.#opened = ctx.ids.containerIds.map(() => false);
    for (const e of snap.state.containers ?? []) this.#opened[e.id] = e.container.opened;
    for (const e of snap.state.barrels ?? []) this.#barrelFuses.set(e.id, e.barrel.fuse);
    this.#slots = totalSlots(snap.state.exits, s.slots);
    this.#exitSlots = Object.freeze(snap.state.exits.map(exit => exit.slots));
    this.#hazardX = snap.state.hazardX ?? s.hazardX;
    this.#phase = s.phase;
    this.#stage = { tick: snap.tick, serial: s.serial, effects: structuredClone(s.effects), events: structuredClone(s.events) };
    // An arranged effect is drawn for its `life` from the start, as the core is told (`TickProjection`): one deadline each.
    for (const e of this.#stage.effects) this.#expiry.set(e, snap.tick + e.life);
    this.#cast = {
      participant: word => { const slot = ctx.ids.slotOfActor.get(word)!; return participantOf(slot, s.players[slot]!); },
    };
    for (const pose of snap.poses) { const key = bodyKey(pose.body); this.poses.set(key, pose); this.#dirty.add(key); }
    this.lives.start(snap.poses.map(p => bodyKey(p.body)));
    for (const e of snap.state.hooks) this.hooks.set(e.id, e.hook);
    for (const e of snap.state.projectiles) this.#projectiles.set(e.id, e.projectile);
    this.#blood = Object.freeze((snap.state.blood ?? []).map(e => Object.freeze(bloodOf(e))));
    match.follow((t, presented) => this.take(t, presented), (tick, rows) => this.#queued(tick, rows));
  }

  /** Rows the match queued for `tick`: a join or leave is a seat change the frame shows until that tick completes. */
  #queued(tick: Tick, rows: readonly Inbound[]): void {
    for (const row of rows) if (row.type === 'observation' && (row.observation.kind === ObservationId.join || row.observation.kind === ObservationId.leave))
      this.#seats.set(row.observation.actor, { tick, kind: row.observation.kind });
  }

  #serial(id: number): void { if (this.#itemSerial === undefined || this.#itemSerial <= id) this.#itemSerial = id + 1; }
  #carried(a: Actor): void { for (const slot of a.inventory.slots) if (slot) this.#serial(slot.id); }

  /** Apply one completed tick: changed records whole, removals, poses and lifetimes, then T's facts and the effects made of them. */
  take(t: DecodedTick, presented: Presented = PRESENTS_NOTHING): void {
    const ctx = this.ctx, c = t.changes, tick = t.tick, ground = this.#ground as Game, at = poseMap(c.poses);
    this.#tick = tick;
    for (const { fact } of c.events) {
      if (fact.kind === FactId.placed && fact.placed.kind === EntityId.item) {
        const spawned = c.items.find(e => e.id === fact.placed.id)?.item.loot;
        const catalogueTierZero = spawned && this.match.setup.tuning.items.catalogue.some(({ item: { tier, tuning } }) => tier === 0 && (
          (spawned.kind === 'bandage' && tuning.kind === 'cure')
          || (spawned.kind === 'ammo' && tuning.kind === 'ammo' && tuning.family === spawned.family)
        ));
        if (catalogueTierZero) ctx.metadata.set(fact.placed.id, { tier: 0 });
      }
    }
    for (const [word, seat] of this.#seats) if (seat.tick <= tick) this.#seats.delete(word);
    for (const e of c.actors) { this.#actors.set(e.word, e.actor); this.#carried(e.actor); }
    // A gate record that names a gate without changing it keeps the published list shared.
    for (const e of c.gates) {
      const was = this.#gates[e.id]!;
      if (was.open === e.gate.open && was.locked === e.gate.locked) continue;
      this.#gates[e.id] = { open: e.gate.open, locked: e.gate.locked };
      this.#gateList = null;
    }
    for (const e of c.containers ?? []) {
      if (this.#opened[e.id] !== e.container.opened) this.#dirty.add(`container:${e.id}`);
      this.#opened[e.id] = e.container.opened;
    }
    for (const e of c.barrels ?? []) {
      if (this.#barrelFuses.get(e.id) !== e.barrel.fuse) this.#dirty.add(`prop:${e.id}`);
      this.#barrelFuses.set(e.id, e.barrel.fuse);
    }
    for (const e of c.traps) this.#traps[e.id] = e.trap;
    if (c.exits.length) { this.#slots = totalSlots(c.exits, this.#slots); this.#exitSlots = Object.freeze(c.exits.map(exit => exit.slots)); }
    if (c.hazardX !== null) this.#hazardX = c.hazardX;
    for (const gone of c.removed) {
      if (gone.kind === EntityId.item) { const item = groundItem(ground, gone.id as ItemId); if (item) removeItem(ground, item); }
      else if (gone.kind === EntityId.projectile) this.#projectiles.delete(gone.id);
      else if (gone.kind === EntityId.hook) this.hooks.delete(gone.id);
      else if (gone.kind === EntityId.prop) this.#barrelFuses.delete(gone.id);
    }
    // A body that moved with its record unchanged keeps the record and takes the pose. A pose that changed only its
    // rotation, motion or sleep leaves the published record alone.
    const changed = new Map(c.items.map(e => [e.id, e.item] as const));
    for (const pose of c.poses) if (pose.body.kind === EntityId.item && !changed.has(pose.body.id)) {
      const old = groundItem(ground, pose.body.id as ItemId);
      if (old && (old.x !== pose.at[0] || old.y !== pose.at[1])) replaceItem(ground, old, { ...old, x: pose.at[0], y: pose.at[1] });
    }
    for (const [id, record] of changed) {
      const old = groundItem(ground, id as ItemId), pose = at.get(`item:${id}`);
      const position = record.unplacedAt ?? pose ?? (old ? [old.x, old.y] as Point : undefined);
      if (!position) throw new RangeError(`tick-frame: ground item ${id} is placed with no pose`);
      const next = groundOf(ctx, id, record, position);
      if (old) replaceItem(ground, old, next); else addItems(ground, next);
      this.#serial(id);
    }
    for (const e of c.projectiles) this.#projectiles.set(e.id, e.projectile);
    for (const e of c.hooks) this.hooks.set(e.id, e.hook);
    // The core's own removal rule (`blood::expire`), then the tick's written drops (thrown, or landed and settled) by ID,
    // then any lost at touchdown.
    const lost = new Set(c.removed.filter(gone => gone.kind === EntityId.blood).map(gone => gone.id));
    const kept = this.#blood.filter(b => bloodRemains(b.until, tick) && !lost.has(b.id));
    if (kept.length !== this.#blood.length || c.blood?.length) {
      const byId = new Map(kept.map(b => [b.id, b] as const));
      for (const e of c.blood ?? []) byId.set(e.id, Object.freeze(bloodOf(e)));
      this.#blood = Object.freeze([...byId.values()].sort((a, b) => a.id - b.id));
    }
    // The bodies whose records may change: those placed last tick lose their mark, and those this tick names.
    for (const key of this.lives.placedKeys) this.#dirty.add(key);
    for (const marker of t.discontinuities) {
      const key = bodyKey(marker.body);
      this.#dirty.add(key);
      if (marker.kind === 'removed') this.poses.delete(key);
    }
    this.lives.take(t.discontinuities);
    for (const pose of c.poses) {
      const key = bodyKey(pose.body);
      this.poses.set(key, pose); this.#dirty.add(key);
      if (pose.body.kind === EntityId.actor) this.#at.set(pose.body.id, pose.at);
    }
    this.#stage.tick = tick;
    if (present(this.#stage, c.events.map(e => e.fact), presented.effects, this.#cast, this.#expiry)) this.#phase = 'finished';
  }

  /** A roster place's outward label changed: ground records name their dropper by label, so they follow it. */
  relabel(previous: Player['id'], next: Player['id']): void {
    const ground = this.#ground as Game;
    for (const item of [...ground.items]) if (item.droppedBy === previous) replaceItem(ground, item, { ...item, droppedBy: next });
  }

  /** A scenario's event on the last completed tick's frame, as if the tick had produced it: tests arrange with it. */
  arrangeEvent(payload: GameEventPayload): void { event(this.#stage, payload); }

  /** The room ended the match: it is finished, and with `strand` its active contestants are stranded. */
  end({ strand = false } = {}): void {
    this.#phase = 'finished';
    if (strand) for (const [word, a] of this.#actors)
      if (a.presence === PresenceId.active && this.s.players[this.ctx.ids.slotOfActor.get(word)!]!.role === 'contestant') this.#stranded.add(word);
  }

  /**
   * Whether `frame` is one this store gave out (`frame`) for its last completed tick, as the room has left it since: not a
   * copy or an edit, not another tick's, and not one captured before a same-tick finish stranded the contestants. The core
   * decides what each viewer receives of such a frame only (review 1134).
   */
  current(frame: object): boolean {
    const made = this.#given.get(frame);
    return made !== undefined && made.tick === this.#tick && made.stranded === this.stranded;
  }

  /** The frame of the match's last completed tick. */
  frame(): Snapshot {
    const openedTrunks = this.#opened.flatMap((open, index) =>
      open && this.s.map.containers?.[index]?.kind === 'trunk' ? [index] : []);
    const s = this.s, presentation = this.presentation(), records = this.records();
    const ground = publishItems(this.#ground as Game), items = compactItems(ground, presentation.bodies);
    shareItemPublication(ground, items);
    // A player whose actor is drawn as a body carries its pose there: looked up by the roster in the kept records, not
    // by scanning every body (#1374).
    const drawn = (slot: number) => this.#records.has(`actor:${this.ctx.ids.actorAtSlot[slot]}`);
    const players = records.players.map((p, i) => ({ ...(drawn(i) ? omitBodyPose(p) : p), playerIdx: i as PlayerIdx }));
    const stage = this.#stage;
    const frame = { version: s.version, duration: s.timeLimit, tick: this.#tick,
      phase: this.#phase, hazardX: this.#hazardX, slots: this.#slots, exitSlots: this.#exitSlots, serial: stage.serial, players, items, gates: this.#publishedGates(),
      traps: records.traps, projectiles: records.projectiles, effects: stage.effects.map(e => ({ ...e })) as Effect[],
      ...(openedTrunks.length ? { openedTrunks } : {}),
      events: structuredClone(stage.events) as GameEvent[], ...(this.#blood.length ? { blood: this.#blood } : {}),
      ...(this.#itemSerial !== undefined ? { itemSerial: this.#itemSerial } : {}),
      physicsProfile: presentation.physicsProfile, bodies: presentation.bodies, tethers: presentation.tethers, hookFlights: presentation.hookFlights,
    } as unknown as Snapshot;
    this.#given.set(frame, { tick: this.#tick, stranded: this.stranded });
    return frame;
  }

  /** The gates as frames carry them: dynamic state only, shared from frame to frame until one changes. */
  #publishedGates(): GateState[] {
    if (!this.#gateList) {
      this.#gateList = this.#gates.map((g, i) => Object.freeze({ gateIdx: i as GateIdx, open: g.open, locked: g.locked }));
      settledLayer(this.#gateList); shareGatePublication(this.#gateList);
    }
    return this.#gateList;
  }

  /** Private diagnostic snapshot, with remaining bot routes read from the core on request. */
  privateFrame(): Snapshot {
    const frame = this.frame();
    const slots = this.ctx.ids.slotOfActor;
    for (const { actor, route } of this.match.botRoutes()) {
      const slot = slots.get(actor)!;
      const player = frame.players[slot]!;
      const fields = Object.entries(player);
      // Routes precede the fields only some players have.
      const at = fields.findIndex(([key]) => key === 'transit' || key === 'aggressor' || key === 'playerIdx');
      fields.splice(at < 0 ? fields.length : at, 0, ['route', route]);
      frame.players[slot] = Object.fromEntries(fields) as typeof player;
    }
    return frame;
  }

  /** The last completed tick: the tick of `frame()`. */
  get tick(): Tick { return this.#tick; }

  /** Whether the room ended the match stranding its active contestants (`end`). */
  get stranded(): boolean { return this.#stranded.size > 0; }

  /** The match's phase as of the last completed tick, or as the room ended it. */
  get phase(): Game['phase'] { return this.#phase; }

  /** The events of the last completed tick, as its frame carries them. */
  events(): GameEvent[] { return structuredClone(this.#stage.events) as GameEvent[]; }

  /** The players' records alone, as `records` gives them: what a room's roster reads (who holds a place, and its status). */
  players(): Record<string, unknown>[] {
    const ids = this.ctx.ids;
    return this.s.players.map((p, slot) => this.#player(slot, this.#actors.get(ids.actorAtSlot[slot]!)!, this.#at.get(ids.actorAtSlot[slot]!)));
  }

  /** The store's records, whole: the players (bodiless ones at their last place), the ground in its order, the rest by ID. */
  records(): FrameRecords {
    const tick = this.#tick, ctx = this.ctx;
    return {
      tick,
      players: this.players(),
      items: [...this.#ground.items],
      projectiles: [...this.#projectiles].sort((a, b) => a[0] - b[0]).map(([id, p]) => projectileOf(ctx, id, p, tick)),
      gates: this.#gates.map(g => ({ ...g })),
      containers: this.#opened.map(opened => ({ opened })),
      traps: this.#trapBase.map((base, i) => this.#trap(base, this.#traps[i], tick)),
      slots: this.#slots, exitSlots: [...this.#exitSlots], hazardX: this.#hazardX, blood: [...this.#blood],
    };
  }

  /**
   * A whole core snapshot mapped as the store maps changes: the oracle a test holds `records` equal to. The ground is in
   * ID order, so compare it sorted; an actor without a body has no place here.
   */
  recordsOf(snap: CoreSnapshot): FrameRecords {
    const ctx = this.ctx, at = poseMap(snap.poses), tick = snap.tick;
    const actors = new Map(snap.state.actors.map(e => [e.word, e.actor] as const));
    return {
      tick,
      players: this.s.players.map((p, slot) => this.#player(slot, actors.get(ctx.ids.actorAtSlot[slot]!)!, at.get(`actor:${ctx.ids.actorAtSlot[slot]}`), tick)),
      items: snap.state.items.map(e => groundOf(ctx, e.id, e.item, e.item.unplacedAt ?? at.get(`item:${e.id}`)!)),
      projectiles: snap.state.projectiles.map(e => projectileOf(ctx, e.id, e.projectile, tick)),
      gates: snap.state.gates.map(e => ({ open: e.gate.open, locked: e.gate.locked })),
      containers: ctx.ids.containerIds.map((_, i) => ({ opened: snap.state.containers?.find(e => e.id === i)?.container.opened ?? false })),
      traps: snap.state.traps.map(e => this.#trap(this.#trapBase[e.id]!, e.trap, tick)),
      slots: totalSlots(snap.state.exits, this.#slots), exitSlots: snap.state.exits.map(exit => exit.slots), hazardX: snap.state.hazardX ?? this.#hazardX,
      blood: (snap.state.blood ?? []).map(bloodOf),
    };
  }

  /** A trap at `tick`: its static fields and its core record's. */
  #trap(base: Trap, core: CoreTrap | undefined, tick: Tick): Trap {
    const trap = { ...base };
    if (core) writeTrap(this.ctx, trap, core, tick);
    return trap;
  }

  /** A frame player: the roster's and boundary's fields, the actor's at `tick`, and its place when given, in `PLAYER_ORDER`. */
  #player(slot: number, a: Actor, at: Point | undefined, tick = this.#tick): Record<string, unknown> {
    const roster = this.s.players[slot]!, word = this.ctx.ids.actorAtSlot[slot]!, core: Partial<Player> = {};
    writeActor(this.ctx, core, word, a, tick);
    if (this.#stranded.has(word)) core.status = 'stranded';
    const seat = tick === this.#tick ? this.#seats.get(word) : undefined;
    if (seat) { core.bot = seat.kind === ObservationId.leave; delete core.viewLagTicks; }
    const fields: Record<string, unknown> = { ...core, id: this.ctx.ids.playerOfActor.get(word), input: seat ? {} : { sneak: a.sneak } };
    if (at) { fields.x = at[0]; fields.y = at[1]; }
    if (core.weapon === undefined) fields.weapon = roster.weapon;
    const out: Record<string, unknown> = {};
    for (const key of PLAYER_ORDER) {
      const value = ROSTER.has(key) ? roster[key as keyof Player] : fields[key];
      if (value !== undefined) out[key] = value;
    }
    return out;
  }

  /** The physics presentation of the last completed tick, in body order. */
  presentation(): FramePresentation & { bodies: NumericPhysicsBody[]; tethers: NumericPhysicsTether[]; hookFlights: NumericHookFlight[] } {
    const roster = this.ctx.ids.slotOfActor, bodies = this.#publishedBodies(roster);
    const actorBody = (word: number) => this.#records.get(`actor:${word}`)?.id;
    const tethers: NumericPhysicsTether[] = [], hookFlights: NumericHookFlight[] = [];
    for (const [id, hook] of [...this.hooks].sort((a, b) => a[0] - b[0])) {
      const a = actorBody(hook.owner), tether = id as TetherId;
      if (a === undefined) continue;
      if (hook.phase.kind === 'pulling') {
        const b = actorBody(hook.phase.target);
        if (b !== undefined) tethers.push({ id: tether, a, b });
      } else {
        const casterIdx = roster.get(hook.owner)!;
        if (hook.phase.kind === 'anchored') {
          const [x, y] = hook.phase.point;
          hookFlights.push({ id: tether, a, casterIdx, x, y, anchored: true });
        } else {
          const [x, y] = hook.phase.position;
          hookFlights.push({ id: tether, a, casterIdx, x, y });
        }
      }
    }
    return { physicsProfile: this.s.version, bodies, tethers, hookFlights };
  }

  /**
   * The drawn bodies in body order, shared from frame to frame: only the bodies named since the last call get new
   * records. A body entering or leaving the list merges into the kept order; otherwise the list is copied and patched.
   */
  #publishedBodies(roster: ReadonlyMap<number, PlayerIdx>): NumericPhysicsBody[] {
    if (this.#dirty.size === 0) return this.#bodies;
    const added: PoseEntry[] = [], patched: string[] = [];
    let removed: Set<string> | null = null;
    for (const key of this.#dirty) {
      const pose = this.poses.get(key), had = this.#records.has(key);
      const record = pose ? this.#record(key, pose, roster) : null;
      if (record) {
        this.#records.set(key, record);
        if (had) patched.push(key); else added.push(pose!);
      } else if (had) { this.#records.delete(key); (removed ??= new Set()).add(key); }
    }
    this.#dirty.clear();
    if (added.length > 0 || removed) {
      const kept = removed ? this.#keys.filter(key => !removed.has(key)) : this.#keys;
      this.#keys = added.length > 0 ? this.#merged(kept, added) : kept;
      this.#index = null;
      this.#bodies = this.#keys.map(key => this.#records.get(key)!);
    } else if (patched.length > 0) {
      const index = this.#index ??= new Map(this.#keys.map((key, i) => [key, i] as const)), bodies = this.#bodies.slice();
      for (const key of patched) bodies[index.get(key)!] = this.#records.get(key)!;
      this.#bodies = bodies;
    }
    settledLayer(this.#bodies);
    publishBodies(this.#bodies);
    return this.#bodies;
  }

  /** The kept keys with the new bodies' keys merged in, in body order. */
  #merged(kept: readonly string[], added: PoseEntry[]): string[] {
    added.sort((a, b) => bodyOrder(a.body, b.body));
    const out: string[] = [];
    let i = 0;
    for (const pose of added) {
      while (i < kept.length && bodyOrder(this.poses.get(kept[i]!)!.body, pose.body) < 0) out.push(kept[i++]!);
      out.push(bodyKey(pose.body));
    }
    while (i < kept.length) out.push(kept[i++]!);
    return out;
  }

  /** A body's frozen presentation record, or null for one the frame does not draw. */
  #record(key: string, pose: PoseEntry, roster: ReadonlyMap<number, PlayerIdx>): NumericPhysicsBody | null {
    const life = this.lives.get(key);
    if (!life) throw new RangeError(`tick-frame: ${key} has a pose and no lifetime`);
    const described = this.#describe(pose.body, roster);
    if (!described) return null;
    Object.freeze(described.owner);
    return Object.freeze(bodyOf(life, described, pose, this.lives.placed(key)));
  }

  /** A body's kind, shape and owner, or null for one the frame does not draw. */
  #describe(body: BodyRef, roster: ReadonlyMap<number, PlayerIdx>): Described | null {
    switch (body.kind) {
      case EntityId.actor: {
        const playerIdx = roster.get(body.id);
        if (playerIdx === undefined) return null;
        return { kind: 'actor', shape: this.#shapes.actor[this.s.players[playerIdx]!.role], owner: { kind: 'actor', playerIdx } };
      }
      case EntityId.item: return { kind: 'prop', shape: this.#shapes.loot, owner: { kind: 'item', itemId: body.id as ItemId } };
      case EntityId.prop: {
        const shape = this.#shapes.props[body.id];
        if (!shape) throw new RangeError(`tick-frame: prop ${body.id} is not authored`);
        const profile = this.#propProfiles[body.id];
        const fuse = this.#barrelFuses.get(body.id) ?? null;
        return { kind: 'prop', shape, owner: { kind: 'prop', propId: body.id + 1 as PropId,
          ...(profile === 'explosive-barrel' ? { profile, ...(fuse !== null ? { fuse } : {}) } : {}) } };
      }
      case EntityId.container: {
        const shape = this.#shapes.containers[body.id], kind = this.s.map.containers?.[body.id]?.kind;
        if (!shape || !kind || kind === 'trunk') throw new RangeError(`tick-frame: container ${body.id} is not on the map`);
        return { kind: 'prop', shape, owner: { kind: 'container', containerId: body.id, variant: kind, opened: this.#opened[body.id] ?? false } };
      }
      default: return null;
    }
  }
}

type Described = { kind: 'actor' | 'prop'; shape: Shape; owner: PhysicsBodyOwner };

/** A presentation body, in the old capture's field order, so a frame's JSON reads as the old one did. */
function bodyOf(life: BodyLife, d: Described, pose: PoseEntry, placed: boolean): NumericPhysicsBody {
  return { id: life.id, kind: d.kind, shape: d.shape as BodyShape, x: pose.at[0], y: pose.at[1], angle: pose.angle, vx: pose.velocity[0], vy: pose.velocity[1],
    omega: pose.spin, sleeping: pose.sleeping, generation: life.generation, owner: d.owner, ...(placed ? { discontinuity: 'placed' as const } : {}) };
}

function poseMap(poses: readonly PoseEntry[]): Map<string, Point> {
  return new Map(poses.map(p => [bodyKey(p.body), p.at] as const));
}
