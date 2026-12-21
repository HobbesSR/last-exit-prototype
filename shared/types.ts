// The shared type vocabulary. Everything the simulation, the server and the client exchange is
// named here once, so a field's meaning travels with it instead of decaying into `number`.
//
// Branding policy, chosen for cost rather than purity:
//   * Identifiers are branded. Runtime relation IDs/indices are numeric; legacy boundary labels
//     are strings. One cast where an ID is minted keeps separate identity domains from mixing.
//   * World coordinates and tick counts are plain `number` aliases. They are combined
//     arithmetically on nearly every line; branding them would demand a cast per expression and
//     buy less than the named parameter and field types already give.

import type { RoleGeometry } from './config/body.ts';
import type { ReachRules, RespawnRules } from './config/reach.ts';
import type { BuildingStyleName, ColourName, PieceName, RunKind, ThemeName, WearName } from './appearance-names.ts';

declare const brand: unique symbol;
type Brand<T, B extends string> = T & { readonly [brand]: B };

// ---------------------------------------------------------------------------
// Coordinate spaces
// ---------------------------------------------------------------------------

/**
 * World units. The arena is 24,000 x 12,000 of them; players, items and obstacles all live here.
 */
export type World = number;

/** A point in world space. */
export interface Vec2 {
  x: World;
  y: World;
}

/** A world-space axis-aligned box. */
export interface Box {
  x: World;
  y: World;
  w: World;
  h: World;
}

/** A discrete grid cell coordinate. */
export interface Cell {
  x: number;
  y: number;
}

/** A world-space viewport, which names its extents `width`/`height` rather than `w`/`h`. */
export interface ViewBounds {
  x: World;
  y: World;
  width: World;
  height: World;
}

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

/**
 * A simulation tick count, at `HZ` ticks per second — either an absolute tick or a duration.
 * Every `cooldown`, `life`, `charge` and `*Cd` field in this file is measured in these, and
 * none of them are world units even though both are numbers.
 */
export type Tick = number;

/** Authored live map size keys (`<zoneWidth>x<zoneHeight>`). */
export type MapSize = '12x6' | '24x12' | '36x18';

// ---------------------------------------------------------------------------
// Identifiers
// ---------------------------------------------------------------------------

export type PlayerId = Brand<string, 'PlayerId'>;
/** Dense match-local roster and map indices; legacy IDs remain boundary keys during #1147. */
export type PlayerIdx = Brand<number, 'PlayerIdx'>;
export type GateIdx = Brand<number, 'GateIdx'>;
export type ObstacleId = Brand<string, 'ObstacleId'>;
export type GateId = Brand<string, 'GateId'>;
export type BuildingId = Brand<string, 'BuildingId'>;
export type ItemId = Brand<number, 'ItemId'>;
export type PropId = Brand<number, 'PropId'>;
export type BodyId = Brand<number, 'BodyId'>;
export type TetherId = Brand<number, 'TetherId'>;
/** Temporary artifact/recording boundary, removed by coordinated outward adoption (24.4). */
export type ItemLabel = Brand<string, 'ItemLabel'>;
export type ItemKey = ItemId | ItemLabel;
export type StationId = Brand<string, 'StationId'>;
export type ChargerId = Brand<string, 'ChargerId'>;
/**
 * A channel in progress (F-22, 17.8 LR12): at a charger by its id, or at an exit by its index in the map's exit list
 * (`mapExits`), or a health kit's (`kit`, #1558). It began on `started` and completes on `until` unless movement or a stun
 * interrupts it.
 */
export type PlayerChannel = (
  | { station: ChargerId; exit?: undefined; kit?: undefined }
  | { exit: number; station?: undefined; kit?: undefined }
  | { kit: true; station?: undefined; exit?: undefined }
) & { started: Tick; until: Tick };
export type SensorId = Brand<string, 'SensorId'>;
export type TrapId = Brand<string, 'TrapId'>;
/** A loot container's stable map ID; its contents are keyed by it (F-24). */
export type ContainerId = Brand<string, 'ContainerId'>;
/** Block-graph node key, formatted `"<col>,<row>"`. */
export type NodeId = Brand<string, 'NodeId'>;
/** Serial number shared by projectiles, effects and events, drawn from `Game.serial`. */
export type Serial = number;

// ---------------------------------------------------------------------------
// Closed vocabularies
// ---------------------------------------------------------------------------

export type Role = 'contestant' | 'gladiator';
export type Kit = 'warden' | 'specter' | 'striker' | 'hook';
export type Phase = 'live' | 'finished';
export type PlayerStatus = 'active' | 'eliminated' | 'respawning' | 'escaped' | 'stranded' | 'transit';
export type WeaponType = 'pistol' | 'rifle' | 'shotgun' | 'smg';

/** The SMG is absent from archived and default content sets. */
export type WeaponTable<T> = Record<Exclude<WeaponType, 'smg'>, T> & { smg?: T };
/** `bandage` lies on the ground only: a bleeding contestant consumes it where it lies (#1558). */
export type ItemKind = 'weapon' | 'med' | 'cell' | 'access' | 'ammo' | 'bandage' | 'tool';
export type ToolKind = 'grappling-hook' | 'shield-projector' | 'stun-pulse' | 'dash' | 'explosive-grenade' | 'flashbang' | 'concussion-grenade' | 'throwing-star';
/** L2 reserve rounds (14.1 "Reloading"); a weapon draws from exactly one family. */
export type AmmoFamily = 'pistol' | 'automatic' | 'shotgun';
export type StackKind = 'med';
export type TrapKind = 'mine' | 'turret' | 'flame' | 'spider';
/** See 29 for the sight, reach and collision rules of see-through obstacles. */
export type ObstacleKind = 'ruin-wall' | 'building' | 'window' | 'container' | 'crate' | 'pipe' | 'low-rubble' | 'tree' | 'hedge' | 'chain-link';
export type EffectKind = 'shock' | 'scan' | 'slash' | 'loot' | 'upgrade' | 'rail' | 'charge' | 'grapple' | 'stun-pulse' | 'dash' | 'explosion' | 'flash' | 'concussion';
export type SlotIndex = number;

/**
 * Which doors a navigation grid may route through: `false` respects gate state, `true` routes
 * through unlocked doors, `'all'` ignores locks entirely. Not a boolean — the third case is the
 * one a contestant holding an access charge uses.
 */
export type DoorPermission = boolean | 'all';

