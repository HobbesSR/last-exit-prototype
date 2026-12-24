use super::*;
use crate::physics::{KIND_PROP, KIND_STATIC};

fn skill() -> Input {
    Input {
        skill: true,
        ..Input::default()
    }
}

/// A contestant holding a grappling hook, with a wall centred at `x`.
fn holding_grapple(x: f64) -> Scenario {
    let mut scenario = Scenario::default();
    let mut owner = actor(Presence::Active);
    let id = ItemId(40);
    owner.inventory.slots[inventory::TOOL_SLOT] = Some(CarriedItem {
        id,
        lineage: id,
        equipment: Equipment {
            kind: EquipmentKind::Tool {
                kind: ToolKind::GrapplingHook,
                count: 0,
            },
            quality: 1,
        },
    });
    scenario.state.actors.insert(A, owner);
    scenario.body(BodyId::Actor(A), body(0.0));
    let mut wall = body(x);
    wall.params.kind = KIND_STATIC;
    scenario.body(BodyId::Geometry(7), wall);
    scenario
}

fn anchored_grapple() -> Scenario {
    let mut scenario = holding_grapple(100.0);
    scenario.state.hooks.insert(
        HookId(10),
        Hook {
            owner: A,
            expires_at: 60,
            phase: HookPhase::Anchored {
                point: [99.0, 0.0],
                length: 22.0,
                item: ItemId(40),
            },
        },
    );
    scenario
}

#[test]
fn excessive_anchored_tension_lets_go_and_keeps_the_equipped_tool() {
    let mut game = anchored_grapple().start(4217, 10);
    let tick = game.step(&Combat::default()).unwrap();
    assert!(
        has(
            &tick,
            Fact::HookReleased {
                owner: A,
                reason: HookRelease::Tension
            }
        ),
        "{:?}",
        tick.changes.events
    );
    assert!(game.state().hooks.is_empty());
    let held = game.state().actors[&A].inventory.slots[inventory::TOOL_SLOT];
    assert_eq!(held.unwrap().id, ItemId(40));
}

#[test]
fn a_cancelled_pull_keeps_its_momentum_until_it_fades_or_the_holder_walks_against_it() {
    let after = |axes: Point| {
        let mut scenario = anchored_grapple();
        scenario.state.hooks.get_mut(&HookId(10)).unwrap().phase = HookPhase::Anchored {
            point: [99.0, 0.0],
            length: 80.0,
            item: ItemId(40),
        };
        let mut game = scenario.start(4217, 30);
        game.step(&Movement::default()).unwrap();
        submit(&mut game, A, 2, 2, skill());
        game.step(&Movement::default()).unwrap();
        let fling = game.state().actors[&A].fling.expect("momentum kept");
        assert!(fling.velocity[0] > 0.0 && fling.velocity[1] == 0.0);
        assert_eq!(fling.window.expires_at, 2 + drive::FLING_DURATION);
        let released = game.position(BodyId::Actor(A)).unwrap()[0];
        let mut lasted = 0;
        for tick in 3..=20 {
            let walking = Input {
                movement: axes,
                ..Input::default()
            };
            submit(&mut game, A, tick, tick.into(), walking);
            game.step(&Movement::default()).unwrap();
            lasted += u32::from(game.state().actors[&A].fling.is_some());
        }
        (
            game.position(BodyId::Actor(A)).unwrap()[0] - released,
            lasted,
        )
    };
    let (coasted, lasted) = after([0.0, 0.0]);
    assert!(coasted > 0.0);
    assert_eq!(lasted, drive::FLING_DURATION - 1);
    assert!(after([0.0, 1.0]).0 > 0.0, "walking across it keeps it");
    let turning = after([-0.17, 0.98]).1;
    assert_eq!(turning, lasted, "so does a turn a little back along it");
    let (back, lasted) = after([-1.0, 0.0]);
    assert!(back < 0.0);
    assert_eq!(lasted, 0);
}

