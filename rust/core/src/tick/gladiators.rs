//! Match-pinned hunters (#2223). Older sets have neither a roster nor any Hunter state.
//! A kit changes how a body moves and fights, never its clearance or hurt shape.
use super::content::{KitRules, Kits};
use super::*;
use crate::layout::Layout;

mod assault;
mod commands;
mod drafts;
mod frost;
mod motion;
mod settlement;

pub use assault::Attack;
pub(crate) use drafts::card;
pub use drafts::card::IDS as CARD_IDS;
/// Columns reserved by the pick token, independent of the number actually dealt.
pub const DRAFT_COLUMNS: u32 = 3;
pub use frost::Frost;
pub use motion::{Pursuit, launch, slow};
pub use settlement::KitEffect;
pub(super) use settlement::apply_effects;

#[derive(Clone, Copy, Debug, Layout)]
#[layout(check = Profile::refused)]
pub struct Profile {
    pub health: f64,
    pub mass: f64,
    pub speed: f64,
    pub traction: f64,
    pub braking: f64,
    pub impact_scale: f64,
    pub attack_ticks: Tick,
    pub range: f64,
    pub arc_cos: f64,
    pub skill_ticks: Tick,
    pub ultimate_cooldown: Tick,
    pub ultimate_ticks: Tick,
}

#[derive(Clone, Copy, Debug, Layout)]
pub struct RespawnGrid {
    pub population_bands: Tick,
    pub death_bands: Tick,
    pub first_ticks: Tick,
    pub last_ticks: Tick,
    pub repeat_ticks: Tick,
    pub cap_ticks: Tick,
}

#[derive(Clone, Copy, Debug, Layout)]
pub struct ImpactTuning {
    pub soft_speed: f64,
    pub hard_speed: f64,
    pub restitution: f64,
    pub safe_speed: f64,
    pub damage_per_speed: f64,
    pub maximum_damage: f64,
}

#[derive(Clone, Copy, Debug, Layout)]
pub struct JetTuning {
    pub heat_per_tick: f64,
    pub cool_per_tick: f64,
    pub lock_ticks: Tick,
    pub speed: f64,
    pub turn: f64,
    pub ultimate_speed: f64,
    pub ultimate_turn: f64,
    pub aura_radius: f64,
    pub aura_damage: f64,
}

#[derive(Clone, Copy, Debug, Layout)]
pub struct IceTuning {
    pub duration: Tick,
    pub decay: Tick,
    pub slow_per_mark: f64,
    pub shatter: f64,
    pub wave_range: f64,
    pub wave_cos: f64,
    pub shield: f64,
    pub shield_delay: Tick,
    /// Absent on the original rivet and pressure-wave kit.
    #[layout(optional)]
    pub freeze: Option<FreezeTuning>,
    #[layout(optional)]
    pub tank: Option<IceTank>,
}

#[derive(Clone, Copy, Debug, Layout)]
pub struct IceTank {
    pub capacity: u32,
    pub spray_cost: u32,
    pub spike_cost: u32,
    pub regen_per_tick: u32,
}

#[derive(Clone, Copy, Debug, Layout)]
pub struct FreezeTuning {
    pub ticks: Tick,
    pub spike_range: f64,
    pub spike_damage: f64,
    pub spike_radius: f64,
}

#[derive(Clone, Copy, Debug, Layout)]
pub struct WinchTuning {
    pub spread: f64,
    pub reload: Tick,
    pub reset: Tick,
}

#[derive(Clone, Copy, Debug, Layout)]
pub struct PunchTuning {
    pub charge_ticks: Tick,
    pub dash_speed: f64,
    pub lunge_ticks: Tick,
    pub force: f64,
    pub charge_bonus: f64,
    pub shock_radius: f64,
    #[layout(optional)]
    pub maximum_damage: Option<f64>,
    #[layout(optional)]
    pub impact_cap: Option<f64>,
}

#[derive(Clone, Copy, Debug, Layout)]
#[layout(check = GladiatorTuning::refused)]
pub struct GladiatorTuning {
    /// Absent on the original three-choice sets.
    #[layout(optional)]
    pub draft_choices: Option<u32>,
    pub card_health: [f64; 10],
    pub card_power: [f64; 10],
    pub recover_ticks: Tick,
    #[layout(optional)]
    pub station_light_ticks: Tick,
    pub respawn: RespawnGrid,
    pub impact: ImpactTuning,
    pub jet: JetTuning,
    pub ice: IceTuning,
    pub winch: WinchTuning,
    pub punch: PunchTuning,
}

impl Profile {
    fn refused(&self) -> Option<&'static str> {
        (self.health <= 0.0
            || self.mass <= 0.0
            || self.speed <= 0.0
            || self.traction <= 0.0
            || self.braking <= 0.0
            || self.impact_scale < 0.0
            || self.attack_ticks == 0
            || self.range <= 0.0
            || !(-1.0..=1.0).contains(&self.arc_cos)
            || self.skill_ticks == 0
            || self.ultimate_cooldown < self.ultimate_ticks
            || self.ultimate_ticks == 0)
            .then_some("invalid gladiator profile")
    }
}

