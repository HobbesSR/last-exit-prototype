import { itemCatalogue, throwableTuning, weaponVariant, type ItemDefinition } from './item-catalogue.ts';
import { EntityId, EquipmentId, kitId, PresenceId, TOOL_KINDS, type EffectId, type KitId } from '../enum-tables.ts';
import { DISCOVERY_CELL_SIZE, discoveryTables } from '../discovery.ts';
import { MOVEMENT_SPEED, TILE } from '../movement.ts';
import { mapExits } from '../map/world.ts';
import { setupBody } from '../physics/body-spec.ts';
import type { BodySpec, QueryGroup } from '../physics/types.ts';
import { obstacleQueryGroup } from '../obstacle-types.ts';
import { MAX_SHIELD } from './action-records.ts';
import { buildPhysicsGeometry, physicsGate } from './physics-geometry.ts';
import { CONTESTANT_HP, HZ, OVERDRIVE_TICKS, PHYSICS_VERSION } from './rules.ts';
import { sightOf } from './sight-runtime.ts';
import { authoredProps, templatesOf } from './body-templates.ts';
import { checkContainerIds, containerBody } from './containers.ts';
import { siteWeights } from './loot-tables.ts';
import { createRuntimeNavigation } from '../navigation/runtime-map.ts';
import { contentSizes } from './content.ts';
import { Reader, SLOT_COUNT, actorWord, decodeAdmissions, decodeBotRoutes, decodeBotTraces, decodeStep, decodeCues, decodeMemory, decodeSnapshot, effectCode, encodeInbound, encodeSetup } from './tick-codec.ts';
import type { Actor, ActorEntry, BarrelEntry, ContainerEntry, Window, BodyRow, DecodedTick, Presented, Equipment, GateEntry, GroundEntry, Inbound, KnownSetup, Loot, MatchSetup, Memory, MotorSurface, Cue, BotLabel,
  Point, Snapshot, State, StationEntry, Tick, TrapEntry, TrapKind } from './tick-codec.ts';
import type { CatalogueEntry, Combat, ItemTuning } from './tick-layout.generated.ts';
import type { CoreExports } from '../core.ts';
import type { ChargerId, ContainerId, Game, GateId, InventoryItem, Kit, Player, PlayerId, PlayerIdx, PlayerStatus, StationId, TrapId, WeaponType } from '../types.ts';

// The loader half of the live adapter (docs/27.3 "Live adapter (3d.1)"): a freshly created `Game` mapped into the new
// tick's record shapes (`rust/core/src/tick/state.rs`) and the setup a `tick::Match` starts from. It produces plain
// typed objects; the encoder that serializes them into the codec's words (`tick/codec.rs`) is separate. It is a
// match-start loader: a game that has run, or holds anything the new state cannot, is refused.

/** What the setup's numbers stand for, both ways. */
export interface MatchIds {
  /** Core actor identities stay tied to their roster slots when a new connection takes over. */
  actorAtSlot: readonly number[];
  slotOfActor: ReadonlyMap<number, PlayerIdx>;
  actorOfPlayer: ReadonlyMap<PlayerId, number>;
  playerOfActor: ReadonlyMap<number, PlayerId>;
  bindPlayer(slot: PlayerIdx, id: PlayerId): void;
  buildingIds: readonly import('../types.ts').BuildingId[];
  gateIndex: ReadonlyMap<GateId, number>;
  gateIds: readonly GateId[];
  trapIndex: ReadonlyMap<TrapId, number>;
  trapIds: readonly TrapId[];
  /** Station numbers: chargers first, then transit stations, each in map order. */
  chargerIndex: ReadonlyMap<ChargerId, number>;
  transitIndex: ReadonlyMap<StationId, number>;
  stations: readonly ({ kind: 'charging'; id: ChargerId } | { kind: 'transit'; id: StationId })[];
  /** Prop number to authored label, in the old world's admission (ID) order. */
  propNumber: ReadonlyMap<string, number>;
  propLabels: readonly string[];
  /** Container number (the core's ID) to the map's ID, in map order: `containerIds[i]` is container `i`. */
  containerIndex: ReadonlyMap<ContainerId, number>;
  containerIds: readonly ContainerId[];
  /** Geometry number to body ID, in `buildPhysicsGeometry`'s order after `createGame`'s ID sort. */
  geometryNumber: ReadonlyMap<string, number>;
  geometryIds: readonly string[];
}

// ---------------------------------------------------------------------------
// Named constants
// ---------------------------------------------------------------------------

/**
 * The live body capacity: the total and optional body capacities in match setup, and `BODY_CAPACITY` in
 * `rust/core/src/tick/solve.rs` (Rust's `DropTuning::default`). The core's hard guard, `MAX_DYNAMIC`, caps any setup's (29.2 Bounds).
 */
export const DYNAMIC_BODY_CAPACITY = 8192;
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

/** Encode the label-dependent bot ties when a persistent seat gets its current label. */
export function botLabel(labels: Iterable<PlayerId>, id: PlayerId): BotLabel {
  let rank = 0;
  for (const label of labels) if (label < id) rank++;
  return { rank, opportunistic: id.charCodeAt(id.length - 1) % 3 === 0 };
}
const pointOf = (at: { x: number; y: number }): Point => [at.x, at.y];

const PRESENCE: Record<PlayerStatus, PresenceId> = {
  active: PresenceId.active, eliminated: PresenceId.eliminated, escaped: PresenceId.escaped, stranded: PresenceId.stranded,
  transit: PresenceId.transit, respawning: PresenceId.pending,
};

