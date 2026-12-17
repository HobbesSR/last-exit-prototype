//! Gladiators follow fresh blood they can see (B-07, #1559). Opt-in blood search (#1633) remembers each fresh
//! decal seen and adds a local patrol after the last is reached. Sight and heard gunfire take priority.
//!
//! - **Freshness.** A decal is worth following while its age is at most half its lifetime (Corey: "50% fresh or
//!   fresher"). Age is perfect information (17.8), read from the decal's own ticks.
//! - **Seeing.** Only a decal in line of sight, by the same test a gladiator sees an actor by, never the table's truth
//!   (15). A gladiator looks every [`DISCOVERY_INTERVAL`] ticks, staggered by roster slot, and again at once when it has
//!   just investigated a decal, so the table is not scanned every tick.
//! - **Legacy following.** It heads for the freshest decal it sees. Reaching it, stalling or finding no route declares it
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

const SEARCH_RADIUS: f64 = 240.0;
const SEARCH_TICKS: Tick = 200;
const WAYPOINT_STALL: Tick = 40;
const SEARCH_DIRECTIONS: [Point; 4] = [[1.0, 0.0], [0.0, 1.0], [-1.0, 0.0], [0.0, -1.0]];

#[derive(PartialEq, Eq)]
enum Check {
    Pending,
    Reached,
    Unreachable,
}

struct SeenDecal {
    at: Point,
    landed: Tick,
    fresh_until: Tick,
    check: Check,
}

struct Search {
    centre: Point,
    until: Tick,
    direction: usize,
    waypoint: Option<Waypoint>,
}

struct Waypoint {
    at: Point,
    closest: f64,
    progressed: Tick,
}

impl Search {
    fn next_waypoint(&mut self, ctx: &Context<'_>, id: ActorId, pos: Point) -> Option<Point> {
        let tick = ctx.view.tick;
        if tick >= self.until || distance(pos, self.centre) > SEARCH_RADIUS {
            return None;
        }
        let safe = |at: Point| at[0] > ctx.wall() + ctx.clearance(id);
        if let Some(waypoint) = &mut self.waypoint {
            let remaining = distance(pos, waypoint.at);
            if waypoint.closest - remaining >= 16.0 {
                waypoint.closest = remaining;
                waypoint.progressed = tick;
            }
            if safe(waypoint.at)
                && remaining > ARRIVE
                && tick - waypoint.progressed < WAYPOINT_STALL
            {
                return Some(waypoint.at);
            }
        }
        self.waypoint = None;
        while let Some(&[x, y]) = SEARCH_DIRECTIONS.get(self.direction) {
            self.direction += 1;
            let next = [SEARCH_RADIUS, SEARCH_RADIUS / 2.0, SEARCH_RADIUS / 4.0]
                .into_iter()
                .map(|reach| [self.centre[0] + x * reach, self.centre[1] + y * reach])
                .find(|&at| {
                    safe(at)
                        && distance(pos, at) > ARRIVE
                        && ctx.swept_clear(Some(id), pos, at, ctx.clearance(id))
                });
            if let Some(at) = next {
                self.waypoint = Some(Waypoint {
                    at,
                    closest: distance(pos, at),
                    progressed: tick,
                });
                return Some(at);
            }
        }
        None
    }
}

#[derive(Default)]
pub(super) struct Investigation {
    seen: BTreeMap<BloodId, SeenDecal>,
    target: Option<Target>,
    // A fresh arrival earns one search once the rest of this investigation is resolved.
    last_reached: Option<Point>,
    search: Option<Search>,
}

impl Investigation {
    pub(super) fn give_up(&mut self) {
        if let Some(target) = self.target.take()
            && let Some(decal) = self.seen.get_mut(&target.blood)
        {
            decal.check = Check::Unreachable;
        }
    }

