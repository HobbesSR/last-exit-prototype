//! The live four-stage tick runner: intake → solve → resolve → apply (27.2).

mod admission;
mod apply;
mod barrels;
mod blood;
mod bots;
mod catalogue;
pub mod codec;
mod combat;
mod content;
mod discovery;
mod drive;
pub mod gladiators;
mod hazards;
mod hearing;
mod hook;
mod input;
mod interaction;
mod inventory;
mod items;
mod loot;
mod motor;
mod movement;
mod opening;
mod order;
mod output;
mod placement;
mod prediction;
pub mod presentation;
mod projectile;
mod projector;
mod reaches;
mod rewind;
mod sizes;
mod solve;
mod state;
mod sweep;
mod vitals;
mod web;

/// Sum in a fixed order (ascending, by `total_cmp`), so a merged total does not depend on the order its effects
/// arrived in. Every additive merge uses it (27.2).
pub(super) fn ordered_sum(amounts: &[f64]) -> f64 {
    let mut sorted = amounts.to_vec();
    sorted.sort_unstable_by(f64::total_cmp);
    sorted.into_iter().sum()
}

pub use apply::{
    ActorArrival, Commit, Effects, Elimination, Event, EventPoint, Fact, HookRelease, Lifecycle,
    Rejection, Spawn, SpawnKey, StatusEffect, VitalEffect,
};
pub use blood::{BloodFlight, BloodRules, DeathBloodRules};
pub use catalogue::{
    ConsumableDefinition, ItemCatalogue, ItemDefinition, ItemTuning, ThrowableTuning,
    WeaponDefinition, WeaponTuning,
};
pub use combat::{BleedRules, Combat, CombatIntent, CombatRules, ExplosiveBarrelRules};
pub use content::{MatchRules, MatchWorld};
pub use discovery::{
    DISCOVERY_INTERVAL, DISCOVERY_RADIUS, Discovery, DiscoverySample, DoorMemory, GateObservation,
    Memory, RememberedItem,
};
pub use hazards::{
    BurnShares, FlameTuning, HazardRules, MinePush, MineTuning, SpiderTuning, TurretTuning, Wall,
};
pub use hearing::{Cue, Hearing};
pub use hook::HookTuning;
pub use input::{
    AmmoFamily, BotLabel, Carried, Command, CommandSource, DropAmmo, DropSlot, Inbound, Input,
    Observation, REPEAT_TICKS, Target,
};
pub use interaction::{InteractionClaim, InteractionIntent, InteractionRules};
pub use inventory::{
    CarriedItem, Equipment, EquipmentKind, Inventory, Loot, MagazineTuning, Reload, ReloadTuning,
    SLOT_COUNT, ToolKind, Utility,
};
pub use items::{DropRequest, ItemClaim, ItemIntent, ItemRules, ItemSwitches};
pub use motor::{MotorSurface, MotorTuning};
pub use movement::{Movement, MovementIntent};
pub use opening::{Opening, Spot};
pub use order::{actor_from_word, actor_word, contest_score, scatter_score};
pub use output::{Changes, Discontinuity, Pose, Snapshot};
pub use placement::DropTuning;
pub use prediction::{
    PREDICTION_HORIZON, Predicted, Prediction, PredictionFrame, PredictionInput, PredictionMap,
};
pub use projector::{
    CAPACITY_RATIO as PROJECTOR_CAPACITY_RATIO, Phase as ProjectorPhase, Projector,
};
pub use reaches::{Basis, Reach, Reaches, Respawn, reach_limit};
pub use rewind::{MAX_REWIND_TICKS, RewindFrame, RewindHistory, Rewound};
pub use sizes::{ActorSizes, RoleSizes};
pub use solve::{
    AfterSolve, BeforeSolve, BodySpec, Contact, ContactKind, Motor, Path, PredictionIsland, Solved,
    Tether,
};
pub use state::*;
pub use vitals::{Bleed, Bleeding, Damage, DamageKind, Pool, Vitals};
pub use web::SpiderWeb;

use crate::layout::Layout;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use crate::floor_drag::Floor;
use crate::sight::{GateSet, SightIndex};
use apply::Ids;
use input::InputState;
use solve::Bodies;

#[derive(Clone, Copy)]
pub struct View<'a> {
    pub tick: Tick,
    time_limit: Tick,
    pub seed: u64,
    pub state: &'a State,
    pub sight: &'a SightIndex,
    pub sight_gates: &'a GateSet,
    bounds: Option<[f64; 4]>,
    hazard_map: &'a hazards::HazardMap,
    sites: &'a interaction::Sites,
    bodies: &'a Bodies,
}

impl View<'_> {
    /// The match's interaction reaches and the radii they add (52, #1982).
    pub fn reaches(&self) -> &Reaches {
        &self.sites.reaches
    }

    pub fn solid_contact(&self, from: Point, to: Point) -> f64 {
        self.bodies.contact(false, true, from, to, 0.0)
    }

    pub(super) fn grapple_contact(&self, from: Point, to: Point) -> f64 {
        self.bodies.contact(false, false, from, to, 0.0)
    }

    pub(super) fn shot_contact(&self, from: Point, to: Point, radius: f64) -> f64 {
        self.bodies.contact(true, false, from, to, radius)
    }

    pub(super) fn throwable_contact(&self, from: Point, to: Point, radius: f64) -> f64 {
        self.bodies.throwable_contact(from, to, radius)
    }

    pub(super) fn chain_link_contact(&self, from: Point, to: Point, radius: f64) -> f64 {
        self.bodies.chain_link_contact(from, to, radius)
    }

    pub(super) fn clear_with_gates(&self, at: Point, radius: f64) -> bool {
        self.bodies.clear_disk(at, radius, false, 0.0)
    }
}

pub struct IntakeView<'a> {
    pub start: View<'a>,
    pub bodies: &'a BeforeSolve<'a>,
}

