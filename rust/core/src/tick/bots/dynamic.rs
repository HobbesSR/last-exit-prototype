//! Local, visibility-limited avoidance around actors and pushable props.
use super::Context;
use crate::math::distance;
use crate::swept::{Shape, segment_shape_distance};
use crate::tick::{ActorId, ActorKind, BodyId, Point, Presence, StationKind, Tick};

pub(super) const RANGE: f64 = 192.0;
const MARGIN: f64 = 2.0;
const CORNER_LIMIT: usize = 8;
const EDGES_PER_BOT: usize = 192;
const EDGES_PER_TICK: usize = 1536;
const PASS_TRIGGER_TICKS: u32 = 2;
const PASS_TIMEOUT: Tick = 40;
const CHOKE_YIELD_AFTER: u32 = 12;
const CHOKE_FALLBACK_AFTER: u32 = 60;
const YIELD_TIMEOUT: Tick = 90;
const HISTORY_LIMIT: usize = 24;
const HISTORY_STEP: f64 = 16.0;

pub(super) fn origin(shape: &Shape) -> Point {
    match shape {
        Shape::Circle { x, y, .. } | Shape::Rect { x, y, .. } | Shape::Polygon { x, y, .. } => {
            [*x, *y]
        }
    }
}
fn shape_radius(shape: &Shape) -> f64 {
    match shape {
        Shape::Circle { r, .. } => *r,
        _ => {
            let [_, _, w, h] = shape.bounds();
            w.max(h) * 0.5
        }
    }
}
struct Body {
    shape: Shape,
    actor_id: Option<ActorId>,
    channeling: bool,
}
impl Body {
    fn is_actor(&self) -> bool {
        self.actor_id.is_some()
    }
}
struct Saved {
    goal: Point,
    last: Point,
    route: Vec<Point>,
    generation: u64,
}
struct CommittedPass {
    blocker: ActorId,
    side: f64,
    started_at: Tick,
    progress_at_start: f64,
    lat_at_start: f64,
    route_generation: u64,
    goal: Point,
}
struct YieldState {
    blocker: ActorId,
    crossing: Point,
    dir: Point,
    retreat: Point,
    pullout: Option<Point>,
    started_at: Tick,
    reached_retreat: bool,
    waiting: bool,
}
#[derive(Default)]
pub(super) struct Detour {
    saved: Option<Saved>,
    pass: Option<CommittedPass>,
    yield_state: Option<YieldState>,
    history: Vec<Point>,
    last_pos: Option<Point>,
    blocked_ticks: u32,
}

fn body_clears_segment(body: &Body, a: Point, b: Point, radius: f64) -> bool {
    let left = a[0].min(b[0]) - radius - MARGIN;
    let right = a[0].max(b[0]) + radius + MARGIN;
    let top = a[1].min(b[1]) - radius - MARGIN;
    let bottom = a[1].max(b[1]) + radius + MARGIN;
    let [x, y, w, h] = body.shape.bounds();
    if x > right || y > bottom || x + w < left || y + h < top {
        return true;
    }
    let gap = segment_shape_distance(a, b, &body.shape);
    if gap >= radius + MARGIN {
        return true;
    }
    let start = segment_shape_distance(a, a, &body.shape);
    start > 0.0
        && start < radius + MARGIN
        && gap >= start - 0.001
        && segment_shape_distance(b, b, &body.shape) > start + 0.001
}
fn clear_bodies(bodies: &[Body], a: Point, b: Point, radius: f64, actors_only: bool) -> bool {
    bodies
        .iter()
        .all(|body| (actors_only && !body.is_actor()) || body_clears_segment(body, a, b, radius))
}

/// Neighbouring actors' individual passing points often lie inside one another.
/// Find the outside corners of the group in the direction of travel, so even
/// the back row can contribute a waypoint without expanding the local graph.
fn crowd_flanks(
    ctx: &Context<'_>,
    bodies: &[Body],
    blocker: &Body,
    waypoint: &Waypoint,
    dir: Point,
    radius: f64,
    stalled: bool,
) -> Option<[[Point; 2]; 2]> {
    if bodies.len() < 3 || (!stalled && bodies.len() <= CORNER_LIMIT) {
        return None;
    }
    let pos = waypoint.pos;
    let project = |body: &Body| {
        let [x, y] = origin(&body.shape);
        let (dx, dy) = (x - pos[0], y - pos[1]);
        let along = dx * dir[0] + dy * dir[1];
        let across = dy * dir[0] - dx * dir[1];
        let clearance = radius + MARGIN + shape_radius(&body.shape);
        [
            along - clearance,
            along + clearance,
            across - clearance,
            across + clearance,
        ]
    };
    let settled = |b: &Body| {
        stalled
            || b.actor_id
                .and_then(|id| ctx.bodies.velocity(BodyId::Actor(id)))
                .is_some_and(|[vx, vy]| vx * vx + vy * vy < 30.0 * 30.0)
    };
    if !settled(blocker) {
        return None;
    }
    let [mut front, mut back, mut left, mut right] = project(blocker);
    let mut nearby: Vec<_> = bodies
        .iter()
        .filter(|b| b.is_actor() && b.actor_id != blocker.actor_id && settled(b))
        .map(project)
        .collect();
    let count = nearby.len();
    loop {
        let before = nearby.len();
        nearby.retain(|&[a, b, l, r]| {
            if b < 0.0 || a > back || b < front || l > right || r < left {
                return true;
            }
            front = front.min(a);
            back = back.max(b);
            left = left.min(l);
            right = right.max(r);
            false
        });
        if nearby.len() == before {
            break;
        }
    }
    // Never run past an occupied objective, in particular a charging queue.
    const PAD: f64 = 6.0;
    let size = 1 + count - nearby.len();
    if size < 3
        || (!stalled && size <= CORNER_LIMIT)
        || distance(pos, waypoint.destination) <= back + PAD
    {
        return None;
    }
    let flank = |side: f64| {
        [(front - PAD).max(0.0), back + PAD].map(|along| {
            [
                pos[0] + dir[0] * along - dir[1] * side,
                pos[1] + dir[1] * along + dir[0] * side,
            ]
        })
    };
    // Take the nearer flank, breaking ties to travel-relative right.
    let mut sides = [right + PAD, left - PAD];
    if sides[1].abs() < sides[0].abs() {
        sides.swap(0, 1);
    }
    Some(sides.map(flank))
}

fn should_yield(ctx: &Context<'_>, id: ActorId, blocker: ActorId) -> bool {
    let rank = |actor: ActorId| {
        ctx.lexical
            .iter()
            .position(|&a| a == actor)
            .unwrap_or(usize::MAX)
    };
    rank(id) > rank(blocker)
}
fn is_stationary_queue(ctx: &Context<'_>, blocker: &Body, destination: Point) -> bool {
    if blocker.channeling {
        return true;
    }
    let Some(blocker_id) = blocker.actor_id else {
        return false;
    };
    if blocker_id.kind != ActorKind::Contestant {
        return false;
    }
    let at_station = ctx
        .view
        .state
        .stations
        .values()
        .any(|s| s.kind == StationKind::Charging && distance(destination, s.position) < 55.0)
        || ctx
            .view
            .state
            .exits
            .iter()
            .any(|e| e.slots > 0 && distance(destination, e.position) < 55.0);
    at_station && distance(origin(&blocker.shape), destination) < 55.0
}
pub(super) fn known_segment(
    ctx: &Context<'_>,
    id: ActorId,
    a: Point,
    b: Point,
    radius: f64,
) -> bool {
    if id.kind == ActorKind::Gladiator {
        return true;
    }
    let Some(memory) = ctx.memory.get(&id) else {
        return true;
    };
    let crate::navigation::Grid {
        size, cols, rows, ..
    } = ctx.grid();
    let left = (((a[0].min(b[0]) - radius) / size).floor() as isize - 1).max(0);
    let right = (((a[0].max(b[0]) + radius) / size).floor() as isize + 1).min(cols as isize - 1);
    let top = (((a[1].min(b[1]) - radius) / size).floor() as isize - 1).max(0);
    let bottom = (((a[1].max(b[1]) + radius) / size).floor() as isize + 1).min(rows as isize - 1);
    for y in top..=bottom {
        for x in left..=right {
            if !memory
                .surveyed
                .contains(&((y as usize * cols + x as usize) as u32))
            {
                return false;
            }
        }
    }
    true
}
pub(super) struct Waypoint {
    pub(super) pos: Point,
    pub(super) destination: Point,
    pub(super) route_generation: u64,
}

