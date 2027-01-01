//! A match's frames: what a recording stores of each tick, and what a view is projected from (docs/27.3 "Frames").
//!
//! The store follows the match (`LiveMatch`): [`Frames::take`] after each step, in its order. Most of a frame is read
//! straight from the core's state when it is asked for. The store keeps what the core does not hold:
//! - the start's authored facts ([`Opening`]): labels, shapes, the ground's order, how the map placed each item;
//! - who holds each roster place, which Node says before each step and each frame ([`Frames::seat`]);
//! - body lifetimes ([`Lives`]), and the stage: effects and events, with the serial their IDs come from;
//! - lists a tick changes little of (ground items, gates, bodies), shared from frame to frame by `Rc`. A record is replaced
//!   when it changes and never edited, so its JSON is written once.
//!
//! The first-class rules stay in the core: which fact makes an effect, how long it is drawn, who may receive what.

use std::cell::OnceCell;
use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;

use last_exit_core::tick::codec::LiveMatch;
use last_exit_core::tick::{
    ActorId, ActorKind, BodyId, Discontinuity as Marker, Entity, Fact, HookPhase, ItemId,
    ItemTuning, Loot, Point, Pose, Presence, Tick,
};

use crate::ids::{LIMIT, WireIds};
use crate::intake::Intake;
use crate::json::{Json, text};
use crate::layout::Layout;
use crate::records::{
    AuthoredTrap, Body, GroundItem, Handover, Life, Origin, Phase, Place, Player, PlayerContext,
    Projectile, SeatText, Station, Trap, blood, flying, projectile, remaining, variant,
};
use crate::schema::{
    Blood, BodyKind, Discontinuity, Effect, Event, EventKind, FrostMark, Gate, HookFlight, Item,
    Owner, Participant, PropProfile, Shape, Tether,
};

/// How many of the newest events a frame carries.
pub const KEPT_EVENTS: usize = 6;

/// What the store needs to know of a match at its start and cannot read from the core.
#[derive(Layout)]
pub struct Opening {
    pub version: String,
    pub duration: Tick,
    /// In roster order.
    pub places: Vec<Place>,
    pub actor_shapes: ActorShapes,
    pub loot_shape: Shape,
    /// By the core's prop and container numbers.
    pub props: Vec<Prop>,
    pub container_shapes: Vec<Option<Shape>>,
    pub buildings: Vec<String>,
    pub stations: Vec<Station>,
    pub traps: Vec<AuthoredTrap>,
    /// The map's loot, in the order frames list it.
    pub ground: Vec<PlacedItem>,
    /// The next item ID, once any item has one.
    pub item_serial: Option<u32>,
    pub serial: u32,
    /// Arranged before the start; an effect is drawn for its `life`.
    pub effects: Vec<Effect>,
    pub events: Vec<Event>,
    /// A match without an exit, and one without a wall, keep these.
    pub slots: u32,
    pub hazard_x: f64,
    pub channel_ticks: Tick,
    /// How far from a player what it may be sent lies.
    pub reach: f64,
    /// The key of the IDs viewers are sent, or none to send them as they are.
    pub wire_key: Option<Vec<u32>>,
}

#[derive(Layout)]
pub struct ActorShapes {
    pub contestant: Shape,
    pub gladiator: Shape,
}

#[derive(Layout)]
pub struct Prop {
    pub shape: Shape,
    /// An explosive barrel, whose record says so. The core lists a barrel only once it is hit.
    pub explosive: bool,
}

#[derive(Layout)]
pub struct PlacedItem {
    pub id: ItemId,
    pub at: Point,
    pub node_id: Option<String>,
    pub tier: Option<u32>,
}

/// A frame's record as a viewer is sent it.
pub trait Outward {
    type Sent;
    /// `whole` for a viewer who is sent every field of it.
    fn sent(&self, ids: &WireIds, whole: bool) -> Self::Sent;
}

/// A record frames share, with its JSON and its sent forms once they are asked for.
pub struct Kept<T: Outward> {
    pub record: T,
    text: OnceCell<Box<str>>,
    sent: [OnceCell<Rc<T::Sent>>; 2],
}

impl<T: Outward> Kept<T> {
    fn new(record: T) -> Rc<Self> {
        Rc::new(Self {
            record,
            text: OnceCell::new(),
            sent: Default::default(),
        })
    }

    pub fn sent(&self, ids: &WireIds, whole: bool) -> Rc<T::Sent> {
        let sent = || Rc::new(self.record.sent(ids, whole));
        self.sent[usize::from(whole)].get_or_init(sent).clone()
    }
}

impl<T: Json + Outward> Json for Kept<T> {
    fn json(&self, out: &mut String) {
        out.push_str(self.text.get_or_init(|| text(&self.record).into()));
    }
}

