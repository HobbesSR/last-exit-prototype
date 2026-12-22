//! What contestants learn at the close of a tick (27.2 R11, R12; 27.1 D17, D23, D26).
//!
//! The runner says who learns and from where, then applies it to each contestant's [`Memory`]
//! through `crate::discovery`, the rule `shared/discovery.ts` also runs. Both run after the
//! terminal check and rewind capture, from the committed state, so what is learned in T first
//! shapes intent at T+1. A projection of T pairs T's snapshot with the memory after T's
//! discovery, since both are the close of T (D27).

use crate::layout::Layout;
use std::collections::{BTreeMap, BTreeSet};

use super::{
    ActorId, ActorKind, Carried, ContainerId, ContainerKind, EquipmentKind, GateId, GroundItem,
    Inbound, ItemId, Loot, Point, State, Tick,
};
use crate::discovery::{DiscoveryMap, HEADER};
use crate::sight::{GateSet, SightIndex};

/// Each contestant samples once in this many ticks. Replay folding uses the same interval
/// (`DISCOVERY_INTERVAL` in `shared/discovery.ts`).
pub const DISCOVERY_INTERVAL: Tick = 10;

/// A gate an actor's own attempt saw in T−1, learned in T even when the attempt failed.
#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct GateObservation {
    pub actor: ActorId,
    pub gate: GateId,
    pub open: bool,
    pub locked: bool,
}

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct DiscoverySample {
    pub actor: ActorId,
    /// The committed pose after apply, including a same-tick warp.
    pub eye: Point,
}

/// Applied in order: direct gate observations, then periodic samples, each in canonical order.
#[derive(Debug, Default, Layout, PartialEq)]
pub struct Discovery {
    pub gates: Vec<GateObservation>,
    pub samples: Vec<DiscoverySample>,
}

/// Contestants' direct gate observations carried into this tick.
pub(super) fn gate_observations(inbound: &[Inbound]) -> Vec<GateObservation> {
    let mut gates: Vec<_> = inbound
        .iter()
        .filter_map(|entry| match *entry {
            Inbound::Carried(Carried::GateObserved {
                actor,
                gate,
                open,
                locked,
            }) if actor.kind == ActorKind::Contestant => Some(GateObservation {
                actor,
                gate,
                open,
                locked,
            }),
            _ => None,
        })
        .collect();
    gates.sort_by_key(|observation| (observation.actor, observation.gate));
    gates
}

/// The stagger rotates the canonical contestant order's starting point by tick, so each
/// contestant samples once per interval whatever the roster (R11, D26). `contestants` is the
/// canonical order of every contestant, with the committed pose of those still active.
pub(super) fn samples(
    tick: Tick,
    contestants: impl Iterator<Item = (ActorId, Option<Point>)>,
) -> Vec<DiscoverySample> {
    contestants
        .enumerate()
        .filter(|&(index, _)| (tick as usize + index).is_multiple_of(DISCOVERY_INTERVAL as usize))
        .filter_map(|(_, (actor, eye))| eye.map(|eye| DiscoverySample { actor, eye }))
        .collect()
}

/// How far a line-of-sight sample sees (`DISCOVERY_RADIUS` in `shared/discovery.ts`).
pub const DISCOVERY_RADIUS: f64 = 1200.0;

/// A door as one contestant last observed it, never the live gate.
#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
pub struct DoorMemory {
    pub open: bool,
    pub locked: bool,
}

/// A static world element whose state changes during a match, learned only by seeing it or trying it (15): a door's
/// open and locked state, or whether an exit is spent. Each kind is named here once, with how a sample tests it
/// ([`Element::in_reach`]), and how its live state is read into its typed memory table ([`Element::learn`]). The
/// sampler's loop and the change rule ([`keep`]) are shared; readers such as the planner use the typed tables. A new
/// kind (a battery-powered interactable, B-11) is a variant and those two arms.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub enum Element {
    Door(GateId),
    /// By index in the exit list (`State::exits`).
    Exit(u32),
}

/// How a sample tests an element: at a point, as ground items are, or at an outline's point nearest the eye, as doors
/// are (`crate::discovery`'s rule).
#[derive(Clone, Copy, Debug, PartialEq)]
enum Sample {
    Point(Point),
    Outline([f64; 4]),
}