#[derive(Default)]
pub struct Intake {
    pub aim: BTreeMap<ActorId, f64>,
    pub hunters: BTreeMap<ActorId, gladiators::Hunter>,
    pub boosts: BTreeMap<ActorId, Window>,
    pub dashes: BTreeMap<ActorId, Option<Dash>>,
    pub flings: BTreeMap<ActorId, Option<Fling>>,
    pub skill_ready_at: BTreeMap<ActorId, Tick>,
    pub weapon_ready_at: BTreeMap<ActorId, Tick>,
    pub inventories: BTreeMap<ActorId, Inventory>,
    pub projectiles: BTreeMap<(ActorId, u32), Projectile>,
    pub motors: BTreeMap<BodyId, Motor>,
    pub tethers: BTreeMap<HookId, Tether>,
    pub hooks: BTreeMap<HookId, Option<Hook>>,
    pub facts: Vec<Fact>,
}

pub struct ResolveView<'a> {
    pub start: View<'a>,
    pub solved: AfterSolve<'a>,
    pub launched_projectiles: &'a BTreeMap<(ActorId, u32), Projectile>,
    camera_contacts: &'a BTreeSet<(u32, ActorId)>,
    history: &'a RewindHistory,
}

impl<'a> ResolveView<'a> {
    pub fn current(&self) -> Rewound<'a> {
        Rewound::new(self.start, self.solved, self.history, 0)
    }

    pub fn rewound(&self, viewer: ActorId) -> Rewound<'a> {
        let lag = self
            .start
            .state
            .actors
            .get(&viewer)
            .map_or(0, |a| a.view_lag);
        Rewound::new(self.start, self.solved, self.history, lag)
    }
}

#[derive(Clone, Copy)]
pub struct ClaimView<'a> {
    pub tick: Tick,
    pub seed: u64,
    pub solved: AfterSolve<'a>,
    pub bounds: Option<[f64; 4]>,
    sight_gates: &'a GateSet,
    bodies: &'a Bodies,
}

/// Mutable handle passed to `Mechanics::claims` so gate flips sync into Rapier before
/// settle-claims item placement reads them in the same tick.
pub struct ClaimStage<'a> {
    pub tick: Tick,
    pub seed: u64,
    pub solved: &'a Solved,
    pub bounds: Option<[f64; 4]>,
    sight_gates: &'a GateSet,
    bodies: &'a mut Bodies,
}

impl ClaimStage<'_> {
    pub fn as_view(&self) -> ClaimView<'_> {
        ClaimView {
            tick: self.tick,
            seed: self.seed,
            solved: AfterSolve::new(self.solved, self.bodies),
            bounds: self.bounds,
            sight_gates: self.sight_gates,
            bodies: self.bodies,
        }
    }
}

/// Settlement inputs selected once, before any damage or inventory changes.
#[derive(Clone, Copy, Default)]
pub struct MergeRules<'a> {
    bleeding: Option<Bleeding>,
    projector_catalogue: Option<&'a ItemCatalogue>,
}

/// Read-only access to the current physics world at an apply boundary.
pub struct ApplyStage<'a> {
    pub tick: Tick,
    pub seed: u64,
    bodies: &'a Bodies,
}

/// One rule set, called at fixed points by the runner. A mechanic contributes through
/// these functions with its typed plans. The runner owns the state and physics writes
/// that establish the stage boundaries.
pub trait Mechanics {
    type Intent;
    type Claim;
    type Placement;

    fn intake(
        &self,
        before: IntakeView<'_>,
        inbound: &[Inbound],
        commands: &[Command],
        writes: &mut Intake,
    ) -> Vec<Self::Intent>;

    fn resolve(
        &self,
        view: ResolveView<'_>,
        intents: &[Self::Intent],
    ) -> Effects<Self::Claim, Self::Placement>;

    fn before_merge(&self, _state: &mut State, _tick: Tick) -> MergeRules<'_> {
        MergeRules::default()
    }

    /// Bodies still have their solved poses, including actors about to be eliminated.
    fn after_merge(
        &self,
        _state: &mut State,
        _stage: ApplyStage<'_>,
        _deaths: &[Elimination],
        _bled: Vec<(ActorId, f64)>,
    ) {
    }

    fn eliminations(
        &self,
        _state: View<'_>,
        _deaths: &[Elimination],
        _placements: &mut Vec<Self::Placement>,
        _commit: &mut Commit,
    ) {
    }

    fn claims(
        &self,
        state: &mut State,
        stage: ClaimStage<'_>,
        claims: Vec<(ActorId, Self::Claim)>,
        placement: &mut Placement<Self::Placement>,
        commit: &mut Commit,
    );

    fn place(
        &self,
        state: &mut State,
        view: ClaimView<'_>,
        placement: Placement<Self::Placement>,
        commit: &mut Commit,
    ) -> BTreeMap<SpawnKey, Spawn>;

    /// Settle existing flights against committed geometry, including newly closed doors.
    fn after_sync(&self, state: &mut State, stage: ApplyStage<'_>) -> Vec<BloodId> {
        blood::land(&mut state.blood, stage.tick, |from, to, radius| {
            stage.bodies.contact(false, false, from, to, radius)
        })
    }

    /// After terminal stranding, before history capture.
    fn finish_apply(&self, _state: &mut State, _tick: Tick, _rules: MergeRules<'_>) {}
}

pub struct Placement<P> {
    pub pending: Vec<P>,
    /// Successful swaps already reserved these placements in the claims stage.
    pub reserved: BTreeMap<SpawnKey, Spawn>,
}

/// A completed tick's outputs (27.2 Boundary). The recording frame is `inbound`, the
/// `discontinuities` and S1, which is the previous frame with `changes` applied.
#[derive(Layout)]
pub struct CompletedTick {
    pub tick: Tick,
    /// T's inbound queue as spent: carried events, then stamped commands and observations.
    pub inbound: Vec<Inbound>,
    /// The solved paths stay in Rust.
    #[layout(skip)]
    pub solved: Solved,
    /// The one list Node's mirror applies, with T's events.
    pub changes: Changes,
    pub discontinuities: Vec<Discontinuity>,
    pub discovery: Discovery,
}

