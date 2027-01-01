use std::rc::Rc;

use crate::layout::Layout;
use crate::{
    collision::{line_clear_with_gates, reach_clear_with_gates},
    discovery::Covers,
    math::{atan2, cos, distance, hypot, sin},
    navigation::{Grid, Knowledge, RouteStatus, closest},
    runtime_navigation::RuntimeNavigation,
};

use super::*;

mod barrels;
mod containers;
mod dangers;
mod dynamic;
mod gladiators;
mod hazard;
mod hunting;
mod objectives;
mod routes;
mod silk;
mod steering_sweep;
pub(super) mod tools;
mod trails;
mod upgrades;

#[derive(Clone, Copy, Eq, Layout, PartialEq)]
pub enum Hunting {
    Sweep,
    Front,
}

#[derive(Default)]
pub struct Settings {
    pub hearing: bool,
    pub hunting: Option<Hunting>,
    pub portals: bool,
    pub selectable_transit: bool,
    pub blood_search: bool,
    pub hazard_escape: bool,
    pub avoidance: bool,
    /// In roster order.
    pub roster: Vec<RosterBot>,
}

/// One roster place, as the bot that may hold it plays.
#[derive(Clone, Copy, Layout)]
pub struct RosterBot {
    pub actor: ActorId,
    pub opportunistic: bool,
    /// Whether it carries equipment at all.
    pub inventory: bool,
    /// Where its label falls among the others, which breaks ties.
    pub rank: usize,
}

#[cfg(test)]
impl RosterBot {
    pub fn new(actor: ActorId, opportunistic: bool, inventory: bool, rank: usize) -> Self {
        Self {
            actor,
            opportunistic,
            inventory,
            rank,
        }
    }
}

#[derive(Default)]
pub(super) struct BotMap {
    pub entry_x: f64,
    pub covers: Option<Arc<Covers>>,
    pub navigation: Option<Rc<RuntimeNavigation>>,
}

#[derive(Default)]
pub(super) struct Planner {
    pub map: BotMap,
    settings: Settings,
    lexical: Vec<ActorId>,
    actors: BTreeMap<ActorId, Bot>,
    hunting: hunting::Front,
    trace_tick: Tick,
}

#[derive(Clone, Copy, Default, Eq, Layout, PartialEq)]
#[repr(u8)]
pub enum GoalKind {
    #[default]
    None = 0,
    Channel = 1,
    Nearest = 2,
    Lead = 3,
    Trail = 4,
    Sweep = 5,
    Transit = 6,
    Exit = 7,
    Battery = 8,
    Charger = 9,
    LootItem = 10,
    LootContainer = 11,
    Explore = 12,
    Stay = 13,
    Search = 14,
    HazardEscape = 15,
}

#[derive(Clone, Copy, Default, Layout)]
pub struct BotTrace {
    pub tick: Tick,
    pub pos: Point,
    pub goal_kind: GoalKind,
    pub goal_id: f64,
    pub target: Point,
    pub leg: Point,
    pub waypoint: Point,
    pub steered: Point,
    pub route_gen: u64,
    /// None before a search has run.
    pub route_status: Option<RouteStatus>,
    pub blocked_retreat: bool,
    pub flee: bool,
    pub interacting: bool,
    pub has_plan: bool,
    pub route_cleared: bool,
    pub movement: Point,
}

#[derive(Default)]
struct Bot {
    hazard: hazard::Escape,
    route: routes::RouteState,
    detour: dynamic::Detour,
    pursuit: objectives::Pursuit,
    flee_from: Option<ActorId>,
    case_approach: containers::Approach,
    case_goal: Option<(ContainerId, Point)>,
    lead: Option<Lead>,
    last_seen: Option<LastSeen>,
    trail: trails::Trail,
    investigation: trails::Investigation,
    sweeping: hunting::Sweep,
    trace: Option<BotTrace>,
}

struct Lead {
    at: Point,
    heard: Tick,
    since: Tick,
    closest: f64,
    progressed: Tick,
    done: bool,
}

#[derive(Clone, Copy)]
struct LastSeen {
    actor: ActorId,
    at: Point,
    tick: Tick,
}

impl LastSeen {
    fn chase(
        memory: &mut Option<Self>,
        visible: Option<(ActorId, Point, f64)>,
        pos: Point,
        tick: Tick,
    ) -> Option<(ActorId, Point)> {
        if let Some((actor, at, _)) = visible {
            *memory = Some(Self { actor, at, tick });
        } else if memory.as_ref().is_some_and(|seen| {
            tick.saturating_sub(seen.tick) >= 60 || distance(pos, seen.at) < 24.0
        }) {
            *memory = None;
        }
        memory.as_ref().map(|seen| (seen.actor, seen.at))
    }
}

impl Planner {
    pub fn route(&self, id: ActorId) -> &[Point] {
        self.actors
            .get(&id)
            .map_or(&[], |bot| bot.route.route.as_slice())
    }

    pub fn planned_routes(&self) -> impl Iterator<Item = (ActorId, &[Point])> {
        self.actors
            .iter()
            .filter_map(|(&id, bot)| bot.route.has_plan().then_some((id, &bot.route.route[..])))
    }

    pub fn traces(&self) -> impl Iterator<Item = (ActorId, &BotTrace, &[Point])> {
        self.actors.iter().filter_map(|(&id, bot)| {
            bot.trace
                .as_ref()
                .filter(|trace| trace.tick == self.trace_tick)
                .map(|trace| (id, trace, &bot.route.route[..]))
        })
    }

    pub fn clear_route(&mut self, id: ActorId) {
        if let Some(bot) = self.actors.get_mut(&id) {
            bot.route.retarget();
            bot.last_seen = None;
            if let Some(trace) = &mut bot.trace {
                trace.route_cleared = true;
            }
        }
    }

    pub fn new(settings: Settings, entry_x: f64, covers: Option<Arc<Covers>>) -> Self {
        let mut lexical = settings.roster.clone();
        lexical.sort_by_key(|seat| seat.rank);
        Self {
            map: BotMap {
                entry_x,
                covers,
                navigation: None,
            },
            settings,
            lexical: lexical.into_iter().map(|seat| seat.actor).collect(),
            ..Self::default()
        }
    }
}

struct Context<'a> {
    view: View<'a>,
    bodies: &'a BeforeSolve<'a>,
    actor_bodies: &'a Bodies,
    memory: &'a BTreeMap<ActorId, Memory>,
    cues: &'a hearing::Cues,
    settings: &'a Settings,
    lexical: &'a [ActorId],
    rules: &'a Combat,
    covers: Option<&'a Covers>,
    navigation: Option<&'a Rc<RuntimeNavigation>>,
    entry_x: f64,
}

impl Context<'_> {
    fn point(&self, id: ActorId) -> Option<Point> {
        self.bodies.position(BodyId::Actor(id))
    }

    /// The physics body's radius; with no body spec (a bot arranged without one), the role's hurt radius.
    fn radius(&self, id: ActorId) -> f64 {
        self.actor_bodies
            .actor_spec(id)
            .map_or(self.rules.sizes.actor(id).hurt, |spec| spec.dimensions[0])
    }

    /// The room a route keeps from geometry for this actor's role (52, #1982).
    fn clearance(&self, id: ActorId) -> f64 {
        self.rules.sizes.actor(id).clearance
    }

    /// Use the historical hurt radius when it fits within the route clearance.
    /// Otherwise use the physics body, as TypeScript's routeBodyRadius does. Only arranged
    /// actors without a body spec lack that radius and fall back to a zero joining margin.
    fn route_body_radius(&self, id: ActorId) -> f64 {
        let hurt = self.rules.sizes.actor(id).hurt;
        let clearance = self.clearance(id);
        if hurt > clearance {
            self.radius(id).min(clearance)
        } else {
            hurt
        }
    }

    fn wall(&self) -> f64 {
        self.view.state.hazard_x.unwrap_or(f64::NEG_INFINITY)
    }

    fn discovered(&self, memory: Option<&Memory>, at: Point) -> bool {
        memory.is_none_or(|m| self.cell_at(at).is_some_and(|i| m.discovered.contains(&i)))
    }

    /// Contestants remember spent slots by sight. Only an unfogged planner reads them globally.
    fn exit_spent(&self, memory: Option<&Memory>, index: usize) -> bool {
        match memory {
            Some(m) => m.exits.get(&(index as u32)).copied().unwrap_or(false),
            None => self.view.state.exits[index].slots == 0,
        }
    }

    /// The nearest exit with a free slot from `from`, or the nearest exit if none is free.
    fn exit_from(&self, from: Point) -> Point {
        let exits = &self.view.state.exits;
        let nearest = |free: bool| {
            exits
                .iter()
                .filter(|exit| !free || exit.slots > 0)
                .min_by(|a, b| distance(from, a.position).total_cmp(&distance(from, b.position)))
        };
        nearest(true)
            .or_else(|| nearest(false))
            .map_or([0.0, 0.0], |exit| exit.position)
    }

    /// A contestant bot discovers each exit separately and learns by sight whether it is spent (15).
    /// The nearest exit a contestant knows and has not seen spent; with none, the nearest not seen spent, which it
    /// explores toward. `spent` is what the contestant learned by sight (15), never the live slots.
    fn known_exit_from(
        &self,
        from: Point,
        known: impl Fn(Point) -> bool,
        spent: impl Fn(usize) -> bool,
    ) -> Point {
        let exits = &self.view.state.exits;
        let nearest = |admit: &dyn Fn(usize, Point) -> bool| {
            exits
                .iter()
                .enumerate()
                .filter(|&(index, exit)| admit(index, exit.position))
                .min_by(|a, b| {
                    distance(from, a.1.position).total_cmp(&distance(from, b.1.position))
                })
                .map(|(_, exit)| exit.position)
        };
        nearest(&|index, at| !spent(index) && known(at))
            .or_else(|| nearest(&|index, _| !spent(index)))
            .unwrap_or_else(|| self.exit_from(from))
    }

    fn grid(&self) -> Grid {
        let [_, _, width, height] = self.view.bounds.unwrap_or([0.0; 4]);
        Grid::discovery(width, height, self.rules.discovery_cell_size)
    }

    fn cell_at(&self, point: Point) -> Option<u32> {
        self.grid().cell_at(point).map(|cell| cell as u32)
    }

    fn centre(&self, cell: u32) -> Point {
        self.grid().centre(cell as usize)
    }

    fn line(&self, a: Point, b: Point) -> bool {
        line_clear_with_gates(
            self.view.sight,
            self.view.sight_gates,
            (a[0], a[1]),
            (b[0], b[1]),
            |i| self.gate_open(i),
        )
        .0
    }

    fn gate_open(&self, slot: usize) -> bool {
        self.view
            .state
            .gates
            .get(&GateId(slot as u32))
            .is_some_and(|g| g.open)
    }

    fn visible_point(&self, a: Point, b: Point) -> bool {
        if distance(a, b) >= 620.0 {
            return false;
        }
        if self.covers.is_some_and(|covers| covers.conceals(a, b)) {
            return false;
        }
        self.line(a, b)
    }

    fn visible(&self, id: ActorId, other: ActorId) -> bool {
        let actor = &self.view.state.actors[&other];
        if id.kind == ActorKind::Gladiator && active_status(actor, Status::Reveal, self.view.tick) {
            return true;
        }
        !active_status(actor, Status::Cloak, self.view.tick)
            && self
                .point(id)
                .zip(self.point(other))
                .is_some_and(|(a, b)| self.visible_point(a, b))
    }

    fn swept_clear(&self, actor: Option<ActorId>, a: Point, b: Point, radius: f64) -> bool {
        steering_sweep::clear(
            self.actor_bodies,
            self.view.bounds,
            self.view.sight_gates,
            a,
            b,
            radius,
            |i| {
                if let Some(memory) = actor.and_then(|id| self.memory.get(&id)) {
                    memory
                        .gates
                        .get(&GateId(i as u32))
                        .is_none_or(|gate| gate.open)
                } else {
                    self.gate_open(i)
                }
            },
        )
    }
}

fn active_status(actor: &Actor, status: Status, tick: Tick) -> bool {
    // The committed countdown already exposes statuses whose resolution starts next tick.
    actor.statuses.get(&status).is_some_and(|window| {
        window.active_from <= tick.saturating_add(1) && window.expires_at > tick
    })
}

