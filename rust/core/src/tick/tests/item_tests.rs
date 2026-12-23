use super::*;

fn enable_reloading(items: &mut ItemRules) {
    for (kind, family, capacity, reload_ticks) in [
        (WeaponKind::Pistol, AmmoFamily::Pistol, 12, 20),
        (WeaponKind::Rifle, AmmoFamily::Automatic, 30, 30),
        (WeaponKind::Shotgun, AmmoFamily::Shotgun, 6, 30),
    ] {
        items.catalogue.weapon_mut(kind).magazine = Some(MagazineTuning {
            family,
            capacity,
            reload_ticks,
        });
    }
    items.reloading = Some(ReloadTuning {
        reserve_capacity: [72, 120, 30],
    });
}

fn add_actor(scenario: &mut Scenario, id: ActorId, x: f64) {
    scenario.state.actors.insert(id, actor(Presence::Active));
    scenario.body(BodyId::Actor(id), body(x));
}

fn equip(scenario: &mut Scenario, actor: ActorId, slot: usize, id: u32, kind: EquipmentKind) {
    let id = ItemId(id);
    scenario
        .state
        .actors
        .get_mut(&actor)
        .unwrap()
        .inventory
        .slots[slot] = Some(CarriedItem {
        id,
        lineage: id,
        equipment: Equipment { kind, quality: 1 },
    });
}

fn add_loot(scenario: &mut Scenario, id: ItemId, x: f64, loot: Loot) {
    scenario.state.items.insert(
        id,
        GroundItem {
            building: None,
            loot,
            unplaced_at: None,
            ..pending_item()
        },
    );
    let mut spec = body(x);
    spec.params.kind = crate::physics::KIND_PROP;
    spec.params.groups = crate::physics::LOOT_GROUP << 16 | 1;
    scenario.body(BodyId::Item(id), spec);
}

fn loot(kind: EquipmentKind) -> Loot {
    Loot::Equipment(Equipment { kind, quality: 1 })
}

fn stack(count: u32) -> EquipmentKind {
    EquipmentKind::Stack {
        kind: Utility::Medkit,
        count,
    }
}

fn pistol(rounds: u32) -> EquipmentKind {
    EquipmentKind::Firearm {
        kind: WeaponKind::Pistol,
        rounds,
    }
}

fn cell(charge: u32) -> EquipmentKind {
    EquipmentKind::Cell {
        charge,
        capacity: 0,
    }
}

#[test]
fn dedicated_tool_slot_does_not_expand_ordinary_pickup_capacity() {
    let rules = ItemRules {
        switches: ItemSwitches {
            dedicated_tool_slot: true,
            ..ItemSwitches::default()
        },
        ..ItemRules::default()
    };
    let mut inventory = Inventory::default();
    for id in 1..=4 {
        assert!(
            inventory
                .take(ItemId(id), ItemId(id), loot(cell(id)), &rules)
                .is_some()
        );
    }
    assert!(
        inventory
            .take(ItemId(5), ItemId(5), loot(cell(0)), &rules)
            .is_none()
    );
    assert_eq!(&inventory.slots[4..], &[None, None]);
    inventory.remove(2);
    assert!(
        inventory
            .take(ItemId(5), ItemId(5), loot(cell(0)), &rules)
            .is_some()
    );
    assert_eq!(inventory.slots[2].unwrap().id, ItemId(5));
}

#[test]
fn grappling_hook_uses_only_the_dedicated_slot() {
    let rules = ItemRules {
        switches: ItemSwitches {
            dedicated_tool_slot: true,
            ..ItemSwitches::default()
        },
        ..ItemRules::default()
    };
    let hook = loot(EquipmentKind::Tool {
        kind: ToolKind::GrapplingHook,
        count: 0,
    });
    let mut inventory = Inventory::default();
    assert!(
        inventory
            .take(ItemId(1), ItemId(1), hook, &ItemRules::default())
            .is_none()
    );
    assert!(inventory.take(ItemId(1), ItemId(1), hook, &rules).is_some());
    assert_eq!(inventory.slots[4].unwrap().id, ItemId(1));
    assert_eq!(inventory.selected, 0);
    assert!(inventory.take(ItemId(2), ItemId(2), hook, &rules).is_none());
    inventory.remove(4);
    assert!(inventory.take(ItemId(2), ItemId(2), hook, &rules).is_some());
    assert_eq!(inventory.slots[4].unwrap().id, ItemId(2));
}

fn nominate(game: &mut Match, actor: ActorId, item: ItemId) {
    submit(
        game,
        actor,
        1,
        1,
        Input {
            interact: true,
            target: Some(Target::Item(item)),
            ..Input::default()
        },
    );
}

fn has(tick: &CompletedTick, fact: Fact) -> bool {
    tick.changes.events.iter().any(|event| event.fact == fact)
}

#[test]
fn a_killed_claimant_cannot_take_loot_and_death_drops_enter_on_the_next_tick() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 25.0);
    add_actor(&mut scenario, C, 50.0);
    add_actor(&mut scenario, B, 0.0);
    let victim = scenario.state.actors.get_mut(&A).unwrap();
    victim.vitals.health.current = 10.0;
    scenario.state.actors.get_mut(&B).unwrap().kit = Some(Kit::Warden);
    equip(&mut scenario, A, 0, 30, cell(80));
    let item = ItemId(17);
    add_loot(&mut scenario, item, 30.0, loot(pistol(5)));
    let mut game = scenario.start(50, 10);
    nominate(&mut game, A, item);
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
    let rules = Combat::default();
    let tick = game.step(&rules).unwrap();
    assert!(has(&tick, Fact::Eliminated { actor: A }));
    assert!(has(
        &tick,
        Fact::Pickup {
            actor: C,
            item,
            count: 1
        }
    ));
    assert!(
        !tick
            .changes
            .events
            .iter()
            .any(|event| matches!(event.fact, Fact::Pickup { actor: A, .. }))
    );
    assert!(has(
        &tick,
        Fact::Placed {
            source: Entity::Actor(A),
            placed: Entity::Item(ItemId(30))
        }
    ));
    assert_eq!(game.state().items[&ItemId(30)].loot, loot(cell(80)));
    assert_eq!(game.state().actors[&A].inventory.slots, [None; SLOT_COUNT]);
    assert!(game.position(BodyId::Item(ItemId(30))).is_some());
}

#[test]
fn opening_loot_starts_asleep_and_a_redropped_pickup_starts_awake() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    let near = ItemId(40);
    let far = ItemId(41);
    for (id, x) in [(near, 20.0), (far, 200.0)] {
        scenario.state.items.insert(
            id,
            GroundItem {
                loot: loot(pistol(5)),
                unplaced_at: Some([x, 0.0]),
                ..pending_item()
            },
        );
    }
    let mut game = scenario.start(30, 10);
    nominate(&mut game, A, near);
    let rules = Combat::default();
    let tick = game.step(&rules).unwrap();
    assert!(has(
        &tick,
        Fact::Pickup {
            actor: A,
            item: near,
            count: 1
        }
    ));
    let opening = game.snapshot();
    assert!(!opening.poses.contains_key(&BodyId::Item(near)));
    assert!(opening.poses[&BodyId::Item(far)].sleeping);
    submit(
        &mut game,
        A,
        2,
        2,
        Input {
            drop: Some(DropSlot::Selected),
            ..Input::default()
        },
    );
    game.step(&rules).unwrap();
    let pose = game.snapshot().poses[&BodyId::Item(near)];
    assert!(!pose.sleeping);
    assert!(pose.velocity.iter().any(|&speed| speed != 0.0));
}