/// Assemble an isolated match using stable IDs, without an adapter or the old tick.
#[derive(Default)]
pub struct Scenario {
    pub state: State,
    pub history: RewindHistory,
    body_specs: BTreeMap<BodyId, BodySpec>,
    bounds: Option<[f64; 4]>,
    sight: Option<(Arc<SightIndex>, Arc<GateSet>)>,
    floor: Option<Floor>,
    impacts: Option<gladiators::ImpactTuning>,
    hazard_areas: Vec<[f64; 4]>,
    webs: BTreeMap<TrapId, SpiderWeb>,
    hazard_wall: Option<hazards::Wall>,
    discovery: Option<discovery::Sampler>,
    known: BTreeMap<ActorId, Memory>,
    planner: Option<bots::Planner>,
    run_opening: bool,
    endless: bool,
    reaches: Reaches,
}

impl Scenario {
    /// Arranged knowledge (27.2 "Test API"): what a contestant knows when the match starts, before
    /// the opening discovery adds what it sees. Only surveyed cells and remembered doors, so its
    /// planner may treat that layout as known; nothing is discovered, seen or remembered as loot. A
    /// room never arranges it.
    pub fn know(
        &mut self,
        actor: ActorId,
        surveyed: impl IntoIterator<Item = u32>,
        gates: impl IntoIterator<Item = (GateId, DoorMemory)>,
    ) -> &mut Self {
        let memory = self.known.entry(actor).or_default();
        memory.surveyed.extend(surveyed);
        memory.gates.extend(gates);
        self
    }

    /// How far each interaction reaches and from what (14, #1982). The default is the shipped content's, from centres.
    pub fn reaches(&mut self, reaches: Reaches) -> &mut Self {
        self.reaches = reaches;
        self
    }

    /// The map's discovery tables, with the sight index and gate set its samples cast through.
    pub fn discovery(
        &mut self,
        map: crate::discovery::DiscoveryMap,
        sight: SightIndex,
        gates: GateSet,
    ) -> &mut Self {
        self.discovery = Some(discovery::Sampler::new(map, sight, gates));
        self
    }

    pub fn body(&mut self, id: BodyId, spec: BodySpec) -> &mut Self {
        assert!(
            self.body_specs.insert(id, spec).is_none(),
            "body ID already in use"
        );
        self
    }

    #[cfg(test)]
    pub(crate) fn static_box(
        &mut self,
        id: u32,
        [x, y, w, h]: [f64; 4],
        see_through: bool,
    ) -> &mut Self {
        let query = if see_through {
            crate::physics::QUERY_SEE_THROUGH
        } else {
            crate::physics::QUERY_OBSTACLE
        };
        self.body(
            BodyId::Geometry(id),
            BodySpec {
                params: crate::physics::BodyParams {
                    kind: crate::physics::KIND_STATIC,
                    map_geometry: true,
                    pose: [x + w / 2.0, y + h / 2.0, 0.0, 0.0, 0.0, 0.0],
                    material: [1.0, 0.0, 0.0],
                    damping: [None; 2],
                    groups: ((crate::physics::STATIC_GROUP | query) << 16) | 0x000f,
                },
                shape: crate::physics::SHAPE_BOX,
                dimensions: [w / 2.0, h / 2.0],
                vertices: Vec::new(),
                speed_limit: f64::INFINITY,
                tip_radius: 0.0,
            },
        )
    }

    #[cfg(test)]
    pub(crate) fn gate_box_body(&mut self, gate: GateId, [x, y, w, h]: [f64; 4]) -> &mut Self {
        self.body(
            BodyId::Gate(gate),
            BodySpec {
                params: crate::physics::BodyParams {
                    kind: crate::physics::KIND_STATIC,
                    map_geometry: false,
                    pose: [x + w / 2.0, y + h / 2.0, 0.0, 0.0, 0.0, 0.0],
                    material: [1.0, 0.0, 0.0],
                    damping: [None; 2],
                    groups: ((crate::physics::STATIC_GROUP | crate::physics::QUERY_GATE) << 16)
                        | 0x000f,
                },
                shape: crate::physics::SHAPE_BOX,
                dimensions: [w / 2.0, h / 2.0],
                vertices: Vec::new(),
                speed_limit: f64::INFINITY,
                tip_radius: 0.0,
            },
        )
    }

    pub fn bounds(&mut self, min: Point, max: Point) -> &mut Self {
        self.bounds = Some([min[0], min[1], max[0], max[1]]);
        self
    }

    pub fn floor_drag(&mut self, floor: Floor) -> &mut Self {
        self.floor = Some(floor);
        self
    }

    pub fn sight(&mut self, index: Arc<SightIndex>, gates: Arc<GateSet>) -> &mut Self {
        self.sight = Some((index, gates));
        self
    }

    pub fn hazard_area(&mut self, bounds: [f64; 4]) -> &mut Self {
        self.hazard_areas.push(bounds);
        self
    }

    pub fn hazard_wall(&mut self, wall: Wall) -> &mut Self {
        self.hazard_wall = Some(wall);
        self
    }

    /// A match only its time limit ends (`Match::endless`): the waiting yard, where people come and go (#1428).
    pub fn endless(&mut self) -> &mut Self {
        self.endless = true;
        self
    }

    /// The live adapter's bot planner.
    pub(in crate::tick) fn planner(&mut self, planner: bots::Planner) -> &mut Self {
        self.planner = Some(planner);
        self
    }

    /// Run opening actor placement (`placement::place_opening`, #1428) when starting the match.
    pub(in crate::tick) fn place_opening(&mut self) -> &mut Self {
        self.run_opening = true;
        self
    }

    /// Start a scenario whose opening placement must succeed. By default scenarios keep arranged poses.
    pub fn start(self, seed: u64, time_limit: Tick) -> Match {
        self.try_start(seed, time_limit)
            .unwrap_or_else(|actor| panic!("no legal opening placement for {actor:?}"))
    }