/// A list frames share, and the list of its records' sent forms.
pub struct Sharing<T: Outward> {
    rows: Vec<Rc<Kept<T>>>,
    sent: OnceCell<Rc<Vec<Rc<T::Sent>>>>,
}

pub type List<T> = Rc<Sharing<T>>;

impl<T: Outward> Sharing<T> {
    fn new(rows: Vec<Rc<Kept<T>>>) -> Rc<Self> {
        Rc::new(Self {
            rows,
            sent: OnceCell::new(),
        })
    }

    /// Every record's whole form.
    pub fn sent(&self, ids: &WireIds) -> Rc<Vec<Rc<T::Sent>>> {
        let sent = || Rc::new(self.rows.iter().map(|row| row.sent(ids, true)).collect());
        self.sent.get_or_init(sent).clone()
    }
}

impl<T: Json + Outward> Json for Sharing<T> {
    fn json(&self, out: &mut String) {
        self.rows.json(out);
    }
}

/// One tick's state. Cloning shares its lists.
#[derive(Clone)]
pub struct Frame {
    pub tick: Tick,
    pub phase: Phase,
    pub hazard_x: f64,
    pub slots: u32,
    pub exit_slots: Vec<u32>,
    pub serial: u32,
    pub players: Vec<Player>,
    pub items: List<GroundItem>,
    pub gates: List<Gate>,
    pub traps: Vec<Trap>,
    pub projectiles: Vec<Projectile>,
    pub effects: Vec<Effect>,
    pub opened_trunks: Vec<u32>,
    pub lit_stations: Vec<String>,
    pub events: Vec<Event>,
    pub blood: Vec<Blood>,
    pub item_serial: Option<u32>,
    pub bodies: List<Body>,
    pub tethers: Vec<Tether>,
    pub hook_flights: Vec<HookFlight>,
}

/// The bodies' lifetimes, from the core's discontinuity markers (27.3 "Frames"). A body gets a new presentation ID when it
/// enters the world and keeps it until it leaves. IDs count across the match, and the wire key maps them outward (#1164). A
/// generation counts within one lifetime, renewed by a warp, so `(id, generation)` changes whenever a viewer must not
/// interpolate (24.4), and no count of the match's placements or warps reaches a client.
#[derive(Default)]
pub struct Lives {
    serial: u32,
    lives: BTreeMap<BodyId, Life>,
    /// The bodies that entered the world in the last tick taken.
    placed: BTreeSet<BodyId>,
}

impl Lives {
    /// The bodies already in the world at the start, in body order.
    pub fn start(bodies: impl IntoIterator<Item = BodyId>) -> Self {
        let mut lives = Self::default();
        for body in bodies {
            lives.begin(body);
        }
        lives
    }

    fn begin(&mut self, body: BodyId) {
        self.serial += 1;
        let life = Life {
            id: self.serial,
            generation: 1,
        };
        self.lives.insert(body, life);
    }

    /// A completed tick's markers. Removals end lifetimes first, so a body that left and entered again in one tick starts a
    /// new one. A warp of a body with no lifetime starts one.
    pub fn take(&mut self, markers: &[Marker]) {
        self.placed.clear();
        for marker in markers {
            if let Marker::Removed(body) = marker {
                self.lives.remove(body);
            }
        }
        for marker in markers {
            match *marker {
                Marker::Placed(body) => {
                    self.begin(body);
                    self.placed.insert(body);
                }
                Marker::Warped(body) => match self.lives.get_mut(&body) {
                    Some(life) => life.generation += 1,
                    None => self.begin(body),
                },
                Marker::Removed(_) | Marker::DevWarped { .. } => {}
            }
        }
    }

    pub fn get(&self, body: BodyId) -> Option<Life> {
        self.lives.get(&body).copied()
    }

    pub fn placed(&self) -> &BTreeSet<BodyId> {
        &self.placed
    }
}

/// The ground list: each item where it first lay in the order, however often it is replaced.
#[derive(Default)]
struct Ground {
    order: BTreeMap<u32, Rc<Kept<GroundItem>>>,
    places: BTreeMap<ItemId, u32>,
    next: u32,
    list: Option<List<GroundItem>>,
}

impl Ground {
    fn put(&mut self, id: ItemId, item: GroundItem) {
        let next = &mut self.next;
        let place = *self.places.entry(id).or_insert_with(|| {
            *next += 1;
            *next
        });
        self.order.insert(place, Kept::new(item));
        self.list = None;
    }

    fn remove(&mut self, id: ItemId) {
        if let Some(place) = self.places.remove(&id) {
            self.order.remove(&place);
            self.list = None;
        }
    }

    fn get(&self, id: ItemId) -> Option<&GroundItem> {
        self.places.get(&id).map(|place| &self.order[place].record)
    }

    fn list(&mut self) -> List<GroundItem> {
        let order = &self.order;
        self.list
            .get_or_insert_with(|| Sharing::new(order.values().cloned().collect()))
            .clone()
    }
}

