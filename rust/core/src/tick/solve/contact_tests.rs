use super::*;
use crate::math::hypot;
use crate::tick::state::ActorKind;

const CONTESTANT: f64 = 11.2875;
const GLADIATOR: f64 = 16.25;

type Trace = Vec<BTreeMap<BodyId, Path>>;

fn actor(seat: u32, x: f64, y: f64, radius: f64) -> (BodyId, BodySpec) {
    (
        BodyId::Actor(ActorId {
            kind: ActorKind::Contestant,
            seat,
        }),
        BodySpec {
            params: BodyParams {
                kind: KIND_ACTOR,
                map_geometry: false,
                pose: [x, y, 0.0, 0.0, 0.0, 0.0],
                material: [1.0, 0.0, 0.0],
                damping: [None, None],
                groups: 0x0002_0007,
            },
            shape: physics::SHAPE_CIRCLE,
            dimensions: [radius, 0.0],
            vertices: Vec::new(),
            speed_limit: 0.8 * radius.min(12.0) / 0.0125,
            tip_radius: 0.0,
        },
    )
}

fn wall(id: u32, x: f64, y: f64, hx: f64, hy: f64) -> (BodyId, BodySpec) {
    (
        BodyId::Geometry(id),
        BodySpec {
            params: BodyParams {
                kind: KIND_STATIC,
                map_geometry: false,
                pose: [x, y, 0.0, 0.0, 0.0, 0.0],
                material: [1.0, 0.0, 0.0],
                damping: [None, None],
                groups: 0x0001_000f,
            },
            shape: physics::SHAPE_BOX,
            dimensions: [hx, hy],
            vertices: Vec::new(),
            speed_limit: 0.8 * hx.min(hy).min(12.0) / 0.0125,
            tip_radius: hypot(hx, hy),
        },
    )
}

fn simulate(
    mut specs: Vec<(BodyId, BodySpec)>,
    drives: &[(BodyId, f64, f64)],
    ticks: usize,
    gate: bool,
) -> Trace {
    // The old mutation queue committed in stable ID order, independently of insertion order.
    specs.sort_by_key(|(id, _)| *id);
    let actors: Vec<_> = specs
        .iter()
        .filter(|(_, s)| s.params.kind == KIND_ACTOR)
        .cloned()
        .collect();
    let walls: Vec<_> = specs
        .iter()
        .filter(|(_, s)| s.params.kind == KIND_STATIC)
        .cloned()
        .collect();
    let mut bodies = Bodies::default();
    for (id, spec) in specs {
        bodies.insert(id, spec);
    }
    let motors = drives
        .iter()
        .map(|&(id, x, y)| {
            (
                id,
                Motor {
                    velocity: [x, y],
                    acceleration: 3600.0,
                },
            )
        })
        .collect();
    let mut trace = Vec::new();
    for tick in 0..ticks {
        let solved = bodies.step(&motors, &BTreeMap::new(), &BTreeMap::new());
        let paths: BTreeMap<_, _> = actors
            .iter()
            .map(|(id, _)| (*id, *solved.path(*id).unwrap()))
            .collect();
        for (i, (id, spec)) in actors.iter().enumerate() {
            for substep in 0..=SUBSTEPS {
                let p = paths[id][substep];
                assert!(
                    p[0].is_finite() && p[1].is_finite(),
                    "{id:?} finite at tick {tick} substep {substep}"
                );
                if !gate {
                    continue;
                }
                for (other, other_spec) in &actors[i + 1..] {
                    let q = paths[other][substep];
                    let penetration = spec.dimensions[0] + other_spec.dimensions[0]
                        - hypot(p[0] - q[0], p[1] - q[1]);
                    assert!(
                        penetration <= 0.501,
                        "{id:?}/{other:?} penetration {penetration} at tick {tick} substep {substep}"
                    );
                }
                for (wall_id, wall) in &walls {
                    let dx = ((p[0] - wall.params.pose[0]).abs() - wall.dimensions[0]).max(0.0);
                    let dy = ((p[1] - wall.params.pose[1]).abs() - wall.dimensions[1]).max(0.0);
                    assert!(
                        hypot(dx, dy) >= spec.dimensions[0] - 0.501,
                        "{id:?} crosses {wall_id:?} at tick {tick} substep {substep}"
                    );
                }
            }
        }
        trace.push(paths);
    }
    trace
}

fn closest(trace: &Trace, a: BodyId, b: BodyId) -> f64 {
    trace
        .iter()
        .flat_map(|paths| paths[&a].iter().zip(paths[&b].iter()))
        .map(|(p, q)| hypot(p[0] - q[0], p[1] - q[1]))
        .fold(f64::INFINITY, f64::min)
}

fn end(trace: &Trace, id: BodyId) -> Point {
    trace.last().unwrap()[&id][SUBSTEPS]
}