    /// Build the match: the bodies, then the opening placement (`placement::place_opening`, #1428), then the opening
    /// discovery from where the actors stand, then (in test builds) the mirror of that opening state. Returns the first
    /// actor with no legal opening spot.
    pub fn try_start(mut self, seed: u64, time_limit: Tick) -> Result<Match, ActorId> {
        let ids = Ids::from_state(&self.state);
        let sites = interaction::Sites::new(&self.state, self.reaches);
        let mut bodies = Bodies::for_opening(&self.state);
        if let Some(tuning) = self.impacts {
            bodies.actor_contacts(tuning);
        }
        for (id, spec) in self.body_specs {
            if let BodyId::Actor(actor) = id {
                bodies.seed_actor(actor, spec, self.state.active(actor));
            } else if let BodyId::Gate(gate) = id
                && let Some(record) = self.state.gates.get(&gate)
            {
                bodies.gate(gate, spec, record.open);
            } else if let BodyId::Item(item) = id
                && self
                    .state
                    .items
                    .get(&item)
                    .is_some_and(|item| item.unplaced_at.is_some())
            {
                continue;
            } else if let BodyId::Item(item) = id
                && !self.state.items.contains_key(&item)
            {
                // A setup may supply an item body with no record: it still collides, but is no loot (review 1565).
                bodies.insert_unrecorded_item(item, spec);
            } else {
                bodies.insert(id, spec);
            }
        }
        if let Some(floor) = self.floor {
            bodies.use_floor(floor);
        }
        let (sight, sight_gates) = self.sight.unwrap_or_else(|| {
            let empty_grid = &[0, 0, 0, 0, 0];
            (
                Arc::new(SightIndex::new(&[], empty_grid, &[], &[0], empty_grid)),
                Arc::new(GateSet::new(&[], &[0], &[], empty_grid)),
            )
        });
        let hazard_map = hazards::HazardMap::new(self.hazard_areas, self.hazard_wall, self.webs);
        let memory = self
            .state
            .actors
            .keys()
            .filter(|id| id.kind == ActorKind::Contestant)
            .map(|&id| (id, self.known.remove(&id).unwrap_or_default()))
            .collect();
        let mut state = self.state;
        state.hazard_x = hazard_map.wall_at(0).or(state.hazard_x);
        let mut game = Match {
            state,
            history: self.history,
            camera_contacts: BTreeSet::new(),
            bodies,
            bounds: self.bounds,
            sight,
            sight_gates,
            sites,
            hazard_map,
            seed,
            time_limit,
            endless: self.endless,
            tick: 0,
            ids,
            input: InputState::default(),
            queued: BTreeMap::new(),
            carried: Vec::new(),
            finished: false,
            sampler: self.discovery,
            memory,
            cues: hearing::Cues::default(),
            bots: self.planner.unwrap_or_default(),
            #[cfg(test)]
            mirror: None,
        };
        placement::place_opening(&mut game, self.run_opening)?;
        game.open_discovery();
        #[cfg(test)]
        {
            game.mirror = Some(game.snapshot());
        }
        Ok(game)
    }
}

/// What a tick's observations hand on: dev teleports already applied, and the roster changes the apply makes.
struct Observed {
    teleported: Vec<(BodyId, u32)>,
    arrivals: Vec<(ActorId, Point, f64)>,
    departures: Vec<ActorId>,
}

/// The arrivals and departures a tick applies, in observation order.
struct Roster {
    arrivals: Vec<(ActorId, Point, f64)>,
    departures: Vec<ActorId>,
}

/// What a tick's intake hands its apply besides the effects: the intake's facts, the state before the tick, and the
/// roster changes its observations made.
struct Intaken {
    facts: Vec<Fact>,
    start: output::Before,
    roster: Roster,
}

/// How far a teleported body may sit inside static geometry: `canOccupy`'s tolerance
/// (`shared/movement.ts`), so a point exactly one radius from a wall stays legal.
const STATIC_TOLERANCE: f64 = 0.01;

pub struct Match {
    state: State,
    history: RewindHistory,
    /// Pairs seen last tick. A reveal can outlast contact or come from a scan.
    camera_contacts: BTreeSet<(u32, ActorId)>,
    bodies: Bodies,
    bounds: Option<[f64; 4]>,
    sight: Arc<SightIndex>,
    sight_gates: Arc<GateSet>,
    sites: interaction::Sites,
    hazard_map: hazards::HazardMap,
    seed: u64,
    time_limit: Tick,
    /// Only the time limit ends it: no escape or loss of the last contestant does (the waiting yard, #1428).
    endless: bool,
    tick: Tick,
    ids: Ids,
    input: InputState,
    queued: BTreeMap<Tick, Vec<Inbound>>,
    carried: Vec<Carried>,
    finished: bool,
    sampler: Option<discovery::Sampler>,
    memory: BTreeMap<ActorId, Memory>,
    cues: hearing::Cues,
    bots: bots::Planner,
    /// Test builds fold every tick's change list into the first snapshot, as Node's mirror
    /// does, and compare the result with the match.
    #[cfg(test)]
    mirror: Option<Snapshot>,
}

impl Match {
    pub fn spider_web(&self, id: TrapId) -> Option<&SpiderWeb> {
        self.hazard_map.webs.get(&id)
    }

    pub fn state(&self) -> &State {
        &self.state
    }

    pub fn position(&mut self, id: BodyId) -> Option<Point> {
        self.bodies.position(id)
    }

    /// The retained rewind frames, captured at the close of each tick (R12).
    pub fn history(&self) -> &RewindHistory {
        &self.history
    }

    /// The whole committed state and every dynamic body's pose: a keyframe for the recording
    /// and a snapshot on request.
    pub fn snapshot(&mut self) -> Snapshot {
        Snapshot {
            tick: self.tick,
            state: self.state.clone(),
            poses: self.bodies.dynamic_poses(),
        }
    }

    /// The cues `listener` hears as of the last completed tick, oldest first. A cue published in T
    /// first reaches a bot's intent for T+1 (R11).
    pub fn heard(&self, listener: ActorId) -> Vec<Cue> {
        self.cues.heard(listener, self.tick)
    }

    /// A contestant's discovery memory as of the last completed tick.
    pub fn memory(&self, actor: ActorId) -> Option<&Memory> {
        self.memory.get(&actor)
    }