#[test]
fn a_nominated_claim_outranks_a_closer_automatic_pickup() {
    for bodied in [false, true] {
        let mut scenario = Scenario::default();
        add_actor(&mut scenario, A, 29.0);
        add_actor(&mut scenario, C, 0.0);
        let item = ItemId(40);
        if bodied {
            add_loot(&mut scenario, item, 7.0, loot(pistol(5)));
        } else {
            scenario.state.items.insert(
                item,
                GroundItem {
                    building: None,
                    loot: loot(pistol(5)),
                    unplaced_at: Some([7.0, 0.0]),
                    ..pending_item()
                },
            );
            scenario.state.actors.get_mut(&A).unwrap().view_lag = 1;
            scenario.history.insert(
                0,
                RewindFrame {
                    items: BTreeMap::from([(item, [200.0, 0.0])]),
                    ..RewindFrame::default()
                },
            );
        }
        let mut game = scenario.start(30, 10);
        assert_eq!(game.position(BodyId::Item(item)).is_some(), bodied);
        nominate(&mut game, A, item);
        let tick = game.step(&Combat::default()).unwrap();
        assert!(has(
            &tick,
            Fact::Pickup {
                actor: A,
                item,
                count: 1
            }
        ));
        assert!(!has(
            &tick,
            Fact::Pickup {
                actor: C,
                item,
                count: 1
            }
        ));
        assert_eq!(
            game.state().actors[&A]
                .inventory
                .selected_item()
                .unwrap()
                .id,
            item
        );
        assert!(game.position(BodyId::Item(item)).is_none());
    }
}

#[test]
fn nominations_use_rewound_item_reach_and_do_not_fall_through() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    let item = ItemId(20);
    let other = ItemId(21);
    add_loot(&mut scenario, item, 170.0, loot(pistol(5)));
    add_loot(&mut scenario, other, 110.0, loot(cell(12)));
    scenario.state.actors.get_mut(&A).unwrap().view_lag = 1;
    for time in 0..=1 {
        scenario.history.insert(
            time,
            RewindFrame {
                items: BTreeMap::from([(item, [20.0, 0.0]), (other, [9.0, 0.0])]),
                ..RewindFrame::default()
            },
        );
    }
    let mut game = scenario.start(30, 10);
    nominate(&mut game, A, ItemId(90));
    let rules = Combat::default();
    let rejected = game.step(&rules).unwrap();
    assert!(has(
        &rejected,
        Fact::Rejected {
            actor: A,
            reason: Rejection::Pickup(ItemId(90))
        }
    ));
    assert_eq!(game.state().items.len(), 2);
    submit(
        &mut game,
        A,
        2,
        2,
        Input {
            interact: true,
            target: Some(Target::Item(item)),
            ..Input::default()
        },
    );
    let tick = game.step(&rules).unwrap();
    assert!(has(
        &tick,
        Fact::Pickup {
            actor: A,
            item,
            count: 1
        }
    ));
    assert!(game.state().items.contains_key(&other));
}

#[test]
fn partial_stacks_fill_remaining_capacity_in_claim_order() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 20.0);
    add_actor(&mut scenario, C, 0.0);
    for (actor, start, count) in [(A, 100, 2), (C, 200, 1)] {
        equip(&mut scenario, actor, 0, start, stack(count));
        for slot in 1..SLOT_COUNT {
            equip(&mut scenario, actor, slot, start + slot as u32, cell(0));
        }
    }
    let item = ItemId(40);
    add_loot(&mut scenario, item, 24.0, loot(stack(5)));
    let mut game = scenario.start(30, 10);
    let tick = game.step(&Combat::default()).unwrap();
    assert!(has(
        &tick,
        Fact::Pickup {
            actor: A,
            item,
            count: 1
        }
    ));
    assert!(has(
        &tick,
        Fact::Pickup {
            actor: C,
            item,
            count: 2
        }
    ));
    assert_eq!(game.state().items[&item].loot, loot(stack(2)));
    assert!(game.position(BodyId::Item(item)).is_some());
}

#[test]
fn splitting_a_ground_stack_preserves_its_root_and_allocates_distinct_children() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    equip(&mut scenario, A, 5, 100, cell(0));
    let item = ItemId(40);
    add_loot(&mut scenario, item, 25.0, loot(stack(7)));
    let mut game = scenario.start(30, 10);
    let tick = game.step(&Combat::default()).unwrap();
    assert!(has(
        &tick,
        Fact::Pickup {
            actor: A,
            item,
            count: 7
        }
    ));
    let received = game.state().actors[&A].inventory.slots;
    for (slot, id, count) in [(0, ItemId(101), 3), (1, ItemId(102), 3), (2, item, 1)] {
        let stack = received[slot].unwrap();
        assert_eq!(
            (stack.id, stack.lineage, stack.equipment.kind),
            (id, item, self::stack(count))
        );
    }
    assert!(!game.state().items.contains_key(&item));
}

#[test]
fn duplicate_magazines_and_loose_ammo_fill_reserves_without_changing_loaded_rounds() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 20.0);
    add_actor(&mut scenario, C, 0.0);
    for (actor, item, reserve) in [(A, 50, 70), (C, 51, 67)] {
        equip(&mut scenario, actor, 0, item, pistol(2));
        scenario
            .state
            .actors
            .get_mut(&actor)
            .unwrap()
            .inventory
            .reserves[0] = reserve;
    }
    let weapon = ItemId(40);
    let ammo = ItemId(41);
    add_loot(&mut scenario, weapon, 24.0, loot(pistol(3)));
    add_loot(
        &mut scenario,
        ammo,
        -12.0,
        Loot::Ammo {
            family: AmmoFamily::Pistol,
            count: 7,
        },
    );
    let mut game = scenario.start(30, 10);
    let mut rules = Combat::default();
    enable_reloading(&mut rules.items);
    let tick = game.step(&rules).unwrap();
    for (actor, item, count) in [(A, weapon, 2), (C, ammo, 5)] {
        assert!(has(&tick, Fact::Pickup { actor, item, count }));
        let inventory = game.state().actors[&actor].inventory;
        assert_eq!(inventory.reserves[0], 72);
        assert_eq!(inventory.selected_weapon().unwrap().1, 2);
    }
    assert_eq!(game.state().items[&weapon].loot, loot(pistol(1)));
    assert_eq!(
        game.state().items[&ammo].loot,
        Loot::Ammo {
            family: AmmoFamily::Pistol,
            count: 2
        }
    );
}

#[test]
fn a_refused_swap_keeps_the_outgoing_stack_and_lets_the_next_claimant_take_the_item() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 20.0);
    add_actor(&mut scenario, C, 0.0);
    equip(&mut scenario, A, 0, 10, stack(3));
    for slot in 1..SLOT_COUNT {
        equip(&mut scenario, A, slot, 10 + slot as u32, cell(0));
    }
    let item = ItemId(40);
    add_loot(&mut scenario, item, 23.0, loot(pistol(5)));
    let mut game = scenario.start(30, 10);
    nominate(&mut game, A, item);
    let mut rules = Combat::default();
    rules.items.drops.ground_capacity = 1;
    let tick = game.step(&rules).unwrap();
    assert!(has(
        &tick,
        Fact::Rejected {
            actor: A,
            reason: Rejection::Swap(item)
        }
    ));
    assert!(has(
        &tick,
        Fact::Pickup {
            actor: C,
            item,
            count: 1
        }
    ));
    let outgoing = game.state().actors[&A].inventory.selected_item().unwrap();
    assert_eq!(
        (outgoing.id, outgoing.equipment.kind),
        (ItemId(10), stack(3))
    );
    assert!(game.state().items.is_empty());
}

