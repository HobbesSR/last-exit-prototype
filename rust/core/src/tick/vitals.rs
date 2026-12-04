//! Vitals: layered pools, and the one place damage and healing are applied to them (#1558).
//!
//! Vitals are a core notion, not an actor's: nothing here knows what carries them. Today only actors do. A trap that
//! can be destroyed, such as a turret or a spider, would carry its own [`Vitals`] and settle through the same rules.
//!
//! Damage arrives typed. Each [`DamageKind`] names the layers it reaches, outermost first, so a new kind (bleed,
//! burn) or a new layer (armor) is a row here rather than arithmetic at each call site. Today there is one kind,
//! direct damage, and two layers: a shield over health. A tick's applications are merged per kind before they are
//! applied, as vitals always were, so the result does not depend on the order effects arrived in.
//!
//! Bleed is the second kind (17.8 LR9, LR10; Corey, 2026-12-04). A hit's bleed part reaches no layer. It joins a pending
//! pool that drains into health at a fixed rate, bypassing the shield, unless the shield absorbed some of the same tick's
//! direct damage (then that tick's bleed is lost). A holder that cannot bleed takes the bleed as direct damage at once.

use super::state::{ActorId, Entity, Tick};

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
    /// A hit's bleed part: it reaches no layer now, and adds to the holder's pending [`Bleed`].
    Bleed,
}

impl DamageKind {
    pub const ALL: [Self; 2] = [Self::Direct, Self::Bleed];

    /// The layers this kind reaches, outermost first.
    pub const fn layers(self) -> &'static [Layer] {
        match self {
            Self::Direct => &[Layer::Shield, Layer::Health],
            Self::Bleed => &[],
        }
    }
}

/// How a holder bleeds: the fixed rate its pending pool drains at.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bleeding {
    pub interval: Tick,
    pub per_tick: f64,
}

/// A pending pool of bleed. It drains `per_tick` into health every `interval` ticks, from `next_at`. `credit` is who
/// last dealt the holder direct damage, whom a bleed-out credits.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bleed {
    pub pending: f64,
    pub next_at: Tick,
    pub credit: Option<ActorId>,
}

/// What settling a tick did, so callers read the outcome from the module that decided it.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct Settled {
    /// The shield absorbed some of the tick's direct damage.
    pub shielded: bool,
    /// The tick's bleed created or extended the pending pool.
    pub bled: bool,
    /// Health reached zero.
    pub depleted: bool,
}

/// What a holder brings to a tick's settlement: when it is, whether it can bleed and, if so, how, and who the tick's
/// direct damage credits.
#[derive(Clone, Copy, Debug, Default)]
pub struct Context {
    pub now: Tick,
    /// Absent when the holder cannot bleed (a gladiator) or content has no bleed.
    pub bleeding: Option<Bleeding>,
    pub credit: Option<ActorId>,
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
    pub bleed: Option<Bleed>,
}

impl Vitals {
    pub const fn new(health: Pool, shield: Pool) -> Self {
        Self {
            health,
            shield,
            bleed: None,
        }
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
        self.bleed = None;
    }

    /// End any bleed: a bandage, a completed kit, or leaving play.
    pub fn cure(&mut self) {
        self.bleed = None;
    }

    /// Restore health outside a settlement (a completed channel).
    pub fn heal(&mut self, amount: f64) {
        self.health.restore(amount);
    }

    /// Whether a health kit has anything to do: health is short or a bleed is running.
    pub fn hurt(&self) -> bool {
        self.health.short() || self.bleed.is_some()
    }

    /// Raise max health and heal, as a kill reward does.
    pub fn grow(&mut self, max: f64, heal: f64) {
        self.health.max += max;
        self.health.restore(heal);
    }

    /// Apply one tick's merged changes: gains first, then each kind's damage through its layers, then the bleed part.
    pub fn settle(&mut self, tick: &Settlement, context: &Context) -> Settled {
        self.shield.restore(sum(&tick.shield));
        self.health.restore(sum(&tick.heal));
        if tick.cure {
            self.cure();
        }
        let bleed = tick.damage(DamageKind::Bleed);
        let mut direct = tick.damage(DamageKind::Direct);
        if context.bleeding.is_none() && bleed > 0.0 {
            // A holder that cannot bleed takes the net immediately as direct damage.
            direct += bleed;
        }
        let shield_before = self.shield.current;
        let mut remaining = direct;
        for &layer in DamageKind::Direct.layers() {
            remaining = self.layer(layer).absorb(remaining);
        }
        let shielded = direct > 0.0 && self.shield.current < shield_before;
        let mut settled = Settled {
            shielded,
            bled: false,
            depleted: self.depleted(),
        };
        let Some(rules) = context.bleeding else {
            return settled;
        };
        if bleed > 0.0 && !shielded {
            settled.bled = true;
            match &mut self.bleed {
                Some(held) => held.pending += bleed,
                None => {
                    self.bleed = Some(Bleed {
                        pending: bleed,
                        next_at: context.now.saturating_add(rules.interval.max(1)),
                        credit: None,
                    });
                }
            }
        }
        if direct > 0.0
            && let Some(held) = &mut self.bleed
        {
            held.credit = context.credit;
        }
        settled
    }

