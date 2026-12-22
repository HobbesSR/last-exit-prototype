import { discoveryGrid } from '../discovery.ts';
import { effectName, EntityId, EquipmentId, FactId, PresenceId, WEAPONS as WEAPON_ORDER } from '../enum-tables.ts';
import { effect, event } from './event-records.ts';
import { PROJECTOR_CAPACITY_RATIO } from './rules.ts';
import { bodyKey } from './tick-codec.ts';
import type { Actor, CarriedItem, Discontinuity, Equipment, Effect as MadeEffect, Fact, GroundItem as CoreGround, Loot, Point, Projectile as CoreProjectile,
  Status, Tick, Trap as CoreTrap } from './tick-codec.ts';
import type { MatchIds, TickMatch } from './tick-match.ts';
import type { BodyId, EventParticipant, Game, GroundItem, InventoryItem, Player, PlayerChannel, PlayerStatus, Projectile, Trap } from '../types.ts';

// The one mapping from the core's records to the records Node's frames hold (docs/27.3 "Frames"): actors to player
// fields, ground and carried items, traps and projectiles, T's facts to effects and events, and bodies' lifetimes. Pure
// functions over a match's `Context`, which the frame store (`tick-frame.ts`) calls.
//
// - **Countdowns.** The core keeps deadlines; a record keeps the countdown fields its readers know, each the deadline less
//   the record's tick, never below zero (the loader's inverse).
// - **Facts make presentation.** `GameEvent` payloads are built from T's facts after the records apply. The effects are
//   the core's (`presentation.rs`): which fact makes one, its kind and radius, and where it is drawn.
//   Here each takes its serial, in fact order with the events.
// - **Identity.** A core item ID is the outward `ItemId` (the loader keeps them). Actors, gates, traps and stations go
//   through `MatchIds`.

const STATUS: Record<Actor['presence'], PlayerStatus> = {
  [PresenceId.pending]: 'respawning', [PresenceId.active]: 'active', [PresenceId.eliminated]: 'eliminated',
  [PresenceId.escaped]: 'escaped', [PresenceId.transit]: 'transit', [PresenceId.stranded]: 'stranded',
};

/** What a ground record carries that the core does not: generation metadata, kept by ID. */
type Metadata = Pick<GroundItem, 'nodeId' | 'tier'>;
/** Per player, whether it started with the optional records the core always has. */
interface Shape { inventorySlots: number; reserves: boolean }

/** What the mapping needs besides the core's records: the IDs and what the start fixed. */
export interface Context {
  ids: MatchIds; metadata: Map<number, Metadata>; shapes: ReadonlyMap<number, Shape>;
  grid: { cols: number; rows: number };
  /** Whether the content keeps discovery. Off, contestants keep no memory, as the old game attaches none. */
  discovery: boolean;
  /** How long a channel holds before it completes (`MatchContent.channelTicks`). */
  channelTicks: Tick;
}

/** The context of a match set up from `s`, read from the game as the loader left it, before the first step. */
export function contextOf(s: Game, match: TickMatch): Context {
  const metadata = new Map<number, Metadata>();
  for (const item of s.items) metadata.set(item.id, { nodeId: item.nodeId, tier: item.tier });
  const shapes = new Map(s.players.map((p, slot) => [match.ids.actorAtSlot[slot]!, { inventorySlots: p.inventory?.length ?? 0, reserves: p.reserves !== undefined }] as const));
  return { ids: match.ids, metadata, shapes, grid: discoveryGrid(s.map),
    discovery: s.content.discovery === true, channelTicks: s.content.channelTicks };
}

export const remaining = (deadline: Tick, tick: Tick): Tick => Math.max(0, deadline - tick);
/** A status as a countdown at `tick`: the old field is in effect at T while `T < tick + v`. */
function statusLeft(a: Actor, status: Status, tick: Tick): Tick {
  const window = a.statuses.find(row => row.id === status)?.value;
  if (!window) return 0;
  if (window.activeFrom > tick + 1) throw new RangeError(`tick-records: a window from ${window.activeFrom} is not yet in effect at ${tick + 1}`);
  return remaining(window.expiresAt, tick);
}
const positive = (value: number): number | undefined => value > 0 ? value : undefined;

