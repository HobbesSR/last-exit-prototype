//! Gladiators follow fresh blood they can see (B-07, #1559). A short-lived lead, like heard gunfire, which outranks it
//! (Corey, 2026-12-04).
//!
//! - **Freshness.** A decal is worth following while its age is at most half its lifetime (Corey: "50% fresh or
//!   fresher"). Age is perfect information (17.8), read from the decal's own ticks.
//! - **Seeing.** Only a decal in line of sight, by the same test a gladiator sees an actor by, never the table's truth
//!   (15). A gladiator looks every [`DISCOVERY_INTERVAL`] ticks, staggered by roster slot, and again at once when it has
//!   just investigated a decal, so the table is not scanned every tick.
//! - **Following.** It heads for the freshest decal it sees. Reaching it, stalling or finding no route declares it
//!   investigated, and from then on it follows only blood that landed later. A trail's fresher end lies toward the
//!   bleeder, so following the freshest leads along it.

use super::*;

/// Within this of a decal a gladiator has investigated it.
const ARRIVE: f64 = 48.0;
/// Without getting closer for this long, a gladiator gives up on a decal, as it gives up a heard lead.
const STALL: Tick = 200;

struct Target {
    blood: BloodId,
    landed: Tick,
    at: Point,
    closest: f64,
    progressed: Tick,
}

#[derive(Default)]
pub(super) struct Trail {
    target: Option<Target>,
    /// The latest landed tick among decals investigated, with those investigated that landed on it: blood that landed
    /// earlier, or those decals, are no longer a lead. Another bleeder's decal landing on the same tick still is.
    investigated: Option<(Tick, BTreeSet<BloodId>)>,
    /// The last tick the trail was followed, so a pause (a chase, a heard lead) does not count as a stall.
    last: Tick,
}

impl Trail {
    /// Declare the current decal investigated.
    pub(super) fn give_up(&mut self) {
        let Some(target) = self.target.take() else {
            return;
        };
        match &mut self.investigated {
            Some((landed, ids)) if *landed == target.landed => {
                ids.insert(target.blood);
            }
            Some((landed, _)) if *landed > target.landed => {}
            _ => self.investigated = Some((target.landed, BTreeSet::from([target.blood]))),
        }
    }

    /// Where the gladiator `id`, at `pos` and in roster slot `index`, follows blood now, if anywhere.
    pub(super) fn follow(
        &mut self,
        ctx: &Context<'_>,
        id: ActorId,
        index: usize,
        pos: Point,
    ) -> Option<Point> {
        let tick = ctx.view.tick;
        let resumed = self.last.saturating_add(1) < tick;
        self.last = tick;
        let following = self.target.is_some();
        if let Some(target) = &mut self.target {
            let d = distance(pos, target.at);
            if resumed {
                target.closest = d;
                target.progressed = tick;
            }
            let gone = !ctx.view.state.blood.contains_key(&target.blood);
            if gone || d < ARRIVE {
                self.give_up();
            } else if d < target.closest - 16.0 {
                target.closest = d;
                target.progressed = tick;
            } else if tick - target.progressed > STALL {
                self.give_up();
            }
        }
        let investigated = following && self.target.is_none();
        let look = investigated || (tick + index as Tick).is_multiple_of(DISCOVERY_INTERVAL);
        if look && let Some((blood, landed, at)) = self.freshest(ctx, pos) {
            self.target = Some(Target {
                blood,
                landed,
                at: standing(ctx, id, at),
                closest: f64::INFINITY,
                progressed: tick,
            });
        }
        self.target.as_ref().map(|target| target.at)
    }

