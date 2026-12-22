//! Every record a viewer is sent (docs/24.1, 24.3), declared once. `tools/generate-wire.mjs` writes the descriptor the codec
//! reads, the projection's field lists and the fast part's constants from it.
//!
//! **Disclosure.** Which records a viewer is sent is the projection's decision (`shared/simulation/visibility.ts`). Which of a
//! record's fields it is sent depends on how the projection makes the record (`shared/simulation/projection-contract.ts`):
//! - **Copied: a field declared here is disclosed,** with no other change, to everyone sent the record. These are `Own`,
//!   `Observed`, `Item`, `Trap`, `Projectile`, `Blood`, `Effect` and `Event`. The fields a copy must not take, because
//!   code there decides them, are listed beside the projection.
//! - **Built: a field is sent once its builder sets it.** These are all the others. Until then an optional field is
//!   silently absent, and a required one stops the message from encoding.
//!
//! The codec refuses a field that is sent but not declared. A dev session on JSON skips the codec, so there it passes.
//!
//! Types follow 24.3's inventory: body poses are exact numbers, counters, ticks and IDs unsigned integers, content-derived
//! quantities (hit points, shields, cooldowns, radii, damage) exact numbers, and closed vocabularies tables. A table's
//! order is its numbering on the wire. Changing anything here changes the bytes, so it takes a new `WIRE_VERSION`
//! (`shared/protocol.ts`).

// The declarations are read, not built, until stage 3 encodes them here.
#![allow(dead_code)]

use crate::wire::{Delta, Fast, Layer, PerKind, Schema, Wire};

/// 24.1's quanta: world units, radians, and world units per tick (a projectile's `dx` and `dy`).
const POSITION: f64 = 1.0 / 256.0;
const ANGLE: f64 = 2.0 * std::f64::consts::PI / 65536.0;
const DISPLACEMENT: f64 = 1.0 / 256.0;

/// The messages the codec carries. A session with datagrams is sent `fast` on datagrams and `slow` on its stream (24.5
/// stage 3), and any other `state`.
pub fn schema() -> Schema {
    let mut schema = Schema::default();
    schema.message::<StateMessage>("state", 1);
    schema.message::<FastMessage>("fast", 2);
    schema.message::<SlowMessage>("slow", 3);
    schema
}

#[derive(Wire)]
struct StateMessage {
    state: State,
}

#[derive(Wire)]
#[wire(tag = "phase")]
enum State {
    Live(MatchState),
    Finished(MatchState),
    Waiting(WaitingState),
}

#[derive(Wire)]
struct FastMessage {
    roster_revision: u32,
    /// The version of the slow layers the frame was projected with, so a reader can tell when it reads across the two.
    slow_version: u32,
    state: Delta<FastState>,
}

#[derive(Wire)]
#[wire(tag = "phase")]
enum FastState {
    Live(Fast<MatchState>),
    Finished(Fast<MatchState>),
}

#[derive(Wire)]
struct SlowMessage {
    slow_version: u32,
    items: Layer<Item>,
    gates: Layer<Gate>,
    /// The viewer's own discovery, which its `self` carries in a `state`.
    discovered: Option<Layer<u32>>,
}