    pub fn acknowledged(&self, actor: ActorId) -> Option<u64> {
        self.input.acknowledged(actor)
    }

    /// Queue a record already admitted by the inbound boundary. Records retain arrival order
    /// within their stamped tick. A newer command supersedes an older one at that tick.
    pub fn submit(&mut self, tick: Tick, item: Inbound) -> bool {
        if self.finished || tick <= self.tick || tick > self.time_limit {
            return false;
        }
        match item {
            Inbound::Command(command) if command.tick != tick => return false,
            Inbound::Carried(_) => return false,
            _ => {}
        }
        self.queued.entry(tick).or_default().push(item);
        true
    }

    pub fn step(&mut self, mechanics: &impl Mechanics) -> Option<CompletedTick> {
        self.step_with_bots(mechanics, None)
    }

    fn step_with_bots(
        &mut self,
        mechanics: &impl Mechanics,
        bot_rules: Option<&Combat>,
    ) -> Option<CompletedTick> {
        if self.finished || self.tick == self.time_limit {
            return None;
        }
        let tick = self.tick + 1;
        let mut inbound: Vec<_> = self
            .carried
            .drain(..)
            .map(Inbound::Carried)
            .chain(self.queued.remove(&tick).into_iter().flatten())
            .collect();

        // Plan against T-1. Seat observations decide which controller owns T's input,
        // while teleports and the other observations cannot affect the planner's view.
        let generated =
            bot_rules.map_or_else(Vec::new, |rules| bots::collect(self, rules, tick, &inbound));
        let start = output::Before::new(&self.state);
        let Observed {
            teleported,
            arrivals,
            departures,
        } = self.observe(&inbound);
        inbound.extend(generated.into_iter().map(Inbound::Command));
        let commands = self.commands(tick, &inbound);
        let mut writes = Intake::default();
        let mut intake_facts = Vec::new();
        if !teleported.is_empty() {
            let warped: BTreeSet<_> = teleported.iter().map(|&(body, _)| body).collect();
            self.state.hooks.retain(|_, hook| {
                let owner_warped = warped.contains(&BodyId::Actor(hook.owner));
                let target_warped = matches!(hook.phase, HookPhase::Pulling { target, .. }
                    if warped.contains(&BodyId::Actor(target)));
                if owner_warped || target_warped {
                    intake_facts.push(Fact::HookReleased {
                        owner: hook.owner,
                        reason: HookRelease::Relocated,
                    });
                    false
                } else {
                    true
                }
            });
        }
        apply::reward_kills(&mut self.state, &inbound, &mut intake_facts);
        self.bodies.redraw_stale();
        let bodies = self.bodies.before_solve();
        let before = IntakeView {
            start: self.view(tick),
            bodies: &bodies,
        };
        let intents = mechanics.intake(before, &inbound, &commands, &mut writes);
        for (id, hunter) in writes.hunters {
            self.state.actors.get_mut(&id).expect("hunter").hunter = Some(hunter);
        }
        for (id, aim) in writes.aim {
            if let Some(actor) = self.state.actors.get_mut(&id) {
                actor.aim = aim;
            }
        }
        for (id, window) in writes.boosts {
            if let Some(actor) = self.state.actors.get_mut(&id) {
                actor.statuses.insert(Status::Boost, window);
            }
        }
        for (id, dash) in writes.dashes {
            if let Some(actor) = self.state.actors.get_mut(&id) {
                actor.dash = dash;
            }
        }
        for (id, fling) in writes.flings {
            if let Some(actor) = self.state.actors.get_mut(&id) {
                actor.fling = fling;
            }
        }
        for (id, ready_at) in writes.skill_ready_at {
            if let Some(actor) = self.state.actors.get_mut(&id) {
                actor.deadlines.skill_ready_at = ready_at;
            }
        }
        for (id, ready_at) in writes.weapon_ready_at {
            self.state
                .actors
                .get_mut(&id)
                .expect("weapon user")
                .deadlines
                .weapon_ready_at = ready_at;
        }
        for (id, inventory) in writes.inventories {
            self.state
                .actors
                .get_mut(&id)
                .expect("inventory owner")
                .inventory = inventory;
        }
        for (id, change) in writes.hooks {
            if let Some(hook) = change {
                self.state.hooks.insert(id, hook);
            } else {
                self.state.hooks.remove(&id);
            }
        }
        if let Some(wall_x) = self.hazard_map.wall_at(tick) {
            self.state.hazard_x = Some(wall_x);
        }
        let impulses = apply::impulses(inbound.iter().filter_map(|entry| match *entry {
            Inbound::Carried(Carried::Impulse { body, impulse }) => Some((body, impulse)),
            _ => None,
        }));
        let solved = self.bodies.step(&writes.motors, &impulses, &writes.tethers);
        let effects = mechanics.resolve(
            ResolveView {
                start: self.view(tick),
                solved: AfterSolve::new(&solved, &self.bodies),
                launched_projectiles: &writes.projectiles,
                camera_contacts: &self.camera_contacts,
                history: &self.history,
            },
            &intents,
        );
        intake_facts.extend(writes.facts);
        let (mut changes, mut discontinuities) = self.apply(
            tick,
            mechanics,
            &solved,
            effects,
            Intaken {
                facts: intake_facts,
                start,
                roster: Roster {
                    arrivals,
                    departures,
                },
            },
        );
        for (body, request) in teleported {
            if let Some(pose) = self.bodies.pose(body) {
                changes.poses.insert(body, pose);
                discontinuities.push(Discontinuity::Warped(body));
            }
            discontinuities.push(Discontinuity::DevWarped { body, request });
        }
        discontinuities.sort_unstable();
        discontinuities.dedup();
        for &marker in &discontinuities {
            if let Discontinuity::Placed(BodyId::Actor(actor))
            | Discontinuity::Warped(BodyId::Actor(actor)) = marker
            {
                self.bots.clear_route(actor);
            }
        }
        self.cues.publish(&changes.events);
        let discovery = self.discover(tick, &inbound);
        self.remember(&discovery);
        self.tick = tick;
        #[cfg(test)]
        {
            let mut mirror = self.mirror.take().expect("mirror");
            mirror.apply(tick, &changes, &discontinuities);
            assert_eq!(
                mirror,
                self.snapshot(),
                "the mirror diverged at tick {tick}"
            );
            self.mirror = Some(mirror);
        }
        Some(CompletedTick {
            tick,
            inbound,
            solved,
            changes,
            discontinuities,
            discovery,
        })
    }

