//! Rapier compiled into the core (docs/27 "Physics", #1192), through `tick/solve.rs`.
//!
//! This module holds Rapier's sets and the one table of bodies: each slot's handles, engine data and the body ID its
//! owner gave it (#1474). A body and its collider store the slot in `user_data`, so events and the awake set find the
//! slot, and the slot names the body. `Bodies` in `tick/solve.rs` keeps the index from body ID to slot and the order
//! of the engine inputs.
//!
//! One `step` runs all four substeps from one flat input buffer, with motors, forces and impulses,
//! bounded constraints, and speed caps. Rapier runs in `f64` (`rapier2d-f64`), so world units
//! convert by `SCALE` without an `f32` precision boundary.

use crate::floor_drag::Floor;
use crate::layout::Layout;
use crate::math;
use rapier2d::parry::partitioning::{Bvh, BvhBuildStrategy};
use rapier2d::parry::query::{self, ShapeCastOptions};
use rapier2d::prelude::*;
use std::cell::RefCell;
use std::sync::Mutex;

/// World units per Rapier metre (`shared/physics/units.ts`).
pub const SCALE: f64 = 40.0;
/// Substeps per game tick and their length (`shared/physics/motion-limits.ts`).
pub const SUBSTEPS: usize = 4;
pub const DT: f64 = 0.0125;
const SOLVER_ITERATIONS: usize = 8;
// Rapier's final stabilization pass limits velocity to the gap remaining
// after integration divided by one solver interval. Sample the approach
// before that pass can turn a hard hit into a crawl.
const WALL_BRAKING_TIME: f64 = DT + DT / SOLVER_ITERATIONS as f64;

/// Values per entry in each section of the step input written by `Bodies`.
pub const DYNAMIC_STRIDE: usize = 5;
pub const PUSH_STRIDE: usize = 3;
/// An anchored rope uses -1 for body B, puts its break-force threshold in the spring rest-length
/// field (`row[4]`), and stores the world anchor in the B offset fields (`row[11..13]`).
pub const CONSTRAINT_STRIDE: usize = 13;
/// Values per output event.
pub const EVENT_STRIDE: usize = 4;
/// The step's output header: status, failing row index, event count, broken constraint count, stepped bodies.
pub const HEADER: usize = 5;
/// Values per stepped body in the step's output: slot, the pose before the step (`pose`'s seven words), then its
/// position before the first substep and after each one.
pub const STEPPED_STRIDE: usize = 1 + 7 + 2 * (SUBSTEPS + 1);

/// The step stops if a speed cap finds a nonfinite linear or angular speed.
pub const STEP_NONFINITE_SPEED: u32 = 1;
pub const STEP_NONFINITE_ANGULAR: u32 = 2;

/// Body kinds used by the tick body codec.
pub const KIND_STATIC: u32 = 0;
pub const KIND_ACTOR: u32 = 1;
pub const KIND_PROP: u32 = 2;
/// Collision-group membership bits (`shared/physics/body-spec.ts`).
#[cfg(test)]
pub const STATIC_GROUP: u32 = 0x0001;
#[cfg(test)]
pub const PROP_GROUP: u32 = 0x0004;
/// The loot collision group's membership bit: a prop in it is loot.
pub const LOOT_GROUP: u32 = 0x0008;
/// Scene-query category bits in the upper 16 bits (`shared/physics/body-spec.ts`).
pub const QUERY_SEE_THROUGH: u32 = 0x0010;
pub const QUERY_OBSTACLE: u32 = 0x0020;
pub const QUERY_BOUNDARY: u32 = 0x0040;
pub const QUERY_VOID: u32 = 0x0080;
pub const QUERY_GATE: u32 = 0x0100;
pub const QUERY_SOLID_PROP: u32 = 0x0200;
pub const QUERY_CHAIN_LINK: u32 = 0x0400;
pub const ALL_QUERY_GROUPS: u32 = QUERY_SEE_THROUGH
    | QUERY_OBSTACLE
    | QUERY_BOUNDARY
    | QUERY_VOID
    | QUERY_GATE
    | QUERY_SOLID_PROP
    | QUERY_CHAIN_LINK;
pub const QUERY_ALL_STATICS: u32 =
    QUERY_SEE_THROUGH | QUERY_OBSTACLE | QUERY_BOUNDARY | QUERY_VOID | QUERY_CHAIN_LINK;
pub const QUERY_SHOT_STATICS: u32 = QUERY_OBSTACLE | QUERY_BOUNDARY | QUERY_VOID;
pub const QUERY_THROWABLE_STATICS: u32 = QUERY_SHOT_STATICS | QUERY_CHAIN_LINK;
/// Shapes used by the tick body codec.
pub const SHAPE_CIRCLE: u32 = 0;
pub const SHAPE_BOX: u32 = 1;

#[derive(Clone, Copy)]
struct Slot<K> {
    /// The body ID its owner gave it.
    id: K,
    body: RigidBodyHandle,
    collider: ColliderHandle,
    map_geometry: bool,
    /// The body's own damping, `[linear, angular]`, which floor drag scales: a dynamic prop's (loot
    /// included); none for actors and statics.
    drag: Option<[f64; 2]>,
    /// The damping last set, `[linear, angular]`, with zero as the default.
    damping: [f64; 2],
    /// The speed cap and the radius of its rotation's tip (`set_limits`); none until set.
    limit: f64,
    tip: f64,
}

type Event = (ColliderHandle, ColliderHandle, bool);

/// A body a step visits: its slot, its pose before the step, and its position before the first substep and after
/// each one.
type Visit = (u32, [f64; 7], [[f64; 2]; SUBSTEPS + 1]);

/// Collision events in the order Rapier reports them, as rapier.js's event queue kept them.
#[derive(Default)]
struct Events(Mutex<Vec<Event>>);

impl Events {
    fn take(&self) -> Vec<Event> {
        std::mem::take(&mut *self.0.lock().expect("one thread"))
    }
}

impl EventHandler for Events {
    fn handle_collision_event(
        &self,
        _bodies: &RigidBodySet,
        _colliders: &ColliderSet,
        event: CollisionEvent,
        _pair: Option<&ContactPair>,
    ) {
        self.0.lock().expect("one thread").push((
            event.collider1(),
            event.collider2(),
            event.started(),
        ));
    }

    fn handle_contact_force_event(
        &self,
        _dt: Real,
        _bodies: &RigidBodySet,
        _colliders: &ColliderSet,
        _pair: &ContactPair,
        _total_force_magnitude: Real,
    ) {
        // No collider asks for contact force events; one would still be counted by `prepare`.
        self.0.lock().expect("one thread").push((
            ColliderHandle::invalid(),
            ColliderHandle::invalid(),
            false,
        ));
    }

    fn handle_soft_body_tear_event(&self, _soft_bodies: &SoftBodySet, _event: &SoftBodyTearEvent) {}
}

/// Optional actor contact material. The solver sees the approach speed before its
/// contact impulses change it, including a launch, hook or motor this substep.
#[derive(Clone, Copy)]
pub(crate) struct ActorContact {
    pub soft: f64,
    pub hard: f64,
    pub bounce: f64,
    pub safe: f64,
}

#[derive(Default)]
struct ContactState {
    material: Option<ActorContact>,
    /// Nonzero stamp shared by all CCD passes in one native step.
    substep: u32,
    /// Slot and incoming normal speed of each distinct hard approach.
    wall: Mutex<Vec<(u32, f64)>>,
}

struct ContactLaw<'a> {
    state: &'a ContactState,
    bvh: &'a Bvh,
}