fn occupy(ctx: &Context<'_>, p: Point, radius: f64, ignore_gates: bool) -> bool {
    ctx.actor_bodies
        .can_occupy(p, radius, ignore_gates, ctx.view.bounds)
}

fn standing(ctx: &Context<'_>, id: ActorId, at: Point) -> Point {
    let memory = ctx.memory.get(&id);
    if let Some(memory) = memory
        && ctx.cell_at(at).is_none_or(|cell| {
            !memory.discovered.contains(&cell) && !memory.surveyed.contains(&cell)
        })
    {
        return at;
    }
    let radius = ctx.clearance(id);
    let reach = if memory.is_some() {
        96.0 - radius
    } else {
        f64::INFINITY
    };
    let mut offsets = Vec::with_capacity(49);
    for y in -3..=3 {
        for x in -3..=3 {
            offsets.push((x * x + y * y, x, y));
        }
    }
    offsets.sort_by_key(|&(length, ..)| length);
    for (_, dx, dy) in offsets {
        let (dx, dy) = (f64::from(dx) * 32.0, f64::from(dy) * 32.0);
        let point = [at[0] + dx, at[1] + dy];
        if dx.abs() <= reach && dy.abs() <= reach && occupy(ctx, point, radius, memory.is_some()) {
            return point;
        }
    }
    at
}

fn passed(ctx: &Context<'_>, id: ActorId, at: Point, waypoint: Point, next: Point) -> bool {
    let d = distance(at, waypoint);
    if d < 2.0 {
        return true;
    }
    if d >= 11.0 {
        return false;
    }
    let radius = ctx.route_body_radius(id);
    if distance(at, closest(at, waypoint, next)) > ctx.clearance(id) - radius {
        return false;
    }
    let t = (24.0 / distance(at, next).max(1e-9)).min(1.0);
    ctx.swept_clear(
        None,
        at,
        [at[0] + (next[0] - at[0]) * t, at[1] + (next[1] - at[1]) * t],
        radius,
    )
}

fn lead(ctx: &Context<'_>, id: ActorId, pos: Point, state: &mut Option<Lead>) -> Option<Point> {
    let tick = ctx.view.tick;
    if let Some(cue) = ctx.cues.heard(id, tick).last()
        && state.as_ref().is_none_or(|lead| cue.tick > lead.heard)
    {
        let at = standing(ctx, id, cue.at);
        // After investigating, don't turn back for each new shot along the
        // edge of the same skirmish. A distant lead still takes over at once.
        let nearby_repeat = ctx.settings.avoidance
            && id.kind == ActorKind::Contestant
            && state
                .as_ref()
                .is_some_and(|lead| lead.done && tick - lead.heard <= 60)
            && distance(pos, at) < 500.0;
        *state = Some(Lead {
            at,
            heard: cue.tick,
            since: tick,
            closest: f64::INFINITY,
            progressed: tick,
            done: nearby_repeat,
        });
    }
    let lead = state.as_mut()?;
    if lead.done {
        return None;
    }
    let d = distance(pos, lead.at);
    if d < 400.0 || tick - lead.since > 1200 {
        lead.done = true;
        return None;
    }
    if d < lead.closest - 16.0 {
        lead.closest = d;
        lead.progressed = tick;
    } else if tick - lead.progressed > 200 {
        lead.done = true;
        return None;
    }
    Some(lead.at)
}

#[cfg(test)]
pub(super) fn sees_only_solid_prop(game: &Match, rules: &Combat, actor: ActorId) -> bool {
    let bodies = game.bodies.before_solve();
    let [prop] = bodies.solid_props else {
        panic!("expected exactly one solid prop");
    };
    let planner = &game.bots;
    let ctx = Context {
        view: game.view(game.tick),
        bodies: &bodies,
        actor_bodies: &game.bodies,
        memory: &game.memory,
        cues: &game.cues,
        settings: &planner.settings,
        lexical: &planner.lexical,
        rules,
        covers: planner.map.covers.as_deref(),
        navigation: planner.map.navigation.as_ref(),
        entry_x: planner.map.entry_x,
    };
    ctx.visible_point(ctx.point(actor).unwrap(), dynamic::origin(prop))
}

pub(super) fn collect(
    game: &mut Match,
    rules: &Combat,
    tick: Tick,
    inbound: &[Inbound],
) -> Vec<Command> {
    let mut planner = std::mem::take(&mut game.bots);
    planner.trace_tick = game.tick;
    let mut controllers = BTreeMap::new();
    let mut submitted = BTreeSet::new();
    for row in inbound {
        match *row {
            Inbound::Observation(Observation::Join {
                actor, bot_label, ..
            }) => {
                controllers.insert(actor, false);
                planner.clear_route(actor);
                // The server ranks each label just after binding it. Apply these ranks in
                // observation order, including when several bindings reach the same tick.
                if let Some(BotLabel {
                    rank,
                    opportunistic,
                }) = bot_label
                    && let Some(seat) = planner
                        .settings
                        .roster
                        .iter_mut()
                        .find(|seat| seat.actor == actor)
                    && let Some(previous) = planner.lexical.iter().position(|&id| id == actor)
                {
                    seat.opportunistic = opportunistic;
                    planner.lexical.remove(previous);
                    planner
                        .lexical
                        .insert(rank.min(planner.lexical.len()), actor);
                }
            }
            Inbound::Observation(Observation::Leave { actor }) => {
                controllers.insert(actor, true);
            }
            Inbound::Command(command) => {
                submitted.insert(command.actor);
            }
            _ => {}
        }
    }
    let ids: Vec<_> = planner
        .settings
        .roster
        .iter()
        .enumerate()
        .filter(|(_, RosterBot { actor: id, .. })| {
            game.state.actors.get(id).is_some_and(|actor| {
                actor.presence == Presence::Active
                    && controllers.get(id).copied().unwrap_or(actor.bot)
            }) && !submitted.contains(id)
        })
        .collect();
    let mut commands = Vec::with_capacity(ids.len());
    if !ids.is_empty() {
        game.bodies.redraw_stale();
        let bodies = game.bodies.before_solve();
        let no_memory = BTreeMap::new();
        let ctx = Context {
            view: game.view(game.tick),
            bodies: &bodies,
            actor_bodies: &game.bodies,
            memory: if game.sampler.is_some() {
                &game.memory
            } else {
                &no_memory
            },
            cues: &game.cues,
            settings: &planner.settings,
            lexical: &planner.lexical,
            rules,
            covers: planner.map.covers.as_deref(),
            navigation: planner.map.navigation.as_ref(),
            entry_x: planner.map.entry_x,
        };
        let gate_positions = ctx
            .view
            .state
            .gates
            .iter()
            .map(|(&id, gate)| (id, gate.position))
            .collect();
        let mut route_allowance = 3000;
        let mut detour_edges = 0;
        for (
            index,
            &RosterBot {
                actor: id,
                opportunistic,
                inventory,
                ..
            },
        ) in ids
        {
            let Some(pos) = ctx.point(id) else { continue };
            let mut bot = planner.actors.remove(&id).unwrap_or_default();
            let input = intent(
                &ctx,
                &mut planner.hunting,
                &planner.actors,
                &mut bot,
                &gate_positions,
                id,
                index,
                opportunistic,
                inventory,
                pos,
                &mut route_allowance,
                &mut detour_edges,
            );
            planner.actors.insert(id, bot);
            let seq = game.input.acknowledged(id).map_or(0, |seq| seq + 1);
            commands.push(Command {
                actor: id,
                source: CommandSource::Bot,
                tick,
                seq,
                input,
            });
        }
    }
    game.bots = planner;
    commands
}