#[test]
fn a_hook_that_catches_nothing_can_be_fired_again_almost_at_once() {
    let ready_after = |wall: Option<f64>, cancel: bool| {
        // Past the hook's range unless a case brings it closer.
        let scenario = holding_grapple(wall.unwrap_or(900.0));
        let mut game = scenario.start(4217, 40);
        submit(&mut game, A, 1, 1, skill());
        if cancel {
            submit(&mut game, A, 2, 2, skill());
        }
        for tick in 1..=30 {
            game.step(&Movement::default()).unwrap();
            if game.state().hooks.is_empty() {
                let ready_at = game.state().actors[&A].deadlines.skill_ready_at;
                return (ready_at, ready_at - tick);
            }
        }
        panic!("the hook is still out");
    };
    assert_eq!(
        ready_after(None, false).1,
        hook::MISS_COOLDOWN,
        "out of range"
    );
    assert_eq!(
        ready_after(None, true),
        (2 + hook::MISS_COOLDOWN, hook::MISS_COOLDOWN),
        "cancelled in flight"
    );
    assert_eq!(
        ready_after(Some(40.0), false).1,
        hook::MISS_COOLDOWN,
        "a wall within arm's reach"
    );
    assert_eq!(ready_after(Some(300.0), false).0, 101, "a catch");
}

#[test]
fn dropping_an_equipped_tool_during_a_pull_releases_the_rope_and_preserves_the_item() {
    let mut game = anchored_grapple().start(4217, 10);
    submit(
        &mut game,
        A,
        1,
        1,
        Input {
            drop: Some(DropSlot::Slot(inventory::TOOL_SLOT as u8)),
            ..Input::default()
        },
    );
    let tick = game.step(&Combat::default()).unwrap();
    assert!(has(
        &tick,
        Fact::HookReleased {
            owner: A,
            reason: HookRelease::EndpointGone
        }
    ));
    assert!(game.state().hooks.is_empty());
    assert!(game.state().actors[&A].inventory.slots[inventory::TOOL_SLOT].is_none());
    let item = game.state().items[&ItemId(40)];
    assert_eq!(item.lineage, Some(ItemId(40)));
    assert_eq!(
        item.loot,
        Loot::Equipment(Equipment {
            kind: EquipmentKind::Tool {
                kind: ToolKind::GrapplingHook,
                count: 0,
            },
            quality: 1,
        })
    );
    assert!(game.position(BodyId::Item(ItemId(40))).is_some());
}

fn fight(target_x: f64) -> Scenario {
    let mut scenario = Scenario::default();
    let mut caster = actor(Presence::Active);
    caster.kit = Some(Kit::Hook);
    scenario.state.actors.insert(B, caster);
    scenario.state.actors.insert(A, actor(Presence::Active));
    scenario.body(BodyId::Actor(B), body(0.0));
    scenario.body(BodyId::Actor(A), body(target_x));
    scenario
}

fn has(result: &CompletedTick, fact: Fact) -> bool {
    result.changes.events.iter().any(|event| event.fact == fact)
}

#[test]
fn overdrive_spends_a_ready_skill_and_boosts_the_same_solve() {
    let mut movement = Movement::default();
    movement.boost_duration = 2;
    let game = || {
        let mut scenario = Scenario::default();
        let mut striker = actor(Presence::Active);
        striker.kit = Some(Kit::Striker);
        striker.level = 3;
        striker.deadlines.skill_ready_at = 2;
        scenario.state.actors.insert(B, striker);
        scenario.body(BodyId::Actor(B), body(0.0));
        keep_open(&mut scenario);
        scenario.start(4217, 10)
    };
    let mut boosted = game();
    let mut ordinary = game();
    let walking = Input {
        movement: [1.0, 0.0],
        ..Input::default()
    };
    for tick in 1..=2 {
        submit(
            &mut boosted,
            B,
            tick,
            u64::from(tick),
            Input {
                skill: true,
                ..walking
            },
        );
        submit(&mut ordinary, B, tick, u64::from(tick), walking);
    }
    let actor = BodyId::Actor(B);
    let waiting = boosted.step(&movement).unwrap();
    assert!(has(
        &waiting,
        Fact::Rejected {
            actor: B,
            reason: Rejection::SkillCooldown
        }
    ));
    assert_eq!(
        waiting.solved.path(actor),
        ordinary.step(&movement).unwrap().solved.path(actor)
    );

    let surge = boosted.step(&movement).unwrap();
    assert!(has(&surge, Fact::Boosted { actor: B }));
    assert!(
        surge.solved.position(actor).unwrap()[0]
            > ordinary
                .step(&movement)
                .unwrap()
                .solved
                .position(actor)
                .unwrap()[0]
    );
    let striker = &boosted.state().actors[&B];
    assert_eq!(striker.deadlines.skill_ready_at, 73);
    let window = striker.statuses[&Status::Boost];
    assert!(!window.contains(1) && window.contains(2) && window.contains(3) && !window.contains(4));
}