impl GladiatorTuning {
    fn refused(&self) -> Option<&'static str> {
        let grid = self.respawn;
        (self
            .card_health
            .iter()
            .chain(&self.card_power)
            .any(|&value| value < 0.0)
            || self
                .draft_choices
                .is_some_and(|n| !(2..=DRAFT_COLUMNS).contains(&n))
            || self.recover_ticks == 0
            || grid.population_bands == 0
            || grid.death_bands == 0
            || grid.first_ticks == 0
            || grid.first_ticks > grid.last_ticks
            || grid.last_ticks > grid.cap_ticks
            || self.impact.soft_speed < 0.0
            || self.impact.hard_speed <= self.impact.soft_speed
            || !(0.0..=1.0).contains(&self.impact.restitution)
            || self.impact.safe_speed < 0.0
            || self.impact.damage_per_speed < 0.0
            || self.impact.maximum_damage < 0.0
            || self.jet.heat_per_tick <= 0.0
            || self.jet.cool_per_tick <= 0.0
            || self.jet.lock_ticks == 0
            || self.jet.turn <= 0.0
            || self.jet.ultimate_turn <= 0.0
            || self.jet.speed <= 0.0
            || self.jet.ultimate_speed <= 0.0
            || self.jet.aura_radius <= 0.0
            || self.jet.aura_damage < 0.0
            || self.ice.duration == 0
            || self.ice.decay == 0
            || self.ice.slow_per_mark < 0.0
            || self.ice.shatter < 0.0
            || self.ice.shield < 0.0
            || self.ice.wave_range <= 0.0
            || self.ice.tank.is_some_and(|tank| {
                self.ice.freeze.is_none()
                    || !(1..=tank.capacity).contains(&tank.spray_cost)
                    || !(1..=tank.capacity).contains(&tank.spike_cost)
                    || tank.regen_per_tick == 0
            })
            || self.ice.freeze.is_some_and(|ice| {
                ice.ticks == 0
                    || ice.spike_range <= 0.0
                    || ice.spike_damage <= 0.0
                    || ice.spike_radius < 0.0
            })
            || !(-1.0..=1.0).contains(&self.ice.wave_cos)
            || self.winch.spread < 0.0
            || self.winch.reload == 0
            || self.winch.reset == 0
            || self.punch.charge_ticks == 0
            || self.punch.lunge_ticks == 0
            || self.punch.dash_speed <= 0.0
            || self.punch.force <= 0.0
            || self.punch.charge_bonus < 0.0
            || self.punch.maximum_damage.is_some_and(|cap| cap <= 0.0)
            || self.punch.impact_cap.is_some_and(|cap| cap < 0.0)
            || self.punch.shock_radius <= 0.0)
            .then_some("invalid gladiator tuning")
    }
}

#[derive(Clone, Copy)]
pub struct Roster {
    pub tuning: GladiatorTuning,
    pub(super) kits: Kits,
}

#[derive(Clone, Debug, Default, Layout, PartialEq)]
pub struct Hunter {
    // Public tells. Angles are frozen on release even when the next aim is already different.
    pub attack_at: Tick,
    pub attack_kind: u8,
    pub left_hand: bool,
    pub attack_aim: f64,
    pub reach: f64,
    pub spread: f64,
    pub halo: f64,
    pub firing: bool,
    pub skill_at: Tick,
    pub ultimate_at: Tick,
    pub ultimate_until: Tick,
    pub boost_until: Tick,
    pub charge_at: Tick,
    pub lunges: u8,
    pub wave_x: f64,
    pub wave_y: f64,
    pub wave_aim: f64,
    // Private station and weapon state.
    pub banked: u32,
    pub cards: Vec<u8>,
    pub offer: Vec<u8>,
    pub ultimate_ready_at: Tick,
    pub ultimate_total: Tick,
    pub skill_total: Tick,
    pub heat: f64,
    pub coolant: Option<u32>,
    pub locked_until: Tick,
    pub ammo: u8,
    pub reload_at: Tick,
    pub reload_until: Tick,
    pub recover_at: Tick,
    pub recover_until: Tick,
    pub deaths: u32,
    pub travel_at: Tick,
    pub travel_to: Point,
    pub boost_aim: f64,
    pub recovery_station: Option<StationId>,
    pub shield_at: Tick,
    pub wave_hits: Vec<ActorId>,
    pub trigger_down: bool,
    pub next_chamber: bool,
    pub boost_refund: bool,
    pub flywheel_used: bool,
    pub primed: bool,
    pub vented: bool,
    pub lunge_until: Tick,
    pub follow_until: Tick,
}

impl Hunter {
    pub(super) fn spool_scale(&self) -> f64 {
        1.0 + 0.18 * self.rank(card::LONG_SPOOL)
    }

    pub(super) fn stop_recovery(&mut self) {
        self.recovery_station = None;
        self.recover_at = 0;
        self.recover_until = 0;
    }