    /// The current blood lead and local search waypoint, in priority order.
    pub(super) fn follow(
        &mut self,
        ctx: &Context<'_>,
        id: ActorId,
        index: usize,
        pos: Point,
        interrupted: bool,
    ) -> (Option<Point>, Option<Point>) {
        let tick = ctx.view.tick;
        self.seen.retain(|_, decal| tick <= decal.fresh_until);
        // Look again before declaring the last known decal reached, even between scheduled scans.
        let arriving = self
            .seen
            .values()
            .any(|decal| decal.check != Check::Reached && distance(pos, decal.at) <= ARRIVE);
        if arriving || (tick + index as Tick).is_multiple_of(DISCOVERY_INTERVAL) {
            self.discover(ctx, pos);
        }
        let mut checked = None;
        for (&blood, decal) in &mut self.seen {
            if decal.check != Check::Reached && distance(pos, decal.at) <= ARRIVE {
                decal.check = Check::Reached;
                let order = (decal.landed, blood);
                if checked.is_none_or(|(previous, _)| order > previous) {
                    checked = Some((order, decal.at));
                }
            }
        }
        if interrupted {
            self.target = None;
            self.last_reached = None;
            self.search = None;
            return (None, None);
        }
        if let Some((_, at)) = checked {
            self.last_reached = Some(at);
        }

        if let Some(target) = &mut self.target {
            if !self
                .seen
                .get(&target.blood)
                .is_some_and(|decal| decal.check == Check::Pending)
            {
                self.target = None;
            } else {
                let d = distance(pos, target.at);
                if d < target.closest - 16.0 {
                    target.closest = d;
                    target.progressed = tick;
                } else if tick - target.progressed > STALL {
                    self.give_up();
                }
            }
        }

        while let Some((&blood, decal)) = self
            .seen
            .iter_mut()
            .filter(|(_, decal)| decal.check == Check::Pending)
            .max_by_key(|(blood, decal)| (decal.landed, **blood))
        {
            self.search = None;
            if let Some(target) = &self.target
                && target.blood == blood
            {
                return (Some(target.at), None);
            }
            let at = standing(ctx, id, decal.at);
            if distance(at, decal.at) > ARRIVE {
                decal.check = Check::Unreachable;
                continue;
            }
            self.target = Some(Target {
                blood,
                landed: decal.landed,
                at,
                closest: distance(pos, at),
                progressed: tick,
            });
            return (Some(at), None);
        }

        // Reaching a decal can precede resolving the last pending one by many ticks.
        // Failed or expired leads do not earn a search of their own.
        if let Some(centre) = self.last_reached.take() {
            self.search = Some(Search {
                centre,
                until: tick.saturating_add(SEARCH_TICKS),
                direction: 0,
                waypoint: None,
            });
        }
        let waypoint = self
            .search
            .as_mut()
            .and_then(|search| search.next_waypoint(ctx, id, pos));
        if waypoint.is_none() {
            self.search = None;
        }
        (None, waypoint)
    }