/** Write `value`, or drop the key for undefined, so an absent field stays absent as the old rules leave it. */
function set<T extends object, K extends keyof T>(target: T, key: K, value: T[K] | undefined): void {
  if (value === undefined) delete target[key]; else target[key] = value;
}

function equipmentFields(e: Equipment): Pick<InventoryItem, 'kind'> & Record<string, unknown> {
  const quality = e.quality === 1 ? {} : { quality: e.quality };
  switch (e.kind.kind) {
    case EquipmentId.firearm: return { kind: 'weapon', weaponType: e.kind.weapon, ammo: e.kind.rounds, ...quality };
    case EquipmentId.cell: return { kind: 'cell', charge: e.kind.charge, ...(e.kind.capacity ? { capacity: e.kind.capacity } : {}), ...quality };
    case EquipmentId.tool: return { kind: 'tool', tool: e.kind.tool, ...(e.kind.count ? { count: e.kind.count } : {}), ...quality };
    case EquipmentId.stack: return { kind: 'med', count: e.kind.count, ...quality };
  }
}
function lootFields(loot: Loot): Record<string, unknown> {
  switch (loot.kind) {
    case 'accessKey': return { kind: 'access' };
    case 'ammo': return { kind: 'ammo', family: loot.family, count: loot.count };
    case 'equipment': return equipmentFields(loot.equipment);
    case 'bandage': return { kind: 'bandage' };
  }
}
const carriedOf = (c: CarriedItem): InventoryItem => ({ ...equipmentFields(c.equipment), instanceId: c.id, lineageId: c.lineage }) as InventoryItem;

/** A ground record at `at`: its body's pose when placed, else where it waits. */
export function groundOf(ctx: Context, id: number, item: CoreGround, at: Point): GroundItem {
  const record = { id, x: at[0], y: at[1], ...lootFields(item.loot) } as GroundItem & Record<string, unknown>;
  if (item.lineage !== null) record.lineageId = item.lineage as never;
  if (item.droppedBy !== null) record.droppedBy = ctx.ids.playerOfActor.get(item.droppedBy);
  if (item.pickupReadyAt > 0) record.pickupAfter = item.pickupReadyAt;
  const meta = ctx.metadata.get(id);
  if (item.building !== null) record.buildingId = ctx.ids.buildingIds[item.building];
  if (meta) for (const key of ['nodeId', 'tier'] as const) if (meta[key] !== undefined) (record as Record<string, unknown>)[key] = meta[key];
  return record;
}

