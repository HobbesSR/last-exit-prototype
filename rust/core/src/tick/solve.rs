use crate::layout::Layout;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use crate::floor_drag::Floor;
use crate::math::{cos, sin};
use crate::physics::{
    self, BodyParams, CONSTRAINT_STRIDE, DYNAMIC_STRIDE, EVENT_STRIDE, HEADER, KIND_ACTOR,
    KIND_PROP, KIND_STATIC, LOOT_GROUP, PUSH_STRIDE, STEPPED_STRIDE, SUBSTEPS,
};
use crate::swept::Shape;

use super::output::Pose;
use super::state::{ActorId, BodyId, GateId, HookId, ItemId, Point, State};

/// The hard guard on moving bodies (active actors included) that no setup's body capacity can exceed.
pub(super) const MAX_DYNAMIC: usize = 8192;
/// The live body capacity a match runs with unless its setup names another (`DYNAMIC_BODY_CAPACITY` in
/// `shared/simulation/tick-match.ts`). A guard, not a measured limit (#1469).
pub(super) const BODY_CAPACITY: usize = 8192;
pub(super) const MAX_CONSTRAINTS: usize = 8;

#[derive(Clone, Layout)]
#[layout(check = BodySpec::refused)]
pub struct BodySpec {
    pub params: BodyParams,
    pub shape: u32,
    pub dimensions: [f64; 2],
    pub vertices: Vec<f64>,
    pub speed_limit: f64,
    pub tip_radius: f64,
}

impl BodySpec {
    fn refused(&self) -> Option<&'static str> {
        let [a, b] = self.dimensions;
        (!self.vertices.len().is_multiple_of(2)
            || !physics::shape_valid(self.shape, a, b, &self.vertices))
        .then_some("not a valid body shape")
    }

    pub(super) fn radius(&self) -> f64 {
        let [a, b] = self.dimensions;
        if self.shape == physics::SHAPE_CIRCLE {
            a
        } else {
            crate::math::hypot(a, b)
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Motor {
    pub velocity: Point,
    pub acceleration: f64,
}

pub type Path = [Point; SUBSTEPS + 1];

#[derive(Clone, Copy, Debug)]
pub enum TetherEnd {
    Body(BodyId),
    Anchor { point: Point, break_force: f64 },
}

#[derive(Clone, Copy, Debug)]
pub struct Tether {
    pub a: BodyId,
    pub b: TetherEnd,
    pub length: f64,
    pub stiffness: f64,
    pub damping: f64,
    pub max_force: f64,
    pub break_distance: f64,
}

#[derive(Clone, Copy, Debug, Eq, Layout, Ord, PartialEq, PartialOrd)]
pub enum ContactKind {
    Started,
    Stopped,
}

#[derive(Clone, Copy, Debug, Eq, Layout, Ord, PartialEq, PartialOrd)]
pub struct Contact {
    pub substep: u8,
    pub a: BodyId,
    pub b: BodyId,
    pub kind: ContactKind,
}

pub struct BeforeSolve<'a> {
    bodies: &'a Bodies,
    pub solid_props: &'a [Shape],
}

impl BeforeSolve<'_> {
    pub fn position(&self, id: BodyId) -> Option<Point> {
        self.bodies.dynamic_position(id)
    }

    pub(super) fn velocity(&self, id: BodyId) -> Option<Point> {
        self.bodies.dynamic_velocity(id)
    }
}

#[derive(Default)]
pub struct Solved {
    pub wall_impacts: BTreeMap<ActorId, f64>,
    bodies: BTreeMap<BodyId, SolvedBody>,
    broken: BTreeSet<HookId>,
    pub contacts: Vec<Contact>,
    pub solid_props: Arc<Vec<Shape>>,
}

struct SolvedBody {
    path: Path,
    /// The pose before the step, which a change list compares the committed one with.
    start: Pose,
}

impl Solved {
    pub(super) fn bodies(&self) -> impl Iterator<Item = BodyId> + '_ {
        self.bodies.keys().copied()
    }

    pub fn path(&self, id: BodyId) -> Option<&Path> {
        self.bodies.get(&id).map(|body| &body.path)
    }

    pub fn position(&self, id: BodyId) -> Option<Point> {
        self.path(id).map(|path| path[SUBSTEPS])
    }

    /// The body's whole pose before the step.
    pub(super) fn start(&self, id: BodyId) -> Option<Pose> {
        self.bodies.get(&id).map(|body| body.start)
    }

    pub(super) fn distance_travelled(&self, id: BodyId) -> Option<f64> {
        self.path(id).map(|path| {
            path.windows(2)
                .map(|pair| crate::math::hypot(pair[1][0] - pair[0][0], pair[1][1] - pair[0][1]))
                .sum()
        })
    }

    pub fn tether_broke(&self, id: HookId) -> bool {
        self.broken.contains(&id)
    }
}