impl ContactLaw<'_> {
    // A ball on a continuous wall can also meet the next piece's corner.
    // Its diagonal normal brakes the slide and turns tangential speed into
    // a slam. Keep the nearer face, including a tie at a head-on join.
    fn covered_corner(&self, ctx: &ContactModificationContext, first_is_wall: bool) -> bool {
        let Some(point) = ctx.rigid().and_then(|c| c.manifold.points.first()) else {
            return false;
        };
        let (wall, actor, feature, local) = if first_is_wall {
            (ctx.collider1, ctx.collider2, point.fid1, point.local_p1)
        } else {
            (ctx.collider2, ctx.collider1, point.fid2, point.local_p2)
        };
        if !feature.is_vertex() {
            return false;
        }
        let actor = &ctx.colliders[actor];
        let corner = ctx.colliders[wall].position().transform_point(local);
        let distance = (actor.translation() - corner).length();
        let scene = QueryPipeline {
            dispatcher: &query::DefaultQueryDispatcher,
            bvh: self.bvh,
            bodies: ctx.bodies,
            colliders: ctx.colliders,
            filter: QueryFilter::only_fixed()
                .groups(actor.collision_groups())
                .exclude_collider(wall),
        };
        // Only allow for roundoff in the two shapes' world coordinates.
        const EPS: f64 = 1e-9;
        scene
            .intersect_shape(Pose::from_translation(corner), &Ball::new(EPS))
            .any(|(_, other)| {
                other
                    .shape()
                    .distance_to_point(other.position(), actor.translation(), true)
                    + EPS
                    < distance
            })
    }
}

impl PhysicsHooks for ContactLaw<'_> {
    fn modify_solver_contacts(&self, ctx: &mut ContactModificationContext) {
        let Some(material) = self.state.material else {
            return;
        };
        let (Some(a), Some(b)) = (ctx.rigid_body1, ctx.rigid_body2) else {
            return;
        };
        let (first, second) = (&ctx.bodies[a], &ctx.bodies[b]);
        let one = &ctx.colliders[ctx.collider1];
        let two = &ctx.colliders[ctx.collider2];
        let actor = |collider: &Collider| {
            collider
                .active_hooks()
                .contains(ActiveHooks::MODIFY_SOLVER_CONTACTS)
        };
        let pair = actor(one) && actor(two);
        let wall = first.is_fixed() || second.is_fixed();
        if !pair && !wall {
            return;
        }
        let covered = wall && self.covered_corner(ctx, first.is_fixed());
        let relative = first.linvel() - second.linvel();
        let slot = if actor(one) {
            one.user_data
        } else {
            two.user_data
        } as u32;
        let Some(contact) = ctx.rigid_mut() else {
            return;
        };
        if covered {
            contact.solver_contacts.clear();
        }
        let closing = relative.dot(*contact.normal) * SCALE;
        if pair {
            let fraction =
                ((closing - material.soft) / (material.hard - material.soft)).clamp(0.0, 1.0);
            *contact.restitution = material.bounce * fraction;
            return;
        }
        // CCD can revisit a hit at zero speed after braking in this same substep.
        let last = *contact.user_data;
        let substep = self.state.substep;
        if last == substep {
            return;
        }
        // A manifold can outlive contact by the entire prediction distance. Keep
        // the latch only across consecutive approaches, until separation or a slide.
        let continuing = last != 0 && last == substep - 1;
        let threshold = if continuing {
            material.safe * 0.5
        } else {
            material.safe
        };
        if closing <= threshold
            || contact
                .solver_contacts
                .iter()
                .all(|p| p.dist * SCALE >= closing * WALL_BRAKING_TIME)
        {
            *contact.user_data = 0;
            return;
        }
        *contact.user_data = substep;
        if !continuing {
            self.state
                .wall
                .lock()
                .expect("one thread")
                .push((slot, closing));
        }
    }
}

enum DirtyCollider {
    Upsert(ColliderHandle),
    Remove(ColliderHandle),
}

/// Separate BVH for scene queries so `PhysicsPipeline`'s own broad-phase state is never perturbed,
/// updated lazily when dirty colliders exist before a query runs.
#[derive(Default)]
struct QueryBvh {
    bvh: Bvh,
    built: bool,
    dirty: Vec<DirtyCollider>,
}

impl QueryBvh {
    fn mark_upsert(&mut self, handle: ColliderHandle) {
        if self.built {
            self.dirty.push(DirtyCollider::Upsert(handle));
        }
    }

    fn mark_remove(&mut self, handle: ColliderHandle) {
        if self.built {
            self.dirty.push(DirtyCollider::Remove(handle));
        }
    }

    fn sync(&mut self, colliders: &ColliderSet) {
        if !self.built {
            self.bvh = Bvh::from_iter(
                BvhBuildStrategy::Binned,
                colliders
                    .iter()
                    .filter(|(_, co)| co.is_enabled())
                    .map(|(handle, co)| (handle.into_raw_parts().0 as usize, co.compute_aabb())),
            );
            self.dirty.clear();
            self.built = true;
            return;
        }
        for item in self.dirty.drain(..) {
            match item {
                DirtyCollider::Remove(handle) => {
                    self.bvh.remove(handle.into_raw_parts().0);
                }
                DirtyCollider::Upsert(handle) => {
                    let index = handle.into_raw_parts().0;
                    self.bvh.remove(index);
                    if let Some(co) = colliders.get(handle)
                        && co.is_enabled()
                    {
                        self.bvh.insert(co.compute_aabb(), index);
                    }
                }
            }
        }
    }
}

/// Rapier's sets and the table of bodies, by slot, each named by an ID of type `K`.
pub struct World<K = ()> {
    parameters: IntegrationParameters,
    pipeline: PhysicsPipeline,
    islands: IslandManager,
    broad_phase: DefaultBroadPhase,
    query_bvh: RefCell<QueryBvh>,
    narrow_phase: NarrowPhase,
    bodies: RigidBodySet,
    colliders: ColliderSet,
    joints: ImpulseJointSet,
    multibody: MultibodyJointSet,
    soft: SoftBodySet,
    ccd: CCDSolver,
    events: Events,
    contacts: ContactState,
    /// The one fixed body every map-geometry collider hangs off, made with the first.
    geometry: Option<RigidBodyHandle>,
    slots: Vec<Option<Slot<K>>>,
    free_slots: Vec<u32>,
    /// The floors and damping profiles for this solve.
    floor: Option<Floor>,
    /// The pose words of each body a step left asleep, by slot: the pose it keeps until something wakes it. A step
    /// visits only the bodies Rapier holds awake, the rows it is given and the bodies woken during it (#1469).
    rest: std::collections::BTreeMap<u32, [f64; 7]>,
    /// Bodies added, posed or woken since the last step. Rapier's active set learns of them only inside its next
    /// step, so a step visits them from its start.
    touched: std::collections::BTreeSet<u32>,
    /// The step that last visited each slot, so a body woken mid-step joins once.
    visited: Vec<u32>,
    steps: u32,
    /// Step input rows written by `Bodies`.
    input: Vec<f64>,
    /// The last result: a step's, a pose's or the debug contacts'.
    output: Vec<f64>,
}

impl<K: Copy> Default for World<K> {
    fn default() -> Self {
        Self::new()
    }
}

/// World units to Rapier's metres.
fn metres(value: f64) -> f64 {
    value / SCALE
}

fn vector(x: f64, y: f64) -> Vector {
    Vector::new(metres(x), metres(y))
}

/// Whether a body of this shape can be added: a hull needs a non-degenerate point set.
pub(crate) fn shape_valid(kind: u32, a: f64, b: f64, vertices: &[f64]) -> bool {
    // The hull routine asserts on fewer than two points, and a hull needs three to enclose area.
    let hull = kind != SHAPE_CIRCLE && kind != SHAPE_BOX;
    if (hull && vertices.len() < 6) || a < 0.0 || b < 0.0 {
        return false;
    }
    shape(kind, a, b, vertices).is_some()
}

