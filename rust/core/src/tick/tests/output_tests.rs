//! 3c: what a completed tick sends out (27.2 Boundary). Every scenario in a test build also folds
//! each change list into the first snapshot and compares it with the match (`Match::step`).

use super::*;

fn add_actor(scenario: &mut Scenario, id: ActorId, x: f64) {
    scenario.state.actors.insert(id, actor(Presence::Active));
    scenario.body(BodyId::Actor(id), body(x));
}

fn add_loot(scenario: &mut Scenario, id: ItemId, x: f64) {
    scenario.state.items.insert(
        id,
        GroundItem {
            building: None,
            unplaced_at: None,
            ..pending_item()
        },
    );
    let mut spec = body(x);
    spec.params.kind = crate::physics::KIND_PROP;
    spec.params.groups = crate::physics::LOOT_GROUP << 16 | 1;
    scenario.body(BodyId::Item(id), spec);
}

fn observe(game: &mut Match, tick: Tick, observation: Observation) {
    assert!(game.submit(tick, Inbound::Observation(observation)));
}

#[test]
fn the_change_list_carries_only_what_changed_and_escapes_are_removals() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 10.0);
    add_actor(&mut scenario, C, 300.0);
    add_loot(&mut scenario, ItemId(5), 900.0);
    let cell = ItemId(10);
    scenario.state.actors.get_mut(&A).unwrap().inventory.slots[0] = Some(CarriedItem {
        id: cell,
        lineage: cell,
        equipment: Equipment {
            kind: EquipmentKind::Cell {
                charge: 100,
                capacity: 0,
            },
            quality: 1,
        },
    });
    scenario.state.exits = vec![Extraction {
        position: [0.0, 0.0],
        slots: 2,
    }];
    let mut game = scenario.start(50, 10);
    let mut rules = Combat::default();
    rules.interactions.channel_ticks = 1;
    submit(
        &mut game,
        C,
        1,
        1,
        Input {
            movement: [100.0, 0.0],
            ..Input::default()
        },
    );
    let moved = game.step(&rules).unwrap();
    // C's record is unchanged by moving; only its committed pose is listed.
    assert!(moved.changes.actors.is_empty());
    assert!(moved.changes.items.is_empty() && moved.changes.removed.is_empty());
    assert_eq!(
        moved.changes.poses.keys().copied().collect::<Vec<_>>(),
        [BodyId::Actor(C)]
    );
    assert!(moved.discontinuities.is_empty());

    submit(
        &mut game,
        A,
        2,
        2,
        Input {
            interact: true,
            target: Some(Target::Extraction),
            ..Input::default()
        },
    );
    game.step(&rules).unwrap();
    let escape = game.step(&rules).unwrap();
    assert!(
        escape.changes.events.iter().any(
            |event| matches!(event.fact, Fact::Escaped { actor: A, cell: c, .. } if c == cell)
        )
    );
    assert_eq!(escape.changes.actors[&A].presence, Presence::Escaped);
    assert_eq!(escape.changes.exits[0].slots, 1);
    assert_eq!(
        escape.discontinuities,
        [Discontinuity::Removed(BodyId::Actor(A))]
    );
    // The untouched ground item is in the snapshot but never in a change list.
    assert!(game.snapshot().state.items.contains_key(&ItemId(5)));
}

#[test]
fn death_drops_are_placed_and_the_dead_are_removed() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 25.0);
    add_actor(&mut scenario, C, 300.0);
    add_actor(&mut scenario, B, 0.0);
    scenario
        .state
        .actors
        .get_mut(&A)
        .unwrap()
        .vitals
        .health
        .current = 10.0;
    scenario.state.actors.get_mut(&B).unwrap().kit = Some(Kit::Warden);
    let dropped = ItemId(30);
    scenario.state.actors.get_mut(&A).unwrap().inventory.slots[0] = Some(CarriedItem {
        id: dropped,
        lineage: dropped,
        equipment: Equipment {
            kind: EquipmentKind::Cell {
                charge: 80,
                capacity: 0,
            },
            quality: 1,
        },
    });
    let mut game = scenario.start(50, 10);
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
    let tick = game.step(&Combat::default()).unwrap();
    assert_eq!(
        tick.discontinuities,
        [
            Discontinuity::Placed(BodyId::Item(dropped)),
            Discontinuity::Removed(BodyId::Actor(A)),
        ]
    );
    assert!(tick.changes.items.contains_key(&dropped));
    assert!(tick.changes.poses.contains_key(&BodyId::Item(dropped)));
}

