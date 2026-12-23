use super::*;
use crate::physics::{KIND_PROP, SHAPE_BOX};

const CASE: ContainerId = ContainerId(0);
const WEAPONS: [f64; 6] = [0.0, 1.0, 0.0, 0.0, 0.0, 0.0];

fn add_actor(scenario: &mut Scenario, id: ActorId, x: f64) {
    scenario.state.actors.insert(id, actor(Presence::Active));
    scenario.body(BodyId::Actor(id), body(x));
}

/// A closed container at `x` that rolls from the default catalogue, with a body shaped like a placeholder case.
fn add_container(scenario: &mut Scenario, id: ContainerId, x: f64, weights: [f64; 6], label: &str) {
    scenario.state.containers.insert(
        id,
        Container {
            kind: ContainerKind::GunCase,
            opened: false,
            roll: ContainerRoll {
                key: format!("case-{}", id.0),
                weights,
                labels: vec![label.to_owned()],
            },
        },
    );
    let mut case = body(x);
    case.params.kind = KIND_PROP;
    case.params.groups = (0x0004 << 16) | 0x0007;
    case.params.material = [4.0, 0.5, 0.0];
    case.shape = SHAPE_BOX;
    case.dimensions = [18.0, 8.0];
    scenario.body(BodyId::Container(id), case);
}

fn add_trunk(scenario: &mut Scenario, at: Point, common: bool) {
    scenario.state.containers.insert(
        CASE,
        Container {
            kind: ContainerKind::Trunk {
                at,
                normal: [-1., 0.],
            },
            opened: false,
            roll: ContainerRoll {
                key: "sedan".into(),
                weights: if common {
                    [1.0, 0.0, 0.0, 0.0, 0.0, 0.0]
                } else {
                    WEAPONS
                },
                labels: vec![if common { "common" } else { "weapon" }.into()],
            },
        },
    );
}

fn open(game: &mut Match, actor: ActorId, tick: Tick, target: Option<Target>) {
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

fn opened(tick: &CompletedTick) -> Vec<(ActorId, ContainerId)> {
    tick.changes
        .events
        .iter()
        .filter_map(|event| match event.fact {
            Fact::ContainerOpened { actor, container } => Some((actor, container)),
            _ => None,
        })
        .collect()
}

fn rejected(tick: &CompletedTick, actor: ActorId, target: Option<Target>) -> bool {
    tick.changes.events.iter().any(|event| {
        event.fact
            == Fact::Rejected {
                actor,
                reason: Rejection::Interaction(target),
            }
    })
}

#[test]
fn a_contestant_opens_a_container_and_its_roll_lands_as_a_ground_item() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    add_container(&mut scenario, CASE, 55.0, WEAPONS, "weapon");
    let mut game = scenario.start(50, 10);
    assert!(game.snapshot().poses[&BodyId::Container(CASE)].sleeping);
    open(&mut game, A, 1, None);
    let tick = game.step(&Combat::default()).unwrap();
    assert_eq!(opened(&tick), vec![(A, CASE)]);
    assert!(game.state().containers[&CASE].opened);
    assert!(tick.changes.containers[&CASE].opened);
    // The roll is a firearm at the container's place, and the placement admits its body in the next tick.
    let [(&id, item)] = game.state().items.iter().collect::<Vec<_>>()[..] else {
        panic!("one ground item");
    };
    let at = tick.solved.position(BodyId::Container(CASE)).unwrap();
    assert_eq!(item.unplaced_at, Some(at));
    let Loot::Equipment(Equipment {
        kind: EquipmentKind::Firearm { rounds, .. },
        quality,
    }) = item.loot
    else {
        panic!("a weapon: {:?}", item.loot);
    };
    assert_eq!((rounds > 0, quality), (true, 1));
    assert!(tick.changes.events.iter().any(|event| event.fact
        == Fact::Placed {
            source: Entity::Container(CASE),
            placed: Entity::Item(id)
        }));
    game.step(&Combat::default()).unwrap();
    assert!(!game.snapshot().poses[&BodyId::Item(id)].sleeping);
    assert_eq!(game.state().items[&id].unplaced_at, None);
}