/// An effect with the first tick it is no longer drawn.
struct Drawn {
    record: Effect,
    expires_at: Tick,
}

/// Where a tick's presentation goes: effects and events, each taking its ID from `serial`.
struct Stage {
    serial: u32,
    effects: Vec<Drawn>,
    events: Vec<Event>,
}

impl Stage {
    fn next(&mut self) -> u32 {
        self.serial += 1;
        self.serial - 1
    }

    fn event(&mut self, event: Event) {
        let id = self.next();
        self.events.push(Event { id, ..event });
        let old = self.events.len().saturating_sub(KEPT_EVENTS);
        self.events.drain(..old);
    }
}

/// An event with only its kind and tick; the stage gives it its ID.
fn event(kind: EventKind, tick: Tick) -> Event {
    Event {
        id: 0,
        tick,
        kind,
        actor: None,
        target: None,
        source: None,
        slots_remaining: None,
        text: None,
        cell: None,
    }
}

pub struct Frames {
    opening: Opening,
    ids: WireIds,
    buildings: Vec<Rc<str>>,
    shapes: Shapes,
    slot_of: BTreeMap<ActorId, u32>,
    seats: Vec<SeatText>,
    tick: Tick,
    phase: Phase,
    /// Contestants the room stranded when it ended the match.
    stranded: BTreeSet<ActorId>,
    handovers: BTreeMap<ActorId, Handover>,
    origins: BTreeMap<ItemId, Origin>,
    ground: Ground,
    item_serial: Option<u32>,
    gates: List<Gate>,
    lives: Lives,
    poses: BTreeMap<BodyId, Pose>,
    /// The drawn bodies' records, and those the next frame must write again.
    bodies: BTreeMap<BodyId, Rc<Kept<Body>>>,
    dirty: BTreeSet<BodyId>,
    body_list: List<Body>,
    stage: Stage,
}

struct Shapes {
    contestant: Rc<Shape>,
    gladiator: Rc<Shape>,
    loot: Rc<Shape>,
    props: Vec<Rc<Shape>>,
    containers: Vec<Option<Rc<Shape>>>,
}

impl Frames {
    /// The frames of a match from here on, whose history until now is the opening's.
    pub fn new(game: &mut LiveMatch, opening: Opening, seats: Vec<SeatText>) -> Self {
        let poses = game.poses();
        let state = game.game().state();
        let slot_of = opening.places.iter().zip(0..);
        let shared = |shape: &Shape| Rc::new(shape.clone());
        let stage = Stage {
            serial: opening.serial,
            effects: opening
                .effects
                .iter()
                .map(|effect| Drawn {
                    record: effect.clone(),
                    expires_at: effect.life,
                })
                .collect(),
            events: opening.events.clone(),
        };
        let mut frames = Self {
            ids: WireIds::from_words(opening.wire_key.as_deref()),
            buildings: opening
                .buildings
                .iter()
                .map(|id| id.as_str().into())
                .collect(),
            shapes: Shapes {
                contestant: shared(&opening.actor_shapes.contestant),
                gladiator: shared(&opening.actor_shapes.gladiator),
                loot: shared(&opening.loot_shape),
                props: opening
                    .props
                    .iter()
                    .map(|prop| shared(&prop.shape))
                    .collect(),
                containers: opening
                    .container_shapes
                    .iter()
                    .map(|shape| shape.as_ref().map(shared))
                    .collect(),
            },
            slot_of: slot_of.map(|(place, slot)| (place.actor, slot)).collect(),
            seats,
            tick: game.last().map_or(0, |step| step.completed.tick),
            phase: Phase::Live,
            stranded: BTreeSet::new(),
            handovers: BTreeMap::new(),
            origins: opening
                .ground
                .iter()
                .map(|item| {
                    let origin = Origin {
                        node_id: item.node_id.as_deref().map(Into::into),
                        tier: item.tier,
                    };
                    (item.id, origin)
                })
                .collect(),
            ground: Ground::default(),
            item_serial: opening.item_serial,
            gates: Sharing::new(Vec::new()),
            lives: Lives::start(poses.keys().copied()),
            dirty: poses.keys().copied().collect(),
            poses,
            bodies: BTreeMap::new(),
            body_list: Sharing::new(Vec::new()),
            stage,
            opening,
        };
        frames.publish_gates(game);
        let authored: Vec<_> = (frames.opening.ground.iter())
            .map(|item| (item.id, Some(item.at)))
            .collect();
        let rest = state.items.keys().map(|&id| (id, None));
        for (id, at) in authored.into_iter().chain(rest) {
            if state.items.contains_key(&id) && frames.ground.get(id).is_none() {
                frames.place(game, id, at);
            }
        }
        frames
    }