/// A match frame. The physics profile and prediction motor are match constants, sent with the map (24.3 proposal 3).
///
/// The fast form rounds only what client prediction does not collide with (24.2 decision 3): the viewer's own record and
/// every body stay exact.
#[derive(Wire)]
struct MatchState {
    tick: u32,
    hazard_x: f64,
    slots: u32,
    exit_slots: Vec<u32>,
    contestants_active: u32,
    #[wire(key = "id")]
    bodies: Option<Layer<Body>>,
    #[wire(key = "id")]
    tethers: Option<Layer<Tether>>,
    #[wire(key = "id")]
    hook_flights: Option<Vec<HookFlight>>,
    prediction_tethered: Option<bool>,
    hook_active: Option<bool>,
    #[wire(name = "self")]
    own: Option<Own>,
    #[wire(key = "playerIdx")]
    players: Vec<Observed>,
    #[wire(slow)]
    items: Layer<Item>,
    #[wire(slow)]
    gates: Layer<Gate>,
    #[wire(key = "id")]
    traps: Vec<Trap>,
    #[wire(key = "id")]
    projectiles: Vec<Projectile>,
    #[wire(key = "id")]
    effects: Vec<Effect>,
    opened_trunks: Option<Vec<u32>>,
    /// Present only while blood lies within reach (#1558 step 4).
    #[wire(key = "id")]
    blood: Option<Vec<Blood>>,
    #[wire(key = "id")]
    events: Option<Vec<Event>>,
    /// The roster the frame was projected against (#1131), added by the transport.
    #[wire(envelope)]
    roster_revision: u32,
}

/// The waiting yard's frame (`shared/simulation/waiting.ts`), in the match frame's shape.
#[derive(Wire)]
struct WaitingState {
    tick: u32,
    bodies: Option<Layer<Body>>,
    tethers: Option<Layer<Tether>>,
    hook_flights: Option<Vec<HookFlight>>,
    #[wire(name = "self")]
    own: Option<Own>,
    players: Vec<Observed>,
    items: Layer<Item>,
    gates: Layer<Gate>,
    traps: Vec<Trap>,
    projectiles: Vec<Projectile>,
    effects: Vec<Effect>,
    events: Vec<Event>,
    roster_revision: u32,
}

/// The viewer's own record. A field is absent when the player has none, never null (24.3 proposal 6).
#[derive(Wire)]
struct Own {
    /// Absent for an actor with a body, whose pose is there only (24.4).
    x: Option<f64>,
    y: Option<f64>,
    hp: Option<f64>,
    max_hp: Option<f64>,
    shield: Option<f64>,
    keys: Option<u32>,
    weapon: Option<u32>,
    kills: Option<u32>,
    level: Option<u32>,
    status: Option<PlayerStatus>,
    cooldown: Option<f64>,
    rail_cd: Option<u32>,
    cloak: Option<u32>,
    revealed: Option<u32>,
    boost: Option<u32>,
    stun: Option<u32>,
    #[wire(raw)]
    heading: Option<f64>,
    last_seq: Option<i32>,
    input_stalled: Option<u32>,
    input_margin: Option<i32>,
    inventory: Option<Vec<Option<Item>>>,
    selected_slot: Option<u32>,
    reserves: Option<PerKind<AmmoFamily, u32>>,
    reload: Option<Reload>,
    reloads_completed: Option<u32>,
    channel: Option<Channel>,
    bleed: Option<f64>,
    burnt: Option<f64>,
    bleed_drained: Option<f64>,
    hit_damaged: Option<f64>,
    respawn_at: Option<u32>,
    discovered: Option<Layer<u32>>,
    projector: Option<Projector>,
    player_idx: Option<u32>,
    /// Gunfire the viewer heard (15), only while a cue lasts.
    heard: Option<Vec<Heard>>,
}

#[derive(Wire)]
struct Reload {
    slot: u32,
    until: f64,
}

/// A charger by its ID, an exit by its index in the map's exit list or a health kit, exactly one of the three.
#[derive(Wire)]
struct Channel {
    station: Option<String>,
    exit: Option<u32>,
    kit: Option<bool>,
    started: u32,
    until: u32,
}

#[derive(Wire)]
struct Projector {
    state: ProjectorState,
    shield: f64,
    capacity: f64,
}

#[derive(Wire)]
struct Heard {
    x: f64,
    y: f64,
    tick: u32,
    until: u32,
}

