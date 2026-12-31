//! Escape targets use public bounds and the same knowledge-gated routes as ordinary goals (18, 22.6.2).
use super::*;
use crate::physics::{DT, SUBSTEPS};
use crate::tick::hazards::WALL_INTERVAL;

const DANGER: f64 = 200.0;
const SAFE: f64 = 400.0;

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Destination {
    Ground(Point),
    Exit { at: Point, in_reach: bool },
}

/// Estimate travel at walking speed along the current route, straight to the pad
/// for any unplanned tail. Recheck from the actual position each tick. Once in
/// reach the runner stands still, even if the pad itself is farther from the wall.
fn can_extract(
    ctx: &Context<'_>,
    id: ActorId,
    mut pos: Point,
    exit: Point,
    route: &[Point],
    started: Option<Tick>,
) -> bool {
    // Project only this runner. Apply the actual damage rules, including a
    // projector arming or spending a spare charge before the exit claim.
    let mut runner = ctx.view.state.actors[&id].clone();
    let bleeding = ctx.rules.rules.bleed.map(|rules| rules.bleeding);
    let wall_hit = std::cell::LazyCell::new(|| {
        let mut hit = vitals::Settlement::default();
        for (kind, amount) in ctx.rules.hazards.wall_hit() {
            hit.add(Damage {
                source: Entity::Match,
                kind,
                amount,
            });
        }
        hit
    });
    let reach = ctx.view.reaches().of(Reach::Extraction, id);
    let step = ctx.rules.movement.motor.base_speed[0] * DT * SUBSTEPS as f64;
    let mut path = route.iter().copied().peekable();
    let channel = ctx.rules.interactions.channel_ticks;
    let mut finish = started.map(|start| start.saturating_add(channel));
    let last_start = ctx.view.time_limit.saturating_sub(channel);
    for tick in ctx.view.tick + 1..=ctx.view.time_limit {
        if finish.is_none() {
            if tick > last_start {
                return false;
            }
            let next = path.peek().copied().unwrap_or(exit);
            let gap = distance(pos, next);
            if next == exit && gap < reach {
                finish = Some(tick.saturating_add(channel));
            } else if gap <= step {
                pos = next;
                path.next();
            } else {
                pos[0] += (next[0] - pos[0]) * step / gap;
                pos[1] += (next[1] - pos[1]) * step / gap;
            }
        }
        projector::advance(&mut runner, tick);
        if tick.is_multiple_of(WALL_INTERVAL)
            && pos[0]
                < ctx
                    .view
                    .hazard_map
                    .wall_at(tick)
                    .unwrap_or_else(|| ctx.wall())
        {
            let context = vitals::Context {
                now: tick,
                bleeding,
                burns: true,
                credit: None,
            };
            apply::settle_actor(
                &mut runner,
                &wall_hit,
                &context,
                Some(&ctx.rules.items.catalogue),
            );
        }
        if let Some(rules) = bleeding {
            runner.vitals.bleed_out(tick, rules);
        }
        // Damage, including the last pulse, settles before the slot claim (27.2).
        if runner.vitals.depleted() {
            return false;
        }
        if finish.is_some_and(|end| tick >= end) {
            return true;
        }
    }
    false
}

pub(super) fn can_hold(ctx: &Context<'_>, id: ActorId, pos: Point, channel: Channel) -> bool {
    let ChannelTarget::Exit(index) = channel.target else {
        return false;
    };
    let Some(exit) = ctx.view.state.exits.get(index as usize) else {
        return false;
    };
    exit.slots > 0
        && ctx.view.state.actors[&id].inventory.has_charge_above(0)
        && distance(pos, exit.position) < ctx.view.reaches().of(Reach::Extraction, id)
        && ctx.line(pos, exit.position)
        && can_extract(ctx, id, pos, exit.position, &[], Some(channel.started))
}

#[derive(Default)]
pub(super) struct Escape {
    active: bool,
    pub(super) target: Option<Destination>,
    rejected: Vec<Point>,
    retry_at: Tick,
    horizon: usize,
}

impl Escape {
    pub fn reject(&mut self, target: Point) {
        self.rejected.push(target);
        self.target = None;
    }