    /// Who holds each roster place now, and whether that is news. Ground records name their dropper by label, so they follow
    /// a new one.
    pub fn seat(&mut self, seats: Vec<SeatText>) -> bool {
        if self.seats == seats {
            return false;
        }
        let renamed: BTreeMap<Rc<str>, Rc<str>> = (self.seats.iter().zip(&seats))
            .filter(|(was, now)| was.id != now.id)
            .map(|(was, now)| (was.id.clone(), now.id.clone()))
            .collect();
        if !renamed.is_empty() {
            let dropped: Vec<_> = (self.ground.places.iter())
                .filter_map(|(&id, place)| {
                    let item = &self.ground.order[place].record;
                    let dropped_by = Some(renamed.get(item.dropped_by.as_ref()?)?.clone());
                    Some((
                        id,
                        GroundItem {
                            dropped_by,
                            ..item.clone()
                        },
                    ))
                })
                .collect();
            for (id, item) in dropped {
                self.ground.put(id, item);
            }
        }
        self.seats = seats;
        true
    }

    /// The match queued a seat change for `tick`, which frames show until that tick completes.
    pub fn hand_over(&mut self, actor: ActorId, tick: Tick, to_bot: bool) {
        self.handovers.insert(actor, Handover { tick, to_bot });
    }

    pub fn tick(&self) -> Tick {
        self.tick
    }

    pub fn phase(&self) -> Phase {
        self.phase
    }

    pub fn stranded(&self) -> bool {
        !self.stranded.is_empty()
    }

    pub fn stations(&self) -> &[Station] {
        &self.opening.stations
    }

    pub fn ids(&self) -> &WireIds {
        &self.ids
    }

    pub fn reach(&self) -> f64 {
        self.opening.reach
    }

    /// A body's record in the last frame made, if that draws it.
    pub fn drawn(&self, body: BodyId) -> Option<&Rc<Kept<Body>>> {
        self.bodies.get(&body)
    }

    /// These ground items as they are sent, in the ground's order.
    pub fn ground_of(&self, items: &[ItemId]) -> Vec<Rc<Item>> {
        let places = items.iter().map(|id| self.ground.places[id]);
        let places: BTreeSet<u32> = places.collect();
        let rows = places.iter().map(|place| &self.ground.order[place]);
        rows.map(|row| row.sent(&self.ids, true)).collect()
    }

    /// The highest ID any counter has reached, which must stay under [`crate::ids::LIMIT`]. Checked whether or not the IDs
    /// are keyed, so a run without a key still fails.
    fn highest_id(&self, game: &LiveMatch) -> u32 {
        let state = game.game().state();
        let hook = state.hooks.keys().next_back().map_or(0, |id| id.0);
        let blood = state.blood.keys().next_back().map_or(0, |id| id.0);
        let counters = [self.stage.serial, self.item_serial.unwrap_or(0)];
        counters
            .into_iter()
            .chain([self.lives.serial, hook, blood])
            .max()
            .unwrap_or(0)
    }

    pub fn places(&self) -> &[Place] {
        &self.opening.places
    }

    /// The label of whoever holds a place.
    pub fn label_at(&self, slot: u32) -> Option<Rc<str>> {
        Some(self.seats.get(slot as usize)?.id.clone())
    }

    /// The current frame's ground items as they are sent, each at its body's place when it has one.
    pub fn placed_items(&self, frame: &Frame) -> Vec<Rc<Item>> {
        let place = |row: &Rc<Kept<GroundItem>>| {
            let sent = row.sent(&self.ids, true);
            match self.poses.get(&BodyId::Item(ItemId(row.record.id))) {
                Some(pose) => Rc::new(Item {
                    x: Some(pose.at[0]),
                    y: Some(pose.at[1]),
                    ..Item::clone(&sent)
                }),
                None => sent,
            }
        };
        frame.items.rows.iter().map(place).collect()
    }

    pub fn slot_of(&self, actor: ActorId) -> Option<u32> {
        self.slot_of.get(&actor).copied()
    }

    /// The room ended the match. With `strand`, its active contestants are stranded.
    pub fn end(&mut self, game: &LiveMatch, strand: bool) {
        self.phase = Phase::Finished;
        if strand {
            let active = game.game().state().actors.iter().filter(|(id, actor)| {
                id.kind == ActorKind::Contestant && actor.presence == Presence::Active
            });
            self.stranded.extend(active.map(|(&id, _)| id));
        }
    }

    /// An event a scenario arranged on the last completed tick, as if the tick had made it.
    pub fn arrange_event(&mut self, event: Event) {
        let tick = self.tick;
        self.stage.event(Event { tick, ..event });
    }