    /// A death never spends a draft or refreshes the ultimate.
    fn die(&mut self, kit: Kit, coolant: Option<u32>) {
        *self = Self {
            deaths: self.deaths.saturating_add(1),
            banked: self.banked,
            cards: std::mem::take(&mut self.cards),
            offer: std::mem::take(&mut self.offer),
            ultimate_ready_at: self.ultimate_ready_at,
            ultimate_total: self.ultimate_total,
            skill_total: self.skill_total,
            coolant,
            ammo: if kit == Kit::Hook { 2 } else { 0 },
            ..Self::default()
        };
    }
}

impl Roster {
    fn initial_coolant(&self, kit: Kit) -> Option<u32> {
        self.tuning
            .ice
            .tank
            .filter(|_| kit == Kit::Frost)
            .map(|tank| tank.capacity)
    }

    fn rules(&self, kit: Kit) -> Option<KitRules> {
        match kit {
            Kit::Pyromaniac => self.kits.pyromaniac,
            Kit::Frost => self.kits.frost,
            Kit::Hook => self.kits.hook,
            Kit::Brawler => self.kits.brawler,
            _ => None,
        }
    }

    pub(super) fn profile(&self, kit: Kit) -> Profile {
        self.rules(kit)
            .and_then(|k| k.profile)
            .expect("validated hunter kit")
    }

    pub(super) fn after_deaths(&self, state: &mut State, deaths: &[Elimination]) {
        for death in deaths {
            let actor = state.actors.get_mut(&death.actor).expect("death record");
            actor.frost.clear();
            actor.launched_by = None;
            if let (Some(hunter), Some(kit)) = (&mut actor.hunter, actor.kit) {
                hunter.die(kit, self.initial_coolant(kit));
            }
        }
    }

    pub(super) fn respawn_delay(&self, state: &State, id: ActorId) -> Tick {
        let contestants = state
            .actors
            .keys()
            .filter(|id| id.kind == ActorKind::Contestant);
        let total = contestants.clone().count() as u32;
        let remaining = contestants.filter(|&&id| state.active(id)).count() as u32;
        let deaths = state.actors[&id].hunter.as_ref().expect("hunter").deaths;
        self.tuning
            .respawn
            .delay(remaining, total, deaths.saturating_sub(1))
    }

    pub(super) fn open(
        &self,
        state: &mut State,
        bodies: &mut BTreeMap<BodyId, BodySpec>,
    ) -> Result<(), &'static str> {
        for (&id, actor) in &mut state.actors {
            if id.kind != ActorKind::Gladiator {
                continue;
            }
            let kit = actor.kit.ok_or("gladiator without kit")?;
            let rules = self.rules(kit).ok_or("kit unavailable in this roster")?;
            let profile = rules.profile.ok_or("missing gladiator profile")?;
            let health = &mut actor.vitals.health;
            health.current = if health.current == health.max {
                profile.health
            } else {
                health.current.min(profile.health)
            };
            health.max = profile.health;
            if kit == Kit::Frost && actor.presence == Presence::Active {
                actor.vitals.shield.current = self.tuning.ice.shield.min(actor.vitals.shield.max);
            }
            if let Some(body) = bodies.get_mut(&BodyId::Actor(id)) {
                body.params.material[0] = profile.mass;
            }
            actor.hunter = Some(Hunter {
                skill_total: rules.cooldown,
                ultimate_total: profile.ultimate_cooldown,
                coolant: self.initial_coolant(kit),
                ammo: if kit == Kit::Hook { 2 } else { 0 },
                ..Hunter::default()
            });
        }
        Ok(())
    }
}

impl RespawnGrid {
    /// Row = fraction gone, column = prior deaths. Evaluate just this cell at death.
    pub(super) fn delay(self, remaining: u32, total: u32, deaths: u32) -> Tick {
        let rows = self.population_bands - 1;
        let gone = total.saturating_sub(remaining);
        let band = (u64::from(gone) * u64::from(self.population_bands) / u64::from(total.max(1)))
            .min(u64::from(rows));
        let extra = u64::from(self.last_ticks - self.first_ticks) * band / u64::from(rows.max(1));
        let repeats = self
            .repeat_ticks
            .saturating_mul(deaths.min(self.death_bands - 1));
        (self.first_ticks + extra as Tick)
            .saturating_add(repeats)
            .min(self.cap_ticks)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grid_tracks_population_and_prior_deaths_even_with_one_band() {
        let grid = RespawnGrid {
            population_bands: 4,
            death_bands: 4,
            first_ticks: 200,
            last_ticks: 600,
            repeat_ticks: 100,
            cap_ticks: 900,
        };
        assert_eq!(grid.delay(15, 15, 0), 200);
        assert_eq!(grid.delay(11, 15, 1), 433);
        assert_eq!(grid.delay(3, 15, 0), 600);
        assert_eq!(grid.delay(1, 15, 10), 900);
        let row = RespawnGrid {
            population_bands: 1,
            ..grid
        };
        assert_eq!(row.delay(1, 15, 2), 400);
        let column = RespawnGrid {
            death_bands: 1,
            ..grid
        };
        assert_eq!(column.delay(1, 15, 2), 600);
        let capped = RespawnGrid {
            cap_ticks: 650,
            ..grid
        };
        assert_eq!(capped.delay(1, 15, 2), 650);
    }
}