#[derive(Default)]
pub(super) struct Bodies {
    /// The table of bodies: each slot's handles, engine data and body ID (#1474).
    engine: physics::World<BodyId>,
    /// The index into it, from body ID to slot, in two parts. Each body is in exactly one.
    /// Fixed bodies: map geometry, closed gates and static props.
    fixed: BTreeMap<BodyId, u32>,
    /// Moving bodies with their radii, in body order: the order of the step's rows and of every scan of moving bodies.
    moving: BTreeMap<BodyId, Moving>,
    /// Opening loose loot that has yet to get its first body. A pickup can retire a record
    /// before admission, and the same item ID can later return as a drop.
    opening_loot: BTreeSet<ItemId>,
    solid_props: BTreeMap<BodyId, PropShape>,
    container_shapes: BTreeMap<BodyId, PropShape>,
    /// Every solid prop's shape at its pose, in body order: the list sight, hooks and placement test. A step redraws
    /// only the props it visited, since a sleeper keeps its pose (#1469).
    prop_shapes: Arc<Vec<Shape>>,
    /// Each solid prop's place in `prop_shapes`.
    prop_index: BTreeMap<BodyId, usize>,
    /// Solid props posed since their shapes were drawn. They are redrawn when the shapes are next read, not while a
    /// tick's `Solved` still shares the list.
    stale: BTreeSet<BodyId>,
    gate_specs: BTreeMap<GateId, BodySpec>,
    actor_specs: BTreeMap<ActorId, BodySpec>,
    lab_springs: Vec<[f64; CONSTRAINT_STRIDE]>,
    /// The farthest any moving body has reached from its position, by its shape or its radius: how far past a box a
    /// body can lie and still meet it, which the broad-phase queries grow their boxes by (#1474). It never shrinks.
    reach: f64,
    /// How many item bodies are in the world.
    item_bodies: usize,
    /// The moving item bodies a setup supplied with no item record (`insert_unrecorded_item`): bodies in the solve
    /// that the placement totals leave out. Almost always empty.
    unrecorded_items: BTreeSet<ItemId>,
}

/// What the broad-phase queries add to `reach`, for the rounding of world units to Rapier's metres.
const BROAD_PHASE_MARGIN: f64 = 1.0;

/// How far a body's shape reaches from its position: a circle's radius, a box's half diagonal or a hull's farthest
/// vertex.
pub(super) fn extent(spec: &BodySpec) -> f64 {
    if spec.shape == physics::SHAPE_CIRCLE || spec.shape == physics::SHAPE_BOX {
        return spec.radius();
    }
    spec.vertices
        .as_chunks::<2>()
        .0
        .iter()
        .map(|&[x, y]| crate::math::hypot(x, y))
        .fold(0.0, f64::max)
}

/// A solid prop's collider as needed by the tick's swept queries.
struct PropShape {
    shape: u32,
    a: f64,
    b: f64,
    vertices: Vec<f64>,
}

/// `bodyShape` (`shared/physics/presentation-geometry.ts`) of a solid prop at its pose.
fn prop_shape(shape: &PropShape, x: f64, y: f64, angle: f64) -> Shape {
    if shape.shape == physics::SHAPE_CIRCLE {
        return Shape::Circle { x, y, r: shape.a };
    }
    let points: Vec<[f64; 2]> = if shape.shape == physics::SHAPE_BOX {
        let (hx, hy) = (shape.a, shape.b);
        vec![[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]]
    } else {
        shape.vertices.as_chunks::<2>().0.to_vec()
    };
    // `transform(polygon(0, 0, points), x, y, angle)`: `!angle` keeps the points.
    if angle == 0.0 || angle.is_nan() {
        return Shape::Polygon {
            x: 0.0 + x,
            y: 0.0 + y,
            points,
        };
    }
    let (c, s) = (cos(angle), sin(angle));
    Shape::Polygon {
        x: 0.0 + x,
        y: 0.0 + y,
        points: points
            .iter()
            .map(|p| [p[0] * c - p[1] * s, p[0] * s + p[1] * c])
            .collect(),
    }
}

fn canonicalize_groups(id: BodyId, kind: u32, groups: u32) -> u32 {
    let filter = groups & 0xffff;
    let membership = (groups >> 16) & !physics::ALL_QUERY_GROUPS;
    let query = match id {
        BodyId::Actor(_) | BodyId::Item(_) | BodyId::Container(_) => 0,
        BodyId::Gate(_) => physics::QUERY_GATE,
        BodyId::Prop(_) => {
            if kind == KIND_PROP && membership != LOOT_GROUP {
                physics::QUERY_SOLID_PROP
            } else {
                0
            }
        }
        BodyId::Geometry(_) => {
            let passed = (groups >> 16) & physics::QUERY_ALL_STATICS;
            if passed.count_ones() == 1 {
                passed
            } else {
                physics::QUERY_OBSTACLE
            }
        }
    };
    ((membership | query) << 16) | filter
}

struct Moving {
    slot: u32,
    radius: f64,
}

impl Bodies {
    /// A body's slot, whether it moves or not.
    fn slot(&self, id: BodyId) -> Option<u32> {
        self.moving
            .get(&id)
            .map(|body| body.slot)
            .or_else(|| self.fixed.get(&id).copied())
    }

    /// The slot of a body the caller knows is in the world.
    fn live_slot(&self, id: BodyId) -> u32 {
        self.slot(id).expect("a body in the world")
    }