    /// The match's last completed tick, which follows the one taken before.
    pub fn take(&mut self, game: &LiveMatch) {
        let step = game.last().expect("the match has completed a tick");
        let (done, changes) = (&step.completed, &step.completed.changes);
        assert_eq!(done.tick, self.tick + 1, "a tick was not taken");
        self.tick = done.tick;
        self.handovers.retain(|_, change| change.tick > done.tick);

        for event in &changes.events {
            if let Fact::Placed {
                placed: Entity::Item(id),
                ..
            } = event.fact
                && let Some(item) = changes.items.get(&id)
                && self.catalogued_at_tier_zero(game, item.loot)
            {
                let origin = Origin {
                    node_id: None,
                    tier: Some(0),
                };
                self.origins.insert(id, origin);
            }
        }
        for actor in changes.actors.values() {
            for item in actor.inventory.slots.iter().flatten() {
                self.count_item(item.id);
            }
        }

        // The bodies whose records may change: those placed last tick lose their mark, and those this tick names.
        self.dirty.extend(self.lives.placed());
        self.dirty.extend(
            changes
                .containers
                .keys()
                .copied()
                .map(BodyId::Container)
                .chain(changes.barrels.keys().copied().map(BodyId::Prop)),
        );
        let mut placed_items: BTreeSet<ItemId> = changes.items.keys().copied().collect();
        for marker in &done.discontinuities {
            let (Marker::Placed(body)
            | Marker::Warped(body)
            | Marker::Removed(body)
            | Marker::DevWarped { body, .. }) = *marker;
            self.dirty.insert(body);
            if matches!(marker, Marker::Removed(_)) {
                self.poses.remove(&body);
            }
            if let BodyId::Item(id) = body {
                placed_items.insert(id);
            }
        }
        self.lives.take(&done.discontinuities);
        for (&body, pose) in &changes.poses {
            self.poses.insert(body, *pose);
            self.dirty.insert(body);
        }

        for removed in &changes.removed {
            if let Entity::Item(id) = *removed {
                self.ground.remove(id);
                placed_items.remove(&id);
            }
        }
        for id in placed_items {
            // A body's marker may name an item someone now carries.
            if game.game().state().items.contains_key(&id) {
                self.place(game, id, None);
            }
            if changes.items.contains_key(&id) {
                self.count_item(id);
            }
        }
        if !changes.gates.is_empty() {
            self.publish_gates(game);
        }
        self.present(&step.effects, &changes.events);
        let highest = self.highest_id(game);
        assert!(
            highest < LIMIT,
            "a match counter reached {highest}, outside the outward ID domain"
        );
    }

    /// Whether the catalogue places such an item at tier zero, as a roll or a respawn does.
    fn catalogued_at_tier_zero(&self, game: &LiveMatch, loot: Loot) -> bool {
        (game.rules().items.catalogue.iter()).any(|(_, item)| {
            item.tier == 0
                && match (loot, &item.tuning) {
                    (Loot::Bandage, ItemTuning::Cure) => true,
                    (Loot::Ammo { family, .. }, ItemTuning::Ammo { family: other, .. }) => {
                        family == *other
                    }
                    _ => false,
                }
        })
    }

    fn count_item(&mut self, id: ItemId) {
        self.item_serial = Some(self.item_serial.unwrap_or(0).max(id.0 + 1));
    }

    /// Writes a ground item's record again. `at` is where one lies that nothing has placed yet.
    fn place(&mut self, game: &LiveMatch, id: ItemId, at: Option<Point>) {
        let item = &game.game().state().items[&id];
        let at = if self.poses.contains_key(&BodyId::Item(id)) {
            None
        } else {
            let place = game.presented().item_at(id).or(at);
            Some(place.unwrap_or_else(|| panic!("ground item {} is placed with no pose", id.0)))
        };
        let origin = self.origins.get(&id).cloned().unwrap_or_default();
        let record = GroundItem {
            id: id.0,
            x: at.map(|at| at[0]),
            y: at.map(|at| at[1]),
            stock: item.loot.into(),
            lineage_id: item.lineage.map(|lineage| lineage.0),
            dropped_by: item.dropped_by.map(|actor| self.label(actor)),
            pickup_after: (item.pickup_ready_at > 0).then_some(item.pickup_ready_at),
            building_id: item
                .building
                .map(|building| self.buildings[building as usize].clone()),
            node_id: origin.node_id,
            tier: origin.tier,
        };
        self.ground.put(id, record);
    }

    fn publish_gates(&mut self, game: &LiveMatch) {
        let gates: Vec<_> = (game.game().state().gates.iter())
            .map(|(id, gate)| Gate {
                gate_idx: id.0,
                open: gate.open,
                locked: gate.locked,
            })
            .collect();
        // Naming a gate without changing it keeps the list shared.
        let kept = self.gates.rows.iter().map(|gate| &gate.record);
        if !gates.iter().eq(kept) || self.gates.rows.is_empty() {
            self.gates = Sharing::new(gates.into_iter().map(Kept::new).collect());
        }
    }

