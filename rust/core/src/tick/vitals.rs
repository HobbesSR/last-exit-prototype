//! Vitals: layered pools, and the one place damage and healing are applied to them (#1558).
//!
//! Vitals are a core notion, not an actor's: nothing here knows what carries them. Today only actors do. A trap that
//! can be destroyed, such as a turret or a spider, would carry its own [`Vitals`] and settle through the same rules.
//!
//! Damage arrives typed. Each [`DamageKind`] names the layers it reaches, outermost first, so a new kind (bleed,
//! burn) or a new layer (armor) is a row here rather than arithmetic at each call site. Today there is one kind,
//! direct damage, and two layers: a shield over health. A tick's applications are merged per kind before they are
//! applied, as vitals always were, so the result does not depend on the order effects arrived in.

use super::state::Entity;

/// One pool: what it holds now and what it can hold.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Pool {
    pub current: f64,
    pub max: f64,
}

impl Pool {
    pub const fn new(current: f64, max: f64) -> Self {
        Self { current, max }
    }

    /// Whether the pool can take more.
    pub fn short(&self) -> bool {
        self.current < self.max
    }

    fn restore(&mut self, amount: f64) {
        self.current = (self.current + amount).min(self.max);
    }

    /// Take up to `amount` from the pool and return what it could not take.
    fn absorb(&mut self, amount: f64) -> f64 {
        let taken = amount.min(self.current);
        self.current -= taken;
        amount - taken
    }
}

/// A layer of [`Vitals`]. Damage reaches the layers its kind names, in that order.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Layer {
    Shield,
    Health,
}

/// What kind of damage an application carries. Each kind names the layers it reaches.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub enum DamageKind {
    /// A hit's direct part: the shield takes what it can and the rest reaches health.
    Direct,
}

impl DamageKind {
    pub const ALL: [Self; 1] = [Self::Direct];

    /// The layers this kind reaches, outermost first.
    pub const fn layers(self) -> &'static [Layer] {
        match self {
            Self::Direct => &[Layer::Shield, Layer::Health],
        }
    }
}

/// One damage application: who dealt it, of what kind and how much.
#[derive(Clone, Copy, Debug)]
pub struct Damage {
    pub source: Entity,
    pub kind: DamageKind,
    pub amount: f64,
}

/// An actor's layered pools.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Vitals {
    pub health: Pool,
    pub shield: Pool,
}

impl Vitals {
    pub const fn new(health: Pool, shield: Pool) -> Self {
        Self { health, shield }
    }

    fn layer(&mut self, layer: Layer) -> &mut Pool {
        match layer {
            Layer::Shield => &mut self.shield,
            Layer::Health => &mut self.health,
        }
    }

    pub fn depleted(&self) -> bool {
        self.health.current == 0.0
    }

    /// Restore health to full and drop the shield, as a respawn does.
    pub fn renew(&mut self) {
        self.health.current = self.health.max;
        self.shield.current = 0.0;
    }

    /// Raise max health and heal, as a kill reward does.
    pub fn grow(&mut self, max: f64, heal: f64) {
        self.health.max += max;
        self.health.restore(heal);
    }

    /// Apply one tick's merged changes: gains first, then each kind's damage through its layers.
    pub fn settle(&mut self, tick: &Settlement) {
        self.shield.restore(sum(&tick.shield));
        self.health.restore(sum(&tick.heal));
        for kind in DamageKind::ALL {
            let mut remaining = tick.damage(kind);
            for &layer in kind.layers() {
                remaining = self.layer(layer).absorb(remaining);
            }
        }
    }
}

/// One actor's changes for a tick, merged before they are applied.
#[derive(Default)]
pub struct Settlement {
    pub heal: Vec<f64>,
    pub shield: Vec<f64>,
    /// Damage amounts by kind, indexed as [`DamageKind::ALL`].
    pub damage: [Vec<f64>; DamageKind::ALL.len()],
}

