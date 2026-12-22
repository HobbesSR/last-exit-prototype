use super::*;

fn add_actor(scenario: &mut Scenario, id: ActorId, x: f64) {
    scenario.state.actors.insert(id, actor(Presence::Active));
    scenario.body(BodyId::Actor(id), body(x));
}

fn cell(scenario: &mut Scenario, actor: ActorId, id: u32, charge: u32) {
    let id = ItemId(id);
    scenario
        .state
        .actors
        .get_mut(&actor)
        .unwrap()
        .inventory
        .slots[0] = Some(CarriedItem {
        id,
        lineage: id,
        equipment: Equipment {
            kind: EquipmentKind::Cell {
                charge,
                capacity: 0,
            },
            quality: 1,
        },
    });
}

fn interact(game: &mut Match, actor: ActorId, tick: Tick, target: Option<Target>) {
    submit(
        game,
        actor,
        tick,
        u64::from(tick),
        Input {
            interact: true,
            target,
            ..Input::default()
        },
    );
}

/// Steps `ticks` ticks with no new input and returns the last one: a channel needs its whole hold.
fn hold(game: &mut Match, ticks: Tick) -> CompletedTick {
    let rules = Combat::default();
    let mut last = None;
    for _ in 0..ticks {
        last = Some(game.step(&rules).unwrap());
    }
    last.expect("at least one tick")
}

/// The ticks a channel holds before it completes (`InteractionRules::default`).
const CHANNEL: Tick = 60;

fn has(tick: &CompletedTick, fact: Fact) -> bool {
    tick.changes.events.iter().any(|event| event.fact == fact)
}

#[test]
fn each_escape_carries_the_slots_left_after_it() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 10.0);
    add_actor(&mut scenario, C, 30.0);
    cell(&mut scenario, A, 10, 100);
    cell(&mut scenario, C, 11, 100);
    scenario.state.exits = vec![Extraction {
        position: [0.0, 0.0],
        slots: 3,
    }];
    let mut game = scenario.start(50, 300);
    interact(&mut game, A, 1, None);
    interact(&mut game, C, 1, None);
    let started = game.step(&Combat::default()).unwrap();
    assert!(has(
        &started,
        Fact::ChannelStarted {
            actor: A,
            target: ChannelTarget::Exit(0)
        }
    ));
    assert!(!escaped(&started, A, ItemId(10)));
    let tick = hold(&mut game, CHANNEL);
    // The closer claimant takes the first slot; each fact pairs its actor with its own count.
    let counts: Vec<_> = tick
        .changes
        .events
        .iter()
        .filter_map(|event| match event.fact {
            Fact::Escaped { actor, slots, .. } => Some((actor, slots)),
            _ => None,
        })
        .collect();
    assert_eq!(counts.len(), 2);
    assert!(counts.contains(&(A, 2)) && counts.contains(&(C, 1)));
    assert_eq!(tick.changes.exits[0].slots, 1);
}

#[test]
fn spending_an_exits_last_slot_stops_every_other_channel_there() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 10.0);
    add_actor(&mut scenario, C, 30.0);
    cell(&mut scenario, A, 10, 1);
    cell(&mut scenario, C, 11, 1);
    // A distant second exit keeps the match open after the first is spent.
    scenario.state.exits = vec![
        Extraction {
            position: [0.0, 0.0],
            slots: 1,
        },
        Extraction {
            position: [5000.0, 0.0],
            slots: 1,
        },
    ];
    let mut game = scenario.start(50, 300);
    interact(&mut game, A, 1, None);
    game.step(&Combat::default()).unwrap();
    // C starts half a hold later, so its own completion would come long after A's.
    hold(&mut game, CHANNEL / 2 - 1);
    interact(&mut game, C, CHANNEL / 2 + 1, None);
    game.step(&Combat::default()).unwrap();
    // A completes first and takes the slot; C's channel ends on that same tick, not when its own hold runs out.
    let escaped = (0..CHANNEL)
        .map(|_| game.step(&Combat::default()).unwrap())
        .find(|tick| {
            tick.changes
                .events
                .iter()
                .any(|event| matches!(event.fact, Fact::Escaped { actor: A, .. }))
        })
        .expect("A escapes");
    assert!(has(
        &escaped,
        Fact::ChannelStopped {
            actor: C,
            target: ChannelTarget::Exit(0),
        }
    ));
    assert_eq!(game.state().actors[&C].presence, Presence::Active);
    assert!(game.state().actors[&C].channel.is_none());
}

#[test]
fn a_same_tick_contest_for_the_last_slot_stops_the_loser_once() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 10.0);
    add_actor(&mut scenario, C, 30.0);
    cell(&mut scenario, A, 10, 1);
    cell(&mut scenario, C, 11, 1);
    // A distant second exit keeps the match open after the first is spent.
    scenario.state.exits = vec![
        Extraction {
            position: [0.0, 0.0],
            slots: 1,
        },
        Extraction {
            position: [5000.0, 0.0],
            slots: 1,
        },
    ];
    let mut game = scenario.start(50, 300);
    interact(&mut game, A, 1, None);
    interact(&mut game, C, 1, None);
    game.step(&Combat::default()).unwrap();
    let tick = hold(&mut game, CHANNEL);
    let stops = tick
        .changes
        .events
        .iter()
        .filter(|event| matches!(event.fact, Fact::ChannelStopped { .. }))
        .count();
    let escapes = tick
        .changes
        .events
        .iter()
        .filter(|event| matches!(event.fact, Fact::Escaped { .. }))
        .count();
    assert_eq!((escapes, stops), (1, 1));
}

