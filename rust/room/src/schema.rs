//! Every record a viewer is sent (docs/24.1, 24.3), declared once. `tools/generate-wire.mjs` writes the descriptor the codec
//! reads, the projection's field lists and the fast part's constants from it.
//!
//! **Disclosure.** Which records a viewer is sent is the core's decision (`rust/core/src/tick/admission.rs`). Which of a
//! record's fields it is sent depends on how `views.rs` makes the record:
//! - **Copied: a field declared here is disclosed,** with no other change, to everyone sent the record. These are `Own`,
//!   `Observed`, `Item`, `Trap`, `Projectile`, `Blood`, `Effect` and `Event`. Code there overwrites the fields it
//!   decides.
//! - **Built: a field is sent once its builder sets it.** These are all the others. Until then an optional field is
//!   silently absent, and a required one stops the message from encoding.
//!
//! A record has no fields but those declared here, in the codec's bytes and in a dev session's JSON alike.
//!
//! Types follow 24.3's inventory: body poses are exact numbers, counters, ticks and IDs unsigned integers, content-derived
//! quantities (hit points, shields, cooldowns, radii, damage) exact numbers, and closed vocabularies tables. A table's
//! order is its numbering on the wire. Changing anything here changes the bytes, so it takes a new `WIRE_VERSION`
//! (`shared/protocol.ts`).

use std::rc::Rc;

use last_exit_core::tick::{MAX_REWIND_TICKS, REPEAT_TICKS, Tick};

use crate::json::Json;
use crate::layout::Layout;
use crate::receive::{BASE_LEAD, INTERPOLATION_DELAY, LEAD_ROUND_TRIPS, MAX_LEAD};
use crate::wire::{Delta, Fast, Layer, PerKind, Schema, Wire};

/// 24.1's quanta: world units, radians, and world units per tick (a projectile's `dx` and `dy`).
const POSITION: f64 = 1.0 / 256.0;
const ANGLE: f64 = 2.0 * std::f64::consts::PI / 65536.0;
const DISPLACEMENT: f64 = 1.0 / 256.0;

/// The messages the codec carries. A session with datagrams is sent `fast` on datagrams and `slow` on its stream (24.5
/// stage 3), and any other `state`.
pub const STATE: u32 = 1;
pub const FAST: u32 = 2;
pub const SLOW: u32 = 3;

pub fn schema() -> Schema {
    let mut schema = Schema::default();
    schema.message::<StateMessage>("state", STATE);
    schema.message::<FastMessage>("fast", FAST);
    schema.message::<SlowMessage>("slow", SLOW);
    schema.constant("INPUT_LEAD_BASE_TICKS", BASE_LEAD);
    schema.constant("INPUT_LEAD_ROUND_TRIPS", LEAD_ROUND_TRIPS);
    schema.constant("INTERPOLATION_DELAY_TICKS", INTERPOLATION_DELAY);
    schema.constant("MAX_INPUT_LEAD_TICKS", MAX_LEAD);
    schema.constant("MAX_VIEW_LAG_TICKS", MAX_REWIND_TICKS as Tick);
    schema.constant("REPEAT_TICKS", REPEAT_TICKS);
    schema.constant(
        "DRAFT_COLUMNS",
        last_exit_core::tick::gladiators::DRAFT_COLUMNS,
    );
    for &(name, id) in last_exit_core::tick::gladiators::CARD_IDS {
        schema.constant(name, u32::from(id));
    }
    schema
}

#[derive(Json, Wire)]
pub struct StateMessage {
    pub state: State,
}

#[derive(Clone, Json, Wire)]
#[wire(tag = "phase")]
pub enum State {
    Live(MatchState),
    Finished(MatchState),
    Waiting(WaitingState),
}

#[derive(Wire)]
pub struct FastMessage {
    pub roster_revision: u32,
    /// The version of the slow layers the frame was projected with, so a reader can tell when it reads across the two.
    pub slow_version: u32,
    pub state: Delta<FastState>,
}