// ---------------------------------------------------------------------------
// Equipment
// ---------------------------------------------------------------------------

export interface WeaponSpec {
  name: string;
  ammo: number;
  maxAmmo: number;
  cooldown: Tick;
  damage: number;
  speed: World;
  life: Tick;
  /** Radian offsets applied to the firing heading, one projectile each. */
  spread: number[];
  /** Maximum deterministic shot deviation in radians. */
  bloom?: number;
}

export interface KitSpec {
  name: string;
  color: number;
  damage: number;
  cooldown: Tick;
  skill: string;
}

/**
 * What each trap kind does, as opposed to how it does it.
 *
 * Reach, damage, cadence and projectile behaviour are balance and live here. The arithmetic that
 * makes a trap work - the epsilon that decides a player counts as moving, the radius a spider body
 * occupies - stays in the core's `tick/hazards.rs`, because changing it is a change to the mechanism rather than to
 * the numbers the mechanism runs on.
 */
export interface TrapContent {
  mine: { trigger: World; blast: World; damage: number };
  turret: { range: World; cooldown: Tick; speed: World; damage: number; life: Tick };
  /** `warnAt` and `fireAt` are positions within a `cycle`, and `interval` is the damage cadence. */
  flame: { cycle: Tick; warnAt: Tick; fireAt: Tick; interval: Tick; range: World; cone: number; damage: number };
  spider: { leash: World; acquire: World; step: World; grapple: World; cooldown: Tick; stun: Tick; damage: number };
}

export interface ActorGeometry {
  contestant: RoleGeometry;
  gladiator: RoleGeometry;
}
/** The sizes a display draws for one role: the head, the physics body and the radius combat treats it as (#1982). */
export interface PresentedRoleGeometry { headRadius: number; bodyRadius: number; hurtRadius: number }
export interface PresentedGeometry { contestant: PresentedRoleGeometry; gladiator: PresentedRoleGeometry }
export interface ActorPhysics {
  geometry: ActorGeometry;
  acceleration: number;
  braking: number;
  maxImpulse: number;
  maxSpeed: number;
}
/** Centre-sampled floor motor modifiers. Larger priority wins, then lexical ID. */
export interface MotorSurface extends Box {
  id: string;
  priority: number;
  traction: number;
  braking: number;
  speed: number;
  /** P5 floor drag multiplier; uncovered floor uses 1. */
  drag?: number | undefined;
}
export interface WorldPhysics {
  loot: { radius: number; mass: number; linearDamping: number; angularDamping: number; dropSpeed: number };
  prop: { hx: number; hy: number; mass: number; friction: number; linearDamping: number; angularDamping: number };
  maxImpulse: number;
  /**
   * Dynamic-body slots that ordinary map items leave free, so a player's drop can still be admitted. Without it a map
   * with more items than the world has slots fills the world at tick 0 and every voluntary drop is refused (#523). Omitted is 0.
   */
  dropReserve?: number | undefined;
}
/**
 * The tunable content one match runs on, fixed at its creation and frozen thereafter.
 *
 * The values live in `simulation/content.ts`; the shape lives here with the specs it is made of,
 * because this file is the vocabulary every layer reads and must not import back out of one.
 */