#[allow(clippy::too_many_arguments)]
fn intent(
    ctx: &Context<'_>,
    front: &mut hunting::Front,
    peers: &BTreeMap<ActorId, Bot>,
    bot: &mut Bot,
    gate_positions: &BTreeMap<GateId, Point>,
    id: ActorId,
    index: usize,
    opportunistic: bool,
    inventory: bool,
    pos: Point,
    route_allowance: &mut usize,
    detour_edges: &mut usize,
) -> Input {
    let tick = ctx.view.tick;
    let actor = &ctx.view.state.actors[&id];
    let contestant = id.kind == ActorKind::Contestant;
    let previous_escape = bot.hazard.target;
    let escaping = bot.hazard.update(ctx, pos);
    // A contestant whose maximum burn has cut far below its base starts no fights and avoids gunfire, as a cautious
    // bot does (B-08). Fights others start it still answers.
    let opportunistic = opportunistic && !burnt_low(&actor.vitals);
    let nearest = ctx
        .settings
        .roster
        .iter()
        .filter_map(|&RosterBot { actor: other, .. }| {
            let target = &ctx.view.state.actors[&other];
            let at = ctx.point(other)?;
            let d = distance(pos, at);
            (other != id
                && target.presence == Presence::Active
                && (other.kind != id.kind
                    || actor
                        .aggression
                        .is_some_and(|a| a.source == other && tick < a.expires_at)
                    || contestant
                        && opportunistic
                        && tick > 600
                        && d < if tick > 2400 { 320.0 } else { 180.0 })
                && ctx.visible(id, other))
            .then_some((other, at, d))
        })
        .min_by(|a, b| a.2.total_cmp(&b.2));
    // A contestant channels only with no threat in sight, and retries once it is clear (B-04). A threat is a gladiator
    // or a contestant that attacked it. A rival that is merely close is not one: contestants share chargers, and
    // counting them starved charging and escapes.
    let threat = contestant
        .then(|| {
            ctx.settings
                .roster
                .iter()
                .filter(|&&RosterBot { actor: other, .. }| {
                    other != id
                        && ctx.view.state.actors[&other].presence == Presence::Active
                        && (other.kind == ActorKind::Gladiator
                            || actor
                                .aggression
                                .is_some_and(|a| a.source == other && tick < a.expires_at))
                        && ctx.visible(id, other)
                })
                .filter_map(|&RosterBot { actor: other, .. }| Some((other, ctx.point(other)?)))
                .min_by(|a, b| distance(pos, a.1).total_cmp(&distance(pos, b.1)))
        })
        .flatten();
    let threatened = threat.is_some();
    let barrel_danger = barrels::flee(ctx, id, pos, [0.0, 0.0]).is_some();
    let dangers = dangers::Dangers::observe(ctx, id, pos);
    let urgent = !escaping && dangers.urgent(ctx, actor, pos);
    if contestant
        && let Some(channel) = actor.channel
        && !barrel_danger
        && !urgent
        && (!escaping || hazard::can_hold(ctx, id, pos, channel))
    {
        // A held channel stands still until it completes or something interrupts it (17.8 LR12). The core advances
        // it without E, and pressing again could pick another target. Firing and aiming do not interrupt it, so with a
        // threat in sight the bot finishes the channel and fires at the threat (B-04, Corey 2026-12-03).
        let mut input = Input::default();
        if let Some((enemy, at)) = threat {
            if let Some(bpos) = barrels::target_barrel(
                ctx,
                id,
                actor,
                pos,
                actor.inventory.selected,
                Some((enemy, at, distance(pos, at))),
            ) {
                input.aim = Some(atan2(bpos[1] - pos[1], bpos[0] - pos[0]));
                input.attack = true;
            } else {
                input.aim = Some(atan2(at[1] - pos[1], at[0] - pos[0]));
                input.attack = !ally_in_line(ctx, id, enemy, pos, at)
                    && distance(pos, at) < attack_range(ctx, actor, actor.inventory.selected)
                    && ctx.line(pos, at);
            }
        }
        bot.trace = Some(BotTrace {
            tick,
            pos,
            goal_kind: GoalKind::Channel,
            goal_id: -1.0,
            target: pos,
            leg: pos,
            waypoint: pos,
            steered: pos,
            route_gen: bot.route.generation,
            route_status: None,
            blocked_retreat: false,
            flee: false,
            interacting: false,
            has_plan: bot.route.has_plan(),
            route_cleared: false,
            movement: [0.0, 0.0],
        });
        return input;
    }

    let lead = if !escaping && ctx.settings.hearing && (!contestant || opportunistic) {
        lead(ctx, id, pos, &mut bot.lead)
    } else {
        None
    };
    let previous_sighting = bot.last_seen;
    let chase = if contestant || escaping {
        None
    } else {
        LastSeen::chase(&mut bot.last_seen, nearest, pos, tick)
    };
    // Heard gunfire and sight outrank a blood trail (B-07, Corey 2026-12-04).
    let following_blood = !contestant && ctx.settings.blood_search;
    let (blood, search) = if following_blood && !escaping {
        bot.investigation
            .follow(ctx, id, index, pos, chase.is_some() || lead.is_some())
    } else {
        (None, None)
    };
    let trail = if !escaping && !following_blood && !contestant && chase.is_none() && lead.is_none()
    {
        bot.trail.follow(ctx, id, index, pos)
    } else {
        blood
    };
    // Finish a pursuit around a corner before spending the reward for a different death.
    let hunter_station = if chase.is_none() && !barrel_danger && !escaping {
        if actor
            .hunter
            .as_ref()
            .is_some_and(|h| tick < h.recover_until)
        {
            return Input::default();
        }
        gladiators::station(ctx, actor, pos, lead.is_some() || trail.is_some())
    } else {
        None
    };
    if let Some(station) = hunter_station
        && distance(pos, station) < ctx.view.reaches().of(Reach::Transit, id)
        && ctx.line(pos, station)
    {
        let hunter = actor.hunter.as_ref().expect("station requires a hunter");
        let mut input = Input::default();
        input.draft = actor.kit.and_then(|kit| gladiators::draft(kit, hunter));
        input.recover = input.draft.is_none() && actor.vitals.health.short();
        return input;
    }
    let hunt = !escaping && !contestant && ctx.settings.hunting.is_some();
    let mut sweep = None;
    if hunt {
        bot.sweeping.targeted =
            chase.is_some() || lead.is_some() || trail.is_some() || search.is_some();
        front.update(ctx);
        if !bot.sweeping.targeted {
            sweep = hunting::target(ctx, front, id, pos, &mut bot.sweeping, peers, |at| {
                standing(ctx, id, at)
            });
        }
    }
    let mut target = ctx.exit_from(pos);
    let mut goal_kind = GoalKind::Exit;
    let mut goal_id = -1.0;
    let mut transit = None;
    let mut start_exit = false;
    if escaping {
        match bot.hazard.choose(
            ctx,
            id,
            pos,
            &bot.route.route,
            !threatened && !barrel_danger,
        ) {
            hazard::Destination::Ground(at) => {
                target = at;
                goal_kind = GoalKind::HazardEscape;
            }
            hazard::Destination::Exit { at, in_reach } => {
                target = at;
                start_exit = in_reach;
            }
        }
    } else if !contestant {
        if let Some((other, at)) = chase {
            target = at;
            goal_kind = GoalKind::Nearest;
            goal_id = actor_word(other) as f64;
        } else if let Some(at) = lead {
            target = at;
            goal_kind = GoalKind::Lead;
        } else if let Some(at) = trail {
            target = at;
            goal_kind = GoalKind::Trail;
        } else if let Some(at) = search {
            target = at;
            goal_kind = GoalKind::Search;
        } else if let Some(at) = sweep {
            target = at;
            goal_kind = GoalKind::Sweep;
        } else if let Some(at) = ctx
            .view
            .state
            .stations
            .values()
            .find(|s| s.kind == StationKind::Transit && s.position[0] > ctx.wall() + 1200.0)
            .map(|s| s.position)
        {
            target = at;
            goal_kind = GoalKind::Transit;
        }
        if let Some(station) = hunter_station {
            target = station;
            goal_kind = GoalKind::Transit;
        }
        if hunt
            && hunter_station.is_none()
            && chase.is_none()
            && search.is_none()
            && let Some((from, to)) = hunting::transit(ctx, actor, pos, target)
        {
            target = from;
            goal_kind = GoalKind::Transit;
            if ctx.settings.selectable_transit
                && actor.deadlines.transit_ready_at <= tick
                && distance(pos, from) < ctx.view.reaches().of(Reach::Transit, id)
            {
                transit = Some(to);
            }
        }
    }

    let mut equipment = objectives::EquipmentIntent::new(
        ctx,
        id,
        inventory && !escaping,
        threatened || barrel_danger || urgent,
    );
    let mut exploring = false;
    let mut loot = None;
    let mut nomination = None;
    let mut case_goal = None;
    let mut swapping_weapon = false;
    if contestant && !escaping {
        let choice = objectives::choose(
            ctx,
            id,
            pos,
            lead,
            opportunistic,
            nearest.map(|(_, _, d)| d),
            &mut bot.pursuit,
            &mut equipment,
        );
        (target, exploring, loot, goal_kind) = choice;
        goal_id = match loot {
            Some(objectives::LootTarget::Item(item_id)) => item_id.0 as f64,
            Some(objectives::LootTarget::Container(case_id)) => case_id.0 as f64,
            None => -1.0,
        };
        if let Some(objectives::LootTarget::Container(case_id)) = loot {
            let case = ctx.memory[&id].containers[&case_id];
            if containers::can_open(ctx, id, pos, case_id) {
                nomination = Some(Target::Container(case_id));
                target = pos;
            } else if let Some(stand) = bot.case_approach.select(ctx, id, pos, case_id, case) {
                target = stand;
                case_goal = Some((case_id, stand));
            } else {
                bot.pursuit
                    .ignore(objectives::LootTarget::Container(case_id), tick);
                loot = None;
                target = pos;
            }
        }
        if let Some(objectives::LootTarget::Item(item_id)) = loot
            && let Some((at, upgrade)) = objectives::visible_upgrade(ctx, id, pos, item_id)
                .map(|(at, _, upgrade)| (at, upgrade))
                .or_else(|| {
                    objectives::visible_manual_pickup(ctx, id, pos, item_id)
                        .map(|at| (at, upgrades::Upgrade::FreeSlot))
                })
            && distance(pos, at) < ctx.view.reaches().of(Reach::Pickup, id)
            && reach_clear_with_gates(
                ctx.view.sight,
                ctx.view.sight_gates,
                (pos[0], pos[1]),
                (at[0], at[1]),
                |slot| ctx.gate_open(slot),
            )
            .0
        {
            match upgrade {
                upgrades::Upgrade::FreeSlot => {
                    nomination = Some(Target::Item(item_id));
                    target = pos;
                }
                upgrades::Upgrade::Replace(slot)
                    if equipment.input.drop.is_none() && equipment.input.utility_slot.is_none() =>
                {
                    // Use the ordinary selected-slot swap. Select first so a rejected
                    // selection cannot make the interaction swap out a different item.
                    let selected = actor.inventory.selected == slot;
                    equipment.input.slot = (!selected).then_some(slot);
                    nomination = selected.then_some(Target::Item(item_id));
                    target = pos;
                    swapping_weapon = true;
                }
                upgrades::Upgrade::Replace(_) => {}
            }
        }
        if !exploring
            && bot
                .pursuit
                .track_loot(tick, pos, loot.map(|goal| (goal, target)))
        {
            if let Some(goal) = loot {
                if matches!(goal, objectives::LootTarget::Container(_)) {
                    bot.case_approach.retry();
                    bot.pursuit.reset_progress();
                    case_goal = None;
                } else {
                    bot.pursuit.ignore(goal, tick);
                }
            }
            bot.route.clear_route();
        }
    }
    if bot.case_goal != case_goal || bot.hazard.target != previous_escape {
        bot.route.retarget();
        bot.case_goal = case_goal;
    }
    let mut input = equipment.input;
    let memory = ctx.memory.get(&id);
    let mut leg_goal = target;
    let mut route_status = None;
    if let Some(nav) = ctx
        .navigation
        .filter(|_| nomination.is_none() && (search.is_none() || hunter_station.is_some()))
    {
        let leg = if !escaping && !contestant && ctx.settings.portals {
            bot.route.leg_goal(nav, pos, target)
        } else {
            target
        };
        leg_goal = leg;
        let keys = actor.inventory.keys as usize;
        let no_doors = BTreeMap::new();
        let knowledge = match memory {
            Some(memory) => Knowledge::contestant(nav, memory, keys),
            None => Knowledge::complete(nav, &ctx.view.state.gates, keys, 0),
        };
        let status = bot.route.repath(
            Rc::clone(nav),
            ctx.clearance(id),
            ctx.route_body_radius(id),
            ctx.rules.interactions.tile,
            knowledge,
            memory.map_or(&no_doors, |m| &m.gates),
            gate_positions,
            contestant && memory.is_some(),
            pos,
            leg,
            tick,
            if escaping {
                routes::urgent_index(tick)
            } else {
                index
            },
            route_allowance,
        );
        route_status = status;
        if matches!(
            status,
            Some(RouteStatus::NoKnownRoute | RouteStatus::InvalidEndpoint)
        ) {
            if escaping {
                bot.hazard.reject(target);
                bot.route.retarget();
            }
            if leg != target {
                bot.route.abandon_leg();
            } else if !contestant && nearest.is_none() && chase.is_some() {
                bot.last_seen = None;
            }
            if exploring {
                bot.pursuit.abandon();
            }
            if nearest.is_none() && chase.is_none() {
                if (lead.is_some() && !contestant || lead == Some(target))
                    && let Some(lead) = &mut bot.lead
                {
                    lead.done = true;
                }
                if lead.is_none() && trail.is_some() {
                    if following_blood {
                        bot.investigation.give_up();
                    } else {
                        bot.trail.give_up();
                    }
                } else if lead.is_none() && sweep.is_some() {
                    bot.sweeping.give_up(tick);
                }
            }
            if let Some(goal) = loot
                && memory.is_some()
            {
                if matches!(goal, objectives::LootTarget::Container(_)) {
                    bot.case_approach.retry();
                    bot.case_goal = None;
                    bot.pursuit.reset_progress();
                    bot.route.retarget();
                } else {
                    bot.pursuit.ignore(goal, tick);
                }
                bot.route.clear_route();
            }
        }
    }
    // A queue can cover the last corner before a charger or exit. Let each
    // runner approach from its own lane when the entire final leg is clear.
    if ctx.settings.avoidance
        && contestant
        && matches!(goal_kind, GoalKind::Charger | GoalKind::Exit)
        && let [corner, end] = bot.route.route.as_slice()
        && *end == target
        && distance(pos, *corner) <= 2.0 * ctx.radius(id)
        && distance(pos, target) <= dynamic::RANGE
        && dynamic::known_segment(ctx, id, pos, target, ctx.clearance(id))
        && ctx.swept_clear(Some(id), pos, target, ctx.clearance(id))
    {
        bot.route.route.remove(0);
    }
    let direct = distance(pos, target) < 55.0 && ctx.line(pos, target);
    let waypoint = if search.is_some() && hunter_station.is_none()
        || direct
            && (case_goal.is_none() && !escaping
                || ctx.swept_clear(Some(id), pos, target, ctx.clearance(id)))
    {
        target
    } else {
        while let Some(&point) = bot.route.route.first() {
            let next = bot.route.route.get(1).copied().unwrap_or(target);
            if !passed(ctx, id, pos, point, next) {
                break;
            }
            bot.route.route.remove(0);
        }
        bot.route.route.first().copied().unwrap_or(target)
    };
    let [mut dx, mut dy] = [waypoint[0] - pos[0], waypoint[1] - pos[1]];
    let mut fled = false;
    const FLEE_RADIUS: f64 = 170.0;
    const FLEE_LOOKAHEAD: f64 = 90.0;
    let hunter = (contestant && !escaping)
        .then(|| {
            ctx.settings
                .roster
                .iter()
                .filter_map(|&RosterBot { actor: other, .. }| {
                    if other.kind != ActorKind::Gladiator
                        || ctx.view.state.actors[&other].presence != Presence::Active
                    {
                        return None;
                    }
                    let at = ctx.point(other)?;
                    let d = distance(pos, at);
                    let radius = if bot.flee_from == Some(other) {
                        FLEE_RADIUS + FLEE_LOOKAHEAD
                    } else {
                        FLEE_RADIUS
                    };
                    (d < radius && ctx.visible(id, other)).then_some((other, at, d))
                })
                .min_by(|a, b| a.2.total_cmp(&b.2))
        })
        .flatten();
    bot.flee_from = hunter.map(|(other, ..)| other);
    if let Some((_, hunter, distance_to_hunter)) = hunter.filter(|&(_, at, _)| {
        let reach = (FLEE_LOOKAHEAD / hypot(dx, dy).max(1.0)).min(1.0);
        let ahead = [pos[0] + dx * reach, pos[1] + dy * reach];
        distance(at, closest(at, pos, ahead)) < FLEE_RADIUS
    }) {
        let away = atan2(pos[1] - hunter[1], pos[0] - hunter[0]);
        let length = hypot(dx, dy).max(1.0);
        let too_close = distance_to_hunter < FLEE_RADIUS;
        let mut best = f64::NEG_INFINITY;
        let mut motion = None;
        for offset in [0.0, -0.5, 0.5, -1.0, 1.0, -1.5, 1.5] {
            let (x, y) = (cos(away + offset), sin(away + offset));
            let at = [pos[0] + x * FLEE_LOOKAHEAD, pos[1] + y * FLEE_LOOKAHEAD];
            // Outside the danger radius, skirt it in the direction of the route.
            let separation = if too_close { distance(at, hunter) } else { 0.0 };
            let score = separation + (x * dx + y * dy) / length * 15.0
                - if at[0] < ctx.wall() + 100.0 {
                    1000.0
                } else {
                    0.0
                };
            if score > best
                && occupy(ctx, at, ctx.rules.sizes.actor(id).hurt, false)
                && reach_clear_with_gates(
                    ctx.view.sight,
                    ctx.view.sight_gates,
                    (pos[0], pos[1]),
                    (at[0], at[1]),
                    |i| ctx.gate_open(i),
                )
                .0
            {
                best = score;
                motion = Some([x * 9.0, y * 9.0]);
            }
        }
        if let Some([x, y]) = motion {
            (dx, dy) = (x, y);
            fled = true;
        }
    }
    let mut evading = urgent;
    if let Some([bx, by]) = (!escaping)
        .then(|| barrels::flee(ctx, id, pos, [dx, dy]))
        .flatten()
    {
        (dx, dy) = (bx, by);
        fled = true;
        evading = true;
    } else if contestant && !escaping {
        let mut destination = [pos[0] + dx, pos[1] + dy];
        if !fled {
            destination = silk::waypoint(ctx, id, pos, destination);
        }
        if let Some(safer) = dangers.steer(ctx, id, pos, destination) {
            destination = safer;
            fled = true;
        }
        (dx, dy) = (destination[0] - pos[0], destination[1] - pos[1]);
    }
    let outcome = bot.detour.waypoint(
        ctx,
        id,
        index,
        dynamic::Waypoint {
            pos,
            destination: [pos[0] + dx, pos[1] + dy],
            route_generation: bot.route.generation,
        },
        detour_edges,
    );
    if let Some((at, avoid_r)) = outcome.blocked_retreat {
        bot.route.try_alternate_around(at, avoid_r, tick);
    }
    let next = outcome.point;
    (dx, dy) = (next[0] - pos[0], next[1] - pos[1]);
    // Whether E here would start a channel at a charger or an exit, within the given reaches.
    let channel_in_reach = |charger: f64, exit: f64| {
        contestant
            && (equipment.cell_chargeable
                && ctx.view.state.stations.values().any(|s| {
                    s.kind == StationKind::Charging
                        && distance(pos, s.position) < charger
                        && ctx.line(pos, s.position)
                })
                || equipment.cell.is_some_and(|charge| charge >= 1)
                    && ctx.view.state.exits.iter().any(|e| {
                        e.slots > 0 && distance(pos, e.position) < exit && ctx.line(pos, e.position)
                    }))
    };
    // Stand at a charger or an exit to channel there. A nomination masks targetless selection, so keep the charging
    // priority from InteractionRules::select when a loot target is nominated.
    let charger_reach = if nomination.is_some() {
        ctx.view.reaches().of(Reach::Charge, id)
    } else {
        55.0
    };
    if start_exit || !escaping && !threatened && !evading && channel_in_reach(charger_reach, 55.0) {
        input.interact = true;
        if start_exit {
            input.target = Some(Target::Extraction);
        }
        bot.trace = Some(BotTrace {
            tick,
            pos,
            goal_kind,
            goal_id,
            target,
            leg: leg_goal,
            waypoint,
            steered: next,
            route_gen: bot.route.generation,
            route_status,
            blocked_retreat: outcome.blocked_retreat.is_some(),
            flee: fled,
            interacting: true,
            has_plan: bot.route.has_plan(),
            route_cleared: false,
            movement: input.movement,
        });
        return input;
    }
    if contestant {
        input.reload = !swapping_weapon && equipment.reload(ctx, actor, nearest.is_none());
    }
    input.transit = transit;
    let length = hypot(dx, dy).max(9.0);
    if evading && equipment.kit_start {
        input.utility_slot = None;
    }
    input.movement = if equipment.kit_start && !evading {
        [0.0, 0.0]
    } else {
        [dx / length, dy / length]
    };
    input.aim = Some(match nearest {
        Some((_, at, _)) => atan2(at[1] - pos[1], at[0] - pos[0]),
        None if dx == 0.0 && dy == 0.0 => actor.aim,
        None => atan2(dy, dx),
    });
    let closed_gate = ctx
        .view
        .state
        .gates
        .iter()
        .filter(|(_, g)| {
            !g.open
                && (!escaping || !g.locked || actor.inventory.keys > 0)
                && distance(pos, g.position) < ctx.view.reaches().of(Reach::Gate, id)
        })
        .min_by(|a, b| distance(pos, a.1.position).total_cmp(&distance(pos, b.1.position)))
        .map(|(&gate, _)| gate);
    if escaping {
        // Wait for the knowledge planner when the safe point is beyond current reach.
        // An empty or failed search must never become a straight line through a building.
        if ctx.navigation.is_some()
            && bot.route.route.is_empty()
            && (!ctx.visible_point(pos, target)
                || !ctx.swept_clear(Some(id), pos, target, ctx.clearance(id)))
        {
            input.movement = [0.0, 0.0];
        }
        input.target = closed_gate.map(Target::Gate);
        input.interact = closed_gate.is_some();
        input.aim = Some(atan2(dy, dx));
        if contestant {
            // Keep the clear-line dash. Give combat tools no target.
            tools::choose(
                ctx,
                id,
                actor,
                &tools::Situation {
                    pos,
                    heading: input.movement,
                    nearest: None,
                    threatened: false,
                    kit_start: false,
                },
                &mut input,
            );
        }
        bot.trace = Some(BotTrace {
            tick,
            pos,
            goal_kind,
            goal_id,
            target,
            leg: leg_goal,
            waypoint,
            steered: next,
            route_gen: bot.route.generation,
            route_status,
            blocked_retreat: outcome.blocked_retreat.is_some(),
            flee: true,
            interacting: input.interact,
            has_plan: bot.route.has_plan(),
            route_cleared: false,
            movement: input.movement,
        });
        return input;
    }
    if let (Some(roster), Some(kit), Some(hunter)) =
        (&ctx.rules.rules.gladiators, actor.kit, &actor.hunter)
    {
        let seen = nearest.filter(|&(_, at, _)| {
            ctx.line(pos, at) && (kit != Kit::Brawler || !gladiators::wall_between(ctx, pos, at))
        });
        let marks = seen.map_or(0, |(enemy, _, _)| {
            ctx.view.state.actors[&enemy].marks_from(id)
        });
        // A rivet can graze the outside of the runner's hurt disc.
        let mut reach = roster.profile(kit).range;
        let spike_range = roster.tuning.ice.freeze.map(|ice| ice.spike_range);
        if kit == Kit::Frost && spike_range.is_none() {
            reach += ctx.rules.sizes.contestant.hurt;
        }
        gladiators::combat(
            actor,
            seen.map(|(_, _, d)| d),
            reach,
            tick,
            marks,
            spike_range,
            &mut input,
        );
        if let (Some(tank), Some(left)) = (roster.tuning.ice.tank, hunter.coolant) {
            // Bank a spike before committing Cold front or starting another full freeze.
            input.skill &= left >= tank.spike_cost;
            input.ultimate &= left >= tank.spike_cost;
            let pulses = u32::from(super::gladiators::Frost::FULL.saturating_sub(marks));
            let reserve = tank
                .spike_cost
                .saturating_add(tank.spray_cost.saturating_mul(pulses));
            input.attack &= left >= reserve.min(tank.capacity)
                && !input.ultimate
                && tick >= hunter.ultimate_until;
        }
        if kit == Kit::Hook && input.skill {
            let aim = seen
                .and_then(|target| gladiators::tow_aim(ctx, id, pos, target, previous_sighting));
            input.skill = aim.is_some();
            if let Some(angle) = aim {
                input.aim = Some(angle);
                input.attack = false;
            }
        } else if kit == Kit::Brawler
            && input.attack
            && let Some((_, at, d)) = seen
            && d <= reach
        {
            let thrust = input.ultimate || hunter.lunges > 0 || tick < hunter.boost_until;
            let speed = if thrust {
                roster.tuning.punch.dash_speed
            } else {
                0.0
            };
            input.aim = input
                .aim
                .map(|angle| gladiators::slam_aim(ctx, at, angle, d, speed));
        }
    } else if let Some((enemy, at, d)) = nearest {
        let ally_in_line = contestant && ally_in_line(ctx, id, enemy, pos, at);
        let attack_range = if contestant {
            attack_range(ctx, actor, input.slot.unwrap_or(actor.inventory.selected))
        } else {
            ctx.view
                .reaches()
                .between(Reach::Melee, id.kind, enemy.kind)
        };
        input.attack = !ally_in_line && d < attack_range && ctx.line(pos, at);
        // A kit skill is tried a margin inside its reach, which an edge basis widens with both bodies.
        input.skill = d < if !contestant && actor.kit == Some(Kit::Specter) {
            ctx.view
                .reaches()
                .between(Reach::Specter, id.kind, enemy.kind)
                - SPECTER_SKILL_MARGIN
        } else {
            ctx.view
                .reaches()
                .between(Reach::Warden, id.kind, enemy.kind)
                - WARDEN_SKILL_MARGIN
        };
    }
    if contestant {
        tools::choose(
            ctx,
            id,
            actor,
            &tools::Situation {
                pos,
                heading: [dx, dy],
                nearest,
                threatened,
                kit_start: equipment.kit_start,
            },
            &mut input,
        );
        if !input.skill
            && let Some(bpos) = barrels::target_barrel(
                ctx,
                id,
                actor,
                pos,
                input.slot.unwrap_or(actor.inventory.selected),
                nearest,
            )
        {
            input.aim = Some(atan2(bpos[1] - pos[1], bpos[0] - pos[0]));
            input.attack = true;
        }
    }
    if nomination.is_some() {
        let extracting = equipment.cell.is_some_and(|charge| charge >= 1)
            && ctx.view.state.exits.iter().any(|exit| {
                exit.slots > 0
                    && memory.is_none_or(|m| {
                        ctx.cell_at(exit.position)
                            .is_some_and(|cell| m.discovered.contains(&cell))
                    })
                    && distance(pos, exit.position) < ctx.view.reaches().of(Reach::Extraction, id)
                    && ctx.line(pos, exit.position)
            });
        if !extracting {
            input.target = nomination;
        }
    }
    // With a threat in sight or while evading a hazard, an untargeted E could start a channel: the core prefers
    // one over a gate, and checks reach from where the bot ends the tick, which may be in reach though it starts
    // outside. So E then names what it is for, a nominated item or case or a closed gate, or is not pressed (B-04, B-14).
    input.interact = if threatened || evading {
        if input.target.is_none() {
            input.target = closed_gate.map(Target::Gate);
        }
        input.target.is_some()
    } else {
        contestant || pos[0] < ctx.wall() + 200.0 || closed_gate.is_some()
    };
    bot.trace = Some(BotTrace {
        tick,
        pos,
        goal_kind,
        goal_id,
        target,
        leg: leg_goal,
        waypoint,
        steered: next,
        route_gen: bot.route.generation,
        route_status,
        blocked_retreat: outcome.blocked_retreat.is_some(),
        flee: fled,
        interacting: input.interact,
        has_plan: bot.route.has_plan(),
        route_cleared: false,
        movement: input.movement,
    });
    input
}

