//! Gladiators follow fresh blood they can see (B-07, #1559), and search around it (#1633). Sight and heard gunfire take
//! priority.
//!
//! - **Freshness.** A decal is worth following while its age is at most half its lifetime (Corey: "50% fresh or
//!   fresher"). Age is perfect information (17.8), read from the decal's own ticks.
//! - **Seeing.** Only a decal in line of sight, by the same test a gladiator sees an actor by, never the table's truth
//!   (15). A gladiator looks every [`DISCOVERY_INTERVAL`] ticks, staggered by roster slot, and again at once when it has
//!   just investigated a decal, so the table is not scanned every tick.
//! - **Blood search** ([`Investigation`], `content-19` on). It leads with the freshest decal and has investigated it
//!   once within [`INVESTIGATED`] and in sight. That settles everything else it can see from there and all older blood,
//!   and with no fresher lead it searches at once. Blood it saw shed is never a lead, and a chase wipes the rest.
//! - **Legacy following** ([`Trail`], older contents). It heads for the freshest decal it sees. Reaching it, stalling or
//!   finding no route declares it investigated, and from then on it follows only blood that landed later. A trail's
//!   fresher end lies toward the bleeder, so following the freshest leads along it.

use super::*;

/// Within this of a point a gladiator has reached it; legacy following calls a decal investigated from here.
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

/// Within this of a decal in sight, blood search has investigated it: what is there to see is seen from here.
const INVESTIGATED: f64 = 200.0;
/// How far from where a drop was thrown its bleeder can stand once the tick is over.
const BLEEDER: f64 = 24.0;
const SEARCH_RADIUS: f64 = 240.0;
const SEARCH_TICKS: Tick = 200;
const WAYPOINT_STALL: Tick = 40;
/// The stops of a local search: ahead first, then round the centre one way, so no two in a row lie opposite.
const SEARCH_STOPS: usize = 6;
/// Older blood within this of a decal belongs to the same trail, and points along it.
const TRAIL_GAP: f64 = 240.0;

#[derive(Clone, Copy)]
struct SeenDecal {
    at: Point,
    landed: Tick,
    /// The last tick it is worth following: half its life.
    fresh_until: Tick,
}

impl SeenDecal {
    fn of(drop: &Blood) -> Self {
        Self {
            at: drop.at,
            landed: drop.landed,
            fresh_until: drop.landed + drop.until.saturating_sub(drop.landed) / 2,
        }
    }
}

struct Search {
    centre: Point,
    /// The way the trail pointed, or the gladiator was going.
    heading: f64,
    until: Tick,
    stop: usize,
    waypoint: Option<Waypoint>,
}

struct Waypoint {
    at: Point,
    closest: f64,
    progressed: Tick,
}

impl Search {
    /// Whether it is still on the agenda: whatever takes the gladiator away from the blood ends it for good.
    fn stands(&self, tick: Tick, pos: Point) -> bool {
        tick < self.until && distance(pos, self.centre) <= SEARCH_RADIUS + ARRIVE
    }

    /// Something better to do. The time spent on it is no stall.
    fn pause(&mut self, tick: Tick, pos: Point) {
        if let Some(waypoint) = &mut self.waypoint {
            waypoint.closest = distance(pos, waypoint.at);
            waypoint.progressed = tick;
        }
    }