pub(super) struct Outcome {
    pub(super) point: Point,
    /// When a choke yield cannot find or keep a clear retreat, the blocker's position and avoidance
    /// radius so the route owner can seek an alternate surveyed route around the choke.
    pub(super) blocked_retreat: Option<(Point, f64)>,
}

enum YieldStep {
    Active(Point),
    Deferred(Point),
    Released,
    Obstructed(Point, f64),
}

enum ChokeAttempt {
    Started(Point),
    Deferred,
    Blocked,
}

impl Detour {
    pub(super) fn waypoint(
        &mut self,
        ctx: &Context<'_>,
        id: ActorId,
        idx: usize,
        waypoint: Waypoint,
        edges: &mut usize,
    ) -> Outcome {
        let Waypoint {
            pos,
            destination,
            route_generation,
        } = waypoint;
        let mut bodies = Vec::new();
        for &other in ctx.lexical {
            let Some(actor) = ctx.view.state.actors.get(&other) else {
                continue;
            };
            if other == id || actor.presence != Presence::Active {
                continue;
            }
            let Some(at) = ctx.point(other) else {
                continue;
            };
            if distance(pos, at) <= RANGE && ctx.visible(id, other) {
                bodies.push(Body {
                    shape: Shape::Circle {
                        x: at[0],
                        y: at[1],
                        r: ctx.radius(other),
                    },
                    actor_id: Some(other),
                    channeling: actor.channel.is_some(),
                });
            }
        }
        for shape in ctx.bodies.solid_props.iter() {
            let at = origin(shape);
            if distance(pos, at) <= RANGE && ctx.visible_point(pos, at) {
                bodies.push(Body {
                    shape: shape.clone(),
                    actor_id: None,
                    channeling: false,
                });
            }
        }
        if let Some(memory) = ctx.memory.get(&id) {
            for (&id, case) in &memory.containers {
                if distance(pos, case.at) <= RANGE
                    && ctx.visible_point(pos, case.at)
                    && let Some(shape) = ctx.actor_bodies.container_shape(id, case.at, case.angle)
                {
                    bodies.push(Body {
                        shape,
                        actor_id: None,
                        channeling: false,
                    });
                }
            }
        }
        let radius = ctx.radius(id);
        let moved = self
            .last_pos
            .map_or(f64::INFINITY, |prev| distance(prev, pos));
        if moved >= 64.0 && self.last_pos.is_some() {
            self.history.clear();
            self.pass = None;
            self.yield_state = None;
            self.blocked_ticks = 0;
        }
        self.last_pos = Some(pos);
        if self.yield_state.is_none()
            && self
                .history
                .last()
                .is_none_or(|&last| distance(last, pos) >= HISTORY_STEP)
        {
            self.history.push(pos);
            if self.history.len() > HISTORY_LIMIT {
                self.history.remove(0);
            }
        }
        let length = distance(pos, destination);
        if length < 1e-6 {
            self.saved = None;
            self.pass = None;
            self.yield_state = None;
            self.blocked_ticks = 0;
            return Outcome {
                point: destination,
                blocked_retreat: None,
            };
        }
        let dir = [
            (destination[0] - pos[0]) / length,
            (destination[1] - pos[1]) / length,
        ];
        let scale = if length > RANGE + 64.0 {
            (RANGE + 64.0) / length
        } else {
            1.0
        };
        let goal = [
            pos[0] + (destination[0] - pos[0]) * scale,
            pos[1] + (destination[1] - pos[1]) * scale,
        ];
        let advance = || {
            if clear_bodies(&bodies, pos, goal, radius, true) {
                return destination;
            }
            let (mut low, mut high) = (0.0, 1.0);
            for _ in 0..14 {
                let t = (low + high) / 2.0;
                let point = [
                    pos[0] + (goal[0] - pos[0]) * t,
                    pos[1] + (goal[1] - pos[1]) * t,
                ];
                if clear_bodies(&bodies, pos, point, radius, true) {
                    low = t;
                } else {
                    high = t;
                }
            }
            [
                pos[0] + (goal[0] - pos[0]) * low,
                pos[1] + (goal[1] - pos[1]) * low,
            ]
        };
        let clear = |a, b| {
            clear_bodies(&bodies, a, b, radius, false)
                && known_segment(ctx, id, a, b, radius)
                && ctx.swept_clear(Some(id), a, b, radius)
        };
        let mut used = 0;
        let check_edge =
            |a: Point, b: Point, used: &mut usize, edges: &mut usize| -> Option<bool> {
                if *used >= EDGES_PER_BOT || *edges >= EDGES_PER_TICK {
                    return None;
                }
                *used += 1;
                *edges += 1;
                Some(clear(a, b))
            };

        // 1. Continue an active choke yield BEFORE the direct-leg early return so stepping into a
        // pullout alcove (where the ray from the pullout clears the blocker) does not discard the
        // wait before the blocker clears the crossing.
        match self.step_choke_yield(
            ctx.view.tick,
            pos,
            goal,
            radius,
            &bodies,
            &check_edge,
            &mut used,
            edges,
        ) {
            YieldStep::Active(target) | YieldStep::Deferred(target) => {
                return Outcome {
                    point: target,
                    blocked_retreat: None,
                };
            }
            YieldStep::Obstructed(at, avoid_r) => {
                return Outcome {
                    point: advance(),
                    blocked_retreat: Some((at, avoid_r)),
                };
            }
            YieldStep::Released => {}
        }

        if clear_bodies(&bodies, pos, goal, radius, false) {
            self.saved = None;
            self.pass = None;
            self.blocked_ticks = 0;
            return Outcome {
                point: destination,
                blocked_retreat: None,
            };
        }
        let blocker = bodies
            .iter()
            .filter(|b| b.is_actor() && !body_clears_segment(b, pos, goal, radius))
            .min_by(|a, b| {
                distance(pos, origin(&a.shape)).total_cmp(&distance(pos, origin(&b.shape)))
            });
        if blocker.is_some() {
            if moved < 1.5 {
                self.blocked_ticks = self.blocked_ticks.saturating_add(1);
            } else if self.pass.is_none() && self.yield_state.is_none() && moved >= 3.0 {
                self.blocked_ticks = 0;
            }
        } else {
            self.blocked_ticks = 0;
        }

        // 2. Continue an active committed open-space pass across off-cadence ticks while clear.
        if let Some(target) = self.step_committed_pass(
            ctx.view.tick,
            pos,
            destination,
            dir,
            radius,
            route_generation,
            &bodies,
            &check_edge,
            &mut used,
            edges,
        ) {
            return Outcome {
                point: target,
                blocked_retreat: None,
            };
        }

        // 3. Keep a selected route until the way straight ahead opens or a leg fills.
        if let Some(old) = &mut self.saved
            && (old.generation == route_generation
                || ctx.settings.avoidance && old.goal == destination)
            && distance(old.last, pos) < 64.0
            && distance(old.goal, destination) < 24.0
        {
            while old.route.first().is_some_and(|&p| distance(pos, p) < 3.0) {
                old.route.remove(0);
            }
            if let Some(&next) = old.route.first()
                && clear(pos, next)
            {
                old.last = pos;
                return Outcome {
                    point: next,
                    blocked_retreat: None,
                };
            }
        }
        self.saved = None;
        let mut budget_exhausted = false;
        if (ctx.view.tick as usize + idx).is_multiple_of(4) {
            // A group too large for the corner sample needs a wide pass before
            // contact. For smaller groups, give the lane time to clear first.
            if ctx.settings.avoidance
                && id.kind == ActorKind::Contestant
                && moved.is_finite()
                && let Some(blocker) = blocker
                && let Some(flanks) = crowd_flanks(
                    ctx,
                    &bodies,
                    blocker,
                    &waypoint,
                    dir,
                    radius,
                    self.blocked_ticks >= PASS_TRIGGER_TICKS,
                )
            {
                for [entry, exit] in flanks {
                    if distance(pos, exit) > RANGE + 64.0
                        || check_edge(pos, entry, &mut used, edges) != Some(true)
                        || check_edge(entry, exit, &mut used, edges) != Some(true)
                    {
                        continue;
                    }
                    self.saved = Some(Saved {
                        goal: destination,
                        last: pos,
                        route: vec![entry, exit],
                        generation: route_generation,
                    });
                    return Outcome {
                        point: entry,
                        blocked_retreat: None,
                    };
                }
            }
            let mut nodes = vec![pos, goal];
            let mut nearest: Vec<_> = bodies.iter().collect();
            nearest.sort_by(|a, b| {
                distance(pos, origin(&a.shape)).total_cmp(&distance(pos, origin(&b.shape)))
            });
            for body in nearest.into_iter().take(CORNER_LIMIT) {
                let [x, y, w, h] = body.shape.bounds();
                let pad = radius + MARGIN + 1.0;
                for px in [x - pad, x + w + pad] {
                    for py in [y - pad, y + h + pad] {
                        let point = [px, py];
                        if distance(pos, point) <= RANGE + 64.0 {
                            nodes.push(point);
                        }
                    }
                }
            }
            let mut costs = vec![f64::INFINITY; nodes.len()];
            let mut parents = vec![0; nodes.len()];
            let mut closed = vec![false; nodes.len()];
            costs[0] = 0.0;
            'search: loop {
                let mut at = None;
                for i in 0..nodes.len() {
                    if !closed[i] && costs[i].is_finite() && at.is_none_or(|j| costs[i] < costs[j])
                    {
                        at = Some(i);
                    }
                }
                let Some(at) = at else {
                    break;
                };
                if at == 1 {
                    let mut route = Vec::new();
                    let mut i = 1;
                    while i != 0 {
                        route.push(nodes[i]);
                        i = parents[i];
                    }
                    route.reverse();
                    let next = route[0];
                    self.saved = Some(Saved {
                        goal: destination,
                        last: pos,
                        route,
                        generation: route_generation,
                    });
                    return Outcome {
                        point: next,
                        blocked_retreat: None,
                    };
                }
                closed[at] = true;
                for i in 1..nodes.len() {
                    let candidate = costs[at] + distance(nodes[at], nodes[i]);
                    if closed[i] || candidate >= costs[i] {
                        continue;
                    }
                    let Some(ok) = check_edge(nodes[at], nodes[i], &mut used, edges) else {
                        budget_exhausted = true;
                        break 'search;
                    };
                    if ok {
                        costs[i] = candidate;
                        parents[i] = at;
                    }
                }
            }
        }