#[test]
fn escapes_through_distinct_exits_on_one_tick_report_each_exit_and_the_match_wide_count() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 10.0);
    add_actor(&mut scenario, C, 4990.0);
    cell(&mut scenario, A, 10, 1);
    cell(&mut scenario, C, 11, 1);
    scenario.state.exits = (0..3)
        .map(|index| Extraction {
            position: [5000.0 * f64::from(index), 0.0],
            slots: 1,
        })
        .collect();
    let mut game = scenario.start(50, 300);
    interact(&mut game, A, 1, None);
    interact(&mut game, C, 1, None);
    game.step(&Combat::default()).unwrap();
    let tick = hold(&mut game, CHANNEL);
    let escapes: Vec<_> = tick
        .changes
        .events
        .iter()
        .filter_map(|event| match event.fact {
            Fact::Escaped {
                actor,
                exit,
                slots,
                remaining,
                ..
            } => Some((actor, exit, slots, remaining)),
            _ => None,
        })
        .collect();
    // C sorts before A but escapes through the later exit. Each exit reports its own count, and the match-wide
    // count falls in published order, so the feed counts down.
    assert!(C < A);
    assert_eq!(escapes, [(C, 1, 0, 2), (A, 0, 0, 1)]);
    assert_eq!(
        game.state()
            .exits
            .iter()
            .map(|exit| exit.slots)
            .sum::<u32>(),
        1
    );
}

#[test]
fn closest_surviving_extraction_claimant_gets_the_last_slot() {
    for lethal in [false, true] {
        let mut scenario = Scenario::default();
        add_actor(&mut scenario, A, 10.0);
        add_actor(&mut scenario, C, 30.0);
        add_actor(&mut scenario, B, -40.0);
        scenario
            .state
            .actors
            .get_mut(&A)
            .unwrap()
            .vitals
            .health
            .current = if lethal { 10.0 } else { 90.0 };
        scenario.state.actors.get_mut(&B).unwrap().kit = Some(Kit::Warden);
        cell(&mut scenario, A, 10, 100);
        cell(&mut scenario, C, 11, 100);
        scenario.state.exits = vec![Extraction {
            position: [0.0, 0.0],
            slots: 1,
        }];
        let mut game = scenario.start(50, 300);
        interact(&mut game, A, 1, None);
        interact(&mut game, C, 1, None);
        submit(
            &mut game,
            B,
            1,
            1,
            Input {
                attack: true,
                ..Input::default()
            },
        );
        let first = game.step(&Combat::default()).unwrap();
        assert_eq!(has(&first, Fact::Eliminated { actor: A }), lethal);
        // Damage does not interrupt a channel; only a death ends one.
        let tick = hold(&mut game, CHANNEL);
        // The fallen claimant's cell drops and the survivor, still pressing, may pick it up and spend that one.
        let escapes = |actor| {
            tick.changes
                .events
                .iter()
                .any(|event| matches!(event.fact, Fact::Escaped { actor: a, .. } if a == actor))
        };
        assert_eq!(escapes(C), lethal);
        assert_eq!(escapes(A), !lethal);
        let winner = if lethal { C } else { A };
        assert_eq!(game.state().actors[&winner].presence, Presence::Escaped);
        assert_eq!(game.state().exits[0].slots, 0);
    }
}

#[test]
fn nominated_unavailable_target_does_not_fall_back_to_extraction() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    cell(&mut scenario, A, 10, 100);
    scenario.state.exits = vec![Extraction {
        position: [10.0, 0.0],
        slots: 1,
    }];
    let mut game = scenario.start(50, 10);
    interact(&mut game, A, 1, Some(Target::Gate(GateId(99))));
    let tick = game.step(&Combat::default()).unwrap();
    assert!(has(
        &tick,
        Fact::Rejected {
            actor: A,
            reason: Rejection::Interaction(Some(Target::Gate(GateId(99))))
        }
    ));
    assert_eq!(game.state().actors[&A].presence, Presence::Active);
    assert_eq!(game.state().exits[0].slots, 1);
}

#[test]
fn a_charger_channel_adds_exactly_one_charge_and_then_the_cell_funds_an_exit_channel() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    cell(&mut scenario, A, 10, 0);
    let station = StationId(1);
    scenario.state.stations.insert(
        station,
        Station {
            kind: StationKind::Charging,
            position: [10.0, 0.0],
        },
    );
    scenario.state.exits = vec![Extraction {
        position: [10.0, 0.0],
        slots: 1,
    }];
    let mut game = scenario.start(50, 300);
    let rules = Combat::default();
    // An empty cell funds no exit: the press starts a charge channel instead.
    interact(&mut game, A, 1, None);
    let start = game.step(&rules).unwrap();
    assert!(has(
        &start,
        Fact::ChannelStarted {
            actor: A,
            target: ChannelTarget::Station(station)
        }
    ));
    let charge = |game: &Match| match game.state().actors[&A].inventory.slots[0]
        .unwrap()
        .equipment
        .kind
    {
        EquipmentKind::Cell { charge, .. } => charge,
        _ => unreachable!(),
    };
    let almost = hold(&mut game, CHANNEL - 1);
    assert!(!has(&almost, Fact::CellCharged { actor: A, station }));
    assert_eq!(charge(&game), 0);
    let complete = hold(&mut game, 1);
    assert!(has(&complete, Fact::CellCharged { actor: A, station }));
    assert_eq!(charge(&game), 1);
    assert_eq!(game.state().actors[&A].channel, None);
    // The cell is full, so the next press is an exit channel, which spends the charge but keeps the cell.
    interact(&mut game, A, CHANNEL + 2, None);
    let start = game.step(&rules).unwrap();
    assert!(has(
        &start,
        Fact::ChannelStarted {
            actor: A,
            target: ChannelTarget::Exit(0)
        }
    ));
    let done = hold(&mut game, CHANNEL);
    assert!(escaped(&done, A, ItemId(10)));
    assert_eq!(charge(&game), 0);
    assert_eq!(game.state().exits[0].slots, 0);
    assert!(has(&done, Fact::Finished));
}