#[test]
fn an_opened_container_stays_and_cannot_be_opened_again() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    add_container(&mut scenario, CASE, 55.0, WEAPONS, "weapon");
    let mut game = scenario.start(50, 10);
    open(&mut game, A, 1, None);
    game.step(&Combat::default()).unwrap();
    for (tick, target) in [(2, Some(Target::Container(CASE))), (3, None)] {
        open(&mut game, A, tick, target);
        let result = game.step(&Combat::default()).unwrap();
        assert!(opened(&result).is_empty());
        assert!(rejected(&result, A, target));
        assert_eq!(game.state().items.len(), 1);
    }
    assert!(game.position(BodyId::Container(CASE)).is_some());
}

#[test]
fn a_trunk_rejects_the_wrong_side_and_consumes_an_empty_roll_once() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 40.0);
    add_actor(&mut scenario, C, -40.0);
    add_trunk(&mut scenario, [0., 0.], true);
    let mut game = scenario.start(50, 10);
    let target = Some(Target::Container(CASE));
    open(&mut game, A, 1, target);
    open(&mut game, C, 1, None);
    let tick = game.step(&Combat::default()).unwrap();
    assert!(rejected(&tick, A, target));
    assert_eq!(opened(&tick), vec![(C, CASE)]);
    assert!(game.state().items.is_empty());
    open(&mut game, C, 2, target);
    assert!(opened(&game.step(&Combat::default()).unwrap()).is_empty());
}

// Offset the box so it clips the loot disk while leaving the ray to the marker clear.
fn obstruct_spill(scenario: &mut Scenario, [x, y]: Point) {
    let mut obstruction = body(x);
    obstruction.params.pose[1] = y + 8.0;
    obstruction.params.kind = KIND_PROP;
    obstruction.params.groups = (0x0004 << 16) | 0x0007;
    obstruction.shape = SHAPE_BOX;
    obstruction.dimensions = [4.0, 4.0];
    scenario.body(BodyId::Prop(0), obstruction);
}

#[test]
fn a_trunk_with_a_blocked_spill_rejects_an_in_range_interaction() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    add_trunk(&mut scenario, [55., 0.], false);
    obstruct_spill(&mut scenario, [26., 0.]);
    let mut game = scenario.start(50, 10);
    let target = Some(Target::Container(CASE));
    open(&mut game, A, 1, target);
    let tick = game.step(&Combat::default()).unwrap();
    assert!(rejected(&tick, A, target));
    assert!(!game.state().containers[&CASE].opened);
    assert!(game.state().items.is_empty());
}

#[test]
fn a_contested_trunk_spills_once_behind_the_face_in_either_submission_order() {
    let run = |order: [ActorId; 2]| {
        let mut scenario = Scenario::default();
        add_actor(&mut scenario, A, 0.);
        add_actor(&mut scenario, C, 10.);
        add_trunk(&mut scenario, [55., 0.], false);
        let mut game = scenario.start(50, 10);
        for id in order {
            open(&mut game, id, 1, Some(Target::Container(CASE)));
        }
        let tick = game.step(&Combat::default()).unwrap();
        assert_eq!(opened(&tick).len(), 1);
        assert_eq!(game.state().items.len(), 1);
        let item = game.state().items.values().next().unwrap();
        assert_eq!(item.unplaced_at, Some([26., 0.]));
        (opened(&tick), item.loot)
    };
    assert_eq!(run([A, C]), run([C, A]));
}

#[test]
fn a_gladiator_cannot_open_one_and_a_distant_contestant_cannot_either() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, B, 0.0);
    add_actor(&mut scenario, A, -200.0);
    add_container(&mut scenario, CASE, 55.0, WEAPONS, "weapon");
    let mut game = scenario.start(50, 10);
    let target = Some(Target::Container(CASE));
    open(&mut game, B, 1, target);
    open(&mut game, A, 1, target);
    let tick = game.step(&Combat::default()).unwrap();
    assert!(opened(&tick).is_empty());
    assert!(rejected(&tick, B, target) && rejected(&tick, A, target));
    assert!(!game.state().containers[&CASE].opened);
    assert!(game.state().items.is_empty());
}