/// Below this share of its base, a contestant's burnt maximum health makes it cautious (B-08). An agent's placeholder.
/// How far inside the warden and specter reaches a gladiator bot tries its kit skill: 125 and 320 under the shipped
/// centre reaches of 130 and 450.
const WARDEN_SKILL_MARGIN: f64 = 5.0;
const SPECTER_SKILL_MARGIN: f64 = 130.0;
const BURNT_CAUTION: f64 = 0.75;

/// Whether burn has cut the maximum health below [`BURNT_CAUTION`] of what it would be without burn (B-08).
fn burnt_low(vitals: &Vitals) -> bool {
    vitals.burnt > 0.0 && vitals.health.max < BURNT_CAUTION * (vitals.health.max + vitals.burnt)
}

/// Whether a contestant shooting from `pos` at `enemy` at `at` would cross another active contestant.
fn ally_in_line(ctx: &Context<'_>, id: ActorId, enemy: ActorId, pos: Point, at: Point) -> bool {
    ctx.settings
        .roster
        .iter()
        .any(|&RosterBot { actor: other, .. }| {
            if other == id
                || other == enemy
                || other.kind != ActorKind::Contestant
                || ctx.view.state.actors[&other].presence != Presence::Active
            {
                return false;
            }
            let Some(other) = ctx.point(other) else {
                return false;
            };
            let (nx, ny) = (at[0] - pos[0], at[1] - pos[1]);
            let t = ((other[0] - pos[0]) * nx + (other[1] - pos[1]) * ny) / (nx * nx + ny * ny);
            t > 0.0
                && t < 1.0
                && hypot(other[0] - pos[0] - t * nx, other[1] - pos[1] - t * ny) < 28.0
        })
}