#[test]
fn observations_are_recorded_inbound_and_written_at_intake() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 10.0);
    add_actor(&mut scenario, C, 300.0);
    let mut game = scenario.start(50, 10);
    observe(&mut game, 1, Observation::ViewLag { actor: A, ticks: 3 });
    observe(&mut game, 1, Observation::InputLead { actor: A, ticks: 2 });
    observe(&mut game, 1, Observation::Leave { actor: C });
    observe(
        &mut game,
        1,
        Observation::Teleport {
            body: BodyId::Actor(C),
            to: [500.0, 40.0],
        },
    );
    let tick = game.step(&Combat::default()).unwrap();
    // The recording frame keeps every observation in arrival order, as a command.
    let observed: Vec<_> = tick
        .inbound
        .iter()
        .filter(|entry| matches!(entry, Inbound::Observation(_)))
        .collect();
    assert_eq!(observed.len(), 4);
    assert_eq!(tick.changes.actors[&A].view_lag, 3);
    assert!(tick.changes.actors[&C].bot);
    assert_eq!(
        tick.discontinuities,
        [
            Discontinuity::Warped(BodyId::Actor(C)),
            Discontinuity::DevWarped {
                body: BodyId::Actor(C),
                request: 0
            }
        ]
    );
    assert_eq!(tick.changes.poses[&BodyId::Actor(C)].at, [500.0, 40.0]);

    // The bot spent a high sequence; a connection taking the seat back numbers from the start.
    super::submit(&mut game, C, 2, 90, Input::default());
    game.step(&Combat::default()).unwrap();
    assert_eq!(game.acknowledged(C), Some(90));
    observe(
        &mut game,
        3,
        Observation::Join {
            actor: C,
            kit: None,
            bot_label: None,
        },
    );
    super::submit(&mut game, C, 3, 0, Input::default());
    let joined = game.step(&Combat::default()).unwrap();
    assert!(!joined.changes.actors[&C].bot);
    assert_eq!(game.acknowledged(C), Some(0));
}

#[test]
fn a_teleport_onto_another_actor_is_refused() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 10.0);
    add_actor(&mut scenario, C, 300.0);
    let mut game = scenario.start(50, 10);
    observe(
        &mut game,
        1,
        Observation::Teleport {
            body: BodyId::Actor(C),
            to: [10.5, 0.0],
        },
    );
    let tick = game.step(&Combat::default()).unwrap();
    // Recorded as it arrived, but nothing warped: the old dev rule's occupancy refusal (24).
    assert_eq!(tick.inbound.len(), 1);
    assert!(tick.discontinuities.is_empty());
    assert!(game.position(BodyId::Actor(C)).unwrap()[0] > 250.0);
}

#[test]
fn a_teleport_tangent_to_a_wall_stands_and_one_into_it_is_refused() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 10.0);
    // A wall whose west face is at x = 100; the test bodies have radius 1.
    scenario.static_box(0, [100.0, -50.0, 20.0, 100.0], true);
    let mut game = scenario.start(50, 10);
    let warp = |game: &mut Match, tick: Tick, x: f64| {
        observe(
            game,
            tick,
            Observation::Teleport {
                body: BodyId::Actor(A),
                to: [x, 0.0],
            },
        );
        !game
            .step(&Combat::default())
            .unwrap()
            .discontinuities
            .is_empty()
    };
    // Exactly one radius from the face is legal, as `canOccupy` allows; half a radius in is not.
    assert!(warp(&mut game, 1, 99.0));
    assert!(!warp(&mut game, 2, 99.5));
}

/// A 20 x 10 discovery grid with one door of `gate_box`, as a sample reads it.
fn discovery_parts(
    gate_box: [f64; 4],
) -> (
    crate::discovery::DiscoveryMap,
    crate::sight::SightIndex,
    crate::sight::GateSet,
) {
    let empty_grid = [0, 0, 0, 0, 0];
    let [x, y, w, h] = gate_box;
    let edges = [
        x,
        y,
        x + w,
        y,
        x + w,
        y,
        x + w,
        y + h,
        x + w,
        y + h,
        x,
        y + h,
        x,
        y + h,
        x,
        y,
    ];
    let (cols, rows) = (20, 10);
    let map = crate::discovery::DiscoveryMap::new(
        &[cols as f64, rows as f64, 192.0, 1200.0, 800.0, 4000.0],
        &vec![1; cols * rows],
        &[],
        &[],
        &[],
        &[],
    );
    (
        map,
        crate::sight::SightIndex::new(&[], &empty_grid, &[], &[0], &empty_grid),
        crate::sight::GateSet::new(&edges, &[0, 4], &gate_box, &empty_grid),
    )
}