#[test]
fn command_tip_attaches_on_its_firing_tick_and_pulls_on_the_following_tick() {
    let movement = Movement::default();
    let mut game = fight(59.0).start(4217, 10);
    submit(&mut game, B, 1, 1, skill());
    let first = game.step(&movement).unwrap();
    assert!(has(&first, Fact::HookFired { owner: B }));
    assert!(has(
        &first,
        Fact::HookAttached {
            owner: B,
            target: A
        }
    ));
    assert_eq!(game.state().actors[&B].deadlines.skill_ready_at, 141);
    let (&id, hook) = game.state().hooks.first_key_value().unwrap();
    assert_eq!(id, HookId(1));
    assert!(matches!(hook.phase, HookPhase::Pulling { target: A, .. }));
    let path = first.solved.path(BodyId::Actor(A)).unwrap();
    assert_eq!(path.first(), path.last());
    let start = path[0][0];
    let next = game.step(&movement).unwrap();
    assert!(next.solved.position(BodyId::Actor(A)).unwrap()[0] < start);
    assert!(next.solved.position(BodyId::Actor(B)).unwrap()[0] > 0.0);
}

#[test]
fn cancel_and_obstruction_both_release_a_tether_before_the_solve() {
    let movement = Movement::default();
    for release in [
        None,
        Some(HookRelease::Cancelled),
        Some(HookRelease::Obstructed),
    ] {
        let mut scenario = fight(100.0);
        scenario
            .state
            .actors
            .get_mut(&B)
            .unwrap()
            .deadlines
            .skill_ready_at = 140;
        scenario.state.hooks.insert(
            HookId(10),
            Hook {
                owner: B,
                expires_at: 60,
                phase: HookPhase::Pulling {
                    target: A,
                    length: 100.0,
                },
            },
        );
        if release == Some(HookRelease::Obstructed) {
            let mut prop = body(50.0);
            prop.params.kind = KIND_PROP;
            scenario.body(BodyId::Prop(7), prop);
        }
        let mut game = scenario.start(4217, 10);
        if release == Some(HookRelease::Cancelled) {
            submit(&mut game, B, 1, 1, skill());
        }
        let result = game.step(&movement).unwrap();
        let path = result.solved.path(BodyId::Actor(A)).unwrap();
        if let Some(reason) = release {
            assert!(has(&result, Fact::HookReleased { owner: B, reason }));
            assert!(game.state().hooks.is_empty());
            assert_eq!(path.first(), path.last());
            assert_eq!(game.state().actors[&B].deadlines.skill_ready_at, 140);
        } else {
            assert!(path.last().unwrap()[0] < path[0][0]);
        }
    }
}

#[test]
fn a_closed_gate_wins_the_contact_tie_and_open_gate_leaves_the_path_clear() {
    let mut movement = Movement::default();
    movement.hook.speed = 800.0;
    for open in [false, true] {
        // First actor contact at x=20, exactly where the closed gate starts.
        let mut scenario = fight(35.0);
        scenario.state.gates.insert(
            GateId(0),
            Gate {
                building: None,
                open,
                locked: false,
                ..Gate::default()
            },
        );
        scenario.gate_box_body(GateId(0), [20.0, -5.0, 1.0, 10.0]);
        let mut game = scenario.start(4217, 10);
        submit(&mut game, B, 1, 1, skill());
        let result = game.step(&movement).unwrap();
        assert!(has(&result, Fact::HookFired { owner: B }));
        assert_eq!(
            has(
                &result,
                Fact::HookAttached {
                    owner: B,
                    target: A
                }
            ),
            open
        );
        assert_eq!(
            has(
                &result,
                Fact::HookReleased {
                    owner: B,
                    reason: HookRelease::Obstructed
                }
            ),
            !open
        );
        assert_eq!(game.state().hooks.len(), usize::from(open));
    }
}