#[test]
fn two_contestants_in_one_tick_leave_one_winner_the_same_every_run() {
    let run = |seed| {
        let mut scenario = Scenario::default();
        add_actor(&mut scenario, A, 0.0);
        add_actor(&mut scenario, C, 10.0);
        add_container(&mut scenario, CASE, 55.0, WEAPONS, "weapon");
        let mut game = scenario.start(seed, 10);
        let target = Some(Target::Container(CASE));
        open(&mut game, A, 1, target);
        open(&mut game, C, 1, target);
        let tick = game.step(&Combat::default()).unwrap();
        let winners = opened(&tick);
        assert_eq!(winners.len(), 1);
        let loser = if winners[0].0 == A { C } else { A };
        assert!(rejected(&tick, loser, target));
        assert_eq!(game.state().items.len(), 1);
        winners[0].0
    };
    let winners: Vec<_> = (0..16).map(run).collect();
    assert_eq!(winners, (0..16).map(run).collect::<Vec<_>>());
    assert!(winners.contains(&A) && winners.contains(&C));
}

#[test]
fn an_empty_roll_opens_the_container_and_places_nothing() {
    for (weights, label) in [([0.0; 6], "weapon"), (WEAPONS, "nothing-carries-this")] {
        let mut scenario = Scenario::default();
        add_actor(&mut scenario, A, 0.0);
        add_container(&mut scenario, CASE, 55.0, weights, label);
        let mut game = scenario.start(50, 10);
        open(&mut game, A, 1, None);
        let tick = game.step(&Combat::default()).unwrap();
        assert_eq!(opened(&tick), vec![(A, CASE)]);
        assert!(game.state().items.is_empty());
    }
}

#[test]
fn an_impulse_moves_a_container_and_it_is_no_solid_prop() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, -300.0);
    add_container(&mut scenario, CASE, 0.0, WEAPONS, "weapon");
    let mut prop = body(500.0);
    prop.params.kind = KIND_PROP;
    prop.shape = SHAPE_BOX;
    prop.dimensions = [18.0, 8.0];
    scenario.body(BodyId::Prop(0), prop);
    let mut game = scenario.start(50, 10);
    // Only the crate is a solid prop: the container is in none of the sight, hook or placement lists.
    assert_eq!(game.bodies.before_solve().solid_props.len(), 1);
    game.carried.push(Carried::Impulse {
        body: BodyId::Container(CASE),
        impulse: [400.0, 0.0],
    });
    let tick = game.step(&Combat::default()).unwrap();
    assert!(tick.changes.poses.contains_key(&BodyId::Container(CASE)));
    assert!(game.position(BodyId::Container(CASE)).unwrap()[0] > 0.0);
}

#[test]
fn a_case_pushed_into_an_open_gate_keeps_it_from_closing() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    let gate = GateId(0);
    scenario.state.gates.insert(
        gate,
        Gate {
            building: None,
            open: true,
            door: true,
            position: [70.0, 0.0],
            ..Gate::default()
        },
    );
    let mut door = body(70.0);
    door.params.kind = crate::physics::KIND_STATIC;
    door.shape = SHAPE_BOX;
    door.dimensions = [2.0, 20.0];
    scenario.body(BodyId::Gate(gate), door);
    // The case lies across the doorway: not a solid prop, but a body the closing door would pass through.
    add_container(&mut scenario, CASE, 70.0, WEAPONS, "weapon");
    let mut game = scenario.start(50, 10);
    open(&mut game, A, 1, Some(Target::Gate(gate)));
    let tick = game.step(&Combat::default()).unwrap();
    assert!(tick.changes.events.iter().any(|event| event.fact
        == Fact::Rejected {
            actor: A,
            reason: Rejection::GateOccupied(gate)
        }));
    assert!(game.state().gates[&gate].open);
}

fn bot_scenario(buildings: &[f64]) -> Scenario {
    bot_scenario_under(buildings, &[])
}