#[test]
fn a_successful_swap_reuses_capacity_and_locks_out_only_the_dropper() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    add_actor(&mut scenario, C, 2.0);
    for slot in 0..SLOT_COUNT {
        equip(&mut scenario, A, slot, 10 + slot as u32, cell(80));
    }
    let item = ItemId(40);
    let outgoing = ItemId(10);
    add_loot(&mut scenario, item, 8.0, loot(pistol(5)));
    let mut game = scenario.start(30, 10);
    nominate(&mut game, A, item);
    let mut rules = Combat::default();
    rules.items.drops.ground_capacity = 1;
    rules.items.drops.body_capacity = 3;
    let tick = game.step(&rules).unwrap();
    assert!(has(
        &tick,
        Fact::Pickup {
            actor: A,
            item,
            count: 1
        }
    ));
    assert!(has(
        &tick,
        Fact::Placed {
            source: Entity::Actor(A),
            placed: Entity::Item(outgoing)
        }
    ));
    assert!(
        !tick
            .changes
            .events
            .iter()
            .any(|event| matches!(event.fact, Fact::Pickup { item, .. } if item == outgoing))
    );
    assert_eq!(game.state().items[&outgoing].pickup_ready_at, 21);
    assert_eq!(game.state().items[&outgoing].building, None);
    let following = game.step(&rules).unwrap();
    assert!(has(
        &following,
        Fact::Pickup {
            actor: C,
            item: outgoing,
            count: 1
        }
    ));
}

#[test]
fn manual_firearm_pickup_fills_an_empty_slot_and_leaves_bundle_overflow_as_loose_ammo() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    equip(&mut scenario, A, 0, 10, pistol(5));
    scenario
        .state
        .actors
        .get_mut(&A)
        .unwrap()
        .inventory
        .reserves[0] = 67;
    let gun = ItemId(40);
    add_loot(&mut scenario, gun, 20.0, loot(pistol(9)));
    let mut game = scenario.start(30, 10);
    let mut rules = Combat::default();
    enable_reloading(&mut rules.items);
    rules.items.switches.manual_weapon_pickup = true;

    game.step(&rules).unwrap();
    assert!(game.state().items.contains_key(&gun));
    assert_eq!(game.state().actors[&A].inventory.reserves[0], 67);
    submit(
        &mut game,
        A,
        2,
        1,
        Input {
            interact: true,
            ..Input::default()
        },
    );
    let tick = game.step(&rules).unwrap();

    let inventory = &game.state().actors[&A].inventory;
    assert_eq!(inventory.item(0).unwrap().equipment.kind, pistol(5));
    assert_eq!(inventory.item(1).unwrap().id, gun);
    assert_eq!(inventory.item(1).unwrap().equipment.kind, pistol(12));
    assert_eq!(inventory.reserves[0], 72);
    assert!(has(
        &tick,
        Fact::Pickup {
            actor: A,
            item: gun,
            count: 1
        }
    ));
    assert!(!game.state().items.contains_key(&gun));
    let [overflow] = game.state().items.values().collect::<Vec<_>>()[..] else {
        panic!("expected one loose ammo pickup");
    };
    assert_eq!(
        overflow.loot,
        Loot::Ammo {
            family: AmmoFamily::Pistol,
            count: 4
        }
    );
}

#[test]
fn manual_firearm_swap_preserves_the_dropped_magazine_and_ignores_owner_locked_drops() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    scenario.state.actors.get_mut(&A).unwrap().bot = true;
    equip(&mut scenario, A, 0, 10, pistol(5));
    equip(&mut scenario, A, 1, 11, pistol(8));
    equip(&mut scenario, A, 2, 12, cell(1));
    equip(&mut scenario, A, 3, 13, cell(1));
    let gun = ItemId(40);
    add_loot(&mut scenario, gun, 20.0, loot(pistol(9)));
    let item = scenario.state.items.get_mut(&gun).unwrap();
    item.dropped_by = Some(C);
    item.pickup_ready_at = 21;
    let mut game = scenario.start(30, 30);
    let mut rules = Combat::default();
    enable_reloading(&mut rules.items);
    rules.items.switches.dedicated_tool_slot = true;
    rules.items.switches.manual_weapon_pickup = true;

    // A spectator taking over the bot can swap on their first player input tick.
    assert!(game.submit(
        1,
        Inbound::Observation(Observation::Join {
            actor: A,
            kit: None,
            bot_label: None,
        })
    ));
    submit(
        &mut game,
        A,
        1,
        1,
        Input {
            interact: true,
            ..Input::default()
        },
    );
    game.step(&rules).unwrap();
    let inventory = &game.state().actors[&A].inventory;
    assert_eq!(inventory.selected_item().unwrap().id, gun);
    assert_eq!(inventory.selected_item().unwrap().equipment.kind, pistol(9));
    assert_eq!(inventory.item(1).unwrap().equipment.kind, pistol(8));
    assert_eq!(inventory.reserves, [0; 3]);

    let outgoing = ItemId(10);
    let drop = &game.state().items[&outgoing];
    assert_eq!(drop.loot, loot(pistol(5)));
    assert_eq!(drop.dropped_by, Some(A));
    assert_eq!(drop.pickup_ready_at, 21);
    submit(
        &mut game,
        A,
        2,
        2,
        Input {
            interact: true,
            ..Input::default()
        },
    );
    game.step(&rules).unwrap();
    assert_eq!(
        game.state().actors[&A]
            .inventory
            .selected_item()
            .unwrap()
            .id,
        gun
    );
    assert!(game.state().items.contains_key(&outgoing));
}

fn tool(kind: ToolKind) -> EquipmentKind {
    EquipmentKind::Tool { kind, count: 0 }
}

fn manual_tool_rules() -> Combat {
    let mut rules = Combat::default();
    rules.items.switches.dedicated_tool_slot = true;
    rules.items.switches.manual_tool_pickup = true;
    rules
}

fn interact(game: &mut Match, actor: ActorId, tick: Tick, seq: u64, target: Option<Target>) {
    submit(
        game,
        actor,
        tick,
        seq,
        Input {
            interact: true,
            target,
            ..Input::default()
        },
    );
}

#[test]
fn manual_tool_pickup_waits_for_interaction_then_fills_the_tool_slot() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    let hook = ItemId(40);
    add_loot(
        &mut scenario,
        hook,
        20.0,
        loot(tool(ToolKind::GrapplingHook)),
    );
    let mut game = scenario.start(30, 10);
    let rules = manual_tool_rules();

    game.step(&rules).unwrap();
    assert!(game.state().items.contains_key(&hook));
    interact(&mut game, A, 2, 1, None);
    let tick = game.step(&rules).unwrap();
    assert_eq!(game.state().actors[&A].inventory.slots[4].unwrap().id, hook);
    assert!(has(
        &tick,
        Fact::Pickup {
            actor: A,
            item: hook,
            count: 1
        }
    ));
}

#[test]
fn manual_tool_swap_drops_the_held_tool_whatever_is_selected_but_never_for_its_twin() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    equip(&mut scenario, A, 0, 10, pistol(5));
    equip(&mut scenario, A, 4, 11, tool(ToolKind::Dash));
    let twin = ItemId(40);
    add_loot(&mut scenario, twin, 20.0, loot(tool(ToolKind::Dash)));
    let mut game = scenario.start(30, 10);
    let rules = manual_tool_rules();

    // A dash for the held dash changes nothing, so E does not offer it.
    interact(&mut game, A, 1, 1, None);
    game.step(&rules).unwrap();
    assert_eq!(
        game.state().actors[&A].inventory.slots[4].unwrap().id,
        ItemId(11)
    );
    assert!(game.state().items.contains_key(&twin));

    let hook = ItemId(41);
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    equip(&mut scenario, A, 0, 10, pistol(5));
    equip(&mut scenario, A, 4, 11, tool(ToolKind::Dash));
    add_loot(
        &mut scenario,
        hook,
        20.0,
        loot(tool(ToolKind::GrapplingHook)),
    );
    let mut game = scenario.start(30, 10);
    interact(&mut game, A, 1, 1, None);
    game.step(&rules).unwrap();
    let inventory = &game.state().actors[&A].inventory;
    assert_eq!(inventory.slots[4].unwrap().id, hook);
    assert_eq!(inventory.selected_item().unwrap().id, ItemId(10));
    let dropped = &game.state().items[&ItemId(11)];
    assert_eq!(dropped.loot, loot(tool(ToolKind::Dash)));
    assert_eq!(dropped.dropped_by, Some(A));
}