#[test]
fn sensor_reveal_starts_next_tick_and_respects_sneak_and_cloak() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    add_actor(&mut scenario, C, 20.0);
    scenario.state.sensors.push([0.0, 0.0]);
    scenario.state.actors.get_mut(&A).unwrap().statuses.insert(
        Status::Cloak,
        Window {
            active_from: 0,
            expires_at: 10,
        },
    );
    let mut game = scenario.start(50, 10);
    submit(
        &mut game,
        C,
        1,
        1,
        Input {
            sneak: true,
            ..Input::default()
        },
    );
    let rules = Combat::default();
    game.step(&rules).unwrap();
    assert!(
        !game.state().actors[&A]
            .statuses
            .contains_key(&Status::Reveal)
    );
    assert!(
        !game.state().actors[&C]
            .statuses
            .contains_key(&Status::Reveal)
    );
    submit(
        &mut game,
        A,
        2,
        2,
        Input {
            attack: true,
            ..Input::default()
        },
    );
    submit(&mut game, C, 2, 2, Input::default());
    game.step(&rules).unwrap();
    let reveal = game.state().actors[&C].statuses[&Status::Reveal];
    assert!(!reveal.contains(2));
    assert!(reveal.contains(3));
}

#[test]
fn key_picked_up_after_a_locked_attempt_only_opens_the_gate_next_tick() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    let gate = GateId(0);
    scenario.state.gates.insert(
        gate,
        Gate {
            building: None,
            open: false,
            locked: true,
            door: true,
            position: [20.0, 0.0],
        },
    );
    let mut door = body(20.0);
    door.params.kind = crate::physics::KIND_STATIC;
    scenario.body(BodyId::Gate(gate), door);
    let key = ItemId(5);
    scenario.state.items.insert(
        key,
        GroundItem {
            building: None,
            loot: Loot::AccessKey,
            unplaced_at: None,
            ..pending_item()
        },
    );
    let mut spec = body(5.0);
    spec.params.kind = crate::physics::KIND_PROP;
    spec.params.groups = crate::physics::LOOT_GROUP << 16 | 1;
    scenario.body(BodyId::Item(key), spec);
    let mut game = scenario.start(50, 10);
    let rules = Combat::default();
    interact(&mut game, A, 1, Some(Target::Gate(gate)));
    let first = game.step(&rules).unwrap();
    assert!(has(
        &first,
        Fact::Rejected {
            actor: A,
            reason: Rejection::GateLocked(gate)
        }
    ));
    assert!(!game.state().gates[&gate].open);
    assert_eq!(game.state().actors[&A].inventory.keys, 1);
    assert!(game.memory(A).unwrap().gates.is_empty());
    interact(&mut game, A, 2, Some(Target::Gate(gate)));
    let second = game.step(&rules).unwrap();
    assert!(has(
        &second,
        Fact::GateObserved {
            actor: A,
            gate,
            open: false,
            locked: true
        }
    ));
    assert!(has(
        &second,
        Fact::GateChanged {
            actor: A,
            gate,
            open: true
        }
    ));
    assert!(game.state().gates[&gate].open);
    assert_eq!(game.state().actors[&A].inventory.keys, 0);
    assert_eq!(game.position(BodyId::Gate(gate)), None);
    assert_eq!(
        game.memory(A).unwrap().gates[&gate],
        DoorMemory {
            open: false,
            locked: true,
        }
    );
    game.step(&rules).unwrap();
    assert_eq!(
        game.memory(A).unwrap().gates[&gate],
        DoorMemory {
            open: true,
            locked: false,
        }
    );
}

#[test]
fn default_interact_prefers_extraction_to_a_closer_gate() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    cell(&mut scenario, A, 10, 100);
    let gate = GateId(0);
    scenario.state.gates.insert(
        gate,
        Gate {
            building: None,
            open: false,
            locked: false,
            door: true,
            position: [10.0, 0.0],
        },
    );
    scenario.body(BodyId::Gate(gate), body(10.0));
    scenario.state.exits = vec![Extraction {
        position: [-25.0, 0.0],
        slots: 1,
    }];
    let mut game = scenario.start(50, 300);
    interact(&mut game, A, 1, None);
    let started = game.step(&Combat::default()).unwrap();
    assert!(has(
        &started,
        Fact::ChannelStarted {
            actor: A,
            target: ChannelTarget::Exit(0)
        }
    ));
    let tick = hold(&mut game, CHANNEL);
    assert!(escaped(&tick, A, ItemId(10)));
    assert!(!game.state().gates[&gate].open);
}

#[test]
fn an_unresolved_nomination_is_rejected_and_allows_no_other_gesture() {
    for pressed in [true, false] {
        let mut scenario = Scenario::default();
        add_actor(&mut scenario, B, 0.0);
        rail_station(&mut scenario, 1, 0.0);
        let destination = rail_station(&mut scenario, 2, 400.0);
        keep_open(&mut scenario);
        let mut game = scenario.start(50, 10);
        // A valid rail destination competes with the failed nomination; R8 never falls through.
        submit(
            &mut game,
            B,
            1,
            1,
            Input {
                interact: pressed,
                target: Some(Target::Unresolved),
                transit: Some(destination),
                movement: [1.0, 0.0],
                ..Input::default()
            },
        );
        let tick = game.step(&Combat::default()).unwrap();
        let rejected = Fact::Rejected {
            actor: B,
            reason: Rejection::Interaction(Some(Target::Unresolved)),
        };
        // Pressed, the core rejects it so the player learns why; unpressed, nothing was asked.
        assert_eq!(has(&tick, rejected), pressed);
        assert!(
            !tick
                .changes
                .events
                .iter()
                .any(|event| matches!(event.fact, Fact::TransitLanded { .. }))
        );
        assert!(game.state().actors[&B].transit.is_none());
        // Movement stands.
        assert!(tick.solved.position(BodyId::Actor(B)).unwrap()[0] > 0.0);
    }
}

fn rail_station(scenario: &mut Scenario, id: u32, x: f64) -> StationId {
    let id = StationId(id);
    scenario.state.stations.insert(
        id,
        Station {
            kind: StationKind::Transit,
            position: [x, 0.0],
        },
    );
    id
}

