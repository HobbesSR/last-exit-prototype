//! The records a frame holds, and how each is made from the core's.
//!
//! A frame keeps internal IDs and everything a recording stores (docs/26), including what no viewer is sent. The records with
//! nothing private in them are the wire's own ([`crate::schema`]). A field's place here is its place in the recorded JSON.
//!
//! **Countdowns.** The core keeps deadlines. A record keeps the countdown its readers know: the deadline less the record's
//! tick, never below zero.

use std::rc::Rc;

use last_exit_core::tick::{
    self as core, Actor, ActorId, ActorKind, ChannelTarget, EquipmentKind, HookPhase, Loot, Point,
    Presence, Status, Tick,
};

use crate::json::Json;
use crate::layout::Layout;
use crate::receive::Receiver;
use crate::schema::{
    AmmoFamily, Blood, BodyKind, Channel, ContainerVariant, Discontinuity, EffectKind, Hunter,
    HunterBuild, ItemKind, Journey, Owner, Pin, PlayerStatus, Projector, ProjectorState, Shape,
    ToolKind, TrapKind, Weapon, Web,
};

/// The same names in the core and on the wire, whose tables have an order of their own.
macro_rules! same_names {
    ($($from:ty => $to:ident { $($name:ident),* $(,)? })*) => {$(
        impl From<$from> for $to {
            fn from(value: $from) -> Self {
                match value { $(<$from>::$name => Self::$name),* }
            }
        }
    )*};
}
same_names! {
    core::WeaponKind => Weapon { Pistol, Rifle, Shotgun, Smg }
    core::AmmoFamily => AmmoFamily { Pistol, Automatic, Shotgun }
    core::ToolKind => ToolKind {
        GrapplingHook, ShieldProjector, StunPulse, Dash, ExplosiveGrenade, Flashbang, ConcussionGrenade, ThrowingStar,
    }
    core::ProjectorPhase => ProjectorState { Unpowered, Charging, Active, Recovering }
    core::presentation::EffectKind => EffectKind {
        Slash, Shock, Scan, Upgrade, Loot, Rail, Charge, Grapple, StunPulse, Dash, Explosion, Flash, Concussion,
        CameraFlash, Shatter,
    }
}

impl From<Presence> for PlayerStatus {
    fn from(presence: Presence) -> Self {
        match presence {
            Presence::Pending => Self::Respawning,
            Presence::Active => Self::Active,
            Presence::Eliminated => Self::Eliminated,
            Presence::Escaped => Self::Escaped,
            Presence::Transit => Self::Transit,
            Presence::Stranded => Self::Stranded,
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, Json, PartialEq)]
pub enum Phase {
    Live,
    Finished,
}

pub fn remaining(deadline: Tick, tick: Tick) -> Tick {
    deadline.saturating_sub(tick)
}

fn status_left(actor: &Actor, status: Status, tick: Tick) -> Tick {
    actor.statuses.get(&status).map_or(0, |window| {
        assert!(
            window.active_from <= tick + 1,
            "a window from {} is not yet in effect at {}",
            window.active_from,
            tick + 1
        );
        remaining(window.expires_at, tick)
    })
}

/// A cumulative count or amount, recorded only once it is above zero.
fn positive<T: PartialOrd + Default>(value: T) -> Option<T> {
    (value > T::default()).then_some(value)
}

/// What an item is, wherever it lies.
#[derive(Clone, Copy, Debug, Json, PartialEq)]
pub struct Stock {
    pub kind: ItemKind,
    pub weapon_type: Option<Weapon>,
    pub ammo: Option<u32>,
    pub charge: Option<u32>,
    pub capacity: Option<u32>,
    pub tool: Option<ToolKind>,
    pub family: Option<AmmoFamily>,
    pub count: Option<u32>,
    pub quality: Option<u32>,
}

impl Stock {
    const fn of(kind: ItemKind) -> Self {
        Self {
            kind,
            weapon_type: None,
            ammo: None,
            charge: None,
            capacity: None,
            tool: None,
            family: None,
            count: None,
            quality: None,
        }
    }
}

impl From<core::Equipment> for Stock {
    fn from(equipment: core::Equipment) -> Self {
        let quality = (equipment.quality != 1).then_some(equipment.quality.into());
        let stock = match equipment.kind {
            EquipmentKind::Firearm { kind, rounds } => Self {
                weapon_type: Some(kind.into()),
                ammo: Some(rounds),
                ..Self::of(ItemKind::Weapon)
            },
            EquipmentKind::Cell { charge, capacity } => Self {
                charge: Some(charge),
                capacity: positive(capacity),
                ..Self::of(ItemKind::Cell)
            },
            EquipmentKind::Tool { kind, count } => Self {
                tool: Some(kind.into()),
                count: positive(count),
                ..Self::of(ItemKind::Tool)
            },
            EquipmentKind::Stack { count, .. } => Self {
                count: Some(count),
                ..Self::of(ItemKind::Med)
            },
        };
        Self { quality, ..stock }
    }
}

impl From<Loot> for Stock {
    fn from(loot: Loot) -> Self {
        match loot {
            Loot::AccessKey => Self::of(ItemKind::Access),
            Loot::Ammo { family, count } => Self {
                family: Some(family.into()),
                count: Some(count),
                ..Self::of(ItemKind::Ammo)
            },
            Loot::Equipment(equipment) => equipment.into(),
            Loot::Bandage => Self::of(ItemKind::Bandage),
        }
    }
}

/// What a ground item carries that the core does not keep: how the map or its catalogue placed it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Origin {
    pub node_id: Option<Rc<str>>,
    pub tier: Option<u32>,
}