/// What a viewer learns about another player it can see now. Everything else about them is private (inventory, ability
/// timers, whether a slot is a bot) or unread by the renderer, so it never leaves the server for anyone but the player
/// it describes. This record is copied, so a field added here reaches every opponent in range
/// (`tests/projection-contract.test.js` pins the list).
#[derive(Wire)]
struct Observed {
    player_idx: u32,
    #[wire(raw, grid = ANGLE)]
    heading: f64,
    status: PlayerStatus,
    hp: f64,
    max_hp: f64,
    shield: f64,
    weapon: u32,
    cloak: u32,
    revealed: u32,
    /// Absent for a player with a body, whose pose is there only (24.4).
    #[wire(grid = POSITION)]
    x: Option<f64>,
    #[wire(grid = POSITION)]
    y: Option<f64>,
}

/// An item on the ground, carried, or in a loot table. Each field is copied when present.
#[derive(Wire)]
struct Item {
    #[wire(counter = "item")]
    id: Option<u32>,
    x: Option<f64>,
    y: Option<f64>,
    kind: Option<ItemKind>,
    weapon_type: Option<Weapon>,
    ammo: Option<u32>,
    charge: Option<u32>,
    capacity: Option<u32>,
    count: Option<u32>,
    building_id: Option<String>,
    tier: Option<u32>,
    quality: Option<f64>,
    family: Option<AmmoFamily>,
    tool: Option<ToolKind>,
}

#[derive(Wire)]
struct Gate {
    gate_idx: u32,
    open: bool,
    locked: bool,
}

/// No production map places traps yet (24.3). Authored traps carry only the fields their kind uses, and `spent` is set only once a mine fires (`tick/hazards.rs`).
#[derive(Wire)]
struct Trap {
    id: String,
    kind: TrapKind,
    #[wire(grid = POSITION)]
    x: f64,
    #[wire(grid = POSITION)]
    y: f64,
    #[wire(grid = POSITION)]
    home_x: Option<f64>,
    #[wire(grid = POSITION)]
    home_y: Option<f64>,
    #[wire(raw, grid = ANGLE)]
    heading: Option<f64>,
    offset: Option<f64>,
    cooldown: Option<f64>,
    spent: Option<bool>,
    aiming: Option<bool>,
    firing: Option<bool>,
    warning: Option<bool>,
}

#[derive(Wire)]
struct Projectile {
    #[wire(counter = "serial")]
    id: u32,
    owner: String,
    trap: Option<bool>,
    #[wire(raw, grid = POSITION)]
    x: f64,
    #[wire(raw, grid = POSITION)]
    y: f64,
    #[wire(raw, grid = DISPLACEMENT)]
    dx: f64,
    #[wire(raw, grid = DISPLACEMENT)]
    dy: f64,
    life: u32,
    damage: f64,
    tool: Option<ToolKind>,
}

/// Blood (#1558 step 4): where it lands and from where, its ticks, and its radius (#1570). Its ID is the core's own
/// per-match count (`tick/blood.rs`), so it has a counter of its own.
#[derive(Wire)]
struct Blood {
    #[wire(counter = "blood")]
    id: u32,
    x: f64,
    y: f64,
    from_x: f64,
    from_y: f64,
    thrown: u32,
    landed: u32,
    until: u32,
    radius: f64,
}

#[derive(Wire)]
struct Effect {
    #[wire(counter = "serial")]
    id: u32,
    #[wire(grid = POSITION)]
    x: f64,
    #[wire(grid = POSITION)]
    y: f64,
    kind: EffectKind,
    radius: f64,
    life: u32,
}

#[derive(Wire)]
struct Event {
    #[wire(counter = "serial")]
    id: u32,
    tick: u32,
    kind: EventKind,
    actor: Option<Participant>,
    target: Option<Participant>,
    source: Option<Participant>,
    slots_remaining: Option<u32>,
    text: Option<String>,
    #[wire(counter = "item")]
    cell: Option<u32>,
}

#[derive(Wire)]
struct Participant {
    player_idx: u32,
    name: String,
}

