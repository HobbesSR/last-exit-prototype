use crate::layout::Layout;
use std::collections::BTreeMap;

use super::inventory::{Inventory, Loot, ToolKind};
use super::vitals::Vitals;

pub type Tick = u32;
pub type Point = [f64; 2];

macro_rules! ids {
    ($($name:ident),+ $(,)?) => {
        $(
            #[derive(Clone, Copy, Debug, Eq, Layout, Ord, PartialEq, PartialOrd)]
            pub struct $name(pub u32);
        )+
    };
}

ids!(
    ItemId,
    ProjectileId,
    HookId,
    GateId,
    TrapId,
    StationId,
    ContainerId,
    BloodId
);

/// The order of these variants is the actor-kind order in 27.2 A6.
#[derive(Clone, Copy, Debug, Eq, Layout, Ord, PartialEq, PartialOrd)]
pub enum ActorKind {
    Contestant,
    Gladiator,
}

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub struct ActorId {
    pub kind: ActorKind,
    pub seat: u32,
}

/// Body order is variant order: actors sort first, which lets placement walk the actor bodies alone. JavaScript numbers a
/// body by its [`Entity`], so the tags are those variants' positions.
#[derive(Clone, Copy, Debug, Eq, Layout, Ord, PartialEq, PartialOrd)]
#[layout(ids = "EntityId", value = "id")]
pub enum BodyId {
    Actor(ActorId),
    Item(ItemId),
    #[layout(tag = 7)]
    Prop(u32),
    #[layout(tag = 4)]
    Gate(GateId),
    #[layout(tag = 8)]
    Geometry(u32),
    /// A loot container (#1468): a pushable dynamic body, numbered by its map order.
    #[layout(tag = 9)]
    Container(ContainerId),
}

#[derive(Clone, Copy, Debug, Eq, Layout, Ord, PartialEq, PartialOrd)]
#[layout(ids = "EntityId", value = "id")]
pub enum Entity {
    Actor(ActorId),
    Item(ItemId),
    Projectile(ProjectileId),
    Hook(HookId),
    Gate(GateId),
    Trap(TrapId),
    Station(StationId),
    Prop(u32),
    Geometry(u32),
    Container(ContainerId),
    Match,
    /// Blood that found no clear ground at touchdown (`blood.rs`); every other drop leaves by its `until` tick.
    Blood(BloodId),
}