/// A bot beside the given fallback buildings (`id, x, y, w, h`) and tree crowns (`x, y, radius, reveal`).
fn bot_scenario_under(buildings: &[f64], crowns: &[f64]) -> Scenario {
    let mut scenario = Scenario::default();
    let map = crate::discovery::DiscoveryMap::new(
        &[4.0, 4.0, 192.0, 1200.0, 800.0, 4000.0],
        &[1; 16],
        &[],
        &[],
        buildings,
        crowns,
    );
    let covers = map.covers();
    let grid = [0; 5];
    scenario
        .bounds([0.0, 0.0], [768.0, 768.0])
        .discovery(
            map,
            crate::sight::SightIndex::new(&[], &grid, &[], &[0], &grid),
            crate::sight::GateSet::new(&[], &[0], &[], &grid),
        )
        .planner(bots::Planner::new(
            bots::Settings {
                roster: vec![bots::RosterBot::new(A, false, true, 0)],
                ..bots::Settings::default()
            },
            0.0,
            Some(covers),
        ));
    let mut bot = actor(Presence::Active);
    bot.bot = true;
    scenario.state.actors.insert(A, bot);
    let mut start = body(96.0);
    start.params.pose[1] = 96.0;
    start.dimensions[0] = 14.0;
    scenario.body(BodyId::Actor(A), start);
    scenario
}

fn bot_attempted_trunk(tick: &CompletedTick) -> bool {
    let mut inputs = tick.inbound.iter().filter_map(|row| match row {
        Inbound::Command(Command {
            actor: A,
            source: CommandSource::Bot,
            input,
            ..
        }) => Some(input),
        _ => None,
    });
    let input = inputs.next().expect("missing bot command for A");
    assert!(inputs.next().is_none(), "multiple bot commands for A");
    input.interact && input.target == Some(Target::Container(CASE))
}

#[test]
fn a_bot_does_not_attempt_a_trunk_with_a_visible_blocked_spill() {
    let mut scenario = bot_scenario(&[]);
    add_trunk(&mut scenario, [190., 96.], false);
    obstruct_spill(&mut scenario, [161., 96.]);
    let mut game = scenario.start(50, 200);
    let rules = Combat::default();
    for _ in 0..100 {
        let spill = game.memory[&A].containers[&CASE].kind.spill().unwrap();
        assert!(
            game.bodies
                .overlaps_solid_prop(placement::LOOT_RADIUS, spill)
        );
        assert!(bots::sees_only_solid_prop(&game, &rules, A));
        let tick = game.step_with_bots(&rules, Some(&rules)).unwrap();
        assert!(!bot_attempted_trunk(&tick));
        assert!(opened(&tick).is_empty());
        assert!(!rejected(&tick, A, Some(Target::Container(CASE))));
    }
    assert!(!game.state().containers[&CASE].opened);
}

#[test]
fn a_bot_discovers_and_opens_a_static_trunk_without_a_case_body() {
    let mut scenario = bot_scenario(&[]);
    add_trunk(&mut scenario, [190., 96.], false);
    let mut game = scenario.start(50, 200);
    assert!(game.memory[&A].containers.contains_key(&CASE));
    let rules = Combat::default();
    for _ in 0..100 {
        let tick = game.step_with_bots(&rules, Some(&rules)).unwrap();
        if opened(&tick) == vec![(A, CASE)] {
            assert!(bot_attempted_trunk(&tick));
            return;
        }
    }
    panic!("bot failed to reach the trunk");
}

#[test]
fn a_bot_walks_into_reach_of_a_seen_case_and_leaves_a_concealed_case_closed() {
    let hidden = ContainerId(1);
    // A crown over the hidden case, whose reach stops short of the bot and of the seen case.
    let mut scenario = bot_scenario_under(&[], &[135.0, 105.0, 12.0, 16.0]);
    for (id, x, y) in [(CASE, 190.0, 65.0), (hidden, 135.0, 105.0)] {
        add_container(&mut scenario, id, x, WEAPONS, "weapon");
        scenario
            .body_specs
            .get_mut(&BodyId::Container(id))
            .unwrap()
            .params
            .pose[1] = y;
    }
    let mut game = scenario.start(50, 200);
    assert!(game.memory[&A].containers.contains_key(&CASE));
    assert!(!game.memory[&A].containers.contains_key(&hidden));
    let mut events = Vec::new();
    for _ in 0..100 {
        let rules = Combat::default();
        let tick = game.step_with_bots(&rules, Some(&rules)).unwrap();
        events.extend(opened(&tick));
        if !events.is_empty() {
            assert_eq!(
                tick.solved.position(BodyId::Container(CASE)),
                Some([190.0, 65.0])
            );
            break;
        }
    }
    assert_eq!(events, vec![(A, CASE)]);
}

