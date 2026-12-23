//! Blood (#1558 step 4; 13 F-23; 17.8 LR9, "Blood colour and age"). Each bleed tick that drains a contestant's pending
//! pool throws one drop. It lands behind the bleeder, with flight time, angular spread and range given by
//! [`BloodRules`]. There it stays as a decal until its lifetime is spent, and
//! then it leaves the table. A tracking cue is simulation state: other contestants discover it by line of sight, and its
//! age follows from the tick it landed on, so whoever knows of it knows its age exactly.
//!
//! - **Randomness.** The arc's angle and distance come from their own hash domain ([`super::order`]), so throwing blood
//!   draws no match RNG and allocates no ID other systems share. Without bleed or death blood nothing is thrown.
//! - **Death burst.** When [`DeathBloodRules`] is enabled (#1621), each eliminated actor throws `count` drops in equal
//!   angular sectors around its body using its own hash domain (`death_blood_sample` in [`super::order`]), thrown after
//!   the tick's bleed drops and before `apply::sync` removes its body.
//! - **Size.** A drop's decal radius follows how full the bleeder's pool was before the step, as a share of its
//!   unmodified maximum health (17.8 "Bleed drain", #1570): from [`MIN_RADIUS`] for a trickle to [`MAX_RADIUS`] for a
//!   pool at that maximum, growing with the square root of the fullness ([`radius`]). Death bursts sample fullness
//!   between `min_fullness` and `max_fullness`. The decal keeps it for life.
//! - **Static geometry.** A drop never lands in a wall, a closed door or the map's edge: a disk of the decal's radius
//!   is cast from the bleeder toward the landing point, and the drop stops where it first touches,
//!   so the whole decal lies on open ground and no clipping against what is drawn above it is needed (Corey, 2026-12-04,
//!   on #1565). The cast at the throw plans the flight. The landing is settled on the touchdown tick ([`land`]), after
//!   that tick's gate changes commit, by casting again from where the drop was thrown: a door shut during the flight
//!   shortens it. Where even the throw's origin has no room for the whole decal (a body narrower than a decal against a
//!   wall, or a door shut over the spot), the drop is lost: it leaves the table as a removed entity.
//! - **Identity.** A drop takes the match's next [`BloodId`] (`State::blood_thrown`), in the order the bleed pass drains
//!   actors and then in elimination order for death bursts, so an ID is never reused within a match.
//! - **Removal.** A decal leaves at the close of its `until` tick. Its lifetime is the content's placeholder; nothing
//!   else removes one, so the table holds at most one drop per bleeding contestant per bleed interval plus `count` drops
//!   per elimination over a lifetime. Every reader of the change list applies the same rule ([`expire`]), so removals
//!   are not listed.

use crate::layout::Layout;
use std::collections::BTreeMap;
use std::f64::consts::PI;

use super::order::{blood_sample, death_blood_sample};
use super::{ActorId, Blood, BloodId, Point, Tick};
use crate::math::{cos, sin};

/// The range of how far a drawn decal reaches from its centre, in world units.
/// The client sizes its splat by each drop's `radius`.
pub const MIN_RADIUS: f64 = 4.0;
pub const MAX_RADIUS: f64 = 14.0;

/// A decal's radius for a pool `fullness` full (0 to 1): from [`MIN_RADIUS`] to [`MAX_RADIUS`], the step above the
/// minimum growing with the square root of the fullness, so a small pool's drops still differ visibly. `sqrt` is correctly rounded, so every platform sizes a drop alike.
pub fn radius(fullness: f64) -> f64 {
    MIN_RADIUS + (MAX_RADIUS - MIN_RADIUS) * fullness.clamp(0.0, 1.0).sqrt()
}

/// Who throws a drop: `actor`, standing at `at` and aiming along `aim`, whose pool was `fullness` full before the step.
#[derive(Clone, Copy, Debug)]
pub struct Bleeder {
    pub actor: ActorId,
    pub at: Point,
    pub aim: f64,
    pub fullness: f64,
}

/// Fixed for the match. The range is in world units and the full arc is centred opposite the bleeder's aim.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BloodRules {
    pub lifetime: Tick,
    pub flight: BloodFlight,
}

/// How a bleed's drop flies: for `flight_ticks`, to land between the two distances, within an arc of `arc_radians`.
#[derive(Clone, Copy, Debug, Layout, PartialEq)]
#[layout(check = BloodFlight::refused)]
pub struct BloodFlight {
    pub flight_ticks: Tick,
    pub near_distance: f64,
    pub far_distance: f64,
    pub arc_radians: f64,
}

impl BloodFlight {
    /// What a setup may not state.
    fn refused(&self) -> Option<&'static str> {
        (self.flight_ticks == 0
            || self.near_distance < 0.0
            || self.far_distance < self.near_distance
            || self.arc_radians <= 0.0
            || self.arc_radians > std::f64::consts::TAU)
            .then_some("invalid blood flight")
    }
}

