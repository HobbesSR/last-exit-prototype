//! What crosses between the core and JavaScript for a match, and the live match the WASM exports own (27.3, #1284).
//!
//! [`boundary`] lists every value that crosses. Each is an ordinary Rust type with a derived [`Layout`], whose module
//! documentation gives the word rules, so a field is declared once, on the record it belongs to, and
//! `tick-layout.generated.ts` carries it to TypeScript. A match reads a [`Setup`], then per tick an [`Inbound`] queue, and
//! writes a [`LiveStep`]. The rest are questions JavaScript asks between ticks.
//!
//! What a value may hold is checked where it is declared (`#[layout(check = ...)]`). [`Setup::refused`] is the checks that
//! need more than one of a setup's parts.
//!
//! JavaScript numbers an actor by its `actor_word`: `(kind << 32) | seat`, below 2^53.

use std::collections::BTreeMap;

use super::bots::{BotTrace, RosterBot};
use super::presentation::{Effect, EffectKind};
use super::*;
use crate::discovery::DiscoveryMap;
use crate::layout::{Boundary, Layout, SAFE_INTEGER, Writer, decode};
pub use crate::layout::{CodecError, Reader, Result};
use crate::sight::{GateSet, SightIndex};

/// Everything a match start takes besides the map's handles.
#[derive(Layout)]
pub struct Setup {
    pub seed: u64,
    pub time_limit: Tick,
    /// What `state` is built from, and empty once it has been.
    pub opening: Opening,
    /// Built from `opening` once the content and catalogue it needs are read.
    #[layout(skip)]
    pub state: State,
    pub bodies: BTreeMap<BodyId, BodySpec>,
    pub hazard_areas: Vec<[f64; 4]>,
    pub webs: BTreeMap<TrapId, SpiderWeb>,
    /// Whether the hazard wall closes, as the content times it.
    pub wall: bool,
    /// The world box actors and spots must lie in: `min x, min y, max x, max y`.
    pub bounds: Option<[f64; 4]>,
    pub entry_x: f64,
    /// In roster order.
    pub roster: Vec<RosterBot>,
    pub content: MatchRules,
    /// The content's items, resolved (`item-catalogue.ts`), in authored order.
    pub catalogue: ItemCatalogue,
    pub world: MatchWorld,
    /// Arranged knowledge per contestant (`Scenario::know`). Empty for a room.
    pub known: BTreeMap<ActorId, Known>,
    /// Only the time limit ends the match (`Scenario::endless`): the waiting yard's (#1428).
    pub endless: bool,
}

/// What a scenario arranged for one contestant to know: surveyed cells and remembered doors.
#[derive(Clone, Debug, Layout, PartialEq)]
pub struct Known {
    pub surveyed: Vec<u32>,
    pub gates: BTreeMap<GateId, DoorMemory>,
}

/// What a live step sends: the completed tick, and what it presents beside its records (`presentation.rs`), which is
/// derived and never the core's truth.
#[derive(Layout)]
pub struct LiveStep {
    pub completed: CompletedTick,
    /// In event order.
    pub effects: Vec<Effect>,
}

/// A bot's remaining route.
#[derive(Layout)]
pub struct BotRoute {
    pub actor: ActorId,
    pub route: Vec<Point>,
}

/// What a bot decided this tick, and its remaining route.
#[derive(Layout)]
pub struct TracedBot {
    pub actor: ActorId,
    pub trace: BotTrace,
    pub route: Vec<Point>,
}

/// A permanent spring between two of a lab's props.
#[derive(Layout)]
#[layout(check = LabSpring::refused)]
pub struct LabSpring {
    pub a: u32,
    pub b: u32,
    pub rest: f64,
    pub stiffness: f64,
    pub damping: f64,
    pub max_force: f64,
}

impl LabSpring {
    fn refused(&self) -> Option<&'static str> {
        (self.rest <= 0.0 || self.stiffness < 0.0 || self.damping < 0.0 || self.max_force < 0.0)
            .then_some("invalid lab spring")
    }
}

/// The solver's final substep, for the Physics Lab.
#[derive(Layout)]
pub struct LabDiagnostics {
    pub contacts: Vec<LabContact>,
    pub forces: Vec<LabForce>,
}