    fn label(&self, actor: ActorId) -> Rc<str> {
        self.seats[self.slot_of[&actor] as usize].id.clone()
    }

    fn participant(&self, actor: ActorId) -> Option<Participant> {
        let slot = self.slot_of[&actor];
        Some(Participant {
            player_idx: slot,
            name: self.seats[slot as usize].name.to_string(),
        })
    }

    /// A tick's facts as events, and the effects the core made of them (`made`, by event index), each taking the next serial
    /// in fact order.
    fn present(
        &mut self,
        made: &[last_exit_core::tick::presentation::Effect],
        facts: &[last_exit_core::tick::Event],
    ) {
        let tick = self.tick;
        self.stage.effects.retain(|effect| effect.expires_at > tick);
        let credited: BTreeMap<_, _> = facts
            .iter()
            .filter_map(|event| match event.fact {
                Fact::KillCredited { actor, target } => Some((target, actor)),
                _ => None,
            })
            .collect();
        let mut made = made.iter().peekable();
        for (index, fact) in facts.iter().enumerate() {
            let of = |kind| event(kind, tick);
            let made_event = match fact.fact {
                // With the slots left over every exit after that escape.
                Fact::Escaped {
                    actor, remaining, ..
                } => Some(Event {
                    actor: self.participant(actor),
                    slots_remaining: Some(remaining),
                    ..of(EventKind::PodPowered)
                }),
                Fact::ShieldCracked { actor, cell } => Some(Event {
                    actor: self.participant(actor),
                    cell: Some(cell.0),
                    ..of(EventKind::ShieldCracked)
                }),
                Fact::StunPulse { actor, cell } => Some(Event {
                    actor: self.participant(actor),
                    cell: Some(cell.0),
                    ..of(EventKind::StunPulse)
                }),
                Fact::CellCharged { actor, .. } => Some(Event {
                    actor: self.participant(actor),
                    ..of(EventKind::CellCharged)
                }),
                Fact::Eliminated { actor } => Some(Event {
                    target: self.participant(actor),
                    source: credited
                        .get(&actor)
                        .and_then(|&source| self.participant(source)),
                    ..of(EventKind::Eliminated)
                }),
                Fact::Respawned { actor } => Some(Event {
                    actor: self.participant(actor),
                    ..of(EventKind::Respawned)
                }),
                Fact::Finished => {
                    self.phase = Phase::Finished;
                    Some(of(EventKind::MatchFinished))
                }
                _ => None,
            };
            if let Some(event) = made_event {
                self.stage.event(event);
            }
            if let Some(effect) = made.next_if(|effect| effect.event as usize == index) {
                let record = Effect {
                    id: self.stage.next(),
                    x: effect.at[0],
                    y: effect.at[1],
                    kind: effect.kind.into(),
                    radius: effect.radius,
                    life: 0,
                };
                self.stage.effects.push(Drawn {
                    record,
                    expires_at: effect.expires_at,
                });
            }
        }
    }

    /// Writes again the records of the bodies a tick named, and the list when one changed.
    fn publish_bodies(&mut self, game: &LiveMatch) {
        if self.dirty.is_empty() {
            return;
        }
        for body in std::mem::take(&mut self.dirty) {
            let record = self
                .poses
                .get(&body)
                .and_then(|pose| self.body(game, body, pose));
            match record {
                Some(record) => self.bodies.insert(body, Kept::new(record)),
                None => self.bodies.remove(&body),
            };
        }
        self.body_list = Sharing::new(self.bodies.values().cloned().collect());
    }

    /// A body's record, or none for one the frame does not draw.
    fn body(&self, game: &LiveMatch, body: BodyId, pose: &Pose) -> Option<Body> {
        let state = game.game().state();
        let life = self
            .lives
            .get(body)
            .unwrap_or_else(|| panic!("{body:?} has a pose and no lifetime"));
        let (kind, shape, owner) = match body {
            BodyId::Actor(actor) => {
                let shape = match actor.kind {
                    ActorKind::Contestant => &self.shapes.contestant,
                    ActorKind::Gladiator => &self.shapes.gladiator,
                };
                let player_idx = self.slot_of(actor)?;
                (BodyKind::Actor, shape, Owner::Actor { player_idx })
            }
            BodyId::Item(id) => (
                BodyKind::Prop,
                &self.shapes.loot,
                Owner::Item { item_id: id.0 },
            ),
            BodyId::Prop(prop) => {
                let explosive = self.opening.props[prop as usize].explosive;
                let owner = Owner::Prop {
                    prop_id: prop + 1,
                    profile: explosive.then_some(PropProfile::ExplosiveBarrel),
                    fuse: state.barrels.get(&prop).and_then(|barrel| barrel.fuse),
                };
                (BodyKind::Prop, &self.shapes.props[prop as usize], owner)
            }
            BodyId::Container(id) => {
                let container = &state.containers[&id];
                let shape = self.shapes.containers[id.0 as usize].as_ref()?;
                let owner = Owner::Container {
                    container_id: id.0,
                    variant: variant(container.kind)?,
                    opened: container.opened,
                };
                (BodyKind::Prop, shape, owner)
            }
            BodyId::Gate(_) | BodyId::Geometry(_) => return None,
        };
        Some(Body {
            id: life.id,
            kind,
            shape: shape.clone(),
            x: pose.at[0],
            y: pose.at[1],
            angle: pose.angle,
            vx: pose.velocity[0],
            vy: pose.velocity[1],
            omega: pose.spin,
            sleeping: pose.sleeping,
            generation: life.generation,
            owner,
            discontinuity: self
                .lives
                .placed
                .contains(&body)
                .then_some(Discontinuity::Placed),
        })
    }