    pub fn update(&mut self, ctx: &Context<'_>, pos: Point) -> bool {
        let wall = ctx.wall();
        self.active = ctx.settings.hazard_escape
            && wall.is_finite()
            && pos[0] <= wall + if self.active { SAFE } else { DANGER };
        if !self.active {
            self.target = None;
            self.rejected.clear();
            self.horizon = 3;
        } else if ctx.view.tick >= self.retry_at {
            self.rejected.clear();
            self.retry_at = ctx.view.tick + 100;
        }
        self.active
    }

    pub fn choose(
        &mut self,
        ctx: &Context<'_>,
        id: ActorId,
        pos: Point,
        route: &[Point],
        may_start: bool,
    ) -> Destination {
        if id.kind == ActorKind::Contestant
            && ctx.view.state.actors[&id].inventory.has_charge_above(0)
            && let Some(exit) = self.exit(ctx, id, pos, route, may_start)
        {
            self.target = Some(exit);
            return exit;
        }
        if let Some(Destination::Ground(at)) = self.target
            && at[0] > ctx.wall() + DANGER
            && distance(pos, at) > 12.0
        {
            return Destination::Ground(at);
        }
        self.target = self.safe_ground(ctx, id, pos).map(Destination::Ground);
        // With no safe endpoint yet, keep emergency ownership and wait for a retry.
        self.target.unwrap_or(Destination::Ground(pos))
    }

    fn exit(
        &mut self,
        ctx: &Context<'_>,
        id: ActorId,
        pos: Point,
        route: &[Point],
        may_start: bool,
    ) -> Option<Destination> {
        let memory = ctx.memory.get(&id);
        let mut best = None;
        let mut nearest = f64::INFINITY;
        for (index, exit) in ctx.view.state.exits.iter().enumerate() {
            let at = exit.position;
            let gap = distance(pos, at);
            if gap >= nearest {
                continue;
            }
            let in_reach = gap < ctx.view.reaches().of(Reach::Extraction, id) && ctx.line(pos, at);
            if in_reach {
                if !may_start || exit.slots == 0 {
                    continue;
                }
            } else if self.rejected.contains(&at)
                || !ctx.discovered(memory, at)
                || ctx.exit_spent(memory, index)
            {
                continue;
            }
            let goal = Destination::Exit { at, in_reach };
            let path = if !in_reach && self.target == Some(goal) {
                route
            } else {
                &[]
            };
            if can_extract(ctx, id, pos, at, path, None) {
                best = Some(goal);
                nearest = gap;
            } else if !path.is_empty() {
                // A detour can turn an optimistic straight-line estimate lethal.
                // Don't immediately retry the same pad without its route.
                self.reject(at);
            }
        }
        best
    }