export interface MatchContent {
  /** Use four ordinary inventory slots plus an empty dedicated tool slot. */
  dedicatedToolSlot?: boolean;
  /** Names the content set in a recording header. Changes when any value below changes. */
  id: string;
  actorPhysics: ActorPhysics;
  /**
   * How far an actor reaches to interact or strike, and from what (14, 52, #1982). `basis: 'centre'` compares the
   * distance between centres with each reach, as every shipped set does; `'edge'` measures the gap between edges.
   * Trap ranges (`traps`) obey the same basis.
   */
  reaches: ReachRules;
  /** Where a gladiator may respawn (14 "Gladiators"). */
  respawn: RespawnRules;
  worldPhysics: WorldPhysics;
  hook: { range: number; speed: number; maxForce: number; stiffness: number; damping: number;
    pullSpeed: number; durationTicks: number; cooldownTicks: number; standoff: number; targetDistance: number; breakDistance: number };
  /** L0 item ownership; optional drops stop at this logical ground-entry limit. */
  itemInstances: { groundCapacity: number };
  /**
   * Explicit L2 selection (14.1 "Reloading"); a weapon's `ammo` is then its
   * loaded magazine, at most `magazine`; reloads move rounds from the player's family reserve.
   */
  reloading?: {
    weapons: WeaponTable<{ family: AmmoFamily; magazine: number; reloadTicks: Tick }>;
    reserves: Record<AmmoFamily, number>;
  } | undefined;
  /**
   * Who a match is made of. Its lengths are the role capacities, so spawning, lobby display and
   * matchmaking all count the same list instead of each repeating the numbers.
   */
  roster: {
    contestants: string[];
    gladiators: { name: string; kit: Kit }[];
  };
  /** Equipment definitions enabled for match setup. Older callers use the shipped selection. */
  itemIds?: readonly string[];
  /**
   * Tiers that replace selected non-weapon definitions' authored tiers, by item ID (#1531). A weapon's tier is its
   * definition's identity, so weapons take none.
   */
  itemTiers?: Readonly<Record<string, number>>;
  /** Additional loot labels for selected item definitions, by item ID. */
  itemLabels?: Readonly<Record<string, readonly string[]>>;
  weapons: WeaponTable<WeaponSpec>;
  kits: Record<Kit, KitSpec>;
  traps: TrapContent;
  durationTicks: Tick;
  /** Optional per-map-size match duration overrides (#1626); falls back to `durationTicks`. */
  durationTicksBySize?: Partial<Record<MapSize, Tick>> | undefined;
  /** How long a charge or an escape channel must hold before it completes; movement or a stun loses its progress (17.8 LR12). */
  channelTicks: Tick;
  /** Escape slots at each exit (17.8 LR11). */
  exitSlots: number;
  /** A health kit channels for `channelTicks` and heals and ends bleeding on completion instead of healing at once (#1558). Absent or false: instant. */
  kitChannel?: boolean | undefined;
  /** Firing while the selected firearm's magazine is empty starts a reload when compatible reserve ammo is held (#1615). Absent or false: fire does nothing. */
  autoReload?: boolean | undefined;
  /** Firearms need E or Hand; walking over one never takes it (#1607). Absent or false: walking over takes it. */
  manualWeaponPickup?: boolean | undefined;
  /** Tools need E or Hand, which takes one into the empty tool slot or swaps out the held tool (#1741). Absent or false: walking over takes it. */
  manualToolPickup?: boolean | undefined;
  /**
   * An eliminated actor throws a radial burst of `count` blood splatters around its body (#1621), each flying
   * `flightTicks` to land between `nearDistance` and `farDistance` away with a fullness from `minFullness` to
   * `maxFullness`, and lasting `lifetime` ticks once landed. Absent: none.
   */
  deathBlood?: { lifetime: Tick; count: number; flightTicks: Tick; nearDistance: number; farDistance: number;
    minFullness: number; maxFullness: number } | undefined;
  /** Gladiators remember and investigate seen blood, then search locally (#1633). */
  bloodSearch?: boolean | undefined;
  /**
   * Explosive barrel tuning (#1739). Dynamic pushable barrel props ignite on shots, melee/hunter
   * attacks, or other explosions, then detonate with wall-blocked linear-falloff damage & impulse
   * and chain-ignite nearby barrels. Absent: explosive barrel mechanics are off.
   */
  explosiveBarrel?: {
    radius: World;
    mass: number;
    friction: number;
    linearDamping: number;
    angularDamping: number;
    fuseTicks: Tick;
    chainFuseTicks: Tick;
    blastRadius: World;
    damage: number;
    impulse: number;
    actorImpulseLimit: number;
  } | undefined;
  /**
   * Bleed (17.8 LR9, LR10, #1558): a hit adds its bleed to a pending pool, which a contestant's unmodified maximum health
   * caps. Every `intervalTicks` the pool drains `share` of what is pending into health, never less than `floor` and never
   * more than is left (17.8 "Bleed drain", #1570). `weapons` is each weapon kind's bleed per projectile (every tier), `melee` the gladiators'. Each drained
   * step throws blood, whose decal lasts `bloodTicks` once landed (#1558 step 4). The drop flies `flight.flightTicks` to
   * land between `flight.nearDistance` and `flight.farDistance` away, within a total arc of `flight.arcRadians` centred opposite
   * the bleeder's aim.
   * Absent: no bleed.
   */
  bleed?: { intervalTicks: Tick; share: number; floor: number; weapons: Partial<Record<WeaponType, number>>; melee: number; bloodTicks: Tick;
    flight: { flightTicks: Tick; nearDistance: number; farDistance: number; arcRadians: number } } | undefined;
  /**
   * Burn (17.8 LR10, #1558 step 5): the share, 0 to 1, of the flame trap's and the hazard wall's damage dealt as burn.
   * Burn that reaches a contestant's health also lowers its maximum for the match. Absent: nothing burns.
   */
  burn?: { flame: number; wall: number } | undefined;
  gladiatorRespawnTicks: Tick;
  hazardGraceTicks: Tick;
  /** Target lead before match expiry (#1613), capped at half the time after grace. Absent: closes at the limit. */
  hazardCloseLeadTicks?: Tick | undefined;
  discovery?: boolean | undefined;
  /** P8 local avoidance and actor/solid-prop drop placement (required since #976). */
  dynamicNavigation: boolean;
  /**
   * How a gladiator bot plans a trip that leaves its region: `portals` routes it over the portal
   * graph and searches tiles only for the stretch to the crossing after next (#682, 22.6); unset,
   * it searches tiles all the way to its goal.
   */
  hunterPlanning?: 'portals' | undefined;
  /**
   * Heard gunfire (#684, 14 "Heard gunfire"): a contestant's shot is heard by every other active player
   * within its weapon's `ranges` entry, as the centre of the discovery cell the shooter stood in, for
   * `ticks`. A weapon without an entry is silent; unset, nothing is heard.
   */
  hearing?: { ticks: Tick; ranges: Partial<Record<WeaponType, World>> } | undefined;
  /**
   * How bots act on what they hear (#685, 14 "Heard gunfire"); requires `hearing`. `temperament`: a gladiator
   * that sees no contestant goes to where it last heard a shot; an opportunistic contestant with nothing
   * it needs in mind goes there too, and the others explore away from fresh cues. Unset, bots ignore cues.
   */
  hearingResponse?: 'temperament' | undefined;
  /**
   * Transit routes (#692, 12 "Transit route selection"). `selectable`: a gladiator ready to transit may name
   * any other station ahead of the wall with the `transit` input. Unset, only interact transits, to the next
   * station ahead.
   */
  transit?: 'selectable' | undefined;
  /**
   * How long any transit takes, in ticks: `base + perUnit` × the distance travelled, rounded. Zero is instant;
   * above zero the gladiator is out of the world (`status: 'transit'`) until it lands. Unset, instant.
   */
  transitTime?: { base: Tick; perUnit: number } | undefined;
  /**
   * How gladiator bots hunt (#683, 14 "Gladiator bots"); requires `transit: 'selectable'`. `sweep`: with no contestant
   * seen and nothing heard, a gladiator sweeps regions ahead of the wall rather than waiting at a station, and it
   * transits toward a lead or a sweep when walking to a station and transiting is quicker. Unset, neither.
   */
  hunting?: 'sweep' | 'front' | undefined;
}

/**
 * What a display needs to know of a match's content (22.7): labels, default ammo, role capacities and
 * timers. Display data only; it cannot build a simulation or authorize a choice. Entry ids are plain
 * strings because a descriptor may name content this build does not ship.
 */
export interface ContentPresentation {
  actorGeometry?: PresentedGeometry | undefined;
  contentId: string;
  weapons: { id: string; name: string; ammo: number }[];
  kits: { id: string; name: string; skill: string; color?: number | undefined }[];
  capacity: { contestant: number; gladiator: number };
  durationTicks: Tick;
}

/** Where a recording's display metadata came from; `presentation` is null for unknown content. */
export interface RecordingPresentation {
  source: 'embedded' | 'retained' | 'unknown';
  presentation: ContentPresentation | null;
}

/** Optional only for legacy content/archives. L0 preserves instance and root lineage across owners. */
export interface ItemIdentity<I extends ItemKey = ItemId> {
  instanceId?: I | undefined;
  lineageId?: I | undefined;
  quality?: number | undefined;
}
export interface WeaponItem<I extends ItemKey = ItemId> extends ItemIdentity<I> {
  kind: 'weapon';
  weaponType: WeaponType;
  ammo: number;
}
export interface CellItem<I extends ItemKey = ItemId> extends ItemIdentity<I> {
  kind: 'cell';
  charge: Tick;
  capacity?: number | undefined;
}
export interface StackItem<I extends ItemKey = ItemId> extends ItemIdentity<I> {
  kind: StackKind;
  count: number;
}