fn shape(kind: u32, a: f64, b: f64, vertices: &[f64]) -> Option<ColliderBuilder> {
    match kind {
        SHAPE_CIRCLE => Some(ColliderBuilder::ball(metres(a))),
        SHAPE_BOX => Some(ColliderBuilder::cuboid(metres(a), metres(b))),
        _ => {
            let points: Vec<Vector> = vertices
                .as_chunks::<2>()
                .0
                .iter()
                .map(|p| vector(p[0], p[1]))
                .collect();
            ColliderBuilder::convex_hull(&points)
        }
    }
}

/// An anchor's position and velocity in world units: `x, y, vx, vy`.
type Anchor = (f64, f64, f64, f64);

/// Compute the spring or rope constraint force for one constraint row of the step's input:
/// Returns the bounded force `(fx, fy)` on the first body in world units, distance between anchors,
/// and signed force along the constraint before limiting it.
fn constraint_force(row: &[f64], a: Anchor, b: Anchor) -> (f64, f64, f64, f64) {
    let (rope, max_distance, rest_length, stiffness, damping, max_force) =
        (row[2] == 1.0, row[3], row[4], row[5], row[6], row[7]);
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let distance = math::hypot(dx, dy);
    if distance == 0.0 {
        return (0.0, 0.0, distance, 0.0);
    }
    let (nx, ny) = (dx / distance, dy / distance);
    let length = if rope { max_distance } else { rest_length };
    let stretch = distance - length;
    if rope && stretch <= 0.0 {
        return (0.0, 0.0, distance, 0.0);
    }
    let relative_speed = (b.2 - a.2) * nx + (b.3 - a.3) * ny;
    let raw = stiffness * stretch + damping * relative_speed;
    let magnitude = if rope {
        0f64.max(max_force.min(raw))
    } else {
        (-max_force).max(max_force.min(raw))
    };
    (nx * magnitude, ny * magnitude, distance, raw)
}

/// What `add_body` needs beyond the shape, in world units: pose, velocity, material, damping
/// (`NaN` for unset) and the packed collision groups (membership << 16 | filter).
#[derive(Clone, Layout)]
pub struct BodyParams {
    pub kind: u32,
    pub map_geometry: bool,
    pub pose: [f64; 6],
    pub material: [f64; 3],
    /// `[linear, angular]`; none leaves Rapier's default.
    pub damping: [Option<f64>; 2],
    pub groups: u32,
}

impl<K: Copy> World<K> {
    pub fn new() -> Self {
        let mut parameters = IntegrationParameters {
            dt: DT,
            length_unit: 1.0,
            normalized_allowed_linear_error: 0.0001,
            normalized_prediction_distance: 0.6,
            max_ccd_substeps: 4,
            ..IntegrationParameters::default()
        };
        parameters.num_solver_iterations = SOLVER_ITERATIONS;
        parameters.num_internal_pgs_iterations = 2;
        Self {
            parameters,
            pipeline: PhysicsPipeline::new(),
            islands: IslandManager::new(),
            broad_phase: DefaultBroadPhase::default(),
            query_bvh: RefCell::new(QueryBvh::default()),
            narrow_phase: NarrowPhase::new(),
            bodies: RigidBodySet::new(),
            colliders: ColliderSet::new(),
            joints: ImpulseJointSet::new(),
            multibody: MultibodyJointSet::new(),
            soft: SoftBodySet::new(),
            ccd: CCDSolver::new(),
            events: Events::default(),
            contacts: ContactState::default(),
            geometry: None,
            slots: Vec::new(),
            free_slots: Vec::new(),
            floor: None,
            rest: std::collections::BTreeMap::new(),
            touched: std::collections::BTreeSet::new(),
            visited: Vec::new(),
            steps: 0,
            input: Vec::new(),
            output: Vec::new(),
        }
    }

    /// The body ID in a slot, or `None` once the slot is free.
    pub fn id(&self, slot: u32) -> Option<K> {
        self.slots
            .get(slot as usize)
            .copied()
            .flatten()
            .map(|entry| entry.id)
    }

    fn slot(&self, slot: u32) -> Slot<K> {
        self.slots[slot as usize].expect("a live physics slot")
    }

    fn body_mut(&mut self, slot: u32) -> &mut RigidBody {
        let handle = self.slot(slot).body;
        &mut self.bodies[handle]
    }

    /// Adds a body and its collider and returns its slot, or `None` if Rapier cannot build the
    /// convex hull. `a` is a circle's radius or a box's half width, `b` is a box's half height,
    /// and `vertices` holds a convex shape's `x, y` pairs.
    #[allow(clippy::too_many_arguments)]
    pub fn add_body(
        &mut self,
        id: K,
        params: &BodyParams,
        shape_kind: u32,
        a: f64,
        b: f64,
        vertices: &[f64],
        sleeping: bool,
    ) -> Option<u32> {
        let [x, y, angle, vx, vy, omega] = params.pose;
        let [mass, friction, restitution] = params.material;
        let mut collider = shape(shape_kind, a, b, vertices)?;
        let slot = self.free_slots.pop().unwrap_or(self.slots.len() as u32);
        let body = if params.map_geometry {
            *self
                .geometry
                .get_or_insert_with(|| self.bodies.insert(RigidBodyBuilder::fixed()))
        } else {
            let builder = if params.kind == KIND_STATIC {
                RigidBodyBuilder::fixed()
            } else {
                RigidBodyBuilder::dynamic().sleeping(sleeping)
            };
            let mut builder = builder
                .user_data(u128::from(slot))
                .translation(vector(x, y))
                .rotation(angle)
                .linvel(vector(vx, vy))
                .angvel(omega);
            if let Some(linear) = params.damping[0] {
                builder = builder.linear_damping(linear);
            }
            if let Some(angular) = params.damping[1] {
                builder = builder.angular_damping(angular);
            }
            if params.kind != KIND_STATIC {
                builder = builder.ccd_enabled(true);
            }
            if params.kind == KIND_ACTOR {
                builder = builder.lock_rotations();
            }
            self.bodies.insert(builder)
        };
        if params.kind == KIND_ACTOR && self.contacts.material.is_some() {
            collider = collider.active_hooks(ActiveHooks::MODIFY_SOLVER_CONTACTS);
        }
        if params.map_geometry {
            collider = collider.translation(vector(x, y)).rotation(angle);
        }
        let collider = collider
            .mass(mass)
            .friction(friction)
            .restitution(restitution)
            .active_events(ActiveEvents::COLLISION_EVENTS)
            .collision_groups(InteractionGroups::new(
                Group::from_bits_retain(params.groups >> 16),
                Group::from_bits_retain(params.groups & 0xffff),
                InteractionTestMode::And,
            ))
            .user_data(u128::from(slot));
        let collider_handle = self
            .colliders
            .insert_with_parent(collider, body, &mut self.bodies);
        self.query_bvh.get_mut().mark_upsert(collider_handle);
        let drag =
            (params.kind == KIND_PROP).then(|| params.damping.map(|value| value.unwrap_or(0.0)));
        let entry = Some(Slot {
            id,
            body,
            collider: collider_handle,
            map_geometry: params.map_geometry,
            drag,
            damping: params.damping.map(|value| value.unwrap_or(0.0)),
            limit: f64::INFINITY,
            tip: 0.0,
        });
        if !params.map_geometry && params.kind != KIND_STATIC {
            self.touched.insert(slot);
        }
        if slot as usize == self.slots.len() {
            self.slots.push(entry);
        } else {
            self.slots[slot as usize] = entry;
        }
        Some(slot)
    }