/** The player fields an actor record stands for, at tick `tick`, written onto `p` (a player, a frame record or a blank). */
export function writeActor(ctx: Context, p: Partial<Player>, word: number, a: Actor, tick: Tick): void {
  const ids = ctx.ids, shape = ctx.shapes.get(word)!, v = a.vitals;
  p.status = STATUS[a.presence];
  p.level = a.level; p.kills = a.kills; p.hp = v.health.current; p.maxHp = v.health.max; p.shield = v.shield.current; p.heading = a.aim; p.bot = a.bot;
  set(p, 'projector', a.projector ? { state: a.projector.phase, shield: a.projector.shield, capacity: v.health.max * PROJECTOR_CAPACITY_RATIO } : undefined);
  set(p, 'viewLagTicks', a.viewLag > 0 ? a.viewLag : undefined);
  const inv = a.inventory;
  if (shape.inventorySlots > 0) {
    p.inventory = inv.slots.slice(0, shape.inventorySlots).map(slot => slot ? carriedOf(slot) : null);
    p.selectedSlot = inv.selected;
    const item = p.inventory[inv.selected];
    p.weapon = item?.kind === 'weapon' ? WEAPON_ORDER.indexOf(item.weaponType) + 1 : 0;
  }
  if (shape.reserves) p.reserves = { pistol: inv.reserves[0], automatic: inv.reserves[1], shotgun: inv.reserves[2] };
  p.keys = inv.keys;
  p.reload = inv.reload ? { slot: inv.reload.slot, instanceId: inv.reload.item as never, until: inv.reload.readyAt } : null;
  set(p, 'reloadsCompleted', positive(inv.reloadsCompleted));
  p.channel = channelOf(ctx, a.channel);
  // Present only while bleeding, so frames under content without bleed keep their shape (#1558).
  set(p, 'bleed', positive(v.bleed?.pending ?? 0));
  // Burnt maximum health (#1558 step 5) and cumulative bleed drain / hit damage (#1572), present only once positive.
  set(p, 'burnt', positive(v.burnt));
  set(p, 'bleedDrained', positive(v.bleedDrained));
  set(p, 'hitDamaged', positive(v.hitDamaged));
  p.respawnAt = a.respawnAt;
  const to = a.transit ? ids.stations[a.transit.destination] : undefined;
  set(p, 'transit', to?.kind === 'transit' ? { to: to.id, arriveAt: a.transit!.arriveAt } : undefined);
  set(p, 'aggressor', a.aggression ? ids.playerOfActor.get(a.aggression.source) : undefined);
  set(p, 'aggressionUntil', a.aggression?.expiresAt);
  countdowns(p, a, tick);
}
/** A channel as a player record carries it: a charger by its ID, an exit by its index or a health kit, and when it began and completes. */
function channelOf(ctx: Context, c: Actor['channel']): PlayerChannel | null {
  if (!c) return null;
  const span = { started: c.started, until: c.started + ctx.channelTicks };
  if (c.target.kind === 'kit') return { kit: true, ...span };
  if (c.target.kind === 'exit') return { exit: c.target.exit, ...span };
  const station = ctx.ids.stations[c.target.station];
  return station?.kind === 'charging' ? { station: station.id, ...span } : null;
}
/** An actor's countdown fields at `tick`, from its deadlines. */
export function countdowns(p: Partial<Player>, a: Actor, tick: Tick): void {
  p.cooldown = remaining(a.deadlines.skillReadyAt, tick);
  p.attackCd = remaining(a.deadlines.weaponReadyAt, tick);
  p.railCd = remaining(a.deadlines.transitReadyAt, tick);
  p.boost = statusLeft(a, 'boost', tick);
  p.cloak = statusLeft(a, 'cloak', tick);
  p.revealed = statusLeft(a, 'reveal', tick);
  p.stun = statusLeft(a, 'stun', tick);
}

/** A trap's dynamic fields at `tick`, written onto its record. Its static fields stay the record's. */
export function writeTrap(ctx: Context, trap: Trap, t: CoreTrap, tick: Tick): void {
  trap.x = t.position[0]; trap.y = t.position[1]; trap.heading = t.heading; trap.cooldown = remaining(t.readyAt, tick);
  const k = t.kind;
  if (k.kind === 'mine') trap.spent = k.spent;
  else if (k.kind === 'turret') trap.aiming = k.aiming;
  else if (k.kind === 'flame') { trap.warning = k.warning; trap.firing = k.firing; }
  else { trap.homeX = k.home[0]; trap.homeY = k.home[1]; trap.targetId = k.target === null ? null : ctx.ids.playerOfActor.get(k.target)!; }
}

export function projectileOf(ctx: Context, id: number, p: CoreProjectile, tick: Tick): Projectile {
  const source = p.source, trap = source.kind === EntityId.trap;
  if (!trap && source.kind !== EntityId.actor) throw new RangeError(`tick-records: projectile ${id} has no owner a record can name`);
  const owner = trap ? ctx.ids.trapIds[source.id]! : ctx.ids.playerOfActor.get(source.id)!;
  return { id, owner, ...(trap ? { trap: true } : {}), ...(p.tool ? { tool: p.tool } : {}), x: p.position[0], y: p.position[1], dx: p.velocity[0], dy: p.velocity[1],
    life: remaining(p.expiresAt, tick), damage: p.damage };
}

/** Where a tick's presentation goes (`event-records.ts`): its effects and events, each taking its ID from `serial`. */
export type { Stage } from './event-records.ts';
import type { Stage } from './event-records.ts';
/** Who the facts name: an actor's participant in an event. */
export interface Cast {
  participant(word: number): EventParticipant;
}

/**
 * Present T's facts on the stage: their events, and the effects the core made of them (`made`, by event index), each taking
 * the next serial in fact order. An effect's `life` is the core's expiry less the stage's tick, so the frame draws it exactly
 * while the core admits it (one deadline, review 1131); `expiry` holds each stage effect's. Returns whether the match
 * finished. `escaped` gives `pod_powered` with the slots left over every exit after that escape; `eliminated` takes its source from T's
 * `killCredited`.
 */
