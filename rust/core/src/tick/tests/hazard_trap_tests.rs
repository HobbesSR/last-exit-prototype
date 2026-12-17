use super::*;

const TRAP: TrapId = TrapId(1);

fn add_actor(scenario: &mut Scenario, id: ActorId, position: Point, hp: f64) {
    let mut record = actor(Presence::Active);
    record.vitals.health.current = hp;
    scenario.state.actors.insert(id, record);
    let mut spec = body(position[0]);
    spec.params.pose[1] = position[1];
    scenario.body(BodyId::Actor(id), spec);
}

fn flame(offset: Tick) -> Trap {
    Trap {
        position: [0.0, 0.0],
        heading: 0.0,
        ready_at: 0,
        kind: TrapKind::Flame {
            offset,
            warning: false,
            firing: false,
        },
    }
}

fn hit(tick: &CompletedTick, target: ActorId) -> bool {
    tick.changes.events.iter().any(|event| {
        event.fact
            == Fact::Hit {
                source: Entity::Trap(TRAP),
                target,
            }
    })
}

#[test]
fn flame_warns_then_fires_but_only_damages_on_interval() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, [100.0, 0.0], 90.0);
    scenario.state.traps.insert(TRAP, flame(118));
    let mut game = scenario.start(1, 20);
    let rules = Combat::default();
    let first = game.step(&rules).unwrap();
    assert!(!hit(&first, A));
    assert!(matches!(
        game.state().traps[&TRAP].kind,
        TrapKind::Flame {
            warning: true,
            firing: false,
            ..
        }
    ));
    let second = game.step(&rules).unwrap();
    assert!(!hit(&second, A));
    assert!(matches!(
        game.state().traps[&TRAP].kind,
        TrapKind::Flame {
            warning: false,
            firing: true,
            ..
        }
    ));
    assert!(!hit(&game.step(&rules).unwrap(), A));
    assert!(!hit(&game.step(&rules).unwrap(), A));
    assert!(hit(&game.step(&rules).unwrap(), A));
    assert_eq!(game.state().actors[&A].vitals.health.current, 84.0);
}

#[test]
fn flame_cone_and_range_exclude_their_boundaries() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, [80.0, 60.0], 90.0);
    add_actor(&mut scenario, B, [162.0, 118.0], 90.0);
    add_actor(&mut scenario, C, [240.0, 0.0], 90.0);
    scenario.state.traps.insert(TRAP, flame(120));
    let mut game = scenario.start(2, 20);
    for _ in 0..4 {
        game.step(&Combat::default()).unwrap();
    }
    let tick = game.step(&Combat::default()).unwrap();
    assert!(
        !hit(&tick, A),
        "a target exactly on the cone boundary is excluded"
    );
    assert!(hit(&tick, B));
    assert!(!hit(&tick, C), "a target exactly at range is excluded");
}

#[test]
fn spider_steps_into_range_and_lethal_grapple_uses_solved_victim_pose() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, [154.0, 0.0], 10.0);
    scenario.state.traps.insert(
        TRAP,
        Trap {
            position: [0.0, 0.0],
            heading: 0.0,
            ready_at: 0,
            kind: TrapKind::Spider {
                home: [0.0, 0.0],
                target: None,
            },
        },
    );
    let mut game = scenario.start(3, 20);
    let tick = game.step(&Combat::default()).unwrap();
    let solved = tick.solved.position(BodyId::Actor(A)).unwrap();
    assert_eq!(game.state().traps[&TRAP].position, [5.0, 0.0]);
    assert!(hit(&tick, A));
    assert!(
        tick.changes
            .events
            .iter()
            .any(|event| matches!(event.fact, Fact::Eliminated { actor: A }))
    );
    assert!(tick.changes.events.iter().any(|event| match event.fact {
        Fact::SpiderGrappled {
            trap: TRAP,
            target: A,
            at,
        } => at.position() == solved,
        _ => false,
    }));
    assert_eq!(
        game.state().actors[&A].statuses[&Status::Stun],
        Window {
            active_from: 2,
            expires_at: 32
        }
    );
}