/** A carried item. The discriminant guarantees `ammo`, `charge` and `count` cannot be confused. */
export interface ToolItem<I extends ItemKey = ItemId> extends ItemIdentity<I> {
  kind: 'tool';
  tool: ToolKind;
  count?: number | undefined;
}
export type InventoryItem<I extends ItemKey = ItemId> = WeaponItem<I> | CellItem<I> | StackItem<I> | ToolItem<I>;

/** A fixed-length array of `SLOT_COUNT` slots, each either an item or empty. */
export type Inventory<I extends ItemKey = ItemId> = (InventoryItem<I> | null)[];

/**
 * An item lying in the world. It is deliberately wider than {@link InventoryItem}: generated loot
 * carries placement metadata, and the optional payload fields depend on `kind`.
 */
export interface GroundItem<I extends ItemKey = ItemId> extends ItemIdentity<I> {
  id: I;
  x: World;
  y: World;
  kind: ItemKind;
  weaponType?: WeaponType | undefined;
  ammo?: number | undefined;
  charge?: Tick | undefined;
  capacity?: number | undefined;
  /** Rounds in a `weapon`'s magazine is `ammo`; an `ammo` pickup holds `count` rounds of `family`. */
  count?: number | undefined;
  family?: AmmoFamily | undefined;
  tool?: ToolKind | undefined;
  buildingId?: BuildingId | undefined;
  droppedBy?: PlayerId | undefined;
  pickupAfter?: Tick | undefined;
  nodeId?: NodeId | undefined;
  tier?: number | undefined;
}

// ---------------------------------------------------------------------------
// Map
// ---------------------------------------------------------------------------

export interface Obstacle extends Box {
  /** Static use point on a face of this body. The saved table key selects a trunk preset. A marker without one is inert. */
  interaction?: { kind: 'trunk'; side: 'E' | 'S' | 'W' | 'N';
    table?: keyof typeof import('./map/trunk.ts').TRUNK_LOOT; labels?: readonly string[] } | undefined;
  id: ObstacleId;
  kind: ObstacleKind;
  /** Radius, for the circular obstacle form the collision code still supports. */
  r?: number | undefined;
  /**
   * A convex outline in points local to `x`,`y`, for generated geometry that is neither a box nor a
   * circle. Collision, sight and rendering all read it through `shape.ts`. Absent, the record is a
   * box or a circle.
   */
  points?: Vec2[] | undefined;
  buildingId?: BuildingId | undefined;
  color?: number | undefined;
  appearance?: ObstacleAppearance | undefined;
}

export interface Gate {
  id: GateId;
  x: World;
  y: World;
  w: World;
  h: World;
  open: boolean;
  locked: boolean;
  kind: 'door';
  buildingId?: BuildingId | undefined;
}

export interface Building extends Box {
  id: BuildingId;
  nodeId: NodeId;
  appearance?: BuildingAppearance | undefined;
}

export interface RoofAppearance extends BuildingAppearance {
  /** Open freight lids use the container's own paint (#2035). */
  freightPaint?: ColourName | undefined;
}

export interface Roof {
  id: string;
  groupId: string;
  bounds: Box;
  origin: Vec2;
  cellSize: number;
  cells: Cell[];
  overhang?: number | undefined;
  thresholds?: Cell[] | undefined;
  buildingId?: BuildingId | undefined;
  appearance?: RoofAppearance | undefined;
}

/** A ground-plane marking at a door or window: presentation only, never collision, sight or navigation (56.2). */
export interface Decal extends Box {
  /** Chosen by the builder; the renderer styles by it and falls back to `plain`. */
  theme: string;
  marks: 'door' | 'window';
  /** The direction it extends from its wall, away from the building. */
  side: 'N' | 'E' | 'S' | 'W';
}
// ---------------------------------------------------------------------------
// Appearance (29.4, 41.2, 52)
// Minimal optional appearance descriptor for static material, wear/scars, and
// spatial lighting. Presentation only: never collision, sight, navigation, or
// simulation state.
// ---------------------------------------------------------------------------

export interface SurfaceAppearance {
  id?: string | undefined;
  bounds: Box;
  material?: ColourName | undefined;
  weathered?: boolean | undefined;
  curb?: boolean | undefined;
  alpha?: number | undefined;
  segmentSpan?: number | undefined;
  split?: boolean | undefined;
}

export interface BuildingRoofSignAppearance {
  color?: ColourName | undefined;
  backing?: ColourName | undefined;
  stripe?: ColourName | undefined;
  dx?: number | undefined;
  dy?: number | undefined;
  w?: number | undefined;
  h?: number | undefined;
}

export interface BuildingNeglectAppearance {
  /** Top-left offset `(dx, dy)` in template-local world units relative to building origin. */
  fadedPanel?: { dx?: number | undefined; dy?: number | undefined; w?: number | undefined; h?: number | undefined } | undefined;
  /** Center offset `(dx, dy)` in template-local world units relative to building origin. */
  roofDrainStain?: { dx?: number | undefined; dy?: number | undefined; w?: number | undefined; h?: number | undefined } | undefined;
  /** Center offset `(dx, dy)` in template-local world units relative to building origin. */
  floorStain?: { dx?: number | undefined; dy?: number | undefined; w?: number | undefined; h?: number | undefined; x?: number | undefined; y?: number | undefined } | undefined;
  /** Center offset `(dx, dy)` in template-local world units relative to building origin. */
  scorchMark?: { dx?: number | undefined; dy?: number | undefined; w?: number | undefined; h?: number | undefined } | undefined;
  /** Center offset `(dx, dy)` in template-local world units relative to building origin (11.1 §3.3 kinetic damage). */
  impactCrater?: { dx?: number | undefined; dy?: number | undefined; w?: number | undefined; h?: number | undefined } | undefined;
  /** Center offset `(dx, dy)` in template-local world units relative to building origin (11.1 §5.1 edge weed encroachment). */
  vegetationEdge?: { dx?: number | undefined; dy?: number | undefined; w?: number | undefined; h?: number | undefined } | undefined;
}