#[test]
fn a_bot_outside_a_roof_sees_and_opens_a_case_under_it() {
    let mut scenario = bot_scenario(&[1.0, 175.0, 50.0, 40.0, 30.0]);
    add_container(&mut scenario, CASE, 190.0, WEAPONS, "weapon");
    scenario
        .body_specs
        .get_mut(&BodyId::Container(CASE))
        .unwrap()
        .params
        .pose[1] = 65.0;
    let mut game = scenario.start(50, 200);
    assert!(
        game.memory[&A].containers.contains_key(&CASE),
        "seen from outside at the first sample"
    );
    let rules = Combat::default();
    let events = (0..100)
        .map(|_| opened(&game.step_with_bots(&rules, Some(&rules)).unwrap()))
        .find(|events| !events.is_empty());
    assert_eq!(events, Some(vec![(A, CASE)]));
}

#[test]
fn a_bot_opens_a_seen_starred_case_before_a_closer_ordinary_case() {
    let starred = ContainerId(1);
    let mut scenario = bot_scenario(&[]);
    for (id, x, y) in [(CASE, 132.0, 125.0), (starred, 192.0, 65.0)] {
        add_container(&mut scenario, id, x, WEAPONS, "weapon");
        scenario
            .body_specs
            .get_mut(&BodyId::Container(id))
            .unwrap()
            .params
            .pose[1] = y;
    }
    scenario.state.containers.get_mut(&starred).unwrap().kind = ContainerKind::StarredCase;
    let mut game = scenario.start(50, 200);
    let first = (0..100).find_map(|_| {
        let rules = Combat::default();
        let tick = game.step_with_bots(&rules, Some(&rules)).unwrap();
        opened(&tick).first().copied()
    });
    assert_eq!(first, Some((A, starred)));
}

#[test]
fn a_bot_with_full_slots_opens_an_ammo_canister_for_a_carried_firearm() {
    let mut scenario = bot_scenario(&[]);
    add_container(&mut scenario, CASE, 132.0, WEAPONS, "ammo");
    scenario.state.containers.get_mut(&CASE).unwrap().kind = ContainerKind::AmmoCanister;
    scenario
        .body_specs
        .get_mut(&BodyId::Container(CASE))
        .unwrap()
        .params
        .pose[1] = 96.0;
    let inventory = &mut scenario.state.actors.get_mut(&A).unwrap().inventory;
    for (slot, kind) in [
        EquipmentKind::Cell {
            charge: 0,
            capacity: 0,
        },
        EquipmentKind::Firearm {
            kind: WeaponKind::Pistol,
            rounds: 3,
        },
        EquipmentKind::Stack {
            kind: Utility::Medkit,
            count: 1,
        },
        EquipmentKind::Stack {
            kind: Utility::Medkit,
            count: 1,
        },
    ]
    .into_iter()
    .enumerate()
    {
        let id = ItemId(10 + slot as u32);
        inventory.slots[slot] = Some(CarriedItem {
            id,
            lineage: id,
            equipment: Equipment { kind, quality: 1 },
        });
    }
    let mut rules = Combat::default();
    rules
        .items
        .catalogue
        .weapon_mut(WeaponKind::Pistol)
        .magazine = Some(MagazineTuning {
        family: AmmoFamily::Pistol,
        capacity: 12,
        reload_ticks: 20,
    });
    rules.items.reloading = Some(ReloadTuning {
        reserve_capacity: [72, 120, 30],
    });
    rules.items.catalogue.insert(
        "ammo-pistol".to_owned(),
        ItemDefinition {
            tier: 1,
            labels: vec!["ammo".to_owned()],
            tuning: ItemTuning::Ammo {
                family: AmmoFamily::Pistol,
                count: 12,
            },
        },
    );
    let mut game = scenario.start(50, 200);
    let first = (0..100).find_map(|_| {
        let tick = game.step_with_bots(&rules, Some(&rules)).unwrap();
        opened(&tick).first().copied()
    });
    assert_eq!(first, Some((A, CASE)));
    assert!((0..100).any(|_| {
        game.step_with_bots(&rules, Some(&rules)).unwrap();
        game.state().actors[&A].inventory.reserves[AmmoFamily::Pistol as usize] > 0
    }));
}