        // 4. Failure path: once impeded by an actor, try committed open-space pass, then choke yield.
        if !budget_exhausted
            && self.blocked_ticks >= PASS_TRIGGER_TICKS
            && let Some(blocker) = blocker
            && let Some(blocker_id) = blocker.actor_id
        {
            if let Some(target) = self.try_committed_pass(
                ctx.view.tick,
                pos,
                destination,
                dir,
                radius,
                route_generation,
                blocker,
                blocker_id,
                &check_edge,
                &mut used,
                edges,
            ) {
                return Outcome {
                    point: target,
                    blocked_retreat: None,
                };
            }
            if !is_stationary_queue(ctx, blocker, destination)
                && ((should_yield(ctx, id, blocker_id) && self.blocked_ticks >= CHOKE_YIELD_AFTER)
                    || self.blocked_ticks >= CHOKE_FALLBACK_AFTER)
            {
                match self.try_choke_yield(
                    ctx.view.tick,
                    pos,
                    dir,
                    radius,
                    blocker,
                    blocker_id,
                    &check_edge,
                    &mut used,
                    edges,
                ) {
                    ChokeAttempt::Started(target) => {
                        return Outcome {
                            point: target,
                            blocked_retreat: None,
                        };
                    }
                    ChokeAttempt::Deferred => {
                        return Outcome {
                            point: advance(),
                            blocked_retreat: None,
                        };
                    }
                    ChokeAttempt::Blocked => {
                        let avoid_r = radius + shape_radius(&blocker.shape) + 16.0;
                        return Outcome {
                            point: advance(),
                            blocked_retreat: Some((origin(&blocker.shape), avoid_r)),
                        };
                    }
                }
            }
        }