export interface BuildingAppearance {
  /**
   * A shared building style (#2013), which the client resolves to a roof finish and every paint.
   * A descriptor naming one carries no colour fields; its sign and neglect carry placement only.
   */
  style?: BuildingStyleName | undefined;
  /** The building's wear level beside its style; absent is intact (#2013). */
  wear?: WearName | undefined;
  floorMaterial?: ColourName | undefined;
  wallMaterial?: ColourName | undefined;
  roofPaint?: ColourName | undefined;
  roofRim?: ColourName | undefined;
  interiorTrim?: ColourName | undefined;
  roofSign?: BuildingRoofSignAppearance | undefined;
  neglect?: BuildingNeglectAppearance | undefined;
}

export interface ObstacleAppearance {
  /** Nose direction. The static interaction lives on the opposite side. */
  car?: 'E' | 'S' | 'W' | 'N' | undefined;
  /** Direction of the raised scrap crane boom from its solid tracked base. */
  crane?: 'E' | 'S' | 'W' | 'N' | undefined;
  /** Opt-in static art for authored salvage geometry. */
  salvage?: { piece: 'bank' | 'heap' | 'large-heap' | 'tall'; variant: number; turned: boolean; angle?: number } | undefined;
  /** Corner of a fixed shipping container door nearest its pivot. */
  freightHinge?: 'NW' | 'NE' | 'SE' | 'SW' | undefined;
  /** Folded leaves meet the pin directly. Closed leaves stop at the jamb. */
  freightFolded?: boolean | undefined;
  material?: ColourName | undefined;
  /** Older spelling of `wear: 'weathered'`, still read. New data names the wear. */
  weathered?: boolean | undefined;
  wear?: WearName | undefined;
  theme?: ThemeName | undefined;
  focalRim?: {
    side: 'N' | 'E' | 'S' | 'W';
    color?: ColourName | undefined;
  } | undefined;
}

export type CommercialMarkAppearance =
  | {
      id?: string | undefined;
      kind: 'parking-stripes';
      bounds: Box;
      color?: ColourName | undefined;
      count?: number | undefined;
    }
  | {
      id?: string | undefined;
      kind: 'awning';
      bounds: Box;
      color?: ColourName | undefined;
      stripeColor?: ColourName | undefined;
      weatheredPatch?: boolean | undefined;
    }
  | {
      id?: string | undefined;
      kind: 'sign-panel';
      bounds: Box;
      color?: ColourName | undefined;
    };

export type WearMarkAppearance =
  | {
      id?: string | undefined;
      kind: 'drain-stain';
      bounds: Box;
    }
  | {
      id?: string | undefined;
      kind: 'faded-panel';
      bounds: Box;
      color?: ColourName | undefined;
    }
  | {
      id?: string | undefined;
      kind: 'patch-repair';
      bounds: Box;
      color?: ColourName | undefined;
      seamColor?: ColourName | undefined;
    }
  | {
      id?: string | undefined;
      kind: 'pavement-crack';
      bounds: Box;
      color?: ColourName | undefined;
    }
  | {
      id?: string | undefined;
      kind: 'vegetation-patch';
      bounds: Box;
      color?: ColourName | undefined;
    };

export type ScarMarkAppearance =
  | {
      id?: string | undefined;
      kind: 'scorch-group';
      bounds: Box;
    }
  | {
      id?: string | undefined;
      kind: 'impact-crater';
      bounds: Box;
      color?: ColourName | undefined;
      coreColor?: ColourName | undefined;
      ejectionColor?: ColourName | undefined;
    };

export interface LightingFocalEdgeAppearance {
  color?: ColourName | undefined;
  x?: number | undefined;
  y?: number | undefined;
  w?: number | undefined;
  h?: number | undefined;
  alpha?: number | undefined;
  rimLine?: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    width?: number | undefined;
    alpha?: number | undefined;
  } | undefined;
}

export interface LightingFieldAppearance {
  id: string;
  bounds: Box;
  tint?: ColourName | undefined;
  intensity?: number | undefined;
  falloff?: number | undefined;
  focalEdge?: LightingFocalEdgeAppearance | undefined;
}

export interface LightingAppearance {
  fields?: LightingFieldAppearance[] | undefined;
}

/**
 * A meaning-level piece along an outline (#1695 E3, #1697): `gate` or `broken` at a distance `at`
 * from the outline's first point, covering `span` when it has length. It dresses geometry the
 * builder decided and never changes collision; a skin without the piece draws the plain geometry.
 * The name is read leniently: an unknown one is reported (`appearanceNameIssues`) and drawn plain.
 */
export interface PieceRef {
  name: PieceName;
  at: World;
  span?: World | undefined;
}

/** A deliberate break in a run's collision: open ground, where the run's drawing caps its ends. */
export interface OutlineGap {
  at: World;
  span: World;
}

/**
 * The drawing record for a run (an open path) or a polygon (a closed one), placed beside the
 * obstacles it describes. The obstacles stay the truth for collision, sight and navigation; this
 * says what the outline means so a drawer can dress it: its material, wear and theme, where its
 * gaps fall, and which named pieces sit along it. Distances run along `points` from the first.
 */
export interface OutlineAppearance {
  id?: string | undefined;
  closed: boolean;
  points: Vec2[];
  /** Drawing family for open outlines. An omitted kind uses fence art. */
  runKind?: RunKind | undefined;
  /** Grid piece length along the path, when the outline is a grid run (one cell). */
  pieceLength?: World | undefined;
  material?: ColourName | undefined;
  wear?: WearName | undefined;
  theme?: ThemeName | undefined;
  gaps?: OutlineGap[] | undefined;
  pieces?: PieceRef[] | undefined;
}

export interface ElementAppearance {
  building?: BuildingAppearance | undefined;
  outlines?: OutlineAppearance[] | undefined;
  surfaces?: SurfaceAppearance[] | undefined;
  commercial?: CommercialMarkAppearance[] | undefined;
  wear?: WearMarkAppearance[] | undefined;
  scars?: ScarMarkAppearance[] | undefined;
  lighting?: LightingAppearance | undefined;
}

export interface MapAppearance {
  outlines?: OutlineAppearance[] | undefined;
  surfaces?: SurfaceAppearance[] | undefined;
  commercial?: CommercialMarkAppearance[] | undefined;
  wear?: WearMarkAppearance[] | undefined;
  scars?: ScarMarkAppearance[] | undefined;
  lighting?: LightingAppearance | undefined;
}