#[test]
fn bots_take_manual_tools_only_by_nomination() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    scenario.state.actors.get_mut(&A).unwrap().bot = true;
    let hook = ItemId(40);
    add_loot(
        &mut scenario,
        hook,
        20.0,
        loot(tool(ToolKind::GrapplingHook)),
    );
    let mut game = scenario.start(30, 10);
    let rules = manual_tool_rules();

    game.step(&rules).unwrap();
    assert!(game.state().items.contains_key(&hook));
    interact(&mut game, A, 2, 1, None);
    game.step(&rules).unwrap();
    assert!(game.state().items.contains_key(&hook));
    interact(&mut game, A, 3, 2, Some(Target::Item(hook)));
    game.step(&rules).unwrap();
    assert_eq!(game.state().actors[&A].inventory.slots[4].unwrap().id, hook);
}

#[test]
fn reload_completes_before_fire_and_matching_drops_win_over_new_reloads() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    equip(&mut scenario, A, 0, 10, pistol(0));
    equip(&mut scenario, A, 1, 11, cell(60));
    scenario
        .state
        .actors
        .get_mut(&A)
        .unwrap()
        .inventory
        .reserves = [4, 7, 0];
    let mut game = scenario.start(31, 30);
    let mut rules = Combat::default();
    enable_reloading(&mut rules.items);
    submit(
        &mut game,
        A,
        1,
        1,
        Input {
            reload: true,
            attack: true,
            slot: Some(1),
            drop_ammo: Some(DropAmmo {
                family: AmmoFamily::Automatic,
                count: 5,
            }),
            ..Input::default()
        },
    );
    let start = game.step(&rules).unwrap();
    assert!(has(
        &start,
        Fact::ReloadStarted {
            actor: A,
            ready_at: 21
        }
    ));
    assert!(has(
        &start,
        Fact::Rejected {
            actor: A,
            reason: Rejection::SelectSlot
        }
    ));
    assert_eq!(game.state().actors[&A].inventory.reserves, [4, 2, 0]);
    for _ in 2..20 {
        game.step(&rules).unwrap();
    }
    submit(
        &mut game,
        A,
        20,
        2,
        Input {
            attack: true,
            ..Input::default()
        },
    );
    let blocked = game.step(&rules).unwrap();
    assert!(!has(
        &blocked,
        Fact::ShotFired {
            actor: A,
            weapon: WeaponKind::Pistol
        }
    ));
    submit(
        &mut game,
        A,
        21,
        3,
        Input {
            attack: true,
            ..Input::default()
        },
    );
    let due = game.step(&rules).unwrap();
    assert!(has(
        &due,
        Fact::Reloaded {
            actor: A,
            weapon: WeaponKind::Pistol,
            rounds: 4
        }
    ));
    assert!(has(
        &due,
        Fact::ShotFired {
            actor: A,
            weapon: WeaponKind::Pistol
        }
    ));
    assert_eq!(
        game.state().actors[&A]
            .inventory
            .selected_weapon()
            .unwrap()
            .1,
        3
    );
    submit(
        &mut game,
        A,
        22,
        4,
        Input {
            reload: true,
            drop: Some(DropSlot::Selected),
            ..Input::default()
        },
    );
    let drop = game.step(&rules).unwrap();
    assert!(has(
        &drop,
        Fact::Rejected {
            actor: A,
            reason: Rejection::Reload
        }
    ));
    assert_eq!(game.state().items[&ItemId(10)].loot, loot(pistol(3)));

    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    equip(&mut scenario, A, 0, 10, pistol(0));
    scenario
        .state
        .actors
        .get_mut(&A)
        .unwrap()
        .inventory
        .reserves = [4, 0, 0];
    let mut game = scenario.start(31, 30);
    submit(
        &mut game,
        A,
        1,
        1,
        Input {
            reload: true,
            drop_ammo: Some(DropAmmo {
                family: AmmoFamily::Pistol,
                count: 2,
            }),
            ..Input::default()
        },
    );
    let drop = game.step(&rules).unwrap();
    assert!(has(
        &drop,
        Fact::Rejected {
            actor: A,
            reason: Rejection::Reload
        }
    ));
    let inventory = game.state().actors[&A].inventory;
    assert_eq!(inventory.reload, None);
    assert_eq!(inventory.reserves, [2, 0, 0]);
}

#[test]
fn a_swap_reserves_its_body_slot_before_a_due_arrival() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    for slot in 0..SLOT_COUNT {
        equip(&mut scenario, A, slot, 10 + slot as u32, cell(80));
    }
    let incoming = ItemId(40);
    add_loot(&mut scenario, incoming, 8.0, loot(pistol(5)));
    let destination = StationId(0);
    scenario.state.stations.insert(
        destination,
        Station {
            kind: StationKind::Transit,
            position: [400.0, 0.0],
        },
    );
    let mut rider = actor(Presence::Transit);
    rider.transit = Some(Transit {
        destination,
        origin: [200.0, 0.0],
        arrive_at: 1,
    });
    scenario.state.actors.insert(B, rider);
    scenario.body(BodyId::Actor(B), body(200.0));

    let mut game = scenario.start(30, 10);
    nominate(&mut game, A, incoming);
    let mut rules = Combat::default();
    rules.items.drops.body_capacity = 2;
    let tick = game.step(&rules).unwrap();
    assert!(has(
        &tick,
        Fact::Pickup {
            actor: A,
            item: incoming,
            count: 1
        }
    ));
    assert!(game.position(BodyId::Item(ItemId(10))).is_some());
    assert_eq!(game.state().actors[&B].presence, Presence::Transit);
    assert_eq!(game.position(BodyId::Actor(B)), None);
}

#[test]
fn bodiless_death_drops_keep_value_and_are_claimable_next_tick() {
    let mut scenario = Scenario::default();
    scenario.bounds([-5.0, -5.0], [5.0, 5.0]);
    add_actor(&mut scenario, A, 0.0);
    add_actor(&mut scenario, C, 10.0);
    add_actor(&mut scenario, B, -20.0);
    scenario.state.actors.get_mut(&B).unwrap().kit = Some(Kit::Warden);
    let victim = scenario.state.actors.get_mut(&A).unwrap();
    victim.vitals.health.current = 6.0;
    victim.inventory.reserves = [5, 0, 0];
    equip(&mut scenario, A, 0, 20, cell(80));
    let mut game = scenario.start(21, 10);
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
    let mut rules = Combat::default();
    enable_reloading(&mut rules.items);
    rules.items.drops.ground_capacity = 0;
    rules.items.drops.body_capacity = 3; // One free slot cannot admit an overlapping fallback.
    let tick = game.step(&rules).unwrap();
    assert!(has(&tick, Fact::Eliminated { actor: A }));
    assert!(has(
        &tick,
        Fact::Placed {
            source: Entity::Actor(A),
            placed: Entity::Item(ItemId(20))
        }
    ));
    assert!(has(
        &tick,
        Fact::Placed {
            source: Entity::Actor(A),
            placed: Entity::Item(ItemId(21))
        }
    ));
    let items = &game.state().items;
    assert_eq!(items[&ItemId(20)].loot, loot(cell(80)));
    assert_eq!(
        items[&ItemId(21)].loot,
        Loot::Ammo {
            family: AmmoFamily::Pistol,
            count: 5
        }
    );
    assert!(
        items
            .values()
            .all(|item| item.unplaced_at == Some([0.0, 0.0]))
    );
    assert_eq!(game.state().actors[&A].inventory, Inventory::default());
    let next = game.step(&rules).unwrap();
    for (item, count) in [(ItemId(20), 1), (ItemId(21), 5)] {
        assert!(has(
            &next,
            Fact::Pickup {
                actor: C,
                item,
                count
            }
        ));
    }
    assert!(game.state().items.is_empty());
}