#[test]
fn equally_early_actors_use_seeded_hook_arbitration() {
    let movement = Movement::default();
    let winner = |seed, mirrored| {
        let mut scenario = Scenario::default();
        let mut caster = actor(Presence::Active);
        caster.kit = Some(Kit::Hook);
        scenario.state.actors.insert(B, caster);
        scenario.body(BodyId::Actor(B), body(0.0));
        for (id, y) in [(C, 9.0), (A, -9.0)] {
            scenario.state.actors.insert(id, actor(Presence::Active));
            let mut target = body(55.0);
            target.params.pose[1] = if mirrored { -y } else { y };
            scenario.body(BodyId::Actor(id), target);
        }
        let mut game = scenario.start(seed, 10);
        submit(&mut game, B, 1, 1, skill());
        game.step(&movement)
            .unwrap()
            .changes
            .events
            .iter()
            .find_map(|event| match event.fact {
                Fact::HookAttached { owner: B, target } => Some(target),
                _ => None,
            })
            .unwrap()
    };
    let mut winners = std::collections::BTreeSet::new();
    for seed in 1..=8 {
        let selected = winner(seed, false);
        assert_eq!(selected, winner(seed, true));
        winners.insert(selected);
    }
    assert_eq!(winners, [A, C].into());
}

#[test]
fn hook_outcome_uses_committed_endpoints_after_elimination_or_relocation() {
    for reason in [HookRelease::EndpointGone, HookRelease::Relocated] {
        let rules = match reason {
            HookRelease::EndpointGone => Rules(|_, _| TestEffects {
                vitals: vec![(A, VitalEffect::direct(Entity::Actor(B), 100.0))],
                new_hooks: [(
                    B,
                    Hook {
                        owner: B,
                        phase: HookPhase::Pulling {
                            target: A,
                            length: 59.0,
                        },
                        expires_at: 61,
                    },
                )]
                .into(),
                facts: vec![
                    Fact::HookFired { owner: B },
                    Fact::HookAttached {
                        owner: B,
                        target: A,
                    },
                ],
                ..TestEffects::default()
            }),
            HookRelease::Relocated => Rules(|_, _| TestEffects {
                lifecycle: vec![Lifecycle::Warp {
                    body: BodyId::Actor(A),
                    to: [250.0, 0.0],
                    angle: 0.0,
                }],
                ..TestEffects::default()
            }),
            _ => unreachable!(),
        };
        let mut scenario = fight(59.0);
        if reason == HookRelease::Relocated {
            scenario.state.hooks.insert(
                HookId(1),
                Hook {
                    owner: B,
                    phase: HookPhase::Pulling {
                        target: A,
                        length: 59.0,
                    },
                    expires_at: 61,
                },
            );
        }
        let mut game = scenario.start(4217, 10);
        let result = game.step(&rules).unwrap();
        assert!(has(&result, Fact::HookReleased { owner: B, reason }));
        assert!(!has(
            &result,
            Fact::HookAttached {
                owner: B,
                target: A
            }
        ));
        assert!(game.state().hooks.is_empty());
        if reason == HookRelease::Relocated {
            let path = result.solved.path(BodyId::Actor(A)).unwrap();
            assert_eq!(path.first(), path.last());
            assert_eq!(game.position(BodyId::Actor(A)), Some([250.0, 0.0]));
        }
    }
}

