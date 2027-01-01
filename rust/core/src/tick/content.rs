//! A match's rules as its content states them, and the tick's tuning derived from them (docs/27.5 stage 8).
//!
//! [`MatchRules`] has a content file's own shape and names (`shared/config/content/`), so TypeScript passes a match's
//! content through as it is, and the generated type is what `MatchContent` is made of. A setting the tick reads is declared
//! here, or in the tuning type a section already is, and nowhere in TypeScript. What only TypeScript reads (the roster, a
//! kit's name, a size a display draws) stays in `MatchContent`.
//!
//! [`MatchWorld`] is what the rules need and content does not state: the map's floors and extent, and the constants both
//! languages share. The item catalogue crosses beside them, already resolved (`item-catalogue.ts`).

use crate::layout::Layout;

use super::bots::{Hunting, RosterBot, Settings};
use super::*;

#[derive(Clone, Copy, Layout)]
pub struct ActorPhysics {
    /// The most a trap or blast adds to an actor's speed.
    pub max_impulse: f64,
}

#[derive(Clone, Copy, Layout)]
pub struct WorldPhysics {
    pub max_impulse: f64,
    /// Body slots that ordinary map items leave free, so a player's drop can still be admitted (#523).
    #[layout(optional)]
    pub drop_reserve: usize,
}

#[derive(Clone, Copy, Layout)]
pub struct ItemInstances {
    pub ground_capacity: usize,
}

/// The most reserve rounds a contestant carries, by ammo family.
#[derive(Clone, Copy, Layout)]
pub struct Reserves {
    pub pistol: u32,
    pub automatic: u32,
    pub shotgun: u32,
}

#[derive(Clone, Copy, Layout)]
pub struct Reloading {
    pub reserves: Reserves,
}

#[derive(Clone, Copy, Default, Layout)]
pub struct KitRules {
    pub damage: f64,
    pub cooldown: Tick,
    #[layout(optional)]
    pub profile: Option<gladiators::Profile>,
}

/// Content may leave a kit out, and then nobody plays it.
#[derive(Clone, Copy, Layout)]
pub struct Kits {
    #[layout(optional)]
    pub warden: Option<KitRules>,
    #[layout(optional)]
    pub specter: Option<KitRules>,
    /// Its cooldown is Overdrive's.
    #[layout(optional)]
    pub striker: Option<KitRules>,
    #[layout(optional)]
    pub hook: Option<KitRules>,
    #[layout(optional)]
    pub pyromaniac: Option<KitRules>,
    #[layout(optional)]
    pub frost: Option<KitRules>,
    #[layout(optional)]
    pub brawler: Option<KitRules>,
}

#[derive(Clone, Copy, Layout)]
pub struct Traps {
    pub mine: MineTuning,
    pub turret: TurretTuning,
    pub flame: FlameTuning,
    pub spider: SpiderTuning,
    #[layout(optional)]
    pub camera: Option<CameraTuning>,
}

#[derive(Clone, Copy, Layout)]
#[layout(check = CameraTuning::refused)]
pub struct CameraTuning {
    pub range: f64,
    pub cone: f64,
}

impl CameraTuning {
    fn refused(&self) -> Option<&'static str> {
        (self.range <= 0.0 || !(0.0..1.0).contains(&self.cone))
            .then_some("invalid camera range or cone")
    }
}

/// Each weapon's bleed per projectile, at every tier. A weapon left out adds none.
#[derive(Clone, Copy, Layout)]
pub struct WeaponBleed {
    #[layout(optional)]
    pub pistol: f64,
    #[layout(optional)]
    pub rifle: f64,
    #[layout(optional)]
    pub shotgun: f64,
    #[layout(optional)]
    pub smg: f64,
}

/// Bleed (17.8 LR9, LR10, #1558): a hit adds its bleed to a pending pool, which a contestant's unmodified maximum health
/// caps. Every `interval_ticks` a contestant's pending pool drains `share` of itself into health,
/// never less than `floor` (17.8 "Bleed drain", #1570). A drained step throws blood, which lasts `blood_ticks` once landed.
#[derive(Clone, Copy, Layout)]
pub struct BleedContent {
    pub interval_ticks: Tick,
    pub share: f64,
    pub floor: f64,
    pub weapons: WeaponBleed,
    pub melee: f64,
    pub blood_ticks: Tick,
    pub flight: BloodFlight,
}

/// Heard gunfire (#684): how long a cue lasts. Each weapon's range is in its catalogue entry.
#[derive(Clone, Copy, Layout)]
pub struct HeardGunfire {
    pub ticks: Tick,
}

/// How long a transit takes: `base` and `per_unit` of the distance.
#[derive(Clone, Copy, Layout)]
pub struct TransitTime {
    pub base: f64,
    pub per_unit: f64,
}