    /// The players' records, in roster order.
    pub fn players(&self, game: &LiveMatch, intake: &Intake) -> Vec<Player> {
        let label = |actor| self.label(actor);
        let actors = &game.game().state().actors;
        let frost_decay = game
            .rules()
            .rules
            .gladiators
            .as_ref()
            .map(|g| g.tuning.ice.decay);
        let mut players: Vec<_> = (self.opening.places.iter().zip(&self.seats).zip(0..))
            .map(|((place, seat), player_idx)| {
                let actor = place.actor;
                let drawn = self.poses.contains_key(&BodyId::Actor(actor));
                let context = PlayerContext {
                    tick: self.tick,
                    player_idx,
                    place,
                    seat,
                    receiver: intake.receiver(player_idx),
                    handover: self.handovers.get(&actor).copied(),
                    stranded: self.stranded.contains(&actor),
                    at: game.presented().at(actor).filter(|_| !drawn),
                    channel_ticks: self.opening.channel_ticks,
                    frost_decay,
                    stations: &self.opening.stations,
                    label: &label,
                };
                Player::of(&actors[&actor], &context)
            })
            .collect();
        // Contestants feel the strongest slow. Each ice hunter can only
        // spend their own marks, so store those counts with their build.
        for (target, place) in self.opening.places.iter().enumerate() {
            for mark in &actors[&place.actor].frost {
                let Some(source) = self.slot_of(mark.source) else {
                    continue;
                };
                if let Some(build) = &mut players[source as usize].build {
                    build.frosted.get_or_insert_default().push(FrostMark {
                        player_idx: target as u32,
                        marks: mark.marks.into(),
                    });
                }
            }
        }
        players
    }

    /// The frame of the last completed tick.
    pub fn frame(&mut self, game: &LiveMatch, intake: &Intake) -> Frame {
        self.publish_bodies(game);
        let (state, tick) = (game.game().state(), self.tick);
        let label = |actor| self.label(actor);
        let body = |actor| {
            self.bodies
                .get(&BodyId::Actor(actor))
                .map(|body| body.record.id)
        };
        let (mut tethers, mut hook_flights) = (Vec::new(), Vec::new());
        for (id, hook) in &state.hooks {
            let Some(a) = body(hook.owner) else { continue };
            if let Some((at, anchored)) = flying(hook.phase) {
                hook_flights.push(HookFlight {
                    id: id.0,
                    a,
                    caster_idx: self.slot_of[&hook.owner],
                    x: at[0],
                    y: at[1],
                    anchored,
                });
            } else if let HookPhase::Pulling { target, .. } = hook.phase
                && let Some(b) = body(target)
            {
                tethers.push(Tether { id: id.0, a, b });
            }
        }
        let exits = state.exits.iter().map(|exit| exit.slots);
        Frame {
            tick,
            phase: self.phase,
            hazard_x: state.hazard_x.unwrap_or(self.opening.hazard_x),
            slots: if state.exits.is_empty() {
                self.opening.slots
            } else {
                exits.clone().sum()
            },
            exit_slots: exits.collect(),
            serial: self.stage.serial,
            players: self.players(game, intake),
            gates: self.gates.clone(),
            traps: (self.opening.traps.iter().zip(&state.traps))
                .map(|(authored, (&id, trap))| {
                    Trap::of(authored, trap, game.game().spider_web(id), tick, &label)
                })
                .collect(),
            projectiles: (state.projectiles.iter())
                .map(|(id, shot)| projectile(id.0, shot, tick, &label, &self.opening.traps))
                .collect(),
            effects: (self.stage.effects.iter())
                .map(|effect| Effect {
                    life: remaining(effect.expires_at, tick),
                    ..effect.record.clone()
                })
                .collect(),
            opened_trunks: (state.containers.iter())
                .filter(|(_, container)| container.opened && variant(container.kind).is_none())
                .map(|(id, _)| id.0)
                .collect(),
            lit_stations: state
                .station_lights
                .keys()
                .map(|id| self.opening.stations[id.0 as usize].id.clone())
                .collect(),
            events: self.stage.events.clone(),
            blood: state
                .blood
                .iter()
                .map(|(id, drop)| blood(id.0, drop))
                .collect(),
            item_serial: self.item_serial,
            bodies: self.body_list.clone(),
            tethers,
            hook_flights,
            items: self.ground.list(),
        }
    }
}