impl Element {
    /// Every element a sample from `eye` may test within `radius`, each with how it is tested.
    fn in_reach(state: &State, gates: &GateSet, eye: Point, radius: f64) -> Vec<(Element, Sample)> {
        let [ex, ey] = eye;
        let doors = gates
            .boxes
            .iter()
            .enumerate()
            .filter(|&(_, &[x, y, w, h])| {
                x <= ex + radius && ex - radius <= x + w && y <= ey + radius && ey - radius <= y + h
            });
        let exits = state.exits.iter().enumerate().filter(|(_, exit)| {
            let [x, y] = exit.position;
            (x - ex) * (x - ex) + (y - ey) * (y - ey) <= radius * radius
        });
        doors
            .map(|(index, &outline)| {
                (
                    Element::Door(GateId(index as u32)),
                    Sample::Outline(outline),
                )
            })
            .chain(
                exits.map(|(index, exit)| {
                    (Element::Exit(index as u32), Sample::Point(exit.position))
                }),
            )
            .collect()
    }

    /// Record the element's live state in `memory` as seen now: whether that changed what it held.
    fn learn(self, memory: &mut Memory, state: &State) -> bool {
        match self {
            Element::Door(gate) => state.gates.get(&gate).is_some_and(|record| {
                keep(
                    &mut memory.gates,
                    gate,
                    DoorMemory {
                        open: record.open,
                        locked: record.locked,
                    },
                )
            }),
            Element::Exit(index) => state
                .exits
                .get(index as usize)
                .is_some_and(|exit| keep(&mut memory.exits, index, exit.slots == 0)),
        }
    }
}

/// Keep `seen` as what is known of `key`: whether it differs from what was kept.
fn keep<K: Ord, S: Copy + PartialEq>(table: &mut BTreeMap<K, S>, key: K, seen: S) -> bool {
    table.insert(key, seen) != Some(seen)
}

/// An item as it was last seen.
#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct RememberedItem {
    pub at: Point,
    pub item: GroundItem,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct RememberedContainer {
    pub at: Point,
    pub angle: f64,
    pub kind: ContainerKind,
}

#[derive(Default)]
pub(super) struct Ground {
    pub items: Vec<(ItemId, Point, GroundItem)>,
    pub containers: Vec<(ContainerId, RememberedContainer)>,
}

/// One contestant's discovery memory (`DiscoveryMemory` in `shared/types.ts`). Everyone learns the
/// view window's geometry. Bots also sample with line of sight, which fills in the rest.
#[derive(Clone, Debug, Default, Layout, PartialEq)]
pub struct Memory {
    /// Cells whose geometry the view window or a beacon has shown: what the minimap draws.
    pub discovered: BTreeSet<u32>,
    /// Cells a bot has had in line of sight.
    pub seen: BTreeSet<u32>,
    /// Seen cells in the order successive samples first observed them.
    #[layout(skip)]
    pub seen_order: Vec<u32>,
    /// Every cell a bot's view window has covered: the layout its navigation may treat as known.
    pub surveyed: BTreeSet<u32>,
    /// Keyed by ID for the sorted memory projection.
    pub items: BTreeMap<ItemId, RememberedItem>,
    /// Remembered item IDs in first-observed order, excluding forgotten items.
    #[layout(skip)]
    pub item_order: Vec<ItemId>,
    #[layout(skip)]
    pub(super) containers: BTreeMap<ContainerId, RememberedContainer>,
    /// Each door as last observed ([`Element::Door`]).
    pub gates: BTreeMap<GateId, DoorMemory>,
    /// Whether each exit, by index in the exit list, was spent when last seen ([`Element::Exit`]).
    #[layout(skip)]
    pub exits: BTreeMap<u32, bool>,
    /// Counts each change, so a plan made before one is known to be stale.
    pub revision: u64,
}

impl Memory {
    /// `observeGate`: a door learned by trying it, whatever the result. Whether the memory changed.
    fn observe(&mut self, gate: GateId, door: DoorMemory) -> bool {
        keep(&mut self.gates, gate, door)
    }
}

fn is_cell(item: &GroundItem) -> bool {
    matches!(
        item.loot,
        Loot::Equipment(equipment) if matches!(equipment.kind, EquipmentKind::Cell { .. })
    )
}

