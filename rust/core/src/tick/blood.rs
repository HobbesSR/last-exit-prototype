//! Blood (#1558 step 4; 13 F-23; 17.8 LR9, "Blood colour and age"). Each bleed tick that drains a contestant's pending
//! pool throws one drop. It flies for [`FLIGHT_TICKS`] and lands behind the bleeder, in a 90° arc centred opposite its
//! aim, between [`NEAR`] and [`FAR`] from where it stood. There it stays as a decal until its lifetime is spent, and
//! then it leaves the table. A tracking cue is simulation state: other contestants discover it by line of sight, and its
//! age follows from the tick it landed on, so whoever knows of it knows its age exactly.
//!
//! - **Randomness.** The arc's angle and distance come from their own hash domain ([`super::order`]), so throwing blood
//!   draws no match RNG and allocates no ID other systems share. Without bleed nothing is thrown.
//! - **Identity.** A drop takes the next [`BloodId`] after the table's last, in the order the bleed pass drains actors.
//! - **Removal.** A decal leaves at the close of its `until` tick. Its lifetime is the content's placeholder; nothing
//!   else removes one, so the table holds at most one drop per bleeding contestant per bleed interval per lifetime.
//!   Every reader of the change list applies the same rule ([`expire`]), so removals are not listed.

use std::collections::BTreeMap;
use std::f64::consts::{FRAC_PI_2, PI};

use super::order::blood_sample;
use super::{ActorId, Blood, BloodId, Point, Tick};
use crate::math::{cos, sin};

/// How long a drop is in flight. A presentation-scale constant, not tuning that 17.8 left open.
pub const FLIGHT_TICKS: Tick = 4;
/// The landing distance's range from the bleeder's centre, in world units: past a contestant's body.
pub const NEAR: f64 = 20.0;
pub const FAR: f64 = 44.0;
/// The arc's full width, centred behind the aim (LR9: "behind the player in a 90 degree arc").
pub const ARC: f64 = FRAC_PI_2;

/// One drop thrown at `tick` by `actor`, standing at `at` and aiming along `aim`, to last `lifetime` once landed.
pub fn throw(seed: u64, tick: Tick, actor: ActorId, at: Point, aim: f64, lifetime: Tick) -> Blood {
    let [angle, reach] = blood_sample(seed, tick, actor);
    let heading = aim + PI + (angle - 0.5) * ARC;
    let distance = NEAR + reach * (FAR - NEAR);
    let landed = tick.saturating_add(FLIGHT_TICKS);
    Blood {
        from: at,
        at: [
            at[0] + cos(heading) * distance,
            at[1] + sin(heading) * distance,
        ],
        thrown: tick,
        landed,
        until: landed.saturating_add(lifetime),
    }
}

/// Add drops in the order given, each with the next ID after the table's last.
pub fn add(table: &mut BTreeMap<BloodId, Blood>, drops: impl IntoIterator<Item = Blood>) {
    let first = table.last_key_value().map_or(0, |(id, _)| id.0 + 1);
    for (next, drop) in (first..).zip(drops) {
        table.insert(BloodId(next), drop);
    }
}

/// Remove every decal whose lifetime ends by `tick`: the one removal rule, which the change list's readers also apply.
pub fn expire(table: &mut BTreeMap<BloodId, Blood>, tick: Tick) {
    table.retain(|_, drop| drop.until > tick);
}

#[cfg(test)]
mod tests {
    use super::super::ActorKind;
    use super::*;

    const A: ActorId = ActorId {
        kind: ActorKind::Contestant,
        seat: 0,
    };

    #[test]
    fn a_drop_lands_behind_the_aim_within_the_arc_and_range() {
        for tick in 0..400 {
            for aim in [0.0, 1.0, -2.5] {
                let drop = throw(7, tick, A, [100.0, 50.0], aim, 30);
                let (dx, dy) = (drop.at[0] - 100.0, drop.at[1] - 50.0);
                let distance = crate::math::hypot(dx, dy);
                assert!((NEAR - 1e-9..=FAR + 1e-9).contains(&distance), "{distance}");
                // Behind: the angle between the throw and the aim's reverse is within half the arc.
                let behind = [-cos(aim), -sin(aim)];
                let along = (dx * behind[0] + dy * behind[1]) / distance;
                assert!(along >= cos(ARC / 2.0) - 1e-9, "{along}");
                assert_eq!(
                    (drop.thrown, drop.landed, drop.until),
                    (tick, tick + FLIGHT_TICKS, tick + FLIGHT_TICKS + 30)
                );
                assert_eq!(drop.from, [100.0, 50.0]);
            }
        }
    }

    #[test]
    fn the_arc_is_spread_and_the_same_inputs_throw_the_same_drop() {
        let drops: Vec<_> = (0..64)
            .map(|tick| throw(3, tick, A, [0.0, 0.0], 0.0, 10))
            .collect();
        assert_eq!(drops[5], throw(3, 5, A, [0.0, 0.0], 0.0, 10));
        let left = drops.iter().filter(|drop| drop.at[1] < 0.0).count();
        assert!(left > 0 && left < drops.len(), "both sides of the arc");
    }

    #[test]
    fn ids_follow_the_last_and_a_decal_leaves_at_its_until_tick() {
        let mut table = BTreeMap::new();
        let drop = |until| Blood {
            from: [0.0; 2],
            at: [0.0; 2],
            thrown: 0,
            landed: 0,
            until,
        };
        add(&mut table, [drop(5), drop(9)]);
        add(&mut table, [drop(7)]);
        assert_eq!(table.keys().map(|id| id.0).collect::<Vec<_>>(), [0, 1, 2]);
        expire(&mut table, 4);
        assert_eq!(table.len(), 3);
        expire(&mut table, 7);
        assert_eq!(table.keys().map(|id| id.0).collect::<Vec<_>>(), [1]);
    }
}