    pub(super) fn for_opening(state: &State) -> Self {
        let opening_loot = state
            .items
            .iter()
            .filter_map(|(&id, item)| item.dropped_by.is_none().then_some(id))
            .collect();
        Self {
            opening_loot,
            ..Self::default()
        }
    }

    /// The lab's permanent springs use the same force solver as match tethers.
    /// Both endpoints are setup props, whose solver slots stay live for the match.
    pub(super) fn lab_spring(
        &mut self,
        a: u32,
        b: u32,
        [rest, stiffness, damping, max_force]: [f64; 4],
    ) -> bool {
        let (Some(a), Some(b)) = (self.slot(BodyId::Prop(a)), self.slot(BodyId::Prop(b))) else {
            return false;
        };
        if a == b || self.lab_springs.len() >= MAX_CONSTRAINTS {
            return false;
        }
        self.lab_springs.push([
            a.into(),
            b.into(),
            0.0,
            rest,
            rest,
            stiffness,
            damping,
            max_force,
            f64::NAN,
            0.0,
            0.0,
            0.0,
            0.0,
        ]);
        true
    }

    pub(super) fn lab_contacts(&mut self) -> impl Iterator<Item = (BodyId, BodyId, [f64; 5])> + '_ {
        self.engine.debug_contacts();
        let engine = &self.engine;
        engine.output().as_chunks::<7>().0.iter().filter_map(
            move |&[a, b, x, y, nx, ny, distance]| {
                Some((
                    engine.id(a as u32)?,
                    engine.id(b as u32)?,
                    [x, y, nx, ny, distance],
                ))
            },
        )
    }

    pub(super) fn lab_forces(&mut self) -> impl Iterator<Item = (BodyId, [f64; 4])> + '_ {
        let engine = &mut self.engine;
        self.moving.iter().map(move |(&id, body)| {
            (
                id,
                engine.user_force(body.slot).try_into().expect("force row"),
            )
        })
    }

    pub(super) fn seed_actor(&mut self, id: ActorId, spec: BodySpec, active: bool) {
        if active {
            self.insert(BodyId::Actor(id), spec.clone());
        }
        self.actor_specs.insert(id, spec);
    }

    pub(super) fn actor_contacts(&mut self, tuning: super::gladiators::ImpactTuning) {
        self.engine.actor_contacts(physics::ActorContact {
            soft: tuning.soft_speed,
            hard: tuning.hard_speed,
            bounce: tuning.restitution,
            safe: tuning.safe_speed,
        });
    }

    pub(super) fn actor_spec(&self, id: ActorId) -> Option<&BodySpec> {
        self.actor_specs.get(&id)
    }

    pub(super) fn gate(&mut self, id: GateId, spec: BodySpec, open: bool) {
        self.gate_specs.insert(id, spec);
        self.sync_gate(id, open);
    }

    pub(super) fn sync_gate(&mut self, id: GateId, open: bool) {
        let body = BodyId::Gate(id);
        if open {
            self.remove(body);
        } else if self.slot(body).is_none()
            && let Some(spec) = self.gate_specs.get(&id)
        {
            self.insert(body, spec.clone());
        }
    }

    pub(super) fn gate_box(&self, id: GateId) -> Option<[f64; 4]> {
        let spec = self.gate_specs.get(&id)?;
        let [x, y, ..] = spec.params.pose;
        let [hx, hy] = spec.dimensions;
        (spec.shape == physics::SHAPE_BOX).then_some([x - hx, y - hy, hx * 2.0, hy * 2.0])
    }

    /// Whether a box meets a body that physically fills it: a solid prop or a container. Gate occupancy asks this; a
    /// container is left out of `solid_props` (sight, hooks, spill clearance) but still keeps a gate from closing on it.
    /// The candidates come from the broad phase: the moving bodies near the box, and the fixed colliders whose boxes
    /// meet it, which never move and so need no reach.
    pub(super) fn floor_bodies_overlap_box(&self, [x, y, w, h]: [f64; 4]) -> bool {
        let fixed = self
            .engine
            .fixed_slots_in_box([x, y], [x + w, y + h])
            .into_iter()
            .filter_map(|slot| self.engine.id(slot));
        self.moving_near([x, y], [x + w, y + h])
            .into_iter()
            .chain(fixed)
            .any(|id| {
                (self.solid_props.contains_key(&id) || matches!(id, BodyId::Container(_)))
                    && self.engine.intersects(
                        self.live_slot(id),
                        physics::SHAPE_BOX,
                        w / 2.0,
                        h / 2.0,
                        x + w / 2.0,
                        y + h / 2.0,
                    )
            })
    }

    /// The moving bodies whose positions may lie in the box from `min` to `max`, in body order. The broad phase gives
    /// them, so the set may hold bodies outside the box but never leaves one out: callers run their exact test on
    /// each, in this order (#1474). Every body's shape lies within `reach` of its position, so its broad-phase box
    /// meets the given box grown by `reach`. The dynamic poses are the engine's: read it only while nothing has moved a
    /// body since the solve, or the poses being tested are the engine's own.
    pub(super) fn moving_near(&self, min: Point, max: Point) -> Vec<BodyId> {
        let grow = self.reach + BROAD_PHASE_MARGIN;
        let mut ids: Vec<BodyId> = self
            .engine
            .dynamic_slots_in_box(
                [min[0] - grow, min[1] - grow],
                [max[0] + grow, max[1] + grow],
            )
            .into_iter()
            .filter_map(|slot| self.engine.id(slot))
            .filter(|id| self.moving.contains_key(id))
            .collect();
        ids.sort_unstable();
        ids
    }

    /// How many moving bodies are in the world, and how many of them are items.
    /// How many moving bodies, and of them item bodies, the placement totals count: every one but the unrecorded
    /// item bodies.
    pub(super) fn moving_counts(&self) -> (usize, usize) {
        let unrecorded = self.unrecorded_items.len();
        (
            self.moving.len() - unrecorded,
            self.item_bodies - unrecorded,
        )
    }

    /// Insert an item body a setup supplied with no item record. It is in the solve like any body, but the placement
    /// totals leave it out, as a scan that skips items with no record would.
    pub(super) fn insert_unrecorded_item(&mut self, item: ItemId, spec: BodySpec) {
        let id = BodyId::Item(item);
        self.insert(id, spec);
        if self.moving.contains_key(&id) {
            self.unrecorded_items.insert(item);
        }
    }

    /// Whether a disk meets a solid prop, as the old world's `overlaps_prop` asked its engine (#1428).
    pub(super) fn overlaps_solid_prop(&self, radius: f64, at: Point) -> bool {
        self.engine
            .intersects_disk(at, radius, physics::QUERY_SOLID_PROP)
    }

    /// Swept contact of a disk (or ray when `radius == 0.0`) from `from` to `to` against static geometry,
    /// closed gates, and optionally solid props (never containers, actors, or loot); `f64::INFINITY` when clear.
    pub(super) fn contact(
        &self,
        pass_see_through: bool,
        include_solid_props: bool,
        from: Point,
        to: Point,
        radius: f64,
    ) -> f64 {
        let mut mask = if pass_see_through {
            physics::QUERY_SHOT_STATICS
        } else {
            physics::QUERY_ALL_STATICS
        } | physics::QUERY_GATE;
        if include_solid_props {
            mask |= physics::QUERY_SOLID_PROP;
        }
        self.engine
            .cast_disk(from, to, radius, mask)
            .unwrap_or(f64::INFINITY)
    }

    /// Swept throwable contact, including chain-link but passing other see-through obstacles.
    pub(super) fn throwable_contact(&self, from: Point, to: Point, radius: f64) -> f64 {
        self.engine
            .cast_disk(
                from,
                to,
                radius,
                physics::QUERY_THROWABLE_STATICS | physics::QUERY_GATE,
            )
            .unwrap_or(f64::INFINITY)
    }

    pub(super) fn chain_link_contact(&self, from: Point, to: Point, radius: f64) -> f64 {
        self.engine
            .cast_disk(from, to, radius, physics::QUERY_CHAIN_LINK)
            .unwrap_or(f64::INFINITY)
    }

    /// Whether a disk of `radius` at `at` is clear of static geometry (within `static_tolerance`), closed gates,
    /// and optionally solid props (never containers).
    pub(super) fn clear_disk(
        &self,
        at: Point,
        radius: f64,
        include_solid_props: bool,
        static_tolerance: f64,
    ) -> bool {
        let dynamic_mask = if include_solid_props {
            physics::QUERY_GATE | physics::QUERY_SOLID_PROP
        } else {
            physics::QUERY_GATE
        };
        if static_tolerance <= 0.0 {
            !self
                .engine
                .intersects_disk(at, radius, physics::QUERY_ALL_STATICS | dynamic_mask)
        } else {
            (radius <= static_tolerance
                || !self.engine.intersects_disk(
                    at,
                    radius - static_tolerance,
                    physics::QUERY_ALL_STATICS,
                ))
                && !self.engine.intersects_disk(at, radius, dynamic_mask)
        }
    }

    fn in_bounds(at: Point, radius: f64, bounds: Option<[f64; 4]>) -> bool {
        at[0].is_finite()
            && at[1].is_finite()
            && radius.is_finite()
            && radius >= 0.0
            && bounds.is_none_or(|[min_x, min_y, max_x, max_y]| {
                at[0] - radius >= min_x
                    && at[1] - radius >= min_y
                    && at[0] + radius <= max_x
                    && at[1] + radius <= max_y
                    && at[0] < max_x
                    && at[1] < max_y
            })
    }

    /// Whether the disk lies within bounds and misses boundary and void colliders.
    pub(super) fn inside(&self, at: Point, radius: f64, bounds: Option<[f64; 4]>) -> bool {
        Self::in_bounds(at, radius, bounds)
            && !self.engine.intersects_disk(
                at,
                radius,
                physics::QUERY_BOUNDARY | physics::QUERY_VOID,
            )
    }

    /// Whether the disk passes `inside` and clears static obstacles and closed gates.
    /// Static obstacles allow `STATIC_TOLERANCE` overlap. Gates use the full radius
    /// unless `ignore_gates` is set.
    pub(super) fn can_occupy(
        &self,
        at: Point,
        radius: f64,
        ignore_gates: bool,
        bounds: Option<[f64; 4]>,
    ) -> bool {
        self.inside(at, radius, bounds)
            && (radius <= super::STATIC_TOLERANCE
                || !self.engine.intersects_disk(
                    at,
                    radius - super::STATIC_TOLERANCE,
                    physics::QUERY_OBSTACLE
                        | physics::QUERY_SEE_THROUGH
                        | physics::QUERY_CHAIN_LINK,
                ))
            && (ignore_gates || !self.engine.intersects_disk(at, radius, physics::QUERY_GATE))
    }

    /// Whether the disk stays within bounds and misses boundary and void colliders
    /// from `a` to `b`. Static obstacles allow `STATIC_TOLERANCE` overlap. Gates are ignored.
    pub(super) fn segment_clear(
        &self,
        a: Point,
        b: Point,
        radius: f64,
        bounds: Option<[f64; 4]>,
    ) -> bool {
        Self::in_bounds(a, radius, bounds)
            && Self::in_bounds(b, radius, bounds)
            && self
                .engine
                .cast_disk(a, b, radius, physics::QUERY_BOUNDARY | physics::QUERY_VOID)
                .is_none()
            && (radius <= super::STATIC_TOLERANCE
                || self
                    .engine
                    .cast_disk(
                        a,
                        b,
                        radius - super::STATIC_TOLERANCE,
                        physics::QUERY_OBSTACLE
                            | physics::QUERY_SEE_THROUGH
                            | physics::QUERY_CHAIN_LINK,
                    )
                    .is_none())
    }

    pub(super) fn insert(&mut self, id: BodyId, mut spec: BodySpec) {
        assert!(self.slot(id).is_none(), "body ID already in use");
        spec.params.groups = canonicalize_groups(id, spec.params.kind, spec.params.groups);
        let [a, b] = spec.dimensions;
        let sleeping = match id {
            BodyId::Container(_) => true,
            BodyId::Item(item) => self.opening_loot.remove(&item),
            _ => false,
        };
        let slot = self
            .engine
            .add_body(
                id,
                &spec.params,
                spec.shape,
                a,
                b,
                &spec.vertices,
                sleeping && spec.params.pose[3..].iter().all(|&speed| speed == 0.0),
            )
            .expect("validated body shape");
        if spec.params.kind == KIND_STATIC {
            self.fixed.insert(id, slot);
        } else {
            self.engine
                .set_limits(slot, spec.speed_limit, spec.tip_radius);
            self.moving.insert(
                id,
                Moving {
                    slot,
                    radius: spec.radius(),
                },
            );
            self.reach = self.reach.max(extent(&spec)).max(spec.radius());
            if matches!(id, BodyId::Item(_)) {
                self.item_bodies += 1;
            }
        }
        // A container is a pushable prop that nothing else treats as solid: it blocks no sight, hook or placement, so
        // the item it opens lands where it stands (#1468).
        if matches!(id, BodyId::Container(_)) {
            self.container_shapes.insert(
                id,
                PropShape {
                    shape: spec.shape,
                    a,
                    b,
                    vertices: spec.vertices,
                },
            );
        } else if spec.params.kind == KIND_PROP && spec.params.groups >> 16 != LOOT_GROUP {
            self.solid_props.insert(
                id,
                PropShape {
                    shape: spec.shape,
                    a,
                    b,
                    vertices: spec.vertices,
                },
            );
            self.redraw_props();
        }
    }

    /// Whether the body was in the world.
    pub(super) fn remove(&mut self, id: BodyId) -> bool {
        if let BodyId::Item(item) = id {
            self.opening_loot.remove(&item);
            self.unrecorded_items.remove(&item);
        }
        let slot = if let Some(body) = self.moving.remove(&id) {
            if matches!(id, BodyId::Item(_)) {
                self.item_bodies -= 1;
            }
            body.slot
        } else if let Some(slot) = self.fixed.remove(&id) {
            slot
        } else {
            return false;
        };
        if matches!(id, BodyId::Container(_)) {
            self.container_shapes.remove(&id);
        }
        self.engine.remove_body(slot);
        if self.solid_props.remove(&id).is_some() {
            self.redraw_props();
        }
        true
    }

    /// Every dynamic body's pose, in body order: a snapshot's poses.
    pub(super) fn dynamic_poses(&mut self) -> BTreeMap<BodyId, Pose> {
        let ids: Vec<_> = self.moving.keys().copied().collect();
        ids.into_iter()
            .filter_map(|id| Some((id, self.pose(id)?)))
            .collect()
    }

    /// A dynamic body's position read in place, whether awake or asleep.
    fn dynamic_position(&self, id: BodyId) -> Option<Point> {
        let words = self.engine.pose_words(self.moving.get(&id)?.slot);
        Some([words[0], words[1]])
    }

    fn dynamic_velocity(&self, id: BodyId) -> Option<Point> {
        let words = self.engine.pose_words(self.moving.get(&id)?.slot);
        Some([words[3], words[4]])
    }

    pub(super) fn container_pose(&self, id: super::ContainerId) -> Option<(Point, f64)> {
        let slot = self.slot(BodyId::Container(id))?;
        let pose = self.engine.pose_words(slot);
        Some(([pose[0], pose[1]], pose[2]))
    }

    pub(super) fn container_shape(
        &self,
        id: super::ContainerId,
        [x, y]: Point,
        angle: f64,
    ) -> Option<Shape> {
        self.container_shapes
            .get(&BodyId::Container(id))
            .map(|shape| prop_shape(shape, x, y, angle))
    }

    pub(super) fn dynamic_radius(&self, id: BodyId) -> Option<f64> {
        self.moving.get(&id).map(|body| body.radius)
    }

    pub(super) fn is_dynamic(&self, id: BodyId) -> bool {
        self.moving.contains_key(&id)
    }

    pub(super) fn angle(&mut self, id: BodyId) -> Option<f64> {
        let slot = self.slot(id)?;
        Some(self.engine.pose(slot)[2])
    }

    pub(super) fn warp(&mut self, id: BodyId, to: Point, angle: f64) {
        if let Some(slot) = self.slot(id) {
            self.engine.set_pose(slot, to[0], to[1], angle);
            if self.solid_props.contains_key(&id) {
                self.stale.insert(id);
            }
        }
    }

    /// The body's whole pose: position, rotation, motion and sleep.
    pub(super) fn pose(&mut self, id: BodyId) -> Option<Pose> {
        let slot = self.slot(id)?;
        Some(pose_of(self.engine.pose(slot)))
    }

    pub(super) fn position(&self, id: BodyId) -> Option<Point> {
        let slot = self.slot(id)?;
        let pose = self.engine.pose_words(slot);
        Some([pose[0], pose[1]])
    }

    /// Call `redraw_stale` before borrowing this view so it includes any prop warps.
    pub(super) fn before_solve(&self) -> BeforeSolve<'_> {
        debug_assert!(self.stale.is_empty());
        BeforeSolve {
            bodies: self,
            solid_props: &self.prop_shapes,
        }
    }

    fn props(&self) -> Arc<Vec<Shape>> {
        Arc::clone(&self.prop_shapes)
    }

    /// Every solid prop's shape, after a prop joins or leaves.
    fn redraw_props(&mut self) {
        let shapes = self
            .solid_props
            .iter()
            .map(|(&id, shape)| {
                let pose = self.engine.pose_words(self.live_slot(id));
                prop_shape(shape, pose[0], pose[1], pose[2])
            })
            .collect();
        self.prop_shapes = Arc::new(shapes);
        self.prop_index = self
            .solid_props
            .keys()
            .enumerate()
            .map(|(index, &id)| (id, index))
            .collect();
    }

    /// One solid prop's shape, after it may have moved. An unchanged shape leaves the shared list alone, and a changed
    /// one is written in place while nothing else holds the list.
    fn redraw_prop(&mut self, id: BodyId) {
        let Some(shape) = self.solid_props.get(&id) else {
            return;
        };
        let index = self.prop_index[&id];
        let pose = self.engine.pose_words(self.live_slot(id));
        let drawn = prop_shape(shape, pose[0], pose[1], pose[2]);
        if self.prop_shapes[index] != drawn {
            Arc::make_mut(&mut self.prop_shapes)[index] = drawn;
        }
    }

    /// Where the shared solid-prop list lives, so a test can see whether a redraw copied it.
    #[cfg(test)]
    pub(super) fn prop_shapes_list(&self) -> *const Vec<Shape> {
        Arc::as_ptr(&self.prop_shapes)
    }

    /// Redraw the props posed since they were drawn.
    pub(super) fn redraw_stale(&mut self) {
        for id in std::mem::take(&mut self.stale) {
            self.redraw_prop(id);
        }
    }

    pub(super) fn use_floor(&mut self, floor: Floor) {
        self.engine.use_floor(floor);
    }

    pub(super) fn step(
        &mut self,
        motors: &BTreeMap<BodyId, Motor>,
        impulses: &BTreeMap<BodyId, Point>,
        tethers: &BTreeMap<HookId, Tether>,
    ) -> Solved {
        self.engine.apply_floor_drag();
        // Rows for the bodies this tick drives: motors, impulses and tether and spring ends. The engine adds every
        // other awake body itself, and leaves sleepers out (#1469).
        let mut driven: BTreeSet<BodyId> = motors
            .keys()
            .chain(impulses.keys())
            .copied()
            .filter(|id| self.moving.contains_key(id))
            .collect();
        for tether in tethers.values() {
            driven.extend(
                [tether.a]
                    .into_iter()
                    .filter(|id| self.moving.contains_key(id)),
            );
            if let TetherEnd::Body(b) = tether.b
                && self.moving.contains_key(&b)
            {
                driven.insert(b);
            }
        }
        for spring in &self.lab_springs {
            driven.extend(
                [spring[0], spring[1]]
                    .map(|slot| self.engine.id(slot as u32).expect("a lab spring's end")),
            );
        }
        let mut input = std::mem::take(self.engine.input_vec());
        input.clear();
        input.reserve(driven.len() * DYNAMIC_STRIDE + impulses.len() * PUSH_STRIDE);
        for id in &driven {
            let (enabled, x, y, acceleration) =
                motors.get(id).map_or((0.0, 0.0, 0.0, 0.0), |motor| {
                    (
                        1.0,
                        motor.velocity[0],
                        motor.velocity[1],
                        motor.acceleration,
                    )
                });
            input.extend_from_slice(&[f64::from(self.live_slot(*id)), enabled, x, y, acceleration]);
        }
        let mut impulse_count = 0;
        for (&id, &[x, y]) in impulses {
            if let Some(body) = self.moving.get(&id) {
                input.extend_from_slice(&[f64::from(body.slot), x, y]);
                impulse_count += 1;
            }
        }
        let mut constraints = Vec::new();
        for (&id, tether) in tethers {
            let Some(a) = self.slot(tether.a) else {
                continue;
            };
            let (b, break_force, anchor) = match tether.b {
                TetherEnd::Body(body) => {
                    let Some(b) = self.slot(body) else {
                        continue;
                    };
                    (f64::from(b), 0.0, [0.0, 0.0])
                }
                TetherEnd::Anchor { point, break_force } => (-1.0, break_force, point),
            };
            let row: [f64; CONSTRAINT_STRIDE] = [
                f64::from(a),
                b,
                1.0,
                tether.length,
                break_force,
                tether.stiffness,
                tether.damping,
                tether.max_force,
                tether.break_distance,
                0.0,
                0.0,
                anchor[0],
                anchor[1],
            ];
            input.extend_from_slice(&row);
            constraints.push(id);
        }
        for spring in &self.lab_springs {
            input.extend_from_slice(spring);
        }
        *self.engine.input_vec() = input;

        self.engine.step(
            driven.len(),
            0,
            impulse_count,
            constraints.len() + self.lab_springs.len(),
        );
        let out = self.engine.output();
        assert_eq!(out[0], 0.0, "Rapier rejected the tick's inputs");
        let count = out[4] as usize;
        let bodies = out[HEADER..HEADER + count * STEPPED_STRIDE]
            .as_chunks::<STEPPED_STRIDE>()
            .0
            .iter()
            .map(|row| {
                let id = self.engine.id(row[0] as u32).expect("a stepped body");
                let path = std::array::from_fn(|i| [row[8 + 2 * i], row[9 + 2 * i]]);
                (
                    id,
                    SolvedBody {
                        path,
                        start: pose_of(&row[1..8]),
                    },
                )
            })
            .collect();
        let event_start = HEADER + count * STEPPED_STRIDE;
        let event_end = event_start + out[2] as usize * EVENT_STRIDE;
        let mut contacts: Vec<_> = out[event_start..event_end]
            .as_chunks::<EVENT_STRIDE>()
            .0
            .iter()
            .filter_map(|&[substep, a, b, started]| {
                let a = self.engine.id(a as u32)?;
                let b = self.engine.id(b as u32)?;
                Some(Contact {
                    substep: substep as u8,
                    a: a.min(b),
                    b: a.max(b),
                    kind: if started == 0.0 {
                        ContactKind::Stopped
                    } else {
                        ContactKind::Started
                    },
                })
            })
            .collect();
        contacts.sort_unstable();
        let broken = out[event_end..]
            .iter()
            .map(|&i| constraints[i as usize])
            .collect();
        self.stale.extend(bodies_moved(&bodies, &self.solid_props));
        self.redraw_stale();
        let mut wall_impacts = BTreeMap::<ActorId, f64>::new();
        for (slot, speed) in self.engine.wall_impacts() {
            if let Some(BodyId::Actor(id)) = self.engine.id(slot) {
                // Two faces at a seam still make one impact.
                let hardest = wall_impacts.entry(id).or_default();
                *hardest = hardest.max(speed);
            }
        }
        Solved {
            wall_impacts,
            bodies,
            broken,
            contacts,
            solid_props: self.props(),
        }
    }
}