#[derive(Wire)]
#[wire(tag = "phase")]
pub enum FastState {
    Live(Fast<MatchState>),
    Finished(Fast<MatchState>),
}

#[derive(Wire)]
pub struct SlowMessage {
    pub slow_version: u32,
    pub items: Layer<Rc<Item>>,
    pub gates: Layer<Rc<Gate>>,
    /// The viewer's own discovery, which its `self` carries in a `state`.
    pub discovered: Option<Layer<u32>>,
}

/// A match frame. The physics profile and prediction motor are match constants, sent with the map (24.3 proposal 3).
///
/// The fast form rounds only what client prediction does not collide with (24.2 decision 3): the viewer's own record and
/// every body stay exact.
#[derive(Clone, Json, Wire)]
pub struct MatchState {
    pub tick: u32,
    pub hazard_x: f64,
    pub slots: u32,
    pub exit_slots: Vec<u32>,
    pub contestants_active: u32,
    /// Public roster status for the pursuit kits, independent of body admission.
    #[wire(key = "playerIdx")]
    pub hunters: Option<Vec<HunterStatus>>,
    #[wire(key = "id")]
    pub bodies: Option<Layer<Rc<Body>>>,
    #[wire(key = "id")]
    pub tethers: Option<Layer<Rc<Tether>>>,
    #[wire(key = "id")]
    pub hook_flights: Option<Vec<HookFlight>>,
    pub prediction_tethered: Option<bool>,
    pub hook_active: Option<bool>,
    #[wire(name = "self")]
    pub own: Option<Own>,
    #[wire(key = "playerIdx")]
    pub players: Vec<Observed>,
    #[wire(slow)]
    pub items: Layer<Rc<Item>>,
    #[wire(slow)]
    pub gates: Layer<Rc<Gate>>,
    #[wire(key = "id")]
    pub traps: Vec<Trap>,
    #[wire(key = "id")]
    pub projectiles: Vec<Projectile>,
    #[wire(key = "id")]
    pub effects: Vec<Effect>,
    pub opened_trunks: Option<Vec<u32>>,
    pub lit_stations: Option<Vec<String>>,
    /// Present only while blood lies within reach (#1558 step 4).
    #[wire(key = "id")]
    pub blood: Option<Vec<Blood>>,
    #[wire(key = "id")]
    pub events: Option<Vec<Event>>,
    /// The roster the frame was projected against (#1131), added by the transport.
    #[wire(envelope)]
    pub roster_revision: u32,
}

#[derive(Clone, Json, Wire)]
pub struct HunterStatus {
    pub player_idx: u32,
    pub down: bool,
    /// Only hunters know the return deadline.
    pub respawn_at: Option<u32>,
}

/// The waiting yard's frame (`shared/simulation/waiting.ts`), in the match frame's shape.
#[derive(Clone, Json, Wire)]
pub struct WaitingState {
    pub tick: u32,
    pub bodies: Option<Layer<Rc<Body>>>,
    pub tethers: Option<Layer<Rc<Tether>>>,
    pub hook_flights: Option<Vec<HookFlight>>,
    #[wire(name = "self")]
    pub own: Option<Own>,
    pub players: Vec<Observed>,
    pub items: Layer<Rc<Item>>,
    pub gates: Layer<Rc<Gate>>,
    pub traps: Vec<Trap>,
    pub projectiles: Vec<Projectile>,
    pub effects: Vec<Effect>,
    pub events: Vec<Event>,
    pub roster_revision: u32,
}