/// An item on the ground. One with a body has no place here: its body carries it (24.4).
#[derive(Clone, Debug, Json)]
pub struct GroundItem {
    pub id: u32,
    pub x: Option<f64>,
    pub y: Option<f64>,
    #[wire(flatten)]
    pub stock: Stock,
    pub lineage_id: Option<u32>,
    pub dropped_by: Option<Rc<str>>,
    pub pickup_after: Option<Tick>,
    pub building_id: Option<Rc<str>>,
    pub node_id: Option<Rc<str>>,
    pub tier: Option<u32>,
}

#[derive(Clone, Copy, Debug, Json)]
pub struct CarriedItem {
    #[wire(flatten)]
    pub stock: Stock,
    pub instance_id: u32,
    pub lineage_id: u32,
}

/// One lifetime of a body in the world: its presentation ID and its generation within that lifetime.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Life {
    pub id: u32,
    pub generation: u32,
}

#[derive(Clone, Debug, Json)]
pub struct Body {
    pub id: u32,
    pub kind: BodyKind,
    pub shape: Rc<Shape>,
    pub x: f64,
    pub y: f64,
    pub angle: f64,
    pub vx: f64,
    pub vy: f64,
    pub omega: f64,
    pub sleeping: bool,
    pub generation: u32,
    pub owner: Owner,
    pub discontinuity: Option<Discontinuity>,
}

#[derive(Clone, Copy, Debug, Eq, Json, Layout, PartialEq)]
pub enum Role {
    Contestant,
    Gladiator,
}

impl From<ActorKind> for Role {
    fn from(kind: ActorKind) -> Self {
        match kind {
            ActorKind::Contestant => Self::Contestant,
            ActorKind::Gladiator => Self::Gladiator,
        }
    }
}

/// Who holds a roster place.
#[derive(Clone, Debug, Layout, PartialEq)]
pub struct Seat {
    pub id: String,
    pub name: String,
    pub kit: String,
}

/// What is fixed about a roster place.
#[derive(Clone, Debug, Layout)]
pub struct Place {
    pub actor: ActorId,
    /// The costume place recorded with a contestant.
    pub seat: Option<u32>,
    /// How many slots its records list, and whether they carry reserves and which weapon it holds without slots: what
    /// it was set up with, since the core gives every actor both.
    pub inventory_slots: usize,
    pub reserves: bool,
    pub weapon: u32,
}

#[derive(Clone, Copy, Debug, Json)]
pub struct Reserves {
    pub pistol: u32,
    pub automatic: u32,
    pub shotgun: u32,
}

#[derive(Clone, Copy, Debug, Json)]
pub struct Reload {
    pub slot: u32,
    pub instance_id: u32,
    pub until: Tick,
}

#[derive(Clone, Debug, Json)]
pub struct Transit {
    pub to: Rc<str>,
    pub arrive_at: Tick,
}