    fn next_waypoint(&mut self, ctx: &Context<'_>, id: ActorId, pos: Point) -> Option<Point> {
        let tick = ctx.view.tick;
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
        while self.stop < SEARCH_STOPS {
            let angle =
                self.heading + std::f64::consts::TAU * self.stop as f64 / SEARCH_STOPS as f64;
            self.stop += 1;
            let next = [SEARCH_RADIUS, SEARCH_RADIUS / 2.0]
                .into_iter()
                .map(|reach| {
                    [
                        self.centre[0] + cos(angle) * reach,
                        self.centre[1] + sin(angle) * reach,
                    ]
                })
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

/// What a gladiator makes of the blood it has seen (#1633): one lead at a time, then a local search.
#[derive(Default)]
pub(super) struct Investigation {
    /// Fresh decals that hold no more news, until they are no longer fresh.
    settled: BTreeMap<BloodId, SeenDecal>,
    /// Fresh decals seen since the last lead ended that are not settled. The freshest is the lead.
    open: BTreeMap<BloodId, SeenDecal>,
    target: Option<Target>,
    search: Option<Search>,
    /// The last lead failed, so look again at once for another in sight.
    failed: bool,
}

impl Investigation {
    /// The lead cannot be reached. Only blood in sight from here can be the next one.
    pub(super) fn give_up(&mut self) {
        if let Some(target) = self.target.take() {
            if let Some(decal) = self.open.get(&target.blood) {
                self.settled.insert(target.blood, *decal);
            }
            self.open.clear();
            self.failed = true;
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
        self.settled.retain(|_, decal| tick <= decal.fresh_until);
        // A lead taken up while fresh is seen through, so it does not turn away from one that ages on the way.
        let lead = self.target.as_ref().map(|target| target.blood);
        self.open
            .retain(|&blood, decal| tick <= decal.fresh_until || lead == Some(blood));
        self.search = self.search.take().filter(|search| search.stands(tick, pos));
        self.witness(ctx, id, pos);
        let scheduled = (tick + index as Tick).is_multiple_of(DISCOVERY_INTERVAL);
        if interrupted {
            // Whatever it now chases is newer than the blood it was following. Blood it passes on the way is checked;
            // the rest is a lead again only if it is still in sight afterwards.
            if scheduled {
                self.discover(ctx, pos);
                self.settle(ctx, pos);
            }
            self.open.clear();
            (self.target, self.failed) = (None, false);
            if let Some(search) = &mut self.search {
                search.pause(tick, pos);
            }
            return (None, None);
        }
        if let Some(target) = &mut self.target {
            let d = distance(pos, target.at);
            if d < target.closest - 16.0 {
                target.closest = d;
                target.progressed = tick;
            }
            let gone = !ctx.view.state.blood.contains_key(&target.blood);
            if gone || tick - target.progressed > STALL {
                self.give_up();
            }
        }
        // Look again before calling a lead investigated, even between scheduled scans: fresher blood goes first.
        let arriving = self.arrived(ctx, pos);
        if scheduled || arriving || std::mem::take(&mut self.failed) {
            self.discover(ctx, pos);
        }
        self.aim(ctx, id, pos);
        if self.arrived(ctx, pos) {
            let blood = self.target.take().expect("an arrival has a lead").blood;
            // Settled whether or not it is in sight from here: this is as near as the gladiator gets.
            let decal = self.open.remove(&blood).expect("a lead is open");
            self.settled.insert(blood, decal);
            let SeenDecal { at, landed, .. } = decal;
            self.search = Some(Search {
                centre: at,
                heading: self.heading(pos, at, landed),
                until: tick.saturating_add(SEARCH_TICKS),
                stop: 0,
                waypoint: None,
            });
            self.settle(ctx, pos);
            // A trail's fresher end lies toward the bleeder, so older blood is behind it.
            let settled = &mut self.settled;
            self.open.retain(|&blood, decal| {
                let keep = decal.landed >= landed;
                if !keep {
                    settled.insert(blood, *decal);
                }
                keep
            });
            self.aim(ctx, id, pos);
        }
        if let Some(target) = &self.target {
            if let Some(search) = &mut self.search {
                search.pause(tick, pos);
            }
            return (Some(target.at), None);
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

    /// Blood it saw a body shed tells it nothing: it knows whose it is and where they were. That includes a revealed
    /// contestant's, wherever they are. A drop's bleeder that
    /// stands there unseen (cloaked) leaves the drop a lead, and a body its elimination removed was seen if its spot was.
    fn witness(&mut self, ctx: &Context<'_>, id: ActorId, pos: Point) {
        // IDs follow the order drops were thrown in, so this tick's are last.
        for (&blood, drop) in ctx.view.state.blood.iter().rev() {
            if drop.thrown < ctx.view.tick {
                break;
            }
            let bleeder = ctx
                .settings
                .roster
                .iter()
                .map(|seat| seat.actor)
                .find(|&other| {
                    other.kind == ActorKind::Contestant
                        && ctx.view.state.active(other)
                        && ctx
                            .point(other)
                            .is_some_and(|at| distance(at, drop.from) <= BLEEDER)
                });
            let seen = match bleeder {
                Some(other) => ctx.visible(id, other),
                None => ctx.visible_point(pos, drop.from),
            };
            if seen {
                self.settled.insert(blood, SeenDecal::of(drop));
            }
        }
    }

    /// Whether the lead is investigated: near enough in sight, or as near as it can stand.
    fn arrived(&self, ctx: &Context<'_>, pos: Point) -> bool {
        self.target.as_ref().is_some_and(|target| {
            distance(pos, target.at) <= ARRIVE && ctx.visible_point(pos, target.at)
                || self
                    .open
                    .get(&target.blood)
                    .is_some_and(|decal| investigated(ctx, pos, decal.at))
        })
    }

    /// Lead with the freshest open decal.
    fn aim(&mut self, ctx: &Context<'_>, id: ActorId, pos: Point) {
        let Some((&blood, decal)) = self
            .open
            .iter()
            .max_by_key(|(blood, decal)| (decal.landed, **blood))
        else {
            return;
        };
        if self
            .target
            .as_ref()
            .is_none_or(|target| target.blood != blood)
        {
            let at = standing(ctx, id, decal.at);
            self.target = Some(Target {
                blood,
                landed: decal.landed,
                at,
                closest: distance(pos, at),
                progressed: ctx.view.tick,
            });
        }
    }

    /// Settle every open decal investigated from `pos`.
    fn settle(&mut self, ctx: &Context<'_>, pos: Point) {
        let settled = &mut self.settled;
        self.open.retain(|&blood, decal| {
            let done = investigated(ctx, pos, decal.at);
            if done {
                settled.insert(blood, *decal);
            }
            !done
        });
    }

    /// The way to search from a decal: on from the next older blood of its trail, or else the way there.
    fn heading(&self, pos: Point, at: Point, landed: Tick) -> f64 {
        let from = self
            .settled
            .iter()
            .chain(&self.open)
            .filter(|(_, decal)| {
                decal.landed < landed && (ARRIVE..=TRAIL_GAP).contains(&distance(decal.at, at))
            })
            .max_by_key(|(blood, decal)| (decal.landed, **blood))
            .map_or(pos, |(_, decal)| decal.at);
        atan2(at[1] - from[1], at[0] - from[0])
    }

    fn discover(&mut self, ctx: &Context<'_>, pos: Point) {
        let tick = ctx.view.tick;
        for (&blood, drop) in &ctx.view.state.blood {
            let decal = SeenDecal::of(drop);
            if decal.landed <= tick
                && tick <= decal.fresh_until
                && !self.settled.contains_key(&blood)
                && !self.open.contains_key(&blood)
                && ctx.visible_point(pos, decal.at)
            {
                self.open.insert(blood, decal);
            }
        }
    }
}

fn investigated(ctx: &Context<'_>, pos: Point, at: Point) -> bool {
    distance(pos, at) <= INVESTIGATED && ctx.visible_point(pos, at)
}

#[cfg(test)]
mod tests {
    use super::super::tests::{contestant, hunter, place, plan, record};
    use super::*;
    use crate::sight::{GateSet, SightIndex};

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

    fn lead(investigation: &Investigation) -> Option<BloodId> {
        investigation.target.as_ref().map(|target| target.blood)
    }

    #[test]
    fn the_freshest_blood_in_sight_leads_and_reaching_it_settles_the_rest() {
        let unseen = [1350.0, 200.0];
        let mut game = start_search(
            &[
                decal([400.0, 200.0], 600, 1000),
                decal([990.0, 180.0], 650, 1000),
                decal([1000.0, 220.0], 650, 1000),
                decal(unseen, 650, 1000),
            ],
            None,
        );
        let investigation = &game.bots.actors[&hunter(0)].investigation;
        assert_eq!(lead(investigation), Some(BloodId(2)));
        assert!(!investigation.open.contains_key(&BloodId(3)));

        // Near enough to have checked the burst, it looks again and finds another decal in sight.
        let investigation = replan(&mut game, 701, [830.0, 200.0]);
        assert_eq!(lead(investigation), Some(BloodId(3)));
        assert!(investigation.search.is_none());

        // With every decal in sight checked it searches at once, without standing on any, and never goes back for the
        // older one it left behind.
        let investigation = replan(&mut game, 702, [1180.0, 200.0]);
        assert!(investigation.target.is_none() && investigation.open.is_empty());
        let search = investigation.search.as_ref().unwrap();
        assert_eq!((search.centre, search.until), (unseen, 702 + SEARCH_TICKS));
        let waypoint = search_waypoint(investigation).unwrap();
        assert!(distance(waypoint, unseen) <= SEARCH_RADIUS + 1e-9);
        let investigation = replan(&mut game, 703, waypoint);
        assert_ne!(search_waypoint(investigation), Some(waypoint));
        let investigation = replan(&mut game, 710 + SEARCH_TICKS, waypoint);
        assert!(investigation.search.is_none() && investigation.target.is_none());
    }

    #[test]
    fn a_search_first_goes_on_the_way_the_trail_points() {
        let (from, to) = ([860.0, 100.0], [860.0, 200.0]);
        let first = |blood: &[Blood]| {
            let game = start_search(blood, None);
            search_waypoint(&game.bots.actors[&hunter(0)].investigation).unwrap()
        };
        let trail = first(&[decal(from, 600, 1000), decal(to, 650, 1000)]);
        assert!(distance(trail, [860.0, 320.0]) < 1e-6, "{trail:?}");
        // A lone decal gives no direction, so it goes on the way it was going.
        let lone = first(&[decal(to, 650, 1000)]);
        assert!(distance(lone, [1100.0, 200.0]) < 1e-6, "{lone:?}");
    }

    fn wall(scenario: &mut Scenario, segment: [f64; 4]) {
        let cells = 7 * 2;
        let mut grid = vec![0, 0, 7, 2];
        grid.extend(0..=cells);
        grid.extend(std::iter::repeat_n(0, cells as usize));
        scenario.sight(
            Arc::new(SightIndex::new(
                &segment,
                &grid,
                &[],
                &[0],
                &[0, 0, 0, 0, 0],
            )),
            Arc::new(GateSet::new(&[], &[0], &[], &[0, 0, 0, 0, 0])),
        );
    }

    #[test]
    fn blood_behind_a_wall_is_not_investigated_from_the_near_side() {
        let g = hunter(0);
        let (_, mut game) = plan(
            &Combat::default(),
            &[(g, false, false)],
            false,
            700,
            |scenario| {
                place(scenario, g, AT, record(true));
                wall(scenario, [900.0, 0.0, 900.0, 250.0]);
                scenario.state.blood =
                    BTreeMap::from([(BloodId(0), decal([1000.0, 300.0], 650, 1000))]);
            },
            |game| game.bots.settings.blood_search = true,
        );
        let investigation = replan(&mut game, 701, [880.0, 190.0]);
        assert_eq!(lead(investigation), Some(BloodId(0)));
        let investigation = replan(&mut game, 702, [880.0, 300.0]);
        assert!(investigation.target.is_none() && investigation.search.is_some());
    }

    /// A gladiator at `pos` whose lead, a decal behind the wall from there, has its standing point at `stand`.
    fn near_a_wall(pos: Point, stand: Point) -> Match {
        let g = hunter(0);
        let (_, mut game) = plan(
            &Combat::default(),
            &[(g, false, false)],
            false,
            700,
            |scenario| {
                place(scenario, g, AT, record(true));
                wall(scenario, [900.0, 0.0, 900.0, 250.0]);
                scenario.state.blood =
                    BTreeMap::from([(BloodId(0), decal([1000.0, 300.0], 650, 1000))]);
            },
            |game| game.bots.settings.blood_search = true,
        );
        let bot = game.bots.actors.get_mut(&g).unwrap();
        bot.investigation.target.as_mut().unwrap().at = stand;
        replan(&mut game, 701, pos);
        game
    }

    #[test]
    fn standing_as_near_as_it_can_without_sight_of_the_decal_settles_it() {
        let spot = [880.0, 190.0];
        let mut game = near_a_wall(spot, spot);
        for tick in 701..=703 {
            let investigation = replan(&mut game, tick, spot);
            assert!(investigation.target.is_none(), "{tick}");
            assert!(investigation.settled.contains_key(&BloodId(0)), "{tick}");
        }
    }

    #[test]
    fn passing_a_standing_point_behind_a_wall_is_no_arrival() {
        let game = near_a_wall([880.0, 190.0], [915.0, 190.0]);
        let investigation = &game.bots.actors[&hunter(0)].investigation;
        assert_eq!(lead(investigation), Some(BloodId(0)));
        assert!(investigation.search.is_none());
    }

    #[test]
    fn a_lead_whose_decal_is_gone_is_dropped_without_a_search() {
        let mut game = start_search(&[decal([1100.0, 200.0], 650, 1000)], None);
        assert!(lead(&game.bots.actors[&hunter(0)].investigation).is_some());
        game.state.blood.clear();
        // Near enough to have called it investigated.
        let investigation = replan(&mut game, 701, [1000.0, 200.0]);
        assert!(investigation.target.is_none() && investigation.search.is_none());
    }

    #[test]
    fn a_trail_followed_decal_by_decal_still_points_the_way() {
        let mut game = start_search(&[decal([860.0, 100.0], 600, 1000)], None);
        // The first decal is settled before the next is in sight.
        let next = decal([860.0, 200.0], 701, 1000);
        game.state.blood.insert(BloodId(1), next);
        let waypoint = search_waypoint(replan(&mut game, 710, AT)).unwrap();
        assert!(distance(waypoint, [860.0, 320.0]) < 1e-6, "{waypoint:?}");
    }

    /// Whether blood a contestant sheds beside a gladiator is a lead once the contestant is long gone.
    fn shed_blood_leads(cloaked: bool, eliminated: bool) -> bool {
        let (c, spot) = (contestant(0), [1000.0, 200.0]);
        let shed = Blood {
            thrown: 700,
            ..decal(spot, 704, 1000)
        };
        let (_, mut game) = plan(
            &Combat::default(),
            &[(hunter(0), false, false), (c, false, false)],
            false,
            700,
            |scenario| {
                place(scenario, hunter(0), AT, record(true));
                let mut actor = record(false);
                if cloaked {
                    let window = Window {
                        active_from: 0,
                        expires_at: 10_000,
                    };
                    actor.statuses.insert(Status::Cloak, window);
                }
                if eliminated {
                    actor.presence = Presence::Eliminated;
                }
                place(scenario, c, spot, actor);
                scenario.state.blood = BTreeMap::from([(BloodId(0), shed)]);
            },
            |game| game.bots.settings.blood_search = true,
        );
        // Out of sight, for longer than a gladiator chases a last sighting.
        game.bodies.warp(BodyId::Actor(c), [1390.0, 200.0], 0.0);
        lead(replan(&mut game, 770, AT)).is_some()
    }

    #[test]
    fn blood_it_saw_shed_is_no_lead() {
        assert!(!shed_blood_leads(false, false));
        assert!(!shed_blood_leads(false, true));
        assert!(shed_blood_leads(true, false));
    }

    #[test]
    fn a_chase_leaves_behind_blood_no_longer_in_sight() {
        let (g, c) = (hunter(0), contestant(0));
        let mut game = start_search(&[decal([400.0, 200.0], 650, 1000)], Some([1390.0, 200.0]));
        assert!(lead(&game.bots.actors[&g].investigation).is_some());
        game.bodies.warp(BodyId::Actor(c), [1300.0, 200.0], 0.0);
        assert!(lead(replan(&mut game, 701, AT)).is_none());
        // The contestant is lost from sight, and so is the blood; back in its sight, the blood is a lead again.
        game.bodies.warp(BodyId::Actor(c), [20.0, 200.0], 0.0);
        assert!(lead(replan(&mut game, 770, [1100.0, 200.0])).is_none());
        assert!(lead(replan(&mut game, 780, AT)).is_some());
    }

    #[test]
    fn a_lead_that_ages_on_the_way_is_seen_through() {
        let mut game = start_search(&[decal([1100.0, 200.0], 650, 110)], None);
        let investigation = replan(&mut game, 710, [720.0, 200.0]);
        assert_eq!(lead(investigation), Some(BloodId(0)));
        // Past half its life when first seen, it is none.
        let game = start_search(&[decal([1100.0, 200.0], 650, 90)], None);
        assert!(lead(&game.bots.actors[&hunter(0)].investigation).is_none());
    }

    fn search_waypoint(investigation: &Investigation) -> Option<Point> {
        Some(investigation.search.as_ref()?.waypoint.as_ref()?.at)
    }

    /// A gladiator with a search under way at `AT`, distracted at tick 701 by a visible contestant, a shot or fresher
    /// blood. It is at `during` until the distraction is over, then back at `AT`.
    fn search_after(distraction: &str, during: Point) -> bool {
        let (g, c) = (hunter(0), contestant(0));
        let mut game = start_search(&[decal([710.0, 200.0], 650, 1000)], Some([1390.0, 200.0]));
        let started = search_waypoint(&game.bots.actors[&g].investigation).unwrap();
        match distraction {
            "sight" => game.bodies.warp(BodyId::Actor(c), [1000.0, 200.0], 0.0),
            "sound" => game.cues.publish(&[Event {
                id: 0,
                tick: 701,
                fact: Fact::Heard {
                    listener: g,
                    at: [100.0, 200.0].into(),
                    until: 900,
                },
            }]),
            _ => {
                let fresh = decal([400.0, 200.0], 701, 1000);
                game.state.blood.insert(BloodId(1), fresh);
            }
        }
        // It has something better to do: its goal is no search waypoint, whether or not the search stands.
        replan(&mut game, 710, during);
        let trace = game.bots.actors[&g].trace.unwrap();
        assert!(trace.goal_kind != GoalKind::Search, "{distraction}");
        game.bodies.warp(BodyId::Actor(c), [1390.0, 200.0], 0.0);
        let bot = game.bots.actors.get_mut(&g).unwrap();
        bot.last_seen = None;
        if let Some(lead) = &mut bot.lead {
            lead.done = true;
        }
        bot.investigation.give_up();
        let resumed = search_waypoint(replan(&mut game, 720, AT));
        assert!(resumed.is_none_or(|at| at == started), "{distraction}");
        resumed.is_some()
    }

    #[test]
    fn a_search_waits_for_sight_sound_and_fresh_blood_and_ends_once_they_lead_it_away() {
        for distraction in ["sight", "sound", "blood"] {
            assert!(search_after(distraction, [740.0, 200.0]), "{distraction}");
            assert!(!search_after(distraction, [1010.0, 200.0]), "{distraction}");
        }
    }

    #[test]
    fn after_a_lead_fails_only_blood_in_sight_is_next() {
        let g = hunter(0);
        let (west, east) = ([100.0, 200.0], [1000.0, 200.0]);
        let blood = [decal(west, 600, 1000), decal(east, 650, 1000)];
        let next = |pos: Point| {
            let mut game = start_search(&blood, None);
            let bot = game.bots.actors.get_mut(&g).unwrap();
            assert_eq!(lead(&bot.investigation), Some(BloodId(1)));
            bot.investigation.give_up();
            lead(replan(&mut game, 701, pos))
        };
        assert_eq!(next(AT), Some(BloodId(0)));
        assert_eq!(next([760.0, 200.0]), None);
    }

    #[test]
    fn blood_where_it_cannot_stand_is_investigated_from_beside_it() {
        let g = hunter(0);
        let between_props = [950.0, 200.0];
        let (_, mut game) = plan(
            &Combat::default(),
            &[(g, false, false)],
            false,
            700,
            |scenario| {
                place(scenario, g, AT, record(true));
                scenario.static_box(1, [880.0, 125.0, 140.0, 64.0], true);
                scenario.static_box(2, [880.0, 211.0, 140.0, 64.0], true);
                scenario.state.blood =
                    BTreeMap::from([(BloodId(0), decal(between_props, 650, 1000))]);
            },
            |game| game.bots.settings.blood_search = true,
        );
        assert!(lead(&game.bots.actors[&g].investigation).is_some());
        let investigation = replan(&mut game, 701, [800.0, 200.0]);
        assert_eq!(investigation.search.as_ref().unwrap().centre, between_props);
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