export function present(stage: Stage, facts: readonly Fact[], made: readonly MadeEffect[], cast: Cast, expiry: WeakMap<object, Tick>): boolean {
  for (const e of stage.effects) e.life = remaining(expiry.get(e)!, stage.tick);
  stage.effects = stage.effects.filter(e => e.life > 0);
  const credited = new Map<number, number>(), effects = new Map(made.map(e => [e.event, e] as const));
  let finished = false;
  for (const f of facts) if (f.kind === FactId.killCredited) credited.set(f.target, f.actor);
  facts.forEach((f, index) => {
    switch (f.kind) {
      case FactId.escaped: event(stage, { kind: 'pod_powered', actor: cast.participant(f.actor), slotsRemaining: f.remaining }); break;
      case FactId.shieldCracked: event(stage, { kind: 'shield_cracked', actor: cast.participant(f.actor), cell: f.cell }); break;
      case FactId.stunPulse: event(stage, { kind: 'stun_pulse', actor: cast.participant(f.actor), cell: f.cell }); break;
      case FactId.cellCharged: event(stage, { kind: 'cell_charged', actor: cast.participant(f.actor) }); break;
      case FactId.eliminated: {
        const source = credited.get(f.actor);
        event(stage, { kind: 'eliminated', target: cast.participant(f.actor), ...(source !== undefined ? { source: cast.participant(source) } : {}) });
        break;
      }
      case FactId.respawned: event(stage, { kind: 'respawned', actor: cast.participant(f.actor) }); break;
      case FactId.finished: event(stage, { kind: 'match_finished' }); finished = true; break;
      default: break;
    }
    const e = effects.get(index);
    if (e) {
      effect(stage, { x: e.at[0], y: e.at[1] }, effectName(e.kind), e.radius);
      const record = stage.effects.at(-1)!;
      expiry.set(record, e.expiresAt);
      record.life = remaining(e.expiresAt, stage.tick);
    }
  });
  return finished;
}

/** One lifetime of a body in the world: its presentation ID and its generation within that lifetime. */
export interface BodyLife { readonly id: BodyId; readonly generation: number }

/**
 * The bodies' lifetimes, from the core's discontinuity markers (27.3 "Frames (3d.3)"). A body gets a new presentation ID
 * when it enters the world and keeps it until it leaves; IDs count across the match, and the wire key maps them outward
 * (#1164). A generation counts within one lifetime: 1 on entry, renewed by a warp, so `(id, generation)` changes whenever a
 * viewer must not interpolate (24.4), and no count of the match's placements or warps reaches a client.
 */
export class BodyLives {
  #serial = 0;
  readonly #lives = new Map<string, BodyLife>();
  #placed: ReadonlySet<string> = new Set();
  /** Bodies already in the world at the start, keyed `kind:id`, in body order. */
  start(keys: Iterable<string>): void { for (const key of keys) this.#begin(key); }
  #begin(key: string): void { this.#lives.set(key, Object.freeze({ id: ++this.#serial as BodyId, generation: 1 })); }
  /**
   * A completed tick's markers. Removals end lifetimes first, so a body that left and entered again in one tick starts a
   * new one. A warp of a body with no lifetime starts one.
   */
  take(markers: readonly Discontinuity[]): void {
    const placed = new Set<string>();
    for (const marker of markers) if (marker.kind === 'removed') this.#lives.delete(bodyKey(marker.body));
    for (const marker of markers) {
      const key = bodyKey(marker.body), life = this.#lives.get(key);
      if (marker.kind === 'placed') { this.#begin(key); placed.add(key); }
      else if (marker.kind === 'warped') {
        if (life) this.#lives.set(key, Object.freeze({ id: life.id, generation: life.generation + 1 })); else this.#begin(key);
      }
    }
    this.#placed = placed;
  }
  get(key: string): BodyLife | undefined { return this.#lives.get(key); }
  /** Whether the body entered the world in the last tick taken. */
  placed(key: string): boolean { return this.#placed.has(key); }
  /** The bodies that entered the world in the last tick taken. */
  get placedKeys(): ReadonlySet<string> { return this.#placed; }
}

/** The participant a player is in an event: its roster place and name. */
export const participantOf = (playerIdx: number, p: Pick<Player, 'name'>): EventParticipant => ({ playerIdx: playerIdx as never, name: p.name });