#[test]
fn a_utility_charge_is_spent_before_damage_and_heal_merge() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 20.0);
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
    equip(&mut scenario, A, 0, 10, stack(1));
    let mut game = scenario.start(50, 10);
    for id in [A, B] {
        submit(
            &mut game,
            id,
            1,
            1,
            Input {
                attack: true,
                ..Input::default()
            },
        );
    }
    let mut rules = Combat::default();
    rules.items.catalogue.get_mut("medkit").unwrap().tuning =
        ItemTuning::Consumable(ConsumableDefinition {
            amount: 35.0,
            stack_capacity: 3,
            cooldown: 20,
        });
    let tick = game.step(&rules).unwrap();
    assert!(has(
        &tick,
        Fact::UtilityUsed {
            actor: A,
            utility: Utility::Medkit
        }
    ));
    assert!(has(
        &tick,
        Fact::Hit {
            source: Entity::Actor(B),
            target: A
        }
    ));
    assert!(game.state().active(A));
    assert_eq!(game.state().actors[&A].vitals.health.current, 21.0);
    assert!(game.state().actors[&A].inventory.selected_item().is_none());
}

/// Slot `slot` of `actor`, with an explicit quality (`equip` fixes it at 1).
fn equip_quality(
    scenario: &mut Scenario,
    actor: ActorId,
    slot: usize,
    id: u32,
    kind: EquipmentKind,
    quality: u8,
) {
    equip(scenario, actor, slot, id, kind);
    scenario
        .state
        .actors
        .get_mut(&actor)
        .unwrap()
        .inventory
        .slots[slot]
        .as_mut()
        .unwrap()
        .equipment
        .quality = quality;
}

fn pickups(tick: &CompletedTick) -> usize {
    tick.changes
        .events
        .iter()
        .filter(|event| matches!(event.fact, Fact::Pickup { .. }))
        .count()
}

#[test]
fn a_duplicate_firearm_tops_up_to_capacity_and_the_rest_stays_on_the_ground() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 20.0);
    equip(&mut scenario, A, 0, 10, pistol(140));
    let spare = ItemId(40);
    add_loot(&mut scenario, spare, 24.0, loot(pistol(7)));
    let mut game = scenario.start(30, 10);
    let mut rules = Combat::default();
    rules
        .items
        .catalogue
        .weapon_mut(WeaponKind::Pistol)
        .shot
        .max_ammo = 142;
    let tick = game.step(&rules).unwrap();
    assert!(has(
        &tick,
        Fact::Pickup {
            actor: A,
            item: spare,
            count: 2
        }
    ));
    let held = game.state().actors[&A].inventory.slots;
    assert_eq!(
        held[0].unwrap().id,
        ItemId(10),
        "the carried instance keeps its identity"
    );
    assert_eq!(held[0].unwrap().equipment.kind, pistol(142));
    assert_eq!(
        held.iter().flatten().count(),
        1,
        "the duplicate takes no slot"
    );
    assert_eq!(game.state().items[&spare].loot, loot(pistol(5)));
    let following = game.step(&rules).unwrap();
    assert_eq!(pickups(&following), 0, "a full weapon takes nothing more");
    assert_eq!(game.state().items[&spare].loot, loot(pistol(5)));
}

#[test]
fn different_qualities_never_merge_and_quality_survives_a_drop() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    equip_quality(&mut scenario, A, 0, 10, pistol(10), 1);
    equip_quality(&mut scenario, A, 1, 11, pistol(10), 3);
    let refill = ItemId(40);
    let other = ItemId(41);
    add_loot(&mut scenario, refill, 20.0, loot(pistol(5)));
    scenario.state.items.get_mut(&refill).unwrap().loot = Loot::Equipment(Equipment {
        kind: pistol(5),
        quality: 3,
    });
    add_loot(&mut scenario, other, -20.0, loot(pistol(8)));
    scenario.state.items.get_mut(&other).unwrap().loot = Loot::Equipment(Equipment {
        kind: pistol(8),
        quality: 2,
    });
    let mut game = scenario.start(30, 10);
    let rules = Combat::default();
    let tick = game.step(&rules).unwrap();
    assert_eq!(pickups(&tick), 2);
    let slots = game.state().actors[&A].inventory.slots;
    let carried = |slot: usize| {
        let item = slots[slot].unwrap();
        (item.id, item.equipment.quality, item.equipment.kind)
    };
    assert_eq!(
        carried(0),
        (ItemId(10), 1, pistol(10)),
        "quality 1 is not refilled"
    );
    assert_eq!(
        carried(1),
        (ItemId(11), 3, pistol(15)),
        "only the equal quality refills"
    );
    assert_eq!(
        carried(2),
        (other, 2, pistol(8)),
        "a third quality takes its own slot"
    );
    submit(
        &mut game,
        A,
        2,
        1,
        Input {
            drop: Some(DropSlot::Slot(1)),
            ..Input::default()
        },
    );
    let drop = game.step(&rules).unwrap();
    assert!(has(
        &drop,
        Fact::Placed {
            source: Entity::Actor(A),
            placed: Entity::Item(ItemId(11))
        }
    ));
    let dropped = game.state().items[&ItemId(11)];
    assert_eq!(
        dropped.loot,
        Loot::Equipment(Equipment {
            kind: pistol(15),
            quality: 3
        })
    );
    assert_eq!(dropped.lineage, Some(ItemId(11)));
}

#[test]
fn an_optional_drop_with_no_body_slot_or_no_clear_spot_is_refused_and_keeps_the_inventory() {
    for crowded in [true, false] {
        let mut scenario = Scenario::default();
        if !crowded {
            scenario.bounds([-5.0, -5.0], [5.0, 5.0]);
        }
        add_actor(&mut scenario, A, 0.0);
        equip(&mut scenario, A, 0, 10, cell(80));
        equip(&mut scenario, A, 1, 11, stack(2));
        let before = scenario.state.actors[&A].inventory;
        let mut game = scenario.start(30, 10);
        let mut rules = Combat::default();
        if crowded {
            rules.items.drops.optional_body_capacity = 0;
        }
        submit(
            &mut game,
            A,
            1,
            1,
            Input {
                drop: Some(DropSlot::Slot(1)),
                ..Input::default()
            },
        );
        let tick = game.step(&rules).unwrap();
        assert!(has(
            &tick,
            Fact::Rejected {
                actor: A,
                reason: Rejection::Drop
            }
        ));
        assert_eq!(game.state().actors[&A].inventory, before);
        assert!(game.state().items.is_empty());
    }
}

fn rifle(rounds: u32) -> EquipmentKind {
    EquipmentKind::Firearm {
        kind: WeaponKind::Rifle,
        rounds,
    }
}