#[derive(Clone, Copy, Eq, Layout, PartialEq)]
pub enum HunterPlanning {
    Portals,
}

#[derive(Clone, Copy, Eq, Layout, PartialEq)]
pub enum HearingResponse {
    Temperament,
}

#[derive(Clone, Copy, Eq, Layout, PartialEq)]
pub enum TransitChoice {
    Selectable,
}

/// The content the tick reads. `MatchContent` (`shared/types.ts`) says what each section is for.
#[derive(Clone, Layout)]
pub struct MatchRules {
    #[layout(flatten)]
    pub items: ItemSwitches,
    pub actor_physics: ActorPhysics,
    pub world_physics: WorldPhysics,
    /// How far an actor reaches, and from what (14, 52, #1982): `centre` compares the distance between centres, as every
    /// shipped set does, and `edge` the gap between edges. Trap ranges follow the same basis.
    pub reaches: Reaches,
    pub respawn: Respawn,
    pub hook: HookTuning,
    /// Optional drops stop at this many ground items.
    pub item_instances: ItemInstances,
    /// Reloading from family reserves (14.1). Absent: a weapon holds all its rounds.
    #[layout(optional)]
    pub reloading: Option<Reloading>,
    pub kits: Kits,
    #[layout(optional)]
    pub gladiators: Option<gladiators::GladiatorTuning>,
    pub traps: Traps,
    /// How long a charge, an escape or a health kit must hold before it completes (17.8 LR12).
    pub channel_ticks: Tick,
    /// Escape slots at each exit (17.8 LR11).
    pub exit_slots: u32,
    pub gladiator_respawn_ticks: Tick,
    pub hazard_grace_ticks: Tick,
    /// How long before the match's end the hazard wall closes (#1613), at most half the time after grace.
    #[layout(optional)]
    pub hazard_close_lead_ticks: Tick,
    /// An eliminated actor throws a radial burst of blood (#1621). Absent: none.
    #[layout(optional)]
    pub death_blood: Option<DeathBloodRules>,
    /// Barrels ignite on shots, melee or a blast, then detonate and light their neighbours (#1739). Absent: they are props.
    #[layout(optional)]
    pub explosive_barrel: Option<ExplosiveBarrelRules>,
    /// Absent: nothing bleeds.
    #[layout(optional)]
    pub bleed: Option<BleedContent>,
    /// The share of the flame trap's and the hazard wall's damage dealt as burn, which also lowers a contestant's maximum
    /// health for the match (17.8 LR10). Absent: nothing burns.
    #[layout(optional)]
    pub burn: Option<BurnShares>,
    /// Absent: nothing is heard.
    #[layout(optional)]
    pub hearing: Option<HeardGunfire>,
    /// While it lasts the gladiator is out of the world. Absent or zero: instant.
    #[layout(optional)]
    pub transit_time: Option<TransitTime>,
    /// How bots act on what they hear (#685, 14), which needs `hearing`. `temperament`: a gladiator that sees no contestant
    /// goes to where it last heard a shot. An opportunistic contestant with nothing it needs goes there too, and the others
    /// explore away from fresh cues. Absent: bots ignore cues.
    #[layout(optional)]
    pub hearing_response: Option<HearingResponse>,
    /// How gladiator bots hunt with no contestant seen and nothing heard (#683, 14), which needs a `selectable` transit.
    /// `sweep`: they sweep regions ahead of the wall, and transit where that is quicker. `front`: they sweep along an estimated
    /// front, repel each other, and guard the exit (#681). Absent: they wait at a station.
    #[layout(optional)]
    pub hunting: Option<Hunting>,
    /// How a gladiator bot plans a trip that leaves its region. `portals`: over the portal graph, searching tiles only as far
    /// as the crossing after next (#682, 22.6). Absent: it searches tiles all the way.
    #[layout(optional)]
    pub hunter_planning: Option<HunterPlanning>,
    /// `selectable`: a gladiator may name any other station ahead of the wall (#692, 12). Absent: transit goes to the next one.
    #[layout(optional)]
    pub transit: Option<TransitChoice>,
    /// Gladiators remember and investigate seen blood, then search locally (#1633).
    #[layout(optional)]
    pub blood_search: bool,
    /// Both bot roles route out of danger before pursuing other goals.
    #[layout(optional)]
    pub hazard_escape: bool,
    /// Contestants steer around known threats and groups of other bodies.
    #[layout(optional)]
    pub bot_avoidance: bool,
}

/// What the rules need that content does not state.
#[derive(Clone, Layout)]
#[layout(check = MatchWorld::refused)]
pub struct MatchWorld {
    /// Fixed bearings chosen against static sight geometry, in map sensor order.
    pub camera_headings: Vec<f64>,
    /// Each role's sizes, resolved from the content's geometry (`contentSizes`).
    pub sizes: ActorSizes,
    pub motor: MotorTuning,
    pub surfaces: Vec<MotorSurface>,
    pub boost_duration: Tick,
    /// A contestant's unmodified maximum health, which bounds its pending bleed.
    pub contestant_health: f64,
    /// The map's width and height.
    pub extent: Point,
    pub tile: f64,
    pub discovery_cell_size: f64,
    pub optional_body_capacity: usize,
    pub body_capacity: usize,
}