    /// Removes a body: a map-geometry collider alone, without waking anything, or a body with its
    /// collider and joints.
    pub fn remove_body(&mut self, slot: u32) {
        let entry = self.slot(slot);
        self.query_bvh.get_mut().mark_remove(entry.collider);
        if entry.map_geometry {
            self.colliders.remove(
                entry.collider,
                &mut self.islands,
                &mut self.bodies,
                &mut self.soft,
                false,
            );
        } else {
            self.bodies.remove(
                entry.body,
                &mut self.islands,
                &mut self.colliders,
                &mut self.joints,
                &mut self.multibody,
                &mut self.soft,
                true,
            );
        }
        self.slots[slot as usize] = None;
        self.free_slots.push(slot);
        self.rest.remove(&slot);
        self.touched.remove(&slot);
    }

    /// The speed cap a step holds the body to, and the radius at which its rotation counts against it.
    pub fn set_limits(&mut self, slot: u32, limit: f64, tip: f64) {
        let entry = self.slots[slot as usize]
            .as_mut()
            .expect("a live physics slot");
        (entry.limit, entry.tip) = (limit, tip);
    }

    /// Have the next step visit a moving body from its start.
    fn touch(&mut self, slot: u32) {
        if self.bodies[self.slot(slot).body].is_dynamic() {
            self.touched.insert(slot);
        }
    }

    pub fn wake(&mut self, slot: u32) {
        self.rest.remove(&slot);
        self.touch(slot);
        self.body_mut(slot).wake_up(true);
    }

    pub(crate) fn use_floor(&mut self, floor: Floor) {
        self.floor = Some(floor);
    }

    /// Floor drag over every awake or newly touched dynamic prop before the solve, in slot order. A sleeper was dragged where it lies
    /// as it fell asleep (`step`), and nothing moves it until it wakes, so its damping is already the floor's.
    pub fn apply_floor_drag(&mut self) {
        if self.floor.is_none() {
            return;
        }
        let mut awake: Vec<u32> = self
            .islands
            .active_bodies()
            .map(|handle| self.bodies[handle].user_data as u32)
            .chain(self.touched.iter().copied())
            .collect();
        awake.sort_unstable();
        awake.dedup();
        for slot in awake {
            self.drag(slot);
        }
    }

    /// Floor drag on one body at its current position. Changing damping leaves a sleeper asleep.
    fn drag(&mut self, slot: u32) {
        let Some(floor) = &self.floor else {
            return;
        };
        let Some(entry) = self.slots[slot as usize].as_mut() else {
            return;
        };
        let p = self.bodies[entry.body].translation();
        let (x, y) = (p.x * SCALE, p.y * SCALE);
        let Some(base) = entry.drag else {
            return;
        };
        let next = floor.damping(base, x, y);
        let body = &mut self.bodies[entry.body];
        if entry.damping[0] != next[0] {
            body.set_linear_damping(next[0]);
        }
        if entry.damping[1] != next[1] {
            body.set_angular_damping(next[1]);
        }
        entry.damping = next;
    }

    /// An explicit teleport: the pose, at rest, awake.
    pub fn set_pose(&mut self, slot: u32, x: f64, y: f64, angle: f64) {
        self.rest.remove(&slot);
        self.touch(slot);
        let collider = self.slot(slot).collider;
        let body = self.body_mut(slot);
        body.set_translation(vector(x, y), true);
        body.set_rotation(Rotation::new(angle), true);
        body.set_linvel(Vector::ZERO, true);
        body.set_angvel(0.0, true);
        self.propagate();
        self.query_bvh.get_mut().mark_upsert(collider);
    }

    /// `x, y, angle, vx, vy, omega, sleeping` in world units, in the output.
    pub fn pose(&mut self, slot: u32) -> &[f64] {
        let values = self.pose_words(slot);
        self.output.clear();
        self.output.extend_from_slice(&values);
        &self.output
    }

    /// `pose`'s words, read without the output buffer.
    pub fn pose_words(&self, slot: u32) -> [f64; 7] {
        let entry = self.slot(slot);
        let body = &self.bodies[entry.body];
        let sleeping = f64::from(u8::from(body.is_sleeping()));
        if entry.map_geometry {
            let collider = &self.colliders[entry.collider];
            let p = collider.translation();
            [
                p.x * SCALE,
                p.y * SCALE,
                collider.rotation().angle(),
                0.0,
                0.0,
                0.0,
                sleeping,
            ]
        } else {
            let (p, v) = (body.translation(), body.linvel());
            [
                p.x * SCALE,
                p.y * SCALE,
                body.rotation().angle(),
                v.x * SCALE,
                v.y * SCALE,
                body.angvel(),
                sleeping,
            ]
        }
    }

    /// The body's position and its external force accumulator, in world units.
    pub fn user_force(&mut self, slot: u32) -> &[f64] {
        let body = &self.bodies[self.slot(slot).body];
        let (p, f) = (body.translation(), body.user_force());
        let values = [p.x * SCALE, p.y * SCALE, f.x * SCALE, f.y * SCALE];
        self.output.clear();
        self.output.extend_from_slice(&values);
        &self.output
    }

    /// Moves colliders to their bodies' current poses, before shape queries.
    pub fn propagate(&mut self) {
        self.bodies
            .propagate_modified_body_positions_to_colliders(&mut self.colliders);
    }

    /// Whether the slot's collider meets a ball (`shape_kind` circle, radius `a`) or an axis-aligned
    /// box (half-extents `a`, `b`) centred at `(x, y)`, all in world units.
    pub fn intersects(&self, slot: u32, shape_kind: u32, a: f64, b: f64, x: f64, y: f64) -> bool {
        let collider = &self.colliders[self.slot(slot).collider];
        let at = Pose::from_translation(vector(x, y));
        let hit = if shape_kind == SHAPE_CIRCLE {
            query::intersection_test(
                collider.position(),
                collider.shape(),
                &at,
                &Ball::new(metres(a)),
            )
        } else {
            query::intersection_test(
                collider.position(),
                collider.shape(),
                &at,
                &Cuboid::new(vector(a, b)),
            )
        };
        hit.is_ok_and(|hit| hit.intersecting)
    }