/// Fixed for the match when death blood fountains are enabled (#1621): `count` drops burst around an eliminated actor.
#[derive(Clone, Copy, Debug, Layout, PartialEq)]
#[layout(check = DeathBloodRules::refused)]
pub struct DeathBloodRules {
    pub lifetime: Tick,
    pub count: u32,
    pub flight_ticks: Tick,
    pub near_distance: f64,
    pub far_distance: f64,
    pub min_fullness: f64,
    pub max_fullness: f64,
}

impl DeathBloodRules {
    /// What a setup may not state.
    fn refused(&self) -> Option<&'static str> {
        (self.count == 0
            || self.count > 64
            || self.flight_ticks == 0
            || self.near_distance < 0.0
            || self.far_distance < self.near_distance
            || self.min_fullness < 0.0
            || self.max_fullness > 1.0
            || self.max_fullness < self.min_fullness)
            .then_some("invalid death blood")
    }
}

/// One drop thrown at `tick` by `bleeder`. `contact` is the fraction along the cast where a disk of the drop's
/// radius first touches static geometry, or infinity when clear.
pub fn throw(
    seed: u64,
    tick: Tick,
    bleeder: Bleeder,
    rules: BloodRules,
    contact: impl FnOnce(Point, Point, f64) -> f64,
) -> Blood {
    let Bleeder { actor, at, aim, .. } = bleeder;
    let [angle, reach] = blood_sample(seed, tick, actor);
    let heading = aim + PI + (angle - 0.5) * rules.flight.arc_radians;
    let full = rules.flight.near_distance
        + reach * (rules.flight.far_distance - rules.flight.near_distance);
    let target = [at[0] + cos(heading) * full, at[1] + sin(heading) * full];
    let size = radius(bleeder.fullness);
    let distance = full * contact(at, target, size).clamp(0.0, 1.0);
    let landed = tick.saturating_add(rules.flight.flight_ticks);
    Blood {
        radius: size,
        from: at,
        at: [
            at[0] + cos(heading) * distance,
            at[1] + sin(heading) * distance,
        ],
        thrown: tick,
        landed,
        until: landed.saturating_add(rules.lifetime),
    }
}

/// A burst of `rules.count` drops thrown in all directions when `actor` is eliminated at `at` (#1621).
pub fn throw_burst(
    seed: u64,
    tick: Tick,
    actor: ActorId,
    at: Point,
    rules: DeathBloodRules,
    contact: impl Fn(Point, Point, f64) -> f64,
) -> Vec<Blood> {
    let sector = std::f64::consts::TAU / f64::from(rules.count);
    let landed = tick.saturating_add(rules.flight_ticks);
    let until = landed.saturating_add(rules.lifetime);
    (0..rules.count)
        .map(|index| {
            let [angle, reach, size_sample] = death_blood_sample(seed, tick, actor, index);
            let heading = (f64::from(index) + angle) * sector;
            let full = rules.near_distance + reach * (rules.far_distance - rules.near_distance);
            let target = [at[0] + cos(heading) * full, at[1] + sin(heading) * full];
            let fullness =
                rules.min_fullness + size_sample * (rules.max_fullness - rules.min_fullness);
            let size = radius(fullness);
            let distance = full * contact(at, target, size).clamp(0.0, 1.0);
            Blood {
                radius: size,
                from: at,
                at: [
                    at[0] + cos(heading) * distance,
                    at[1] + sin(heading) * distance,
                ],
                thrown: tick,
                landed,
                until,
            }
        })
        .collect()
}

/// Add drops in the order given, each with the match's next ID; `thrown` counts every drop the match has thrown.
pub fn add(
    table: &mut BTreeMap<BloodId, Blood>,
    thrown: &mut u32,
    drops: impl IntoIterator<Item = Blood>,
) {
    for drop in drops {
        table.insert(BloodId(*thrown), drop);
        *thrown += 1;
    }
}