#[test]
fn instant_transit_keeps_its_solved_origin_and_arbitrates_landing_space() {
    let mut scenario = Scenario::default();
    let other = ActorId {
        seat: B.seat + 1,
        ..B
    };
    add_actor(&mut scenario, B, 0.0);
    add_actor(&mut scenario, other, 10.0);
    let source = rail_station(&mut scenario, 1, 0.0);
    let destination = rail_station(&mut scenario, 2, 400.0);
    keep_open(&mut scenario);
    let mut game = scenario.start(50, 10);
    submit(
        &mut game,
        B,
        1,
        1,
        Input {
            transit: Some(source),
            interact: true,
            ..Input::default()
        },
    );
    let refused = game.step(&Combat::default()).unwrap();
    assert!(has(
        &refused,
        Fact::Rejected {
            actor: B,
            reason: Rejection::Transit(source)
        }
    ));
    assert_eq!(game.position(BodyId::Actor(B)), Some([0.0, 0.0]));

    for actor in [B, other] {
        submit(
            &mut game,
            actor,
            2,
            2,
            Input {
                transit: Some(destination),
                ..Input::default()
            },
        );
    }
    let tick = game.step(&Combat::default()).unwrap();
    for (actor, origin) in [(B, 0.0), (other, 10.0)] {
        assert!(has(&tick, Fact::TransitLanded { actor, destination }));
        assert!((tick.solved.position(BodyId::Actor(actor)).unwrap()[0] - origin).abs() < 0.001);
        assert_eq!(game.state().actors[&actor].deadlines.transit_ready_at, 182);
    }
    let first = game.position(BodyId::Actor(B)).unwrap();
    let second = game.position(BodyId::Actor(other)).unwrap();
    assert!((first[0] - second[0]).abs() > 2.0);
}

#[test]
fn timed_riders_can_depart_for_the_same_clear_destination() {
    let mut scenario = Scenario::default();
    let other = ActorId {
        seat: B.seat + 1,
        ..B
    };
    add_actor(&mut scenario, B, 0.0);
    add_actor(&mut scenario, other, 10.0);
    rail_station(&mut scenario, 1, 0.0);
    let destination = rail_station(&mut scenario, 2, 400.0);
    // Only one radius-one actor could occupy the destination.
    scenario.bounds([-1.1, -1.1], [401.1, 1.1]);
    scenario.static_box(0, [300.0, -2.0, 98.5, 4.0], false);
    let mut game = scenario.start(50, 10);
    let mut rules = Combat::default();
    rules.interactions.transit_base = 5.0;
    for actor in [B, other] {
        submit(
            &mut game,
            actor,
            1,
            1,
            Input {
                transit: Some(destination),
                ..Input::default()
            },
        );
    }
    let tick = game.step(&rules).unwrap();
    for (actor, x) in [(B, 0.0), (other, 10.0)] {
        assert!(has(&tick, Fact::TransitDeparted { actor, destination }));
        assert!(!has(&tick, Fact::TransitLanded { actor, destination }));
        let record = &game.state().actors[&actor];
        assert_eq!(record.presence, Presence::Transit);
        let ride = record.transit.unwrap();
        assert_eq!((ride.destination, ride.arrive_at), (destination, 6));
        assert!((ride.origin[0] - x).abs() < 0.001);
        assert_eq!(game.position(BodyId::Actor(actor)), None);
    }
}

#[test]
fn solved_occupants_block_door_closure_until_they_escape() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    add_actor(&mut scenario, C, 20.0);
    cell(&mut scenario, C, 9, 100);
    scenario.state.exits = vec![Extraction {
        position: [20.0, 0.0],
        slots: 1,
    }];
    let gate = GateId(0);
    scenario.state.gates.insert(
        gate,
        Gate {
            building: None,
            open: true,
            door: true,
            position: [20.0, 0.0],
            ..Gate::default()
        },
    );
    let mut spec = body(20.0);
    spec.params.kind = crate::physics::KIND_STATIC;
    spec.shape = crate::physics::SHAPE_BOX;
    spec.dimensions = [2.0, 5.0];
    scenario.body(BodyId::Gate(gate), spec);
    let grid = &[0, 0, 0, 0, 0];
    scenario.sight(
        Arc::new(SightIndex::new(&[], grid, &[], &[0], grid)),
        Arc::new(GateSet::new(&[], &[0, 0], &[18.0, -5.0, 4.0, 10.0], grid)),
    );
    let mut game = scenario.start(50, 300);
    assert_eq!(game.position(BodyId::Gate(gate)), None);
    interact(&mut game, A, 1, Some(Target::Gate(gate)));
    interact(&mut game, C, 1, Some(Target::Extraction));
    let first = game.step(&Combat::default()).unwrap();
    assert!(has(
        &first,
        Fact::Rejected {
            actor: A,
            reason: Rejection::GateOccupied(gate)
        }
    ));

    hold(&mut game, CHANNEL - 1);
    interact(&mut game, A, CHANNEL + 1, Some(Target::Gate(gate)));
    let second = game.step(&Combat::default()).unwrap();
    assert!(escaped(&second, C, ItemId(9)));
    assert!(has(
        &second,
        Fact::GateChanged {
            actor: A,
            gate,
            open: false
        }
    ));
    assert_eq!(game.position(BodyId::Actor(C)), None);
    assert!(game.position(BodyId::Gate(gate)).is_some());
}