#[derive(Clone, Debug, Json)]
pub struct Player {
    pub id: Rc<str>,
    pub name: Rc<str>,
    pub role: Role,
    pub kit: Rc<str>,
    pub bot: bool,
    /// Absent for one with a body, which carries its place (24.4).
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub hp: f64,
    pub max_hp: f64,
    pub shield: f64,
    pub keys: u32,
    pub weapon: u32,
    pub kills: u32,
    pub level: u32,
    pub status: PlayerStatus,
    pub cooldown: Tick,
    pub attack_cd: Tick,
    pub rail_cd: Tick,
    pub cloak: Tick,
    pub revealed: Tick,
    pub boost: Tick,
    pub stun: Tick,
    pub heading: f64,
    pub last_seq: i32,
    pub seat: Option<u32>,
    pub inventory: Option<Vec<Option<CarriedItem>>>,
    pub selected_slot: Option<u32>,
    pub reserves: Option<Reserves>,
    pub input_stalled: Option<u32>,
    pub input_margin: Option<i32>,
    pub input_lead_ticks: Option<Tick>,
    pub view_lag_ticks: Option<Tick>,
    #[wire(null)]
    pub reload: Option<Reload>,
    pub reloads_completed: Option<u32>,
    #[wire(null)]
    pub channel: Option<Channel>,
    pub bleed: Option<f64>,
    pub burnt: Option<f64>,
    pub bleed_drained: Option<f64>,
    pub hit_damaged: Option<f64>,
    pub projector: Option<Projector>,
    #[wire(null)]
    pub respawn_at: Option<Tick>,
    pub transit: Option<Transit>,
    pub aggressor: Option<Rc<str>>,
    pub aggression_until: Option<Tick>,
    pub player_idx: u32,
    pub hunter: Option<Hunter>,
    pub frost: Option<u32>,
    pub frozen_until: Option<Tick>,
    pub chill_through: Option<Vec<Tick>>,
    pub slam_at: Option<Tick>,
    pub launch_until: Option<Tick>,
    pub build: Option<HunterBuild>,
    pub journey: Option<Journey>,
}

/// A seat change the match has queued for a tick it has not completed. The room hands a seat over at once, so a frame shows
/// the seat as that tick will leave it: under its new controller, its lag and held input cleared.
#[derive(Clone, Copy, Debug)]
pub struct Handover {
    pub tick: Tick,
    pub to_bot: bool,
}

/// What a player's record needs besides its actor's.
pub struct PlayerContext<'a> {
    pub tick: Tick,
    pub player_idx: u32,
    pub place: &'a Place,
    pub seat: &'a SeatText,
    pub receiver: &'a Receiver,
    pub handover: Option<Handover>,
    pub stranded: bool,
    /// Where an actor without a body last stood.
    pub at: Option<Point>,
    pub channel_ticks: Tick,
    pub frost_decay: Option<Tick>,
    pub stations: &'a [Station],
    pub label: &'a dyn Fn(ActorId) -> Rc<str>,
}

/// A [`Seat`] with its text shared.
#[derive(Clone, Debug, PartialEq)]
pub struct SeatText {
    pub id: Rc<str>,
    pub name: Rc<str>,
    pub kit: Rc<str>,
}

impl From<Seat> for SeatText {
    fn from(seat: Seat) -> Self {
        Self {
            id: seat.id.as_str().into(),
            name: seat.name.as_str().into(),
            kit: seat.kit.as_str().into(),
        }
    }
}

/// A station's kind and its map ID, by the core's number.
#[derive(Clone, Debug, Layout)]
pub struct Station {
    pub charging: bool,
    pub id: String,
}

fn channel(channel: core::Channel, stations: &[Station], ticks: Tick) -> Option<Channel> {
    let span = Channel {
        station: None,
        exit: None,
        kit: None,
        started: channel.started,
        until: channel.started + ticks,
    };
    match channel.target {
        ChannelTarget::Kit => Some(Channel {
            kit: Some(true),
            ..span
        }),
        ChannelTarget::Exit(exit) => Some(Channel {
            exit: Some(exit),
            ..span
        }),
        ChannelTarget::Station(id) => {
            let station = stations.get(id.0 as usize).filter(|s| s.charging)?;
            Some(Channel {
                station: Some(station.id.clone()),
                ..span
            })
        }
    }
}