    fn discover(&mut self, ctx: &Context<'_>, pos: Point) {
        let tick = ctx.view.tick;
        for (&blood, drop) in &ctx.view.state.blood {
            let fresh_until = drop.landed + drop.until.saturating_sub(drop.landed) / 2;
            if drop.landed <= tick
                && tick <= fresh_until
                && !self.seen.contains_key(&blood)
                && ctx.visible_point(pos, drop.at)
            {
                self.seen.insert(
                    blood,
                    SeenDecal {
                        at: drop.at,
                        landed: drop.landed,
                        fresh_until,
                        check: Check::Pending,
                    },
                );
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{contestant, hunter, place, plan, record};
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

    fn start_search(blood: &[Blood], enemy: Option<Point>) -> Match {
        let (g, c) = (hunter(0), contestant(0));
        let mut seats = vec![(g, false, false)];
        if enemy.is_some() {
            seats.push((c, false, false));
        }
        plan(
            &Combat::default(),
            &seats,
            true,
            700,
            |scenario| {
                place(scenario, g, AT, record(true));
                if let Some(at) = enemy {
                    place(scenario, c, at, record(false));
                }
                scenario.state.blood = blood
                    .iter()
                    .enumerate()
                    .map(|(index, &drop)| (BloodId(index as u32), drop))
                    .collect();
            },
            |game| game.bots.settings.blood_search = true,
        )
        .1
    }

    fn replan(game: &mut Match, tick: Tick, pos: Point) -> &Investigation {
        let g = hunter(0);
        game.bodies.warp(BodyId::Actor(g), pos, 0.0);
        game.tick = tick;
        collect(game, &Combat::default(), tick + 1, &[]);
        &game.bots.actors[&g].investigation
    }

    #[test]
    fn a_burst_and_an_older_seen_decal_all_need_checking_before_local_search() {
        let west = [400.0, 200.0];
        let unseen = [1350.0, 200.0];
        let mut game = start_search(
            &[
                decal(west, 600, 1000),
                decal([890.0, 180.0], 650, 1000),
                decal([900.0, 220.0], 650, 1000),
                decal(unseen, 650, 1000),
            ],
            None,
        );
        let investigation = &game.bots.actors[&hunter(0)].investigation;
        assert_eq!(
            investigation.target.as_ref().map(|t| t.blood),
            Some(BloodId(2))
        );
        assert!(!investigation.seen.contains_key(&BloodId(3)));

        // Stop within 48 of both splatters. The immediate scan discovers another decal from here.
        let investigation = replan(&mut game, 701, [930.0, 200.0]);
        assert_eq!(
            investigation.target.as_ref().map(|t| t.blood),
            Some(BloodId(3))
        );
        assert!(investigation.search.is_none());
        let investigation = replan(&mut game, 702, unseen);
        assert_eq!(
            investigation.target.as_ref().map(|t| t.blood),
            Some(BloodId(0))
        );
        assert!(investigation.search.is_none());

        let investigation = replan(&mut game, 703, west);
        let search = investigation.search.as_ref().unwrap();
        assert_eq!(search.centre, west);
        let waypoint = search.waypoint.as_ref().unwrap().at;
        assert!(distance(waypoint, west) <= SEARCH_RADIUS);
        assert_eq!(search.until, 703 + SEARCH_TICKS);
        let investigation = replan(&mut game, 704, waypoint);
        assert_ne!(search_waypoint(investigation), Some(waypoint));

        let investigation = replan(&mut game, 703 + SEARCH_TICKS + 1, waypoint);
        assert!(investigation.search.is_none());
        assert!(investigation.target.is_none());
    }

    fn search_waypoint(investigation: &Investigation) -> Option<Point> {
        Some(investigation.search.as_ref()?.waypoint.as_ref()?.at)
    }

    #[test]
    fn sight_sound_and_fresh_blood_each_end_a_local_search() {
        let g = hunter(0);
        let c = contestant(0);
        let cue = decal([710.0, 200.0], 650, 1000);

        let mut visible = start_search(&[cue], Some([1390.0, 200.0]));
        assert!(visible.bots.actors[&g].investigation.search.is_some());
        visible.bodies.warp(BodyId::Actor(c), [1000.0, 200.0], 0.0);
        assert!(replan(&mut visible, 701, AT).search.is_none());

        let mut heard = start_search(&[cue], None);
        heard.cues.publish(&[Event {
            id: 0,
            tick: 701,
            fact: Fact::Heard {
                listener: g,
                at: [100.0, 200.0].into(),
                until: 900,
            },
        }]);
        assert!(replan(&mut heard, 701, AT).search.is_none());

        let mut fresh = start_search(&[cue], None);
        fresh
            .state
            .blood
            .insert(BloodId(1), decal([400.0, 200.0], 701, 1000));
        let investigation = replan(&mut fresh, 710, AT);
        assert!(investigation.search.is_none());
        assert_eq!(
            investigation.target.as_ref().map(|t| t.blood),
            Some(BloodId(1))
        );
    }

    #[test]
    fn a_pending_decal_can_fail_after_another_was_reached_and_still_allow_a_search() {
        let west = [400.0, 200.0];
        let east = [900.0, 200.0];
        let g = hunter(0);
        let mut game = start_search(&[decal(west, 600, 1000), decal(east, 650, 1000)], None);
        let investigation = replan(&mut game, 701, east);
        assert!(investigation.search.is_none());
        game.bots
            .actors
            .get_mut(&g)
            .unwrap()
            .investigation
            .give_up();
        let investigation = replan(&mut game, 702, east);
        assert!(investigation.seen[&BloodId(0)].check == Check::Unreachable);
        assert!(investigation.target.is_none());
        assert_eq!(investigation.search.as_ref().unwrap().centre, east);
    }

    #[test]
    fn a_visible_decal_with_no_standing_spot_does_not_block_a_search() {
        let g = hunter(0);
        let (reachable, between_props) = ([820.0, 200.0], [950.0, 200.0]);
        let (_, mut game) = plan(
            &Combat::default(),
            &[(g, false, false)],
            false,
            700,
            |scenario| {
                place(scenario, g, AT, record(true));
                // The gap is visible and admits blood, but a gladiator cannot stand within 48 units.
                scenario.static_box(1, [880.0, 125.0, 140.0, 64.0], true);
                scenario.static_box(2, [880.0, 211.0, 140.0, 64.0], true);
                scenario.state.blood = BTreeMap::from([
                    (BloodId(0), decal(reachable, 600, 1000)),
                    (BloodId(1), decal(between_props, 650, 1000)),
                ]);
            },
            |game| game.bots.settings.blood_search = true,
        );
        let investigation = &game.bots.actors[&g].investigation;
        assert!(investigation.seen[&BloodId(1)].check == Check::Unreachable);
        assert!(investigation.search.is_none());
        let investigation = replan(&mut game, 701, reachable);
        assert!(investigation.seen[&BloodId(1)].check == Check::Unreachable);
        assert_eq!(investigation.search.as_ref().unwrap().centre, reachable);
    }

    #[test]
    fn a_stalled_local_waypoint_is_skipped_after_the_progress_window() {
        let mut game = start_search(&[decal(AT, 650, 1000)], None);
        let investigation = &game.bots.actors[&hunter(0)].investigation;
        let waypoint = search_waypoint(investigation).unwrap();
        assert_eq!(
            search_waypoint(replan(&mut game, 700 + WAYPOINT_STALL - 1, AT)),
            Some(waypoint)
        );
        assert_ne!(
            search_waypoint(replan(&mut game, 700 + WAYPOINT_STALL, AT)).unwrap(),
            waypoint
        );
    }
}