#[test]
fn movement_interrupts_a_channel_and_loses_its_progress() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    cell(&mut scenario, A, 10, 0);
    let station = StationId(1);
    scenario.state.stations.insert(
        station,
        Station {
            kind: StationKind::Charging,
            position: [5.0, 0.0],
        },
    );
    let mut game = scenario.start(50, 300);
    let rules = Combat::default();
    interact(&mut game, A, 1, None);
    game.step(&rules).unwrap();
    hold(&mut game, 30);
    submit(
        &mut game,
        A,
        32,
        32,
        Input {
            movement: [1.0, 0.0],
            ..Input::default()
        },
    );
    let tick = game.step(&rules).unwrap();
    let target = ChannelTarget::Station(station);
    assert!(has(&tick, Fact::ChannelStopped { actor: A, target }));
    let actor = &game.state().actors[&A];
    assert_eq!(actor.channel, None);
    assert_eq!(
        actor.inventory.slots[0].unwrap().equipment.kind,
        EquipmentKind::Cell {
            charge: 0,
            capacity: 0
        }
    );
    // A fresh press needs the whole hold again.
    interact(&mut game, A, 33, None);
    game.step(&rules).unwrap();
    let almost = hold(&mut game, CHANNEL - 1);
    assert!(!has(&almost, Fact::CellCharged { actor: A, station }));
    let complete = hold(&mut game, 1);
    assert!(has(&complete, Fact::CellCharged { actor: A, station }));
}

#[test]
fn stun_interrupts_a_channel_but_damage_does_not() {
    let station = StationId(1);
    let target = ChannelTarget::Station(station);
    // A is stunned from tick 3, so the channel it opens at tick 1 holds one tick and then stops.
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    cell(&mut scenario, A, 10, 0);
    scenario.state.stations.insert(
        station,
        Station {
            kind: StationKind::Charging,
            position: [5.0, 0.0],
        },
    );
    scenario.state.actors.get_mut(&A).unwrap().statuses.insert(
        Status::Stun,
        Window {
            active_from: 3,
            expires_at: 1000,
        },
    );
    let mut game = scenario.start(50, 300);
    let rules = Combat::default();
    interact(&mut game, A, 1, None);
    game.step(&rules).unwrap();
    assert!(game.state().actors[&A].channel.is_some());
    let mut stopped = false;
    for _ in 0..4 {
        stopped |= has(
            &game.step(&rules).unwrap(),
            Fact::ChannelStopped { actor: A, target },
        );
    }
    assert!(stopped && game.state().actors[&A].channel.is_none());

    // Damage that leaves the channeller where it stands does not stop it.
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    add_actor(&mut scenario, B, -40.0);
    scenario.state.actors.get_mut(&B).unwrap().kit = Some(Kit::Warden);
    cell(&mut scenario, A, 10, 0);
    scenario.state.stations.insert(
        station,
        Station {
            kind: StationKind::Charging,
            position: [5.0, 0.0],
        },
    );
    let mut game = scenario.start(50, 300);
    interact(&mut game, A, 1, None);
    game.step(&rules).unwrap();
    submit(
        &mut game,
        B,
        2,
        2,
        Input {
            attack: true,
            ..Input::default()
        },
    );
    let hit = game.step(&rules).unwrap();
    assert!(
        game.state().actors[&A].vitals.health.current < 100.0,
        "the strike landed"
    );
    assert!(!has(&hit, Fact::ChannelStopped { actor: A, target }));
    assert!(game.state().actors[&A].channel.is_some());
}

#[test]
fn an_exit_channel_spends_from_the_cell_with_fewest_charges_and_picks_the_nearest_free_exit() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    cell(&mut scenario, A, 10, 3);
    scenario.state.actors.get_mut(&A).unwrap().inventory.slots[1] = Some(CarriedItem {
        id: ItemId(11),
        lineage: ItemId(11),
        equipment: Equipment {
            kind: EquipmentKind::Cell {
                charge: 2,
                capacity: 0,
            },
            quality: 1,
        },
    });
    scenario.state.exits = vec![
        Extraction {
            position: [10.0, 0.0],
            slots: 0,
        },
        Extraction {
            position: [30.0, 0.0],
            slots: 1,
        },
        Extraction {
            position: [-40.0, 0.0],
            slots: 1,
        },
        Extraction {
            position: [20.0, 0.0],
            slots: 1,
        },
    ];
    let mut game = scenario.start(50, 300);
    interact(&mut game, A, 1, None);
    let start = game.step(&Combat::default()).unwrap();
    // The nearest exit is spent, so the nearest free one in reach is index 3, not 1 (farther) or 2 (out of reach).
    assert!(has(
        &start,
        Fact::ChannelStarted {
            actor: A,
            target: ChannelTarget::Exit(3)
        }
    ));
    let done = hold(&mut game, CHANNEL);
    assert!(has(
        &done,
        Fact::Escaped {
            actor: A,
            cell: ItemId(11),
            exit: 3,
            slots: 0,
            remaining: 2,
        }
    ));
    let slots = &game.state().actors[&A].inventory.slots;
    assert_eq!(
        slots[0].unwrap().equipment.kind,
        EquipmentKind::Cell {
            charge: 3,
            capacity: 0
        }
    );
    assert_eq!(
        slots[1].unwrap().equipment.kind,
        EquipmentKind::Cell {
            charge: 1,
            capacity: 0
        }
    );
    assert_eq!(
        (game.state().exits[1].slots, game.state().exits[2].slots),
        (1, 1)
    );
}

#[test]
fn opposite_gate_intents_use_rewound_state_and_seeded_contention() {
    let gate = GateId(0);
    for seed in [1, 2, 3, 4] {
        let mut scenario = Scenario::default();
        add_actor(&mut scenario, A, 0.0);
        add_actor(&mut scenario, C, 1.0);
        scenario.state.actors.get_mut(&A).unwrap().view_lag = 1;
        scenario.state.gates.insert(
            gate,
            Gate {
                building: None,
                open: true,
                door: true,
                position: [20.0, 0.0],
                ..Gate::default()
            },
        );
        scenario.history.insert(
            0,
            RewindFrame {
                gates: BTreeMap::from([(gate, false)]),
                ..RewindFrame::default()
            },
        );
        let mut game = scenario.start(seed, 10);
        interact(&mut game, C, 1, Some(Target::Gate(gate)));
        interact(&mut game, A, 1, Some(Target::Gate(gate)));
        let tick = game.step(&Combat::default()).unwrap();
        let rank = |actor| {
            (
                contest_score(seed, 1, 0x6761_7465_0000_0000, actor_word(actor)),
                actor,
            )
        };
        let expected_open = rank(A) < rank(C);
        let loser = if expected_open { C } else { A };
        assert!(has(
            &tick,
            Fact::Rejected {
                actor: loser,
                reason: Rejection::GateContested(gate)
            }
        ));
        assert_eq!(game.state().gates[&gate].open, expected_open);
    }
}