    /// Observations enter as recorded inbound records, never as writes between ticks (27.2
    /// Boundary). Input lead is the receive boundary's and changes no match state. A dev
    /// teleport moves its body before the solve and returns it as a discontinuity. Arrivals and
    /// departures (the waiting yard's, #1428) are handed to the apply, which places and removes
    /// them with the tick's other lifecycle changes.
    fn observe(&mut self, inbound: &[Inbound]) -> Observed {
        let mut teleported = Vec::new();
        let mut arrivals: Vec<(ActorId, Point, f64)> = Vec::new();
        let mut departures = Vec::new();
        let mut request = 0u32;
        for entry in inbound {
            let Inbound::Observation(observation) = *entry else {
                continue;
            };
            match observation {
                Observation::ViewLag { actor, ticks } => {
                    if let Some(record) = self.state.actors.get_mut(&actor) {
                        record.view_lag = ticks;
                    }
                }
                Observation::InputLead { .. } => {}
                Observation::Join { actor, .. } | Observation::Leave { actor } => {
                    if let Some(record) = self.state.actors.get_mut(&actor) {
                        record.bot = matches!(observation, Observation::Leave { .. });
                        // A live draft belongs to the seat and its kit, even across handovers.
                        if let Observation::Join { kit: Some(kit), .. } = observation
                            && record.hunter.is_none()
                            && !matches!(kit, Kit::Pyromaniac | Kit::Frost | Kit::Brawler)
                        {
                            record.kit = Some(kit);
                        }
                        // A bot sees the world directly and is compensated for nothing.
                        record.view_lag = 0;
                        // A new controller starts with no held fire. Dropping the old
                        // charge here prevents the first neutral sample from punching.
                        if let Some(hunter) = &mut record.hunter {
                            hunter.trigger_down = false;
                            hunter.charge_at = 0;
                        }
                        self.input.reset(actor);
                    }
                }
                Observation::Teleport { body, to } => {
                    let ordinal = request;
                    request += 1;
                    if !self.teleport_clear(body, to) {
                        continue;
                    }
                    if let Some(angle) = self.bodies.angle(body) {
                        self.bodies.warp(body, to, angle);
                        teleported.push((body, ordinal));
                    }
                }
                Observation::Arrive { actor, at, aim } => {
                    let absent = self.state.actors.get(&actor).is_some_and(|record| {
                        record.presence == Presence::Pending && record.respawn_at.is_none()
                    });
                    if absent && at[0].is_finite() && at[1].is_finite() && aim.is_finite() {
                        // A later arrival of the same actor in the tick replaces an earlier one.
                        arrivals.retain(|&(other, ..)| other != actor);
                        arrivals.push((actor, at, aim));
                    }
                }
                Observation::Depart { actor } => {
                    if self.state.active(actor) {
                        departures.push(actor);
                    } else {
                        // Leaving before an arrival in the same tick has placed it cancels the arrival.
                        arrivals.retain(|&(other, ..)| other != actor);
                    }
                }
            }
        }
        Observed {
            teleported,
            arrivals,
            departures,
        }
    }

    /// A dev teleport's destination (24). An actor moves only while active, and only to a point inside
    /// the bounds where it can stand. Static geometry permits `STATIC_TOLERANCE` overlap. Closed
    /// gates, solid props and other active actors permit contact only. Scenario teleports of other
    /// bodies skip these checks.
    fn teleport_clear(&mut self, body: BodyId, to: Point) -> bool {
        let BodyId::Actor(actor) = body else {
            return true;
        };
        let Some(radius) = self.bodies.dynamic_radius(body) else {
            return false;
        };
        if !self.state.active(actor) || !to[0].is_finite() || !to[1].is_finite() {
            return false;
        }
        let [x, y] = to;
        if self.bounds.is_some_and(|[min_x, min_y, max_x, max_y]| {
            x - radius < min_x || x + radius > max_x || y - radius < min_y || y + radius > max_y
        }) {
            return false;
        }
        self.bodies.redraw_stale();
        if !self.bodies.clear_disk(to, radius, true, STATIC_TOLERANCE) {
            return false;
        }
        let before = self.bodies.before_solve();
        let others: Vec<_> = self
            .state
            .actors
            .keys()
            .filter(|&&other| other != actor && self.state.active(other))
            .map(|&other| BodyId::Actor(other))
            .collect();
        others.into_iter().all(|other| {
            match (before.position(other), self.bodies.dynamic_radius(other)) {
                (Some([ox, oy]), Some(r)) => crate::math::hypot(x - ox, y - oy) >= radius + r,
                _ => true,
            }
        })
    }

    /// R12: discovery samples after the terminal check and rewind capture, so a stranded,
    /// escaped or departed contestant does not sample, and an eye uses its committed pose.
    /// Applies a discovery to the contestants' memory. A line-of-sight sample reads the ground
    /// records (#1301): an item is where its body is, or at its stored spot while it has none.
    fn remember(&mut self, discovery: &Discovery) {
        let (state, bodies) = (&self.state, &mut self.bodies);
        discovery::remember(
            discovery,
            state,
            self.sampler.as_mut(),
            || discovery::Ground {
                items: state
                    .items
                    .iter()
                    .filter_map(|(&id, item)| {
                        let at = item.position(bodies.position(BodyId::Item(id)))?;
                        Some((id, at, *item))
                    })
                    .collect(),
                containers: state
                    .containers
                    .iter()
                    .filter_map(|(&id, record)| {
                        if record.opened {
                            return None;
                        }
                        let (at, angle) = match record.kind {
                            ContainerKind::Trunk { at, .. } => (at, 0.0),
                            _ => bodies.container_pose(id)?,
                        };
                        Some((
                            id,
                            discovery::RememberedContainer {
                                at,
                                angle,
                                kind: record.kind,
                            },
                        ))
                    })
                    .collect(),
            },
            &mut self.memory,
        );
    }