#[derive(Layout)]
pub struct LabContact {
    pub a: BodyId,
    pub b: BodyId,
    pub point: Point,
    pub normal: Point,
    pub distance: f64,
}

#[derive(Layout)]
pub struct LabForce {
    pub body: BodyId,
    pub point: Point,
    pub force: Point,
}

/// The map's handles, which JavaScript owns and the core copies.
#[derive(Clone, Copy, Default)]
pub struct Handles<'a> {
    pub roofs: Option<&'a DiscoveryMap>,
    pub sight: Option<(&'a SightIndex, &'a GateSet)>,
    pub discovery: Option<(&'a DiscoveryMap, &'a SightIndex, &'a GateSet)>,
}

/// What `loot_draw` reads: a parity check of `loot::draw_loot` against `drawLoot` only.
#[derive(Layout)]
pub struct LootDraw {
    /// The seed's low word.
    pub seed: u32,
    /// For tiers 0 to 5.
    pub weights: [f64; 6],
    pub labels: Vec<String>,
    pub key: String,
    pub catalogue: ItemCatalogue,
}

/// The index, in authored catalogue order, of the definition `loot::draw_loot` picks; -1 for none and -2 for words that do
/// not decode.
pub fn loot_draw(words: &[f64]) -> f64 {
    let Ok(draw) = crate::layout::decode::<LootDraw>(words) else {
        return -2.0;
    };
    super::loot::draw_loot(
        &draw.catalogue,
        draw.seed,
        &draw.key,
        &draw.weights,
        &draw.labels,
    )
    .and_then(|(id, _)| draw.catalogue.iter().position(|(other, _)| other == id))
    .map_or(-1.0, |index| index as f64)
}

/// Every value that crosses, and which side writes it.
pub fn boundary() -> Boundary {
    use Writer::{Core, JavaScript};
    Boundary::default()
        .root::<Setup>(JavaScript)
        .root::<Inbound>(JavaScript)
        .root::<LabSpring>(JavaScript)
        // A list of these is a prediction island's bodies.
        .root::<BodySpec>(JavaScript)
        .root::<PredictionMap>(JavaScript)
        .root::<PredictionFrame>(JavaScript)
        .root::<PredictionInput>(JavaScript)
        .root::<LootDraw>(JavaScript)
        .root::<Predicted>(Core)
        .root::<LiveStep>(Core)
        .root::<Snapshot>(Core)
        .root::<Memory>(Core)
        .root::<Cue>(Core)
        .root::<BotRoute>(Core)
        .root::<TracedBot>(Core)
        .root::<LabDiagnostics>(Core)
}

impl Setup {
    /// Decodes a whole buffer and opens it. Any malformed or leftover word is an error, and so is an opening the match cannot
    /// hold, at word zero.
    pub fn decode(words: &[f64]) -> Result<Self> {
        let mut setup: Self = decode(words)?;
        let refusal = match setup.open() {
            Ok(()) => setup.refused(),
            Err(why) => Some(why),
        };
        match refusal {
            Some(what) => Err(CodecError {
                at: 0,
                what,
                opening_actor: None,
            }),
            None => Ok(setup),
        }
    }