function refuse(why: string): never { throw new RangeError(`tick-match: ${why}`); }

/** Only gladiators bring a kit into the core match. */
const kitOf = (p: Player): KitId | null => p.role === 'gladiator' ? kitId(p.kit) : null;

/**
 * A countdown field becomes a deadline at the game's tick: the old tick decrements in phase 1 of the tick it is about to run
 * (T = tick + 1) and a value reaching zero is ready in that same tick, so a countdown `v` is ready at T = tick + v, which is
 * what `tick >= ready_at` reads.
 */
const deadline = (tick: Tick, remaining: number | undefined): Tick => tick + (remaining !== undefined && remaining > 0 ? remaining : 0);
/**
 * A window for a status countdown `v > 0`: after phase 1 of T = tick + k the old value is `v - k` and the status is in effect
 * while it is above zero, that is while T < tick + v, which is `Window::contains` over [tick, tick + v).
 */
const windowOf = (tick: Tick, remaining: number | undefined): Window | undefined =>
  remaining !== undefined && remaining > 0 ? { activeFrom: tick, expiresAt: tick + remaining } : undefined;

/** A firearm: an omitted weapon type is a pistol and omitted rounds the content's, as `validateItemPayload` reads them. */
function weapon(s: Game, item: { weaponType?: WeaponType | undefined; ammo?: number | undefined }, quality: number): Equipment {
  const type = item.weaponType ?? 'pistol';
  const spec = weaponVariant(s.content, type, quality)?.spec ?? s.content.weapons[type];
  if (!spec) refuse(`missing tuning for weapon ${type}`);
  const rounds = item.ammo ?? spec.ammo;
  return { quality, kind: { kind: EquipmentId.firearm, weapon: type, rounds } };
}

function toolCount(tool: string, count: number | undefined, fallback?: number): number | undefined {
  return throwableTuning(tool) ? (count ?? fallback) : count;
}

function equipmentOf(s: Game, item: InventoryItem): Equipment {
  const quality = item.quality ?? 1;
  if (item.kind === 'weapon') return weapon(s, item, quality);
  if (item.kind === 'cell') return { quality, kind: { kind: EquipmentId.cell, charge: item.charge, ...(item.capacity !== undefined ? { capacity: item.capacity } : {}) } };
  if (item.kind === 'tool') {
    const count = toolCount(item.tool, item.count);
    return { quality, kind: { kind: EquipmentId.tool, tool: item.tool, ...(count !== undefined ? { count } : {}) } };
  }
  return { quality, kind: { kind: EquipmentId.stack, utility: 'medkit', count: item.count } };
}

/** The loot a ground record stands for. */
function lootOf(s: Game, item: Game['items'][number]): Loot {
  const quality = item.quality ?? 1;
  switch (item.kind) {
    case 'access': return { kind: 'accessKey' };
    case 'ammo':
      if (item.family === undefined || item.count === undefined) refuse(`ground ammo ${item.id} lacks its family or count`);
      return { kind: 'ammo', family: item.family, count: item.count };
    case 'weapon': return { kind: 'equipment', equipment: weapon(s, item, quality) };
    case 'cell': return { kind: 'equipment', equipment: { quality, kind: { kind: EquipmentId.cell, charge: item.charge ?? 0, ...(item.capacity !== undefined ? { capacity: item.capacity } : {}) } } };
    case 'tool': {
      if (!item.tool || !TOOL_KINDS.includes(item.tool)) refuse(`ground tool ${item.id} lacks a valid tool kind`);
      const count = toolCount(item.tool, item.count, 1);
      return { kind: 'equipment', equipment: { quality, kind: { kind: EquipmentId.tool, tool: item.tool, ...(count !== undefined ? { count } : {}) } } };
    }
    case 'med':
      return { kind: 'equipment', equipment: { quality, kind: { kind: EquipmentId.stack, utility: 'medkit', count: item.count ?? 1 } } };
    case 'bandage': return { kind: 'bandage' };
  }
}

/** An authored definition as the core declares it (`rust/core/src/tick/catalogue.rs`). */
function itemTuning(item: ItemDefinition): ItemTuning {
  switch (item.kind) {
    case 'weapon': {
      const { spec, magazine } = item;
      return { kind: 'weapon', weapon: { kind: item.weaponType,
        shot: { bloom: spec.bloom ?? 0, damage: spec.damage, speed: spec.speed, life: spec.life, cooldown: spec.cooldown, spread: spec.spread },
        capacity: spec.maxAmmo, ammo: spec.ammo, hearingRange: item.hearingRange, ammoFamily: item.ammoFamily,
        magazine: magazine ? { family: magazine.family, capacity: magazine.magazine, reloadTicks: magazine.reloadTicks } : null } };
    }
    case 'battery': return { kind: 'battery', capacity: item.capacity };
    case 'consumable': return { kind: 'consumable', consumable: { amount: item.amount, stackCapacity: item.stackCapacity, cooldown: item.cooldown } };
    case 'tool': return { kind: 'tool', cooldown: item.cooldown ?? null, throwable: item.throwable ?? null };
    case 'cure': return { kind: 'cure' };
    case 'ammo': return { kind: 'ammo', family: item.family, count: item.count };
  }
}
/** A catalogue as the core takes it, in authored order. */
export function coreCatalogue(items: readonly ItemDefinition[]): CatalogueEntry[] {
  return items.map(item => ({ id: item.id, item: { tier: item.tier, labels: item.labels, tuning: itemTuning(item) } }));
}