    fn with_query<R>(&self, group_mask: u32, f: impl FnOnce(QueryPipeline<'_>) -> R) -> R {
        let mut query_bvh = self.query_bvh.borrow_mut();
        query_bvh.sync(&self.colliders);
        let filter = QueryFilter::from(InteractionGroups::new(
            Group::ALL,
            Group::from_bits_retain(group_mask),
            InteractionTestMode::And,
        ));
        let pipeline = QueryPipeline {
            dispatcher: self.narrow_phase.query_dispatcher(),
            bvh: &query_bvh.bvh,
            bodies: &self.bodies,
            colliders: &self.colliders,
            filter,
        };
        f(pipeline)
    }

    /// The slots of the dynamic bodies whose broad-phase boxes meet the box from `min` to `max`, in world units. These
    /// are candidates: the set may hold bodies that miss the box but never leaves out one that meets it. Callers run
    /// their own exact test and put the result in their own order.
    pub fn dynamic_slots_in_box(&self, min: [f64; 2], max: [f64; 2]) -> Vec<u32> {
        self.slots_in_box(min, max, QueryFilter::only_dynamic())
    }

    /// The slots of the fixed bodies' colliders whose broad-phase boxes meet the box from `min` to `max`: candidates,
    /// as `dynamic_slots_in_box` gives them. Map geometry's colliders share one fixed body, each with its own slot.
    pub fn fixed_slots_in_box(&self, min: [f64; 2], max: [f64; 2]) -> Vec<u32> {
        self.slots_in_box(min, max, QueryFilter::only_fixed())
    }

    fn slots_in_box(&self, min: [f64; 2], max: [f64; 2], filter: QueryFilter) -> Vec<u32> {
        let mut query_bvh = self.query_bvh.borrow_mut();
        query_bvh.sync(&self.colliders);
        let pipeline = QueryPipeline {
            dispatcher: self.narrow_phase.query_dispatcher(),
            bvh: &query_bvh.bvh,
            bodies: &self.bodies,
            colliders: &self.colliders,
            filter,
        };
        pipeline
            .intersect_aabb_conservative(Aabb::new(vector(min[0], min[1]), vector(max[0], max[1])))
            .map(|(_, collider)| collider.user_data as u32)
            .collect()
    }

    /// Fraction in `[0.0, 1.0]` along `from -> to` where a disk of `radius` (or a ray when `radius == 0.0`)
    /// first hits a collider matching `group_mask`, or `None` when clear. Coordinates and radius are in world units.
    pub fn cast_disk(
        &self,
        from: [f64; 2],
        to: [f64; 2],
        radius: f64,
        group_mask: u32,
    ) -> Option<f64> {
        let dx = to[0] - from[0];
        let dy = to[1] - from[1];
        if dx == 0.0 && dy == 0.0 {
            return self
                .intersects_disk(from, radius, group_mask)
                .then_some(0.0);
        }
        self.with_query(group_mask, |pipeline| {
            if radius <= 0.0 {
                let ray = Ray::new(vector(from[0], from[1]), vector(dx, dy));
                pipeline.cast_ray(&ray, 1.0, true).map(|(_, toi)| toi)
            } else {
                let pos = Pose::from_translation(vector(from[0], from[1]));
                let vel = vector(dx, dy);
                let ball = Ball::new(metres(radius));
                let options = ShapeCastOptions {
                    max_time_of_impact: 1.0,
                    target_distance: 0.0,
                    stop_at_penetration: true,
                    compute_impact_geometry_on_penetration: false,
                };
                pipeline
                    .cast_shape(&pos, vel, &ball, options)
                    .map(|(_, hit)| hit.time_of_impact)
            }
        })
    }

    /// Whether a disk of `radius` centred at `at` (or the point `at` when `radius <= 0.0`) intersects any
    /// collider matching `group_mask`, all in world units.
    pub fn intersects_disk(&self, at: [f64; 2], radius: f64, group_mask: u32) -> bool {
        self.with_query(group_mask, |pipeline| {
            if radius <= 0.0 {
                pipeline
                    .intersect_point(vector(at[0], at[1]))
                    .next()
                    .is_some()
            } else {
                let pos = Pose::from_translation(vector(at[0], at[1]));
                let ball = Ball::new(metres(radius));
                pipeline.intersect_shape(pos, &ball).next().is_some()
            }
        })
    }

    pub(crate) fn actor_contacts(&mut self, material: ActorContact) {
        self.contacts.material = Some(material);
    }

    pub(crate) fn wall_impacts(&mut self) -> Vec<(u32, f64)> {
        std::mem::take(self.contacts.wall.get_mut().expect("one thread"))
    }

    fn native_step(&mut self) {
        self.contacts.substep = self.contacts.substep.wrapping_add(1).max(1);
        // Fixed colliders stay put throughout the solve. Use the existing
        // scene index because Rapier is mutating its own broad phase here.
        let scene = self.query_bvh.get_mut();
        if self.contacts.material.is_some() {
            scene.sync(&self.colliders);
        }
        self.pipeline.step(
            Vector::ZERO,
            &self.parameters,
            &mut self.islands,
            &mut self.broad_phase,
            &mut self.narrow_phase,
            &mut self.bodies,
            &mut self.colliders,
            &mut self.joints,
            &mut self.multibody,
            &mut self.soft,
            &mut self.ccd,
            &ContactLaw {
                state: &self.contacts,
                bvh: &scene.bvh,
            },
            &self.events,
        );
    }

    #[cfg(test)]
    fn input(&mut self, len: usize) -> &mut [f64] {
        self.input.clear();
        self.input.resize(len, 0.0);
        &mut self.input
    }

    /// Rows filled by the tick solver.
    pub fn input_vec(&mut self) -> &mut Vec<f64> {
        &mut self.input
    }

    fn cap_speeds(&mut self, dynamics: &[f64]) -> Result<(), (u32, usize)> {
        for (index, entry) in dynamics.as_chunks::<DYNAMIC_STRIDE>().0.iter().enumerate() {
            let Slot { limit, tip, .. } = self.slot(entry[0] as u32);
            let body = self.body_mut(entry[0] as u32);
            let v = body.linvel();
            let (vx, vy) = (v.x, v.y);
            let speed = math::hypot(vx, vy) * SCALE;
            if !speed.is_finite() {
                return Err((STEP_NONFINITE_SPEED, index));
            }
            let omega = body.angvel();
            if !omega.is_finite() {
                return Err((STEP_NONFINITE_ANGULAR, index));
            }
            let angular_speed = omega.abs() * tip;
            if angular_speed > limit {
                body.set_angvel(omega * limit / angular_speed, true);
            }
            let budget = 0f64.max(limit - limit.min(angular_speed));
            if speed > budget {
                body.set_linvel(Vector::new(vx * budget / speed, vy * budget / speed), true);
            }
        }
        Ok(())
    }

    /// A body's anchor in world units and its velocity there.
    fn anchor(&self, slot: u32, lx: f64, ly: f64) -> Anchor {
        let body = &self.bodies[self.slot(slot).body];
        let angle = body.rotation().angle();
        let (c, s, p) = (math::cos(angle), math::sin(angle), body.translation());
        let x = p.x * SCALE + lx * c - ly * s;
        let y = p.y * SCALE + lx * s + ly * c;
        let v = body.velocity_at_point(vector(x, y));
        (x, y, v.x * SCALE, v.y * SCALE)
    }

    fn bounded_constraints(&mut self, constraints: &[f64], broken: &mut [bool]) {
        for (index, row) in constraints
            .as_chunks::<CONSTRAINT_STRIDE>()
            .0
            .iter()
            .enumerate()
        {
            if broken[index] {
                continue;
            }
            let a = row[0] as u32;
            let anchored = row[1] == -1.0;
            let b = if anchored { None } else { Some(row[1] as u32) };
            let pa = self.anchor(a, row[9], row[10]);
            let pb = if anchored {
                (row[11], row[12], 0.0, 0.0)
            } else {
                self.anchor(b.unwrap(), row[11], row[12])
            };
            let (fx, fy, distance, raw_force) = constraint_force(row, pa, pb);
            let anchor_breaks =
                anchored && row[2] == 1.0 && distance > row[3] && raw_force.max(0.0) > row[4];
            if (!row[8].is_nan() && distance > row[8]) || anchor_breaks {
                broken[index] = true;
                self.wake(a);
                if let Some(b) = b {
                    self.wake(b);
                }
                continue;
            }
            let (fx, fy) = (fx / SCALE, fy / SCALE);
            if fx == 0.0 && fy == 0.0 {
                continue;
            }
            let force = Vector::new(fx, fy);
            let at_a = vector(pa.0, pa.1);
            if anchored {
                self.body_mut(a).add_force_at_point(force, at_a, true);
            } else {
                let b = b.unwrap();
                let at_b = vector(pb.0, pb.1);
                self.body_mut(a).add_force_at_point(force, at_a, true);
                self.body_mut(b)
                    .add_force_at_point(Vector::new(-fx, -fy), at_b, true);
            }
        }
    }

    fn motors(&mut self, dynamics: &[f64]) {
        for entry in dynamics.as_chunks::<DYNAMIC_STRIDE>().0 {
            let body = self.body_mut(entry[0] as u32);
            body.reset_forces(false);
            if entry[1] != 0.0 {
                let (mx, my, accel) = (entry[2], entry[3], entry[4]);
                let v = body.linvel();
                let (vx, vy) = (v.x, v.y);
                let (dx, dy) = (mx - vx * SCALE, my - vy * SCALE);
                let magnitude = math::hypot(dx, dy);
                let fraction = if magnitude != 0.0 {
                    1f64.min(accel * DT / magnitude)
                } else {
                    0.0
                };
                body.set_linvel(
                    Vector::new(vx + dx * fraction / SCALE, vy + dy * fraction / SCALE),
                    true,
                );
            }
        }
    }

    /// One game tick: `SUBSTEPS` native steps with the input's motors, forces, impulses and
    /// bounded constraints. The input holds, in order: `dynamic_count` rows of `slot, has motor,
    /// motor x, motor y, accel`; `force_count` and `impulse_count` rows of `slot, x, y`;
    /// `constraint_count` rows of `slot a, slot b, rope, max distance, rest length, stiffness, damping,
    /// max force, break distance (NaN for none), anchor a x, y, anchor b x, y`.
    ///
    /// The step visits the input's rows, then every other body Rapier holds awake, in slot order, then any body woken
    /// during a substep, from that substep on. A sleeping body is left alone: Rapier skips it, its speed is zero and
    /// it keeps its pose, so visiting it would change nothing (#1469). A body that ends the step asleep keeps its pose
    /// in `rest`, which a later step's path for it starts from if something wakes it.
    ///
    /// Returns the output: the header, then for each visited body its slot, pose before the step and position before
    /// the first substep and after each one (`STEPPED_STRIDE`), then the events (`substep, slot a, slot b, started`),
    /// then the indices of the constraints that broke. A nonfinite speed stops the step.
    pub fn step(
        &mut self,
        dynamic_count: usize,
        force_count: usize,
        impulse_count: usize,
        constraint_count: usize,
    ) -> &[f64] {
        let input = std::mem::take(&mut self.input);
        let (dynamics, rest) = input.split_at(dynamic_count * DYNAMIC_STRIDE);
        let (forces, rest) = rest.split_at(force_count * PUSH_STRIDE);
        let (impulses, rest) = rest.split_at(impulse_count * PUSH_STRIDE);
        let constraints = &rest[..constraint_count * CONSTRAINT_STRIDE];
        let mut broken = vec![false; constraint_count];
        self.steps = self.steps.wrapping_add(1);
        self.visited.resize(self.slots.len(), 0);
        let mut rows: Vec<f64> = dynamics.to_vec();
        let mut visited: Vec<Visit> = Vec::new();
        for entry in dynamics.as_chunks::<DYNAMIC_STRIDE>().0 {
            self.visit(entry[0] as u32, None, &mut visited);
        }
        let mut awake: Vec<u32> = self
            .islands
            .active_bodies()
            .map(|handle| self.bodies[handle].user_data as u32)
            .chain(std::mem::take(&mut self.touched))
            .filter(|&slot| self.visited[slot as usize] != self.steps)
            .collect();
        awake.sort_unstable();
        awake.dedup();
        for slot in awake {
            self.visit(slot, None, &mut visited);
            rows.extend_from_slice(&[f64::from(slot), 0.0, 0.0, 0.0, 0.0]);
        }
        let mut events = Vec::new();
        let mut status = Ok(());
        for substep in 0..SUBSTEPS {
            self.motors(&rows);
            for entry in forces.as_chunks::<PUSH_STRIDE>().0 {
                self.body_mut(entry[0] as u32)
                    .add_force(vector(entry[1], entry[2]), true);
            }
            if substep == 0 {
                for entry in impulses.as_chunks::<PUSH_STRIDE>().0 {
                    self.body_mut(entry[0] as u32)
                        .apply_impulse(vector(entry[1], entry[2]), true);
                }
            }
            self.bounded_constraints(constraints, &mut broken);
            status = self.cap_speeds(&rows);
            if status.is_ok() {
                self.native_step();
                // A body this substep woke joins from here: it lay still until now, at its rest pose.
                let mut woken: Vec<u32> = self
                    .islands
                    .active_bodies()
                    .map(|handle| self.bodies[handle].user_data as u32)
                    .filter(|&slot| self.visited[slot as usize] != self.steps)
                    .collect();
                woken.sort_unstable();
                for slot in woken {
                    self.visit(slot, Some(substep), &mut visited);
                    rows.extend_from_slice(&[f64::from(slot), 0.0, 0.0, 0.0, 0.0]);
                }
                status = self.cap_speeds(&rows);
            }
            if status.is_err() {
                break;
            }
            for (first, second, started) in self.events.take() {
                let slot = |handle| self.colliders.get(handle).map(|c| c.user_data as u32);
                if let (Some(a), Some(b)) = (slot(first), slot(second)) {
                    events.extend_from_slice(&[
                        substep as f64,
                        f64::from(a),
                        f64::from(b),
                        f64::from(u8::from(started)),
                    ]);
                }
            }
            for (slot, _, path) in &mut visited {
                let p = self.bodies[self.slots[*slot as usize]
                    .expect("a live physics slot")
                    .body]
                    .translation();
                path[substep + 1] = [p.x * SCALE, p.y * SCALE];
            }
        }
        // A body left asleep keeps its pose, and its floor drag is set where it lies, as the next tick's drag would.
        for &(slot, ..) in &visited {
            if let Some(entry) = self.slots[slot as usize] {
                self.query_bvh.get_mut().mark_upsert(entry.collider);
            }
            let words = self.pose_words(slot);
            if words[6] != 0.0 {
                self.rest.insert(slot, words);
                self.drag(slot);
            } else {
                self.rest.remove(&slot);
            }
        }
        let mut output = std::mem::take(&mut self.output);
        output.clear();
        output.resize(HEADER, 0.0);
        if let Err((code, index)) = status {
            output[0] = f64::from(code);
            output[1] = index as f64;
        }
        output[4] = visited.len() as f64;
        for (slot, start, path) in &visited {
            output.push(f64::from(*slot));
            output.extend_from_slice(start);
            output.extend(path.iter().flatten());
        }
        output[2] = (events.len() / EVENT_STRIDE) as f64;
        output.extend_from_slice(&events);
        let broken: Vec<f64> = broken
            .iter()
            .enumerate()
            .filter(|(_, b)| **b)
            .map(|(i, _)| i as f64)
            .collect();
        output[3] = broken.len() as f64;
        output.extend_from_slice(&broken);
        self.input = input;
        self.output = output;
        &self.output
    }

    /// The last result `step`, `pose` or `debug_contacts` wrote.
    pub fn output(&self) -> &[f64] {
        &self.output
    }

    /// Visit a body this step: from the start, at its current pose, or, woken during a substep, from its rest pose,
    /// still until then. Each substep writes its position after that substep.
    fn visit(&mut self, slot: u32, woken_after: Option<usize>, visited: &mut Vec<Visit>) {
        self.visited[slot as usize] = self.steps;
        let start = match woken_after {
            None => self.pose_words(slot),
            Some(_) => self
                .rest
                .get(&slot)
                .copied()
                .expect("a body woken mid-step was left asleep at rest"),
        };
        visited.push((slot, start, [[start[0], start[1]]; SUBSTEPS + 1]));
    }

    /// Every touching pair's manifold points: `slot 1, slot 2, x, y, nx, ny, distance`, the normal
    /// pointing from the first collider to the second, in world units. `Bodies` maps slots to IDs.
    pub fn debug_contacts(&mut self) -> &[f64] {
        self.output.clear();
        for pair in self.narrow_phase.contact_pairs() {
            let (Some(first), Some(second)) = (
                self.colliders.get(pair.collider1),
                self.colliders.get(pair.collider2),
            ) else {
                continue;
            };
            let (a, b) = (first.user_data as u32, second.user_data as u32);
            for manifold in pair.manifolds() {
                let normal = manifold.data.normal;
                for point in &manifold.points {
                    let p = first.position() * point.local_p1;
                    self.output.extend_from_slice(&[
                        f64::from(a),
                        f64::from(b),
                        p.x * SCALE,
                        p.y * SCALE,
                        normal.x,
                        normal.y,
                        point.dist * SCALE,
                    ]);
                }
            }
        }
        &self.output
    }
}

#[cfg(test)]
mod body_cost_probe;

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    fn prop(world: &mut World, x: f64, vx: f64) -> u32 {
        let params = BodyParams {
            kind: 2,
            map_geometry: false,
            pose: [x, 0.0, 0.0, vx, 0.0, 0.0],
            material: [1.0, 0.5, 0.0],
            damping: [None; 2],
            groups: (0x0004 << 16) | 0x0007,
        };
        world
            .add_body((), &params, SHAPE_CIRCLE, 12.0, 0.0, &[], false)
            .expect("a ball")
    }