#[test]
fn indexed_floor_drag_and_stable_rapier_contacts_reach_the_tick() {
    let surface = |id: &str, priority, drag| MotorSurface {
        id: id.into(),
        priority,
        origin: [0.0, -20.0],
        size: [20.0, 40.0],
        speed: 1.0,
        traction: 1.0,
        braking: 1.0,
        drag: Some(drag),
    };
    let movement = Movement::default().with_surfaces(vec![
        surface("z", 10.0, 0.5),
        surface("a", 10.0, 0.0),
        surface("low", 0.0, 0.9),
    ]);
    let floor = movement.floor_drag();
    assert_eq!(floor.damping([20.0; 2], 5.0, 0.0), [0.0; 2]);
    assert_eq!(floor.damping([20.0; 2], 20.0, 0.0), [20.0; 2]);
    let run = |configure_floor| {
        let mut scenario = Scenario::default();
        scenario.state.actors.insert(A, actor(Presence::Active));
        let actor_id = BodyId::Actor(A);
        let static_id = BodyId::Geometry(9);
        let prop_id = BodyId::Prop(12);
        let mut wall = body(51.0);
        wall.params.kind = KIND_STATIC;
        let mut prop = body(5.0);
        prop.params.kind = KIND_PROP;
        prop.params.pose[3] = 20.0;
        prop.params.damping = [Some(20.0); 2];
        scenario.body(static_id, wall);
        scenario.body(prop_id, prop);
        scenario.body(actor_id, body(50.0));
        if configure_floor {
            scenario.floor_drag(movement.floor_drag());
        }
        let result = scenario.start(4217, 10).step(&movement).unwrap();
        let contact = result
            .solved
            .contacts
            .iter()
            .find(|c| c.a == actor_id && c.b == static_id && c.kind == ContactKind::Started)
            .unwrap();
        assert!(has(&result, Fact::Contact(*contact)));
        result.solved.position(prop_id).unwrap()[0]
    };
    assert!(run(true) > run(false));
}

#[test]
fn floor_drag_scales_each_bodys_own_damping() {
    // Review 1306 (#1531): two loose bodies on one surface keep their own authored damping, scaled by its drag,
    // instead of both taking one class profile. Equal launches, so the less damped body travels further.
    let movement = Movement::default().with_surfaces(vec![MotorSurface {
        id: "floor".into(),
        priority: 0.0,
        origin: [-1000.0, -1000.0],
        size: [2000.0, 2000.0],
        speed: 1.0,
        traction: 1.0,
        braking: 1.0,
        drag: Some(0.5),
    }]);
    let mut scenario = Scenario::default();
    scenario.state.actors.insert(A, actor(Presence::Active));
    scenario.body(BodyId::Actor(A), body(5000.0));
    let (light, heavy) = (BodyId::Prop(0), BodyId::Prop(1));
    for (id, y, damping) in [(light, -200.0, 2.0), (heavy, 200.0, 12.0)] {
        let mut prop = body(0.0);
        prop.params.kind = KIND_PROP;
        prop.params.pose[1] = y;
        prop.params.pose[3] = 100.0;
        prop.params.damping = [Some(damping); 2];
        scenario.body(id, prop);
    }
    scenario.floor_drag(movement.floor_drag());
    let result = scenario.start(4217, 10).step(&movement).unwrap();
    let [lx, hx] = [light, heavy].map(|id| result.solved.position(id).unwrap()[0]);
    assert!(hx > 0.0 && lx > hx, "light {lx}, heavy {hx}");
}

#[test]
fn a_tick_redraws_a_moving_crate_without_copying_the_sleepers_shapes() {
    // Review 1234: the intake's snapshot shares the solid-prop list. Held through the solve, it made the first
    // redraw copy every sleeping crate's shape.
    let mut scenario = Scenario::default();
    // A contestant far off keeps the match running.
    scenario.state.actors.insert(A, actor(Presence::Active));
    scenario.body(BodyId::Actor(A), body(5000.0));
    for (id, x, vx) in [(0, 0.0, 0.0), (1, 200.0, 0.0), (2, -6000.0, 100.0)] {
        let mut prop = body(x);
        prop.params.kind = KIND_PROP;
        prop.params.pose[3] = vx;
        scenario.body(BodyId::Prop(id), prop);
    }
    let mut game = scenario.start(4217, 400);
    let movement = Movement::default();
    for _ in 0..120 {
        game.step(&movement).expect("a tick");
    }
    assert!(
        game.bodies.pose(BodyId::Prop(0)).unwrap().sleeping,
        "the resting crate sleeps"
    );
    assert!(
        !game.bodies.pose(BodyId::Prop(2)).unwrap().sleeping,
        "the moving crate is awake"
    );
    let list = game.bodies.prop_shapes_list();
    let tick = game.step(&movement).expect("a tick");
    drop(tick);
    assert_eq!(
        game.bodies.prop_shapes_list(),
        list,
        "the tick copied the shape list"
    );
}