impl Hunter {
    /// Entering sight should reveal only the current animation. Forget the
    /// time, direction and position of a cast as soon as the tell ends.
    fn visible(h: &core::gladiators::Hunter, tick: Tick, handover: bool) -> Self {
        let mut tell = Self {
            charge_at: if handover { 0 } else { h.charge_at },
            lunges: h.lunges.into(),
            firing: h.firing,
            halo: h.halo,
            ..Self::default()
        };
        if h.attack_at > 0 && tick.saturating_sub(h.attack_at) < 6 {
            tell.attack_at = h.attack_at;
            tell.attack_kind = h.attack_kind.into();
            tell.attack_aim = h.attack_aim;
            tell.spread = h.spread;
        }
        if h.boost_until > tick || h.skill_at == tick {
            tell.skill_at = h.skill_at;
            tell.boost_until = h.boost_until;
        }
        if h.ultimate_until > tick {
            tell.ultimate_at = h.ultimate_at;
            tell.ultimate_until = h.ultimate_until;
            tell.wave_x = h.wave_x;
            tell.wave_y = h.wave_y;
            tell.wave_aim = h.wave_aim;
        }
        if h.lunge_until > tick {
            tell.lunge_until = h.lunge_until;
        }
        if tell.attack_at > 0 || h.firing {
            tell.reach = h.reach;
        }
        if tell.boost_until > tick
            || tell.lunge_until > tick
            || (h.firing && tell.ultimate_until > tick)
        {
            tell.boost_aim = h.boost_aim;
        }
        tell.left_hand =
            (tell.attack_at > 0 || tell.charge_at > 0 || tell.lunge_until > 0) && h.left_hand;
        tell
    }
}

impl Player {
    pub fn of(actor: &Actor, c: &PlayerContext) -> Self {
        let (tick, receiver, vitals, carried) =
            (c.tick, c.receiver, &actor.vitals, &actor.inventory);
        let slots = &carried.slots[..c.place.inventory_slots.min(carried.slots.len())];
        let kept = !slots.is_empty();
        let weapon = if kept {
            match slots.get(usize::from(carried.selected)) {
                Some(Some(item)) => match item.equipment.kind {
                    EquipmentKind::Firearm { kind, .. } => kind as u32 + 1,
                    _ => 0,
                },
                _ => 0,
            }
        } else {
            c.place.weapon
        };
        Self {
            id: c.seat.id.clone(),
            name: c.seat.name.clone(),
            role: c.place.actor.kind.into(),
            kit: c.seat.kit.clone(),
            bot: c.handover.map_or(actor.bot, |handover| handover.to_bot),
            x: c.at.map(|at| at[0]),
            y: c.at.map(|at| at[1]),
            hp: vitals.health.current,
            max_hp: vitals.health.max,
            shield: vitals.shield.current,
            keys: carried.keys,
            weapon,
            kills: actor.kills,
            level: actor.level.into(),
            status: if c.stranded {
                PlayerStatus::Stranded
            } else {
                actor.presence.into()
            },
            cooldown: remaining(actor.deadlines.skill_ready_at, tick),
            attack_cd: remaining(actor.deadlines.weapon_ready_at, tick),
            rail_cd: remaining(actor.deadlines.transit_ready_at, tick),
            cloak: status_left(actor, Status::Cloak, tick),
            revealed: status_left(actor, Status::Reveal, tick),
            boost: status_left(actor, Status::Boost, tick),
            stun: status_left(actor, Status::Stun, tick),
            heading: actor.aim,
            last_seq: receiver.consumed as i32 - 1,
            seat: c.place.seat,
            inventory: kept.then(|| {
                let carried = |item: &core::CarriedItem| CarriedItem {
                    stock: item.equipment.into(),
                    instance_id: item.id.0,
                    lineage_id: item.lineage.0,
                };
                slots
                    .iter()
                    .map(|slot| slot.as_ref().map(carried))
                    .collect()
            }),
            selected_slot: kept.then_some(carried.selected.into()),
            reserves: c.place.reserves.then_some(Reserves {
                pistol: carried.reserves[0],
                automatic: carried.reserves[1],
                shotgun: carried.reserves[2],
            }),
            input_stalled: receiver.stalled,
            input_margin: receiver.margin,
            input_lead_ticks: receiver.lead,
            view_lag_ticks: positive(actor.view_lag).filter(|_| c.handover.is_none()),
            reload: carried.reload.map(|reload| Reload {
                slot: reload.slot.into(),
                instance_id: reload.item.0,
                until: reload.ready_at,
            }),
            reloads_completed: positive(carried.reloads_completed),
            channel: actor
                .channel
                .and_then(|held| channel(held, c.stations, c.channel_ticks)),
            bleed: vitals
                .bleed
                .as_ref()
                .and_then(|bleed| positive(bleed.pending)),
            burnt: positive(vitals.burnt),
            bleed_drained: positive(vitals.bleed_drained),
            hit_damaged: positive(vitals.hit_damaged),
            projector: actor.projector.map(|projector| Projector {
                state: projector.phase.into(),
                shield: projector.shield,
                capacity: vitals.health.max * core::PROJECTOR_CAPACITY_RATIO,
            }),
            respawn_at: actor.respawn_at,
            transit: actor.transit.and_then(|transit| {
                let to = c.stations.get(transit.destination.0 as usize)?;
                (!to.charging).then(|| Transit {
                    to: to.id.as_str().into(),
                    arrive_at: transit.arrive_at,
                })
            }),
            aggressor: actor.aggression.map(|by| (c.label)(by.source)),
            aggression_until: actor.aggression.map(|by| by.expires_at),
            player_idx: c.player_idx,
            hunter: actor
                .hunter
                .as_ref()
                .map(|h| Hunter::visible(h, tick, c.handover.is_some())),
            slam_at: (actor.slam_at != 0 && tick.saturating_sub(actor.slam_at) <= 8)
                .then_some(actor.slam_at),
            launch_until: actor.launched_by.map(|by| by.expires_at),
            frozen_until: actor.frozen_until(),
            chill_through: c
                .frost_decay
                .and_then(|interval| actor.chill_through(interval)),
            frost: actor
                .strongest_frost()
                .map(|f| u32::from(f.marks))
                .filter(|&n| n > 0),
            build: actor.hunter.as_ref().map(|h| HunterBuild {
                banked: h.banked,
                cards: h.cards.iter().copied().map(u32::from).collect(),
                offer: h.offer.iter().copied().map(u32::from).collect(),
                ultimate_cd: remaining(h.ultimate_ready_at, tick),
                ultimate_total: h.ultimate_total,
                skill_total: h.skill_total,
                // The FIRE clock follows whichever deadline actually blocks the next shot.
                attack_total: if h.ammo == 0 && h.reload_until > actor.deadlines.weapon_ready_at {
                    h.reload_until.saturating_sub(h.reload_at)
                } else {
                    actor.deadlines.weapon_ready_at.saturating_sub(h.attack_at)
                },
                frosted: None,
                follow_until: h.follow_until,
                primed: h.primed,
                trigger_down: c.handover.is_none() && h.trigger_down,
                heat: h.heat,
                coolant: h.coolant,
                locked_until: h.locked_until,
                ammo: h.ammo.into(),
                reload_until: h.reload_until,
                recover_at: h.recover_at,
                recover_until: h.recover_until,
                deaths: h.deaths,
            }),
            journey: actor.hunter.as_ref().and_then(|h| {
                let transit = actor.transit?;
                Some(Journey {
                    x: transit.origin[0],
                    y: transit.origin[1],
                    to_x: h.travel_to[0],
                    to_y: h.travel_to[1],
                    started: h.travel_at,
                    until: transit.arrive_at,
                })
            }),
        }
    }
}