export interface Station extends Vec2 {
  id: StationId;
  nodeId: NodeId;
}
export interface Charger extends Vec2 {
  id: ChargerId;
  nodeId: NodeId;
}
export interface Sensor extends Vec2 {
  id: SensorId;
}
/** How a container looks (17.8 LR8). The ammo canister waits for ammunition in the item catalogue (#1468). */
export type ContainerKind = 'gun-case' | 'starred-case' | 'ammo-canister';
/**
 * A builder-placed loot container (F-24, #1468). A contestant opens it once, instantly, and it stays, shown open.
 * Its contents are rolled when it opens, from its tier schedule at its position and the union of its labels (F-25).
 */
interface ContainerSite extends Vec2 {
  schedule: import('./simulation/loot-tables.ts').LootScheduleName;
  id: ContainerId;
  labels: readonly string[];
  /** Quarter turns clockwise its body starts at (#1798); absent is 0. Its footprint turns with it (`map/kernel/contract.ts`). */
  turn?: 0 | 1 | 2 | 3 | undefined;
  /** The region that placed it, when one did. */
  nodeId?: NodeId | undefined;
}

export type Container = ContainerSite & (
  | { kind: ContainerKind }
  | { kind: 'trunk'; normal: Vec2 }
);

export interface Trap extends Vec2 {
  id: TrapId;
  kind: TrapKind;
  homeX: World;
  homeY: World;
  heading: number;
  /** Per-trap phase offset, so identical traps do not fire in lockstep. */
  offset: Tick;
  cooldown: Tick;
  spent: boolean;
  aiming?: boolean | undefined;
  firing?: boolean | undefined;
  warning?: boolean | undefined;
  targetId?: PlayerId | null | undefined;
}

/**
 * Occupied map cells as plain serializable JSON; each run covers [startX, endXExclusive).
 * Coordinates start at the world origin. Construct and read through shared/playable-area.ts
 * rather than encoding or unpacking rows/runs outside shared/.
 */
export interface PlayableArea {
  cellSize: World;
  rows: Array<{ y: number; runs: Array<[number, number]> }>;
}

export type PhysicsPropProfile = 'crate' | 'explosive-barrel';

export interface GameMap<I extends ItemKey = ItemLabel> {
  /** Explicit dynamic prop authoring (crates, explosive barrels), never inferred from map art. */
  physicsProps?: Array<Vec2 & { id: string; profile: PhysicsPropProfile; angle?: number }> | undefined;
  motorSurfaces?: MotorSurface[] | undefined;
  seed: number;
  generator?: string | undefined;
  width: World;
  height: World;
  playableArea?: PlayableArea | undefined;
  buildings: Building[];
  roofs?: Roof[] | undefined;
  decals?: Decal[] | undefined;
  appearance?: MapAppearance | undefined;
  obstacles: Obstacle[];
  gates: Gate[];
  hazards: Box[];
  /** Narrow shortcuts that pass a contestant but not a gladiator. */
  gaps: Vec2[];
  stations: Station[];
  chargers: Charger[];
  /** Loot containers; absent or empty on maps that place none (#1468). */
  containers?: Container[] | undefined;
  sensors: Sensor[];
  items: GroundItem<I>[];
  traps: Trap[];
  entry: Vec2;
  exit: Vec2;
  /** Every exit, when the map has more than one; absent, `exit` is the only one. */
  exits?: Vec2[];
  spawns: Vec2[];
  hunterSpawns?: Vec2[] | undefined;
}

/**
 * The map a game runs on (#1211): the arena without the stores a match changes. Ground items and traps are the
 * game's (`Game.items`, `Game.traps`); stations and chargers never change in a match, so they stay here.
 */
export type MatchMap = Omit<GameMap<ItemId>, 'items' | 'traps'>;

/**
 * The map fields the geometry code reads. Narrower than {@link GameMap} on purpose: collision and
 * sight queries run during generation, before objectives or spawns exist.
 */
export type CollisionMap = Pick<GameMap, 'width' | 'height' | 'obstacles' | 'gates' | 'playableArea'>;

/** The map as generation builds it. Each stage's output is absent until that stage has run. */
export type MapDraft = Omit<GameMap, 'entry' | 'exit' | 'spawns'> & Partial<Pick<GameMap, 'entry' | 'exit' | 'spawns'>>;

// ---------------------------------------------------------------------------
// Simulation
// ---------------------------------------------------------------------------

/** A slot rearrangement request: move or merge the item in `from` into `to`. */
export interface SlotMove {
  from: SlotIndex;
  to: SlotIndex;
}

/**
 * One client's intent for a tick. Every field is optional because a stale or absent client is
 * represented by an empty object, and because bots emit only the fields they mean to drive.
 */
/**
 * The target an input nominates for its interaction (27.2 R8): what the client holds. A gate by its dense slot, a charger or
 * transit station by its authored ID, a ground item by its outward ID (#1164). The new tick validates only that target and
 * never falls through to another; the old tick ignores it.
 */
export type InputTarget = { kind: 'extraction' } | { kind: 'gate'; gateIdx: GateIdx } | { kind: 'station'; id: StationId | ChargerId }
  | { kind: 'item'; id: number }
  /** A loot container by its number in map order, as its physics body's owner names it (#1468). */
  | { kind: 'container'; id: number }
  /**
   * The sanitizer's mark for a pressed interact whose nomination was malformed (27.2 R8). The button is cleared beside it,
   * so the old tick, which reads no target, does nothing; the new tick's core rejects it. Queue admission keeps it; from the
   * wire it is malformed like any other target.
   */
  | { kind: 'unresolved' };

export interface PlayerInput {
  /** Movement axes, each clamped to [-1, 1]. */
  x?: number | undefined;
  y?: number | undefined;
  /** Aim heading in radians. */
  aim?: number | undefined;
  attack?: boolean | undefined;
  skill?: boolean | undefined;
  interact?: boolean | undefined;
  drop?: boolean | undefined;
  sneak?: boolean | undefined;
  slot?: SlotIndex | undefined;
  moveSlot?: SlotMove | undefined;
  /** L2 one-shot commands; present only when sent, so older inputs and snapshots keep their shape. */
  reload?: true | undefined;
  dropAmmo?: { family: AmmoFamily; count: number } | undefined;
  /** A transit destination, by station id (#692); one-shot, present only when sent. */
  transit?: StationId | undefined;
  /** The interaction's nominated target (WIRE_VERSION 12); one-shot, present only when sent. */
  target?: InputTarget | undefined;
  /** Monotonic client sequence number; the server rejects anything not newer than the last. */
  seq?: number | undefined;
  /**
   * The tick this input is for (#1096): the tick that spends it, or nothing does. Every wire input
   * carries one; only in-process inputs omit it, and a tick spends those in arrival order.
   */
  tick?: Tick | undefined;
}