/// The map's discovery tables, plus the sight index and gate set its line-of-sight samples cast
/// through. These are the match's own copies, since a sample writes the polygon buffers.
pub(super) struct Sampler {
    map: DiscoveryMap,
    sight: SightIndex,
    gates: GateSet,
}

impl Sampler {
    pub(super) fn new(map: DiscoveryMap, sight: SightIndex, gates: GateSet) -> Self {
        Self { map, sight, gates }
    }

    /// `discover` for one eye. Packs what the sample reads near the eye, runs the rule and applies
    /// what it learned in the rule's order. `ground` lists every placed ground item with its pose.
    pub(super) fn sample(
        &mut self,
        memory: &mut Memory,
        eye: Point,
        sighted: bool,
        state: &State,
        ground: &Ground,
    ) {
        let [cols, rows, cell] = self.map.grid();
        let radius = DISCOVERY_RADIUS;
        let [ex, ey] = eye;
        let within = |[x, y]: Point| {
            let (dx, dy) = (x - ex, y - ey);
            dx * dx + dy * dy <= radius * radius
        };
        let mut near = Vec::new();
        let mut held = Vec::new();
        let mut elements = Vec::new();
        let mut cases = Vec::new();
        let mut remembered_cases = Vec::new();
        let (mut c0, mut c1, mut r0, mut r1) = (0.0, -1.0, 0.0, -1.0);
        if sighted {
            near.extend(
                ground
                    .items
                    .iter()
                    .filter(|(_, at, _)| within(*at))
                    .copied(),
            );
            cases.extend(
                ground
                    .containers
                    .iter()
                    .filter(|(_, case)| within(case.at))
                    .copied(),
            );
            remembered_cases.extend(
                memory
                    .containers
                    .iter()
                    .filter_map(|(&id, case)| within(case.at).then_some((id, case.at))),
            );
            // Remembered cells are always rechecked, then other remembered items in reach.
            held.extend(
                memory
                    .items
                    .iter()
                    .filter(|(_, m)| is_cell(&m.item))
                    .map(|(&id, m)| (id, m.at)),
            );
            held.extend(
                memory
                    .items
                    .iter()
                    .filter(|(_, m)| !is_cell(&m.item) && within(m.at))
                    .map(|(&id, m)| (id, m.at)),
            );
            elements = Element::in_reach(state, &self.gates, eye, radius);
            let min_col = ((ex - radius) / cell).floor().max(0.0);
            let max_col = ((ex + radius) / cell).floor().min(cols - 1.0);
            let min_row = ((ey - radius) / cell).floor().max(0.0);
            let max_row = ((ey + radius) / cell).floor().min(rows - 1.0);
            if min_col <= max_col && min_row <= max_row {
                (c0, c1, r0, r1) = (min_col, max_col, min_row, max_row);
            }
        }

        let width = (c1 - c0 + 1.0) as usize;
        let height = (r1 - r0 + 1.0) as usize;
        // Cases and their last seen places use the same sight flags as ground items.
        // Point elements are packed with the ground items, outlines in the rule's outline section (`crate::discovery`).
        let mut point_elements: Vec<(Element, Point)> = Vec::new();
        let mut outlines: Vec<(Element, [f64; 4])> = Vec::new();
        for (element, sample) in elements {
            match sample {
                Sample::Point(at) => point_elements.push((element, at)),
                Sample::Outline(outline) => outlines.push((element, outline)),
            }
        }
        let near_count = near.len() + cases.len() + point_elements.len();
        let held_count = held.len() + remembered_cases.len();
        let len = HEADER + (near_count + held_count) * 2 + outlines.len() * 4 + width * height;
        let input = self.map.input(len);
        input[..HEADER].copy_from_slice(&[
            ex,
            ey,
            radius,
            f64::from(u8::from(sighted)),
            near_count as f64,
            held_count as f64,
            outlines.len() as f64,
            c0,
            c1,
            r0,
            r1,
        ]);
        let mut at = HEADER;
        let points = near
            .iter()
            .map(|&(_, p, _)| p)
            .chain(cases.iter().map(|&(_, case)| case.at))
            .chain(point_elements.iter().map(|&(_, at)| at))
            .chain(held.iter().map(|&(_, p)| p))
            .chain(remembered_cases.iter().map(|&(_, p)| p));
        for [x, y] in points {
            input[at] = x;
            input[at + 1] = y;
            at += 2;
        }
        for (_, outline) in &outlines {
            input[at..at + 4].copy_from_slice(outline);
            at += 4;
        }
        for row in 0..height {
            for col in 0..width {
                let index = (r0 as usize + row) * cols as usize + c0 as usize + col;
                input[at] = f64::from(u8::from(memory.seen.contains(&(index as u32))));
                at += 1;
            }
        }
        for (index, open) in self.gates.open.iter_mut().enumerate() {
            *open = u8::from(
                state
                    .gates
                    .get(&GateId(index as u32))
                    .is_some_and(|gate| gate.open),
            );
        }
        let sight = sighted.then_some((&mut self.sight, &mut self.gates));
        let out = self.map.sample(sight).to_vec();

        let mut at = 2;
        let mut list = || {
            let count = out[at] as usize;
            at += 1 + count;
            &out[at - count..at]
        };
        let found = list();
        let surveyed = list();
        let seen = list();
        let mut flags = out[at..].iter().map(|&flag| flag != 0);
        let mut changed = false;
        let mut discovered = false;
        for &index in found {
            discovered |= memory.discovered.insert(index);
        }
        if sighted {
            for &index in surveyed {
                changed |= memory.surveyed.insert(index);
            }
        }
        for &index in seen {
            if memory.seen.insert(index) {
                memory.seen_order.push(index);
            }
        }
        if sighted {
            let mut present = BTreeSet::new();
            for &(id, at, item) in &near {
                if flags.next().expect("item flag") {
                    present.insert(id);
                    if memory
                        .items
                        .insert(id, RememberedItem { at, item })
                        .is_none()
                    {
                        memory.item_order.push(id);
                    }
                }
            }
            let mut visible_cases = BTreeSet::new();
            for &(id, case) in &cases {
                if flags.next().expect("container flag") {
                    visible_cases.insert(id);
                    memory.containers.insert(id, case);
                }
            }
            let seen_points: Vec<bool> = point_elements
                .iter()
                .map(|_| flags.next().expect("element flag"))
                .collect();
            for &(id, _) in &held {
                if flags.next().expect("remembered flag")
                    && !present.contains(&id)
                    && memory.items.remove(&id).is_some()
                {
                    memory.item_order.retain(|&item| item != id);
                }
            }
            for &(id, _) in &remembered_cases {
                if flags.next().expect("remembered container flag") && !visible_cases.contains(&id)
                {
                    memory.containers.remove(&id);
                }
            }
            let seen_outlines: Vec<bool> = outlines
                .iter()
                .map(|_| flags.next().expect("element flag"))
                .collect();
            for (element, seen) in point_elements
                .iter()
                .map(|&(element, _)| element)
                .zip(seen_points)
                .chain(
                    outlines
                        .iter()
                        .map(|&(element, _)| element)
                        .zip(seen_outlines),
                )
            {
                if seen {
                    changed |= element.learn(memory, state);
                }
            }
        }
        if changed || discovered {
            memory.revision += 1;
        }
    }
}

/// Applies a tick's discovery to the contestants' memory: direct gate observations, then the
/// samples, each in canonical order. Without a sampler only the gate observations are learned.
pub(super) fn remember(
    discovery: &Discovery,
    state: &State,
    sampler: Option<&mut Sampler>,
    ground: impl FnOnce() -> Ground,
    memory: &mut BTreeMap<ActorId, Memory>,
) {
    for observation in &discovery.gates {
        let memory = memory.entry(observation.actor).or_default();
        let door = DoorMemory {
            open: observation.open,
            locked: observation.locked,
        };
        if memory.observe(observation.gate, door) {
            memory.revision += 1;
        }
    }
    let Some(sampler) = sampler else {
        return;
    };
    let bot = |actor: ActorId| state.actors.get(&actor).is_some_and(|actor| actor.bot);
    // Only a line-of-sight sample reads the ground, so a tick without one skips the scan.
    let ground = if discovery.samples.iter().any(|sample| bot(sample.actor)) {
        ground()
    } else {
        Ground::default()
    };
    for sample in &discovery.samples {
        let memory = memory.entry(sample.actor).or_default();
        sampler.sample(memory, sample.eye, bot(sample.actor), state, &ground);
    }
}