    fn open(&mut self) -> std::result::Result<(), &'static str> {
        let opening = std::mem::take(&mut self.opening);
        self.state = opening.state(self.content.exit_slots, &self.catalogue)?;
        // Only a fuse gives a mine's authored warning a meaning (26.1, schema 54).
        if self.content.traps.mine.fuse == 0 {
            for trap in self.state.traps.values_mut() {
                if let TrapKind::Mine { warning, .. } = &mut trap.kind {
                    *warning = false;
                }
            }
        }
        if let Some(tuning) = self.content.gladiators {
            let roster = gladiators::Roster {
                tuning,
                kits: self.content.kits,
            };
            roster.open(&mut self.state, &mut self.bodies)?;
        } else if self
            .state
            .actors
            .values()
            .any(|a| matches!(a.kit, Some(Kit::Pyromaniac | Kit::Frost | Kit::Brawler)))
        {
            return Err("kit requires gladiator rules");
        }
        Ok(())
    }

    #[cfg(test)]
    pub fn encode(&self) -> Vec<f64> {
        let mut words = Vec::new();
        self.put(&mut words);
        words
    }

    /// What a setup's parts may not say together.
    pub(super) fn refused(&self) -> Option<&'static str> {
        let refusals: [fn(&Self) -> Option<&'static str>; 5] = [
            Self::containers_refused,
            Self::opening_refused,
            Self::equipment_refused,
            Self::roster_refused,
            Self::known_refused,
        ];
        refusals.iter().find_map(|refused| refused(self))
    }

    fn containers_refused(&self) -> Option<&'static str> {
        let rows = (self.bodies.keys()).filter(|body| matches!(body, BodyId::Container(_)));
        let mut dynamic = (self.state.containers.iter())
            .filter(|(_, c)| !matches!(c.kind, ContainerKind::Trunk { .. }));
        (rows.count() != dynamic.clone().count()
            || !dynamic.all(|(&id, _)| self.bodies.contains_key(&BodyId::Container(id))))
        .then_some("the containers and their body rows disagree")
    }

    /// The opening's moving bodies as `try_start` inserts them, held to the body capacity every later placement keeps
    /// (`placement.rs`): active actors, placed items, props and containers. Unplaced items wait for placement.
    fn opening_refused(&self) -> Option<&'static str> {
        let state = &self.state;
        if self.webs.keys().any(|id| {
            !matches!(
                state.traps.get(id).map(|t| t.kind),
                Some(TrapKind::Spider { .. })
            )
        }) {
            return Some("web needs a spider");
        }
        if self.content.traps.camera.is_some()
            && self.world.camera_headings.len() != state.sensors.len()
        {
            return Some("each camera needs a heading");
        }
        let moving = self.bodies.iter().filter(|(id, spec)| {
            spec.params.kind != crate::physics::KIND_STATIC
                && match id {
                    BodyId::Actor(actor) => state.active(*actor),
                    BodyId::Item(item) => {
                        (state.items.get(item)).is_none_or(|item| item.unplaced_at.is_none())
                    }
                    _ => true,
                }
        });
        (moving.count() > DropTuning::ceiling(self.world.body_capacity))
            .then_some("the opening holds more moving bodies than the dynamic-body ceiling")
    }

    fn equipment_refused(&self) -> Option<&'static str> {
        let (state, items, catalogue) = (&self.state, &self.content.items, &self.catalogue);
        let ordinary = items.ordinary_slot_count();
        let tool = |item: &CarriedItem| matches!(item.equipment.kind, EquipmentKind::Tool { .. });
        if items.dedicated_tool_slot
            && state.actors.values().any(|Actor { inventory, .. }| {
                let slots = &inventory.slots;
                usize::from(inventory.selected) > ordinary
                    || slots[..ordinary].iter().flatten().any(tool)
                    || slots[ordinary].is_some_and(|item| !tool(&item))
                    || slots[ordinary + 1..].iter().any(Option::is_some)
            })
        {
            return Some("invalid opening inventory for the dedicated tool layout");
        }
        let mut ground = state.items.values().filter_map(|item| match item.loot {
            Loot::Equipment(equipment) => Some(equipment.kind),
            Loot::AccessKey | Loot::Ammo { .. } | Loot::Bandage => None,
        });
        let mut carried = (state.actors.values())
            .flat_map(|actor| actor.inventory.slots.iter().flatten())
            .map(|item| item.equipment.kind);
        (!ground.all(|kind| catalogue.supports(kind))
            || !carried.all(|kind| catalogue.supports_carried(kind)))
        .then_some("opening equipment has no matching item definition")
    }

    fn roster_refused(&self) -> Option<&'static str> {
        let (roster, actors) = (&self.roster, &self.state.actors);
        let seats: BTreeSet<_> = roster.iter().map(|seat| seat.actor).collect();
        if seats.len() != roster.len() || !seats.iter().all(|seat| actors.contains_key(seat)) {
            return Some("invalid bot roster seat");
        }
        let ranks: BTreeSet<_> = roster.iter().map(|seat| seat.rank).collect();
        (!ranks.into_iter().eq(0..roster.len())).then_some("invalid bot roster ordering")
    }

    fn known_refused(&self) -> Option<&'static str> {
        let State { actors, gates, .. } = &self.state;
        if !(self.known.keys())
            .all(|actor| actor.kind == ActorKind::Contestant && actors.contains_key(actor))
        {
            return Some("arranged knowledge names no contestant");
        }
        (!(self.known.values().flat_map(|known| known.gates.keys()))
            .all(|gate| gates.contains_key(gate)))
        .then_some("arranged knowledge remembers no gate of the map")
    }

    /// Builds the scenario, copying the handles' maps so JavaScript's gate mask and polygon
    /// buffers never alias the match's.
    #[allow(clippy::field_reassign_with_default)]
    pub fn into_scenario(self, handles: Handles<'_>) -> (Scenario, Combat, u64, Tick) {
        let wall = (self.wall).then(|| self.content.wall(self.world.extent[0], self.time_limit));
        let combat = Combat::of(self.content, self.catalogue, self.world);
        let mut scenario = Scenario::default();
        scenario.impacts = combat.rules.gladiators.as_ref().map(|g| g.tuning.impact);
        scenario.state = self.state;
        scenario.webs = self.webs;
        for (id, spec) in self.bodies {
            scenario.body(id, spec);
        }
        scenario.floor_drag(combat.movement.floor_drag());
        scenario.reaches(combat.reaches);
        for area in self.hazard_areas {
            scenario.hazard_area(area);
        }
        if let Some(wall) = wall {
            scenario.hazard_wall(wall);
        }
        if let Some([x0, y0, x1, y1]) = self.bounds {
            scenario.bounds([x0, y0], [x1, y1]);
        }
        if self.endless {
            scenario.endless();
        }
        if let Some((index, gates)) = handles.sight {
            scenario.sight(
                std::sync::Arc::new(index.clone()),
                std::sync::Arc::new(gates.clone()),
            );
        }
        if let Some((map, index, gates)) = handles.discovery {
            scenario.discovery(map.clone(), index.clone(), gates.clone());
        }
        for (actor, known) in self.known {
            scenario.know(actor, known.surveyed, known.gates);
        }
        (scenario, combat, self.seed, self.time_limit)
    }
}