#[test]
fn gates_and_full_inventory_swaps_share_the_distance_tier() {
    for (gate_x, swap, bodied) in [
        (5.0, false, false),
        (35.0, true, false),
        (5.0, false, true),
        (35.0, true, true),
    ] {
        let mut scenario = Scenario::default();
        add_actor(&mut scenario, A, 0.0);
        cell(&mut scenario, A, 10, 0);
        let inventory = &mut scenario.state.actors.get_mut(&A).unwrap().inventory;
        let template = inventory.slots[0].unwrap();
        for (index, slot) in inventory.slots.iter_mut().enumerate().skip(1) {
            let id = ItemId(10 + index as u32);
            *slot = Some(CarriedItem {
                id,
                lineage: id,
                ..template
            });
        }
        let gate = GateId(0);
        scenario.state.gates.insert(
            gate,
            Gate {
                building: None,
                position: [gate_x, 0.0],
                door: true,
                ..Gate::default()
            },
        );
        let item = ItemId(20);
        scenario.state.items.insert(
            item,
            GroundItem {
                building: None,
                unplaced_at: if bodied { None } else { Some([20.0, 0.0]) },
                ..pending_item()
            },
        );
        if bodied {
            let mut spec = body(20.0);
            spec.params.kind = crate::physics::KIND_PROP;
            spec.params.groups = crate::physics::LOOT_GROUP << 16 | 1;
            scenario.body(BodyId::Item(item), spec);
        }

        let mut game = scenario.start(50, 10);
        assert_eq!(game.position(BodyId::Item(item)).is_some(), bodied);
        interact(&mut game, A, 1, None);
        let tick = game.step(&Combat::default()).unwrap();
        assert_eq!(
            has(
                &tick,
                Fact::Pickup {
                    actor: A,
                    item,
                    count: 1
                }
            ),
            swap
        );
        assert_eq!(
            has(
                &tick,
                Fact::GateChanged {
                    actor: A,
                    gate,
                    open: true
                }
            ),
            !swap
        );
        assert_eq!(game.state().items.contains_key(&item), !swap);
    }
}

#[test]
fn a_solid_dynamic_prop_blocks_a_close() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    let gate = GateId(0);
    scenario.state.gates.insert(
        gate,
        Gate {
            building: None,
            open: true,
            door: true,
            position: [20.0, 0.0],
            ..Gate::default()
        },
    );
    let mut door = body(20.0);
    door.params.kind = crate::physics::KIND_STATIC;
    door.shape = crate::physics::SHAPE_BOX;
    door.dimensions = [2.0, 5.0];
    scenario.body(BodyId::Gate(gate), door);
    let mut prop = body(20.0);
    prop.params.kind = crate::physics::KIND_PROP;
    scenario.body(BodyId::Prop(0), prop);
    let mut game = scenario.start(50, 10);
    interact(&mut game, A, 1, Some(Target::Gate(gate)));
    let tick = game.step(&Combat::default()).unwrap();
    assert!(has(
        &tick,
        Fact::Rejected {
            actor: A,
            reason: Rejection::GateOccupied(gate)
        }
    ));
    assert!(game.state().gates[&gate].open);
    assert_eq!(game.position(BodyId::Gate(gate)), None);
}

#[test]
fn a_bot_skips_open_doors_and_opens_a_closed_door_beyond_it() {
    let mut scenario = Scenario::default();
    let mut g = actor(Presence::Active);
    g.bot = true;
    scenario.state.actors.insert(A, g);
    scenario.body(BodyId::Actor(A), body(0.0));
    let (open_gate, shut_gate) = (GateId(0), GateId(1));
    scenario.state.gates.insert(
        open_gate,
        Gate {
            building: None,
            open: true,
            door: true,
            position: [30.0, 0.0],
            ..Gate::default()
        },
    );
    scenario.state.gates.insert(
        shut_gate,
        Gate {
            building: None,
            open: false,
            door: true,
            position: [70.0, 0.0],
            ..Gate::default()
        },
    );
    let mut game = scenario.start(50, 10);
    interact(&mut game, A, 1, None);
    let _tick = game.step(&Combat::default()).unwrap();
    assert!(game.state().gates[&shut_gate].open);
    assert!(game.state().gates[&open_gate].open);
}