impl Settlement {
    pub fn add(&mut self, damage: Damage) {
        self.damage[damage.kind as usize].push(damage.amount);
    }

    fn damage(&self, kind: DamageKind) -> f64 {
        sum(&self.damage[kind as usize])
    }
}

/// Sum in a fixed order, so the total does not depend on the order effects arrived in.
fn sum(amounts: &[f64]) -> f64 {
    let mut sorted = amounts.to_vec();
    sorted.sort_unstable_by(f64::total_cmp);
    sorted.into_iter().sum()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tick::state::{ActorId, ActorKind};

    fn direct(amount: f64) -> Damage {
        Damage {
            source: Entity::Actor(ActorId {
                kind: ActorKind::Gladiator,
                seat: 0,
            }),
            kind: DamageKind::Direct,
            amount,
        }
    }

    fn settle(vitals: Vitals, heal: f64, shield: f64, damage: &[f64]) -> Vitals {
        let mut tick = Settlement {
            heal: vec![heal],
            shield: vec![shield],
            ..Settlement::default()
        };
        for &amount in damage {
            tick.add(direct(amount));
        }
        let mut vitals = vitals;
        vitals.settle(&tick);
        vitals
    }

    #[test]
    fn direct_damage_takes_the_shield_before_health() {
        let start = Vitals::new(Pool::new(100.0, 100.0), Pool::new(30.0, 75.0));
        let after = settle(start, 0.0, 0.0, &[20.0, 25.0]);
        assert_eq!(after.shield, Pool::new(0.0, 75.0));
        assert_eq!(after.health, Pool::new(85.0, 100.0));
    }

    #[test]
    fn gains_apply_before_the_tick_s_damage_and_stop_at_the_maximum() {
        let start = Vitals::new(Pool::new(60.0, 100.0), Pool::new(70.0, 75.0));
        let after = settle(start, 60.0, 30.0, &[10.0]);
        assert_eq!(after.shield, Pool::new(65.0, 75.0));
        assert_eq!(after.health, Pool::new(100.0, 100.0));
    }

    #[test]
    fn health_stops_at_zero_and_reports_depleted() {
        let start = Vitals::new(Pool::new(10.0, 100.0), Pool::new(0.0, 0.0));
        let after = settle(start, 0.0, 0.0, &[25.0]);
        assert_eq!(after.health.current, 0.0);
        assert!(after.depleted());
    }

    /// The layered form must reproduce the arithmetic it replaced bit for bit, or the frozen fixture moves.
    #[test]
    fn layering_matches_the_merged_arithmetic_it_replaced() {
        let cases: [(f64, f64, f64, f64, f64, f64, f64); 5] = [
            (100.0, 100.0, 0.0, 0.0, 0.0, 0.0, 10.0),
            (37.3, 120.0, 12.7, 75.0, 3.1, 30.0, 41.9),
            (5.0, 100.0, 50.0, 75.0, 0.0, 0.0, 50.0),
            (88.8, 100.0, 0.1, 75.0, 0.0, 0.0, 0.30000000000000004),
            (0.7, 100.0, 0.0, 0.0, 40.0, 0.0, 0.0),
        ];
        for (hp, max_hp, shield, max_shield, heal, gain, damage) in cases {
            let old_shield = (shield + gain).min(max_shield);
            let old_hp = (hp + heal).min(max_hp);
            let expected_shield = (old_shield - damage).max(0.0);
            let expected_hp = (old_hp - (damage - old_shield).max(0.0)).max(0.0);
            let after = settle(
                Vitals::new(Pool::new(hp, max_hp), Pool::new(shield, max_shield)),
                heal,
                gain,
                &[damage],
            );
            assert_eq!(after.shield.current.to_bits(), expected_shield.to_bits());
            assert_eq!(after.health.current.to_bits(), expected_hp.to_bits());
        }
    }
}