export interface Player<I extends ItemKey = ItemId> extends Vec2 {
  id: PlayerId;
  name: string;
  role: Role;
  kit: Kit;
  bot: boolean;
  hp: number;
  maxHp: number;
  shield: number;
  projector?: { state: 'unpowered' | 'charging' | 'active' | 'recovering'; shield: number; capacity: number } | undefined;
  /** Access charges held, spent on locked doors. */
  keys: number;
  /** Renderer weapon index: 0 for none, otherwise the `WEAPONS` key order plus one. */
  weapon: number;
  kills: number;
  level: number;
  status: PlayerStatus;
  cooldown: Tick;
  attackCd: Tick;
  railCd: Tick;
  cloak: Tick;
  revealed: Tick;
  boost: Tick;
  stun: Tick;
  heading: number;
  input: PlayerInput;
  /** The newest sequence a tick has *consumed*. What the client reconciles against. */
  lastSeq: number;
  /** Inputs accepted but not yet spent, in sequence order. A tick spends at most one. */
  inputQueue?: PlayerInput[] | undefined;
  /** The newest sequence *accepted*, which guards ordering and duplicates on arrival. */
  receivedSeq?: number | undefined;
  /** Consecutive ticks with no input to spend, so a repeat is distinguishable from a real input. */
  inputStalled?: number | undefined;
  /**
   * The smallest margin, in ticks, of the stamped inputs that arrived before this tick: how long
   * before its tick each was buffered, negative when it came too late and was discarded. Absent when
   * none arrived. The client steers its send rate by it (`shared/input-clock.ts`).
   */
  inputMargin?: number | undefined;
  /** The same, gathered for the next tick from arrivals since the last. Never transmitted. */
  inputMarginNext?: number | undefined;
  /** How far ahead of the next tick a stamp may be, from latency the server measured itself. */
  inputLeadTicks?: number | undefined;
  /** How far behind this player's view runs, in ticks, from latency the server measured itself. */
  viewLagTicks?: number | undefined;
  inventory?: Inventory<I> | undefined;
  selectedSlot?: SlotIndex | undefined;
  /** L2 reserve rounds per family, outside the six slots. Contestants only. */
  reserves?: Record<AmmoFamily, number> | undefined;
  /** An L2 reload in progress: the slot and weapon instance it fills, and the tick it completes. */
  reload?: { slot: SlotIndex; instanceId: I; until: Tick } | null | undefined;
  /** Cumulative reloads completed this match (#1614); present only once positive. */
  reloadsCompleted?: number | undefined;
  /** Remaining bot route in world points, for content that plans over free-space tiles (22.6). */
  route?: Vec2[] | undefined;
  /** The channel the player holds (F-22), or null for none: absent from a projection when none. */
  channel?: PlayerChannel | null | undefined;
  /** Pending bleed (#1558): the health still to drain, present only while bleeding. */
  bleed?: number | undefined;
  /** Maximum health lost to burn this match (#1558 step 5); `maxHp` is already reduced by it. Present only once burned. */
  burnt?: number | undefined;
  /** Cumulative health lost to bleed drain this match (#1572); present only once bleed has drained. */
  bleedDrained?: number | undefined;
  /** Cumulative health lost to hits/hazards after shield absorption (#1572); present only once positive. */
  hitDamaged?: number | undefined;
  respawnAt?: Tick | null | undefined;
  /** Where a gladiator in transit lands, and on which tick (#692); present only while `status` is `transit`. */
  transit?: { to: StationId; arriveAt: Tick } | undefined;
  /** The tick the last client packet was accepted on, used to expire stale input. */
  inputTick?: Tick | undefined;
  /** World distance covered this tick; motion mines read it. */
  movedThisTick?: World | undefined;
  aggressor?: PlayerId | undefined;
  aggressionUntil?: Tick | undefined;
  /**
   * The contestant's roster place, kept for contestants only: used for bot costume variation
   * in the client (#2016). A frame carries the place its players held at that tick, so a delayed
   * spectator view and a replay keep each player's own seat. It belongs to the roster place, so
   * joining it, handing it back to a bot, resuming a connection or changing kit or seat keeps it.
   */
  seat?: number | undefined;
  /** Authoritative discovery state, kept for contestants only. */
  discovery?: DiscoveryMemory | undefined;
  /**
   * Knowledge a scenario arranges before the start (27.2 "Test API"): the discovery cells a contestant has surveyed and
   * the doors it remembers, by gate ID. The core's setup takes it (`MatchSetup.known`); a room never sets it.
   */
  knows?: { surveyed: Iterable<number>; gates: ReadonlyMap<string, { open: boolean; locked: boolean }> } | undefined;
  /** Gunfire this player has heard (#684), newest last. Non-enumerable, like `discovery`, so it stays out of snapshots. */
  heard?: HeardCue[] | undefined;
}

/** Where a hearer heard a shot: a coarse cell's centre, never the shooter (15). Live until tick `until`. */
export interface HeardCue extends Vec2 {
  tick: Tick;
  until: Tick;
}

export interface DiscoveryWire {
  k: number;
  all?: number[] | undefined;
  set?: number[] | undefined;
}

export interface DiscoveryMemory {
  discovered: Set<number>;
  /** Cells a bot has had in line of sight, which it searches against; `discovered` is the view window's geometry (#230). */
  seen?: Set<number> | undefined;
  /** Items as last seen, kept for bots, which decide from them (#230). Never projected or recorded. */
  items?: Map<ItemId, GroundItem> | undefined;
  /**
   * Every cell the view window has covered, void or not, kept for bots: the layout their
   * navigation may treat as known (22.6). `discovered` leaves out cells whose centre is off the
   * playable ground, which the minimap has nothing to draw in.
   */
  surveyed?: Set<number> | undefined;
  /** Doors as a bot last observed them, by sight or by trying one (22.6.2, "Doors"). Never projected or recorded. */
  gates?: Map<GateId, GateObservation> | undefined;
  /** Counts each change to what a bot knows, so a plan made before one is known to be stale. */
  revision?: number | undefined;
}