/// Settle each drop landing at `tick` against the committed geometry: `contact` is the cast [`throw`] takes. A drop
/// keeps its planned place or stops short of it. Returns the IDs of drops lost because no decal fits even at the
/// origin; they are gone from the table.
pub fn land(
    table: &mut BTreeMap<BloodId, Blood>,
    tick: Tick,
    contact: impl Fn(Point, Point, f64) -> f64,
) -> Vec<BloodId> {
    let mut lost = Vec::new();
    for (&id, drop) in table.iter_mut().filter(|(_, drop)| drop.landed == tick) {
        // A zero-length cast is the disk's overlap test: zero when it already touches.
        if contact(drop.from, drop.from, drop.radius) == 0.0 {
            lost.push(id);
            continue;
        }
        let f = contact(drop.from, drop.at, drop.radius).clamp(0.0, 1.0);
        if f < 1.0 {
            drop.at = [
                drop.from[0] + (drop.at[0] - drop.from[0]) * f,
                drop.from[1] + (drop.at[1] - drop.from[1]) * f,
            ];
        }
    }
    for id in &lost {
        table.remove(id);
    }
    lost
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
    const RULES: BloodRules = BloodRules {
        lifetime: 30,
        flight: BloodFlight {
            flight_ticks: 5,
            near_distance: 16.0,
            far_distance: 29.0,
            arc_radians: std::f64::consts::FRAC_PI_4,
        },
    };

    fn at(at: Point, aim: f64) -> Bleeder {
        Bleeder {
            actor: A,
            at,
            aim,
            fullness: 0.25,
        }
    }

    /// Open ground: nothing in the way.
    fn open(_: Point, _: Point, _: f64) -> f64 {
        f64::INFINITY
    }

    #[test]
    fn a_drop_lands_behind_the_aim_within_the_arc_and_range() {
        for tick in 0..400 {
            for aim in [0.0, 1.0, -2.5] {
                let drop = throw(7, tick, at([100.0, 50.0], aim), RULES, open);
                let (dx, dy) = (drop.at[0] - 100.0, drop.at[1] - 50.0);
                let distance = crate::math::hypot(dx, dy);
                assert!(
                    (RULES.flight.near_distance - 1e-9..=RULES.flight.far_distance + 1e-9)
                        .contains(&distance),
                    "{distance}"
                );
                // Behind: the angle between the throw and the aim's reverse is within half the arc.
                let behind = [-cos(aim), -sin(aim)];
                let along = (dx * behind[0] + dy * behind[1]) / distance;
                assert!(
                    along >= cos(RULES.flight.arc_radians / 2.0) - 1e-9,
                    "{along}"
                );
                assert_eq!(
                    (drop.thrown, drop.landed, drop.until),
                    (
                        tick,
                        tick + RULES.flight.flight_ticks,
                        tick + RULES.flight.flight_ticks + RULES.lifetime
                    )
                );
                assert_eq!(drop.from, [100.0, 50.0]);
            }
        }
    }

    #[test]
    fn the_arc_is_spread_and_the_same_inputs_throw_the_same_drop() {
        let drops: Vec<_> = (0..64)
            .map(|tick| throw(3, tick, at([0.0, 0.0], 0.0), RULES, open))
            .collect();
        assert_eq!(drops[5], throw(3, 5, at([0.0, 0.0], 0.0), RULES, open));
        let left = drops.iter().filter(|drop| drop.at[1] < 0.0).count();
        assert!(left > 0 && left < drops.len(), "both sides of the arc");
    }

    #[test]
    fn geometry_stops_a_drop_where_a_decal_s_disk_first_touches_it() {
        let free = throw(3, 5, at([0.0, 0.0], 0.0), RULES, open);
        // The cast is asked for the full throw with the decal's radius; a touch at 40% stops it there.
        let stopped = throw(3, 5, at([0.0, 0.0], 0.0), RULES, |from, to, radius| {
            assert_eq!((from, to, radius), ([0.0, 0.0], free.at, free.radius));
            0.4
        });
        assert!((stopped.at[0] - free.at[0] * 0.4).abs() < 1e-12);
        assert!((stopped.at[1] - free.at[1] * 0.4).abs() < 1e-12);
        // Already touching: the drop lands where the bleeder stands.
        assert_eq!(
            throw(3, 5, at([7.0, 8.0], 0.0), RULES, |_, _, _| 0.0).at,
            [7.0, 8.0]
        );
    }

    #[test]
    fn a_fuller_pool_throws_a_larger_drop_within_the_range() {
        assert_eq!(radius(0.0), MIN_RADIUS);
        assert_eq!(radius(1.0), MAX_RADIUS);
        assert_eq!(radius(2.0), MAX_RADIUS, "clamped");
        // Area in proportion: a quarter-full pool reaches half way.
        assert_eq!(radius(0.25), (MIN_RADIUS + MAX_RADIUS) / 2.0);
        let size = |fullness| {
            throw(
                3,
                5,
                Bleeder {
                    fullness,
                    ..at([0.0; 2], 0.0)
                },
                RULES,
                open,
            )
            .radius
        };
        assert!(size(0.1) < size(0.6));
    }

    #[test]
    fn ids_are_never_reused_and_a_decal_leaves_at_its_until_tick() {
        let (mut table, mut thrown) = (BTreeMap::new(), 0);
        let drop = |until| Blood {
            radius: MIN_RADIUS,
            from: [0.0; 2],
            at: [0.0; 2],
            thrown: 0,
            landed: 0,
            until,
        };
        add(&mut table, &mut thrown, [drop(5), drop(9)]);
        add(&mut table, &mut thrown, [drop(7)]);
        assert_eq!(table.keys().map(|id| id.0).collect::<Vec<_>>(), [0, 1, 2]);
        expire(&mut table, 4);
        assert_eq!(table.len(), 3);
        expire(&mut table, 9);
        assert!(table.is_empty());
        // An emptied table does not restart the count.
        add(&mut table, &mut thrown, [drop(20)]);
        assert_eq!(table.keys().map(|id| id.0).collect::<Vec<_>>(), [3]);
    }
}