/// Whether another active contestant (excluding `id` and `enemy`) stands inside a blast of `radius`
/// centred at `origin` (shared by B-10 throwables and B-14 explosive barrels).
fn contestant_in_blast(
    ctx: &Context<'_>,
    id: ActorId,
    enemy: ActorId,
    origin: Point,
    radius: f64,
) -> bool {
    ctx.settings
        .roster
        .iter()
        .any(|&RosterBot { actor: other, .. }| {
            other != id
                && other != enemy
                && other.kind == ActorKind::Contestant
                && ctx.view.state.actors[&other].presence == Presence::Active
                && ctx
                    .point(other)
                    .is_some_and(|p| distance(p, origin) <= radius + ctx.radius(other))
        })
}

/// How far a contestant fires with the item in `slot`: an SMG's shot reach, otherwise 450.
fn attack_range(ctx: &Context<'_>, actor: &Actor, slot: u8) -> f64 {
    match actor
        .inventory
        .slots
        .get(slot as usize)
        .copied()
        .flatten()
        .map(|item| item.equipment)
    {
        Some(Equipment {
            kind:
                EquipmentKind::Firearm {
                    kind: WeaponKind::Smg,
                    ..
                },
            quality,
        }) => {
            let shot = &ctx
                .rules
                .items
                .catalogue
                .weapon_at_tier(WeaponKind::Smg, quality)
                .shot;
            (shot.speed * f64::from(shot.life)).min(450.0)
        }
        _ => 450.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hazard_repro(id: ActorId) {
        let enemy = if id.kind == ActorKind::Contestant {
            hunter(0)
        } else {
            contestant(0)
        };
        let (inputs, game) = plan(
            &Combat::default(),
            &[(id, false, true), (enemy, false, true)],
            false,
            19,
            |scenario| {
                scenario.state.hazard_x = Some(350.0);
                scenario.state.exits.push(Extraction {
                    position: [100.0, 200.0],
                    slots: 1,
                });
                place(scenario, id, [300.0, 200.0], record(true));
                place(scenario, enemy, [150.0, 200.0], record(false));
            },
            |game| game.bots.settings.hazard_escape = true,
        );
        let trace = game.bots.actors[&id].trace.as_ref().unwrap();
        eprintln!(
            "role={:?} tick={} goal={} target={:?} leg={:?} movement={:?} route={:?}",
            id.kind,
            trace.tick,
            trace.goal_kind as u8,
            trace.target,
            trace.leg,
            inputs[0].movement,
            game.bots.route(id)
        );
        assert!(
            trace.target[0] > 550.0,
            "hazard escape outranks the existing goal"
        );
        assert!(!inputs[0].attack && !inputs[0].skill && !inputs[0].interact);
    }

    #[test]
    fn hazard_escape_contestant_repro() {
        hazard_repro(contestant(0));
    }

    #[test]
    fn hazard_escape_gladiator_repro() {
        hazard_repro(hunter(0));
    }

    #[test]
    fn hazard_escape_interrupts_charging_and_skips_healing_near_the_wall() {
        let id = contestant(0);
        for channel in [
            None,
            Some(ChannelTarget::Kit),
            Some(ChannelTarget::Station(StationId(0))),
        ] {
            let (inputs, game) = plan(
                &Combat::default(),
                &[(id, false, true)],
                false,
                19,
                |scenario| {
                    scenario.state.hazard_x = Some(200.0);
                    scenario.state.stations.insert(
                        StationId(0),
                        Station {
                            kind: StationKind::Charging,
                            position: [300.0, 200.0],
                        },
                    );
                    let mut actor = record(true);
                    actor.vitals.health.current = 30.0;
                    actor.inventory.slots[0] = battery(ItemId(1), 0);
                    actor.inventory.slots[1] = medkit();
                    actor.channel = channel.map(|target| Channel {
                        target,
                        cell: if target == ChannelTarget::Kit {
                            ItemId(10)
                        } else {
                            ItemId(1)
                        },
                        started: 0,
                    });
                    place(scenario, id, [300.0, 200.0], actor);
                },
                |game| game.bots.settings.hazard_escape = true,
            );
            assert_eq!(
                game.bots.actors[&id].trace.as_ref().unwrap().goal_kind as u8,
                GoalKind::HazardEscape as u8
            );
            assert!(inputs[0].movement[0] > 0.0);
            assert_eq!(inputs[0].utility_slot, None);
            assert!(!inputs[0].interact);
        }
    }

    #[test]
    fn chase_uses_last_visible_position_until_reached_or_expired() {
        let runner = ActorId {
            kind: ActorKind::Contestant,
            seat: 0,
        };
        let mut memory = None;
        let at = [100.0, 0.0];
        let chase = Some((runner, at));
        assert_eq!(
            LastSeen::chase(&mut memory, Some((runner, at, 100.0)), [0.0, 0.0], 1),
            chase
        );
        assert_eq!(LastSeen::chase(&mut memory, None, [0.0, 0.0], 60), chase);
        assert_eq!(LastSeen::chase(&mut memory, None, [0.0, 0.0], 61), None);
        LastSeen::chase(&mut memory, Some((runner, at, 100.0)), [0.0, 0.0], 62);
        assert_eq!(LastSeen::chase(&mut memory, None, [80.0, 0.0], 63), None);

        let hunter = hunter(0);
        let mut planner = Planner::default();
        let bot = planner.actors.entry(hunter).or_default();
        LastSeen::chase(&mut bot.last_seen, Some((runner, at, 100.0)), [0.0; 2], 64);
        planner.clear_route(hunter);
        assert!(planner.actors[&hunter].last_seen.is_none());
    }

    #[test]
    fn crossing_relabels_use_the_rank_after_each_binding() {
        let [a, b, c, d] = [0, 1, 2, 3].map(|seat| ActorId {
            kind: ActorKind::Contestant,
            seat,
        });
        let mut game = Scenario::default().start(1, 10);
        game.bots = Planner::new(
            Settings {
                roster: [a, b, c, d]
                    .into_iter()
                    .enumerate()
                    .map(|(rank, id)| RosterBot::new(id, false, true, rank))
                    .collect(),
                ..Settings::default()
            },
            0.0,
            None,
        );
        let relabel = |actor, rank| {
            Inbound::Observation(Observation::Join {
                actor,
                kit: None,
                bot_label: Some(BotLabel {
                    rank,
                    opportunistic: true,
                }),
            })
        };

        // [a, b, c, d] -> [b, c, a, d] -> [c, a, d, b].
        // Using a's final rank (1) for its observation would swap a and c.
        collect(
            &mut game,
            &Combat::default(),
            1,
            &[relabel(a, 2), relabel(b, 3)],
        );
        assert_eq!(game.bots.lexical, [c, a, d, b]);
        assert!(game.bots.settings.roster[0].opportunistic);
        assert!(game.bots.settings.roster[1].opportunistic);
    }

    #[test]
    fn a_contestant_heads_for_the_nearest_exit_it_has_discovered_and_not_seen_spent() {
        let exits = [[1000.0, 100.0], [3000.0, 100.0], [5000.0, 100.0]];
        standing_in(
            [6000.0, 200.0],
            BTreeMap::new(),
            &[[100.0, 100.0]],
            Vec::new(),
            0,
            |scenario| {
                scenario.state.exits = exits
                    .iter()
                    .enumerate()
                    .map(|(i, &position)| Extraction {
                        position,
                        slots: u32::from(i != 1),
                    })
                    .collect();
            },
            |ctx, _| {
                let from = [100.0, 100.0];
                let unseen = |_: usize| false;
                // Only the farthest is known: it, not the nearer unknown one.
                assert_eq!(
                    ctx.known_exit_from(from, |at| at == exits[2], unseen),
                    exits[2]
                );
                // A known exit seen spent is passed over for the nearest not seen spent.
                assert_eq!(
                    ctx.known_exit_from(from, |at| at == exits[1], |i| i == 1),
                    exits[0]
                );
                // Spent but not seen so: the contestant cannot tell, so it still heads there (15).
                assert_eq!(
                    ctx.known_exit_from(from, |at| at == exits[1], unseen),
                    exits[1]
                );
                // Nothing known: the nearest not seen spent, which the bot explores toward.
                assert_eq!(ctx.known_exit_from(from, |_| false, |i| i == 0), exits[1]);
            },
        );
    }

    pub(super) fn contestant(seat: u32) -> ActorId {
        ActorId {
            kind: ActorKind::Contestant,
            seat,
        }
    }

    /// A match of contestants standing at `places` (seat order), with solid props, and the planner context over it
    /// (the ground the local steering rules read), for the rules that are pure functions of a `Context`.
    pub(super) fn standing<R>(
        places: &[Point],
        props: Vec<crate::swept::Shape>,
        tick: Tick,
        f: impl FnOnce(&Context<'_>, &[ActorId]) -> R,
    ) -> R {
        standing_on([0.0, 0.0], BTreeMap::new(), places, props, tick, f)
    }

    /// The same, on a map `size` square-cornered at the origin, where each contestant remembers `memory`.
    pub(super) fn standing_on<R>(
        size: Point,
        memory: BTreeMap<ActorId, Memory>,
        places: &[Point],
        props: Vec<crate::swept::Shape>,
        tick: Tick,
        f: impl FnOnce(&Context<'_>, &[ActorId]) -> R,
    ) -> R {
        standing_in(size, memory, places, props, tick, |_| {}, f)
    }

    /// The same, with `arrange` given the scenario before it starts: its gates and their sight set, say.
    pub(super) fn standing_in<R>(
        size: Point,
        memory: BTreeMap<ActorId, Memory>,
        places: &[Point],
        props: Vec<crate::swept::Shape>,
        tick: Tick,
        arrange: impl FnOnce(&mut Scenario),
        f: impl FnOnce(&Context<'_>, &[ActorId]) -> R,
    ) -> R {
        use crate::physics::{BodyParams, KIND_ACTOR, SHAPE_CIRCLE};
        let ids: Vec<ActorId> = (0..places.len() as u32).map(contestant).collect();
        let mut scenario = Scenario::default();
        arrange(&mut scenario);
        if size[0] > 0.0 {
            scenario.bounds([0.0, 0.0], size);
        }
        for (&id, &at) in ids.iter().zip(places) {
            scenario.state.actors.insert(
                id,
                Actor {
                    presence: Presence::Active,
                    kit: None,
                    level: 1,
                    kills: 0,
                    vitals: Vitals::new(Pool::new(100.0, 100.0), Pool::new(0.0, 75.0)),
                    aim: 0.0,
                    view_lag: 0,
                    inventory: Inventory::default(),
                    channel: None,
                    respawn_at: None,
                    transit: None,
                    bot: true,
                    aggression: None,
                    deadlines: Deadlines::default(),
                    hunter: None,
                    frost: Vec::new(),
                    launched_by: None,
                    slam_at: 0,
                    projector: None,
                    dash: None,
                    fling: None,
                    statuses: BTreeMap::new(),
                },
            );
            scenario.body(
                BodyId::Actor(id),
                BodySpec {
                    params: BodyParams {
                        kind: KIND_ACTOR,
                        map_geometry: false,
                        pose: [at[0], at[1], 0.0, 0.0, 0.0, 0.0],
                        material: [1.0, 0.0, 0.0],
                        damping: [Some(0.0); 2],
                        groups: 0xffff_ffff,
                    },
                    shape: SHAPE_CIRCLE,
                    dimensions: [12.0, 0.0],
                    vertices: Vec::new(),
                    speed_limit: 1_000.0,
                    tip_radius: 0.0,
                },
            );
        }
        let game = scenario.start(1, 10);
        let mut bodies = game.bodies.before_solve();
        bodies.solid_props = &props;
        let (planner, rules) = (Planner::default(), Combat::default());
        let ctx = Context {
            view: game.view(tick),
            bodies: &bodies,
            actor_bodies: &game.bodies,
            memory: &memory,
            cues: &game.cues,
            settings: &planner.settings,
            lexical: &ids,
            rules: &rules,
            covers: None,
            navigation: None,
            entry_x: 0.0,
        };
        f(&ctx, &ids)
    }

    #[test]
    fn a_bot_turns_short_of_a_waypoint_only_within_the_margin_of_the_next_leg() {
        // A leg runs along a wall at x 200, so its corner is a body's clearance (14) from it. A contestant's
        // body is 12, so the planner keeps 2 beyond it (#473 review).
        let (corner, end) = ([186.0, 100.0], [186.0, 900.0]);
        let turns = |wall: [f64; 4], at: Point| {
            standing_in(
                [1200.0, 1200.0],
                BTreeMap::new(),
                &[at],
                Vec::new(),
                0,
                |scenario| {
                    scenario.static_box(0, wall, false);
                },
                |ctx, ids| passed(ctx, ids[0], at, corner, end),
            )
        };
        // 10 off the leg: the first stretch of it is clear, but the leg along the wall is beyond the margin.
        assert!(!turns([200.0, 300.0, 100.0, 300.0], [196.0, 100.0]));
        assert!(
            turns([200.0, 300.0, 100.0, 300.0], [187.5, 106.0]),
            "within the margin it turns"
        );
        assert!(
            turns([200.0, 300.0, 100.0, 300.0], [187.5, 100.0]),
            "on the waypoint it has arrived"
        );
        assert!(
            !turns([200.0, 300.0, 100.0, 300.0], [186.0, 130.0]),
            "far from the waypoint it keeps going"
        );
        // Within the margin, a body pressing the next leg's first stretch into a wall does not turn.
        assert!(!turns([190.0, 110.0, 100.0, 300.0], [187.5, 106.0]));
    }

    #[test]
    fn collect_shares_route_allowance_across_repairs_and_sliced_searches_in_roster_order() {
        use crate::physics::{BodyParams, KIND_ACTOR, SHAPE_CIRCLE};
        let (cols, rows, gate_col) = (39, 35, 35);
        let width = cols as f64 * 192.0;
        let height = rows as f64 * 192.0;
        let nav =
            RuntimeNavigation::for_cells(cols, rows, 1, |col, _| (col == gate_col).then_some(0));
        let start = [(gate_col - 1) as f64 * 192.0 + 96.0, 17.0 * 192.0 + 96.0];
        let gate_at = [gate_col as f64 * 192.0 + 96.0, 17.0 * 192.0 + 96.0];
        let exit = [(cols - 1) as f64 * 192.0 + 96.0, 17.0 * 192.0 + 96.0];

        let ids = [contestant(0), contestant(1), contestant(2)];
        let mut scenario = Scenario::default();
        scenario.bounds([0.0, 0.0], [width, height]);
        scenario.state.exits = vec![Extraction {
            position: exit,
            slots: 3,
        }];
        scenario.state.gates.insert(
            GateId(0),
            Gate {
                building: None,
                open: true,
                locked: false,
                door: true,
                position: gate_at,
            },
        );
        let empty_grid = [0, 0, 0, 0, 0];
        scenario.discovery(
            crate::discovery::DiscoveryMap::new(
                &[cols as f64, rows as f64, 192.0, 1200.0, 800.0, 4000.0],
                &vec![1; cols * rows],
                &[],
                &[],
                &[],
                &[],
            ),
            SightIndex::new(&[], &empty_grid, &[], &[0], &empty_grid),
            GateSet::new(&[], &[0], &[], &empty_grid),
        );
        let open_doors = BTreeMap::from([(
            GateId(0),
            DoorMemory {
                open: true,
                locked: false,
            },
        )]);
        for (i, &id) in ids.iter().enumerate() {
            let mut inventory = Inventory::default();
            let cell = ItemId(i as u32 + 1);
            inventory.slots[0] = Some(CarriedItem {
                id: cell,
                lineage: cell,
                equipment: Equipment {
                    kind: EquipmentKind::Cell {
                        charge: 100,
                        capacity: 0,
                    },
                    quality: 1,
                },
            });
            scenario.state.actors.insert(
                id,
                Actor {
                    presence: Presence::Active,
                    kit: None,
                    level: 1,
                    kills: 0,
                    vitals: Vitals::new(Pool::new(100.0, 100.0), Pool::new(0.0, 75.0)),
                    aim: 0.0,
                    view_lag: 0,
                    inventory,
                    channel: None,
                    respawn_at: None,
                    transit: None,
                    bot: true,
                    aggression: None,
                    deadlines: Deadlines::default(),
                    hunter: None,
                    frost: Vec::new(),
                    launched_by: None,
                    slam_at: 0,
                    projector: None,
                    dash: None,
                    fling: None,
                    statuses: BTreeMap::new(),
                },
            );
            scenario.body(
                BodyId::Actor(id),
                BodySpec {
                    params: BodyParams {
                        kind: KIND_ACTOR,
                        map_geometry: false,
                        pose: [start[0], start[1], 0.0, 0.0, 0.0, 0.0],
                        material: [1.0, 0.0, 0.0],
                        damping: [Some(0.0); 2],
                        groups: 0xffff_ffff,
                    },
                    shape: SHAPE_CIRCLE,
                    dimensions: [12.0, 0.0],
                    vertices: Vec::new(),
                    speed_limit: 1_000.0,
                    tip_radius: 0.0,
                },
            );
            scenario.know(id, 0..(cols * rows) as u32, open_doors.clone());
        }

        let rules = Combat::default();
        let mut game = scenario.start(1, 50);
        game.bots = Planner::new(
            Settings {
                roster: ids
                    .into_iter()
                    .enumerate()
                    .map(|(rank, id)| RosterBot::new(id, false, true, rank))
                    .collect(),
                ..Settings::default()
            },
            0.0,
            None,
        );
        game.bots.map.navigation = Some(nav);

        // Schedule each bot once so all three hold an open route through GateId(0).
        for tick in [18, 19, 20] {
            game.tick = tick;
            collect(&mut game, &rules, tick + 1, &[]);
        }
        let initial_gens: Vec<_> = ids
            .iter()
            .map(|id| {
                let bot = &game.bots.actors[id];
                assert!(!bot.route.route.is_empty());
                assert_eq!(bot.route.pending_expansions(), None);
                bot.route.generation
            })
            .collect();

        // Close the door in every bot's memory so all three seek a repair on the next tick.
        for &id in &ids {
            game.memory.get_mut(&id).unwrap().gates.insert(
                GateId(0),
                DoorMemory {
                    open: false,
                    locked: true,
                },
            );
        }

        // Unscheduled tick 21:
        // - bot 0 exhausts its 500-expansion repair and spends 2000 on its sliced search (500 left);
        // - bot 1 exhausts its 500-expansion repair (0 left) and queues its search with 0 expansions;
        // - bot 2 defers its repair because remaining allowance < 500.
        game.tick = 21;
        collect(&mut game, &rules, 22, &[]);
        let [b0, b1, b2] = ids.map(|id| &game.bots.actors[&id]);
        assert!(b0.route.is_stale());
        assert_eq!(b0.route.pending_expansions(), Some(2_000));
        assert!(b1.route.is_stale());
        assert_eq!(b1.route.pending_expansions(), Some(0));
        assert!(!b2.route.is_stale());
        assert_eq!(b2.route.pending_expansions(), None);
        for (i, &id) in ids.iter().enumerate() {
            assert_eq!(game.bots.actors[&id].route.generation, initial_gens[i]);
        }

        // Next tick (fresh 3000 allowance):
        // - bot 0 finishes its search (450 remaining of 2450 triangles, 2550 left);
        // - bot 1 advances one 2000-expansion slice (550 left);
        // - bot 2 now runs its 500-expansion repair and spends the remaining 50 on its search.
        game.tick = 22;
        collect(&mut game, &rules, 23, &[]);
        let [b0, b1, b2] = ids.map(|id| &game.bots.actors[&id]);
        assert_eq!(b0.route.pending_expansions(), None);
        assert_eq!(b0.route.generation, initial_gens[0] + 1);
        assert_eq!(b1.route.pending_expansions(), Some(2_000));
        assert!(b2.route.is_stale());
        assert_eq!(b2.route.pending_expansions(), Some(50));
    }

    #[test]
    fn a_nearer_hunter_takes_priority_over_the_remembered_flee_target() {
        let runner = contestant(0);
        let remembered = hunter(0);
        let nearer = hunter(1);
        let (inputs, game) = plan(
            &Combat::default(),
            &[
                (runner, false, false),
                (remembered, false, false),
                (nearer, false, false),
            ],
            false,
            1,
            |scenario| {
                scenario.state.exits.push(Extraction {
                    position: [1200.0, 200.0],
                    slots: 1,
                });
                place(scenario, runner, [400.0, 200.0], record(true));
                place(scenario, remembered, [180.0, 200.0], record(false));
                place(scenario, nearer, [460.0, 200.0], record(false));
            },
            |game| game.bots.actors.entry(runner).or_default().flee_from = Some(remembered),
        );
        let bot = &game.bots.actors[&runner];
        assert_eq!(bot.flee_from, Some(nearer));
        assert!(bot.trace.unwrap().flee);
        assert!(inputs[0].movement[0] < 0.0);
    }

    #[test]
    fn bot_flee_occupancy_sees_gate_changes_from_the_previous_tick() {
        use crate::physics::{
            BodyParams, KIND_ACTOR, KIND_STATIC, SHAPE_BOX, SHAPE_CIRCLE, STATIC_GROUP,
        };
        let bot_id = contestant(0);
        let hunter_id = ActorId {
            kind: ActorKind::Gladiator,
            seat: 0,
        };
        let gate = GateId(0);
        let mut scenario = Scenario::default();
        scenario.bounds([0.0, 0.0], [600.0, 400.0]);
        scenario.state.actors.insert(
            bot_id,
            Actor {
                presence: Presence::Active,
                kit: Some(Kit::Warden),
                level: 1,
                vitals: Vitals::new(Pool::new(100.0, 100.0), Pool::new(0.0, 0.0)),
                aim: 0.0,
                view_lag: 0,
                inventory: Inventory::default(),
                channel: None,
                respawn_at: None,
                transit: None,
                bot: true,
                aggression: None,
                deadlines: Deadlines::default(),
                hunter: None,
                frost: Vec::new(),
                launched_by: None,
                slam_at: 0,
                projector: None,
                dash: None,
                fling: None,
                statuses: BTreeMap::new(),
                kills: 0,
            },
        );
        scenario.state.actors.insert(
            hunter_id,
            Actor {
                presence: Presence::Active,
                kit: Some(Kit::Warden),
                level: 1,
                vitals: Vitals::new(Pool::new(100.0, 100.0), Pool::new(0.0, 0.0)),
                aim: 0.0,
                view_lag: 0,
                inventory: Inventory::default(),
                channel: None,
                respawn_at: None,
                transit: None,
                bot: false,
                aggression: None,
                deadlines: Deadlines::default(),
                hunter: None,
                frost: Vec::new(),
                launched_by: None,
                slam_at: 0,
                projector: None,
                dash: None,
                fling: None,
                statuses: BTreeMap::new(),
                kills: 0,
            },
        );
        let actor_body = |x: f64, y: f64| BodySpec {
            params: BodyParams {
                kind: KIND_ACTOR,
                map_geometry: false,
                pose: [x, y, 0.0, 0.0, 0.0, 0.0],
                material: [1.0, 0.0, 0.0],
                damping: [Some(0.0); 2],
                groups: 0xffff_ffff,
            },
            shape: SHAPE_CIRCLE,
            dimensions: [12.0, 0.0],
            vertices: Vec::new(),
            speed_limit: 1_000.0,
            tip_radius: 0.0,
        };
        scenario.body(BodyId::Actor(bot_id), actor_body(200.0, 200.0));
        // Hunter immediately east forces flee motion west (offset 0.0 = toward x = 110, y = 200).
        scenario.body(BodyId::Actor(hunter_id), actor_body(300.0, 200.0));
        scenario.state.gates.insert(
            gate,
            Gate {
                building: None,
                open: false,
                locked: false,
                door: true,
                position: [110.0, 200.0],
            },
        );
        scenario.body(
            BodyId::Gate(gate),
            BodySpec {
                params: BodyParams {
                    kind: KIND_STATIC,
                    map_geometry: false,
                    pose: [110.0, 200.0, 0.0, 0.0, 0.0, 0.0],
                    material: [1.0, 0.0, 0.0],
                    damping: [None; 2],
                    groups: (STATIC_GROUP << 16) | 0x000f,
                },
                shape: SHAPE_BOX,
                dimensions: [20.0, 20.0],
                vertices: Vec::new(),
                speed_limit: f64::INFINITY,
                tip_radius: 0.0,
            },
        );

        let rules = Combat::default();
        let mut game = scenario.start(1, 20);
        game.bots = Planner::new(
            Settings {
                roster: vec![
                    RosterBot::new(bot_id, false, false, 0),
                    RosterBot::new(hunter_id, false, false, 1),
                ],
                ..Settings::default()
            },
            0.0,
            None,
        );

        // T1: gate at [110, 200] is closed, so direct west flee [110, 200] fails occupy and bot deflects (dy != 0).
        let cmds_closed = collect(&mut game, &rules, 1, &[]);
        let move_closed = cmds_closed[0].input.movement;
        assert!(
            move_closed[1].abs() > 0.1,
            "closed gate deflects flee: {move_closed:?}"
        );

        // Open gate in state + Rapier, simulating claims()/sync_gate at end of T1, and verify T2 sees it.
        game.state.gates.get_mut(&gate).unwrap().open = true;
        game.bodies.sync_gate(gate, true);
        let cmds_open = collect(&mut game, &rules, 2, &[]);
        let move_open = cmds_open[0].input.movement;
        assert!(
            move_open[0] < -0.9 && move_open[1].abs() < 1e-6,
            "opened gate allows straight west flee: {move_open:?}"
        );
    }

    #[test]
    fn a_contestant_channels_only_with_no_threat_in_sight() {
        use crate::physics::{BodyParams, KIND_ACTOR, SHAPE_CIRCLE};
        let bot_id = contestant(0);
        let hunter_id = ActorId {
            kind: ActorKind::Gladiator,
            seat: 0,
        };
        let cell = ItemId(1);
        let input = |threat: Option<ActorId>, channel: Option<Channel>| {
            let mut scenario = Scenario::default();
            scenario.bounds([0.0, 0.0], [600.0, 400.0]);
            scenario.state.exits = vec![Extraction {
                position: [230.0, 200.0],
                slots: 1,
            }];
            let actor = |bot, inventory, channel| Actor {
                presence: Presence::Active,
                kit: None,
                level: 1,
                kills: 0,
                vitals: Vitals::new(Pool::new(100.0, 100.0), Pool::new(0.0, 75.0)),
                aim: 0.0,
                view_lag: 0,
                inventory,
                channel,
                respawn_at: None,
                transit: None,
                bot,
                aggression: None,
                deadlines: Deadlines::default(),
                hunter: None,
                frost: Vec::new(),
                launched_by: None,
                slam_at: 0,
                projector: None,
                dash: None,
                fling: None,
                statuses: BTreeMap::new(),
            };
            let body = |x: f64| BodySpec {
                params: BodyParams {
                    kind: KIND_ACTOR,
                    map_geometry: false,
                    pose: [x, 200.0, 0.0, 0.0, 0.0, 0.0],
                    material: [1.0, 0.0, 0.0],
                    damping: [Some(0.0); 2],
                    groups: 0xffff_ffff,
                },
                shape: SHAPE_CIRCLE,
                dimensions: [12.0, 0.0],
                vertices: Vec::new(),
                speed_limit: 1_000.0,
                tip_radius: 0.0,
            };
            let mut inventory = Inventory::default();
            inventory.slots[0] = battery(cell, 1);
            scenario
                .state
                .actors
                .insert(bot_id, actor(true, inventory, channel));
            scenario.body(BodyId::Actor(bot_id), body(200.0));
            let mut roster = vec![RosterBot::new(bot_id, true, false, 0)];
            if let Some(other) = threat {
                scenario
                    .state
                    .actors
                    .insert(other, actor(false, Inventory::default(), None));
                // A rival stands within an opportunistic bot's reach for a fight (180 after tick 600).
                let x = if other.kind == ActorKind::Contestant {
                    350.0
                } else {
                    400.0
                };
                scenario.body(BodyId::Actor(other), body(x));
                roster.push(RosterBot::new(other, false, false, 1));
            }
            let mut game = scenario.start(1, 20);
            game.bots = Planner::new(
                Settings {
                    roster,
                    ..Settings::default()
                },
                0.0,
                None,
            );
            game.tick = 700;
            collect(&mut game, &Combat::default(), 701, &[])[0].input
        };
        // In reach of a free exit with a charge: E only with no threat in sight.
        assert!(input(None, None).interact);
        assert!(!input(Some(hunter_id), None).interact);
        // A rival contestant that is merely close is not a threat: contestants share chargers.
        assert!(input(Some(contestant(1)), None).interact);
        // A held channel stands still while clear.
        let held = Some(Channel {
            target: ChannelTarget::Exit(0),
            cell,
            started: 0,
        });
        assert_eq!(input(None, held), Input::default());
        // Under threat it still holds still and presses nothing, and fires at the threat: firing does not interrupt.
        let threatened = input(Some(hunter_id), held);
        assert_eq!(threatened.movement, [0.0, 0.0]);
        assert!(!threatened.interact);
        assert_eq!(threatened.aim, Some(0.0));
        assert!(threatened.attack);
    }

    #[test]
    fn a_bot_at_a_charger_can_charge_a_later_battery_when_its_first_is_full() {
        let id = contestant(0);
        let (inputs, _) = plan(
            &Combat::default(),
            &[(id, false, true)],
            false,
            700,
            |scenario| {
                let mut bot = record(true);
                for (slot, charge, capacity) in [(0, 1, 1), (1, 1, 3)] {
                    let item = ItemId(slot as u32 + 1);
                    bot.inventory.slots[slot] = Some(CarriedItem {
                        id: item,
                        lineage: item,
                        equipment: Equipment {
                            kind: EquipmentKind::Cell { charge, capacity },
                            quality: 1,
                        },
                    });
                }
                place(scenario, id, [200.0, 200.0], bot);
                scenario.state.stations.insert(
                    StationId(0),
                    Station {
                        kind: StationKind::Charging,
                        position: [230.0, 200.0],
                    },
                );
            },
            |_| {},
        );
        assert!(inputs[0].interact);
        assert_eq!(inputs[0].movement, [0.0, 0.0]);
    }

    /// A seat in a planning pass: the actor, whether opportunistic, whether it has an inventory.
    pub(super) type Seat = (ActorId, bool, bool);

    /// An active actor at full health with an empty shield, controlled by a bot or not.
    pub(super) fn record(bot: bool) -> Actor {
        Actor {
            presence: Presence::Active,
            kit: None,
            level: 1,
            kills: 0,
            vitals: Vitals::new(Pool::new(100.0, 100.0), Pool::new(0.0, 75.0)),
            aim: 0.0,
            view_lag: 0,
            inventory: Inventory::default(),
            channel: None,
            respawn_at: None,
            transit: None,
            bot,
            aggression: None,
            deadlines: Deadlines::default(),
            hunter: None,
            frost: Vec::new(),
            launched_by: None,
            slam_at: 0,
            projector: None,
            dash: None,
            fling: None,
            statuses: BTreeMap::new(),
        }
    }

    /// Put `actor` in the scenario as `id`, with a contestant-sized body at `at`.
    pub(super) fn place(scenario: &mut Scenario, id: ActorId, at: Point, actor: Actor) {
        use crate::physics::{BodyParams, KIND_ACTOR, SHAPE_CIRCLE};
        scenario.state.actors.insert(id, actor);
        scenario.body(
            BodyId::Actor(id),
            BodySpec {
                params: BodyParams {
                    kind: KIND_ACTOR,
                    map_geometry: false,
                    pose: [at[0], at[1], 0.0, 0.0, 0.0, 0.0],
                    material: [1.0, 0.0, 0.0],
                    damping: [Some(0.0); 2],
                    groups: 0xffff_ffff,
                },
                shape: SHAPE_CIRCLE,
                dimensions: [12.0, 0.0],
                vertices: Vec::new(),
                speed_limit: 1_000.0,
                tip_radius: 0.0,
            },
        );
    }

    /// One planning pass at `tick` on an open 1,400 × 400 map with no discovery memory. `arrange` places the actors;
    /// `seats` is the roster in order, and `hearing` turns on heard leads. `before` sees the match before planning, to
    /// publish cues, say. Returns each bot's input in roster order and the match, to plan again.
    pub(super) fn plan(
        rules: &Combat,
        seats: &[Seat],
        hearing: bool,
        tick: Tick,
        arrange: impl FnOnce(&mut Scenario),
        before: impl FnOnce(&mut Match),
    ) -> (Vec<Input>, Match) {
        let mut scenario = Scenario::default();
        scenario.bounds([0.0, 0.0], [1400.0, 400.0]);
        arrange(&mut scenario);
        // This helper samples arbitrary ticks. Give the planner room to finish a channel.
        let mut game = scenario.start(1, Tick::MAX);
        game.bots = Planner::new(
            Settings {
                hearing,
                roster: seats
                    .iter()
                    .enumerate()
                    .map(|(rank, &(id, opportunistic, inventory))| {
                        RosterBot::new(id, opportunistic, inventory, rank)
                    })
                    .collect(),
                ..Settings::default()
            },
            0.0,
            None,
        );
        game.tick = tick;
        before(&mut game);
        let inputs = collect(&mut game, rules, tick + 1, &[])
            .into_iter()
            .map(|command| command.input)
            .collect();
        (inputs, game)
    }

    pub(super) fn hunter(seat: u32) -> ActorId {
        ActorId {
            kind: ActorKind::Gladiator,
            seat,
        }
    }

    pub(super) fn battery(id: ItemId, charge: u32) -> Option<CarriedItem> {
        Some(CarriedItem {
            id,
            lineage: id,
            equipment: Equipment {
                kind: EquipmentKind::Cell {
                    charge,
                    capacity: 1,
                },
                quality: 1,
            },
        })
    }

    fn medkit() -> Option<CarriedItem> {
        Some(CarriedItem {
            id: ItemId(10),
            lineage: ItemId(10),
            equipment: Equipment {
                kind: EquipmentKind::Stack {
                    kind: Utility::Medkit,
                    count: 1,
                },
                quality: 1,
            },
        })
    }

    fn bleeding(pending: f64) -> Option<Bleed> {
        Some(Bleed {
            pending,
            next_at: 1_000,
            credit: None,
        })
    }

    #[test]
    fn a_bot_channels_its_kit_when_bleeding_badly_and_no_threat_is_in_sight() {
        // Magnitudes are test-local: the medkit line is the bot's own, and the bleed amounts sit either side of it.
        let bot = contestant(0);
        let kit = |kit_channel: bool, health: f64, pending: f64, threat: bool| {
            let mut rules = Combat::default();
            rules.items.switches.kit_channel = kit_channel;
            let mut seats = vec![(bot, false, true)];
            if threat {
                seats.push((hunter(0), false, false));
            }
            plan(
                &rules,
                &seats,
                false,
                700,
                |scenario| {
                    let mut actor = record(true);
                    actor.vitals.health.current = health;
                    actor.vitals.bleed = bleeding(pending);
                    actor.inventory.slots[0] = medkit();
                    place(scenario, bot, [200.0, 200.0], actor);
                    if threat {
                        place(scenario, hunter(0), [600.0, 200.0], record(false));
                    }
                },
                |_| {},
            )
            .0[0]
        };
        // Unhurt, a small bleed is no reason to channel; one that would cross the line is, even at full health.
        assert_eq!(kit(true, 100.0, 10.0, false).utility_slot, None);
        let starts = kit(true, 100.0, 50.0, false);
        assert_eq!(starts.utility_slot, Some(0));
        // It stands still on the tick it starts, so the channel is not interrupted (review 1350).
        assert_eq!(starts.movement, [0.0, 0.0]);
        // A threat in sight starts no channel, and the kit is not selected to fire it either (B-04).
        let threatened = kit(true, 100.0, 50.0, true);
        assert_eq!(threatened.utility_slot, None);
        assert!(threatened.slot.is_none_or(|slot| slot != 0));
        // An instant medkit cannot mend bleed, so at full health it is kept.
        assert_eq!(kit(false, 100.0, 50.0, false).utility_slot, None);
        // Without bleed, the line is unchanged.
        assert_eq!(kit(false, 60.0, 0.0, false).utility_slot, Some(0));
        assert_eq!(kit(true, 70.0, 0.0, false).utility_slot, None);
        // A kit that could not take is not selected: burn has cut the maximum below the line, at full health.
        let burnt = |kit_channel: bool| {
            let mut rules = Combat::default();
            rules.items.switches.kit_channel = kit_channel;
            plan(
                &rules,
                &[(bot, false, true)],
                false,
                700,
                |scenario| {
                    let mut actor = record(true);
                    actor.vitals.health = Pool::new(50.0, 50.0);
                    actor.vitals.burnt = 50.0;
                    actor.inventory.slots[1] = medkit();
                    place(scenario, bot, [200.0, 200.0], actor);
                },
                |_| {},
            )
            .0[0]
        };
        for kit_channel in [false, true] {
            let input = burnt(kit_channel);
            assert_eq!(input.utility_slot, None);
            assert_ne!(input.slot, Some(1), "kit channel {kit_channel}");
        }
    }

    #[test]
    fn manual_weapon_pickup_nominates_usable_normal_firearms() {
        let bot = contestant(0);
        let mut rules = Combat::default();
        rules.items.switches.manual_weapon_pickup = true;
        rules.items.reloading = Some(ReloadTuning {
            reserve_capacity: [72, 120, 30],
        });
        rules
            .items
            .catalogue
            .weapon_mut(WeaponKind::Pistol)
            .magazine = Some(MagazineTuning {
            family: AmmoFamily::Pistol,
            capacity: 12,
            reload_ticks: 10,
        });
        let mut input = |rounds, dropped_by, capacity| {
            rules.items.reloading.as_mut().unwrap().reserve_capacity[AmmoFamily::Pistol as usize] =
                capacity;
            plan(
                &rules,
                &[(bot, false, true)],
                false,
                700,
                |scenario| {
                    place(scenario, bot, [400.0, 200.0], record(true));
                    scenario.state.items.insert(
                        ItemId(20),
                        GroundItem {
                            building: None,
                            loot: Loot::Equipment(Equipment {
                                kind: EquipmentKind::Firearm {
                                    kind: WeaponKind::Pistol,
                                    rounds,
                                },
                                quality: 1,
                            }),
                            lineage: None,
                            unplaced_at: Some([420.0, 200.0]),
                            dropped_by,
                            pickup_ready_at: 0,
                        },
                    );
                },
                |_| {},
            )
            .0[0]
        };
        assert_eq!(input(12, None, 72).target, Some(Target::Item(ItemId(20))));
        assert_eq!(input(0, None, 0).target, Some(Target::Item(ItemId(20))));
        assert_eq!(input(0, Some(contestant(1)), 0).target, None);
        assert_eq!(
            input(12, Some(contestant(1)), 0).target,
            Some(Target::Item(ItemId(20)))
        );
    }

    #[test]
    fn manual_tool_pickup_nominates_a_wanted_tool() {
        let bot = contestant(0);
        let mut rules = Combat::default();
        rules.items.switches.dedicated_tool_slot = true;
        rules.items.switches.manual_tool_pickup = true;
        let input = |held: Option<ToolKind>| {
            plan(
                &rules,
                &[(bot, false, true)],
                false,
                700,
                |scenario| {
                    let mut actor = record(true);
                    actor.inventory.slots[inventory::TOOL_SLOT] = held.map(|kind| CarriedItem {
                        id: ItemId(9),
                        lineage: ItemId(9),
                        equipment: Equipment {
                            kind: EquipmentKind::Tool { kind, count: 0 },
                            quality: 1,
                        },
                    });
                    place(scenario, bot, [400.0, 200.0], actor);
                    scenario.state.items.insert(
                        ItemId(20),
                        GroundItem {
                            building: None,
                            loot: Loot::Equipment(Equipment {
                                kind: EquipmentKind::Tool {
                                    kind: ToolKind::Dash,
                                    count: 0,
                                },
                                quality: 1,
                            }),
                            lineage: None,
                            unplaced_at: Some([420.0, 200.0]),
                            dropped_by: None,
                            pickup_ready_at: 0,
                        },
                    );
                },
                |_| {},
            )
            .0[0]
        };
        assert_eq!(input(None).target, Some(Target::Item(ItemId(20))));
        // Bots keep the tool they hold rather than swapping it (wants_tool).
        assert_eq!(input(Some(ToolKind::StunPulse)).target, None);
    }

    #[test]
    fn a_bot_seeks_a_bandage_it_sees_only_when_bleeding_badly() {
        let bot = contestant(0);
        // The exit lies west and a bandage east, near enough to detour for.
        let movement = |pending: Option<f64>| {
            plan(
                &Combat::default(),
                &[(bot, false, true)],
                false,
                700,
                |scenario| {
                    scenario.state.exits = vec![Extraction {
                        position: [40.0, 200.0],
                        slots: 1,
                    }];
                    let mut actor = record(true);
                    actor.vitals.bleed = pending.and_then(bleeding);
                    place(scenario, bot, [400.0, 200.0], actor);
                    scenario.state.items.insert(
                        ItemId(20),
                        GroundItem {
                            building: None,
                            loot: Loot::Bandage,
                            lineage: None,
                            unplaced_at: Some([550.0, 200.0]),
                            dropped_by: None,
                            pickup_ready_at: 0,
                        },
                    );
                },
                |_| {},
            )
            .0[0]
                .movement
        };
        assert!(movement(Some(50.0))[0] > 0.0, "bleeding badly: the bandage");
        assert!(movement(Some(10.0))[0] < 0.0, "a light bleed: the exit");
        assert!(movement(None)[0] < 0.0, "not bleeding: the exit");
    }

    #[test]
    fn a_burnt_opportunist_starts_no_fight_but_answers_one() {
        let (bot, rival) = (contestant(0), contestant(1));
        // Test-local burn either side of the bot's caution share.
        let attacks = |burnt: f64, attacked: bool| {
            plan(
                &Combat::default(),
                &[(bot, true, false), (rival, false, false)],
                false,
                700,
                |scenario| {
                    let mut actor = record(true);
                    actor.vitals.health.max -= burnt;
                    actor.vitals.health.current = actor.vitals.health.max;
                    actor.vitals.burnt = burnt;
                    if attacked {
                        actor.aggression = Some(Aggression {
                            source: rival,
                            expires_at: 10_000,
                        });
                    }
                    place(scenario, bot, [200.0, 200.0], actor);
                    place(scenario, rival, [320.0, 200.0], record(false));
                },
                |_| {},
            )
            .0[0]
                .attack
        };
        assert!(
            attacks(0.0, false),
            "unburnt, an opportunist picks the fight"
        );
        assert!(attacks(10.0, false), "a little burn changes nothing");
        assert!(
            !attacks(40.0, false),
            "deeply burnt, it leaves the rival be"
        );
        assert!(attacks(40.0, true), "but fights back when attacked");
    }

    #[test]
    fn contestant_bot_with_dash_uses_it_to_rush_ahead_of_hazard_wall() {
        let bot = contestant(0);
        let (inputs, _) = plan(
            &Combat::default(),
            &[(bot, true, true)],
            false,
            1,
            |scenario| {
                scenario.state.hazard_x = Some(250.0);
                scenario.state.exits.push(Extraction {
                    position: [500.0, 200.0],
                    slots: 1,
                });
                let mut actor = record(true);
                actor.inventory.slots[0] = Some(CarriedItem {
                    id: ItemId(101),
                    lineage: ItemId(101),
                    equipment: Equipment {
                        kind: EquipmentKind::Cell {
                            charge: 1,
                            capacity: 1,
                        },
                        quality: 1,
                    },
                });
                actor.inventory.slots[inventory::TOOL_SLOT] = Some(CarriedItem {
                    id: ItemId(100),
                    lineage: ItemId(100),
                    equipment: Equipment {
                        kind: EquipmentKind::Tool {
                            kind: ToolKind::Dash,
                            count: 0,
                        },
                        quality: 1,
                    },
                });
                place(scenario, bot, [300.0, 200.0], actor);
            },
            |game| game.bots.settings.hazard_escape = true,
        );
        assert!(
            inputs[0].skill,
            "contestant bot activates dash when rushing ahead of hazard wall on a clear line"
        );
    }

    #[test]
    fn contestant_bot_skips_dash_through_window_and_suppresses_shot_when_retreating_with_dash() {
        let (bot, enemy) = (
            contestant(0),
            ActorId {
                kind: ActorKind::Gladiator,
                seat: 0,
            },
        );
        let setup_bot = |scenario: &mut Scenario, hp: f64| {
            scenario.state.hazard_x = Some(250.0);
            scenario.state.exits.push(Extraction {
                position: [500.0, 200.0],
                slots: 1,
            });
            let mut actor = record(true);
            actor.vitals.health.current = hp;
            actor.inventory.slots[0] = Some(CarriedItem {
                id: ItemId(101),
                lineage: ItemId(101),
                equipment: Equipment {
                    kind: EquipmentKind::Cell {
                        charge: 1,
                        capacity: 1,
                    },
                    quality: 1,
                },
            });
            actor.inventory.slots[inventory::TOOL_SLOT] = Some(CarriedItem {
                id: ItemId(100),
                lineage: ItemId(100),
                equipment: Equipment {
                    kind: EquipmentKind::Tool {
                        kind: ToolKind::Dash,
                        count: 0,
                    },
                    quality: 1,
                },
            });
            place(scenario, bot, [300.0, 200.0], actor);
        };

        // Window (see-through obstacle) across the dash path blocks swept_clear even though sight is clear.
        let (blocked_inputs, _) = plan(
            &Combat::default(),
            &[(bot, true, true)],
            false,
            1,
            |scenario| {
                setup_bot(scenario, 100.0);
                scenario.static_box(1, [350.0, 150.0, 16.0, 100.0], true);
            },
            |_| {},
        );
        assert!(
            !blocked_inputs[0].skill,
            "see-through window blocks dash traversability"
        );

        // When retreating with dash, shot is suppressed so the bot does not fire in its dash direction.
        let (retreat_inputs, _) = plan(
            &Combat::default(),
            &[(bot, true, true), (enemy, false, true)],
            false,
            1,
            |scenario| {
                setup_bot(scenario, 30.0);
                let mut glad = record(false);
                glad.kit = Some(Kit::Warden);
                place(scenario, enemy, [340.0, 200.0], glad);
            },
            |_| {},
        );
        assert!(retreat_inputs[0].skill, "hurt bot dashes to retreat");
        assert!(
            !retreat_inputs[0].attack,
            "dash activation suppresses firing along the overridden aim"
        );
    }
}