fn discovery_scenario(scenario: &mut Scenario, gate_box: [f64; 4]) {
    let [x, y, w, h] = gate_box;
    let (map, sight, gates) = discovery_parts(gate_box);
    scenario.discovery(map, sight, gates);
    scenario.state.gates.insert(
        GateId(0),
        Gate {
            building: None,
            open: false,
            locked: true,
            door: true,
            position: [x + w / 2.0, y + h / 2.0],
        },
    );
}

#[test]
fn humans_learn_the_view_window_and_bots_also_remember_what_they_see() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, C, 100.0);
    add_actor(&mut scenario, A, 2000.0);
    scenario.state.actors.get_mut(&C).unwrap().bot = true;
    let item = ItemId(7);
    add_loot(&mut scenario, item, 400.0);
    // Map loot awaiting its body is still a record at its stored spot, which a sample sees (#1301).
    let bodiless = ItemId(8);
    scenario.state.items.insert(
        bodiless,
        GroundItem {
            building: Some(0),
            unplaced_at: Some([500.0, 0.0]),
            ..pending_item()
        },
    );
    discovery_scenario(&mut scenario, [600.0, -20.0, 10.0, 40.0]);
    let mut game = scenario.start(50, 30);
    let rules = Combat::default();

    // The opening discovery, before tick 1: each active contestant has sampled where it starts.
    // A human learns the view window's geometry only.
    let human = game.memory(A).unwrap();
    assert!(human.discovered.contains(&(2000 / 192)));
    assert!(human.seen.is_empty() && human.items.is_empty() && human.gates.is_empty());
    assert_eq!(human.revision, 1);
    // A bot also learns with line of sight: cells, items in sight and doors.
    let bot = game.memory(C).unwrap();
    assert!(bot.discovered.contains(&0) && bot.seen.contains(&0) && bot.surveyed.contains(&0));
    assert_eq!(bot.items[&item].item.loot, game.state().items[&item].loot);
    assert_eq!(bot.items[&item].item.building, None);
    assert_eq!(bot.items[&bodiless].at, [500.0, 0.0]);
    assert_eq!(bot.items[&bodiless].item.building, Some(0));
    assert_eq!(
        bot.gates[&GateId(0)],
        DoorMemory {
            open: false,
            locked: true
        }
    );

    // A, canonical index 1, samples again at tick 9 and learns nothing new from where it stands.
    while game.step(&rules).unwrap().tick < 10 {}
    assert_eq!(game.memory(A).unwrap().revision, 1);

    // Once the item is gone, the next sample sees its spot empty and forgets it.
    observe(
        &mut game,
        11,
        Observation::Teleport {
            body: BodyId::Item(item),
            to: [4000.0, 0.0],
        },
    );
    while game.step(&rules).unwrap().tick < 20 {}
    let bot = game.memory(C).unwrap();
    assert!(!bot.items.contains_key(&item));
    assert_eq!(bot.items[&bodiless].item.building, Some(0));

    // Tick 30 is C's next scheduled sample, but the terminal check strands C first.
    observe(
        &mut game,
        30,
        Observation::Teleport {
            body: BodyId::Actor(C),
            to: [3600.0, 0.0],
        },
    );
    while game.step(&rules).unwrap().tick < 29 {}
    let before_finish = game.memory(C).unwrap().clone();
    let finished = game.step(&rules).unwrap();
    assert_eq!(finished.tick, 30);
    assert!(
        finished
            .discontinuities
            .contains(&Discontinuity::DevWarped {
                body: BodyId::Actor(C),
                request: 0,
            })
    );
    assert_eq!(game.state().actors[&C].presence, Presence::Stranded);
    assert!(finished.discovery.samples.is_empty());
    assert_eq!(game.memory(C), Some(&before_finish));
}