/// A trap as the map authored it. The core moves it and says what it does.
#[derive(Clone, Debug, Layout)]
pub struct AuthoredTrap {
    pub id: String,
    pub home: Point,
    pub offset: f64,
    pub spent: bool,
}

#[derive(Clone, Debug, Json)]
pub struct Trap {
    pub id: Rc<str>,
    pub kind: TrapKind,
    pub x: f64,
    pub y: f64,
    pub home_x: f64,
    pub home_y: f64,
    pub heading: f64,
    pub offset: f64,
    pub cooldown: Tick,
    pub spent: bool,
    pub aiming: Option<bool>,
    pub deployed_at: Option<Tick>,
    pub retract_at: Option<Tick>,
    pub firing: Option<bool>,
    pub warning: Option<bool>,
    /// Who a spider holds, or null; absent for any other trap.
    pub target_id: Option<Option<Rc<str>>>,
    pub web: Option<Web>,
    pub awake: Option<bool>,
    pub emerge_at: Option<Tick>,
}

impl From<&core::SpiderWeb> for Web {
    fn from(web: &core::SpiderWeb) -> Self {
        let pin = |p: core::Spot| Pin { x: p.x, y: p.y };
        Self {
            seam_a: pin(web.seam_a),
            seam_b: pin(web.seam_b),
            foot_a: pin(web.foot_a),
            foot_b: pin(web.foot_b),
            trip: pin(web.trip),
            speed: web.speed,
            crawl_ticks: web.crawl_ticks,
        }
    }
}