    /// The freshest landed decal in sight that is fresh enough and newer than anything followed or investigated.
    fn freshest(&self, ctx: &Context<'_>, pos: Point) -> Option<(BloodId, Tick, Point)> {
        let tick = ctx.view.tick;
        let new = |blood: BloodId, landed: Tick| {
            self.investigated
                .as_ref()
                .is_none_or(|(at, ids)| landed > *at || landed == *at && !ids.contains(&blood))
                && self
                    .target
                    .as_ref()
                    .is_none_or(|target| (landed, blood) > (target.landed, target.blood))
        };
        ctx.view
            .state
            .blood
            .iter()
            .filter(|&(&blood, drop)| {
                drop.landed <= tick
                    && new(blood, drop.landed)
                    && (tick - drop.landed) * 2 <= drop.until.saturating_sub(drop.landed)
                    && ctx.visible_point(pos, drop.at)
            })
            .max_by_key(|&(&blood, drop)| (drop.landed, blood))
            .map(|(&blood, drop)| (blood, drop.landed, drop.at))
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{hunter, place, plan, record};
    use super::*;

    const AT: Point = [700.0, 200.0];

    /// A decal at `at` that landed at `landed` and lasts `life` from then.
    fn decal(at: Point, landed: Tick, life: Tick) -> Blood {
        Blood {
            radius: 9.0,
            from: at,
            at,
            thrown: landed - 4,
            landed,
            until: landed + life,
        }
    }

    /// A gladiator at `AT` plans at tick 700 (a look tick for its slot) with `blood` on the ground, its heading's x
    /// and the match returned. With `heard`, it has heard a shot there.
    fn heading(blood: &[Blood], heard: Option<Point>) -> (f64, Match) {
        let g = hunter(0);
        let (inputs, game) = plan(
            &Combat::default(),
            &[(g, false, false)],
            heard.is_some(),
            700,
            |scenario| {
                place(scenario, g, AT, record(true));
                scenario.state.blood = blood
                    .iter()
                    .enumerate()
                    .map(|(id, &drop)| (BloodId(id as u32), drop))
                    .collect();
            },
            |game| {
                if let Some(at) = heard {
                    game.cues.publish(&[Event {
                        id: 0,
                        tick: 700,
                        fact: Fact::Heard {
                            listener: g,
                            at: at.into(),
                            until: 900,
                        },
                    }]);
                }
            },
        );
        (inputs[0].movement[0], game)
    }

    #[test]
    fn a_gladiator_follows_the_freshest_decal_it_sees_while_half_its_life_remains() {
        let (west, east) = ([400.0, 200.0], [1000.0, 200.0]);
        // Both fresh: the one that landed later.
        assert!(heading(&[decal(west, 600, 1000), decal(east, 650, 1000)], None).0 > 0.0);
        assert!(heading(&[decal(west, 650, 1000), decal(east, 600, 1000)], None).0 < 0.0);
        // The later one is past half its life, so the other, still fresh, is followed.
        assert!(heading(&[decal(west, 600, 1000), decal(east, 650, 90)], None).0 < 0.0);
        // Neither fresh: no trail.
        let (_, game) = heading(&[decal(west, 600, 190)], None);
        assert!(game.bots.actors[&hunter(0)].trail.target.is_none());
        // Out of sight: farther than a gladiator sees an actor.
        let (_, game) = heading(&[decal([1350.0, 200.0], 650, 1000)], None);
        assert!(game.bots.actors[&hunter(0)].trail.target.is_none());
        // In flight: not yet a decal.
        let (_, game) = heading(&[decal(east, 710, 1000)], None);
        assert!(game.bots.actors[&hunter(0)].trail.target.is_none());
    }

    #[test]
    fn heard_gunfire_outranks_a_trail() {
        let trail = [decal([1000.0, 200.0], 650, 1000)];
        assert!(heading(&trail, None).0 > 0.0);
        assert!(heading(&trail, Some([100.0, 200.0])).0 < 0.0);
    }

    #[test]
    fn a_reached_decal_is_investigated_and_older_blood_is_no_longer_a_lead() {
        let g = hunter(0);
        let (here, older) = ([710.0, 200.0], [400.0, 200.0]);
        let (_, mut game) = heading(&[decal(here, 650, 1000), decal(older, 600, 1000)], None);
        let trail = &game.bots.actors[&g].trail;
        assert_eq!(trail.target.as_ref().map(|t| t.landed), Some(650));
        // The next tick, standing on it, the gladiator declares it investigated and looks again at once: the older
        // decal landed earlier, so it is not taken up.
        game.tick = 701;
        collect(&mut game, &Combat::default(), 702, &[]);
        let trail = &game.bots.actors[&g].trail;
        assert!(trail.target.is_none());
        assert_eq!(trail.investigated.as_ref().map(|(at, _)| *at), Some(650));
        // Blood that lands later is a lead again.
        game.state
            .blood
            .insert(BloodId(2), decal([1000.0, 200.0], 702, 1000));
        game.tick = 710;
        collect(&mut game, &Combat::default(), 711, &[]);
        let trail = &game.bots.actors[&g].trail;
        assert_eq!(trail.target.as_ref().map(|t| t.landed), Some(702));
    }

    #[test]
    fn another_bleeder_s_decal_landing_on_the_same_tick_is_still_a_lead() {
        let g = hunter(0);
        // Two decals land on one tick; the gladiator takes the later-thrown one, here underfoot, then the other.
        let (_, mut game) = heading(
            &[
                decal([400.0, 200.0], 650, 1000),
                decal([710.0, 200.0], 650, 1000),
            ],
            None,
        );
        assert_eq!(
            game.bots.actors[&g].trail.target.as_ref().map(|t| t.blood),
            Some(BloodId(1))
        );
        game.tick = 701;
        collect(&mut game, &Combat::default(), 702, &[]);
        let trail = &game.bots.actors[&g].trail;
        assert_eq!(trail.target.as_ref().map(|t| t.blood), Some(BloodId(0)));
    }
}