/// What a tick's stages read after the solve: the paths of the bodies the solve visited and, for every other moving
/// body, where it lies. A sleeper the solve left out (#1469) lay still, so its path stays at its pose.
#[derive(Clone, Copy)]
pub struct AfterSolve<'a> {
    moved: &'a Solved,
    bodies: &'a Bodies,
    pub solid_props: &'a [Shape],
    pub contacts: &'a [Contact],
}

impl<'a> AfterSolve<'a> {
    pub(super) fn wall_impacts(&self) -> &'a BTreeMap<ActorId, f64> {
        &self.moved.wall_impacts
    }

    pub(super) fn new(moved: &'a Solved, bodies: &'a Bodies) -> Self {
        Self {
            moved,
            bodies,
            solid_props: &moved.solid_props,
            contacts: &moved.contacts,
        }
    }

    /// Every moving body, in body order.
    pub(super) fn bodies(&self) -> impl Iterator<Item = BodyId> + 'a {
        self.bodies.moving.keys().copied()
    }

    /// The moving bodies whose positions may lie within `radius` of `at`, in body order: candidates for an exact test
    /// (`Bodies::moving_near`). The engine still holds the solve's poses while the stages read this view.
    pub(super) fn bodies_near(&self, at: Point, radius: f64) -> Vec<BodyId> {
        self.bodies.moving_near(
            [at[0] - radius, at[1] - radius],
            [at[0] + radius, at[1] + radius],
        )
    }

    /// A physical strike can hit a barrel, but cannot reach through any intervening solid prop.
    pub(super) fn prop_blocks(&self, from: Point, to: Point, target: BodyId) -> bool {
        let min = [from[0].min(to[0]), from[1].min(to[1])];
        let max = [from[0].max(to[0]), from[1].max(to[1])];
        self.bodies.moving_near(min, max).into_iter().any(|id| {
            id != target
                && self.bodies.prop_index.get(&id).is_some_and(|&index| {
                    crate::swept::segment_shape_distance(from, to, &self.solid_props[index]) == 0.0
                })
        })
    }

    /// How many moving bodies there are, and how many of them are items.
    pub(super) fn counts(&self) -> (usize, usize) {
        self.bodies.moving_counts()
    }

    /// No moving body's radius or shape reaches farther from its position than this.
    pub(super) fn reach(&self) -> f64 {
        self.bodies.reach
    }

    pub(super) fn radius(&self, id: BodyId) -> Option<f64> {
        self.bodies.dynamic_radius(id)
    }

    pub fn path(&self, id: BodyId) -> Option<Path> {
        self.moved.path(id).copied().or_else(|| {
            let at = self.bodies.dynamic_position(id)?;
            Some([at; SUBSTEPS + 1])
        })
    }

    pub fn position(&self, id: BodyId) -> Option<Point> {
        self.moved
            .position(id)
            .or_else(|| self.bodies.dynamic_position(id))
    }

    /// The velocity the solve left it with.
    pub(super) fn velocity(&self, id: BodyId) -> Option<Point> {
        self.bodies.dynamic_velocity(id)
    }

    pub(super) fn distance_travelled(&self, id: BodyId) -> Option<f64> {
        self.moved
            .distance_travelled(id)
            .or_else(|| self.bodies.is_dynamic(id).then_some(0.0))
    }

    pub fn tether_broke(&self, id: HookId) -> bool {
        self.moved.tether_broke(id)
    }
}