    /// One tick with `rows` as motorless rows; the visited bodies' rows of the output, by slot.
    fn tick_rows(world: &mut World, rows: &[u32]) -> BTreeMap<u32, Vec<f64>> {
        let input = world.input(rows.len() * DYNAMIC_STRIDE);
        for (i, &slot) in rows.iter().enumerate() {
            input[i * DYNAMIC_STRIDE..(i + 1) * DYNAMIC_STRIDE].copy_from_slice(&[
                f64::from(slot),
                0.0,
                0.0,
                0.0,
                0.0,
            ]);
        }
        let out = world.step(rows.len(), 0, 0, 0);
        assert_eq!(out[0], 0.0, "the step failed");
        out[HEADER..HEADER + out[4] as usize * STEPPED_STRIDE]
            .chunks(STEPPED_STRIDE)
            .map(|row| (row[0] as u32, row.to_vec()))
            .collect()
    }

    #[test]
    fn wall_impacts_use_the_speed_before_speculative_braking() {
        // At 600 units/s an actor travels 7.5 units per substep. An 8-unit
        // gap lets the final stabilization pass start braking before the
        // next substep, even though the actor has not quite reached the face.
        for (gap, hit) in [(7.0, true), (8.0, true), (8.25, true), (9.0, false)] {
            let mut world = World::new();
            world.actor_contacts(ActorContact {
                soft: 245.0,
                hard: 550.0,
                bounce: 0.48,
                safe: 340.0,
            });
            let runner = BodyParams {
                kind: KIND_ACTOR,
                map_geometry: false,
                pose: [0.0, 0.0, 0.0, 600.0, 0.0, 0.0],
                material: [1.0, 0.0, 0.0],
                damping: [None; 2],
                groups: (1 << 16) | 1,
            };
            let wall = BodyParams {
                kind: KIND_STATIC,
                map_geometry: true,
                pose: [12.0 + gap + 5.0, 0.0, 0.0, 0.0, 0.0, 0.0],
                ..runner
            };
            let slot = world
                .add_body((), &runner, SHAPE_CIRCLE, 12.0, 0.0, &[], false)
                .unwrap();
            world
                .add_body((), &wall, SHAPE_BOX, 5.0, 25.0, &[], false)
                .unwrap();
            world.native_step();
            let speed = world.pose_words(slot)[3];
            assert_eq!(speed < 599.0, hit, "gap {gap}, speed {speed}");
            let mut hits = world.wall_impacts();
            assert_eq!(!hits.is_empty(), hit, "gap {gap}, speed {speed}");
            world.native_step();
            hits.extend(world.wall_impacts());
            assert_eq!(hits, [(slot, 600.0)], "gap {gap}");

            // A tangential slide can keep the pair alive. A new launch counts once
            // even when the actor stays right against the same face afterwards.
            world.body_mut(slot).set_linvel(vector(0.0, 140.0), true);
            world.native_step();
            assert!(world.wall_impacts().is_empty());
            for _ in 0..SUBSTEPS {
                world.body_mut(slot).set_linvel(vector(600.0, 0.0), true);
                world.native_step();
            }
            assert_eq!(
                world.wall_impacts(),
                [(slot, 600.0)],
                "after slide, gap {gap}"
            );
        }
    }