#[test]
fn death_drops_every_reserve_family_and_the_magazines_and_ends_a_reload() {
    let mut scenario = Scenario::default();
    scenario.bounds([-5.0, -5.0], [5.0, 5.0]);
    add_actor(&mut scenario, A, 0.0);
    add_actor(&mut scenario, C, 10.0);
    add_actor(&mut scenario, B, -20.0);
    scenario.state.actors.get_mut(&B).unwrap().kit = Some(Kit::Warden);
    let victim = scenario.state.actors.get_mut(&A).unwrap();
    victim.vitals.health.current = 6.0;
    victim.inventory.reserves = [40, 0, 9];
    equip(&mut scenario, A, 0, 20, pistol(7));
    equip(&mut scenario, A, 1, 21, rifle(3));
    scenario.state.actors.get_mut(&A).unwrap().inventory.reload = Some(Reload {
        slot: 0,
        item: ItemId(20),
        ready_at: 99,
    });
    let mut game = scenario.start(21, 10);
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
    let mut rules = Combat::default();
    enable_reloading(&mut rules.items);
    rules.items.drops.ground_capacity = 0;
    rules.items.drops.body_capacity = 3;
    let tick = game.step(&rules).unwrap();
    assert!(has(&tick, Fact::Eliminated { actor: A }));
    assert_eq!(game.state().actors[&A].inventory, Inventory::default());
    let dropped: Vec<Loot> = game.state().items.values().map(|item| item.loot).collect();
    assert_eq!(dropped.len(), 4);
    for expected in [
        loot(pistol(7)),
        loot(rifle(3)),
        Loot::Ammo {
            family: AmmoFamily::Pistol,
            count: 40,
        },
        Loot::Ammo {
            family: AmmoFamily::Shotgun,
            count: 9,
        },
    ] {
        assert!(dropped.contains(&expected), "{expected:?} is on the ground");
    }
    let next = game.step(&rules).unwrap();
    assert_eq!(pickups(&next), 4, "every drop is recoverable");
    let taken = game.state().actors[&C].inventory;
    assert_eq!(taken.reserves, [40, 0, 9]);
    let carried: Vec<_> = taken
        .slots
        .iter()
        .flatten()
        .map(|item| item.equipment.kind)
        .collect();
    assert_eq!(carried, [pistol(7), rifle(3)]);
    assert!(game.state().items.is_empty());
}

#[test]
fn ammo_fills_a_reserve_with_six_full_slots_and_a_full_reserve_leaves_the_pile() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    for slot in 0..SLOT_COUNT {
        equip(&mut scenario, A, slot, 10 + slot as u32, stack(3));
    }
    scenario
        .state
        .actors
        .get_mut(&A)
        .unwrap()
        .inventory
        .reserves = [60, 0, 0];
    let pile = ItemId(40);
    add_loot(
        &mut scenario,
        pile,
        20.0,
        Loot::Ammo {
            family: AmmoFamily::Pistol,
            count: 20,
        },
    );
    let mut game = scenario.start(30, 10);
    let mut rules = Combat::default();
    enable_reloading(&mut rules.items);
    let tick = game.step(&rules).unwrap();
    assert!(has(
        &tick,
        Fact::Pickup {
            actor: A,
            item: pile,
            count: 12
        }
    ));
    assert_eq!(game.state().actors[&A].inventory.reserves, [72, 0, 0]);
    let remainder = Loot::Ammo {
        family: AmmoFamily::Pistol,
        count: 8,
    };
    assert_eq!(game.state().items[&pile].loot, remainder);
    let following = game.step(&rules).unwrap();
    assert_eq!(pickups(&following), 0);
    assert_eq!(game.state().actors[&A].inventory.reserves, [72, 0, 0]);
    assert_eq!(game.state().items[&pile].loot, remainder);
}

#[test]
fn an_interaction_never_swaps_out_the_selected_item_for_a_duplicate_firearm() {
    for reloading in [false, true] {
        let mut scenario = Scenario::default();
        add_actor(&mut scenario, A, 20.0);
        equip(&mut scenario, A, 0, 10, stack(2));
        equip(&mut scenario, A, 1, 11, pistol(190));
        for slot in 2..SLOT_COUNT {
            equip(&mut scenario, A, slot, 10 + slot as u32, cell(0));
        }
        scenario
            .state
            .actors
            .get_mut(&A)
            .unwrap()
            .inventory
            .reserves = [70, 0, 0];
        let spare = ItemId(40);
        add_loot(&mut scenario, spare, 23.0, loot(pistol(7)));
        let mut game = scenario.start(30, 10);
        let mut rules = Combat::default();
        if reloading {
            enable_reloading(&mut rules.items);
        }
        submit(
            &mut game,
            A,
            1,
            1,
            Input {
                interact: true,
                ..Input::default()
            },
        );
        let tick = game.step(&rules).unwrap();
        assert!(!tick.changes.events.iter().any(|event| matches!(
            event.fact,
            Fact::Placed {
                source: Entity::Actor(A),
                ..
            }
        )));
        assert!(!tick.changes.events.iter().any(|event| matches!(
            event.fact,
            Fact::Rejected {
                reason: Rejection::Swap(_),
                ..
            }
        )));
        let inventory = game.state().actors[&A].inventory;
        assert_eq!(inventory.selected_item().unwrap().id, ItemId(10));
        // The duplicate only tops up (a weapon to its capacity, or the reserve); it never replaces a slot.
        let (held, reserve) = if reloading { (190, 72) } else { (192, 70) };
        assert_eq!(inventory.slots[1].unwrap().equipment.kind, pistol(held));
        assert_eq!(inventory.reserves[0], reserve);
        assert_eq!(game.state().items[&spare].loot, loot(pistol(5)));
        assert_eq!(game.state().items.len(), 1);
    }
}

#[test]
fn an_unnominated_swap_takes_the_lowest_id_among_equidistant_pickups_and_never_its_own_drop() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    for slot in 0..SLOT_COUNT {
        equip(&mut scenario, A, slot, 10 + slot as u32, cell(80));
    }
    for (id, x, charge) in [(41, -20.0, 5), (40, 20.0, 6), (42, 300.0, 7)] {
        add_loot(&mut scenario, ItemId(id), x, loot(cell(charge)));
    }
    let bystander = ItemId(43);
    add_loot(&mut scenario, bystander, 500.0, loot(stack(1)));
    let mut game = scenario.start(30, 10);
    let rules = Combat::default();
    let interact = |game: &mut Match, tick: Tick| {
        submit(
            game,
            A,
            tick,
            tick as u64,
            Input {
                interact: true,
                ..Input::default()
            },
        );
    };
    interact(&mut game, 1);
    let first = game.step(&rules).unwrap();
    assert!(has(
        &first,
        Fact::Pickup {
            actor: A,
            item: ItemId(40),
            count: 1
        }
    ));
    assert_eq!(
        game.state().actors[&A]
            .inventory
            .selected_item()
            .unwrap()
            .id,
        ItemId(40)
    );
    let ground: Vec<_> = game.state().items.keys().copied().collect();
    assert_eq!(
        ground,
        [ItemId(10), ItemId(41), ItemId(42), bystander],
        "the swap leaves every other record where it was"
    );
    interact(&mut game, 2);
    let second = game.step(&rules).unwrap();
    assert!(has(
        &second,
        Fact::Pickup {
            actor: A,
            item: ItemId(41),
            count: 1
        }
    ));
    interact(&mut game, 3);
    let third = game.step(&rules).unwrap();
    assert_eq!(pickups(&third), 0, "its own fresh drops are locked out");
    assert_eq!(
        game.state().actors[&A]
            .inventory
            .selected_item()
            .unwrap()
            .id,
        ItemId(41)
    );
}