// ---- The live match

/// A match the WASM exports own: the new tick, its rules, and the buffers JavaScript reads.
pub struct LiveMatch {
    game: Match,
    rules: Combat,
    presented: super::presentation::Presentation,
    /// The last completed tick, for a room to read.
    last: Option<LiveStep>,
    input: Vec<f64>,
    flags: Vec<u8>,
    output: Vec<f64>,
}

impl LiveMatch {
    pub fn new(setup: &[f64], handles: Handles<'_>) -> Result<Self> {
        let mut setup = Setup::decode(setup)?;
        let planner = super::bots::Planner::new(
            setup.content.bots(std::mem::take(&mut setup.roster)),
            setup.entry_x,
            handles.roofs.map(DiscoveryMap::covers),
        );
        let radii = super::admission::Radii::of(&setup.bodies);
        let (mut scenario, rules, seed, time_limit) = setup.into_scenario(handles);
        scenario.planner(planner).place_opening();
        let mut game = scenario
            .try_start(seed, time_limit)
            .map_err(|actor| CodecError {
                at: 0,
                what: "no legal opening placement",
                opening_actor: Some(actor),
            })?;
        let start = game.snapshot();
        let mut presented =
            super::presentation::Presentation::start(&start.state, &start.poses, radii);
        if game.sampler.is_some() {
            for &actor in start.state.actors.keys() {
                presented.learn(actor, game.memory(actor));
            }
        }
        Ok(Self {
            game,
            rules,
            presented,
            last: None,
            input: Vec::new(),
            flags: Vec::new(),
            output: Vec::new(),
        })
    }

    pub fn entry_x(&self) -> f64 {
        self.game.bots.map.entry_x
    }

    pub fn covers(&self) -> Option<&crate::discovery::Covers> {
        self.game.bots.map.covers.as_deref()
    }