/** A door's state as one contestant last observed it: never the live gate, which may have changed since. */
export interface GateObservation {
  open: boolean;
  locked: boolean;
}

export interface Projectile extends Vec2 {
  id: Serial;
  /** The player or trap that fired it. */
  owner: PlayerId | TrapId;
  trap?: boolean | undefined;
  tool?: ToolKind | undefined;
  dx: World;
  dy: World;
  life: Tick;
  damage: number;
}

/**
 * Blood a bleed tick threw (#1558 step 4; 13 F-23; 17.8 LR9): at `x`, `y` it lands, from `fromX`, `fromY` where the
 * bleeder stood. It is in flight from `thrown` to `landed`, then a decal until `until`, when it is gone. A decal's
 * normalized age is the tick less `landed` over `until` less `landed` (17.8 "Blood colour and age"). It names nobody.
 * `radius` is how far its decal reaches, from how full the bleeder's pool was (#1570).
 */
export interface BloodDrop extends Vec2 {
  id: number;
  radius: World;
  fromX: World;
  fromY: World;
  thrown: Tick;
  landed: Tick;
  until: Tick;
}

export interface Effect extends Vec2 {
  id: Serial;
  kind: EffectKind;
  radius: World;
  life: Tick;
}

export interface EventParticipant { playerIdx: PlayerIdx; name: string; }
export type GameEventPayload =
  | { kind: 'pod_powered'; actor: EventParticipant; slotsRemaining: number }
  | { kind: 'cell_charged'; actor: EventParticipant }
  | { kind: 'shield_cracked'; actor: EventParticipant; cell: number }
  | { kind: 'stun_pulse'; actor: EventParticipant; cell: number }
  | { kind: 'eliminated'; target: EventParticipant; source?: EventParticipant }
  | { kind: 'respawned'; actor: EventParticipant }
  | { kind: 'match_finished' };
export type GameEvent = { id: Serial; tick: Tick } & GameEventPayload;

/** Synchronous item operations bound explicitly when preparing a stepping game. */
export interface ItemAllocator {
  allocate(s: Game): ItemId;
  ensure(s: Game, item: InventoryItem): void;
  nextId(s: Game): ItemId;
}

export interface Game {
  /** Private core binding supplied before item normalization. */
  itemAllocator?: ItemAllocator | undefined;
  /** Private match identity registry, including labels of consumed items. */
  itemIdentities?: import('./item-instances.ts').ItemRegistry | undefined;
  /** Legacy phase for reserving instance labels (24.4). */
  scatterSerial?: number | undefined;
  /** L0 deterministic allocation counter; independent of legacy RNG/event IDs. */
  itemSerial?: number | undefined;
  version: string;
  /** The tunable content this match was created with, fixed for its lifetime. */
  content: MatchContent;
  /** Resolved match duration in ticks for this match's map size (#1626). */
  timeLimit: Tick;
  seed: number;
  /** Seeded PRNG state, carried in snapshots so a replay resumes the same stream. */
  rng: number;
  tick: Tick;
  phase: Phase;
  /** The arena: read-only once the game is prepared. Its gate list is `gates`, which it carries as geometry. */
  map: MatchMap;
  /** The ground (#1211). A published frame holds this list, so a step replaces it rather than editing it (ground-items.ts). */
  items: GroundItem<ItemId>[];
  /** The live traps, in map order. */
  traps: Trap[];
  /**
   * The doors, in map order: the same list as `map.gates`, which collision and sight read as geometry. Only `open`
   * and `locked` change in a match, and the game writes them through this list (docs/27 "The state flip", step 3).
   */
  gates: Gate[];
  players: Player[];
  projectiles: Projectile[];
  effects: Effect[];
  events: GameEvent[];
  /** Escape pod slots still unclaimed. */
  slots: number;
  /** World x of the advancing wall; anything west of it takes damage. */
  hazardX: World;
  serial: Serial;
}

export type SnapshotItem<I extends ItemKey = ItemId> = Omit<GroundItem<I>, 'x' | 'y'> & Partial<Vec2>;
export type GateState = { gateIdx: GateIdx; open: boolean; locked: boolean };
export type SeatMetadata = { playerIdx: PlayerIdx; id: PlayerId; name: string; role: Role; kit: Kit; seat?: number };

/** A complete authoritative capture. Physical entity poses belong to bodies alone. */
export interface Snapshot<I extends ItemKey = ItemId> {
  itemSerial?: number | undefined;
  physicsProfile?: string;
  bodies?: import('./physics/types.ts').PhysicsBodyView[];
  tethers?: import('./physics/types.ts').PhysicsTetherView[];
  hookFlights?: import('./physics/types.ts').NumericHookFlight[];
  /** Private authoritative gameplay physics state, never an exact backend checkpoint or live projection. */
  physics?: import('./physics/types.ts').PhysicsGameplayState;
  version: string;
  duration: Tick;
  tick: Tick;
  phase: Phase;
  /** The old tick's match RNG. A frame on the new tick's path has none (27.3 "Frames (3d.3)"), since that tick keeps none. */
  rng?: number;
  hazardX: World;
  slots: number;
  /** Each exit's unclaimed slots, in the map's exit order (`mapExits`): an exit at 0 is spent (17.8 LR11). */
  exitSlots: number[];
  serial: Serial;
  players: Array<Omit<Player<I>, 'x' | 'y'> & { playerIdx: PlayerIdx; x?: number; y?: number }>;
  items: SnapshotItem<I>[];
  gates: GateState[];
  traps: Trap[];
  projectiles: Projectile[];
  effects: Effect[];
  events: GameEvent[];
  /** Blood in flight and landed, in ID order: present only while there is some, so content without bleed is unchanged. */
  blood?: BloodDrop[];
  /** Map container indices for opened static trunks in the projected area. */
  openedTrunks?: number[];
}

/**
 * A record produced by a projection contract: the permitted subset of a source object, plus the
 * legacy keys older recordings still carry. It is wire data, never a live simulation object.
 */
export type Projected<T> = Partial<T> & Record<string, unknown>;

/** A gate as the client remembers it, which may be stale rather than current. */
export interface ObservedGate extends Gate {
  known: boolean;
  stale: boolean;
  lastSeenTick?: Tick | undefined;
}