    fn safe_ground(&mut self, ctx: &Context<'_>, id: ActorId, pos: Point) -> Option<Point> {
        let wall = ctx.wall();
        let grid = ctx.grid();
        self.horizon = self.horizon.max(3);
        let edge = grid.width - ctx.clearance(id) - 1.0;
        let safe = (wall + SAFE).min(edge);
        let direct = [(wall + SAFE + grid.size).min(edge), pos[1]];
        // The wall moves every tick. A failed point on the same stretch of wall
        // should not become a fresh candidate from a sub-unit shift.
        let try_direct = !self
            .rejected
            .iter()
            .any(|&at| distance(at, direct) < grid.size * 0.25);
        let mut candidates = Vec::new();
        if try_direct {
            candidates.push(direct);
        }
        let nav = ctx.navigation;
        let knowledge = nav.map(|nav| {
            ctx.memory.get(&id).map_or_else(
                || {
                    Knowledge::complete(
                        nav,
                        &ctx.view.state.gates,
                        ctx.view.state.actors[&id].inventory.keys as usize,
                        0,
                    )
                },
                |memory| {
                    Knowledge::contestant(
                        nav,
                        memory,
                        ctx.view.state.actors[&id].inventory.keys as usize,
                    )
                },
            )
        });
        let first = (safe / grid.size - 0.5).ceil().max(0.) as usize;
        let columns = first..(first + self.horizon).min(grid.cols);
        for cell in
            (0..grid.rows).flat_map(|row| columns.clone().map(move |col| row * grid.cols + col))
        {
            // Reading an unseen tile would reveal hidden buildings. Unknown candidates
            // remain public cell centres until the ordinary route planner disproves them.
            if let (Some(nav), Some(knowledge)) = (nav, &knowledge)
                && grid
                    .support(cell, ctx.clearance(id))
                    .all(|c| knowledge.known(c))
                && let Some(tile) = nav
                    .layer(ctx.clearance(id))
                    .and_then(|layer| layer.tile(cell))
            {
                for triangle in 0..tile.triangles.len() / 3 {
                    let at = crate::navigation::triangle_centre(&tile, triangle);
                    if at[0] >= safe {
                        candidates.push(at);
                    }
                }
            } else {
                candidates.push(grid.centre(cell));
            }
        }
        let target = candidates
            .into_iter()
            .filter(|at| at[0] > wall && !self.rejected.contains(at))
            .min_by(|a, b| distance(pos, *a).total_cmp(&distance(pos, *b)));
        if target.is_none() {
            self.horizon = (self.horizon + 3).min(grid.cols);
        }
        target
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{battery, contestant, hunter, place, record};
    use super::*;

    // At tick 100 the wall is at x = 270, moving 3.5 units per tick.
    fn extraction(x: f64, exits: &[Point], hp: f64, started: Option<Tick>) -> Match {
        let id = contestant(0);
        let mut scenario = Scenario::default();
        scenario.bounds([0.0, 0.0], [1300.0, 400.0]);
        scenario.hazard_wall(Wall {
            map_width: 1300.0,
            grace_ticks: 0,
            close_tick: 400,
        });
        for &position in exits {
            scenario.state.exits.push(Extraction { position, slots: 1 });
        }
        let mut actor = record(true);
        actor.vitals.health.current = hp;
        actor.inventory.slots[0] = battery(ItemId(1), 1);
        actor.channel = started.map(|started| Channel {
            target: ChannelTarget::Exit(0),
            cell: ItemId(1),
            started,
        });
        place(&mut scenario, id, [x, 200.0], actor);
        scenario.planner(Planner::new(
            Settings {
                hazard_escape: true,
                roster: vec![RosterBot::new(id, false, true, 0)],
                ..Settings::default()
            },
            0.0,
            None,
        ));
        let mut game = scenario.start(1, 400);
        game.tick = 100;
        game.state.hazard_x = game.hazard_map.wall_at(game.tick);
        game.mirror = Some(game.snapshot());
        game
    }

    #[test]
    fn an_exit_within_reach_is_an_escape_even_when_the_wall_will_overtake_it() {
        let rules = Combat::default();
        let id = contestant(0);
        for gap in [190.0, 100.0] {
            let x = 270.0 + gap;
            let mut game = extraction(x, &[[x, 200.0]], 100.0, None);
            game.step_with_bots(&rules, Some(&rules)).unwrap();
            let actor = &game.state.actors[&id];
            assert_eq!(actor.channel.unwrap().target, ChannelTarget::Exit(0));
            for _ in 0..rules.interactions.channel_ticks {
                game.step_with_bots(&rules, Some(&rules)).unwrap();
            }
            assert_eq!(game.state.actors[&id].presence, Presence::Escaped);
            assert!(game.state.actors[&id].vitals.health.current < 100.0);
        }
    }

    #[test]
    fn a_held_exit_counts_only_remaining_wall_hits_including_the_completion_tick() {
        let rules = Combat::default();
        let id = contestant(0);
        // Hits at ticks 130, 135 and 140. The last one resolves before extraction.
        for hp in [27.0, 28.0] {
            let mut game = extraction(370.0, &[[370.0, 200.0]], hp, Some(80));
            game.step_with_bots(&rules, Some(&rules)).unwrap();
            let trace = game.bots.actors[&id].trace.unwrap();
            if hp == 27.0 {
                assert!(trace.movement[0] > 0.0);
                assert!(game.state.actors[&id].channel.is_none());
            } else {
                assert_eq!(trace.movement, [0.0, 0.0]);
                assert!(!trace.interacting);
                while game.tick < 140 {
                    game.step_with_bots(&rules, Some(&rules)).unwrap();
                }
                assert_eq!(game.state.actors[&id].presence, Presence::Escaped);
                assert_eq!(game.state.actors[&id].vitals.health.current, 1.0);
            }
        }
    }

    #[test]
    fn starting_an_exit_needs_enough_time_and_protection_at_the_runners_position() {
        // The pad is 60 units farther east, but the runner stops here and takes seven hits.
        let rules = Combat::default();
        let id = contestant(0);
        for (limit, shield, expected) in [(161, 0.0, false), (160, 1.0, false), (161, 1.0, true)] {
            let mut game = extraction(370.0, &[[430.0, 200.0]], 63.0, None);
            game.time_limit = limit;
            let actor = game.state.actors.get_mut(&id).unwrap();
            actor.vitals.shield.current = shield;
            actor.inventory.slots.swap(0, 1);
            actor.inventory.slots[0] = battery(ItemId(2), 0);
            let input = collect(&mut game, &rules, 101, &[])[0].input;
            assert_eq!(input.interact, expected);
            assert_eq!(input.target, expected.then_some(Target::Extraction));
            assert_eq!(input.movement == [0.0, 0.0], expected);
        }
    }

    #[test]
    fn a_projector_can_finish_charging_and_crack_while_the_runner_extracts() {
        let mut rules = Combat::default();
        let tool = ToolKind::ShieldProjector;
        rules.items.catalogue.insert(
            tool.definition_id().into(),
            ItemDefinition {
                tier: 3,
                labels: vec!["tool".into()],
                tuning: ItemTuning::Tool {
                    cooldown: None,
                    throwable: None,
                },
            },
        );
        let id = contestant(0);
        // The projector arms at 120, before the first hit at 130. Its 50 HP and
        // one spare charge let the runner survive 63 damage with the exit reserve.
        let mut game = extraction(370.0, &[[370.0, 200.0]], 14.0, None);
        let actor = game.state.actors.get_mut(&id).unwrap();
        actor.inventory.slots[1] = battery(ItemId(2), 1);
        actor.inventory.slots[inventory::TOOL_SLOT] = Some(CarriedItem {
            id: ItemId(3),
            lineage: ItemId(3),
            equipment: Equipment {
                kind: EquipmentKind::Tool {
                    kind: tool,
                    count: 0,
                },
                quality: 1,
            },
        });
        projector::sync(actor, id.kind, game.tick);
        game.mirror = Some(game.snapshot());
        while game.tick < 161 {
            game.step_with_bots(&rules, Some(&rules)).unwrap();
        }
        let actor = &game.state.actors[&id];
        assert_eq!(actor.presence, Presence::Escaped);
        assert_eq!(actor.vitals.health.current, 1.0);
    }

    #[test]
    fn a_charged_runner_heads_for_a_survivable_exit_instead_of_the_clear_strip() {
        let mut game = extraction(370.0, &[[300.0, 200.0], [700.0, 300.0]], 9.0, None);
        let rules = Combat::default();
        let id = contestant(0);
        game.step_with_bots(&rules, Some(&rules)).unwrap();
        let trace = game.bots.actors[&id].trace.unwrap();
        assert_eq!(trace.target, [700.0, 300.0]);
        while !game.finished {
            game.step_with_bots(&rules, Some(&rules)).unwrap();
        }
        assert_eq!(game.state.actors[&id].presence, Presence::Escaped);
    }

    #[test]
    fn escape_uses_discovered_exits_and_only_learns_of_a_spent_slot_by_sight() {
        let exits = [[740.0, 200.0], [1000.0, 200.0], [1200.0, 200.0]];
        let mut game = extraction(370.0, &exits, 100.0, None);
        let id = contestant(0);
        let rules = Combat::default();
        let empty = [0; 5];
        game.sampler = Some(discovery::Sampler::new(
            crate::discovery::DiscoveryMap::new(
                &[7.0, 3.0, 192.0, 1200.0, 800.0, 4000.0],
                &[1; 21],
                &[],
                &[],
                &[],
                &[],
            ),
            SightIndex::new(&[], &empty, &[], &[0], &empty),
            GateSet::new(&[], &[0], &[], &empty),
        ));
        let grid = Grid::discovery(1300.0, 400.0, rules.discovery_cell_size);
        let memory = game.memory.entry(id).or_default();
        for &at in &exits[1..] {
            memory.discovered.insert(grid.cell_at(at).unwrap() as u32);
        }
        game.state.exits[1].slots = 0;
        collect(&mut game, &rules, 101, &[]);
        assert_eq!(game.bots.actors[&id].trace.unwrap().target, exits[1]);
        game.memory.get_mut(&id).unwrap().exits.insert(1, true);
        collect(&mut game, &rules, 101, &[]);
        assert_eq!(game.bots.actors[&id].trace.unwrap().target, exits[2]);
    }

    fn escape_route(id: ActorId) {
        let nav = RuntimeNavigation::for_cells(6, 3, 2, |col, row| {
            (col == 1).then_some(if row == 1 { 1 } else { 0 })
        });
        let mut scenario = Scenario::default();
        scenario.endless();
        scenario.bounds([0.0, 0.0], [1152.0, 576.0]);
        scenario.hazard_wall(Wall {
            map_width: 1152.0,
            grace_ticks: 0,
            close_tick: 2504,
        });
        scenario.static_box(0, [218.0, 0.0, 140.0, 166.0], false);
        scenario.static_box(1, [218.0, 410.0, 140.0, 166.0], false);
        for (slot, position, locked) in [(0, [288.0, 96.0], true), (1, [288.0, 192.0], false)] {
            scenario.state.gates.insert(
                GateId(slot),
                Gate {
                    building: None,
                    open: false,
                    locked,
                    door: true,
                    position,
                },
            );
        }
        scenario.gate_box_body(GateId(1), [282.0, 166.0, 12.0, 52.0]);
        scenario.know(
            id,
            0..18,
            [
                (
                    GateId(0),
                    DoorMemory {
                        open: false,
                        locked: true,
                    },
                ),
                (
                    GateId(1),
                    DoorMemory {
                        open: false,
                        locked: false,
                    },
                ),
            ],
        );
        let mut actor = record(true);
        actor.vitals.health = Pool::new(10_000.0, 10_000.0);
        place(&mut scenario, id, [96.0, 96.0], actor);
        let mut game = scenario.start(1, 1000);
        // Begin at a mid-match checkpoint, after the advancing wall has passed the bot.
        game.tick = 560;
        game.state.hazard_x = Some(200.0);
        game.mirror = Some(game.snapshot());
        game.bots = Planner::new(
            Settings {
                hazard_escape: true,
                roster: vec![RosterBot::new(id, false, true, 0)],
                ..Settings::default()
            },
            0.0,
            None,
        );
        game.bots.map.navigation = Some(nav);
        let rules = Combat::default();
        let mut detoured = false;
        for _ in 0..250 {
            let wall = game.state.hazard_x.unwrap();
            let tick = game.tick + 1;
            let commands = collect(&mut game, &rules, tick, &[]);
            if game.tick == 560 {
                let trace = game.bots.actors[&id].trace.as_ref().unwrap();
                eprintln!(
                    "escape role={:?} goal={} target={:?} route={:?}",
                    id.kind,
                    trace.goal_kind as u8,
                    trace.target,
                    game.bots.route(id)
                );
                assert_eq!(trace.goal_kind as u8, GoalKind::HazardEscape as u8);
                assert!(game.bots.route(id).iter().any(|p| p[1] >= 192.0));
            }
            for command in commands {
                assert!(game.submit(command.tick, Inbound::Command(command)));
            }
            game.step(&rules).unwrap();
            let pos = game.bodies.position(BodyId::Actor(id)).unwrap();
            detoured |= pos[1] >= 180.0;
            if pos[0] > wall + SAFE {
                eprintln!(
                    "escaped role={:?} tick={} pos={:?} wall={wall}",
                    id.kind, game.tick, pos
                );
                assert!(detoured);
                assert!(
                    game.state.gates[&GateId(1)].open,
                    "opens the gate on its escape route"
                );
                return;
            }
        }
        panic!(
            "role {:?} failed to escape, pos={:?}, route={:?}",
            id.kind,
            game.bodies.position(BodyId::Actor(id)),
            game.bots.route(id)
        );
    }

    #[test]
    fn contestant_escapes_advancing_hazard_around_building_through_gate() {
        escape_route(contestant(0));
    }

    #[test]
    fn gladiator_escapes_advancing_hazard_around_building_through_gate() {
        escape_route(hunter(0));
    }
}