function tuningOf(s: Game): Combat {
  const c = s.content, a = c.actorPhysics, h = c.hook, t = c.traps, sizes = contentSizes(c);
  // The fixed table includes codes for kits this content may not offer.
  const kit = (k: Kit) => c.kits[k] ?? { damage: 0, cooldown: 0 };
  return {
    movement: {
      // The core motor (`tick/motor.rs`) takes speed per second, while MOVEMENT_SPEED uses speed per tick.
      motor: { baseSpeed: [MOVEMENT_SPEED.contestant * HZ, MOVEMENT_SPEED.gladiator * HZ],
        boost: [MOVEMENT_SPEED.contestantBoost, MOVEMENT_SPEED.gladiatorBoost], stun: MOVEMENT_SPEED.stun, sneak: MOVEMENT_SPEED.sneak,
        acceleration: a.acceleration, braking: a.braking },
      hook: { range: h.range, speed: h.speed, maxForce: h.maxForce, stiffness: h.stiffness, damping: h.damping, pullSpeed: h.pullSpeed,
        duration: h.durationTicks, cooldown: h.cooldownTicks, standoff: h.standoff, targetDistance: h.targetDistance, breakDistance: h.breakDistance },
      boostDuration: OVERDRIVE_TICKS,
      // Striker's Overdrive cools down by the kit's cooldown (`kit_cooldown[striker]`).
      boostCooldown: kit('striker').cooldown,
    },
    rules: {
      meleeDamage: [kit('warden').damage, kit('specter').damage, kit('striker').damage, kit('hook').damage],
      wardenCooldown: kit('warden').cooldown,
      specterCooldown: kit('specter').cooldown,
      respawnTicks: c.gladiatorRespawnTicks,
      bleed: c.bleed ? {
        bleeding: { interval: c.bleed.intervalTicks, share: c.bleed.share, floor: c.bleed.floor, bound: CONTESTANT_HP },
        weapons: [c.bleed.weapons.pistol ?? 0, c.bleed.weapons.rifle ?? 0, c.bleed.weapons.shotgun ?? 0, c.bleed.weapons.smg ?? 0],
        melee: c.bleed.melee,
        blood: { lifetime: c.bleed.bloodTicks, ...c.bleed.flight },
      } : null,
      deathBlood: c.deathBlood ?? null,
      explosiveBarrel: c.explosiveBarrel ? {
        radius: c.explosiveBarrel.radius,
        fuseTicks: c.explosiveBarrel.fuseTicks,
        chainFuseTicks: c.explosiveBarrel.chainFuseTicks,
        blastRadius: c.explosiveBarrel.blastRadius,
        damage: c.explosiveBarrel.damage,
        impulse: c.explosiveBarrel.impulse,
        actorImpulseLimit: c.explosiveBarrel.actorImpulseLimit,
      } : null,
      hearing: c.hearing ? { ticks: c.hearing.ticks, width: s.map.width, height: s.map.height, cellSize: DISCOVERY_CELL_SIZE } : null,
    },
    items: {
      catalogue: coreCatalogue(itemCatalogue(c)),
      kitChannel: c.kitChannel ?? false,
      dedicatedToolSlot: c.dedicatedToolSlot ?? false,
      autoReload: c.autoReload ?? false,
      manualWeaponPickup: c.manualWeaponPickup ?? false,
      manualToolPickup: c.manualToolPickup ?? false,
      reloading: c.reloading ? { reserveCapacity: [c.reloading.reserves.pistol, c.reloading.reserves.automatic, c.reloading.reserves.shotgun] } : null,
      drops: { groundCapacity: c.itemInstances.groundCapacity, optionalBodyCapacity: DYNAMIC_BODY_CAPACITY, bodyCapacity: DYNAMIC_BODY_CAPACITY,
        dropReserve: c.worldPhysics.dropReserve ?? 0 } },
    interactions: { tile: TILE, transitBase: c.transitTime?.base ?? 0, transitPerUnit: c.transitTime?.perUnit ?? 0, channelTicks: c.channelTicks },
    hazards: {
      mine: { trigger: t.mine.trigger, blast: t.mine.blast, damage: t.mine.damage, worldImpulse: c.worldPhysics.maxImpulse, actorImpulseLimit: a.maxImpulse },
      turret: { ...t.turret },
      flame: { ...t.flame },
      spider: { ...t.spider },
      burn: { flame: c.burn?.flame ?? 0, wall: c.burn?.wall ?? 0 },
    },
    sizes: {
      contestant: { hurt: sizes.contestant.hurt, hit: sizes.contestant.hit, clearance: sizes.contestant.clearance },
      gladiator: { hurt: sizes.gladiator.hurt, hit: sizes.gladiator.hit, clearance: sizes.gladiator.clearance },
    },
    reaches: { ...c.reaches },
    respawn: { ...c.respawn },
    discoveryCellSize: DISCOVERY_CELL_SIZE,
  };
}

/**
 * Map a game `createGame` built, as arranged before its start, into the new tick's setup and the ID maps that go with it.
 * It reads the map, the roster and the content directly: no physics world exists before the start, and the core admits
 * every opening body itself (`place_opening` for the active actors, phase 1's placement for the ground items, #1428).
 * Throws a `RangeError` for a game the setup cannot hold: one not at its start, or holding a projectile, charge, transit
 * or reload in progress.
 */