/// The viewer's own record. A field is absent when the player has none, never null (24.3 proposal 6).
#[derive(Clone, Default, Json, Wire)]
pub struct Own {
    /// Absent for an actor with a body, whose pose is there only (24.4).
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub hp: Option<f64>,
    pub max_hp: Option<f64>,
    pub shield: Option<f64>,
    pub keys: Option<u32>,
    pub weapon: Option<u32>,
    pub kills: Option<u32>,
    pub level: Option<u32>,
    pub status: Option<PlayerStatus>,
    pub cooldown: Option<f64>,
    pub rail_cd: Option<u32>,
    pub cloak: Option<u32>,
    pub revealed: Option<u32>,
    pub boost: Option<u32>,
    pub stun: Option<u32>,
    /// The Dash carrying the player on the next tick, for prediction.
    pub dash: Option<Dash>,
    /// The momentum a grappling hook left the player, for prediction.
    pub fling: Option<Fling>,
    #[wire(raw)]
    pub heading: Option<f64>,
    pub last_seq: Option<i32>,
    pub input_stalled: Option<u32>,
    pub input_margin: Option<i32>,
    pub inventory: Option<Vec<Option<Item>>>,
    pub selected_slot: Option<u32>,
    pub reserves: Option<PerKind<AmmoFamily, u32>>,
    pub reload: Option<Reload>,
    pub reloads_completed: Option<u32>,
    pub channel: Option<Channel>,
    pub bleed: Option<f64>,
    pub burnt: Option<f64>,
    pub bleed_drained: Option<f64>,
    pub hit_damaged: Option<f64>,
    pub respawn_at: Option<u32>,
    pub discovered: Option<Layer<u32>>,
    pub projector: Option<Projector>,
    pub player_idx: Option<u32>,
    /// Gunfire the viewer heard (15), only while a cue lasts.
    pub heard: Option<Vec<Heard>>,
    pub hunter: Option<Hunter>,
    pub frost: Option<u32>,
    pub slam_at: Option<u32>,
    pub launch_until: Option<u32>,
    pub frozen_until: Option<u32>,
    pub chill_through: Option<Vec<u32>>,
    pub build: Option<HunterBuild>,
    pub journey: Option<Journey>,
    /// Recovery between hunter shots, for the FIRE meter and Hammer run prediction.
    pub attack_cd: Option<u32>,
}

#[derive(Clone, Debug, Default, Json, Wire)]
pub struct Hunter {
    pub attack_at: u32,
    pub attack_kind: u32,
    pub left_hand: bool,
    pub skill_at: u32,
    pub ultimate_at: u32,
    pub ultimate_until: u32,
    pub boost_until: u32,
    #[wire(raw)]
    pub boost_aim: f64,
    pub charge_at: u32,
    pub lunges: u32,
    pub firing: bool,
    #[wire(raw)]
    pub wave_x: f64,
    #[wire(raw)]
    pub wave_y: f64,
    #[wire(raw)]
    pub wave_aim: f64,
    #[wire(raw)]
    pub attack_aim: f64,
    #[wire(raw)]
    pub reach: f64,
    #[wire(raw)]
    pub spread: f64,
    #[wire(raw)]
    pub halo: f64,
    pub lunge_until: u32,
}

#[derive(Clone, Debug, Json, Wire)]
pub struct FrostMark {
    pub player_idx: u32,
    pub marks: u32,
}

#[derive(Clone, Debug, Json, Wire)]
pub struct HunterBuild {
    pub banked: u32,
    pub cards: Vec<u32>,
    pub offer: Vec<u32>,
    pub ultimate_cd: u32,
    pub ultimate_total: u32,
    pub skill_total: u32,
    pub attack_total: u32,
    pub frosted: Option<Vec<FrostMark>>,
    pub follow_until: u32,
    pub primed: bool,
    pub trigger_down: bool,
    #[wire(raw)]
    pub heat: f64,
    pub coolant: Option<u32>,
    pub locked_until: u32,
    pub ammo: u32,
    pub reload_until: u32,
    pub recover_at: u32,
    pub recover_until: u32,
    pub deaths: u32,
}