#[test]
fn head_on_and_glancing_actors_contact_and_slide() {
    let left = actor(0, -45.0, 0.0, CONTESTANT);
    let right = actor(1, 45.0, 0.0, CONTESTANT);
    let (a, b) = (left.0, right.0);
    let trace = simulate(
        vec![left, right],
        &[(a, 180.0, 0.0), (b, -180.0, 0.0)],
        18,
        true,
    );
    assert!(closest(&trace, a, b) < 2.0 * CONTESTANT + 0.8);
    assert!(end(&trace, a)[0] < end(&trace, b)[0]);
    let moving = actor(1, -35.0, 15.0, CONTESTANT);
    let blocker = actor(0, 0.0, 0.0, CONTESTANT);
    let (a, b) = (moving.0, blocker.0);
    let trace = simulate(
        vec![moving, blocker],
        &[(a, 180.0, 0.0), (b, 0.0, 0.0)],
        14,
        true,
    );
    assert!(closest(&trace, a, b) < 2.0 * CONTESTANT + 0.8);
    assert!(end(&trace, a)[1] > 15.0);
}

#[test]
fn mixed_radii_use_sum_of_footprints() {
    let contestant = actor(0, -45.0, 0.0, CONTESTANT);
    let gladiator = actor(1, 45.0, 0.0, GLADIATOR);
    let (a, b) = (contestant.0, gladiator.0);
    let trace = simulate(
        vec![contestant, gladiator],
        &[(a, 180.0, 0.0), (b, -160.0, 0.0)],
        18,
        true,
    );
    assert!(closest(&trace, a, b) < CONTESTANT + GLADIATOR + 0.8);
    assert!(end(&trace, a)[0] < end(&trace, b)[0]);
}

#[test]
fn coincident_centres_have_stable_id_outcomes() {
    let specs = vec![
        actor(0, 0.0, 0.0, CONTESTANT),
        actor(1, 0.0, 0.0, CONTESTANT),
        actor(2, 0.0, 0.0, CONTESTANT),
    ];
    let drives: Vec<_> = specs.iter().map(|(id, _)| (*id, 0.0, 0.0)).collect();
    let mut reversed = specs.clone();
    reversed.reverse();
    // Initial overlap is intentional, so only finiteness and stable ordering are checked.
    assert_eq!(
        simulate(specs, &drives, 12, false),
        simulate(reversed, &drives, 12, false)
    );
}

#[test]
fn corner_crowd_and_doorway_queue_stay_outside_walls() {
    let actors = vec![
        actor(0, -40.0, 30.0, CONTESTANT),
        actor(1, -64.0, 30.0, CONTESTANT),
        actor(2, -88.0, 30.0, CONTESTANT),
    ];
    let drives: Vec<_> = actors.iter().map(|(id, _)| (*id, 180.0, 180.0)).collect();
    let mut specs = vec![
        wall(0, 0.0, 0.0, 3.0, 80.0),
        wall(1, -40.0, 80.0, 43.0, 3.0),
    ];
    specs.extend(actors);
    let trace = simulate(specs, &drives, 24, true);
    for paths in trace {
        for path in paths.values() {
            for p in path {
                assert!(p[0] < -3.0 && p[1] < 77.0, "crowd crossed a wall");
            }
        }
    }
    let blocker = actor(0, 25.0, 0.0, CONTESTANT);
    let first = actor(1, -25.0, 0.0, CONTESTANT);
    let second = actor(2, -49.0, 0.0, CONTESTANT);
    let third = actor(3, -73.0, 0.0, CONTESTANT);
    let (a, b, c, d) = (blocker.0, first.0, second.0, third.0);
    let trace = simulate(
        vec![
            wall(0, 0.0, -65.0, 3.0, 50.0),
            wall(1, 0.0, 65.0, 3.0, 50.0),
            blocker,
            first,
            second,
            third,
        ],
        &[
            (a, 0.0, 0.0),
            (b, 180.0, 0.0),
            (c, 180.0, 0.0),
            (d, 180.0, 0.0),
        ],
        30,
        true,
    );
    assert!(end(&trace, b)[0] < end(&trace, a)[0]);
    assert!(end(&trace, c)[0] < end(&trace, b)[0]);
    assert!(end(&trace, d)[0] < end(&trace, c)[0]);
}

