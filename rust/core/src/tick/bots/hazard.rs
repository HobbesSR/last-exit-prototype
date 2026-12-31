//! Escape targets use public bounds and the same knowledge-gated routes as ordinary goals (18, 22.6.2).
use super::*;

const DANGER: f64 = 200.0;
const SAFE: f64 = 400.0;

#[derive(Default)]
pub(super) struct Escape {
    active: bool,
    pub(super) target: Option<Point>,
    rejected: Vec<Point>,
    retry_at: Tick,
    horizon: usize,
}

impl Escape {
    pub fn reject(&mut self, target: Point) {
        self.rejected.push(target);
        self.target = None;
    }

    pub fn target(&mut self, ctx: &Context<'_>, id: ActorId, pos: Point) -> Option<Point> {
        let wall = ctx.wall();
        self.active = ctx.settings.hazard_escape
            && wall.is_finite()
            && pos[0] <= wall + if self.active { SAFE } else { DANGER };
        if !self.active {
            self.target = None;
            self.rejected.clear();
            self.horizon = 3;
            return None;
        }
        if self
            .target
            .is_some_and(|at| at[0] > wall + DANGER && distance(pos, at) > 12.0)
        {
            return self.target;
        }
        if ctx.view.tick >= self.retry_at {
            self.rejected.clear();
            self.retry_at = ctx.view.tick + 100;
        }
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
        self.target = candidates
            .into_iter()
            .filter(|at| at[0] > wall && !self.rejected.contains(at))
            .min_by(|a, b| distance(pos, *a).total_cmp(&distance(pos, *b)));
        if self.target.is_none() {
            self.horizon = (self.horizon + 3).min(grid.cols);
        }
        // With no safe endpoint yet, keep emergency ownership and wait for a retry.
        Some(self.target.unwrap_or(pos))
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{contestant, hunter, place, record};
    use super::*;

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