/// One authoritative actor pose and the fixed footprints it may collide with during replay.
pub struct PredictionIsland {
    bodies: Bodies,
    actor: BodyId,
    output: Vec<f64>,
}

impl PredictionIsland {
    pub(crate) fn new(
        specs: Vec<BodySpec>,
        impacts: Option<super::gladiators::ImpactTuning>,
    ) -> Option<Self> {
        let mut bodies = Bodies::default();
        if let Some(tuning) = impacts {
            bodies.actor_contacts(tuning);
        }
        let mut actor = None;
        for (index, spec) in specs.into_iter().enumerate() {
            // Prediction has no match identities. Ordinals preserve the host's footprint order.
            let id = BodyId::Geometry(index as u32);
            match spec.params.kind {
                KIND_ACTOR if actor.is_none() && !spec.params.map_geometry => actor = Some(id),
                KIND_STATIC => {}
                _ => return None,
            }
            bodies.insert(id, spec);
        }
        Some(Self {
            bodies,
            actor: actor?,
            output: Vec::new(),
        })
    }

    fn solve(&mut self, motor: Motor) -> Solved {
        self.bodies.step(
            &BTreeMap::from([(self.actor, motor)]),
            &BTreeMap::new(),
            &BTreeMap::new(),
        )
    }

    /// Steps one tick and returns where the actor ended.
    pub(super) fn advance(&mut self, motor: Motor) -> Point {
        self.solve(motor);
        self.bodies.pose(self.actor).expect("island actor").at
    }