impl MatchWorld {
    /// What a setup may not state.
    fn refused(&self) -> Option<&'static str> {
        (self.tile <= 0.0 || self.discovery_cell_size <= 0.0)
            .then_some("world sizes must be positive")
    }
}

impl Combat {
    /// The tick's tuning, from a match's content.
    pub fn of(content: MatchRules, catalogue: ItemCatalogue, world: MatchWorld) -> Self {
        let MatchRules { kits, traps, .. } = content;
        let [warden, specter, striker, hook] =
            [kits.warden, kits.specter, kits.striker, kits.hook].map(Option::unwrap_or_default);
        let transit = content.transit_time.unwrap_or(TransitTime {
            base: 0.0,
            per_unit: 0.0,
        });
        let rules = CombatRules {
            gladiators: content
                .gladiators
                .map(|tuning| gladiators::Roster { tuning, kits }),
            melee_damage: [warden.damage, specter.damage, striker.damage, hook.damage],
            warden_cooldown: warden.cooldown,
            specter_cooldown: specter.cooldown,
            respawn_ticks: content.gladiator_respawn_ticks,
            hearing: content.hearing.map(|hearing| Hearing {
                ticks: hearing.ticks,
                width: world.extent[0],
                height: world.extent[1],
                cell_size: world.discovery_cell_size,
            }),
            bleed: content.bleed.map(|bleed| BleedRules {
                bleeding: Bleeding {
                    interval: bleed.interval_ticks,
                    share: bleed.share,
                    floor: bleed.floor,
                    bound: world.contestant_health,
                },
                weapons: [
                    bleed.weapons.pistol,
                    bleed.weapons.rifle,
                    bleed.weapons.shotgun,
                    bleed.weapons.smg,
                ],
                melee: bleed.melee,
                blood: BloodRules {
                    lifetime: bleed.blood_ticks,
                    flight: bleed.flight,
                },
            }),
            death_blood: content.death_blood,
            explosive_barrel: content.explosive_barrel,
        };
        Self {
            sizes: world.sizes,
            reaches: Reaches {
                sizes: world.sizes,
                ..content.reaches
            },
            respawn: content.respawn,
            movement: Movement::new(
                world.motor,
                world.surfaces,
                content.hook,
                world.boost_duration,
                striker.cooldown,
            ),
            rules,
            items: ItemRules {
                catalogue,
                switches: content.items,
                reloading: content
                    .reloading
                    .map(|Reloading { reserves }| ReloadTuning {
                        reserve_capacity: [reserves.pistol, reserves.automatic, reserves.shotgun],
                    }),
                drops: DropTuning {
                    ground_capacity: content.item_instances.ground_capacity,
                    optional_body_capacity: world.optional_body_capacity,
                    body_capacity: world.body_capacity,
                    drop_reserve: content.world_physics.drop_reserve,
                },
            },
            interactions: InteractionRules {
                camera: traps.camera,
                camera_headings: world.camera_headings,
                tile: world.tile,
                transit_base: transit.base,
                transit_per_unit: transit.per_unit,
                channel_ticks: content.channel_ticks,
            },
            hazards: HazardRules {
                mine: traps.mine,
                mine_push: MinePush {
                    world: content.world_physics.max_impulse,
                    actor: content.actor_physics.max_impulse,
                },
                turret: traps.turret,
                flame: traps.flame,
                spider: traps.spider,
                burn: content.burn.unwrap_or_default(),
            },
            discovery_cell_size: world.discovery_cell_size,
        }
    }
}

impl MatchRules {
    /// How this content's bots play, for the given roster.
    pub fn bots(&self, roster: Vec<RosterBot>) -> Settings {
        Settings {
            hearing: self.hearing_response.is_some(),
            hunting: self.hunting,
            portals: self.hunter_planning.is_some(),
            selectable_transit: self.transit.is_some(),
            blood_search: self.blood_search,
            hazard_escape: self.hazard_escape,
            avoidance: self.bot_avoidance,
            roster,
        }
    }

    /// The hazard wall of a match that ends at `time_limit` on a map this wide.
    pub fn wall(&self, map_width: f64, time_limit: Tick) -> Wall {
        let grace_ticks = self.hazard_grace_ticks;
        let lead = (self.hazard_close_lead_ticks).min(time_limit.saturating_sub(grace_ticks) / 2);
        Wall {
            map_width,
            grace_ticks,
            close_tick: time_limit - lead,
        }
    }
}