    /// Every active contestant samples at its starting pose so the first frame and T1's bot
    /// intent use the same opening knowledge.
    fn open_discovery(&mut self) {
        let bodies = &mut self.bodies;
        let samples = self
            .state
            .actors
            .iter()
            .filter(|(id, actor)| {
                id.kind == ActorKind::Contestant && actor.presence == Presence::Active
            })
            .filter_map(|(&actor, _)| {
                let eye = bodies.position(BodyId::Actor(actor))?;
                Some(DiscoverySample { actor, eye })
            })
            .collect();
        self.remember(&Discovery {
            gates: Vec::new(),
            samples,
        });
    }

    fn discover(&mut self, tick: Tick, inbound: &[Inbound]) -> Discovery {
        let contestants: Vec<_> = self
            .state
            .actors
            .iter()
            .filter(|(id, _)| id.kind == ActorKind::Contestant)
            .map(|(&id, actor)| (id, actor.presence == Presence::Active))
            .collect();
        let bodies = &mut self.bodies;
        Discovery {
            gates: discovery::gate_observations(inbound),
            samples: discovery::samples(
                tick,
                contestants.into_iter().map(|(id, active)| {
                    (
                        id,
                        active.then(|| bodies.position(BodyId::Actor(id))).flatten(),
                    )
                }),
            ),
        }
    }

    /// R12 and R3: the committed state after apply, including same-tick admissions, warps
    /// and removals. Items and gates are recorded only where they changed.
    fn capture(&mut self, solved: &Solved, admitted: &[ItemId], facts: &[Fact]) -> RewindFrame {
        let mut frame = RewindFrame::default();
        for (&id, actor) in &self.state.actors {
            if actor.presence == Presence::Active
                && let Some(pose) = self.bodies.position(BodyId::Actor(id))
            {
                frame.poses.insert(id, pose);
            }
        }
        for body in solved.bodies() {
            let BodyId::Item(id) = body else { continue };
            let before = solved.path(body).expect("solved body")[0];
            if let Some(after) = self.bodies.position(body)
                && after != before
            {
                frame.items.insert(id, after);
                frame.items_before.insert(id, before);
            }
        }
        for &id in admitted {
            if let Some(after) = self.bodies.position(BodyId::Item(id)) {
                frame.items.insert(id, after);
            }
        }
        for fact in facts {
            if let Fact::GateChanged { gate, open, .. } = *fact {
                frame.gates_before.entry(gate).or_insert(!open);
                frame.gates.insert(gate, self.state.gates[&gate].open);
            }
        }
        frame
    }

