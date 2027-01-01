//! Survivor interactions and their deadlines (27.2 R3, R4, R8 and R9).

use std::collections::{BTreeMap, BTreeSet};

use crate::grid::Grid;
use crate::math::{cos, hypot, sin};

use super::combat::extend;
use super::content::CameraTuning;
use super::placement::{LOOT_RADIUS, rail_landing};
use super::*;

/// Radial sensors in content predating directional cameras.
const SENSOR_REACH: f64 = 180.0;
const CHARGE_JITTER: f64 = 0.05;
const REVEAL_TICKS: Tick = 65;
pub(super) const RAIL_COOLDOWN: Tick = 180;
const TARGET_CONTEST: u64 = 0x696e_7472_0000_0000;
const SLOT_CONTEST: u64 = 0x6578_6974_0000_0000;
const GATE_CONTEST: u64 = 0x6761_7465_0000_0000;
const RAIL_CONTEST: u64 = 0x7261_696c_0000_0000;
const CONTAINER_CONTEST: u64 = 0x636f_6e74_0000_0000;

/// Immutable lookup tables for authored interactables and sensors.
pub(super) struct Sites {
    /// The reaches the lookup grids cover and the match reads (`View::reaches`).
    pub(super) reaches: Reaches,
    targets: Vec<Target>,
    target_grid: Grid,
    sensor_grid: Grid,
}

impl Sites {
    pub(super) fn new(state: &State, reaches: Reaches) -> Self {
        let (targets, bounds): (Vec<_>, Vec<_>) = state
            .gates
            .iter()
            .map(|(&id, gate)| {
                (
                    Target::Gate(id),
                    reach_bounds(gate.position, reaches.widest(Reach::Gate)),
                )
            })
            .chain(state.stations.iter().map(|(&id, station)| {
                (
                    Target::Station(id),
                    reach_bounds(
                        station.position,
                        reaches
                            .widest(Reach::Charge)
                            .max(reaches.widest(Reach::Transit)),
                    ),
                )
            }))
            .unzip();
        let target_grid = Grid::for_bounds(bounds);
        let sensor_grid = Grid::for_bounds(state.sensors.iter().map(|&[x, y]| [x, y, 0.0, 0.0]));
        Self {
            reaches,
            targets,
            target_grid,
            sensor_grid,
        }
    }

    fn near(&self, [x, y]: Point) -> impl Iterator<Item = Target> + '_ {
        self.target_grid
            .at(x, y)
            .into_iter()
            .map(|index| self.targets[index as usize])
    }
}

fn reach_bounds([x, y]: Point, reach: f64) -> [f64; 4] {
    [x - reach, y - reach, 2.0 * reach, 2.0 * reach]
}

pub struct InteractionRules {
    pub camera: Option<CameraTuning>,
    pub camera_headings: Vec<f64>,
    /// The world distance unit supplied by match setup.
    pub tile: f64,
    pub transit_base: f64,
    pub transit_per_unit: f64,
    /// Ticks a charging or exit channel must hold to complete (17.8 LR12).
    pub channel_ticks: Tick,
}

impl Default for InteractionRules {
    fn default() -> Self {
        Self {
            camera: None,
            camera_headings: Vec::new(),
            tile: 40.0,
            transit_base: 0.0,
            transit_per_unit: 0.0,
            channel_ticks: 60,
        }
    }
}

/// One gesture per input. A nominated interaction takes precedence over a selected rail
/// destination, which in turn takes precedence over a targetless interact.
#[derive(Clone, Copy, Debug)]
pub enum InteractionIntent {
    Interact(Option<Target>),
    Rail(StationId),
    Draft(u32),
    Recover,
    Attend,
}