#[test]
fn dropped_loot_passes_dynamic_bodies_and_stops_at_wall() {
    use crate::sight::GateSet;
    use crate::tick::placement::{DropPlan, DropTuning};
    use crate::tick::state::{ItemId, State};
    use crate::tick::{ClaimView, Commit};

    let owner = actor(0, 0.0, 0.0, CONTESTANT);
    let BodyId::Actor(owner_id) = owner.0 else {
        unreachable!()
    };
    let mut placement_bodies = Bodies::default();
    placement_bodies.insert(owner.0, owner.1);
    let solved = placement_bodies.step(&BTreeMap::new(), &BTreeMap::new(), &BTreeMap::new());
    let gates = GateSet::new(&[], &[0], &[], &[0, 0, 0, 0, 0]);
    let view = ClaimView {
        tick: 0,
        seed: 0,
        solved: super::AfterSolve::new(&solved, &placement_bodies),
        bounds: None,
        sight_gates: &gates,
        bodies: &placement_bodies,
    };
    let state = State::default();
    let reserved = BTreeMap::new();
    let commit = Commit::default();
    let mut loot = DropTuning::default()
        .plan(DropPlan {
            state: &state,
            view,
            reserved: &reserved,
            commit: &commit,
            replacing: None,
            owner: owner_id,
            ordinal: 0,
            copies: 1,
            mandatory: false,
        })
        .unwrap()
        .remove(0)
        .body
        .unwrap();
    assert_eq!(loot.params.groups, (LOOT_GROUP << 16) | 1);
    loot.params.pose = [0.0, 0.0, 0.0, 180.0, 0.0, 0.0];
    loot.params.damping = [None, None];
    let mut other_loot = loot.clone();
    other_loot.params.pose = [60.0, 0.0, 0.0, 0.0, 0.0, 0.0];
    let mut prop = other_loot.clone();
    prop.params.pose[0] = 40.0;
    prop.params.groups = 0x0004_0007;
    let moving = BodyId::Item(ItemId(0));
    let barrier = wall(0, 100.0, 0.0, 3.0, 30.0);
    let barrier_id = barrier.0;
    let mut bodies = Bodies::default();
    for (id, spec) in [
        (moving, loot),
        actor(1, 20.0, 0.0, CONTESTANT),
        (BodyId::Prop(0), prop),
        (BodyId::Item(ItemId(1)), other_loot),
        barrier,
    ] {
        bodies.insert(id, spec);
    }
    let mut reached_wall = false;
    for _ in 0..50 {
        let solved = bodies.step(&BTreeMap::new(), &BTreeMap::new(), &BTreeMap::new());
        // A step leaves the loot out once it sleeps against the wall.
        for &[x, _] in solved.path(moving).into_iter().flatten() {
            assert!(x <= 97.1, "loot crossed the wall at {x}");
        }
        for contact in &solved.contacts {
            if contact.a == moving || contact.b == moving {
                assert!(contact.a == barrier_id || contact.b == barrier_id);
                reached_wall |= contact.kind == ContactKind::Started;
            }
        }
    }
    assert!(reached_wall, "loot failed to reach the wall");
    // Asleep against the wall, the loot is out of the step's rows, and the stages read it where it lies.
    let solved = bodies.step(&BTreeMap::new(), &BTreeMap::new(), &BTreeMap::new());
    assert!(
        solved.path(moving).is_none(),
        "the resting loot was visited"
    );
    let [x, _] = AfterSolve::new(&solved, &bodies)
        .position(moving)
        .expect("the resting loot's position");
    assert!(x > 60.0 && x <= 97.1, "the resting loot lies at {x}");
}

/// A solid crate at `x`, moving along x at `vx` with no damping or friction.
fn solid_crate(id: u32, x: f64, vx: f64) -> (BodyId, BodySpec) {
    (
        BodyId::Prop(id),
        BodySpec {
            params: BodyParams {
                kind: KIND_PROP,
                map_geometry: false,
                pose: [x, 0.0, 0.0, vx, 0.0, 0.0],
                material: [2.0, 0.0, 0.0],
                damping: [None, None],
                groups: 0x0004_0007,
            },
            shape: physics::SHAPE_BOX,
            dimensions: [24.0, 12.0],
            vertices: Vec::new(),
            speed_limit: 768.0,
            tip_radius: 0.0,
        },
    )
}

#[test]
fn a_moving_crate_redraws_its_own_shape_in_place_beside_sleepers() {
    // Review 1234: a redraw must not copy every sleeping crate's shape. With no snapshot held, the shared list is
    // written in place, and only the moving crate's entry changes.
    let mut bodies = Bodies::default();
    for (id, spec) in [
        solid_crate(0, 0.0, 0.0),
        solid_crate(1, 200.0, 0.0),
        solid_crate(2, -4000.0, 120.0),
    ] {
        bodies.insert(id, spec);
    }
    let none = BTreeMap::new();
    for _ in 0..120 {
        bodies.step(&BTreeMap::new(), &none, &BTreeMap::new());
    }
    assert!(
        bodies.pose(BodyId::Prop(0)).unwrap().sleeping,
        "the resting crate sleeps"
    );
    assert!(
        !bodies.pose(BodyId::Prop(2)).unwrap().sleeping,
        "the moving crate is awake"
    );
    let (list, before) = (
        Arc::as_ptr(&bodies.prop_shapes),
        bodies.prop_shapes.to_vec(),
    );
    let solved = bodies.step(&BTreeMap::new(), &none, &BTreeMap::new());
    drop(solved);
    assert_eq!(
        Arc::as_ptr(&bodies.prop_shapes),
        list,
        "the shape list was copied"
    );
    assert_eq!(
        bodies.prop_shapes[..2],
        before[..2],
        "a sleeper's shape changed"
    );
    assert_ne!(
        bodies.prop_shapes[2], before[2],
        "the moving crate's shape stayed"
    );
}