export function matchSetup(s: Game, extraProps: readonly BodySpec[] = []): { setup: MatchSetup; ids: MatchIds } {
  if (s.version !== PHYSICS_VERSION) refuse('the game was not built by createGame');
  if (s.phase !== 'live') refuse(`the game's phase is ${s.phase}`);
  if (s.tick !== 0) refuse(`the game is at tick ${s.tick}, not its start`);
  if (s.projectiles.length) refuse('a projectile is in flight');

  const tick = s.tick;
  // --- Identities --------------------------------------------------------
  const actorOfPlayer = new Map<PlayerId, number>(), playerOfActor = new Map<number, PlayerId>();
  const actorAtSlot: number[] = [], slotOfActor = new Map<number, PlayerIdx>();
  let contestants = 0, gladiators = 0;
  for (const p of s.players) {
    const kind = p.role, seat = kind === 'contestant' ? p.seat ?? contestants : gladiators;
    if (kind === 'contestant') contestants++; else gladiators++;
    if (!Number.isSafeInteger(seat) || seat < 0) refuse(`${p.id} has an invalid seat ${seat}`);
    const word = actorWord(kind, seat);
    if (actorOfPlayer.has(p.id)) refuse(`duplicate roster label ${p.id}`);
    if (playerOfActor.has(word)) refuse(`${p.id} shares its seat with ${playerOfActor.get(word)}`);
    slotOfActor.set(word, actorAtSlot.length as PlayerIdx);
    actorAtSlot.push(word);
    actorOfPlayer.set(p.id, word); playerOfActor.set(word, p.id);
  }
  const bindPlayer = (slot: PlayerIdx, id: PlayerId) => {
    const word = actorAtSlot[slot]!;
    actorOfPlayer.delete(playerOfActor.get(word)!);
    actorOfPlayer.set(id, word);
    playerOfActor.set(word, id);
  };
  const buildingIds = [...new Set([...s.map.buildings.map(b => b.id), ...s.gates.map(g => g.buildingId), ...s.items.map(i => i.buildingId)].filter(id => id !== undefined))].sort(compare);
  const buildingIndex = new Map(buildingIds.map((id, i) => [id, i] as const));
  const gateIds = s.gates.map(g => g.id), gateIndex = new Map(gateIds.map((id, i) => [id, i] as const));
  const trapIds = s.traps.map(t => t.id), trapIndex = new Map(trapIds.map((id, i) => [id, i] as const));
  const stationList: MatchIds['stations'][number][] = [
    ...s.map.chargers.map(c => ({ kind: 'charging' as const, id: c.id })), ...s.map.stations.map(t => ({ kind: 'transit' as const, id: t.id }))];
  const chargerIndex = new Map(s.map.chargers.map((c, i) => [c.id, i] as const));
  const transitIndex = new Map(s.map.stations.map((t, i) => [t.id, s.map.chargers.length + i] as const));
  const props = [...authoredProps(s), ...extraProps.map(spec => ({ label: spec.id, spec }))];
  const propNumber = new Map(props.map((p, i) => [p.label, i] as const));
  // Containers are numbered in map order; the ID is also the key their contents are drawn under.
  const mapContainers = s.map.containers ?? [];
  checkContainerIds(mapContainers);
  const containerIds = mapContainers.map(c => c.id), containerIndex = new Map(containerIds.map((id, i) => [id, i] as const));
  // The geometry is numbered as `createGame` queued it: built, then sorted by ID.
  const geometry = buildPhysicsGeometry(s.map).sort((a, b) => compare(a.id, b.id));
  const geometryNumber = new Map(geometry.map((g, i) => [g.id, i] as const));

  // --- Actors ------------------------------------------------------------
  const t = templatesOf(s);
  const bodies: BodyRow[] = [];
  const actors: ActorEntry[] = s.players.map(p => {
    if (p.reload) refuse(`${p.id} has a reload in progress`);
    if (p.channel) refuse(`${p.id} is channelling`);
    if (p.transit || p.status === 'transit') refuse(`${p.id} is in transit`);
    const word = actorOfPlayer.get(p.id)!;
    const slots = Array.from({ length: SLOT_COUNT }, (_, i) => {
      const item = p.inventory?.[i];
      if (!item) return null;
      if (item.instanceId === undefined) refuse(`${p.id}'s slot ${i} holds an unidentified item`);
      return { id: item.instanceId, lineage: item.lineageId ?? item.instanceId, equipment: equipmentOf(s, item) };
    });
    const statuses: Actor['statuses'] = {};
    for (const [key, value] of [['boost', p.boost], ['cloak', p.cloak], ['reveal', p.revealed], ['stun', p.stun]] as const) {
      const w = windowOf(tick, value);
      if (w) statuses[key] = w;
    }
    const source = p.aggressor === undefined ? undefined : actorOfPlayer.get(p.aggressor);
    const actor: Actor = {
      presence: PRESENCE[p.status], kit: kitOf(p), level: p.level, kills: p.kills,
      hp: p.hp, maxHp: p.maxHp, shield: p.shield, maxShield: MAX_SHIELD,
      aim: p.heading, sneak: p.input.sneak ?? false, viewLag: p.viewLagTicks ?? 0,
      inventory: { slots, selected: p.selectedSlot ?? 0, reserves: [p.reserves?.pistol ?? 0, p.reserves?.automatic ?? 0, p.reserves?.shotgun ?? 0], keys: p.keys, reload: null, ...(p.reloadsCompleted ? { reloadsCompleted: p.reloadsCompleted } : {}) },
      channel: null, respawnAt: p.respawnAt ?? null, transit: null, bot: p.bot,
      aggression: source !== undefined && p.aggressionUntil !== undefined ? { source, expiresAt: p.aggressionUntil } : null,
      deadlines: { skillReadyAt: deadline(tick, p.cooldown), weaponReadyAt: deadline(tick, p.attackCd), transitReadyAt: deadline(tick, p.railCd) },
      statuses,
    };
    // Every actor's spec: the core gives only active ones a body now, placed where the game put it or nearest it
    // (`place_opening`), and admits the rest from it on a respawn or arrival.
    bodies.push({ id: { kind: EntityId.actor, id: word }, body: setupBody({ ...t.actor[p.role], x: p.x, y: p.y }) });
    return { kind: p.role, seat: word % 2 ** 32, word, actor };
  }).sort((a, b) => a.word - b.word);

  // --- Ground ------------------------------------------------------------
  // Every item starts unplaced, with no body row: the new tick admits them through its own placement at T1.
  const items: GroundEntry[] = [];
  let top = 0;
  for (const item of s.items) {
    const id = item.id as number, lineage = item.lineageId as number | undefined;
    top = Math.max(top, id, lineage ?? 0);
    const dropper = item.droppedBy === undefined ? undefined : actorOfPlayer.get(item.droppedBy);
    if (item.droppedBy !== undefined && dropper === undefined) refuse(`ground item ${id} was dropped by an unknown player`);
    const row: GroundEntry['item'] = { loot: lootOf(s, item), lineage: lineage !== undefined && lineage !== id ? lineage : null,
      unplacedAt: pointOf(item), droppedBy: dropper ?? null, pickupReadyAt: item.pickupAfter ?? 0 };
    Object.defineProperty(row, 'building', { value: item.buildingId === undefined ? null : buildingIndex.get(item.buildingId)!, enumerable: false });
    items.push({ id, item: row });
  }
  items.sort((a, b) => a.id - b.id);
  for (const a of actors) for (const slot of a.actor.inventory.slots) if (slot) top = Math.max(top, slot.id, slot.lineage);
  // The new tick numbers new items from the largest ID it holds (`Ids::from_state`).
  if (s.itemSerial !== undefined && s.itemSerial !== top + 1) refuse(`the next item ID ${s.itemSerial} is not one past the largest held, ${top}`);

  // An obstacle's query group comes from its type's shots and throws (`obstacle-types.ts`); most are `obstacle`.
  const seeThroughGroups = new Map<string, QueryGroup>();
  for (const o of s.map.obstacles) {
    const group = obstacleQueryGroup(o.kind);
    if (group !== 'obstacle') seeThroughGroups.set(`obstacle:${o.id}`, group);
  }
  const geometryGroup = (id: string): QueryGroup =>
    id.startsWith('boundary:') ? 'boundary'
      : id.startsWith('void:') ? 'void'
        : seeThroughGroups.get(id) ?? 'obstacle';

  // --- Props, gates, geometry --------------------------------------------
  props.forEach(({ spec }, i) => bodies.push({
    id: { kind: EntityId.prop, id: i },
    body: setupBody(spec.collisionProfile === 'loot' ? spec : { ...spec, queryGroup: 'solidProp' }),
  }));
  mapContainers.forEach((container, i) => {
    if (container.kind !== 'trunk') bodies.push({ id: { kind: EntityId.container, id: i }, body: setupBody(containerBody(container)) });
  });
  // A gate's body is its closed shape, as `uploadGateBodies` builds it; the new tick removes an open gate's.
  s.gates.forEach((gate, i) => bodies.push({ id: { kind: EntityId.gate, id: i }, body: setupBody({ ...physicsGate({ ...gate, open: false }), queryGroup: 'gate' }) }));
  geometry.forEach((g, i) => bodies.push({ id: { kind: EntityId.geometry, id: i }, body: setupBody({ ...g, mapGeometry: true, queryGroup: geometryGroup(g.id) }) }));

  // --- Records -----------------------------------------------------------
  const gates: GateEntry[] = s.gates.map((g, id) => {
    const gate: GateEntry['gate'] = { open: g.open, locked: g.locked ?? g.kind !== 'door', door: g.kind === 'door', position: pointOf(g) };
    Object.defineProperty(gate, 'building', { value: g.buildingId === undefined ? null : buildingIndex.get(g.buildingId)!, enumerable: false });
    return { id, gate };
  });
  const traps: TrapEntry[] = s.traps.map((trap, id) => {
    const target = trap.targetId == null ? undefined : actorOfPlayer.get(trap.targetId);
    const kind: TrapKind = trap.kind === 'mine' ? { kind: 'mine', spent: trap.spent }
      : trap.kind === 'turret' ? { kind: 'turret', aiming: trap.aiming ?? false }
        : trap.kind === 'flame' ? { kind: 'flame', offset: trap.offset, warning: trap.warning ?? false, firing: trap.firing ?? false }
          : { kind: 'spider', home: [trap.homeX, trap.homeY], target: target ?? null };
    return { id, trap: { position: pointOf(trap), heading: trap.heading, readyAt: deadline(tick, trap.cooldown), kind } };
  });
  const stations: StationEntry[] = [
    ...s.map.chargers.map(c => ({ kind: 'charging' as const, position: pointOf(c) })),
    ...s.map.stations.map(st => ({ kind: 'transit' as const, position: pointOf(st) }))].map((station, id) => ({ id, station }));

  const containers: ContainerEntry[] = mapContainers.map((c, id) => ({ id, container: { kind: c.kind, opened: false,
    ...(c.kind === 'trunk' ? { face: { at: pointOf(c), normal: pointOf(c.normal) } } : {}),
    roll: { key: c.id, weights: siteWeights(s.map, c), labels: [...c.labels] } } }));
  const barrels: BarrelEntry[] = s.content.explosiveBarrel
    ? props.flatMap((p, id) => ('profile' in p && p.profile === 'explosive-barrel') ? [{ id, barrel: { fuse: null, igniter: null } }] : [])
    : [];
  const state: State = { actors, items, projectiles: [], hooks: [], gates, traps, stations, ...(containers.length ? { containers } : {}),
    ...(barrels.length ? { barrels } : {}),
    exits: mapExits(s.map).map(exit => ({ position: pointOf(exit), slots: s.content.exitSlots })), sensors: s.map.sensors.map(pointOf), hazardX: s.hazardX };

  // --- Floors ------------------------------------------------------------
  const ranked = [...s.map.motorSurfaces ?? []].sort((a, b) => compare(a.id, b.id));
  const rank = new Map(ranked.map((f, i) => [f, i] as const));
  const motorSurfaces: MotorSurface[] = [...s.map.motorSurfaces ?? []].sort((a, b) => b.priority - a.priority || compare(a.id, b.id))
    .map(f => ({ idRank: rank.get(f)!, priority: f.priority, origin: [f.x, f.y], size: [f.w, f.h],
      speed: f.speed ?? 1, traction: f.traction ?? 1, braking: f.braking ?? 1, drag: f.drag ?? null }));

  const graceTicks = s.content.hazardGraceTicks;
  const ticksAfterGrace = Math.max(0, s.timeLimit - graceTicks);
  const closeLeadTicks = Math.min(s.content.hazardCloseLeadTicks ?? 0, Math.floor(ticksAfterGrace / 2));
  return {
    setup: { seed: s.seed, timeLimit: s.timeLimit, state, bodies, motorSurfaces,
      hazardAreas: s.map.hazards.map(h => [h.x, h.y, h.w, h.h]),
      hazardWall: {
        mapWidth: s.map.width, graceTicks, closeTick: s.timeLimit - closeLeadTicks,
      },
      // Actors and spots lie inside the map's box (the old collision test's first condition).
      bounds: [0, 0, s.map.width, s.map.height],
      entryX: s.map.entry?.x ?? 0,
      bots: { hearing: s.content.hearingResponse === 'temperament',
        hunting: s.content.hunting === 'front' ? 2 : s.content.hunting === 'sweep' ? 1 : 0,
        portals: s.content.hunterPlanning === 'portals', selectableTransit: s.content.transit === 'selectable',
        bloodSearch: s.content.bloodSearch ?? false,
        roster: s.players.map(p => ({ actor: actorOfPlayer.get(p.id)!,
          ...botLabel(playerOfActor.values(), p.id), inventory: p.inventory !== undefined })) },
      tuning: tuningOf(s), known: knownOf(s, actorOfPlayer, gateIndex) },
    ids: { actorAtSlot, slotOfActor, actorOfPlayer, playerOfActor, bindPlayer, buildingIds, gateIndex, gateIds, trapIndex, trapIds, chargerIndex, transitIndex, stations: stationList,
      propNumber, propLabels: props.map(p => p.label), containerIndex, containerIds, geometryNumber, geometryIds: geometry.map(g => g.id) },
  };
}