    #[test]
    fn actor_rebound_uses_closing_speed_along_the_contact_normal() {
        fn collide(left: [f64; 2], right: [f64; 2]) -> ([f64; 2], [f64; 2]) {
            let mut world = World::new();
            world.actor_contacts(ActorContact {
                soft: 245.0,
                hard: 550.0,
                bounce: 0.48,
                safe: 340.0,
            });
            let mut actor = |x, [vx, vy]: [f64; 2]| {
                let params = BodyParams {
                    kind: KIND_ACTOR,
                    map_geometry: false,
                    pose: [x, 0.0, 0.0, vx, vy, 0.0],
                    material: [1.0, 0.0, 0.0],
                    damping: [None; 2],
                    groups: (1 << 16) | 1,
                };
                let id = world
                    .add_body((), &params, SHAPE_CIRCLE, 12.0, 0.0, &[], false)
                    .expect("actor");
                world.set_limits(id, 768.0, 0.0);
                id
            };
            let a = actor(0.0, left);
            let b = actor(24.0, right);
            tick_rows(&mut world, &[a, b]);
            assert!(world.wall_impacts().is_empty());
            let velocity = |id| {
                let pose = world.pose_words(id);
                [pose[3], pose[4]]
            };
            (velocity(a), velocity(b))
        }

        let (a, b) = collide([440.0, 0.0], [400.0, 0.0]);
        assert!(
            (a[0] - 420.0).abs() < 1.0 && (b[0] - a[0]).abs() < 1.0,
            "{a:?} {b:?}"
        );
        let (a, b) = collide([20.0, 500.0], [0.0, 0.0]);
        assert!(
            (a[1] - 500.0).abs() < 1.0 && (b[0] - a[0]).abs() < 1.0,
            "{a:?} {b:?}"
        );
        let (a, b) = collide([310.0, 0.0], [-310.0, 0.0]);
        assert!(a[0] < -100.0 && b[0] > 100.0, "{a:?} {b:?}");
    }

    #[test]
    fn a_sleeper_left_out_of_the_step_wakes_on_contact_as_it_would_inside_it() {
        // `inside` gives the resting ball a row every tick, as the step did before #1469; `outside` leaves it to the
        // engine, which visits it only once the moving ball's contact wakes it.
        let build = || {
            let mut world = World::new();
            let rest = prop(&mut world, 0.0, 0.0);
            let moving = prop(&mut world, -600.0, 100.0);
            world.set_limits(rest, 768.0, 0.0);
            world.set_limits(moving, 768.0, 0.0);
            (world, rest, moving)
        };
        let (mut inside, rest, moving) = build();
        let (mut outside, ..) = build();
        let (mut slept, mut woke) = (false, false);
        for tick in 0..200 {
            tick_rows(&mut inside, &[rest, moving]);
            let rows = tick_rows(&mut outside, &[]);
            for slot in [rest, moving] {
                assert_eq!(
                    inside.pose_words(slot).map(f64::to_bits),
                    outside.pose_words(slot).map(f64::to_bits),
                    "slot {slot} at tick {tick}"
                );
            }
            match rows.get(&rest) {
                None => slept = true,
                Some(row) if slept && !woke => {
                    woke = true;
                    // It starts asleep at its rest pose and stays there until the substep that wakes it. The path
                    // ends at its pose, which the comparison above holds to the inside world's.
                    let start = &row[1..8];
                    assert_eq!(start[6], 1.0, "the woken ball starts asleep");
                    let path: Vec<[f64; 2]> = row[8..].chunks(2).map(|p| [p[0], p[1]]).collect();
                    assert_eq!(path[0], [start[0], start[1]]);
                    assert_eq!(*path.last().unwrap(), {
                        let words = outside.pose_words(rest);
                        [words[0], words[1]]
                    });
                }
                Some(_) => {}
            }
        }
        assert!(
            slept && woke,
            "the ball slept ({slept}) and was woken ({woke})"
        );
        assert!(
            outside.pose_words(rest)[0] > 0.0,
            "the struck ball moved on"
        );
    }