/// A recorded frame's state, as its top-level members' JSON (docs/26). A list a tick left alone is named and not written.
#[derive(Default)]
pub struct Recorder {
    pub text: String,
    /// Each member's position in [`MEMBERS`] and where its text ends; none for a list that is the last frame's.
    pub members: Vec<(usize, Option<usize>)>,
    items: Option<List<GroundItem>>,
    gates: Option<List<Gate>>,
    bodies: Option<List<Body>>,
}

/// A frame's members in recorded order.
pub const MEMBERS: [&str; 23] = [
    "version",
    "duration",
    "tick",
    "phase",
    "hazardX",
    "slots",
    "exitSlots",
    "serial",
    "players",
    "items",
    "gates",
    "traps",
    "projectiles",
    "effects",
    "openedTrunks",
    "litStations",
    "events",
    "blood",
    "itemSerial",
    "physicsProfile",
    "bodies",
    "tethers",
    "hookFlights",
];

impl Recorder {
    fn member(&mut self, name: &str, value: &(impl Json + ?Sized)) {
        value.json(&mut self.text);
        self.end(name, true);
    }

    fn end(&mut self, name: &str, written: bool) {
        let at = MEMBERS.iter().position(|member| *member == name);
        let end = written.then_some(self.text.len());
        self.members
            .push((at.expect("a frame has the member"), end));
    }

    /// A list, written only when it is not the one written last.
    fn kept<T: Json>(&mut self, name: &str, last: Option<Rc<T>>, now: &Rc<T>) {
        if last.is_some_and(|last| Rc::ptr_eq(&last, now)) {
            self.end(name, false);
        } else {
            self.member(name, &**now);
        }
    }

    pub fn record(&mut self, frames: &Frames, frame: &Frame) {
        let version = frames.opening.version.as_str();
        self.text.clear();
        self.members.clear();
        self.member("version", version);
        self.member("duration", &frames.opening.duration);
        self.member("tick", &frame.tick);
        self.member("phase", &frame.phase);
        self.member("hazardX", &frame.hazard_x);
        self.member("slots", &frame.slots);
        self.member("exitSlots", &frame.exit_slots);
        self.member("serial", &frame.serial);
        self.member("players", &frame.players);
        let last = self.items.replace(frame.items.clone());
        self.kept("items", last, &frame.items);
        let last = self.gates.replace(frame.gates.clone());
        self.kept("gates", last, &frame.gates);
        self.member("traps", &frame.traps);
        self.member("projectiles", &frame.projectiles);
        self.member("effects", &frame.effects);
        if !frame.opened_trunks.is_empty() {
            self.member("openedTrunks", &frame.opened_trunks);
        }
        if !frame.lit_stations.is_empty() {
            self.member("litStations", &frame.lit_stations);
        }
        self.member("events", &frame.events);
        if !frame.blood.is_empty() {
            self.member("blood", &frame.blood);
        }
        if let Some(serial) = &frame.item_serial {
            self.member("itemSerial", serial);
        }
        self.member("physicsProfile", version);
        let last = self.bodies.replace(frame.bodies.clone());
        self.kept("bodies", last, &frame.bodies);
        self.member("tethers", &frame.tethers);
        self.member("hookFlights", &frame.hook_flights);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_body_gets_a_new_id_each_time_it_enters_the_world_and_a_generation_renewed_only_by_a_warp()
    {
        let (prop, item) = (BodyId::Prop(7), BodyId::Item(ItemId(3)));
        let mut lives = Lives::start([prop]);
        let life = |lives: &Lives, body| lives.get(body).map(|life| (life.id, life.generation));
        assert_eq!(life(&lives, prop), Some((1, 1)));
        lives.take(&[Marker::Placed(item), Marker::Warped(prop)]);
        assert_eq!(life(&lives, prop), Some((1, 2)));
        assert_eq!(life(&lives, item), Some((2, 1)));
        assert!(lives.placed().iter().eq([&item]));
        // Left and entered again in one tick: a new lifetime, whatever order the markers came in.
        lives.take(&[Marker::Placed(prop), Marker::Removed(prop)]);
        assert_eq!(life(&lives, prop), Some((3, 1)));
        assert!(lives.placed().iter().eq([&prop]));
        // Removed, then readmitted on a later tick.
        lives.take(&[Marker::Removed(item)]);
        assert_eq!(life(&lives, item), None);
        lives.take(&[Marker::Placed(item)]);
        assert_eq!(life(&lives, item), Some((4, 1)));
    }
}