    pub(crate) fn step(&mut self, motor: Motor, observe: bool) -> &[f64] {
        let solved = self.solve(motor);
        let pose = self.bodies.pose(self.actor).expect("island actor");
        self.output.clear();
        self.output.extend([
            pose.at[0],
            pose.at[1],
            pose.angle,
            pose.velocity[0],
            pose.velocity[1],
            pose.spin,
            if pose.sleeping { 1.0 } else { 0.0 },
            if observe {
                solved.contacts.len() as f64
            } else {
                0.0
            },
        ]);
        if observe {
            for contact in solved.contacts {
                let (BodyId::Geometry(a), BodyId::Geometry(b)) = (contact.a, contact.b) else {
                    unreachable!("island body IDs");
                };
                self.output.extend([
                    f64::from(contact.substep),
                    f64::from(a),
                    f64::from(b),
                    if contact.kind == ContactKind::Started {
                        1.0
                    } else {
                        0.0
                    },
                ]);
            }
        }
        &self.output
    }
}

/// The visited solid props, whose shapes the step may have moved.
fn bodies_moved(
    bodies: &BTreeMap<BodyId, SolvedBody>,
    props: &BTreeMap<BodyId, PropShape>,
) -> Vec<BodyId> {
    bodies
        .keys()
        .copied()
        .filter(|id| props.contains_key(id))
        .collect()
}

/// The engine's `x, y, angle, vx, vy, omega, sleeping` words as a pose.
fn pose_of(words: &[f64]) -> Pose {
    Pose {
        at: [words[0], words[1]],
        angle: words[2],
        velocity: [words[3], words[4]],
        spin: words[5],
        sleeping: words[6] != 0.0,
    }
}

#[cfg(test)]
mod contact_tests;