#[test]
fn a_bot_with_full_slots_swaps_a_firearm_for_a_visible_upgrade() {
    let mut scenario = bot_scenario(&[]);
    let inventory = &mut scenario.state.actors.get_mut(&A).unwrap().inventory;
    for (slot, (kind, quality)) in [
        (
            EquipmentKind::Cell {
                charge: 0,
                capacity: 0,
            },
            1,
        ),
        (
            EquipmentKind::Firearm {
                kind: WeaponKind::Pistol,
                rounds: 3,
            },
            1,
        ),
        (
            EquipmentKind::Stack {
                kind: Utility::Medkit,
                count: 1,
            },
            1,
        ),
        (
            EquipmentKind::Stack {
                kind: Utility::Medkit,
                count: 1,
            },
            1,
        ),
    ]
    .into_iter()
    .enumerate()
    {
        let id = ItemId(10 + slot as u32);
        inventory.slots[slot] = Some(CarriedItem {
            id,
            lineage: id,
            equipment: Equipment { kind, quality },
        });
    }
    let upgrade = ItemId(20);
    let equipment = Equipment {
        kind: EquipmentKind::Firearm {
            kind: WeaponKind::Rifle,
            rounds: 4,
        },
        quality: 3,
    };
    scenario.state.items.insert(
        upgrade,
        GroundItem {
            loot: Loot::Equipment(equipment),
            unplaced_at: None,
            ..pending_item()
        },
    );
    let mut rifle = body(132.0);
    rifle.params.kind = KIND_PROP;
    rifle.params.groups = crate::physics::LOOT_GROUP << 16 | 1;
    rifle.params.pose[1] = 96.0;
    scenario.body(BodyId::Item(upgrade), rifle);

    let rules = Combat {
        items: ItemRules {
            switches: ItemSwitches {
                dedicated_tool_slot: true,
                ..ItemSwitches::default()
            },
            ..ItemRules::default()
        },
        ..Combat::default()
    };
    let mut game = scenario.start(50, 200);
    assert!(game.submit(
        1,
        Inbound::Command(Command {
            actor: A,
            source: CommandSource::Bot,
            tick: 1,
            seq: 1,
            input: Input {
                interact: true,
                ..Input::default()
            },
        }),
    ));
    game.step(&rules).unwrap();
    assert_eq!(
        game.state().actors[&A].inventory.slots[1].unwrap().id,
        ItemId(11)
    );
    game.step_with_bots(&rules, Some(&rules)).unwrap();
    let inventory = &game.state().actors[&A].inventory;
    assert_eq!(inventory.selected, 1);
    assert_eq!(inventory.slots[1].unwrap().id, ItemId(11));

    game.step_with_bots(&rules, Some(&rules)).unwrap();
    let inventory = &game.state().actors[&A].inventory;
    let ids: Vec<_> = inventory.slots[..4]
        .iter()
        .flatten()
        .map(|carried| carried.id)
        .collect();
    assert_eq!(ids, [ItemId(10), upgrade, ItemId(12), ItemId(13)]);
    assert!(
        game.state()
            .items
            .values()
            .any(|item| item.lineage == Some(ItemId(11)))
    );
    game.step_with_bots(&rules, Some(&rules)).unwrap();
    assert_eq!(
        game.state().actors[&A]
            .inventory
            .selected_item()
            .unwrap()
            .id,
        upgrade
    );
}