#[test]
fn spider_retains_a_target_beyond_acquisition_range_and_steps_only_into_clear_space() {
    for blocked in [false, true] {
        let mut scenario = Scenario::default();
        add_actor(&mut scenario, A, [300.0, 0.0], 90.0);
        add_actor(&mut scenario, C, [-80.0, 0.0], 90.0);
        if blocked {
            scenario.static_box(0, [19.0, -30.0, 2.0, 60.0], false);
        }
        scenario.state.traps.insert(
            TRAP,
            Trap {
                position: [0.0, 0.0],
                heading: 0.0,
                ready_at: 0,
                kind: TrapKind::Spider {
                    home: [0.0, 0.0],
                    target: Some(A),
                },
            },
        );
        let mut game = scenario.start(4, 20);
        let tick = game.step(&Combat::default()).unwrap();
        assert!(!hit(&tick, A));
        assert!(!hit(&tick, C));
        let trap = &game.state().traps[&TRAP];
        assert_eq!(trap.position, [if blocked { 0.0 } else { 5.0 }, 0.0]);
        assert!(matches!(
            trap.kind,
            TrapKind::Spider {
                target: Some(A),
                ..
            }
        ));
    }
}

#[test]
fn spider_sees_gate_toggles_and_ignores_solid_props() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, [300.0, 0.0], 90.0);
    add_actor(&mut scenario, C, [-30.0, 0.0], 90.0);
    let gate = GateId(0);
    scenario.state.gates.insert(
        gate,
        Gate {
            building: None,
            position: [20.0, 0.0],
            open: false,
            door: true,
            ..Gate::default()
        },
    );
    scenario.gate_box_body(gate, [19.0, -30.0, 2.0, 60.0]);
    let mut prop = body(20.0);
    prop.params.kind = crate::physics::KIND_PROP;
    prop.params.groups = (crate::physics::PROP_GROUP << 16) | 0x0007;
    scenario.body(BodyId::Prop(0), prop);
    scenario.state.traps.insert(
        TRAP,
        Trap {
            position: [0.0, 0.0],
            heading: 0.0,
            ready_at: 0,
            kind: TrapKind::Spider {
                home: [0.0, 0.0],
                target: Some(A),
            },
        },
    );
    let mut game = scenario.start(4, 20);
    game.step(&Combat::default()).unwrap();
    assert_eq!(
        game.state().traps[&TRAP].position,
        [0.0, 0.0],
        "closed gate blocks spider"
    );

    submit(
        &mut game,
        C,
        2,
        1,
        Input {
            interact: true,
            target: Some(Target::Gate(gate)),
            ..Input::default()
        },
    );
    let tick2 = game.step(&Combat::default()).unwrap();
    assert!(game.state().gates[&gate].open);
    // C opened the gate in T2's claims (after T2's resolve step); T3 spider advances past prop.
    assert_eq!(tick2.tick, 2);
    game.step(&Combat::default()).unwrap();
    assert_eq!(
        game.state().traps[&TRAP].position,
        [5.0, 0.0],
        "spider advances past opened gate and ignores solid prop"
    );
}

#[test]
fn an_edge_trap_range_adds_only_the_targets_radius() {
    // The flame's range is 240; its origin is a point, so only the contestant's 12 is added.
    let hit_at = |reaches: Reaches, x: f64| {
        let mut scenario = Scenario::default();
        scenario.reaches(reaches);
        add_actor(&mut scenario, A, [x, 0.0], 90.0);
        scenario.state.traps.insert(TRAP, flame(120));
        let mut game = scenario.start(2, 20);
        for _ in 0..4 {
            game.step(&Combat::default()).unwrap();
        }
        hit(&game.step(&Combat::default()).unwrap(), A)
    };
    let edge = Reaches {
        basis: Basis::Edge,
        ..Reaches::default()
    };
    assert!(!hit_at(Reaches::default(), 245.0), "centre: 245 > 240");
    assert!(hit_at(edge, 245.0), "edge: 245 < 240 + 12");
    assert!(!hit_at(edge, 252.0), "the limit is exclusive, as it was");
}