#[test]
fn forty_transfers_between_actors_conserve_units_rounds_charge_and_identity() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    add_actor(&mut scenario, C, 2.0);
    add_loot(&mut scenario, ItemId(40), 10.0, loot(stack(3)));
    add_loot(&mut scenario, ItemId(41), 12.0, loot(rifle(7)));
    add_loot(&mut scenario, ItemId(42), 14.0, loot(cell(100)));
    let mut game = scenario.start(30, 5_000);
    let rules = Combat::default();
    let mut tick = 0;
    // Units, rounds and charge across both inventories and the ground, and whether each carried or ground ID is unique.
    let audit = |game: &Match| {
        let state = game.state();
        let mut ids = Vec::new();
        let (mut units, mut rounds, mut charge) = (0, 0, 0);
        let mut count = |kind: EquipmentKind| match kind {
            EquipmentKind::Stack { count, .. } => units += count,
            EquipmentKind::Firearm { rounds: r, .. } => rounds += r,
            EquipmentKind::Cell { charge: c, .. } => charge += c,
            EquipmentKind::Tool { .. } => {}
        };
        for actor in state.actors.values() {
            for item in actor.inventory.slots.iter().flatten() {
                ids.push(item.id);
                count(item.equipment.kind);
            }
        }
        for (&id, item) in &state.items {
            ids.push(id);
            if let Loot::Equipment(equipment) = item.loot {
                count(equipment.kind);
            }
        }
        let live = ids.len();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), live, "each live instance has one ID");
        assert_eq!((units, rounds, charge), (3, 7, 100));
    };
    audit(&game);
    for cycle in 0..40 {
        let (owner, taker) = if cycle % 2 == 0 { (A, C) } else { (C, A) };
        for slot in 0..SLOT_COUNT as u8 {
            if game.state().actors[&owner].inventory.slots[slot as usize].is_none() {
                continue;
            }
            tick += 1;
            submit(
                &mut game,
                owner,
                tick,
                tick as u64,
                Input {
                    drop: Some(DropSlot::Slot(slot)),
                    ..Input::default()
                },
            );
            game.step(&rules).unwrap();
            audit(&game);
        }
        assert!(
            game.state().actors[&owner]
                .inventory
                .slots
                .iter()
                .all(Option::is_none)
        );
        for _ in 0..40 {
            if game.state().items.is_empty() {
                break;
            }
            tick += 1;
            game.step(&rules).unwrap();
            audit(&game);
        }
        assert!(
            game.state().items.is_empty(),
            "cycle {cycle}: the taker collects everything"
        );
        for id in 1..200 {
            assert!(
                game.position(BodyId::Item(ItemId(id))).is_none(),
                "cycle {cycle}: item {id} keeps no body once collected"
            );
        }
        assert!(
            game.state().actors[&taker]
                .inventory
                .slots
                .iter()
                .flatten()
                .count()
                >= 3
        );
    }
}

#[test]
fn a_swaps_outgoing_drop_avoids_a_rotated_solid_prop() {
    // Where the outgoing item lands is fixed by the seed, so a prop placed on that spot must move it.
    let landing = |prop: Option<Point>| {
        let mut scenario = Scenario::default();
        add_actor(&mut scenario, A, 0.0);
        for slot in 0..SLOT_COUNT {
            equip(&mut scenario, A, slot, 10 + slot as u32, cell(80));
        }
        let incoming = ItemId(40);
        add_loot(&mut scenario, incoming, 8.0, loot(pistol(5)));
        if let Some([x, y]) = prop {
            let mut crate_ = body(x);
            crate_.params.kind = crate::physics::KIND_PROP;
            crate_.params.pose = [x, y, std::f64::consts::FRAC_PI_4, 0.0, 0.0, 0.0];
            crate_.shape = crate::physics::SHAPE_BOX;
            crate_.dimensions = [20.0, 20.0];
            scenario.body(BodyId::Prop(0), crate_);
        }
        let mut game = scenario.start(30, 10);
        nominate(&mut game, A, incoming);
        let tick = game.step(&Combat::default()).unwrap();
        assert!(has(
            &tick,
            Fact::Placed {
                source: Entity::Actor(A),
                placed: Entity::Item(ItemId(10))
            }
        ));
        game.position(BodyId::Item(ItemId(10)))
            .expect("the outgoing item has a body")
    };
    let free = landing(None);
    let blocked = landing(Some(free));
    assert_ne!(blocked, free);
    // In the box's own frame, clear of its 20-unit half extent by the loot's radius.
    let [dx, dy] = [blocked[0] - free[0], blocked[1] - free[1]];
    let (sin, cos) = (
        crate::math::sin(std::f64::consts::FRAC_PI_4),
        crate::math::cos(std::f64::consts::FRAC_PI_4),
    );
    let local = [dx * cos + dy * sin, dy * cos - dx * sin];
    assert!(local[0].abs() > 26.0 || local[1].abs() > 26.0);
}

#[test]
fn slot_moves_merge_compatible_stacks_swap_otherwise_follow_selection_and_reject_invalid_requests()
{
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    equip_quality(&mut scenario, A, 0, 10, stack(3), 3);
    equip_quality(&mut scenario, A, 1, 11, stack(1), 3);
    equip_quality(&mut scenario, A, 2, 12, stack(1), 4);
    equip(&mut scenario, A, 3, 13, cell(71));
    scenario
        .state
        .actors
        .get_mut(&A)
        .unwrap()
        .inventory
        .selected = 3;
    let mut game = scenario.start(30, 20);
    let rules = Combat::default();
    let rejected = Fact::Rejected {
        actor: A,
        reason: Rejection::MoveSlot,
    };
    let mut tick_no = 0;
    let mut mv = |game: &mut Match, from: u8, to: u8| {
        tick_no += 1;
        submit(
            game,
            A,
            tick_no,
            u64::from(tick_no),
            Input {
                move_slot: Some([from, to]),
                ..Input::default()
            },
        );
        has(&game.step(&rules).unwrap(), rejected)
    };
    let slot = |game: &Match, n: usize| {
        game.state().actors[&A].inventory.slots[n].map(|item| (item.id, item.equipment))
    };
    let med = |id: u32, count: u32, quality: u8| {
        Some((
            ItemId(id),
            Equipment {
                kind: stack(count),
                quality,
            },
        ))
    };

    assert!(mv(&mut game, 1, 0), "a full target cannot absorb more");
    assert_eq!(slot(&game, 0), med(10, 3, 3));
    assert!(!mv(&mut game, 0, 1));
    assert_eq!(
        slot(&game, 1),
        med(11, 3, 3),
        "the target keeps its identity"
    );
    assert_eq!(
        slot(&game, 0),
        med(10, 1, 3),
        "the source keeps the remainder"
    );
    assert!(!mv(&mut game, 0, 2));
    assert_eq!(
        slot(&game, 0),
        med(12, 1, 4),
        "different qualities swap, never blend"
    );
    assert_eq!(slot(&game, 2), med(10, 1, 3));

    assert!(!mv(&mut game, 3, 5));
    assert_eq!(
        game.state().actors[&A].inventory.selected,
        5,
        "selection follows its item"
    );
    assert!(slot(&game, 3).is_none());
    assert_eq!(slot(&game, 5).unwrap().1.kind, cell(71));
    let before = game.state().actors[&A].inventory;
    for (from, to) in [(5, 6), (5, 5), (3, 4), (4, 0)] {
        assert!(mv(&mut game, from, to), "{from} to {to}");
        assert_eq!(game.state().actors[&A].inventory, before);
    }
}