impl From<BodyId> for Entity {
    fn from(id: BodyId) -> Self {
        match id {
            BodyId::Actor(id) => Self::Actor(id),
            BodyId::Item(id) => Self::Item(id),
            BodyId::Prop(id) => Self::Prop(id),
            BodyId::Gate(id) => Self::Gate(id),
            BodyId::Geometry(id) => Self::Geometry(id),
            BodyId::Container(id) => Self::Container(id),
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
#[layout(ids = "PresenceId")]
pub enum Presence {
    Pending,
    Active,
    Eliminated,
    Escaped,
    Transit,
    Stranded,
}

#[derive(Clone, Copy, Debug, Eq, Layout, Ord, PartialEq, PartialOrd)]
pub enum Status {
    Boost,
    Cloak,
    Reveal,
    Stun,
}

/// A status is effective in the half-open interval [active_from, expires_at).
#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
pub struct Window {
    pub active_from: Tick,
    pub expires_at: Tick,
}

impl Window {
    pub fn contains(self, tick: Tick) -> bool {
        self.active_from <= tick && tick < self.expires_at
    }
}

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct Dash {
    pub window: Window,
    pub aim: f64,
}

/// The momentum a contestant keeps after a grappling hook lets go. It fades over the window.
#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct Fling {
    pub window: Window,
    pub velocity: Point,
}

#[derive(Clone, Copy, Debug, Default, Eq, Layout, PartialEq)]
pub struct Deadlines {
    pub skill_ready_at: Tick,
    pub weapon_ready_at: Tick,
    pub transit_ready_at: Tick,
}

#[derive(Clone, Debug, Layout, PartialEq)]
pub struct Actor {
    pub presence: Presence,
    pub kit: Option<Kit>,
    pub level: u8,
    pub kills: u32,
    pub vitals: Vitals,
    pub aim: f64,
    pub view_lag: Tick,
    pub inventory: Inventory,
    /// Kit state exists only for hunters in the gladiator content.
    pub hunter: Option<super::gladiators::Hunter>,
    /// Frost is banked by source. Only the strongest current slow affects movement.
    pub frost: Vec<super::gladiators::Frost>,
    /// Credit a slam to the actor who most recently launched this body.
    pub launched_by: Option<PunchLaunch>,
    pub slam_at: Tick,
    pub projector: Option<super::projector::Projector>,
    pub dash: Option<Dash>,
    pub fling: Option<Fling>,
    pub channel: Option<Channel>,
    pub respawn_at: Option<Tick>,
    pub transit: Option<Transit>,
    pub bot: bool,
    pub aggression: Option<Aggression>,
    pub deadlines: Deadlines,
    pub statuses: BTreeMap<Status, Window>,
}

impl Actor {
    pub(super) fn has_status(&self, status: Status, tick: Tick) -> bool {
        self.statuses
            .get(&status)
            .is_some_and(|window| window.contains(tick))
    }

    /// Stun and freeze interrupt the same movement, inventory and channel actions.
    /// Freeze also consumes the entire control sample during command intake.
    pub(super) fn incapacitated(&self, tick: Tick) -> bool {
        self.has_status(Status::Stun, tick) || self.frozen_until().is_some()
    }
}

#[derive(Clone, Copy, Debug, Eq, Layout, Ord, PartialEq, PartialOrd)]
pub enum WeaponKind {
    Pistol,
    Rifle,
    Shotgun,
    Smg,
}

#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
pub struct Aggression {
    pub source: ActorId,
    pub expires_at: Tick,
}

#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
pub struct PunchLaunch {
    pub source: ActorId,
    pub expires_at: Tick,
    /// The other runner hit by this Scissor step, even if their slam settles first.
    pub other_target: Option<ActorId>,
}

#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
#[layout(ids = "KitId")]
pub enum Kit {
    Warden,
    Specter,
    Striker,
    Hook,
    Pyromaniac,
    Frost,
    Brawler,
}

impl Kit {
    /// The kit content and players name.
    pub fn named(name: &str) -> Option<Self> {
        match name {
            "warden" => Some(Self::Warden),
            "specter" => Some(Self::Specter),
            "striker" => Some(Self::Striker),
            "hook" => Some(Self::Hook),
            "pyromaniac" => Some(Self::Pyromaniac),
            "frost" => Some(Self::Frost),
            "brawler" => Some(Self::Brawler),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct GroundItem {
    pub building: Option<u32>,
    pub loot: Loot,
    /// If absent, the ground item's own ID is the root.
    pub lineage: Option<ItemId>,
    /// The stored position while the item has no body.
    pub unplaced_at: Option<Point>,
    pub dropped_by: Option<ActorId>,
    pub pickup_ready_at: Tick,
}

impl GroundItem {
    pub(super) fn position(&self, body_position: Option<Point>) -> Option<Point> {
        body_position.or(self.unplaced_at)
    }
}

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct Projectile {
    pub source: Entity,
    pub position: Point,
    pub velocity: Point,
    pub damage: f64,
    /// The bleed part a hit adds (17.8 LR9, LR10); zero for a shot that does not bleed.
    pub bleed: f64,
    pub active_from: Tick,
    pub expires_at: Tick,
    /// Present for thrown tools (`throwing-star`, grenades); absent for firearm and turret shots.
    pub tool: Option<ToolKind>,
}

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub enum HookPhase {
    Flying {
        position: Point,
        direction: Point,
        travelled: f64,
    },
    Pulling {
        target: ActorId,
        length: f64,
    },
    GrappleFlying {
        position: Point,
        aim: f64,
        travelled: f64,
        item: ItemId,
    },
    Anchored {
        point: Point,
        length: f64,
        item: ItemId,
    },
}

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct Hook {
    pub owner: ActorId,
    pub phase: HookPhase,
    pub expires_at: Tick,
}

impl Hook {
    pub(super) fn tool(self) -> Option<ItemId> {
        match self.phase {
            HookPhase::GrappleFlying { item, .. } | HookPhase::Anchored { item, .. } => Some(item),
            _ => None,
        }
    }

    pub(super) fn has_tool(self, actor: &Actor) -> bool {
        self.tool().is_some_and(|id| {
            actor.inventory.slots[super::inventory::TOOL_SLOT].is_some_and(|item| item.id == id)
        })
    }
}

#[derive(Clone, Debug, Default, Layout, PartialEq)]
pub struct Gate {
    pub building: Option<u32>,
    pub open: bool,
    pub locked: bool,
    pub door: bool,
    pub position: Point,
}

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct Trap {
    pub position: Point,
    pub heading: f64,
    pub ready_at: Tick,
    pub kind: TrapKind,
}

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub enum TrapKind {
    /// Once lit, it blows at `ready_at`.
    Mine { spent: bool, warning: bool },
    Turret {
        aiming: bool,
        /// Zero when stowed. Otherwise the first tick at full extension.
        deployed_at: Tick,
        /// Zero while tracking. Starts on the first tick without a target.
        retract_at: Tick,
    },
    Flame {
        offset: Tick,
        warning: bool,
        firing: bool,
    },
    Spider {
        home: Point,
        target: Option<ActorId>,
        /// Independent of the grapple cooldown. Zero when the spider is out or at rest.
        emerge_at: Tick,
    },
}

#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
pub enum StationKind {
    Charging,
    Transit,
}

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct Station {
    pub kind: StationKind,
    pub position: Point,
}

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct Extraction {
    pub position: Point,
    pub slots: u32,
}

/// What a channel works on: a charging station, the exit at an index into `State::exits`, or a carried health kit.
#[derive(Clone, Copy, Debug, Eq, Layout, Ord, PartialEq, PartialOrd)]
pub enum ChannelTarget {
    Station(StationId),
    Exit(u32),
    /// A health kit (#1558): the channel's `cell` is the carried kit it will spend. It has no reach.
    Kit,
}

/// A held interaction that completes `channel_ticks` after `started` unless something interrupts it (17.8 LR12).
#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
pub struct Channel {
    pub target: ChannelTarget,
    pub cell: ItemId,
    pub started: Tick,
}

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct Transit {
    pub destination: StationId,
    pub origin: Point,
    pub arrive_at: Tick,
}

/// How a container looks (17.8 LR8).
#[derive(Clone, Copy, Debug, Layout, PartialEq)]
#[layout(check = ContainerKind::refused, kebab)]
pub enum ContainerKind {
    GunCase,
    StarredCase,
    AmmoCanister,
    /// Fixed rear marker and outward cardinal unit vector.
    Trunk {
        at: Point,
        normal: Point,
    },
}

impl ContainerKind {
    fn refused(&self) -> Option<&'static str> {
        let cardinal = |normal| [[1., 0.], [-1., 0.], [0., 1.], [0., -1.]].contains(normal);
        matches!(self, Self::Trunk { normal, .. } if !cardinal(normal))
            .then_some("invalid trunk normal")
    }

    pub(super) fn spill(self) -> Option<Point> {
        // Mirror shared/map/trunk.ts. The marker sits one unit beyond the rear face.
        const FROM_MARKER: f64 = 30.0 - 1.0;
        match self {
            Self::Trunk { at, normal, .. } => Some([
                at[0] + FROM_MARKER * normal[0],
                at[1] + FROM_MARKER * normal[1],
            ]),
            _ => None,
        }
    }

    pub(super) fn accessible(self, origin: Point) -> bool {
        match self {
            Self::Trunk { at, normal, .. } => {
                (origin[0] - at[0]) * normal[0] + (origin[1] - at[1]) * normal[1] >= 0.0
            }
            _ => true,
        }
    }
}

/// What a container rolls when it opens (F-24, F-25): its map ID keys the draw, `weights` are its named table's tier
/// weights at its position, and `labels` the union of the labels an item must carry (`loot::draw_loot`).
#[derive(Clone, Debug, Layout, PartialEq)]
#[layout(check = ContainerRoll::refused)]
pub struct ContainerRoll {
    pub key: String,
    pub weights: [f64; 6],
    pub labels: Vec<String>,
}

impl ContainerRoll {
    fn refused(&self) -> Option<&'static str> {
        if self.weights.iter().any(|&weight| weight < 0.0) {
            return Some("negative tier weight");
        }
        // The key goes into the draw's JSON text unescaped, so it is printable ASCII without a quote or backslash.
        let plain = |b: u8| (0x20..0x7f).contains(&b) && b != b'"' && b != b'\\';
        (self.key.is_empty() || !self.key.bytes().all(plain)).then_some("invalid container key")
    }
}

/// A loot container (#1468). Its position is its body's; it opens once, instantly, and stays opened.
#[derive(Clone, Debug, Layout, PartialEq)]
pub struct Container {
    pub kind: ContainerKind,
    pub opened: bool,
    pub roll: ContainerRoll,
}

/// Blood a bleed tick threw (#1558 step 4, 17.8 LR9): in flight from `from` until `landed`, then a decal at `at` until
/// `until`, when it leaves the table. Its age is the tick less `landed`, over `until` less `landed` (17.8 "Blood colour
/// and age"). It names no actor: a tracking cue says where someone bled, not who. `radius` is how far its decal reaches,
/// which followed how full the bleeder's pool was (#1570).
#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct Blood {
    pub radius: f64,
    pub from: Point,
    pub at: Point,
    pub thrown: Tick,
    pub landed: Tick,
    pub until: Tick,
}

/// An explosive barrel prop's fuse state (#1739). Keyed by prop ID (`BodyId::Prop(id)`).
/// `fuse: None` is intact; `Some(ticks)` counts down to detonation.
#[derive(Clone, Copy, Debug, Default, Eq, Layout, PartialEq)]
pub struct Barrel {
    pub fuse: Option<u32>,
    pub igniter: Option<Entity>,
}

/// Geometry belongs to the map and physics. These tables hold discrete match state.
#[derive(Clone, Debug, Default, Layout, PartialEq)]
pub struct State {
    pub actors: BTreeMap<ActorId, Actor>,
    pub items: BTreeMap<ItemId, GroundItem>,
    pub projectiles: BTreeMap<ProjectileId, Projectile>,
    pub hooks: BTreeMap<HookId, Hook>,
    pub gates: BTreeMap<GateId, Gate>,
    pub traps: BTreeMap<TrapId, Trap>,
    pub stations: BTreeMap<StationId, Station>,
    /// The first dark tick for each illuminated transit station.
    pub station_lights: BTreeMap<StationId, Tick>,
    pub containers: BTreeMap<ContainerId, Container>,
    /// Explosive barrel props keyed by their `BodyId::Prop` numeric ID (#1739). Empty when none exist.
    pub barrels: BTreeMap<u32, Barrel>,
    pub exits: Vec<Extraction>,
    pub sensors: Vec<Point>,
    /// The advancing wall's x, or none for a match without a wall.
    pub hazard_x: Option<f64>,
    /// Blood in flight and landed (`blood.rs`), in the order it was thrown. Empty without bleed.
    pub blood: BTreeMap<BloodId, Blood>,
    /// How many drops the match has thrown: the next [`BloodId`], so an ID is never reused (`blood.rs`).
    pub blood_thrown: u32,
}

impl State {
    pub fn active(&self, actor: ActorId) -> bool {
        self.actors
            .get(&actor)
            .is_some_and(|actor| actor.presence == Presence::Active)
    }
}