#[derive(Clone, Debug, Json, Wire)]
pub struct Journey {
    #[wire(raw)]
    pub x: f64,
    #[wire(raw)]
    pub y: f64,
    #[wire(raw)]
    pub to_x: f64,
    #[wire(raw)]
    pub to_y: f64,
    pub started: u32,
    pub until: u32,
}

/// `until` is the first tick without it.
#[derive(Clone, Json, Wire)]
pub struct Dash {
    pub until: u32,
    #[wire(raw)]
    pub aim: f64,
}

/// `until` is the first tick without it; the velocity is what it began with.
#[derive(Clone, Json, Wire)]
pub struct Fling {
    pub until: u32,
    #[wire(raw)]
    pub vx: f64,
    #[wire(raw)]
    pub vy: f64,
}

#[derive(Clone, Json, Wire)]
pub struct Reload {
    pub slot: u32,
    pub until: f64,
}

/// A charger by its ID, an exit by its index in the map's exit list or a health kit, exactly one of the three.
#[derive(Clone, Debug, Json, PartialEq, Wire)]
pub struct Channel {
    pub station: Option<String>,
    pub exit: Option<u32>,
    pub kit: Option<bool>,
    pub started: u32,
    pub until: u32,
}

#[derive(Clone, Debug, Json, PartialEq, Wire)]
pub struct Projector {
    pub state: ProjectorState,
    pub shield: f64,
    pub capacity: f64,
}

#[derive(Clone, Json, Wire)]
pub struct Heard {
    pub x: f64,
    pub y: f64,
    pub tick: u32,
    pub until: u32,
}

/// What a viewer learns about another player it can see now. Everything else about them is private (inventory, ability
/// timers, whether a slot is a bot) or unread by the renderer, so it never leaves the server for anyone but the player
/// it describes. This record is copied, so a field added here reaches every opponent in range
/// (`tests/wire-codec.test.js` pins the list).
#[derive(Clone, Json, Wire)]
pub struct Observed {
    pub player_idx: u32,
    #[wire(raw, grid = ANGLE)]
    pub heading: f64,
    pub status: PlayerStatus,
    pub hp: f64,
    pub max_hp: f64,
    pub shield: f64,
    pub weapon: u32,
    pub cloak: u32,
    pub revealed: u32,
    /// Absent for a player with a body, whose pose is there only (24.4).
    #[wire(grid = POSITION)]
    pub x: Option<f64>,
    #[wire(grid = POSITION)]
    pub y: Option<f64>,
    pub hunter: Option<Hunter>,
    pub frost: Option<u32>,
    pub slam_at: Option<u32>,
}

/// An item on the ground, carried, or in a loot table. Each field is copied when present.
#[derive(Clone, Json, Wire)]
pub struct Item {
    #[wire(counter = "item")]
    pub id: Option<u32>,
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub kind: Option<ItemKind>,
    pub weapon_type: Option<Weapon>,
    pub ammo: Option<u32>,
    pub charge: Option<u32>,
    pub capacity: Option<u32>,
    pub count: Option<u32>,
    pub building_id: Option<String>,
    pub tier: Option<u32>,
    pub quality: Option<f64>,
    pub family: Option<AmmoFamily>,
    pub tool: Option<ToolKind>,
}

#[derive(Clone, Debug, Json, PartialEq, Wire)]
pub struct Gate {
    pub gate_idx: u32,
    pub open: bool,
    pub locked: bool,
}

/// Authored traps carry only the fields their kind uses. A mine becomes `spent` on detonation (`tick/hazards.rs`).
#[derive(Clone, Json, Wire)]
pub struct Trap {
    pub id: String,
    pub kind: TrapKind,
    #[wire(grid = POSITION)]
    pub x: f64,
    #[wire(grid = POSITION)]
    pub y: f64,
    #[wire(grid = POSITION)]
    pub home_x: Option<f64>,
    #[wire(grid = POSITION)]
    pub home_y: Option<f64>,
    #[wire(raw, grid = ANGLE)]
    pub heading: Option<f64>,
    pub offset: Option<f64>,
    pub cooldown: Option<f64>,
    pub spent: Option<bool>,
    pub aiming: Option<bool>,
    pub deployed_at: Option<u32>,
    pub retract_at: Option<u32>,
    pub firing: Option<bool>,
    pub warning: Option<bool>,
    pub web: Option<Web>,
    pub awake: Option<bool>,
    pub emerge_at: Option<u32>,
}