#[test]
fn hook_prepare_sees_same_tick_prop_warp_and_ignores_containers() {
    let movement = Movement::default();
    for is_container in [false, true] {
        let mut scenario = fight(100.0);
        scenario
            .state
            .actors
            .get_mut(&B)
            .unwrap()
            .deadlines
            .skill_ready_at = 140;
        scenario.state.hooks.insert(
            HookId(10),
            Hook {
                owner: B,
                expires_at: 60,
                phase: HookPhase::Pulling {
                    target: A,
                    length: 100.0,
                },
            },
        );
        let blocker = if is_container {
            BodyId::Container(ContainerId(0))
        } else {
            BodyId::Prop(7)
        };
        let mut spec = body(50.0);
        spec.params.kind = KIND_PROP;
        spec.params.pose = [50.0, 60.0, 0.0, 0.0, 0.0, 0.0];
        scenario.body(blocker, spec);
        let mut game = scenario.start(4217, 10);
        game.submit(
            1,
            Inbound::Observation(Observation::Teleport {
                body: blocker,
                to: [50.0, 0.0],
            }),
        );
        let result = game.step(&movement).unwrap();
        let released = has(
            &result,
            Fact::HookReleased {
                owner: B,
                reason: HookRelease::Obstructed,
            },
        );
        assert_eq!(released, !is_container, "is_container={is_container}");
    }
}

#[test]
fn hook_sweep_sees_post_solve_prop_motion_in_the_same_tick() {
    let mut movement = Movement::default();
    movement.hook.speed = 800.0;
    for moving in [false, true] {
        let mut scenario = fight(35.0);
        let mut prop = body(20.0);
        prop.params.kind = KIND_PROP;
        prop.shape = crate::physics::SHAPE_BOX;
        prop.dimensions = [2.0, 5.0];
        prop.params.pose = if moving {
            // Moves across y = 0 during this tick's 50ms step before hook::sweep runs.
            [20.0, -15.0, 0.0, 0.0, 400.0, 0.0]
        } else {
            [20.0, -15.0, 0.0, 0.0, 0.0, 0.0]
        };
        scenario.body(BodyId::Prop(0), prop);
        let mut game = scenario.start(4217, 10);
        submit(&mut game, B, 1, 1, skill());
        let result = game.step(&movement).unwrap();
        assert_eq!(
            has(
                &result,
                Fact::HookReleased {
                    owner: B,
                    reason: HookRelease::Obstructed
                }
            ),
            moving,
            "moving={moving}"
        );
        assert_eq!(
            has(
                &result,
                Fact::HookAttached {
                    owner: B,
                    target: A
                }
            ),
            !moving,
            "moving={moving}"
        );
    }
}

#[test]
fn grapple_reads_cooldown_from_catalogue() {
    let mut scenario = Scenario::default();
    let mut owner = actor(Presence::Active);
    owner.inventory.slots[inventory::TOOL_SLOT] = Some(CarriedItem {
        id: ItemId(40),
        lineage: ItemId(40),
        equipment: Equipment {
            kind: EquipmentKind::Tool {
                kind: ToolKind::GrapplingHook,
                count: 0,
            },
            quality: 1,
        },
    });
    scenario.state.actors.insert(A, owner);
    scenario.body(BodyId::Actor(A), body(0.0));
    let mut game = scenario.start(4217, 100);
    let mut rules = Combat::default();
    rules.items.switches.dedicated_tool_slot = true;
    rules.items.catalogue.insert(
        "grappling-hook".into(),
        ItemDefinition {
            tier: 4,
            labels: vec!["tool".into()],
            tuning: ItemTuning::Tool {
                cooldown: Some(55),
                throwable: None,
            },
        },
    );
    submit(
        &mut game,
        A,
        1,
        1,
        Input {
            skill: true,
            aim: Some(0.0),
            ..Input::default()
        },
    );
    game.step(&rules).unwrap();
    assert_eq!(game.state().actors[&A].deadlines.skill_ready_at, 1 + 55);
}