impl InteractionIntent {
    pub(super) fn from_input(input: Input) -> Option<Self> {
        if input.target == Some(Target::Unresolved) {
            // A failed nomination allows no other gesture (R8): pressed, it is rejected.
            input.interact.then_some(Self::Interact(input.target))
        } else if input.interact && input.target.is_some() {
            Some(Self::Interact(input.target))
        } else if let Some(destination) = input.transit {
            Some(Self::Rail(destination))
        } else if let Some(token) = input.draft {
            Some(Self::Draft(token))
        } else if input.recover {
            Some(Self::Recover)
        } else {
            input.interact.then_some(Self::Interact(None))
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub enum InteractionClaim {
    Item(ItemClaim),
    StartChannel(Channel),
    AdvanceChannel {
        channel: Channel,
        allowed: bool,
        distance: f64,
    },
    Gate {
        id: GateId,
        open: bool,
        can_pay: bool,
    },
    Rail(Transit),
    Draft(u32),
    Recover(StationId),
    Attend(StationId),
    EndRecovery {
        completed: bool,
    },
    Container(ContainerId),
}

impl From<Channel> for InteractionClaim {
    fn from(channel: Channel) -> Self {
        Self::StartChannel(channel)
    }
}

impl From<ItemClaim> for InteractionClaim {
    fn from(claim: ItemClaim) -> Self {
        Self::Item(claim)
    }
}

impl InteractionRules {
    fn detects(
        &self,
        view: &ResolveView<'_>,
        origin: Point,
        id: ActorId,
        contacts: &mut BTreeSet<(u32, ActorId)>,
    ) -> bool {
        let sensors = &view.start.state.sensors;
        if sensors.is_empty() {
            return false;
        }
        let [x, y] = origin;
        let r = self.camera.map_or(SENSOR_REACH, |camera| camera.range);
        let nearby = view
            .start
            .sites
            .sensor_grid
            .candidates(x - r, y - r, x + r, y + r);
        let mut detected = false;
        for index in nearby {
            let at = sensors[index as usize];
            let range = distance(origin, at);
            if range >= r {
                continue;
            }
            if let Some(camera) = self.camera {
                let heading = self.camera_headings[index as usize];
                let forward = (x - at[0]) * cos(heading) + (y - at[1]) * sin(heading);
                if forward < camera.cone * range || !view.current().line_clear(at, origin) {
                    continue;
                }
                contacts.insert((index, id));
            }
            detected = true;
        }
        detected
    }

    pub(super) fn resolve_into(
        &self,
        view: &ResolveView<'_>,
        intents: impl Iterator<Item = (ActorId, CommandSource, InteractionIntent)>,
        items: &ItemRules,
        effects: &mut Effects<InteractionClaim, DropRequest>,
    ) {
        let state = view.start.state;
        for (id, source, intent) in intents {
            let rewind = view.rewound(id);
            let claim = view
                .solved
                .position(BodyId::Actor(id))
                .and_then(|origin| match intent {
                    InteractionIntent::Interact(target) => {
                        self.select(view, &rewind, id, origin, target, items, source)
                    }
                    station_action => {
                        let (&source, _) = state.stations.iter().find(|(_, station)| {
                            station.kind == StationKind::Transit
                                && distance(origin, station.position)
                                    < view.start.reaches().of(Reach::Transit, id)
                                && rewind.line_clear(origin, station.position)
                        })?;
                        let actor = &state.actors[&id];
                        let claim = match station_action {
                            InteractionIntent::Attend => {
                                return Some(InteractionClaim::Attend(source));
                            }
                            InteractionIntent::Rail(to) => {
                                self.rail(view, id, origin, source, Some(to))
                            }
                            InteractionIntent::Draft(token) => {
                                actor.hunter.as_ref()?.choice(token)?;
                                Some(InteractionClaim::Draft(token))
                            }
                            InteractionIntent::Recover
                                if actor.hunter.is_some() && actor.vitals.health.short() =>
                            {
                                Some(InteractionClaim::Recover(source))
                            }
                            _ => None,
                        }?;
                        effects.claims.push((id, InteractionClaim::Attend(source)));
                        Some(claim)
                    }
                });
            if let Some(claim) = claim {
                effects.claims.push((id, claim));
            } else {
                effects.facts.push(Fact::Rejected {
                    actor: id,
                    reason: match intent {
                        // Reading the panel is a presence signal, never an action to reject.
                        InteractionIntent::Attend => continue,
                        InteractionIntent::Interact(Some(Target::Item(item))) => {
                            Rejection::Pickup(item)
                        }
                        InteractionIntent::Interact(target) => Rejection::Interaction(target),
                        InteractionIntent::Rail(to) => Rejection::Transit(to),
                        InteractionIntent::Draft(_) | InteractionIntent::Recover => {
                            Rejection::Interaction(None)
                        }
                    },
                });
            }
        }

        let current = view.current();
        for (&id, actor) in &state.actors {
            if let Some(hunter) = &actor.hunter
                && let Some(station) = hunter.recovery_station
            {
                let at = state.stations[&station].position;
                let valid = view
                    .solved
                    .position(BodyId::Actor(id))
                    .is_some_and(|origin| {
                        distance(origin, at) < view.start.reaches().of(Reach::Transit, id)
                            && current.line_clear(origin, at)
                    });
                if !valid || view.start.tick >= hunter.recover_until {
                    effects
                        .claims
                        .push((id, InteractionClaim::EndRecovery { completed: valid }));
                }
            }
            if id.kind != ActorKind::Contestant || actor.presence != Presence::Active {
                continue;
            }
            let body = BodyId::Actor(id);
            let Some(origin) = view.solved.position(body) else {
                continue;
            };
            if let Some(channel) = actor.channel {
                let (held, range) = match channel.target {
                    ChannelTarget::Station(id) => (
                        actor.inventory.slots.iter().flatten().any(|item| {
                            item.id == channel.cell
                                && matches!(item.equipment.kind, EquipmentKind::Cell { charge, capacity } if charge < items.catalogue.cell_capacity(capacity))
                        }),
                        state.stations.get(&id).filter(|station| station.kind == StationKind::Charging).map(|station| {
                            (station.position, Reach::Charge)
                        }),
                    ),
                    // A kit channel needs a carried medkit and something to mend; it has no reach.
                    ChannelTarget::Kit => (kit_usable(actor, channel.cell), None),
                    ChannelTarget::Exit(index) => (
                        actor.inventory.slots.iter().flatten().any(|item| {
                            matches!(item.equipment.kind, EquipmentKind::Cell { charge, .. } if charge >= 1)
                        }),
                        // Another contestant spending the slot ends this channel at once.
                        state
                            .exits
                            .get(index as usize)
                            .filter(|exit| exit.slots > 0)
                            .map(|exit| (exit.position, Reach::Extraction)),
                    ),
                };
                let still = if channel.target == ChannelTarget::Kit {
                    Some((0.0, true))
                } else {
                    range.map(|(at, reach)| {
                        (
                            distance(origin, at),
                            distance(origin, at) < view.start.reaches().of(reach, id)
                                && current.line_clear(origin, at),
                        )
                    })
                };
                let allowed = held
                    && !actor.incapacitated(view.start.tick)
                    && still.is_some_and(|(_, near)| near)
                    && view
                        .solved
                        .distance_travelled(body)
                        .is_some_and(|distance| distance <= CHARGE_JITTER);
                effects.claims.push((
                    id,
                    InteractionClaim::AdvanceChannel {
                        channel,
                        allowed,
                        distance: still.map_or(0.0, |(range, _)| range),
                    },
                ));
            }
            if !actor.has_status(Status::Cloak, view.start.tick)
                && self.detects(view, origin, id, &mut effects.camera_contacts)
            {
                extend(effects, id, Status::Reveal, view.start.tick, REVEAL_TICKS);
            }
        }
        // Each runner gets their own feedback, even when a group crosses together.
        effects.facts.extend(
            effects
                .camera_contacts
                .difference(view.camera_contacts)
                .map(|&(sensor, actor)| Fact::CameraSpotted { sensor, actor }),
        );
    }

    #[allow(clippy::too_many_arguments)]
    fn select(
        &self,
        view: &ResolveView<'_>,
        rewind: &Rewound<'_>,
        id: ActorId,
        origin: Point,
        nomination: Option<Target>,
        items: &ItemRules,
        source: CommandSource,
    ) -> Option<InteractionClaim> {
        let state = view.start.state;
        let actor = &state.actors[&id];
        let mut candidates = Vec::new();
        let mut consider = |target, tier, range, claim| {
            candidates.push((target, tier, range, claim));
        };
        if nomination.is_none_or(|target| target == Target::Extraction)
            && id.kind == ActorKind::Contestant
            && actor.inventory.slots.iter().flatten().any(
                |item| matches!(item.equipment.kind, EquipmentKind::Cell { charge, .. } if charge >= 1),
            )
        {
            // The nearest exit with a slot and a clear line; the lower index wins a tie.
            let nearest = state
                .exits
                .iter()
                .enumerate()
                .filter(|(_, exit)| exit.slots > 0)
                .map(|(index, exit)| (index, exit, distance(origin, exit.position)))
                .filter(|&(_, exit, range)| {
                    range < view.start.reaches().of(Reach::Extraction, id)
                        && rewind.line_clear(origin, exit.position)
                })
                .min_by(|a, b| a.2.total_cmp(&b.2).then(a.0.cmp(&b.0)));
            if let Some((index, _, range)) = nearest
                && let Some(cell) = fewest_charges(actor)
            {
                consider(
                    Target::Extraction,
                    1,
                    range,
                    InteractionClaim::StartChannel(Channel {
                        target: ChannelTarget::Exit(index as u32),
                        cell,
                        started: view.start.tick,
                    }),
                );
            }
        }

        let nearby: Vec<_> = nomination.map_or_else(
            || view.start.sites.near(origin).collect(),
            |target| vec![target],
        );
        for &target in &nearby {
            let Target::Station(station) = target else {
                continue;
            };
            let Some(record) = state.stations.get(&station) else {
                continue;
            };
            let range = distance(origin, record.position);
            match record.kind {
                StationKind::Charging
                    if id.kind == ActorKind::Contestant
                        && range < view.start.reaches().of(Reach::Charge, id) =>
                {
                    let cell = actor.inventory.slots.iter().flatten().find(|item| {
                        matches!(item.equipment.kind, EquipmentKind::Cell { charge, capacity } if charge < items.catalogue.cell_capacity(capacity))
                    });
                    if let Some(cell) = cell
                        && rewind.line_clear(origin, record.position)
                    {
                        consider(
                            target,
                            1,
                            range,
                            InteractionClaim::StartChannel(Channel {
                                target: ChannelTarget::Station(station),
                                cell: cell.id,
                                started: view.start.tick,
                            }),
                        );
                    }
                }
                StationKind::Transit
                    if range < view.start.reaches().of(Reach::Transit, id)
                        && rewind.line_clear(origin, record.position) =>
                {
                    if let Some(claim) = self.rail(view, id, origin, station, None) {
                        consider(target, 2, range, claim);
                    }
                }
                _ => {}
            }
        }

        for target in nearby {
            let Target::Gate(gate) = target else { continue };
            let Some(record) = state.gates.get(&gate) else {
                continue;
            };
            let open = !rewind.gate_open(gate.0 as usize);
            let can_pay = !open || !record.locked || actor.inventory.keys > 0;
            let range = distance(origin, record.position);
            if (open || record.door && !actor.bot)
                && (can_pay || nomination.is_some())
                && range < view.start.reaches().of(Reach::Gate, id)
                && rewind.line_clear_ignoring(origin, record.position, Some(gate))
            {
                consider(
                    target,
                    2,
                    range,
                    InteractionClaim::Gate {
                        id: gate,
                        open,
                        can_pay,
                    },
                );
            }
        }

        let find_items = match nomination {
            Some(Target::Item(item)) => Some(Some(item)),
            None => Some(None),
            _ => None,
        };
        if let Some(nominated) = find_items {
            for claim in items.explicit_candidates(view, rewind, id, origin, nominated) {
                consider(Target::Item(claim.item), 2, claim.distance, claim.into());
            }
        }
        // Containers move, so they are looked up at their solved positions rather than in `Sites`' static grid: a scan
        // of the map's containers per interact gesture, which only a pressed interact pays (slice 1 of #1468).
        if id.kind == ActorKind::Contestant {
            let named = match nomination {
                Some(Target::Container(container)) => Some(container),
                _ => None,
            };
            if named.is_some() || (nomination.is_none() && source == CommandSource::Player) {
                let low = named.unwrap_or(ContainerId(0));
                let high = named.unwrap_or(ContainerId(u32::MAX));
                for (&container, record) in state.containers.range(low..=high) {
                    if record.opened {
                        continue;
                    }
                    let at = match record.kind {
                        ContainerKind::Trunk { at, .. } => at,
                        _ => {
                            let Some(at) = view.solved.position(BodyId::Container(container))
                            else {
                                continue;
                            };
                            at
                        }
                    };
                    let range = distance(origin, at);
                    if range < view.start.reaches().of(Reach::Container, id)
                        && record.kind.accessible(origin)
                        && rewind.line_clear(origin, at)
                        && record.kind.spill().is_none_or(|spill| {
                            view.start.bodies.clear_disk(spill, LOOT_RADIUS, true, 0.0)
                        })
                    {
                        consider(
                            Target::Container(container),
                            2,
                            range,
                            InteractionClaim::Container(container),
                        );
                    }
                }
            }
        }
        let hash = |target| {
            let word = match target {
                Target::Extraction => 0,
                Target::Station(id) => (1 << 32) | u64::from(id.0),
                Target::Gate(id) => (2 << 32) | u64::from(id.0),
                Target::Item(id) => (3 << 32) | u64::from(id.0),
                Target::Unresolved => 4 << 32,
                Target::Container(id) => (5 << 32) | u64::from(id.0),
            };
            contest_score(
                view.start.seed,
                view.start.tick,
                TARGET_CONTEST ^ actor_word(id),
                word,
            )
        };
        candidates
            .into_iter()
            .min_by(|a, b| {
                a.1.cmp(&b.1)
                    .then_with(|| a.2.total_cmp(&b.2))
                    .then_with(|| (hash(a.0), a.0).cmp(&(hash(b.0), b.0)))
            })
            .map(|(_, _, _, claim)| claim)
    }

    fn rail(
        &self,
        view: &ResolveView<'_>,
        actor: ActorId,
        origin: Point,
        source: StationId,
        nominated: Option<StationId>,
    ) -> Option<InteractionClaim> {
        let state = view.start.state;
        if actor.kind != ActorKind::Gladiator
            || (state.actors[&actor].hunter.is_some() && nominated.is_none())
            || view.start.tick < state.actors[&actor].deadlines.transit_ready_at
        {
            return None;
        }
        let mut ahead = state.stations.iter().filter(|&(&id, station)| {
            id != source
                && station.kind == StationKind::Transit
                && state
                    .hazard_x
                    .is_none_or(|wall| station.position[0] > wall + self.tile)
        });
        let (&destination, station) = if let Some(id) = nominated {
            ahead.find(|&(&dest, _)| dest == id)?
        } else {
            ahead
                .clone()
                .find(|(_, station)| station.position[0] > origin[0] + self.tile)
                .or_else(|| ahead.next())?
        };
        let ticks = (self.transit_base + self.transit_per_unit * distance(origin, station.position))
            .round() as Tick;
        Some(InteractionClaim::Rail(Transit {
            destination,
            origin,
            arrive_at: view.start.tick.saturating_add(ticks),
        }))
    }

    pub(super) fn settle(
        &self,
        state: &mut State,
        stage: ClaimStage<'_>,
        claims: Vec<(ActorId, InteractionClaim)>,
        combat: &Combat,
        placement: &mut Placement<DropRequest>,
        commit: &mut Commit,
    ) -> ChargeChanges {
        let items = &combat.items;
        let mut extraction = Vec::new();
        let mut gates = BTreeMap::<GateId, Vec<_>>::new();
        let mut rails = Vec::new();
        let mut containers = BTreeMap::<ContainerId, Vec<ActorId>>::new();
        let mut pickups = Vec::new();
        let mut charging = ChargeChanges::default();
        let mut advances = Vec::new();
        let hold = combat.station_light_ticks();
        let lights_out = stage.tick.saturating_add(hold);
        // A panel or recovery still active on T can first disengage on T+1.
        let after_disengaging = lights_out.saturating_add(1);
        state.station_lights.retain(|_, until| *until > stage.tick);
        for (actor, claim) in claims {
            match claim {
                InteractionClaim::Attend(station) => {
                    if hold > 0 {
                        state.station_lights.insert(station, after_disengaging);
                    }
                }
                InteractionClaim::Item(item) => pickups.push((actor, item)),
                InteractionClaim::Gate { id, open, can_pay } => {
                    gates.entry(id).or_default().push((actor, open, can_pay))
                }
                InteractionClaim::Rail(ride) => rails.push((actor, ride)),
                InteractionClaim::Draft(token) => {
                    if let Some(roster) = &combat.rules.gladiators {
                        let record = state.actors.get_mut(&actor).expect("draft claimant");
                        roster.pick(record, actor, stage.seed, token);
                    }
                }
                InteractionClaim::Recover(station) => {
                    let record = state.actors.get_mut(&actor).expect("recovering actor");
                    if let (Some(roster), Some(hunter)) =
                        (&combat.rules.gladiators, &mut record.hunter)
                    {
                        hunter.recovery_station = Some(station);
                        hunter.recover_at = stage.tick;
                        hunter.recover_until =
                            stage.tick.saturating_add(roster.tuning.recover_ticks);
                    }
                }
                InteractionClaim::EndRecovery { completed } => {
                    let record = state.actors.get_mut(&actor).expect("recovering actor");
                    if let Some(hunter) = &mut record.hunter {
                        hunter.stop_recovery();
                        if completed {
                            record.vitals.heal(record.vitals.health.max);
                        }
                    }
                }
                InteractionClaim::Container(id) => containers.entry(id).or_default().push(actor),
                InteractionClaim::StartChannel(channel) => {
                    charging.starts.insert(actor, channel);
                }
                InteractionClaim::AdvanceChannel {
                    channel,
                    allowed,
                    distance,
                } => advances.push((actor, channel, allowed, distance)),
            }
        }
        // A fresh start over a different target replaces the running channel, so that one does not advance.
        for (actor, channel, allowed, distance) in advances {
            if charging
                .starts
                .get(&actor)
                .is_some_and(|start| start.target != channel.target)
            {
                continue;
            }
            if !allowed {
                charging.stops.push((actor, channel));
            } else if stage.tick.saturating_sub(channel.started) >= self.channel_ticks {
                match channel.target {
                    ChannelTarget::Station(_) | ChannelTarget::Kit => {
                        charging.completions.push((actor, channel))
                    }
                    ChannelTarget::Exit(exit) => extraction.push((actor, exit, distance)),
                }
            }
        }
        let rank = |key, actor| {
            (
                contest_score(stage.seed, stage.tick, key, actor_word(actor)),
                actor,
            )
        };
        extraction.sort_unstable_by(|a, b| {
            a.1.cmp(&b.1)
                .then_with(|| a.2.total_cmp(&b.2))
                .then_with(|| rank(SLOT_CONTEST, a.0).cmp(&rank(SLOT_CONTEST, b.0)))
        });
        let mut escapes = Vec::new();
        for (actor, index, _) in extraction {
            if !state.active(actor) {
                continue;
            }
            let record = state.actors.get_mut(&actor).expect("extraction claimant");
            let target = ChannelTarget::Exit(index);
            let exit = &mut state.exits[index as usize];
            let spent = fewest_charges(record).filter(|_| exit.slots > 0);
            let Some(cell) = spent else {
                reject(
                    commit,
                    actor,
                    Rejection::Interaction(Some(Target::Extraction)),
                );
                // A spend earlier in this settle may already have stopped it; stop each channel once.
                if record.channel.take().is_some() {
                    commit.facts.push(Fact::ChannelStopped { actor, target });
                }
                continue;
            };
            if let Some((charge, _)) = cell_charge(record, cell) {
                *charge -= 1;
            }
            exit.slots -= 1;
            let slots = exit.slots;
            depart(record, actor, Presence::Escaped, commit);
            escapes.push(Fact::Escaped {
                actor,
                cell,
                exit: index,
                slots,
                remaining: 0,
            });
            if slots == 0 {
                // Every other channel at the spent exit ends with this spend, not on the next tick.
                for (&other, record) in state.actors.iter_mut() {
                    if record
                        .channel
                        .is_some_and(|channel| channel.target == target)
                    {
                        record.channel = None;
                        commit.facts.push(Fact::ChannelStopped {
                            actor: other,
                            target,
                        });
                    }
                }
            }
        }
        // The match-wide count falls in the order escapes are published (`publish`, by source), so the feed
        // counts down even when exits settle in another order.
        escapes.sort_unstable_by_key(|fact| fact.source());
        let mut left = state.exits.iter().map(|exit| exit.slots).sum::<u32>()
            + u32::try_from(escapes.len()).expect("escapes fit a u32");
        for mut fact in escapes {
            if let Fact::Escaped { remaining, .. } = &mut fact {
                left -= 1;
                *remaining = left;
            }
            commit.facts.push(fact);
        }
        rails.sort_unstable_by_key(|&(actor, ride)| {
            rank(RAIL_CONTEST ^ u64::from(ride.destination.0), actor)
        });
        let (instant, timed): (Vec<_>, Vec<_>) = rails
            .into_iter()
            .partition(|(_, ride)| ride.arrive_at == stage.tick);
        for (actor, ride) in timed {
            // Timed trains preflight against T's scene without reserving a future landing.
            if rail_landing(
                state,
                stage.as_view(),
                actor,
                state.stations[&ride.destination].position,
                &placement.reserved,
                commit,
            )
            .is_some()
            {
                let record = state.actors.get_mut(&actor).expect("transit claimant");
                record.transit = Some(ride);
                if let Some(hunter) = &mut record.hunter {
                    hunter.travel_at = stage.tick;
                    hunter.travel_to = state.stations[&ride.destination].position;
                    hunter.stop_recovery();
                }
                depart(record, actor, Presence::Transit, commit);
                commit.facts.push(Fact::TransitDeparted {
                    actor,
                    destination: ride.destination,
                });
            } else {
                reject(commit, actor, Rejection::Transit(ride.destination));
            }
        }
        for (gate, mut attempts) in gates {
            attempts.sort_unstable_by_key(|&(actor, _, _)| {
                rank(GATE_CONTEST ^ u64::from(gate.0), actor)
            });
            let winner = attempts.iter().find(|&&(_, _, can_pay)| can_pay);
            let mut blocked = false;
            if let Some(&(actor, open, _)) = winner
                && state.gates[&gate].open != open
            {
                blocked = !open && gate_occupied(state, stage.as_view(), gate);
                if !blocked {
                    let record = state.gates.get_mut(&gate).expect("claimed gate");
                    if open && record.locked {
                        state
                            .actors
                            .get_mut(&actor)
                            .expect("gate claimant")
                            .inventory
                            .keys -= 1;
                        record.locked = false;
                    }
                    record.open = open;
                    stage.bodies.sync_gate(gate, open);
                    commit.lifecycle.push(Lifecycle::SyncGate(gate));
                    commit.facts.push(Fact::GateChanged { actor, gate, open });
                }
            }
            let record = &state.gates[&gate];
            for &(actor, open, can_pay) in &attempts {
                if !can_pay {
                    reject(commit, actor, Rejection::GateLocked(gate));
                } else if winner.is_some_and(|&(_, desired, _)| open != desired) {
                    reject(commit, actor, Rejection::GateContested(gate));
                } else if blocked {
                    reject(commit, actor, Rejection::GateOccupied(gate));
                }
                commit.carried.push(Carried::GateObserved {
                    actor,
                    gate,
                    open: record.open,
                    locked: record.locked,
                });
            }
        }
        for (container, mut attempts) in containers {
            attempts.sort_unstable_by_key(|&actor| {
                rank(CONTAINER_CONTEST ^ u64::from(container.0), actor)
            });
            let record = state
                .containers
                .get_mut(&container)
                .expect("claimed container");
            let (winner, losers) = if record.opened {
                (None, &attempts[..])
            } else {
                (Some(attempts[0]), &attempts[1..])
            };
            if let Some(actor) = winner {
                record.opened = true;
                commit
                    .facts
                    .push(Fact::ContainerOpened { actor, container });
                let roll = &record.roll;
                let at = record.kind.spill().unwrap_or_else(|| {
                    stage
                        .as_view()
                        .solved
                        .position(BodyId::Container(container))
                        .expect("claimed container body")
                });
                let draw = loot::draw_loot(
                    &items.catalogue,
                    stage.seed as u32,
                    &roll.key,
                    &roll.weights,
                    &roll.labels,
                );
                if let Some((definition, item)) = draw
                    && let Some(loot) = loot::loot_of(&items.catalogue, definition, item)
                {
                    placement.reserved.insert(
                        SpawnKey {
                            source: Entity::Container(container),
                            ordinal: 0,
                        },
                        Spawn::Item {
                            id: None,
                            item: GroundItem {
                                building: None,
                                loot,
                                lineage: None,
                                unplaced_at: Some(at),
                                dropped_by: None,
                                pickup_ready_at: stage.tick,
                            },
                            body: None,
                        },
                    );
                }
            }
            for &actor in losers {
                reject(
                    commit,
                    actor,
                    Rejection::Interaction(Some(Target::Container(container))),
                );
            }
        }
        // Include departures committed above and arrivals still waiting for a clear landing.
        // An open menu, a channel and several trips may all illuminate the same station.
        if hold > 0 {
            for actor in state.actors.values() {
                if let Some(ride) = actor.transit {
                    let until = state.station_lights.entry(ride.destination).or_default();
                    *until = (*until).max(lights_out);
                }
                if let Some(id) = actor
                    .hunter
                    .as_ref()
                    .and_then(|hunter| hunter.recovery_station)
                {
                    state.station_lights.insert(id, after_disengaging);
                }
            }
        }
        pickups.retain(|(actor, _)| state.active(*actor));
        items.settle_claims(state, stage.as_view(), pickups, placement, commit);
        commit.instant_rails = instant;
        charging
    }

    pub(super) fn charge(
        &self,
        state: &mut State,
        tick: Tick,
        changes: ChargeChanges,
        items: &ItemRules,
        commit: &mut Commit,
    ) {
        let ChargeChanges {
            starts,
            stops,
            completions,
        } = changes;
        for (actor, channel) in stops {
            if !state.active(actor) {
                continue;
            }
            let record = state.actors.get_mut(&actor).expect("channelling actor");
            // A spend in this tick's settle may already have stopped it; stop each channel once.
            if record.channel.take().is_some() {
                commit.facts.push(Fact::ChannelStopped {
                    actor,
                    target: channel.target,
                });
            }
        }
        for (actor, channel) in completions {
            if !state.active(actor) {
                continue;
            }
            let record = state.actors.get_mut(&actor).expect("channelling actor");
            let station = match channel.target {
                ChannelTarget::Station(station) => station,
                ChannelTarget::Kit => {
                    record.channel = None;
                    items.finish_kit(record, actor, channel, tick, commit);
                    continue;
                }
                ChannelTarget::Exit(_) => continue,
            };
            record.channel = None;
            if let Some((amount, capacity)) = cell_charge(record, channel.cell)
                && *amount < items.catalogue.cell_capacity(capacity)
            {
                *amount += 1;
                commit.facts.push(Fact::CellCharged { actor, station });
            } else {
                commit.facts.push(Fact::ChannelStopped {
                    actor,
                    target: channel.target,
                });
            }
        }
        for (actor, channel) in starts {
            if !state.active(actor) {
                continue;
            }
            let record = state.actors.get_mut(&actor).expect("channelling claimant");
            if record
                .channel
                .is_some_and(|held| held.target == channel.target)
            {
                continue;
            }
            let valid = match channel.target {
                ChannelTarget::Station(_) => {
                    cell_charge(record, channel.cell).is_some_and(|(amount, capacity)| {
                        *amount < items.catalogue.cell_capacity(capacity)
                    })
                }
                ChannelTarget::Exit(index) => {
                    state
                        .exits
                        .get(index as usize)
                        .is_some_and(|exit| exit.slots > 0)
                        && fewest_charges(record).is_some()
                }
                ChannelTarget::Kit => kit_usable(record, channel.cell),
            };
            if valid {
                record.channel = Some(channel);
                commit.facts.push(Fact::ChannelStarted {
                    actor,
                    target: channel.target,
                });
            }
        }
    }
}

#[derive(Default)]
pub(super) struct ChargeChanges {
    starts: BTreeMap<ActorId, Channel>,
    stops: Vec<(ActorId, Channel)>,
    completions: Vec<(ActorId, Channel)>,
}

/// Whether the carried kit `cell` is a medkit, and its holder is hurt or bleeding.
pub(super) fn kit_usable(actor: &Actor, cell: ItemId) -> bool {
    actor.vitals.hurt()
        && actor.inventory.slots.iter().flatten().any(|item| {
            item.id == cell
                && matches!(
                    item.equipment.kind,
                    EquipmentKind::Stack {
                        kind: Utility::Medkit,
                        count: 1..
                    }
                )
        })
}

/// Exits spend from the carried cell holding the fewest whole charges, at least one: ties go to the lowest item ID.
fn fewest_charges(actor: &Actor) -> Option<ItemId> {
    actor
        .inventory
        .slots
        .iter()
        .flatten()
        .filter_map(|item| match item.equipment.kind {
            EquipmentKind::Cell { charge, .. } if charge >= 1 => Some((charge, item.id)),
            _ => None,
        })
        .min()
        .map(|(_, id)| id)
}

fn cell_charge(actor: &mut Actor, cell: ItemId) -> Option<(&mut u32, u32)> {
    let held = actor
        .inventory
        .slots
        .iter_mut()
        .flatten()
        .find(|item| item.id == cell)?;
    match &mut held.equipment.kind {
        EquipmentKind::Cell { charge, capacity } => Some((charge, *capacity)),
        _ => None,
    }
}

fn depart(record: &mut Actor, actor: ActorId, presence: Presence, commit: &mut Commit) {
    record.presence = presence;
    record.channel = None;
    commit
        .lifecycle
        .push(Lifecycle::SetPresence { actor, presence });
}

fn gate_occupied(state: &State, view: ClaimView<'_>, gate: GateId) -> bool {
    let Some(bounds @ [x, y, w, h]) = view
        .sight_gates
        .boxes
        .get(gate.0 as usize)
        .copied()
        .or_else(|| view.bodies.gate_box(gate))
    else {
        return false;
    };
    state
        .actors
        .keys()
        .filter(|&&actor| state.active(actor))
        .any(|&actor| {
            let body = BodyId::Actor(actor);
            let Some([px, py]) = view.solved.position(body) else {
                return false;
            };
            hypot(px - px.clamp(x, x + w), py - py.clamp(y, y + h))
                < view.solved.radius(body).expect("solved actor")
        })
        || view.bodies.floor_bodies_overlap_box(bounds)
}

fn reject(commit: &mut Commit, actor: ActorId, reason: Rejection) {
    commit.facts.push(Fact::Rejected { actor, reason });
}

fn distance(from: Point, to: Point) -> f64 {
    hypot(from[0] - to[0], from[1] - to[1])
}