    pub(crate) fn set_navigation(
        &mut self,
        navigation: &std::rc::Rc<crate::runtime_navigation::RuntimeNavigation>,
    ) -> bool {
        if self.game.tick != 0
            || self.game.bots.map.navigation.is_some()
            || !navigation.matches(self.game.bounds, self.game.state().gates.len())
        {
            return false;
        }
        self.game.bots.map.navigation = Some(navigation.clone());
        true
    }

    pub fn navigation(&self) -> Option<&crate::runtime_navigation::RuntimeNavigation> {
        self.game.bots.map.navigation.as_deref()
    }

    /// The input buffer, resized to `words`. Each call may move it.
    pub fn input(&mut self, words: usize) -> &mut [f64] {
        self.input.resize(words, 0.0);
        &mut self.input
    }

    /// Submits the input buffer's `count` inbound rows for `tick`, one flag per row: 1 when the match queued it. Each row
    /// follows a count of its words, so one that does not decode is refused with the rest unharmed. A bad count refuses its row
    /// and every one after it.
    pub fn submit(&mut self, tick: Tick, count: usize) -> u32 {
        let Self {
            game, input, flags, ..
        } = self;
        flags.clear();
        flags.resize(count, 0);
        let mut rows = Reader::new(input);
        for flag in flags.iter_mut() {
            // Without a sound count, nothing says where the next row starts.
            let Ok(row) = rows.framed() else { break };
            *flag = u8::from(decode::<Inbound>(row).is_ok_and(|row| game.submit(tick, row)));
        }
        flags.iter().map(|&queued| u32::from(queued)).sum()
    }

    /// Queues one inbound row for `tick`. False when the match refuses it.
    pub fn queue(&mut self, tick: Tick, row: Inbound) -> bool {
        self.game.submit(tick, row)
    }

    /// The last completed tick, or zero.
    pub fn tick(&self) -> Tick {
        self.game.tick
    }

    pub fn flags(&self) -> &[u8] {
        &self.flags
    }

    /// A permanent spring between two setup props, configured before the first lab tick.
    pub fn lab_spring(&mut self) -> bool {
        self.game.tick == 0
            && decode::<LabSpring>(&self.input).is_ok_and(|s| {
                let parameters = [s.rest, s.stiffness, s.damping, s.max_force];
                self.game.bodies.lab_spring(s.a, s.b, parameters)
            })
    }

    /// The Lab can inject a test impulse into the carried work for its next solve.
    /// Match command submission continues to reserve carried rows for the core.
    pub fn lab_impulse(&mut self, actor: f64, x: f64, y: f64) -> bool {
        let Some(actor) = word_actor(actor) else {
            return false;
        };
        let impulse = [x, y];
        if self.game.finished
            || !impulse.iter().all(|value| value.is_finite())
            || !self
                .game
                .state()
                .actors
                .get(&actor)
                .is_some_and(|actor| actor.presence == Presence::Active)
        {
            return false;
        }
        self.game.carried.push(Carried::Impulse {
            body: BodyId::Actor(actor),
            impulse,
        });
        true
    }

    /// Replaces the output buffer with a value's words.
    fn send(&mut self, value: &impl Layout) {
        self.output.clear();
        value.put(&mut self.output);
    }

    /// Private final-substep samples from the match's solver, encoded only on request.
    pub fn lab_diagnostics(&mut self) {
        let bodies = &mut self.game.bodies;
        let contacts = (bodies.lab_contacts().take(256))
            .map(|(a, b, [x, y, nx, ny, distance])| LabContact {
                a,
                b,
                point: [x, y],
                normal: [nx, ny],
                distance,
            })
            .collect();
        let forces = (bodies.lab_forces())
            .map(|(body, [x, y, fx, fy])| LabForce {
                body,
                point: [x, y],
                force: [fx, fy],
            })
            .collect();
        self.send(&LabDiagnostics { contacts, forces });
    }