/// A box body of the given kind, for the fixed-body cases below (review 1563).
fn block(kind: u32, x: f64, half: f64) -> BodySpec {
    let (_, mut spec) = wall(0, x, 0.0, half, half);
    spec.params.kind = kind;
    spec.params.groups = 0x0004_0007;
    spec
}

#[test]
fn lab_spring_from_a_fixed_prop_drives_the_moving_end() {
    let mut bodies = Bodies::default();
    bodies.insert(BodyId::Prop(0), block(KIND_STATIC, 0.0, 5.0));
    bodies.insert(BodyId::Prop(1), block(KIND_PROP, 80.0, 5.0));
    assert!(bodies.lab_spring(0, 1, [40.0, 50.0, 5.0, 1e6]));
    let start = bodies.position(BodyId::Prop(1)).unwrap()[0];
    for _ in 0..20 {
        bodies.step(&BTreeMap::new(), &BTreeMap::new(), &BTreeMap::new());
    }
    let end = bodies.position(BodyId::Prop(1)).unwrap()[0];
    assert!(end < start, "the spring left the moving prop at {end}");
}

#[test]
fn fixed_container_still_occupies_a_box() {
    use crate::tick::state::ContainerId;

    let mut bodies = Bodies::default();
    bodies.insert(
        BodyId::Container(ContainerId(0)),
        block(KIND_STATIC, 50.0, 8.0),
    );
    assert!(bodies.floor_bodies_overlap_box([45.0, -4.0, 10.0, 8.0]));
    assert!(!bodies.floor_bodies_overlap_box([100.0, -4.0, 10.0, 8.0]));
}

#[test]
fn unrecorded_setup_item_collides_but_is_not_placement_loot() {
    use crate::tick::Scenario;
    use crate::tick::state::ItemId;

    let (_, mut orphan) = actor(1, 200.0, 0.0, 4.0);
    orphan.params.kind = KIND_PROP;
    orphan.params.groups = (LOOT_GROUP << 16) | 1;
    let mut scenario = Scenario::default();
    scenario.body(BodyId::Item(ItemId(7)), orphan);
    let mut game = scenario.start(0, 10);
    // It stays in the solve, but the placement totals leave it out, as the scan they stand for does (review 1565).
    assert!(game.bodies.slot(BodyId::Item(ItemId(7))).is_some());
    assert_eq!(game.bodies.moving_counts(), (0, 0));
    assert!(game.bodies.remove(BodyId::Item(ItemId(7))));
    assert!(game.bodies.unrecorded_items.is_empty());
}

#[test]
fn item_body_without_a_record_is_not_placement_loot() {
    use crate::sight::GateSet;
    use crate::tick::placement::{DropPlan, DropTuning};
    use crate::tick::state::{ItemId, State};
    use crate::tick::{ClaimView, Commit};

    let owner = actor(0, 0.0, 0.0, CONTESTANT);
    let BodyId::Actor(owner_id) = owner.0 else {
        unreachable!()
    };
    let (_, mut orphan) = actor(1, 200.0, 0.0, 4.0);
    orphan.params.kind = KIND_PROP;
    orphan.params.groups = (LOOT_GROUP << 16) | 1;
    let mut bodies = Bodies::default();
    bodies.insert(owner.0, owner.1);
    bodies.insert_unrecorded_item(ItemId(7), orphan);
    let solved = bodies.step(&BTreeMap::new(), &BTreeMap::new(), &BTreeMap::new());
    let gates = GateSet::new(&[], &[0], &[], &[0, 0, 0, 0, 0]);
    let view = ClaimView {
        tick: 0,
        seed: 0,
        solved: super::AfterSolve::new(&solved, &bodies),
        bounds: None,
        sight_gates: &gates,
        bodies: &bodies,
    };
    // Debug builds check the field's counts against a scan of every body, which skips the unrecorded item.
    let state = State::default();
    let planned = DropTuning::default().plan(DropPlan {
        state: &state,
        view,
        reserved: &BTreeMap::new(),
        commit: &Commit::default(),
        replacing: None,
        owner: owner_id,
        ordinal: 0,
        copies: 1,
        mandatory: false,
    });
    assert_eq!(planned.map(|drops| drops.len()), Some(1));
}