#[test]
fn a_bot_learns_whether_an_exit_is_spent_only_by_seeing_it() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, C, 100.0);
    add_actor(&mut scenario, A, 2000.0);
    scenario.state.actors.get_mut(&C).unwrap().bot = true;
    discovery_scenario(&mut scenario, [600.0, -20.0, 10.0, 40.0]);
    // A spent exit and a free one in reach, and a spent one beyond it (15: as doors are learned).
    scenario.state.exits = [([300.0, 0.0], 0), ([900.0, 200.0], 1), ([3000.0, 0.0], 0)]
        .into_iter()
        .map(|(position, slots)| Extraction { position, slots })
        .collect();
    let game = scenario.start(50, 30);
    let bot = game.memory(C).unwrap();
    assert_eq!(bot.exits, BTreeMap::from([(0, true), (1, false)]));
    // A human learns only the view window: no line-of-sight state.
    assert!(game.memory(A).unwrap().exits.is_empty());
}

#[test]
fn an_exit_spent_out_of_sight_stays_open_in_memory_until_it_is_seen_again() {
    // Exits are learned elements, as doors are (22.6.2): only a sample that sees one updates what is known of it.
    let (map, sight, gates) = discovery_parts([600.0, -20.0, 10.0, 40.0]);
    let mut sampler = super::discovery::Sampler::new(map, sight, gates);
    let mut state = State {
        exits: vec![
            Extraction {
                position: [300.0, 0.0],
                slots: 1,
            },
            Extraction {
                position: [3000.0, 0.0],
                slots: 1,
            },
        ],
        ..State::default()
    };
    let ground = super::discovery::Ground::default();
    let mut memory = Memory::default();
    let (near, away) = ([100.0, 0.0], [3000.0, 200.0]);
    let mut sample = |eye: Point, state: &State, memory: &mut Memory| {
        sampler.sample(memory, eye, true, state, &ground);
    };

    sample(near, &state, &mut memory);
    assert_eq!(memory.exits, BTreeMap::from([(0, false)]), "seen open");
    let revision = memory.revision;
    // Someone escapes through exit 0 while the bot looks elsewhere: it learns exit 1, and keeps exit 0 as last seen.
    state.exits[0].slots = 0;
    sample(away, &state, &mut memory);
    assert_eq!(
        memory.exits,
        BTreeMap::from([(0, false), (1, false)]),
        "out of sight, exit 0 is kept as last seen"
    );
    assert_eq!(memory.revision, revision + 1, "learning exit 1 is a change");
    sample(near, &state, &mut memory);
    assert_eq!(
        memory.exits,
        BTreeMap::from([(0, true), (1, false)]),
        "seen again, exit 0 is known spent"
    );
    assert_eq!(memory.revision, revision + 2);
}

#[test]
fn a_shot_is_heard_in_its_tick_events_and_reaches_listeners_after_it() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 100.0);
    add_actor(&mut scenario, C, 400.0);
    add_actor(&mut scenario, B, 5000.0);
    let pistol = ItemId(3);
    scenario.state.actors.get_mut(&A).unwrap().inventory.slots[0] = Some(CarriedItem {
        id: pistol,
        lineage: pistol,
        equipment: Equipment {
            kind: EquipmentKind::Firearm {
                kind: WeaponKind::Pistol,
                rounds: 5,
            },
            quality: 1,
        },
    });
    let mut game = scenario.start(50, 60);
    let mut rules = Combat::default();
    rules.rules.hearing = Some(Hearing {
        ticks: 40,
        width: 8000.0,
        height: 2000.0,
        cell_size: 160.0,
    });
    for kind in [WeaponKind::Pistol, WeaponKind::Rifle, WeaponKind::Shotgun] {
        rules.items.catalogue.weapon_mut(kind).hearing_range = 1000.0;
    }
    let shoot = |game: &mut Match, tick| {
        submit(
            game,
            A,
            tick,
            u64::from(tick),
            Input {
                attack: true,
                aim: Some(-std::f64::consts::FRAC_PI_2),
                ..Input::default()
            },
        );
    };
    shoot(&mut game, 1);
    assert!(
        game.heard(C).is_empty(),
        "nothing is heard before the shot's tick"
    );
    let shot = game.step(&rules).unwrap();
    let heard: Vec<_> = shot
        .changes
        .events
        .iter()
        .filter_map(|event| match event.fact {
            Fact::Heard {
                listener,
                at,
                until,
            } => Some((listener, at.position(), until)),
            _ => None,
        })
        .collect();
    // The shooter's cell centre, to the one listener in range; not the shooter or the far gladiator.
    assert_eq!(heard, [(C, [80.0, 80.0], 41)]);
    let cue = Cue {
        at: [80.0, 80.0],
        tick: 1,
        until: 41,
    };
    assert_eq!(game.heard(C), [cue]);
    assert!(game.heard(B).is_empty());

    // A repeat from the same cell refreshes the one cue.
    let ready = game.state().actors[&A].deadlines.weapon_ready_at;
    while game.step(&rules).unwrap().tick + 1 < ready {}
    shoot(&mut game, ready);
    game.step(&rules).unwrap();
    assert_eq!(
        game.heard(C),
        [Cue {
            tick: ready,
            until: ready + 40,
            ..cue
        }]
    );
    while game.step(&rules).unwrap().tick < ready + 40 {}
    assert!(game.heard(C).is_empty(), "the cue fades");
}