#[test]
fn claims_gate_flip_is_visible_to_same_tick_drop_clear_and_excludes_containers() {
    // Box A around x = 0 inside walls, with ONLY a doorway east at x = 22..26 leading to [42, 0].
    // In the same tick, B flips the doorway gate while A swaps, so settle_claims/drop_clear sees the new gate state.
    let run_with_gate = |initial_open: bool, desired_open: bool, with_container: bool| {
        let mut scenario = Scenario::default();
        add_actor(&mut scenario, A, 0.0);
        for slot in 0..SLOT_COUNT {
            equip(&mut scenario, A, slot, 10 + slot as u32, cell(80));
        }
        let incoming = ItemId(40);
        add_loot(&mut scenario, incoming, 5.0, loot(pistol(5)));
        add_actor(&mut scenario, B, 20.0);
        // Walls: west, north, south, and east split around y = -5..5 doorway.
        scenario.static_box(0, [-40.0, -40.0, 20.0, 80.0], false);
        scenario.static_box(1, [-20.0, -40.0, 80.0, 25.0], false);
        scenario.static_box(2, [-20.0, 15.0, 80.0, 25.0], false);
        let gate = GateId(0);
        scenario.state.gates.insert(
            gate,
            Gate {
                building: None,
                position: [24.0, 0.0],
                open: initial_open,
                door: true,
                ..Gate::default()
            },
        );
        scenario.gate_box_body(gate, [22.0, -25.0, 4.0, 50.0]);
        if with_container {
            let mut case = body(42.0);
            case.params.kind = crate::physics::KIND_PROP;
            case.params.groups = (crate::physics::PROP_GROUP << 16) | 0x0007;
            scenario.body(BodyId::Container(ContainerId(0)), case);
        }
        let mut game = scenario.start(30, 10);
        nominate(&mut game, A, incoming);
        if initial_open != desired_open {
            submit(
                &mut game,
                B,
                1,
                1,
                Input {
                    interact: true,
                    target: Some(Target::Gate(gate)),
                    ..Input::default()
                },
            );
        }
        game.step(&Combat::default()).unwrap();
        game.position(BodyId::Item(ItemId(10)))
    };

    // Closing an open gate in claims() blocks A's east swap drop in the SAME tick.
    let closed_same_tick = run_with_gate(true, false, false);
    assert!(
        closed_same_tick.is_none_or(|p| p[0] < 22.0),
        "gate closed in claims must block drop beyond it: {closed_same_tick:?}"
    );
    // Opening a closed gate in claims() lets A's east swap drop clear it in the SAME tick, even through a container.
    let opened_with_container = run_with_gate(false, true, true).expect("opened gate allows drop");
    assert!(
        opened_with_container[0] > 26.0,
        "gate opened in claims must allow drop beyond it (ignoring containers): {opened_with_container:?}"
    );
}

fn has_reload_started(step: &CompletedTick) -> bool {
    step.changes
        .events
        .iter()
        .any(|event| matches!(event.fact, Fact::ReloadStarted { .. }))
}

#[test]
fn auto_reload_is_off_by_default() {
    let mut off = Scenario::default();
    add_actor(&mut off, A, 0.0);
    equip(&mut off, A, 0, 10, pistol(0));
    off.state.actors.get_mut(&A).unwrap().inventory.reserves = [4, 0, 0];
    let mut game = off.start(31, 30);
    let mut rules = Combat::default();
    enable_reloading(&mut rules.items);
    submit(
        &mut game,
        A,
        1,
        1,
        Input {
            attack: true,
            ..Input::default()
        },
    );
    let step = game.step(&rules).unwrap();
    assert_eq!(game.state().actors[&A].inventory.reload, None);
    assert!(!has_reload_started(&step));
}

#[test]
fn auto_reload_waits_for_cooldown_then_resumes_held_fire() {
    let mut on = Scenario::default();
    add_actor(&mut on, A, 0.0);
    equip(&mut on, A, 0, 10, pistol(1));
    on.state.actors.get_mut(&A).unwrap().inventory.reserves = [4, 0, 0];
    let mut game = on.start(31, 40);
    let mut rules = Combat::default();
    enable_reloading(&mut rules.items);
    rules.items.switches.auto_reload = true;
    // Tick 1 fires the last round (pistol cooldown = 8, so weapon_ready_at = 9).
    submit(
        &mut game,
        A,
        1,
        1,
        Input {
            attack: true,
            ..Input::default()
        },
    );
    let first = game.step(&rules).unwrap();
    assert!(has(
        &first,
        Fact::ShotFired {
            actor: A,
            weapon: WeaponKind::Pistol
        }
    ));
    assert_eq!(game.state().actors[&A].inventory.reload, None);
    // Ticks while on weapon cooldown do not start auto-reload early.
    for tick in 2..9 {
        submit(
            &mut game,
            A,
            tick,
            tick.into(),
            Input {
                attack: true,
                ..Input::default()
            },
        );
        let out = game.step(&rules).unwrap();
        assert_eq!(game.state().actors[&A].inventory.reload, None);
        assert!(!has_reload_started(&out));
    }
    // Once weapon_ready_at (tick 9) is reached with fire held, auto-reload starts (reload_ticks = 20 -> ready_at = 29).
    submit(
        &mut game,
        A,
        9,
        9,
        Input {
            attack: true,
            ..Input::default()
        },
    );
    let started = game.step(&rules).unwrap();
    assert!(has(
        &started,
        Fact::ReloadStarted {
            actor: A,
            ready_at: 29
        }
    ));
    for tick in 10..29 {
        submit(
            &mut game,
            A,
            tick,
            tick.into(),
            Input {
                attack: true,
                ..Input::default()
            },
        );
        let mid = game.step(&rules).unwrap();
        assert!(!has(
            &mid,
            Fact::ShotFired {
                actor: A,
                weapon: WeaponKind::Pistol
            }
        ));
    }
    // Holding fire completes reload at tick 29 and fires the first reloaded round.
    submit(
        &mut game,
        A,
        29,
        29,
        Input {
            attack: true,
            ..Input::default()
        },
    );
    let done = game.step(&rules).unwrap();
    assert!(has(
        &done,
        Fact::Reloaded {
            actor: A,
            weapon: WeaponKind::Pistol,
            rounds: 4
        }
    ));
    assert!(has(
        &done,
        Fact::ShotFired {
            actor: A,
            weapon: WeaponKind::Pistol
        }
    ));
    assert_eq!(
        game.state().actors[&A]
            .inventory
            .selected_weapon()
            .unwrap()
            .1,
        3
    );
}

#[test]
fn auto_reload_without_reserve_is_silent() {
    let mut dry = Scenario::default();
    add_actor(&mut dry, A, 0.0);
    equip(&mut dry, A, 0, 10, pistol(0));
    let mut game = dry.start(31, 10);
    let mut rules = Combat::default();
    enable_reloading(&mut rules.items);
    rules.items.switches.auto_reload = true;
    submit(
        &mut game,
        A,
        1,
        1,
        Input {
            attack: true,
            ..Input::default()
        },
    );
    let out = game.step(&rules).unwrap();
    assert_eq!(game.state().actors[&A].inventory.reload, None);
    assert!(!has_reload_started(&out));
    assert!(!has(
        &out,
        Fact::Rejected {
            actor: A,
            reason: Rejection::Reload
        }
    ));
}

#[test]
fn auto_reload_yields_to_same_tick_reserve_drop_and_stun() {
    let mut precedence = Scenario::default();
    add_actor(&mut precedence, A, 0.0);
    equip(&mut precedence, A, 0, 10, pistol(0));
    precedence
        .state
        .actors
        .get_mut(&A)
        .unwrap()
        .inventory
        .reserves = [4, 0, 0];
    let mut game = precedence.start(31, 10);
    let mut rules = Combat::default();
    enable_reloading(&mut rules.items);
    rules.items.switches.auto_reload = true;
    submit(
        &mut game,
        A,
        1,
        1,
        Input {
            attack: true,
            drop_ammo: Some(DropAmmo {
                family: AmmoFamily::Pistol,
                count: 4,
            }),
            ..Input::default()
        },
    );
    let out = game.step(&rules).unwrap();
    assert_eq!(game.state().actors[&A].inventory.reload, None);
    assert_eq!(game.state().actors[&A].inventory.reserves, [0, 0, 0]);
    assert!(!has_reload_started(&out));

    let mut stunned = Scenario::default();
    add_actor(&mut stunned, A, 0.0);
    equip(&mut stunned, A, 0, 10, pistol(0));
    let actor_a = stunned.state.actors.get_mut(&A).unwrap();
    actor_a.inventory.reserves = [4, 0, 0];
    actor_a.statuses.insert(
        Status::Stun,
        Window {
            active_from: 1,
            expires_at: 5,
        },
    );
    let mut game = stunned.start(31, 10);
    submit(
        &mut game,
        A,
        1,
        1,
        Input {
            attack: true,
            ..Input::default()
        },
    );
    let out = game.step(&rules).unwrap();
    assert_eq!(game.state().actors[&A].inventory.reload, None);
    assert!(!has_reload_started(&out));
}