    fn run() -> Vec<u64> {
        let mut world = World::new();
        let (a, b) = (
            prop(&mut world, -40.0, 400.0),
            prop(&mut world, 40.0, -400.0),
        );
        world.set_limits(a, 768.0, 0.0);
        world.set_limits(b, 768.0, 0.0);
        let mut all = Vec::new();
        for _ in 0..30 {
            let input = world.input(2 * DYNAMIC_STRIDE);
            for (i, slot) in [a, b].into_iter().enumerate() {
                input[i * DYNAMIC_STRIDE..(i + 1) * DYNAMIC_STRIDE].copy_from_slice(&[
                    f64::from(slot),
                    0.0,
                    0.0,
                    0.0,
                    0.0,
                ]);
            }
            all.extend(world.step(2, 0, 0, 0).iter().map(|v| v.to_bits()));
        }
        all
    }

    #[test]
    fn two_props_meet_report_contacts_and_repeat_exactly() {
        let first = run();
        assert!(first.iter().all(|v| f64::from_bits(*v).is_finite()));
        assert_eq!(first, run());
    }

    #[test]
    fn a_bounded_spring_pulls_and_a_slack_rope_does_not() {
        let at = |x| (x, 0.0, 0.0, 0.0);
        let spring = [0.0, 1.0, 0.0, 10.0, 10.0, 2000.0, 60.0, 500.0];
        assert_eq!(
            constraint_force(&spring, at(0.0), at(30.0)),
            (500.0, 0.0, 30.0, 40_000.0)
        );
        let rope = [0.0, 1.0, 1.0, 40.0, 0.0, 2000.0, 60.0, 500.0];
        assert_eq!(
            constraint_force(&rope, at(0.0), at(30.0)),
            (0.0, 0.0, 30.0, 0.0)
        );
    }

    #[test]
    fn an_anchored_rope_breaks_on_uncapped_tension() {
        let mut world = World::new();
        let a = prop(&mut world, 30.0, 0.0);
        let input = world.input(DYNAMIC_STRIDE + CONSTRAINT_STRIDE);
        input[..DYNAMIC_STRIDE].copy_from_slice(&[f64::from(a), 0.0, 0.0, 0.0, 0.0]);
        input[DYNAMIC_STRIDE..].copy_from_slice(&[
            f64::from(a),
            -1.0,
            1.0,
            10.0,
            500.0,
            100.0,
            0.0,
            1.0,
            f64::NAN,
            0.0,
            0.0,
            0.0,
            0.0,
        ]);

        let out = world.step(1, 0, 0, 1);
        let broken_start =
            HEADER + out[4] as usize * STEPPED_STRIDE + out[2] as usize * EVENT_STRIDE;
        assert_eq!(out[3], 1.0);
        assert_eq!(out[broken_start], 0.0);
    }

    #[test]
    fn an_impossible_hull_is_refused() {
        let mut world = World::new();
        let params = BodyParams {
            kind: 2,
            map_geometry: false,
            pose: [0.0; 6],
            material: [1.0, 0.5, 0.0],
            damping: [None; 2],
            groups: 0,
        };
        assert!(
            world
                .add_body(
                    (),
                    &params,
                    2,
                    0.0,
                    0.0,
                    &[0.0, 0.0, 1.0, 0.0, 2.0, 0.0],
                    false
                )
                .is_none()
        );
    }

    #[test]
    fn f64_world_preserves_sub_unit_offsets_at_max_extent() {
        let mut world = World::new();
        let x = 262_000.0 + 0.001;
        let y = 131_000.0 + 0.001;
        let slot = prop(&mut world, x, 0.0);
        world.set_pose(slot, x, y, 0.0);
        let pose = world.pose_words(slot);
        assert!(
            (pose[0] - x).abs() < 1e-10 && (pose[1] - y).abs() < 1e-10,
            "expected f64 round-trip near {x}, {y}, got {:?}",
            &pose[..2]
        );
    }

    #[test]
    fn chain_link_blocks_body_and_throwable_queries_but_passes_shots() {
        let mut world = World::new();
        let params = BodyParams {
            kind: KIND_STATIC,
            map_geometry: true,
            pose: [100.0, 0.0, 0.0, 0.0, 0.0, 0.0],
            material: [1.0, 0.0, 0.0],
            damping: [None; 2],
            groups: ((STATIC_GROUP | QUERY_CHAIN_LINK) << 16) | 0x000f,
        };
        world
            .add_body((), &params, SHAPE_BOX, 5.0, 20.0, &[], false)
            .unwrap();
        let cast = |mask| world.cast_disk([0.0, 0.0], [150.0, 0.0], 2.0, mask);
        assert!(cast(QUERY_ALL_STATICS).is_some());
        assert!(cast(QUERY_THROWABLE_STATICS).is_some());
        assert!(cast(QUERY_SHOT_STATICS).is_none());
    }

    #[test]
    fn scene_queries_filter_groups_and_stay_fresh_after_moves_steps_and_removal() {
        let mut world = World::new();
        let fence_params = BodyParams {
            kind: KIND_STATIC,
            map_geometry: true,
            pose: [100.0, 0.0, 0.0, 0.0, 0.0, 0.0],
            material: [1.0, 0.0, 0.0],
            damping: [None; 2],
            groups: ((STATIC_GROUP | QUERY_SEE_THROUGH) << 16) | 0x000f,
        };
        world
            .add_body((), &fence_params, SHAPE_BOX, 5.0, 20.0, &[], false)
            .unwrap();
        let prop_params = BodyParams {
            kind: KIND_PROP,
            map_geometry: false,
            pose: [200.0, 0.0, 0.0, 0.0, 0.0, 0.0],
            material: [1.0, 0.0, 0.0],
            damping: [Some(0.0); 2],
            groups: ((PROP_GROUP | QUERY_SOLID_PROP) << 16) | 0x0007,
        };
        let crate_slot = world
            .add_body((), &prop_params, SHAPE_BOX, 10.0, 10.0, &[], false)
            .unwrap();

        // Prime the query BVH so later changes exercise incremental updates.
        assert!(
            world
                .cast_disk([0.0, 0.0], [150.0, 0.0], 2.0, QUERY_SHOT_STATICS)
                .is_none()
        );
        assert!(
            world
                .cast_disk([0.0, 0.0], [150.0, 0.0], 2.0, QUERY_ALL_STATICS)
                .is_some()
        );
        assert!(world.intersects_disk([200.0, 0.0], 2.0, QUERY_SOLID_PROP));

        // Teleporting a prop updates query BVH immediately without a step.
        world.set_pose(crate_slot, 300.0, 0.0, 0.0);
        assert!(!world.intersects_disk([200.0, 0.0], 2.0, QUERY_SOLID_PROP));
        assert!(world.intersects_disk([300.0, 0.0], 2.0, QUERY_SOLID_PROP));

        // Stepping moves dynamic body via motors, and queries see its post-step pose.
        let input = world.input_vec();
        input.clear();
        input.extend_from_slice(&[f64::from(crate_slot), 1.0, 2000.0, 0.0, 100_000.0]);
        world.step(1, 0, 0, 0);
        let moved = world.pose_words(crate_slot);
        assert!(moved[0] > 350.0, "moved={:?}", moved);
        assert!(!world.intersects_disk([300.0, 0.0], 2.0, QUERY_SOLID_PROP));
        assert!(world.intersects_disk([moved[0], moved[1]], 2.0, QUERY_SOLID_PROP));

        world.remove_body(crate_slot);
        assert!(!world.intersects_disk([moved[0], moved[1]], 2.0, QUERY_SOLID_PROP));
    }
}