/// A physics body. Its angular velocity and sleep had no reader (#1131 stage 3).
#[derive(Wire)]
struct Body {
    #[wire(counter = "body")]
    id: u32,
    kind: BodyKind,
    /// Omitted when the receiving keyframe already holds it (24.4).
    shape: Option<Shape>,
    x: f64,
    y: f64,
    angle: f64,
    /// Only for bodies the viewer predicts: its own actor and every non-actor.
    vx: Option<f64>,
    vy: Option<f64>,
    generation: u32,
    owner: Owner,
    discontinuity: Option<Discontinuity>,
}

#[derive(Wire)]
enum Shape {
    Circle { radius: f64 },
    Box { hx: f64, hy: f64 },
    Convex { vertices: Vec<Vertex> },
}

#[derive(Wire)]
struct Vertex {
    x: f64,
    y: f64,
}

/// What a body belongs to. A prop's and a container's IDs are authored slots, not counters.
#[derive(Wire)]
enum Owner {
    Actor {
        player_idx: u32,
    },
    Item {
        #[wire(counter = "item")]
        item_id: u32,
    },
    Prop {
        prop_id: u32,
        profile: Option<PropProfile>,
        fuse: Option<u32>,
    },
    Container {
        container_id: u32,
        variant: ContainerVariant,
        opened: bool,
    },
}

#[derive(Wire)]
struct Tether {
    #[wire(counter = "tether")]
    id: u32,
    #[wire(counter = "body")]
    a: u32,
    #[wire(counter = "body")]
    b: u32,
}

#[derive(Wire)]
struct HookFlight {
    #[wire(counter = "tether")]
    id: u32,
    #[wire(counter = "body")]
    a: u32,
    caster_idx: u32,
    #[wire(grid = POSITION)]
    x: f64,
    #[wire(grid = POSITION)]
    y: f64,
    anchored: Option<bool>,
}

#[derive(Wire)]
enum PlayerStatus {
    Active,
    Eliminated,
    Respawning,
    Escaped,
    Stranded,
    Transit,
}

#[derive(Wire)]
enum ProjectorState {
    Unpowered,
    Charging,
    Active,
    Recovering,
}

#[derive(Wire)]
enum ItemKind {
    Weapon,
    Med,
    Cell,
    Access,
    Ammo,
    Bandage,
    Tool,
}

#[derive(Wire)]
enum Weapon {
    Pistol,
    Rifle,
    Shotgun,
    Smg,
}

#[derive(Wire)]
enum AmmoFamily {
    Pistol,
    Automatic,
    Shotgun,
}

#[derive(Wire)]
#[wire(kebab)]
enum ToolKind {
    GrapplingHook,
    ShieldProjector,
    StunPulse,
    Dash,
    ExplosiveGrenade,
    Flashbang,
    ConcussionGrenade,
    ThrowingStar,
}

#[derive(Wire)]
enum BodyKind {
    Actor,
    Prop,
    Static,
}

#[derive(Wire)]
enum Discontinuity {
    Placed,
}

#[derive(Wire)]
#[wire(kebab)]
enum PropProfile {
    ExplosiveBarrel,
}

#[derive(Wire)]
#[wire(kebab)]
enum ContainerVariant {
    GunCase,
    StarredCase,
    AmmoCanister,
}

#[derive(Wire)]
enum TrapKind {
    Mine,
    Turret,
    Flame,
    Spider,
}

#[derive(Wire)]
#[wire(kebab)]
enum EffectKind {
    Shock,
    Scan,
    Slash,
    Loot,
    Upgrade,
    Rail,
    Charge,
    Grapple,
    StunPulse,
    Dash,
    Explosion,
    Flash,
    Concussion,
}

#[derive(Wire)]
#[wire(snake)]
enum EventKind {
    PodPowered,
    CellCharged,
    Eliminated,
    Respawned,
    MatchFinished,
    ShieldCracked,
    StunPulse,
}