// Exact pins keep the predicted motor and the server on the same side of the edge.
#[derive(Clone, Copy, Debug, Json, Wire)]
pub struct Pin {
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Copy, Debug, Json, Wire)]
pub struct Web {
    pub seam_a: Pin,
    pub seam_b: Pin,
    pub foot_a: Pin,
    pub foot_b: Pin,
    pub trip: Pin,
    pub speed: f64,
    pub crawl_ticks: u32,
}

#[derive(Clone, Debug, Json, PartialEq, Wire)]
pub struct Projectile {
    #[wire(counter = "serial")]
    pub id: u32,
    pub owner: String,
    pub trap: Option<bool>,
    #[wire(raw, grid = POSITION)]
    pub x: f64,
    #[wire(raw, grid = POSITION)]
    pub y: f64,
    #[wire(raw, grid = DISPLACEMENT)]
    pub dx: f64,
    #[wire(raw, grid = DISPLACEMENT)]
    pub dy: f64,
    pub life: u32,
    pub damage: f64,
    pub tool: Option<ToolKind>,
}

/// Blood (#1558 step 4): where it lands and from where, its ticks, and its radius (#1570). Its ID is the core's own
/// per-match count (`tick/blood.rs`), so it has a counter of its own.
#[derive(Clone, Debug, Json, PartialEq, Wire)]
pub struct Blood {
    #[wire(counter = "blood")]
    pub id: u32,
    pub x: f64,
    pub y: f64,
    pub from_x: f64,
    pub from_y: f64,
    pub thrown: u32,
    pub landed: u32,
    pub until: u32,
    pub radius: f64,
}

#[derive(Clone, Debug, Json, Layout, PartialEq, Wire)]
pub struct Effect {
    #[wire(counter = "serial")]
    pub id: u32,
    #[wire(grid = POSITION)]
    pub x: f64,
    #[wire(grid = POSITION)]
    pub y: f64,
    pub kind: EffectKind,
    pub radius: f64,
    pub life: u32,
}

#[derive(Clone, Debug, Json, Layout, PartialEq, Wire)]
pub struct Event {
    #[wire(counter = "serial")]
    pub id: u32,
    pub tick: u32,
    pub kind: EventKind,
    pub actor: Option<Participant>,
    pub target: Option<Participant>,
    pub source: Option<Participant>,
    pub slots_remaining: Option<u32>,
    pub text: Option<String>,
    #[wire(counter = "item")]
    pub cell: Option<u32>,
}

#[derive(Clone, Debug, Json, Layout, PartialEq, Wire)]
pub struct Participant {
    pub player_idx: u32,
    pub name: String,
}

/// A physics body. Its angular velocity and sleep had no reader (#1131 stage 3).
#[derive(Clone, Json, Wire)]
pub struct Body {
    #[wire(counter = "body")]
    pub id: u32,
    pub kind: BodyKind,
    /// Omitted when the receiving keyframe already holds it (24.4).
    pub shape: Option<Rc<Shape>>,
    pub x: f64,
    pub y: f64,
    pub angle: f64,
    /// Only for bodies the viewer predicts: its own actor and every non-actor.
    pub vx: Option<f64>,
    pub vy: Option<f64>,
    pub generation: u32,
    pub owner: Owner,
    pub discontinuity: Option<Discontinuity>,
}

#[derive(Clone, Debug, Json, Layout, PartialEq, Wire)]
pub enum Shape {
    Circle { radius: f64 },
    Box { hx: f64, hy: f64 },
    Convex { vertices: Vec<Vertex> },
}