    /// Drain one step of the pending bleed into health once its time comes. Bleed bypasses every layer above health.
    /// Returns whether health reached zero.
    pub fn bleed_out(&mut self, now: Tick, rules: Bleeding) -> bool {
        let Some(held) = &mut self.bleed else {
            return false;
        };
        if now < held.next_at {
            return false;
        }
        let amount = rules.per_tick.min(held.pending);
        held.pending -= amount;
        held.next_at = held.next_at.saturating_add(rules.interval.max(1));
        let spent = held.pending <= 0.0;
        self.health.absorb(amount);
        let depleted = self.depleted();
        if spent || depleted {
            self.bleed = None;
        }
        depleted
    }
}

/// One actor's changes for a tick, merged before they are applied.
#[derive(Default)]
pub struct Settlement {
    pub heal: Vec<f64>,
    pub shield: Vec<f64>,
    /// A completed cure clears the bleed before the tick's damage.
    pub cure: bool,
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
        vitals.settle(&tick, &Context::default());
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

    fn bleeding() -> Context {
        Context {
            now: 10,
            bleeding: Some(Bleeding {
                interval: 4,
                per_tick: 3.0,
            }),
            credit: None,
        }
    }

    fn with_bleed(
        vitals: &mut Vitals,
        direct_amount: f64,
        bleed: f64,
        context: &Context,
    ) -> Settled {
        let mut tick = Settlement::default();
        if direct_amount > 0.0 {
            tick.add(direct(direct_amount));
        }
        tick.add(Damage {
            kind: DamageKind::Bleed,
            amount: bleed,
            ..direct(0.0)
        });
        vitals.settle(&tick, context)
    }

    #[test]
    fn bleed_stacks_into_one_pool_at_a_fixed_rate_and_drains_to_nothing() {
        let mut vitals = Vitals::new(Pool::new(100.0, 100.0), Pool::new(0.0, 50.0));
        let _ = with_bleed(&mut vitals, 0.0, 4.0, &bleeding());
        let bleed = vitals.bleed.expect("a bleed");
        assert_eq!((bleed.pending, bleed.next_at), (4.0, 14));
        assert_eq!(vitals.health.current, 100.0, "bleed reaches no layer now");
        let later = Context {
            now: 12,
            ..bleeding()
        };
        with_bleed(&mut vitals, 0.0, 5.0, &later);
        let bleed = vitals.bleed.unwrap();
        assert_eq!(
            (bleed.pending, bleed.next_at),
            (9.0, 14),
            "stacking keeps the rate"
        );
        let rules = bleeding().bleeding.unwrap();
        vitals.bleed_out(13, rules);
        assert_eq!(vitals.health.current, 100.0);
        for (now, health, pending) in [(14, 97.0, 6.0), (18, 94.0, 3.0)] {
            vitals.bleed_out(now, rules);
            assert_eq!(vitals.health.current, health);
            assert_eq!(vitals.bleed.unwrap().pending, pending);
        }
        vitals.bleed_out(22, rules);
        assert_eq!(vitals.health.current, 91.0);
        assert_eq!(vitals.bleed, None);
    }

    #[test]
    fn bleed_bypasses_the_shield_but_a_tick_the_shield_absorbed_in_loses_its_bleed() {
        let mut vitals = Vitals::new(Pool::new(100.0, 100.0), Pool::new(20.0, 50.0));
        let settled = with_bleed(&mut vitals, 5.0, 6.0, &bleeding());
        assert!(settled.shielded && !settled.bled && !settled.depleted);
        assert_eq!(vitals.shield.current, 15.0);
        assert_eq!(vitals.bleed, None, "a partly shielded hit does not bleed");
        // An empty shield absorbs nothing, so the same hit bleeds.
        let mut vitals = Vitals::new(Pool::new(100.0, 100.0), Pool::new(0.0, 50.0));
        let settled = with_bleed(&mut vitals, 5.0, 6.0, &bleeding());
        assert!(!settled.shielded && settled.bled);
        assert_eq!(vitals.health.current, 95.0);
        assert_eq!(vitals.bleed.unwrap().pending, 6.0);
        // The pool drains into health while a shield is up.
        vitals.shield.current = 40.0;
        vitals.bleed_out(14, bleeding().bleeding.unwrap());
        assert_eq!((vitals.shield.current, vitals.health.current), (40.0, 92.0));
    }

    #[test]
    fn a_holder_that_cannot_bleed_takes_the_bleed_as_direct_damage() {
        let mut vitals = Vitals::new(Pool::new(100.0, 100.0), Pool::new(4.0, 50.0));
        with_bleed(&mut vitals, 5.0, 6.0, &Context::default());
        assert_eq!(vitals.shield.current, 0.0);
        assert_eq!(vitals.health.current, 100.0 - (11.0 - 4.0));
        assert_eq!(vitals.bleed, None);
    }

    #[test]
    fn a_cure_or_a_respawn_ends_a_bleed() {
        let mut vitals = Vitals::new(Pool::new(50.0, 100.0), Pool::default());
        with_bleed(&mut vitals, 0.0, 4.0, &bleeding());
        assert!(vitals.hurt());
        vitals.cure();
        assert_eq!(vitals.bleed, None);
        with_bleed(&mut vitals, 0.0, 4.0, &bleeding());
        vitals.renew();
        assert_eq!(vitals.bleed, None);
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