#[test]
fn same_tick_door_close_commits_before_transit_placement() {
    let build = |close_gate: bool| {
        let mut scenario = Scenario::default();
        scenario.state.actors.insert(A, actor(Presence::Active));
        scenario.state.actors.insert(B, actor(Presence::Active));
        scenario.body(BodyId::Actor(A), {
            let mut s = body(0.0);
            s.params.pose[1] = 10.0;
            s
        });
        scenario.body(BodyId::Actor(B), {
            let mut s = body(100.0);
            s.params.pose[1] = 10.0;
            s
        });
        let gate = GateId(0);
        scenario.state.gates.insert(
            gate,
            Gate {
                building: None,
                open: true,
                door: true,
                position: [20.0, 10.0],
                ..Gate::default()
            },
        );
        let mut door = body(20.0);
        door.params.pose[1] = 10.0;
        door.params.kind = crate::physics::KIND_STATIC;
        door.shape = crate::physics::SHAPE_BOX;
        door.dimensions = [2.0, 5.0];
        scenario.body(BodyId::Gate(gate), door);
        let empty = &[0, 0, 0, 0, 0];
        scenario.sight(
            Arc::new(SightIndex::new(&[], empty, &[], &[0], empty)),
            Arc::new(GateSet::new(
                &[],
                &[0, 0],
                &[18.0, 5.0, 4.0, 10.0],
                &[0, 0, 1, 1, 0, 1, 0],
            )),
        );
        let destination = StationId(1);
        scenario.state.stations.insert(
            StationId(0),
            Station {
                kind: StationKind::Transit,
                position: [100.0, 10.0],
            },
        );
        scenario.state.stations.insert(
            destination,
            Station {
                kind: StationKind::Transit,
                position: [20.0, 10.0],
            },
        );
        let mut game = scenario.start(50, 10);
        if close_gate {
            interact(&mut game, A, 1, Some(Target::Gate(gate)));
        }
        submit(
            &mut game,
            B,
            1,
            1,
            Input {
                transit: Some(destination),
                ..Input::default()
            },
        );
        let tick = game.step(&Combat::default()).unwrap();
        assert!(has(
            &tick,
            Fact::TransitLanded {
                actor: B,
                destination
            }
        ));
        (
            game.state().gates[&gate].open,
            game.position(BodyId::Actor(B)).unwrap(),
        )
    };
    let (open_control, landed_open) = build(false);
    assert!(open_control);
    assert!(
        (landed_open[0] - 20.0).abs() < 0.01,
        "control lands at center when door stays open ({landed_open:?})"
    );
    let (open_after_close, landed_closed) = build(true);
    assert!(!open_after_close, "gate closes in Apply step 3");
    assert!(
        (landed_closed[0] - 20.0).abs() > 2.0,
        "transit placement in Apply step 4 avoids the newly closed door ({landed_closed:?})"
    );
}

#[test]
fn valid_transit_clears_velocity_and_tethers_and_records_warped_discontinuity() {
    let run = |use_transit: bool| {
        let mut scenario = Scenario::default();
        add_actor(&mut scenario, A, 50.0);
        scenario.state.actors.insert(B, actor(Presence::Active));
        let mut b_body = body(0.0);
        b_body.params.pose[3] = 100.0; // non-zero vx before solve/transit
        scenario.body(BodyId::Actor(B), b_body);
        scenario.state.hooks.insert(
            HookId(1),
            Hook {
                owner: B,
                expires_at: 60,
                phase: HookPhase::Pulling {
                    target: A,
                    length: 50.0,
                },
            },
        );
        let destination = StationId(1);
        scenario.state.stations.insert(
            StationId(0),
            Station {
                kind: StationKind::Transit,
                position: [0.0, 0.0],
            },
        );
        scenario.state.stations.insert(
            destination,
            Station {
                kind: StationKind::Transit,
                position: [400.0, 0.0],
            },
        );
        let mut game = scenario.start(50, 10);
        submit(
            &mut game,
            B,
            1,
            1,
            Input {
                movement: [1.0, 0.0],
                transit: use_transit.then_some(destination),
                ..Input::default()
            },
        );
        let tick = game.step(&Combat::default()).unwrap();
        let pose = game.bodies.pose(BodyId::Actor(B)).unwrap();
        (game, tick, pose, destination)
    };

    let (_control_game, _control_tick, control_pose, _) = run(false);
    assert!(
        control_pose.velocity[0] > 0.0,
        "control confirms nonzero linear velocity before transit ({:?})",
        control_pose.velocity
    );

    let (game, tick, pose, destination) = run(true);
    assert!(has(
        &tick,
        Fact::TransitLanded {
            actor: B,
            destination
        }
    ));
    assert!(
        game.state().hooks.is_empty(),
        "transit clears attached tethers"
    );
    assert!(
        tick.discontinuities
            .contains(&Discontinuity::Warped(BodyId::Actor(B))),
        "transit records Discontinuity::Warped"
    );
    assert!((pose.at[0] - 400.0).abs() < 0.01);
    assert_eq!(pose.velocity, [0.0, 0.0], "transit zeroes body velocity");
}

/// A contestant bot `A` with one charge at `bot` from a one-slot exit at the origin, and a gladiator `B`, played by a
/// person, at `x`. Bots see 620 units. A second, distant exit keeps the match open after an escape.
fn threatened_channel_scenario(bot: f64, x: f64) -> Scenario {
    let mut scenario = Scenario::default();
    scenario.planner(bots::Planner::new(
        bots::Settings {
            roster: vec![
                bots::RosterBot::new(A, false, true, 0),
                bots::RosterBot::new(B, false, true, 1),
            ],
            ..bots::Settings::default()
        },
        0.0,
        None,
    ));
    let mut record = actor(Presence::Active);
    record.bot = true;
    scenario.state.actors.insert(A, record);
    scenario.body(BodyId::Actor(A), body(bot));
    cell(&mut scenario, A, 10, 1);
    scenario.state.actors.insert(B, actor(Presence::Active));
    scenario.body(BodyId::Actor(B), body(x));
    scenario.state.exits = vec![
        Extraction {
            position: [0.0, 0.0],
            slots: 1,
        },
        Extraction {
            position: [5000.0, 0.0],
            slots: 1,
        },
    ];
    scenario
}