        Outcome {
            point: advance(),
            blocked_retreat: None,
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn step_committed_pass(
        &mut self,
        tick: Tick,
        pos: Point,
        destination: Point,
        dir: Point,
        radius: f64,
        route_generation: u64,
        bodies: &[Body],
        check_edge: &impl Fn(Point, Point, &mut usize, &mut usize) -> Option<bool>,
        used: &mut usize,
        edges: &mut usize,
    ) -> Option<Point> {
        let pass = self.pass.as_ref()?;
        if tick.saturating_sub(pass.started_at) >= PASS_TIMEOUT
            || (pass.route_generation != route_generation
                && distance(pass.goal, destination) >= 48.0)
        {
            self.pass = None;
            return None;
        }
        let Some(blocker) = bodies.iter().find(|b| b.actor_id == Some(pass.blocker)) else {
            self.pass = None;
            return None;
        };
        let blocker_pos = origin(&blocker.shape);
        let blocker_r = shape_radius(&blocker.shape);
        let along = (blocker_pos[0] - pos[0]) * dir[0] + (blocker_pos[1] - pos[1]) * dir[1];
        if along < -(radius + blocker_r) * 0.5
            || (along <= 0.0
                && distance(pos, destination) + (radius + blocker_r) < pass.progress_at_start)
        {
            self.pass = None;
            return None;
        }
        let lat_dist = radius + blocker_r + MARGIN + 4.0;
        let perp = [-dir[1] * pass.side, dir[0] * pass.side];
        let cur_lat = (pos[0] - blocker_pos[0]) * perp[0] + (pos[1] - blocker_pos[1]) * perp[1];
        // Hold the committed side while making lateral progress; only release early if both
        // actors are sliding in parallel without gaining lateral separation.
        if tick.saturating_sub(pass.started_at) >= 8 && cur_lat < pass.lat_at_start + 4.0 {
            self.pass = None;
            return None;
        }
        let past = [
            blocker_pos[0] + perp[0] * lat_dist + dir[0] * (radius + blocker_r + MARGIN + 8.0),
            blocker_pos[1] + perp[1] * lat_dist + dir[1] * (radius + blocker_r + MARGIN + 8.0),
        ];
        if cur_lat >= lat_dist - 4.0 {
            if check_edge(pos, past, used, edges) == Some(true) {
                return Some(past);
            }
            self.pass = None;
            return None;
        }
        let alongside = [
            blocker_pos[0] + perp[0] * lat_dist,
            blocker_pos[1] + perp[1] * lat_dist,
        ];
        if distance(pos, alongside) >= 4.0 && check_edge(pos, alongside, used, edges) == Some(true)
        {
            return Some(alongside);
        }
        let step_len = (lat_dist - cur_lat).max(16.0);
        let sidestep = [pos[0] + perp[0] * step_len, pos[1] + perp[1] * step_len];
        if check_edge(pos, sidestep, used, edges) == Some(true) {
            return Some(sidestep);
        }
        // When close to the blocker and `dir` is slanted toward it, step perpendicular to the
        // blocker vector itself so the segment never approaches the blocker.
        let to_blocker = distance(pos, blocker_pos);
        if to_blocker > 1e-6 {
            let axis = [
                (blocker_pos[0] - pos[0]) / to_blocker,
                (blocker_pos[1] - pos[1]) / to_blocker,
            ];
            let safe_perp = [-axis[1] * pass.side, axis[0] * pass.side];
            let safe_step = [
                pos[0] + safe_perp[0] * step_len,
                pos[1] + safe_perp[1] * step_len,
            ];
            if check_edge(pos, safe_step, used, edges) == Some(true) {
                return Some(safe_step);
            }
        }
        self.pass = None;
        None
    }

    #[allow(clippy::too_many_arguments)]
    fn try_committed_pass(
        &mut self,
        tick: Tick,
        pos: Point,
        destination: Point,
        dir: Point,
        radius: f64,
        route_generation: u64,
        blocker: &Body,
        blocker_id: ActorId,
        check_edge: &impl Fn(Point, Point, &mut usize, &mut usize) -> Option<bool>,
        used: &mut usize,
        edges: &mut usize,
    ) -> Option<Point> {
        let blocker_pos = origin(&blocker.shape);
        let blocker_r = shape_radius(&blocker.shape);
        let lat_dist = radius + blocker_r + MARGIN + 4.0;
        // Prefer travel-relative right (+1.0) so opposing bots share a passing lane.
        for side in [1.0, -1.0] {
            let perp = [-dir[1] * side, dir[0] * side];
            let past = [
                blocker_pos[0] + perp[0] * lat_dist + dir[0] * (radius + blocker_r + MARGIN + 8.0),
                blocker_pos[1] + perp[1] * lat_dist + dir[1] * (radius + blocker_r + MARGIN + 8.0),
            ];
            let alongside = [
                blocker_pos[0] + perp[0] * lat_dist,
                blocker_pos[1] + perp[1] * lat_dist,
            ];
            let cur_lat = (pos[0] - blocker_pos[0]) * perp[0] + (pos[1] - blocker_pos[1]) * perp[1];
            let step_len = (lat_dist - cur_lat).max(16.0);
            let sidestep = [pos[0] + perp[0] * step_len, pos[1] + perp[1] * step_len];
            for cand in [alongside, sidestep] {
                if distance(pos, cand) < 4.0 {
                    continue;
                }
                let first_ok = check_edge(pos, cand, used, edges)?;
                if !first_ok {
                    continue;
                }
                let cont_ok = check_edge(cand, past, used, edges)?;
                if cont_ok {
                    self.pass = Some(CommittedPass {
                        blocker: blocker_id,
                        side,
                        started_at: tick,
                        progress_at_start: distance(pos, destination),
                        lat_at_start: cur_lat,
                        route_generation,
                        goal: destination,
                    });
                    return Some(cand);
                }
            }
        }
        None
    }

    #[allow(clippy::too_many_arguments)]
    fn step_choke_yield(
        &mut self,
        tick: Tick,
        pos: Point,
        goal: Point,
        radius: f64,
        bodies: &[Body],
        check_edge: &impl Fn(Point, Point, &mut usize, &mut usize) -> Option<bool>,
        used: &mut usize,
        edges: &mut usize,
    ) -> YieldStep {
        let Some(ys) = self.yield_state.as_mut() else {
            return YieldStep::Released;
        };
        if tick.saturating_sub(ys.started_at) >= YIELD_TIMEOUT {
            self.yield_state = None;
            return YieldStep::Released;
        }
        let Some(blocker) = bodies.iter().find(|b| b.actor_id == Some(ys.blocker)) else {
            self.yield_state = None;
            return YieldStep::Released;
        };
        let blocker_pos = origin(&blocker.shape);
        let blocker_r = shape_radius(&blocker.shape);
        let avoid_r = radius + blocker_r + 16.0;
        let passed_retreat = (blocker_pos[0] - ys.retreat[0]) * ys.dir[0]
            + (blocker_pos[1] - ys.retreat[1]) * ys.dir[1]
            < -(radius + blocker_r) * 0.5;
        let passed_crossing = (blocker_pos[0] - ys.crossing[0]) * ys.dir[0]
            + (blocker_pos[1] - ys.crossing[1]) * ys.dir[1]
            < -(radius + blocker_r) * 0.5;
        // Release once the blocker has passed our retreat point, or while waiting at the pullout
        // once the crossing itself is observed clear of the blocker.
        if passed_retreat
            || (ys.waiting
                && (passed_crossing || clear_bodies(bodies, ys.crossing, goal, radius, true)))
        {
            self.yield_state = None;
            return YieldStep::Released;
        }
        if ys.waiting {
            return YieldStep::Active(pos);
        }
        if !ys.reached_retreat && distance(pos, ys.retreat) < 6.0 {
            ys.reached_retreat = true;
        }
        if ys.reached_retreat {
            if let Some(pullout) = ys.pullout {
                if distance(pos, pullout) < 6.0 {
                    ys.waiting = true;
                    return YieldStep::Active(pos);
                }
                match check_edge(pos, pullout, used, edges) {
                    Some(true) => return YieldStep::Active(pullout),
                    None => return YieldStep::Deferred(pos),
                    Some(false) => {
                        self.yield_state = None;
                        return YieldStep::Obstructed(blocker_pos, avoid_r);
                    }
                }
            }
            // Reached an intermediate retreat point without a pullout; drop and re-evaluate further back.
            self.yield_state = None;
            return YieldStep::Released;
        }
        match check_edge(pos, ys.retreat, used, edges) {
            Some(true) => YieldStep::Active(ys.retreat),
            None => YieldStep::Deferred(pos),
            Some(false) => {
                self.yield_state = None;
                YieldStep::Obstructed(blocker_pos, avoid_r)
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn try_choke_yield(
        &mut self,
        tick: Tick,
        pos: Point,
        dir: Point,
        radius: f64,
        blocker: &Body,
        blocker_id: ActorId,
        check_edge: &impl Fn(Point, Point, &mut usize, &mut usize) -> Option<bool>,
        used: &mut usize,
        edges: &mut usize,
    ) -> ChokeAttempt {
        let blocker_r = shape_radius(&blocker.shape);
        let pullout_dist = radius + blocker_r + MARGIN + 4.0;
        let mut fallback_retreat = None;
        for &h in self.history.iter().rev() {
            let d = distance(pos, h);
            if d < 12.0 || d > RANGE {
                continue;
            }
            let Some(clear_to_h) = check_edge(pos, h, used, edges) else {
                return ChokeAttempt::Deferred;
            };
            if !clear_to_h {
                continue;
            }
            if fallback_retreat.is_none() && d >= 20.0 {
                fallback_retreat = Some(h);
            }
            for side in [1.0, -1.0] {
                let perp = [-dir[1] * side, dir[0] * side];
                let pullout = [h[0] + perp[0] * pullout_dist, h[1] + perp[1] * pullout_dist];
                let Some(pullout_ok) = check_edge(h, pullout, used, edges) else {
                    return ChokeAttempt::Deferred;
                };
                if pullout_ok {
                    self.yield_state = Some(YieldState {
                        blocker: blocker_id,
                        crossing: pos,
                        dir,
                        retreat: h,
                        pullout: Some(pullout),
                        started_at: tick,
                        reached_retreat: false,
                        waiting: false,
                    });
                    return ChokeAttempt::Started(h);
                }
            }
        }
        if let Some(retreat) = fallback_retreat {
            self.yield_state = Some(YieldState {
                blocker: blocker_id,
                crossing: pos,
                dir,
                retreat,
                pullout: None,
                started_at: tick,
                reached_retreat: false,
                waiting: false,
            });
            return ChokeAttempt::Started(retreat);
        }
        ChokeAttempt::Blocked
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{contestant, standing, standing_in, standing_on};
    use super::*;
    use crate::navigation::Grid;
    use crate::sight::{GateSet, SightIndex, tests::grid_of};
    use crate::tick::{DoorMemory, Gate, GateId, Memory};
    use std::collections::{BTreeMap, BTreeSet};
    use std::sync::Arc;

    // A contestant at `BOT` walks east to `GOAL` past another standing a little south of its line, so its cheaper
    // local detour is the north one, through `NORTH`'s box: a door in one case, a wall in the other.
    const SIZE: Point = [1200.0, 1200.0];
    const BOT: Point = [150.0, 400.0];
    const BLOCKER: Point = [300.0, 410.0];
    const GOAL: Point = [480.0, 400.0];
    const NORTH: [f64; 4] = [260.0, 330.0, 80.0, 42.0];

    fn remembering(
        surveyed: impl IntoIterator<Item = u32>,
        door: Option<bool>,
    ) -> BTreeMap<ActorId, Memory> {
        let gates = door
            .map(|open| {
                (
                    GateId(0),
                    DoorMemory {
                        open,
                        locked: false,
                    },
                )
            })
            .into_iter()
            .collect();
        BTreeMap::from([(
            contestant(0),
            Memory {
                surveyed: surveyed.into_iter().collect(),
                gates,
                ..Memory::default()
            },
        )])
    }

    fn every_cell() -> impl Iterator<Item = u32> {
        let grid = Grid::discovery(SIZE[0], SIZE[1], 192.0);
        0..(grid.cols * grid.rows) as u32
    }

    /// The next local waypoint, with `NORTH` a door that is `live` in the world, when one is given.
    fn next_waypoint(
        memory: BTreeMap<ActorId, Memory>,
        door: Option<bool>,
        wall: Option<[f64; 4]>,
    ) -> Point {
        let arrange = |scenario: &mut crate::tick::Scenario| {
            if let Some(rect) = wall {
                scenario.static_box(0, rect, false);
            }
            let Some(live) = door else {
                return;
            };
            let [x, y, w, h] = NORTH;
            let mut gates = GateSet::new(
                &[
                    x,
                    y,
                    x + w,
                    y,
                    x + w,
                    y,
                    x + w,
                    y + h,
                    x + w,
                    y + h,
                    x,
                    y + h,
                    x,
                    y + h,
                    x,
                    y,
                ],
                &[0, 4],
                &[x, y, w, h],
                &grid_of(&[((1, 1), vec![0])]),
            );
            gates.open[0] = u8::from(live);
            let empty = [0, 0, 0, 0, 0];
            scenario.sight(
                Arc::new(SightIndex::new(&[], &empty, &[], &[0], &empty)),
                Arc::new(gates),
            );
            scenario.state.gates.insert(
                GateId(0),
                Gate {
                    building: None,
                    open: live,
                    locked: false,
                    door: true,
                    position: [x + w / 2.0, y + h / 2.0],
                },
            );
        };
        standing_in(
            SIZE,
            memory,
            &[BOT, BLOCKER],
            Vec::new(),
            0,
            arrange,
            |ctx, ids| {
                Detour::default()
                    .waypoint(
                        ctx,
                        ids[0],
                        0,
                        Waypoint {
                            pos: BOT,
                            destination: GOAL,
                            route_generation: 0,
                        },
                        &mut 0,
                    )
                    .point
            },
        )
    }

    #[test]
    fn a_local_detour_follows_the_remembered_door_not_the_live_one() {
        // Remembered open, it takes the north side however the door stands now; remembered shut, the south side.
        for remembered in [true, false] {
            let plans: Vec<Point> = [true, false]
                .map(|live| {
                    next_waypoint(
                        remembering(every_cell(), Some(remembered)),
                        Some(live),
                        None,
                    )
                })
                .to_vec();
            assert_eq!(
                plans[0], plans[1],
                "remembered {remembered}: the live door changes nothing"
            );
            assert_eq!(
                plans[0][1] < BOT[1],
                remembered,
                "remembered {remembered}: {:?}",
                plans[0]
            );
        }
    }

    #[test]
    fn hidden_geometry_does_not_alter_a_local_detour() {
        // The wall stands in the north detour's cells, which the bot has not surveyed.
        let [x, y, w, h] = NORTH;
        let grid = Grid::discovery(SIZE[0], SIZE[1], 192.0);
        let hidden = |cell: &u32| {
            let (col, row) = (
                (*cell as usize % grid.cols) as f64,
                (*cell as usize / grid.cols) as f64,
            );
            !(col * grid.size < x + w
                && (col + 1.0) * grid.size > x
                && row * grid.size < y + h
                && (row + 1.0) * grid.size > y)
        };
        let surveyed = || remembering(every_cell().filter(hidden), None);
        assert_eq!(
            next_waypoint(surveyed(), None, Some(NORTH)),
            next_waypoint(surveyed(), None, None),
            "an unsurveyed wall changes nothing it plans"
        );
        // Known, the same wall does turn it south; with nothing there it goes north.
        assert!(next_waypoint(remembering(every_cell(), None), None, Some(NORTH))[1] > BOT[1]);
        assert!(next_waypoint(remembering(every_cell(), None), None, None)[1] < BOT[1]);
    }

    #[test]
    fn a_crowd_among_authored_props_keeps_local_planning_within_its_edge_caps() {
        // 40 bots lined up before a field of 64 crates they must pass: every bot has a blocked straight line.
        let places: Vec<Point> = (0..40)
            .map(|i| {
                [
                    880.0 + f64::from(i % 4) * 30.0,
                    200.0 + f64::from(i / 4) * 40.0,
                ]
            })
            .collect();
        let props: Vec<Shape> = (0..64)
            .map(|i| Shape::Rect {
                x: 1000.0 + f64::from(i % 8) * 60.0 - 12.0,
                y: 200.0 + f64::from(i / 8) * 60.0 - 24.0,
                w: 24.0,
                h: 48.0,
            })
            .collect();
        let mut spent = 0;
        // Each bot plans on every fourth tick, staggered by its place, so each tick ten of them compete.
        for tick in 0..4 {
            standing(&places, props.clone(), tick, |ctx, ids| {
                let mut edges = 0;
                for (idx, &id) in ids.iter().enumerate() {
                    let pos = places[idx];
                    let before = edges;
                    Detour::default().waypoint(
                        ctx,
                        id,
                        idx,
                        Waypoint {
                            pos,
                            destination: [pos[0] + 600.0, pos[1]],
                            route_generation: 0,
                        },
                        &mut edges,
                    );
                    assert!(
                        edges - before <= EDGES_PER_BOT,
                        "one bot's edges stay capped"
                    );
                }
                assert!(edges <= EDGES_PER_TICK, "tick {tick}: {edges} edges");
                spent += edges;
            });
        }
        assert!(spent > 0, "the crowd exercised the bounded edge planning");
    }

    #[test]
    fn a_contestant_detours_only_over_ground_it_has_surveyed() {
        // A bot walks east at a contestant that stands in its way, with room beside it.
        let size = [800.0, 800.0];
        let grid = Grid::discovery(size[0], size[1], 192.0);
        let places = [[150.0, 400.0], [300.0, 400.0]];
        let next = |surveyed: BTreeSet<u32>| {
            let memory = BTreeMap::from([(
                contestant(0),
                Memory {
                    surveyed,
                    ..Memory::default()
                },
            )]);
            standing_on(size, memory, &places, Vec::new(), 0, |ctx, ids| {
                Detour::default()
                    .waypoint(
                        ctx,
                        ids[0],
                        0,
                        Waypoint {
                            pos: places[0],
                            destination: [480.0, 400.0],
                            route_generation: 0,
                        },
                        &mut 0,
                    )
                    .point
            })
        };
        // Nothing surveyed: no side step is known clear, so it advances along its line toward the observed actor.
        let blind = next(BTreeSet::new());
        assert!(blind[0] > places[0][0] && blind[0] < places[1][0]);
        assert_eq!(blind[1], places[0][1]);
        // Fully surveyed, it plans a lateral detour.
        let sighted = next((0..(grid.cols * grid.rows) as u32).collect());
        assert_ne!(sighted[1], places[0][1]);
    }

    fn all_surveyed_for(count: usize) -> BTreeMap<ActorId, Memory> {
        let cells: BTreeSet<u32> = every_cell().collect();
        (0..count)
            .map(|i| {
                (
                    contestant(i as u32),
                    Memory {
                        surveyed: cells.clone(),
                        ..Memory::default()
                    },
                )
            })
            .collect()
    }

    fn step_toward(from: Point, to: Point, max_step: f64, others: &[Point], min_sep: f64) -> Point {
        let d = distance(from, to);
        if d < 1e-6 {
            return from;
        }
        let step = d.min(max_step);
        let cand = [
            from[0] + (to[0] - from[0]) / d * step,
            from[1] + (to[1] - from[1]) / d * step,
        ];
        if others.iter().all(|&o| distance(cand, o) >= min_sep) {
            cand
        } else {
            from
        }
    }

    #[test]
    fn committed_open_space_pass_resolves_wall_hugging_head_on_bots() {
        // Two bots facing each other along a south wall, each with its destination inside the other's
        // clearance so Dijkstra cannot reach goal; committed open-space pass steps north and swaps them.
        let south_wall = [200.0, 420.0, 400.0, 20.0];
        let mut places = vec![[360.0, 400.0], [386.0, 400.0]];
        let goals = [[390.0, 400.0], [356.0, 400.0]];
        let mut detours = [Detour::default(), Detour::default()];
        let memory = all_surveyed_for(2);
        let mut swapped = false;
        for tick in 0..80 {
            let nexts = standing_in(
                SIZE,
                memory.clone(),
                &places,
                Vec::new(),
                tick,
                |scenario| {
                    scenario.static_box(0, south_wall, false);
                },
                |ctx, ids| {
                    let mut edges = 0;
                    let mut out = Vec::new();
                    for (idx, &id) in ids.iter().enumerate() {
                        let before = edges;
                        let target = detours[idx]
                            .waypoint(
                                ctx,
                                id,
                                idx,
                                Waypoint {
                                    pos: places[idx],
                                    destination: goals[idx],
                                    route_generation: 0,
                                },
                                &mut edges,
                            )
                            .point;
                        assert!(edges - before <= EDGES_PER_BOT);
                        out.push(target);
                    }
                    assert!(edges <= EDGES_PER_TICK);
                    out
                },
            );
            for i in 0..2 {
                let others: Vec<Point> = places
                    .iter()
                    .enumerate()
                    .filter(|&(j, _)| j != i)
                    .map(|(_, &p)| p)
                    .collect();
                places[i] = step_toward(places[i], nexts[i], 6.0, &others, 24.0);
            }
            if places[0][0] > places[1][0] + 10.0 {
                swapped = true;
                break;
            }
        }
        assert!(
            swapped,
            "head-on wall-hugging bots should pass each other; ended at {:?}",
            places
        );
    }

    #[test]
    fn choke_yield_retreats_to_pullout_and_lets_non_yielder_pass() {
        // Single-file corridor (y=380..420, x=240..380) with open pullout room east of x=380.
        let top_wall = [240.0, 350.0, 140.0, 30.0];
        let bot_wall = [240.0, 420.0, 140.0, 30.0];
        let mut places = vec![[290.0, 400.0], [340.0, 400.0]];
        let goals = [[500.0, 400.0], [150.0, 400.0]];
        let mut detours = [Detour::default(), Detour::default()];
        detours[0].history = vec![[200.0, 400.0], [230.0, 400.0], [260.0, 400.0]];
        detours[1].history = vec![
            [440.0, 400.0],
            [420.0, 400.0],
            [400.0, 400.0],
            [380.0, 400.0],
            [360.0, 400.0],
        ];
        let memory = all_surveyed_for(2);
        let mut yielded_off_line = false;
        let mut both_passed = false;
        for tick in 0..160 {
            let nexts = standing_in(
                SIZE,
                memory.clone(),
                &places,
                Vec::new(),
                tick,
                |scenario| {
                    scenario.static_box(0, top_wall, false);
                    scenario.static_box(1, bot_wall, false);
                },
                |ctx, ids| {
                    let mut edges = 0;
                    ids.iter()
                        .enumerate()
                        .map(|(idx, &id)| {
                            detours[idx]
                                .waypoint(
                                    ctx,
                                    id,
                                    idx,
                                    Waypoint {
                                        pos: places[idx],
                                        destination: goals[idx],
                                        route_generation: 0,
                                    },
                                    &mut edges,
                                )
                                .point
                        })
                        .collect::<Vec<_>>()
                },
            );
            for i in 0..2 {
                let others: Vec<Point> = places
                    .iter()
                    .enumerate()
                    .filter(|&(j, _)| j != i)
                    .map(|(_, &p)| p)
                    .collect();
                places[i] = step_toward(places[i], nexts[i], 6.0, &others, 24.0);
            }
            if (places[1][1] - 400.0).abs() > 16.0 {
                yielded_off_line = true;
            }
            if places[0][0] > 420.0 && places[1][0] < 320.0 {
                both_passed = true;
                break;
            }
        }
        assert!(yielded_off_line, "yielder should pull off the travel line");
        assert!(
            both_passed,
            "non-yielder should pass through choke and yielder resume; ended at {:?}",
            places
        );
    }

    #[test]
    fn third_actor_behind_yielder_clears_retreat() {
        // Single-file corridor with pullout east of x=380:
        // c0 (rank 0) heads east; c2 (rank 2, yielder to c0) heads west; c1 (rank 1) is behind c2.
        let top_wall = [240.0, 350.0, 140.0, 30.0];
        let bot_wall = [240.0, 420.0, 140.0, 30.0];
        // Index 0 = c0, index 1 = c1 (behind c2), index 2 = c2 (front yielder).
        let mut places = vec![[290.0, 400.0], [350.0, 400.0], [320.0, 400.0]];
        let goals = [[500.0, 400.0], [150.0, 400.0], [150.0, 400.0]];
        let mut detours = [Detour::default(), Detour::default(), Detour::default()];
        detours[0].history = vec![[200.0, 400.0], [230.0, 400.0], [260.0, 400.0]];
        detours[1].history = vec![
            [460.0, 400.0],
            [440.0, 400.0],
            [420.0, 400.0],
            [400.0, 400.0],
            [380.0, 400.0],
        ];
        detours[2].history = vec![
            [440.0, 400.0],
            [420.0, 400.0],
            [400.0, 400.0],
            [380.0, 400.0],
            [360.0, 400.0],
            [340.0, 400.0],
        ];
        let memory = all_surveyed_for(3);
        let mut c0_passed = false;
        for tick in 0..220 {
            let nexts = standing_in(
                SIZE,
                memory.clone(),
                &places,
                Vec::new(),
                tick,
                |scenario| {
                    scenario.static_box(0, top_wall, false);
                    scenario.static_box(1, bot_wall, false);
                },
                |ctx, ids| {
                    let mut edges = 0;
                    ids.iter()
                        .enumerate()
                        .map(|(idx, &id)| {
                            detours[idx]
                                .waypoint(
                                    ctx,
                                    id,
                                    idx,
                                    Waypoint {
                                        pos: places[idx],
                                        destination: goals[idx],
                                        route_generation: 0,
                                    },
                                    &mut edges,
                                )
                                .point
                        })
                        .collect::<Vec<_>>()
                },
            );
            for i in 0..3 {
                let others: Vec<Point> = places
                    .iter()
                    .enumerate()
                    .filter(|&(j, _)| j != i)
                    .map(|(_, &p)| p)
                    .collect();
                places[i] = step_toward(places[i], nexts[i], 6.0, &others, 24.0);
            }
            if places[0][0] > 420.0 {
                c0_passed = true;
                break;
            }
        }
        assert!(
            c0_passed,
            "third actor behind yielder should clear the retreat so c0 passes; ended at {:?}",
            places
        );
    }

    #[test]
    fn shared_charger_queue_waits_without_retreating() {
        use crate::tick::{Channel, ChannelTarget, ItemId, Station, StationId};
        // Narrow alcove ending at a charging station at [370, 400].
        // c0 is actively channeling at [360, 400]; c1 waits behind it at [330, 400] with retreat history.
        let top_wall = [240.0, 350.0, 160.0, 30.0];
        let bot_wall = [240.0, 420.0, 160.0, 30.0];
        let end_wall = [400.0, 350.0, 20.0, 100.0];
        let places = [[360.0, 400.0], [330.0, 400.0]];
        let charger = [370.0, 400.0];
        let mut detour = Detour {
            history: vec![
                [250.0, 400.0],
                [270.0, 400.0],
                [290.0, 400.0],
                [310.0, 400.0],
            ],
            ..Default::default()
        };
        let memory = all_surveyed_for(2);
        for tick in 0..(CHOKE_FALLBACK_AFTER + 20) {
            let next = standing_in(
                SIZE,
                memory.clone(),
                &places,
                Vec::new(),
                tick,
                |scenario| {
                    scenario.static_box(0, top_wall, false);
                    scenario.static_box(1, bot_wall, false);
                    scenario.static_box(2, end_wall, false);
                    scenario.state.stations.insert(
                        StationId(0),
                        Station {
                            kind: StationKind::Charging,
                            position: charger,
                        },
                    );
                    if let Some(c0) = scenario.state.actors.get_mut(&contestant(0)) {
                        c0.channel = Some(Channel {
                            target: ChannelTarget::Station(StationId(0)),
                            cell: ItemId(0),
                            started: 0,
                        });
                    }
                },
                |ctx, ids| {
                    detour
                        .waypoint(
                            ctx,
                            ids[1],
                            1,
                            Waypoint {
                                pos: places[1],
                                destination: charger,
                                route_generation: 0,
                            },
                            &mut 0,
                        )
                        .point
                },
            );
            assert!(
                next[0] >= places[1][0] - 0.01,
                "tick {tick}: queued bot at charger should wait, not retreat to {:?}",
                next
            );
        }
    }

    #[test]
    fn choke_yield_completes_long_retreat_and_waits_at_pullout_until_crossing_clears() {
        // Single-file corridor x=240..435, y=380..420; pullout room east of x=435.
        // Blocker c0 is 34 units ahead of yielder c1; first pullout at x=455 is 131 units behind c1
        // (165 units from c0, exceeding the old 128-unit cap while remaining within RANGE=192).
        let top_wall = [240.0, 350.0, 195.0, 30.0];
        let bot_wall = [240.0, 420.0, 195.0, 30.0];
        let mut places = vec![[290.0, 400.0], [324.0, 400.0]];
        let goal = [150.0, 400.0];
        let mut detour = Detour {
            history: vec![
                [475.0, 400.0],
                [455.0, 400.0],
                [420.0, 400.0],
                [385.0, 400.0],
                [355.0, 400.0],
            ],
            ..Default::default()
        };
        let memory = all_surveyed_for(2);
        let mut reached_pullout_at = None;
        let mut waited_at_pullout_ticks = 0;
        for tick in 0..85 {
            // Keep c0 stationary inside the choke for ticks 0..60, then move c0 east past the pullout.
            if tick >= 60 {
                places[0][0] += 10.0;
            }
            let outcome = standing_in(
                SIZE,
                memory.clone(),
                &places,
                Vec::new(),
                tick,
                |scenario| {
                    scenario.static_box(0, top_wall, false);
                    scenario.static_box(1, bot_wall, false);
                },
                |ctx, ids| {
                    detour.waypoint(
                        ctx,
                        ids[1],
                        1,
                        Waypoint {
                            pos: places[1],
                            destination: goal,
                            route_generation: 0,
                        },
                        &mut 0,
                    )
                },
            );
            let next = outcome.point;
            let prev = places[1];
            places[1] = step_toward(places[1], next, 8.0, &[places[0]], 24.0);
            if places[1][0] >= 445.0 && (places[1][1] - 400.0).abs() > 16.0 {
                reached_pullout_at.get_or_insert(tick);
                if tick < 60 && distance(prev, places[1]) < 0.1 {
                    waited_at_pullout_ticks += 1;
                }
            }
        }
        assert!(
            reached_pullout_at.is_some(),
            "yielder should complete the 131-unit retreat to the pullout; ended at {:?}",
            places[1]
        );
        assert!(
            waited_at_pullout_ticks >= 5,
            "yielder should wait at the pullout while blocker stays in the choke (waited {waited_at_pullout_ticks} ticks)"
        );
        assert!(
            places[1][0] < 445.0,
            "yielder should resume west once blocker passes; ended at {:?}",
            places[1]
        );
    }

    #[test]
    fn left_committed_pass_does_not_flip_when_right_opens_later() {
        // Bot 0 walks east toward a goal inside Bot 1's clearance. Initially a south wall blocks
        // travel-relative right (+1.0), forcing a left (-1.0, north) commitment. Once Bot 0 has
        // moved north, the south wall is removed (opening right); Bot 0 must hold its north side
        // without reversing south.
        let south_wall = [260.0, 415.0, 120.0, 20.0];
        let mut pos = [300.0, 400.0];
        let blocker = [326.0, 400.0];
        let goal = [330.0, 400.0];
        let mut detour = Detour::default();
        let memory = all_surveyed_for(2);
        let mut committed_north = false;
        for tick in 0..14 {
            let wall_present = tick < 6;
            let next = standing_in(
                SIZE,
                memory.clone(),
                &[pos, blocker],
                Vec::new(),
                tick,
                |scenario| {
                    if wall_present {
                        scenario.static_box(0, south_wall, false);
                    }
                },
                |ctx, ids| {
                    detour
                        .waypoint(
                            ctx,
                            ids[0],
                            0,
                            Waypoint {
                                pos,
                                destination: goal,
                                route_generation: 0,
                            },
                            &mut 0,
                        )
                        .point
                },
            );
            if tick >= 6 {
                assert!(
                    next[1] < blocker[1] - 10.0,
                    "tick {tick}: committed left (north) pass flipped south when right opened: pos={pos:?} next={next:?}"
                );
            }
            pos = step_toward(pos, next, 6.0, &[blocker], 24.0);
            if pos[1] < 395.0 {
                committed_north = true;
            }
        }
        assert!(committed_north, "bot should commit north around blocker");
        assert!(
            pos[1] < 385.0,
            "bot should stay on its committed north side; ended at {pos:?}"
        );
    }

    #[test]
    fn blocked_retreat_surfaces_outcome_to_route_owner() {
        // Yielder c1 in a single-file choke with empty/obstructed retreat history surfaces
        // `blocked_retreat` once CHOKE_YIELD_AFTER is reached.
        let top_wall = [240.0, 350.0, 140.0, 30.0];
        let bot_wall = [240.0, 420.0, 140.0, 30.0];
        let places = [[290.0, 400.0], [324.0, 400.0]];
        let goal = [150.0, 400.0];
        let mut detour = Detour::default();
        let memory = all_surveyed_for(2);
        let mut surfaced = None;
        for tick in 0..(CHOKE_YIELD_AFTER + 4) {
            let outcome = standing_in(
                SIZE,
                memory.clone(),
                &places,
                Vec::new(),
                tick,
                |scenario| {
                    scenario.static_box(0, top_wall, false);
                    scenario.static_box(1, bot_wall, false);
                },
                |ctx, ids| {
                    detour.waypoint(
                        ctx,
                        ids[1],
                        1,
                        Waypoint {
                            pos: places[1],
                            destination: goal,
                            route_generation: 0,
                        },
                        &mut 0,
                    )
                },
            );
            if outcome.blocked_retreat.is_some() {
                surfaced = outcome.blocked_retreat;
                break;
            }
        }
        assert!(
            surfaced.is_some(),
            "choke with blocked retreat should surface blocked_retreat to the route owner"
        );
    }

    #[test]
    fn edge_budget_deferral_preserves_yield_and_does_not_report_blocked_retreat() {
        let top_wall = [240.0, 350.0, 140.0, 30.0];
        let bot_wall = [240.0, 420.0, 140.0, 30.0];
        let places = [[290.0, 400.0], [324.0, 400.0]];
        let goal = [150.0, 400.0];
        let memory = all_surveyed_for(2);
        let history = vec![
            [420.0, 400.0],
            [400.0, 400.0],
            [380.0, 400.0],
            [360.0, 400.0],
        ];

        // 1. Active yield deferred by spent tick budget keeps yield_state and reports no blocked retreat.
        let mut active = Detour {
            history: history.clone(),
            last_pos: Some(places[1]),
            blocked_ticks: CHOKE_YIELD_AFTER,
            ..Default::default()
        };
        let started = standing_in(
            SIZE,
            memory.clone(),
            &places,
            Vec::new(),
            0,
            |scenario| {
                scenario.static_box(0, top_wall, false);
                scenario.static_box(1, bot_wall, false);
            },
            |ctx, ids| {
                active.waypoint(
                    ctx,
                    ids[1],
                    1,
                    Waypoint {
                        pos: places[1],
                        destination: goal,
                        route_generation: 0,
                    },
                    &mut 0,
                )
            },
        );
        assert!(started.blocked_retreat.is_none());
        assert!(active.yield_state.is_some());
        let mut spent = EDGES_PER_TICK;
        let deferred_active = standing_in(
            SIZE,
            memory.clone(),
            &places,
            Vec::new(),
            1,
            |scenario| {
                scenario.static_box(0, top_wall, false);
                scenario.static_box(1, bot_wall, false);
            },
            |ctx, ids| {
                active.waypoint(
                    ctx,
                    ids[1],
                    1,
                    Waypoint {
                        pos: places[1],
                        destination: goal,
                        route_generation: 0,
                    },
                    &mut spent,
                )
            },
        );
        assert!(
            deferred_active.blocked_retreat.is_none(),
            "budget deferral during active yield must not report blocked_retreat"
        );
        assert!(
            active.yield_state.is_some(),
            "budget deferral must preserve an active yield"
        );

        // 2. New choke yield deferred by spent tick budget reports no blocked retreat.
        let mut fresh = Detour {
            history,
            last_pos: Some(places[1]),
            blocked_ticks: CHOKE_YIELD_AFTER,
            ..Default::default()
        };
        let mut spent = EDGES_PER_TICK;
        let deferred_fresh = standing_in(
            SIZE,
            memory,
            &places,
            Vec::new(),
            1,
            |scenario| {
                scenario.static_box(0, top_wall, false);
                scenario.static_box(1, bot_wall, false);
            },
            |ctx, ids| {
                fresh.waypoint(
                    ctx,
                    ids[1],
                    1,
                    Waypoint {
                        pos: places[1],
                        destination: goal,
                        route_generation: 0,
                    },
                    &mut spent,
                )
            },
        );
        assert!(
            deferred_fresh.blocked_retreat.is_none(),
            "budget deferral during history scan must not report blocked_retreat"
        );
    }

    #[test]
    fn committed_pass_from_opposite_side_keeps_commitment_while_making_lateral_progress() {
        // Bot 0 starts south of the blocker (negative signed offset for a north/-1.0 commitment)
        // with a south wall forcing a north commitment, and moves slowly north so after 8 ticks
        // `cur_lat` is still negative even though it has made steady lateral progress.
        let south_wall = [260.0, 434.0, 120.0, 20.0];
        let mut pos = [295.0, 418.0];
        let blocker = [326.0, 400.0];
        let goal = [330.0, 400.0];
        let mut detour = Detour {
            blocked_ticks: PASS_TRIGGER_TICKS,
            ..Default::default()
        };
        let memory = all_surveyed_for(2);
        let mut start_tick = None;
        for tick in 0..14 {
            let wall_present = tick < 4;
            let next = standing_in(
                SIZE,
                memory.clone(),
                &[pos, blocker],
                Vec::new(),
                tick,
                |scenario| {
                    if wall_present {
                        scenario.static_box(0, south_wall, false);
                    }
                },
                |ctx, ids| {
                    detour
                        .waypoint(
                            ctx,
                            ids[0],
                            0,
                            Waypoint {
                                pos,
                                destination: goal,
                                route_generation: 0,
                            },
                            &mut 0,
                        )
                        .point
                },
            );
            if detour.pass.is_some() {
                start_tick.get_or_insert(tick);
            }
            if let Some(t0) = start_tick
                && tick >= t0 + 8
                && tick <= t0 + 10
            {
                assert!(
                    detour.pass.as_ref().is_some_and(|p| p.side < 0.0),
                    "tick {tick}: commitment dropped despite steady lateral progress from opposite side (pos={pos:?})"
                );
            }
            pos = step_toward(pos, next, 2.0, &[blocker], 24.0);
        }
        assert!(
            start_tick.is_some(),
            "bot should establish a north commitment"
        );
    }
}