/** What scenarios arranged for contestants to know (`Player.knows`), in actor order; a room arranges none. */
function knownOf(s: Game, actorOfPlayer: ReadonlyMap<PlayerId, number>, gateIndex: ReadonlyMap<string, number>): KnownSetup[] {
  return s.players.filter(p => p.knows).map(p => {
    if (p.role !== 'contestant') refuse(`${p.id} is not a contestant, so it cannot be arranged to know anything`);
    const gates = [...p.knows!.gates].map(([id, door]) => {
      const gate = gateIndex.get(id);
      if (gate === undefined) refuse(`${p.id} remembers gate ${id}, which the map lacks`);
      return { gate: gate!, open: door.open, locked: door.locked };
    }).sort((a, b) => a.gate - b.gate);
    return { actor: actorOfPlayer.get(p.id)!, surveyed: [...p.knows!.surveyed].sort((a, b) => a - b), gates };
  }).sort((a, b) => a.actor - b.actor);
}

// ---------------------------------------------------------------------------
// The live match
// ---------------------------------------------------------------------------

/** The core's `match_*` exports (`rust/core/src/lib.rs`). */
interface MatchExports {
  match_new(setup: number, setupLength: number, sightIndex: number, gateSet: number,
    discoveryMap: number, discoveryIndex: number, discoveryGates: number, roofs: number): number;
  match_setup_error_at(): number;
  match_setup_error_reason(out: number, cap: number): number;
  match_free(game: number): void;
  match_set_navigation(game: number, navigation: number): number;
  match_input(game: number, words: number): number;
  match_submit(game: number, tick: number, count: number): number;
  match_submit_flags(game: number): number;
  match_step(game: number): number;
  match_output_len(game: number): number;
  match_snapshot(game: number): number;
  match_memory(game: number, actor: number): number;
  match_bot_route(game: number, actor: number): number;
  match_bot_routes(game: number): number;
  match_bot_traces(game: number): number;
  match_heard(game: number, actor: number): number;
  match_acknowledged(game: number, actor: number): number;
  match_admit(game: number): number;
  match_stand(game: number, actor: number, x: number, y: number): void;
  match_arrange_effect(game: number, kind: number, x: number, y: number, radius: number, expiresAt: number): number;
  match_lab_spring(game: number): number;
  match_lab_impulse(game: number, actor: number, x: number, y: number): number;
  match_lab_diagnostics(game: number): number;
}
type MatchCore = CoreExports & MatchExports;