#[test]
fn a_bot_finishes_a_held_channel_when_a_threat_comes_into_sight_on_its_last_tick() {
    let rules = Combat::default();
    let run = |threat: bool| {
        // Just out of sight; walking in, it is seen from the tick the bot plans its channel's last one on.
        let mut game = threatened_channel_scenario(0.0, 640.0).start(50, 300);
        // With no threat in sight the bot presses E and holds still through the channel (B-03).
        let started = (0..20)
            .find_map(|_| {
                game.step_with_bots(&rules, Some(&rules)).unwrap();
                game.state.actors[&A].channel.map(|channel| channel.started)
            })
            .expect("the bot starts a channel");
        while game.tick + 1 < started + CHANNEL {
            let next = game.tick + 1;
            if threat && next + 4 >= started + CHANNEL {
                submit(
                    &mut game,
                    B,
                    next,
                    u64::from(next),
                    Input {
                        movement: [-1.0, 0.0],
                        ..Input::default()
                    },
                );
            }
            let tick = game.step_with_bots(&rules, Some(&rules)).unwrap();
            assert!(!escaped(&tick, A, ItemId(10)));
        }
        if threat {
            let seen = crate::math::distance(game.position(BodyId::Actor(B)).unwrap(), [0.0, 0.0]);
            assert!(seen < 620.0, "in sight before the last tick: {seen}");
        }
        let last = game.step_with_bots(&rules, Some(&rules)).unwrap();
        (escaped(&last, A, ItemId(10)), game.state.actors[&A].channel)
    };
    assert!(run(false).0, "a clear channel completes on this tick");
    // Firing and aiming do not interrupt a channel, so the bot holds still and finishes it (B-04, Corey 2026-12-03).
    assert!(run(true).0, "a channel completes under threat");
}

#[test]
fn a_threatened_bot_walking_into_an_exits_reach_starts_no_channel() {
    let rules = Combat::default();
    // Just outside the 65-unit reach; the gladiator is in sight but beyond the 170-unit flee radius.
    let mut game = threatened_channel_scenario(75.0, 330.0).start(50, 300);
    let mut closest = f64::INFINITY;
    for _ in 0..30 {
        let tick = game.step_with_bots(&rules, Some(&rules)).unwrap();
        assert!(
            !tick
                .changes
                .events
                .iter()
                .any(|event| matches!(event.fact, Fact::ChannelStarted { actor: A, .. }))
        );
        let at = game.position(BodyId::Actor(A)).unwrap();
        closest = closest.min(crate::math::distance(at, [0.0, 0.0]));
    }
    assert!(closest < 65.0, "the bot walked into reach: {closest}");
}

#[test]
fn under_threat_a_bot_in_reach_of_an_exit_and_a_closed_gate_opens_the_gate_and_starts_no_channel() {
    let rules = Combat::default();
    let mut scenario = threatened_channel_scenario(0.0, 210.0);
    scenario.state.gates.insert(
        GateId(0),
        Gate {
            building: None,
            open: false,
            locked: false,
            door: true,
            position: [10.0, 60.0],
        },
    );
    let mut game = scenario.start(50, 300);
    for _ in 0..5 {
        let tick = game.step_with_bots(&rules, Some(&rules)).unwrap();
        assert!(
            !tick
                .changes
                .events
                .iter()
                .any(|event| matches!(event.fact, Fact::ChannelStarted { actor: A, .. }))
        );
        assert!(game.state.actors[&A].channel.is_none());
    }
    assert!(game.state.gates[&GateId(0)].open, "E went to the gate");
}

/// A contestant at the origin and a closed door `distance` away, under `reaches`; whether one interact toggles it.
fn door_toggled(reaches: Reaches, distance: f64) -> bool {
    let mut scenario = Scenario::default();
    scenario.reaches(reaches);
    add_actor(&mut scenario, A, 0.0);
    let gate = GateId(0);
    scenario.state.gates.insert(
        gate,
        Gate {
            building: None,
            open: false,
            locked: false,
            door: true,
            position: [distance, 0.0],
        },
    );
    scenario.gate_box_body(gate, [distance - 5.0, -20.0, 10.0, 40.0]);
    let mut game = scenario.start(50, 300);
    interact(&mut game, A, 1, Some(Target::Gate(gate)));
    game.step(&Combat::default()).unwrap();
    game.state().gates[&gate].open
}

#[test]
fn an_edge_gate_reach_adds_the_actors_radius_and_a_centre_reach_does_not() {
    // The shipped gate reach is 85 from the centre; the contestant's hurt radius is 12, so from the edge it is 97.
    let edge = Reaches {
        basis: Basis::Edge,
        ..Reaches::default()
    };
    assert!(!door_toggled(Reaches::default(), 90.0), "centre: 90 > 85");
    assert!(door_toggled(edge, 90.0), "edge: 90 < 85 + 12");
    assert!(door_toggled(Reaches::default(), 84.0));
    assert!(door_toggled(edge, 96.0));
    assert!(
        !door_toggled(edge, 97.0),
        "the limit is exclusive, as it was"
    );
}

/// A gladiator bot at the origin, a closed door `distance` away, under `reaches`: whether the bot's first tick opens it.
fn bot_opens_door(reaches: Reaches, distance: f64) -> bool {
    let mut scenario = Scenario::default();
    scenario.reaches(reaches);
    scenario.planner(bots::Planner::new(
        bots::Settings {
            roster: vec![bots::RosterBot::new(B, false, true, 1)],
            ..bots::Settings::default()
        },
        0.0,
        None,
    ));
    let mut record = actor(Presence::Active);
    record.bot = true;
    scenario.state.actors.insert(B, record);
    scenario.body(BodyId::Actor(B), body(0.0));
    let gate = GateId(0);
    scenario.state.gates.insert(
        gate,
        Gate {
            building: None,
            open: false,
            locked: false,
            door: true,
            position: [distance, 0.0],
        },
    );
    scenario.gate_box_body(gate, [distance - 5.0, -20.0, 10.0, 40.0]);
    let mut game = scenario.start(50, 300);
    let rules = Combat::default();
    game.step_with_bots(&rules, Some(&rules)).unwrap();
    game.state().gates[&gate].open
}

#[test]
fn a_bot_uses_the_matchs_gate_reach() {
    // The shipped gate reach is 85 from the centre; with the gladiator's hurt radius of 23 it is 108 from the edge.
    let edge = Reaches {
        basis: Basis::Edge,
        ..Reaches::default()
    };
    assert!(bot_opens_door(Reaches::default(), 80.0), "centre: 80 < 85");
    assert!(!bot_opens_door(Reaches::default(), 95.0), "centre: 95 > 85");
    assert!(bot_opens_door(edge, 95.0), "edge: 95 < 108");
}