impl Trap {
    pub fn of(
        authored: &AuthoredTrap,
        trap: &core::Trap,
        web: Option<&core::SpiderWeb>,
        tick: Tick,
        label: &dyn Fn(ActorId) -> Rc<str>,
    ) -> Self {
        let mut record = Self {
            id: authored.id.as_str().into(),
            kind: TrapKind::Mine,
            x: trap.position[0],
            y: trap.position[1],
            home_x: authored.home[0],
            home_y: authored.home[1],
            heading: trap.heading,
            offset: authored.offset,
            cooldown: remaining(trap.ready_at, tick),
            spent: authored.spent,
            aiming: None,
            deployed_at: None,
            retract_at: None,
            firing: None,
            warning: None,
            target_id: None,
            web: web.map(Web::from),
            awake: None,
            emerge_at: None,
        };
        match trap.kind {
            core::TrapKind::Mine { spent, warning } => {
                record.spent = spent;
                // Absent until it is lit.
                record.warning = warning.then_some(true);
            }
            core::TrapKind::Turret {
                aiming,
                deployed_at,
                retract_at,
            } => {
                record.kind = TrapKind::Turret;
                record.aiming = Some(aiming);
                record.deployed_at = (deployed_at > 0).then_some(deployed_at);
                record.retract_at = (retract_at > 0).then_some(retract_at);
            }
            core::TrapKind::Flame {
                warning, firing, ..
            } => {
                record.kind = TrapKind::Flame;
                (record.warning, record.firing) = (Some(warning), Some(firing));
            }
            core::TrapKind::Spider {
                home,
                target,
                emerge_at,
            } => {
                record.kind = TrapKind::Spider;
                [record.home_x, record.home_y] = home;
                record.target_id = Some(target.map(label));
                record.awake = web.map(|_| target.is_some());
                record.emerge_at = (emerge_at > tick).then_some(emerge_at);
            }
        }
        record
    }
}

/// A shot in flight.
#[derive(Clone, Debug, Json)]
pub struct Projectile {
    pub id: u32,
    pub owner: Rc<str>,
    pub trap: Option<bool>,
    pub tool: Option<ToolKind>,
    pub x: f64,
    pub y: f64,
    pub dx: f64,
    pub dy: f64,
    pub life: Tick,
    pub damage: f64,
}

pub fn projectile(
    id: u32,
    shot: &core::Projectile,
    tick: Tick,
    label: &dyn Fn(ActorId) -> Rc<str>,
    traps: &[AuthoredTrap],
) -> Projectile {
    let (owner, trap) = match shot.source {
        core::Entity::Actor(actor) => (label(actor), None),
        core::Entity::Trap(trap) => (traps[trap.0 as usize].id.as_str().into(), Some(true)),
        other => panic!("projectile {id} is owned by {other:?}, which no record can name"),
    };
    Projectile {
        id,
        owner,
        trap,
        tool: shot.tool.map(Into::into),
        x: shot.position[0],
        y: shot.position[1],
        dx: shot.velocity[0],
        dy: shot.velocity[1],
        life: remaining(shot.expires_at, tick),
        damage: shot.damage,
    }
}

pub fn blood(id: u32, drop: &core::Blood) -> Blood {
    Blood {
        id,
        x: drop.at[0],
        y: drop.at[1],
        from_x: drop.from[0],
        from_y: drop.from[1],
        thrown: drop.thrown,
        landed: drop.landed,
        until: drop.until,
        radius: drop.radius,
    }
}

/// Where a hook in flight or anchored to a wall is, and whether it is anchored; none while it pulls someone.
pub fn flying(phase: HookPhase) -> Option<(Point, Option<bool>)> {
    match phase {
        HookPhase::Pulling { .. } => None,
        HookPhase::Anchored { point, .. } => Some((point, Some(true))),
        HookPhase::Flying { position, .. } | HookPhase::GrappleFlying { position, .. } => {
            Some((position, None))
        }
    }
}

/// The body a container is drawn as; none for a trunk, which is part of an obstacle.
pub fn variant(kind: core::ContainerKind) -> Option<ContainerVariant> {
    match kind {
        core::ContainerKind::GunCase => Some(ContainerVariant::GunCase),
        core::ContainerKind::StarredCase => Some(ContainerVariant::StarredCase),
        core::ContainerKind::AmmoCanister => Some(ContainerVariant::AmmoCanister),
        core::ContainerKind::Trunk { .. } => None,
    }
}