const live = new FinalizationRegistry<{ core: MatchCore; pointer: number }>(({ core, pointer }) => core.match_free(pointer));

/**
 * A new-tick match started from a game's setup (27.3 "Live adapter (3d.1)"). Every call makes its views after the call, since a
 * call may grow WASM memory, and decodes the output into objects before the next, so nothing borrowed outlives a call.
 */
export class TickMatch {
  readonly setup: MatchSetup;
  readonly ids: MatchIds;
  readonly #core: MatchCore;
  #pointer: number;

  /** Packs `setup` (from `matchSetup(s)`, which the caller may adjust first) and starts the match. Throws when the core refuses it. */
  constructor(s: Game, setup: MatchSetup, ids: MatchIds, navigation?: number) {
    const sight = sightOf(s), map = s.map;
    // The map's handles first: building one may grow the memory, and the core copies them.
    const { core, index, gates } = sight.queryHandles(map);
    const roofs = sight.discoveryHandle(map, discoveryTables);
    const discovery = s.content.discovery ? roofs : 0;
    const matchCore = core as MatchCore;
    const words = encodeSetup(setup), bytes = words.length * 8, buffer = matchCore.core_alloc(bytes) >>> 0;
    if (buffer === 0) throw new Error('tick-match: the core refused the match setup');
    let pointer: number;
    let refused: { at: number; reason: string } | undefined;
    try {
      new Float64Array(matchCore.memory.buffer, buffer, words.length).set(words);
      pointer = matchCore.match_new(buffer, words.length, index, gates, discovery, discovery ? index : 0, discovery ? gates : 0, roofs) >>> 0;
      if (pointer === 0) {
        const at = matchCore.match_setup_error_at() >>> 0;
        const cap = Math.min(bytes, 256);
        const len = cap > 0 ? matchCore.match_setup_error_reason(buffer, cap) >>> 0 : 0;
        const reason = len > 0 ? new TextDecoder().decode(new Uint8Array(matchCore.memory.buffer, buffer, len)) : '';
        refused = { at, reason };
      }
    } finally { matchCore.core_free(buffer, bytes); }
    if (refused) {
      const detail = refused.reason ? `: ${refused.reason} (word ${refused.at})` : '';
      throw new Error(`tick-match: the core refused the match setup${detail}`);
    }
    try {
      const local = navigation === undefined ? createRuntimeNavigation(core, map, contentSizes(s.content)) : undefined;
      try {
        const candidate = navigation ?? local?.pointer;
        if (candidate && !matchCore.match_set_navigation(pointer, candidate))
          throw new Error('tick-match: the core refused the navigation package');
      } finally { local?.release(); }
    } catch (error) {
      matchCore.match_free(pointer);
      throw error;
    }
    this.setup = setup; this.ids = ids; this.#core = matchCore; this.#pointer = pointer;
    live.register(this, { core: matchCore, pointer }, this);
  }