#[test]
fn teleport_ordinals_include_refusals_and_join_only_changes_supplied_kit() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 10.0);
    add_actor(&mut scenario, C, 300.0);
    scenario.state.actors.get_mut(&C).unwrap().kit = Some(Kit::Warden);
    let mut game = scenario.start(50, 10);
    observe(
        &mut game,
        1,
        Observation::Join {
            actor: C,
            kit: None,
            bot_label: None,
        },
    );
    observe(
        &mut game,
        1,
        Observation::Teleport {
            body: BodyId::Actor(C),
            to: [10.5, 0.0],
        },
    );
    observe(&mut game, 1, Observation::ViewLag { actor: C, ticks: 2 });
    observe(
        &mut game,
        1,
        Observation::Teleport {
            body: BodyId::Actor(C),
            to: [500.0, 40.0],
        },
    );
    observe(
        &mut game,
        1,
        Observation::Teleport {
            body: BodyId::Actor(C),
            to: [600.0, 40.0],
        },
    );
    let tick = game.step(&Combat::default()).unwrap();
    assert_eq!(tick.changes.actors[&C].kit, Some(Kit::Warden));
    assert_eq!(
        tick.discontinuities,
        [
            Discontinuity::Warped(BodyId::Actor(C)),
            Discontinuity::DevWarped {
                body: BodyId::Actor(C),
                request: 1
            },
            Discontinuity::DevWarped {
                body: BodyId::Actor(C),
                request: 2
            }
        ]
    );
    observe(
        &mut game,
        2,
        Observation::Join {
            actor: C,
            kit: Some(Kit::Hook),
            bot_label: None,
        },
    );
    let tick = game.step(&Combat::default()).unwrap();
    assert_eq!(tick.changes.actors[&C].kit, Some(Kit::Hook));
}

#[test]
fn teleport_clear_sees_same_tick_prop_warp_and_ignores_containers() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    let mut prop = body(100.0);
    prop.params.kind = crate::physics::KIND_PROP;
    prop.params.groups = (crate::physics::PROP_GROUP << 16) | 0x0007;
    scenario.body(BodyId::Prop(0), prop);
    let mut case = body(200.0);
    case.params.kind = crate::physics::KIND_PROP;
    case.params.groups = (crate::physics::PROP_GROUP << 16) | 0x0007;
    scenario.body(BodyId::Container(ContainerId(0)), case);
    let mut game = scenario.start(50, 10);

    // Move prop off 100 and warp A to 100 in the same tick: A succeeds, then container at 200 also allows A.
    observe(
        &mut game,
        1,
        Observation::Teleport {
            body: BodyId::Prop(0),
            to: [150.0, 0.0],
        },
    );
    observe(
        &mut game,
        1,
        Observation::Teleport {
            body: BodyId::Actor(A),
            to: [100.0, 0.0],
        },
    );
    let tick1 = game.step(&Combat::default()).unwrap();
    assert!(
        tick1
            .discontinuities
            .contains(&Discontinuity::Warped(BodyId::Actor(A)))
    );

    // Moving prop onto 250 and warping A onto 250 in the same tick refuses A; warping A onto container at 200 succeeds.
    observe(
        &mut game,
        2,
        Observation::Teleport {
            body: BodyId::Prop(0),
            to: [250.0, 0.0],
        },
    );
    observe(
        &mut game,
        2,
        Observation::Teleport {
            body: BodyId::Actor(A),
            to: [250.0, 0.0],
        },
    );
    let tick2 = game.step(&Combat::default()).unwrap();
    assert!(
        !tick2
            .discontinuities
            .contains(&Discontinuity::Warped(BodyId::Actor(A)))
    );

    observe(
        &mut game,
        3,
        Observation::Teleport {
            body: BodyId::Actor(A),
            to: [200.0, 0.0],
        },
    );
    let tick3 = game.step(&Combat::default()).unwrap();
    assert!(
        tick3
            .discontinuities
            .contains(&Discontinuity::Warped(BodyId::Actor(A)))
    );
}