    fn view(&self, tick: Tick) -> View<'_> {
        View {
            tick,
            time_limit: self.time_limit,
            seed: self.seed,
            state: &self.state,
            sight: &self.sight,
            sight_gates: &self.sight_gates,
            bounds: self.bounds,
            hazard_map: &self.hazard_map,
            sites: &self.sites,
            bodies: &self.bodies,
        }
    }

    fn commands(&mut self, tick: Tick, inbound: &[Inbound]) -> Vec<Command> {
        let mut newest = BTreeMap::<ActorId, Command>::new();
        for entry in inbound {
            let Inbound::Command(command) = *entry else {
                continue;
            };
            if newest
                .get(&command.actor)
                .is_none_or(|old| old.seq < command.seq)
            {
                newest.insert(command.actor, command);
            }
        }
        let mut commands = Vec::new();
        for (&id, actor) in &self.state.actors {
            if actor.presence != Presence::Active {
                continue;
            }
            let command = if let Some(&command) = newest.get(&id).filter(|command| {
                self.input
                    .acknowledged(id)
                    .is_none_or(|seq| seq < command.seq)
            }) {
                self.input.spend(command);
                Some(command)
            } else {
                self.input.held(id, tick)
            };
            // Keep consuming the queue through a freeze. A blocked press must
            // neither execute this tick nor queue up for the first tick of thaw.
            if let Some(command) = command
                && actor.frozen_until().is_none()
            {
                commands.push(command);
            }
        }
        commands
    }

    fn apply<M: Mechanics>(
        &mut self,
        tick: Tick,
        mechanics: &M,
        solved: &Solved,
        mut effects: Effects<M::Claim, M::Placement>,
        intaken: Intaken,
    ) -> (Changes, Vec<Discontinuity>) {
        let Intaken {
            mut facts,
            start,
            roster,
        } = intaken;
        for (owner, fling) in std::mem::take(&mut effects.flings) {
            let actor = self.state.actors.get_mut(&owner).expect("grapple owner");
            actor.fling = Some(fling);
        }
        for (owner, ready_at) in std::mem::take(&mut effects.skill_ready_at) {
            let actor = self.state.actors.get_mut(&owner).expect("grapple owner");
            actor.deadlines.skill_ready_at = ready_at;
        }
        // Merge first. Mark eliminations now so none of these actors can win a later claim.
        let rules = mechanics.before_merge(&mut self.state, tick);
        let (deaths, bled) = apply::merge(&mut self.state, self.seed, tick, rules, &mut effects);
        self.camera_contacts = effects.camera_contacts;
        gladiators::apply_effects(&mut self.state, tick, effects.kits);
        mechanics.after_merge(
            &mut self.state,
            ApplyStage {
                tick,
                seed: self.seed,
                bodies: &self.bodies,
            },
            &deaths,
            bled,
        );
        let mut commit = Commit {
            lifecycle: effects.lifecycle,
            ..Commit::default()
        };
        for death in &deaths {
            self.state
                .actors
                .get_mut(&death.actor)
                .expect("eliminated actor")
                .presence = Presence::Eliminated;
            facts.push(Fact::Eliminated { actor: death.actor });
        }
        // A departure leaves as an elimination does, without its event: inactive from here, so it neither claims nor
        // holds a spot in this tick's placement, and the sync removes its body. One whose presence the tick already
        // changes keeps that change.
        let presence_set: BTreeSet<_> = commit
            .lifecycle
            .iter()
            .filter_map(|effect| match *effect {
                Lifecycle::SetPresence { actor, .. } => Some(actor),
                _ => None,
            })
            .collect();
        for actor in roster.departures {
            if self.state.active(actor) && !presence_set.contains(&actor) {
                self.state
                    .actors
                    .get_mut(&actor)
                    .expect("departing actor")
                    .presence = Presence::Pending;
                commit.lifecycle.push(Lifecycle::SetPresence {
                    actor,
                    presence: Presence::Pending,
                });
            }
        }
        commit.arrivals = roster.arrivals;
        apply::credit_eliminations(&mut self.state, self.seed, tick, &deaths, &mut commit);
        mechanics.eliminations(
            self.view(tick),
            &deaths,
            &mut effects.placements,
            &mut commit,
        );

        effects
            .claims
            .retain(|(actor, _)| self.state.active(*actor));
        let mut placement = Placement {
            pending: effects.placements,
            reserved: BTreeMap::new(),
        };
        mechanics.claims(
            &mut self.state,
            ClaimStage {
                tick,
                seed: self.seed,
                solved,
                bounds: self.bounds,
                sight_gates: &self.sight_gates,
                bodies: &mut self.bodies,
            },
            effects.claims,
            &mut placement,
            &mut commit,
        );
        let view = ClaimView {
            tick,
            seed: self.seed,
            solved: AfterSolve::new(solved, &self.bodies),
            bounds: self.bounds,
            sight_gates: &self.sight_gates,
            bodies: &self.bodies,
        };
        let placed = mechanics.place(&mut self.state, view, placement, &mut commit);
        let hooks = effects.new_hooks.into_iter().filter_map(|(owner, hook)| {
            let lost_target = matches!(hook.phase, HookPhase::Pulling { target, .. } if !self.state.active(target));
            let lost_tool = hook.tool().is_some()
                && !self.state.actors.get(&owner).is_some_and(|actor| hook.has_tool(actor));
            if !self.state.active(owner) || lost_target || lost_tool {
                facts.push(Fact::HookReleased { owner, reason: HookRelease::EndpointGone });
                return None;
            }
            Some((SpawnKey { source: Entity::Actor(owner), ordinal: 0 }, Spawn::Hook(hook)))
        });
        let projectiles = effects
            .new_projectiles
            .into_iter()
            .map(|(key, projectile)| (key, Spawn::Projectile(projectile)));
        let mut placed: Vec<_> = placed.into_iter().chain(projectiles).chain(hooks).collect();
        placed.sort_by_key(|(key, _)| *key);
        let additions = self.ids.spawn(&mut self.state, placed, &mut facts);
        let admitted = additions.admitted_items();
        let mut touched = output::Touched::default();
        touched.lifecycle(&commit.lifecycle);

        let synced = apply::sync(
            &mut self.state,
            &mut self.bodies,
            commit.lifecycle,
            additions,
            &deaths,
            &mut facts,
        );
        let lost = mechanics.after_sync(
            &mut self.state,
            ApplyStage {
                tick,
                seed: self.seed,
                bodies: &self.bodies,
            },
        );
        let removed = &synced.removed;
        for &body in removed {
            if let BodyId::Actor(actor) = body {
                self.input.reset(actor);
            }
        }
        for (id, deadlines) in commit.deadlines {
            if let Some(actor) = self.state.actors.get_mut(&id) {
                actor.deadlines = deadlines;
            }
        }

        self.carried = commit.carried;
        self.carried.extend(
            apply::impulses(effects.impulses)
                .into_iter()
                .filter(|(body, _)| self.bodies.is_dynamic(*body) && !removed.contains(body))
                .map(|(body, impulse)| Carried::Impulse { body, impulse }),
        );
        let mut synced = vec![synced];
        // R12: a started tick completes, then any terminal predicate ends the match.
        let slots_spent =
            !self.state.exits.is_empty() && self.state.exits.iter().all(|exit| exit.slots == 0);
        let contestant_active = self.state.actors.iter().any(|(id, actor)| {
            id.kind == ActorKind::Contestant && actor.presence == Presence::Active
        });
        self.finished =
            tick == self.time_limit || (!self.endless && (slots_spent || !contestant_active));
        if self.finished {
            let stranded = self
                .state
                .actors
                .iter()
                .filter_map(|(&id, actor)| {
                    (id.kind == ActorKind::Contestant && actor.presence == Presence::Active)
                        .then_some(Lifecycle::SetPresence {
                            actor: id,
                            presence: Presence::Stranded,
                        })
                })
                .collect();
            let strand = apply::sync(
                &mut self.state,
                &mut self.bodies,
                stranded,
                apply::Additions::default(),
                &[],
                &mut facts,
            );
            for &body in &strand.removed {
                if let BodyId::Actor(actor) = body {
                    self.input.reset(actor);
                }
            }
            synced.push(strand);
            self.queued.clear();
            facts.push(Fact::Finished);
        }
        mechanics.finish_apply(&mut self.state, tick, rules);
        facts.extend(effects.facts);
        facts.extend(commit.facts);
        let frame = self.capture(solved, &admitted, &facts);
        self.history.insert(tick, frame);
        facts.retain(|fact| match *fact {
            Fact::HookAttached { owner, target } => self.state.hooks.values().any(|hook| {
                hook.owner == owner
                    && matches!(hook.phase, HookPhase::Pulling { target: to, .. } if to == target)
            }),
            Fact::Placed {
                placed: Entity::Hook(id),
                ..
            } => self.state.hooks.contains_key(&id),
            _ => true,
        });
        let events = self.ids.publish(tick, facts.clone());
        output::changes(
            tick,
            &lost,
            start,
            touched,
            &self.state,
            &mut self.bodies,
            solved,
            &synced,
            &facts,
            events,
        )
    }
}

#[cfg(test)]
mod tests;