  #live(): number {
    if (this.#pointer === 0) throw new Error('tick-match: the match is disposed');
    return this.#pointer;
  }
  /** The words of the last call's output at `pointer`, decoded by `read`. */
  #read<T>(pointer: number, read: (words: Float64Array) => T): T {
    const core = this.#core, length = core.match_output_len(this.#pointer);
    return read(new Float64Array(core.memory.buffer, pointer >>> 0, length));
  }

  /** Queue inbound rows for `tick`; one flag per row, true when the match queued it. */
  submit(tick: Tick, rows: readonly Inbound[]): boolean[] {
    const game = this.#live(), core = this.#core;
    if (!rows.length) return [];
    const words = encodeInbound(rows);
    const input = core.match_input(game, words.length) >>> 0;
    new Float64Array(core.memory.buffer, input, words.length).set(words);
    core.match_submit(game, tick, rows.length);
    const flags = core.match_submit_flags(game) >>> 0;
    const queued = Array.from(new Uint8Array(core.memory.buffer, flags, rows.length), flag => flag === 1);
    const accepted = rows.filter((_, i) => queued[i]);
    if (accepted.length) for (const take of this.#submitted) take(tick, accepted);
    return queued;
  }
  readonly #followers: ((completed: DecodedTick, presented: Presented) => void)[] = [];
  readonly #submitted: ((tick: Tick, rows: readonly Inbound[]) => void)[] = [];
  /**
   * Hand every completed tick and what it presents to `take` as the step decodes it, before the step returns, and, given `submitted`, the rows
   * the match queued for a tick as they are submitted (the frames, `tick-frame.ts`).
   */
  follow(take: (completed: DecodedTick, presented: Presented) => void, submitted?: (tick: Tick, rows: readonly Inbound[]) => void): void {
    this.#followers.push(take);
    if (submitted) this.#submitted.push(submitted);
  }
  /** Step one tick, or null once the match is over. */
  step(): DecodedTick | null {
    const pointer = this.#core.match_step(this.#live()) >>> 0;
    if (pointer === 0) return null;
    const { completed, presented } = this.#read(pointer, decodeStep);
    for (const take of this.#followers) take(completed, presented);
    return completed;
  }
  snapshot(): Snapshot { return this.#read(this.#core.match_snapshot(this.#live()), decodeSnapshot); }
  #actor(id: PlayerId): number {
    const word = this.ids.actorOfPlayer.get(id);
    if (word === undefined) throw new RangeError(`tick-match: no player ${id}`);
    return word;
  }
  /** A contestant's discovery memory as of the last completed tick; null for none. */
  memory(id: PlayerId): Memory | null { return this.#read(this.#core.match_memory(this.#live(), this.#actor(id)), decodeMemory); }
  /** The remaining route in the core planner, projected on demand for diagnostics. */
  botRoute(id: PlayerId): { x: number; y: number }[] {
    return this.#read(this.#core.match_bot_route(this.#live(), this.#actor(id)), words =>
      Array.from({ length: words.length / 2 }, (_, i) => ({ x: words[i * 2]!, y: words[i * 2 + 1]! })));
  }
  /** Routes for the private snapshot. An empty plan is distinct from an actor with no plan. */
  botRoutes() { return this.#read(this.#core.match_bot_routes(this.#live()), decodeBotRoutes); }
  /** Per-tick bot decision traces (goal, target, steering, and remaining route) for diagnostics. */
  botTraces() { return this.#read(this.#core.match_bot_traces(this.#live()), decodeBotTraces); }
  /**
   * What each viewer may receive at the last completed tick, decided by the core in one call (docs/27.2 "The core's
   * projection"). `held` is how many of its discovered cells the caller already holds; `stranded`, whether the room ended the
   * match stranding its active contestants. `reach` is the potential radius.
   */
  admit(viewers: readonly { id: PlayerId; held: number }[], reach: number, stranded: boolean): ReturnType<typeof decodeAdmissions> {
    const game = this.#live(), core = this.#core;
    const words = [reach, stranded ? 1 : 0, viewers.length, ...viewers.flatMap(v => [this.#actor(v.id), v.held])];
    const input = core.match_input(game, words.length) >>> 0;
    new Float64Array(core.memory.buffer, input, words.length).set(words);
    const pointer = core.match_admit(game) >>> 0;
    if (pointer === 0) throw new Error('tick-match: the core refused the admission request');
    return this.#read(pointer, decodeAdmissions);
  }
  /** An effect arranged before the start, drawn until `expiresAt`; in the frame's order, so effect indices agree. */
  arrangeEffect(kind: EffectId, x: number, y: number, radius: number, expiresAt: Tick): void {
    if (!this.#core.match_arrange_effect(this.#live(), effectCode(kind), x, y, radius, expiresAt)) throw new RangeError('tick-match: the core refused an arranged effect');
  }
  /** Set up a permanent lab spring between two authored prop numbers. */
  labSpring(a: number, b: number, rest: number, stiffness: number, damping: number, maxForce: number): void {
    const core = this.#core, game = this.#live();
    const input = core.match_input(game, 6) >>> 0;
    new Float64Array(core.memory.buffer, input, 6).set([a, b, rest, stiffness, damping, maxForce]);
    if (!core.match_lab_spring(game)) throw new RangeError('tick-match: the core refused a lab spring');
  }
  /** Queue a Lab-only impulse with the core's carried work for the next solve. */
  labImpulse(actor: PlayerId, [x, y]: Point): void {
    if (!this.#core.match_lab_impulse(this.#live(), this.#actor(actor), x, y))
      throw new RangeError('tick-match: the core refused a lab impulse');
  }
  /** Read solver diagnostics on demand, outside the match's published state and recording. */
  labDiagnostics() {
    return this.#read(this.#core.match_lab_diagnostics(this.#live()), words => {
      const r = new Reader(words);
      const point = () => ({ x: r.finite(), y: r.finite() });
      const contacts = Array.from({ length: r.count(9) }, () =>
        ({ a: r.body(), b: r.body(), point: point(), normal: point(), distance: r.finite() }));
      const forces = [];
      while (!r.empty) forces.push({ body: r.body(), point: point(), force: point() });
      return { contacts, forces };
    });
  }
  /** Where an actor without a body stands at the start, as the frames take it from the game. */
  stand(word: number, x: number, y: number): void { this.#core.match_stand(this.#live(), word, x, y); }
  /** The cues a player hears as of the last completed tick, oldest first. */
  heard(id: PlayerId): Cue[] { return this.#read(this.#core.match_heard(this.#live(), this.#actor(id)), decodeCues); }
  /** The last command sequence spent for the player, or null. */
  acknowledged(id: PlayerId): number | null { return this.acknowledgedActor(this.#actor(id)); }
  /** The last command sequence spent for an actor word, for a caller that seats people itself (the waiting yard). */
  acknowledgedActor(word: number): number | null {
    const seq = this.#core.match_acknowledged(this.#live(), word);
    return seq < 0 ? null : seq;
  }
  /** Whether `dispose` has freed the match, after which nothing can be asked of it. */
  get disposed(): boolean { return this.#pointer === 0; }
  dispose(): void {
    if (this.#pointer === 0) return;
    live.unregister(this);
    this.#core.match_free(this.#pointer);
    this.#pointer = 0;
  }
}

/** Map the game and start its match. */
export function createTickMatch(s: Game, navigation?: number): TickMatch {
  const { setup, ids } = matchSetup(s);
  return new TickMatch(s, setup, ids, navigation);
}