#[derive(Clone, Debug, Json, Layout, PartialEq, Wire)]
pub struct Vertex {
    pub x: f64,
    pub y: f64,
}

/// What a body belongs to. A prop's and a container's IDs are authored slots, not counters.
#[derive(Clone, Debug, Json, PartialEq, Wire)]
pub enum Owner {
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

#[derive(Clone, Debug, Json, PartialEq, Wire)]
pub struct Tether {
    #[wire(counter = "tether")]
    pub id: u32,
    #[wire(counter = "body")]
    pub a: u32,
    #[wire(counter = "body")]
    pub b: u32,
}

#[derive(Clone, Debug, Json, PartialEq, Wire)]
pub struct HookFlight {
    #[wire(counter = "tether")]
    pub id: u32,
    #[wire(counter = "body")]
    pub a: u32,
    pub caster_idx: u32,
    #[wire(grid = POSITION)]
    pub x: f64,
    #[wire(grid = POSITION)]
    pub y: f64,
    pub anchored: Option<bool>,
}

#[derive(Clone, Copy, Debug, Eq, Json, PartialEq, Wire)]
pub enum PlayerStatus {
    Active,
    Eliminated,
    Respawning,
    Escaped,
    Stranded,
    Transit,
}

#[derive(Clone, Copy, Debug, Eq, Json, PartialEq, Wire)]
pub enum ProjectorState {
    Unpowered,
    Charging,
    Active,
    Recovering,
}

#[derive(Clone, Copy, Debug, Eq, Json, PartialEq, Wire)]
pub enum ItemKind {
    Weapon,
    Med,
    Cell,
    Access,
    Ammo,
    Bandage,
    Tool,
}

#[derive(Clone, Copy, Debug, Eq, Json, PartialEq, Wire)]
pub enum Weapon {
    Pistol,
    Rifle,
    Shotgun,
    Smg,
}

#[derive(Clone, Copy, Debug, Eq, Json, PartialEq, Wire)]
pub enum AmmoFamily {
    Pistol,
    Automatic,
    Shotgun,
}

#[derive(Clone, Copy, Debug, Eq, Json, PartialEq, Wire)]
#[wire(kebab)]
pub enum ToolKind {
    GrapplingHook,
    ShieldProjector,
    StunPulse,
    Dash,
    ExplosiveGrenade,
    Flashbang,
    ConcussionGrenade,
    ThrowingStar,
}

#[derive(Clone, Copy, Debug, Eq, Json, PartialEq, Wire)]
pub enum BodyKind {
    Actor,
    Prop,
    Static,
}

#[derive(Clone, Copy, Debug, Eq, Json, PartialEq, Wire)]
pub enum Discontinuity {
    Placed,
}

#[derive(Clone, Copy, Debug, Eq, Json, PartialEq, Wire)]
#[wire(kebab)]
pub enum PropProfile {
    ExplosiveBarrel,
}

#[derive(Clone, Copy, Debug, Eq, Json, PartialEq, Wire)]
#[wire(kebab)]
pub enum ContainerVariant {
    GunCase,
    StarredCase,
    AmmoCanister,
}

#[derive(Clone, Copy, Debug, Eq, Json, PartialEq, Wire)]
pub enum TrapKind {
    Mine,
    Turret,
    Flame,
    Spider,
}

#[derive(Clone, Copy, Debug, Eq, Json, Layout, PartialEq, Wire)]
#[wire(kebab)]
#[layout(kebab)]
pub enum EffectKind {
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
    CameraFlash,
    Shatter,
}

#[derive(Clone, Copy, Debug, Eq, Json, Layout, PartialEq, Wire)]
#[wire(snake)]
#[layout(snake)]
pub enum EventKind {
    PodPowered,
    CellCharged,
    Eliminated,
    Respawned,
    MatchFinished,
    ShieldCracked,
    StunPulse,
}