    /// Steps one tick and encodes it into the output buffer. False once the match is over.
    pub fn step(&mut self) -> bool {
        self.output.clear();
        let Some(tick) = self.game.step_with_bots(&self.rules, Some(&self.rules)) else {
            return false;
        };
        let made = self.presented.take(
            tick.tick,
            &tick.changes,
            &tick.discontinuities,
            self.game.state(),
            &self.rules,
        );
        let step = LiveStep {
            completed: tick,
            effects: made.to_vec(),
        };
        self.send(&step);
        let tick = &step.completed;
        if self.game.sampler.is_some() {
            let named: BTreeSet<ActorId> = tick
                .discovery
                .gates
                .iter()
                .map(|gate| gate.actor)
                .chain(tick.discovery.samples.iter().map(|sample| sample.actor))
                .collect();
            for actor in named {
                self.presented.learn(actor, self.game.memory(actor));
            }
        }
        self.last = Some(step);
        true
    }

    /// The match itself, as of its last completed tick.
    pub fn game(&self) -> &Match {
        &self.game
    }

    /// Every dynamic body's committed pose.
    pub fn poses(&mut self) -> BTreeMap<BodyId, Pose> {
        self.game.bodies.dynamic_poses()
    }

    /// What the last completed tick presents beside its records.
    pub fn presented(&self) -> &super::presentation::Presentation {
        &self.presented
    }

    /// The last completed tick; none before the first.
    pub fn last(&self) -> Option<&LiveStep> {
        self.last.as_ref()
    }

    pub fn rules(&self) -> &Combat {
        &self.rules
    }

    /// An effect arranged before the start (`Presentation::arrange`). False for an unknown kind,
    /// a non-finite place or radius, or an expiry that is not a tick.
    pub fn arrange_effect(&mut self, kind: f64, at: Point, radius: f64, expires_at: f64) -> bool {
        let kind = decode::<EffectKind>(&[kind]).ok();
        let expiry =
            (expires_at >= 0.0 && expires_at.fract() == 0.0 && expires_at <= Tick::MAX as f64)
                .then_some(expires_at as Tick);
        match (kind, expiry) {
            (Some(kind), Some(expiry))
                if at.iter().all(|v| v.is_finite()) && radius.is_finite() =>
            {
                self.presented.arrange(kind, at, radius, expiry);
                true
            }
            _ => false,
        }
    }

    /// Records where an actor stands when it has no body at the start. Nothing changes once a
    /// place is known.
    pub fn stand(&mut self, actor: f64, at: Point) {
        if let Some(actor) = word_actor(actor) {
            self.presented.stand(actor, at);
        }
    }

    pub fn bot_routes(&mut self) {
        let routes: Vec<_> = (self.game.bots.planned_routes())
            .map(|(actor, route)| BotRoute {
                actor,
                route: route.to_vec(),
            })
            .collect();
        self.send(&routes);
    }

    pub fn bot_traces(&mut self) {
        let traces: Vec<_> = (self.game.bots.traces())
            .map(|(actor, &trace, route)| TracedBot {
                actor,
                trace,
                route: route.to_vec(),
            })
            .collect();
        self.send(&traces);
    }

    pub fn snapshot(&mut self) {
        let snapshot = self.game.snapshot();
        self.send(&snapshot);
    }

    /// 0 for an actor that keeps none.
    pub fn memory(&mut self, actor: f64) {
        let memory = word_actor(actor).and_then(|actor| self.game.memory(actor));
        let memory = memory.cloned();
        self.send(&memory);
    }

    pub fn bot_route(&mut self, actor: f64) {
        let route = word_actor(actor).map_or(&[][..], |id| self.game.bots.route(id));
        let route = route.to_vec();
        self.send(&route);
    }

    pub fn heard(&mut self, actor: f64) {
        let cues = word_actor(actor).map_or_else(Vec::new, |actor| self.game.heard(actor));
        self.send(&cues);
    }

    /// The last sequence spent for the actor, or -1.
    pub fn acknowledged(&self, actor: f64) -> f64 {
        word_actor(actor)
            .and_then(|actor| self.game.acknowledged(actor))
            .map_or(-1.0, |seq| seq as f64)
    }

    pub fn output(&self) -> &[f64] {
        &self.output
    }
}

fn word_actor(word: f64) -> Option<ActorId> {
    (word >= 0.0 && word.fract() == 0.0 && word <= SAFE_INTEGER as f64)
        .then(|| actor_from_word(word as u64))
        .flatten()
}
