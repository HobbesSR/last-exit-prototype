//! Bleed, the bandage and the channelled health kit (#1558, 17.8 LR9, LR10). Every magnitude here is test-local: the
//! content's numbers are placeholders, so these pin the mechanics and not the values.

use super::*;

const BLEEDING: Bleeding = Bleeding {
    interval: 3,
    per_tick: 2.0,
};
const WARDEN: usize = Kit::Warden as usize;

fn rules() -> Combat {
    let mut rules = Combat::default();
    rules.rules.bleed = Some(BleedRules {
        bleeding: BLEEDING,
        weapons: [4.0, 3.0, 2.0, 1.0],
        melee: 7.0,
        blood_lifetime: 50,
    });
    rules
}

fn add_actor(scenario: &mut Scenario, id: ActorId, x: f64) {
    scenario.state.actors.insert(id, actor(Presence::Active));
    scenario.body(BodyId::Actor(id), body(x));
}

fn bleed_of(pending: f64) -> Bleed {
    Bleed {
        pending,
        next_at: 1_000,
        credit: None,
    }
}

fn has(tick: &CompletedTick, fact: Fact) -> bool {
    tick.changes.events.iter().any(|event| event.fact == fact)
}

fn medkits(scenario: &mut Scenario, id: ActorId, count: u32) {
    scenario.state.actors.get_mut(&id).unwrap().inventory.slots[0] = Some(CarriedItem {
        id: ItemId(10),
        lineage: ItemId(10),
        equipment: Equipment {
            kind: EquipmentKind::Stack {
                kind: Utility::Medkit,
                count,
            },
            quality: 1,
        },
    });
}

fn use_kit(game: &mut Match, tick: Tick) {
    submit(
        game,
        A,
        tick,
        u64::from(tick),
        Input {
            attack: true,
            ..Input::default()
        },
    );
}

fn hold(game: &mut Match, rules: &Combat, ticks: Tick) -> CompletedTick {
    let mut last = None;
    for _ in 0..ticks {
        last = Some(game.step(rules).unwrap());
    }
    last.expect("at least one tick")
}

fn kit_rules() -> Combat {
    let mut rules = rules();
    rules.items.kit_channel = true;
    rules
}

fn count(game: &Match) -> u32 {
    match game.state().actors[&A].inventory.slots[0].map(|item| item.equipment.kind) {
        Some(EquipmentKind::Stack { count, .. }) => count,
        _ => 0,
    }
}

const KIT: ChannelTarget = ChannelTarget::Kit;

// ---- Hits

#[test]
fn a_gladiator_s_melee_adds_pending_bleed_which_drains_and_can_eliminate() {
    let rules = rules();
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    add_actor(&mut scenario, B, 32.0);
    scenario.state.actors.get_mut(&B).unwrap().kit = Some(Kit::Warden);
    scenario
        .state
        .actors
        .get_mut(&A)
        .unwrap()
        .vitals
        .health
        .current = 31.0;
    keep_open(&mut scenario);
    let mut game = scenario.start(5, 40);
    submit(
        &mut game,
        B,
        1,
        1,
        Input {
            attack: true,
            aim: Some(std::f64::consts::PI),
            ..Input::default()
        },
    );
    let hit = game.step(&rules).unwrap();
    assert!(has(
        &hit,
        Fact::Hit {
            source: Entity::Actor(B),
            target: A
        }
    ));
    let melee = rules.rules.melee_damage[WARDEN];
    let held = game.state().actors[&A].vitals;
    assert_eq!(held.health.current, 31.0 - melee);
    let bleed = held.bleed.expect("the hit left a bleed");
    assert_eq!(bleed.pending, 7.0);
    assert_eq!(bleed.next_at, 1 + BLEEDING.interval);
    assert_eq!(bleed.credit, Some(B));
    // Nothing drains before its time, then each step takes the fixed rate and the pool shrinks.
    let before = hold(&mut game, &rules, BLEEDING.interval - 1);
    assert_eq!(game.state().actors[&A].vitals.health.current, 31.0 - melee);
    assert!(!has(&before, Fact::Eliminated { actor: A }));
    hold(&mut game, &rules, 1);
    let held = game.state().actors[&A].vitals;
    assert_eq!(held.health.current, 31.0 - melee - BLEEDING.per_tick);
    assert_eq!(held.bleed.unwrap().pending, 7.0 - BLEEDING.per_tick);
    // 7 pending is 2, 2, 2 and 1: health 7 lasts until the third step leaves 1, the fourth ends it.
    hold(&mut game, &rules, 2 * BLEEDING.interval);
    let last = hold(&mut game, &rules, BLEEDING.interval);
    assert_eq!(game.state().actors[&A].vitals.health.current, 0.0);
    assert!(has(&last, Fact::Eliminated { actor: A }));
    assert!(has(
        &last,
        Fact::KillCredited {
            actor: B,
            target: A
        }
    ));
    assert_eq!(game.state().actors[&A].vitals.bleed, None);
}

fn fire_shotgun(rules: &Combat) -> Match {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    scenario.state.actors.get_mut(&A).unwrap().inventory.slots[0] = Some(CarriedItem {
        id: ItemId(10),
        lineage: ItemId(10),
        equipment: Equipment {
            kind: EquipmentKind::Firearm {
                kind: WeaponKind::Shotgun,
                rounds: 3,
            },
            quality: 1,
        },
    });
    let mut game = scenario.start(5, 40);
    submit(
        &mut game,
        A,
        1,
        1,
        Input {
            attack: true,
            aim: Some(0.0),
            ..Input::default()
        },
    );
    game.step(rules).unwrap();
    game
}

#[test]
fn a_firearm_s_shot_carries_its_kinds_bleed_on_every_pellet() {
    let game = fire_shotgun(&rules());
    let shots = &game.state().projectiles;
    assert!(shots.len() > 1);
    assert!(shots.values().all(|shot| shot.bleed == 2.0));
    // Content without bleed fires none.
    let game = fire_shotgun(&Combat::default());
    assert!(!game.state().projectiles.is_empty());
    assert!(
        game.state()
            .projectiles
            .values()
            .all(|shot| shot.bleed == 0.0)
    );
}

// ---- Merge: who bleeds, and who is credited

fn merged(state: &mut State, tick: Tick, vitals: Vec<(ActorId, VitalEffect)>) -> Vec<Elimination> {
    let mut effects = TestEffects {
        vitals,
        ..TestEffects::default()
    };
    apply::merge(state, 9, tick, Some(BLEEDING), &mut effects).0
}

fn state_of(ids: &[ActorId]) -> State {
    let mut state = State::default();
    for &id in ids {
        state.actors.insert(id, actor(Presence::Active));
    }
    state
}

#[test]
fn a_gladiator_takes_the_bleed_as_direct_damage_and_never_holds_one() {
    let mut state = state_of(&[B]);
    let source = Entity::Actor(A);
    merged(
        &mut state,
        1,
        vec![
            (B, VitalEffect::direct(source, 5.0)),
            (B, VitalEffect::bleed(source, 6.0)),
        ],
    );
    let held = state.actors[&B].vitals;
    assert_eq!(held.health.current, 90.0 - 11.0);
    assert_eq!(held.bleed, None);
}

#[test]
fn credit_follows_the_last_direct_damage_source() {
    let mut state = state_of(&[A, B, C]);
    let trap = Entity::Trap(TrapId(1));
    // A trap-only hit bleeds with nobody to credit.
    merged(
        &mut state,
        1,
        vec![
            (A, VitalEffect::direct(trap, 4.0)),
            (A, VitalEffect::bleed(trap, 5.0)),
        ],
    );
    assert_eq!(state.actors[&A].vitals.bleed.unwrap().credit, None);
    // An actor's direct hit takes the credit, whether or not it adds bleed.
    merged(
        &mut state,
        2,
        vec![(A, VitalEffect::direct(Entity::Actor(B), 1.0))],
    );
    assert_eq!(state.actors[&A].vitals.bleed.unwrap().credit, Some(B));
    // A shielded hit adds no bleed but still moves the credit; so does a later trap-only hit, to nobody.
    state.actors.get_mut(&A).unwrap().vitals.shield.current = 15.0;
    let before = state.actors[&A].vitals.bleed.unwrap().pending;
    merged(
        &mut state,
        3,
        vec![
            (A, VitalEffect::direct(Entity::Actor(C), 4.0)),
            (A, VitalEffect::bleed(Entity::Actor(C), 9.0)),
        ],
    );
    let held = state.actors[&A].vitals.bleed.unwrap();
    assert_eq!(held.pending, before);
    assert_eq!(held.credit, Some(C));
    merged(&mut state, 4, vec![(A, VitalEffect::direct(trap, 1.0))]);
    assert_eq!(state.actors[&A].vitals.bleed.unwrap().credit, None);
}

#[test]
fn the_bleed_pass_eliminates_and_credits_the_holder_s_last_hitter() {
    let mut state = state_of(&[A, B]);
    let actor = state.actors.get_mut(&A).unwrap();
    actor.vitals.health.current = 1.0;
    actor.vitals.bleed = Some(Bleed {
        pending: 9.0,
        next_at: 5,
        credit: Some(B),
    });
    assert!(merged(&mut state, 4, Vec::new()).is_empty());
    let deaths = merged(&mut state, 5, Vec::new());
    assert_eq!(deaths.len(), 1);
    assert_eq!(deaths[0].actor, A);
    assert_eq!(deaths[0].hitters, BTreeSet::from([Entity::Actor(B)]));
    assert_eq!(state.actors[&A].vitals.bleed, None);
    // With nobody to credit, the death has no hitters.
    let mut state = state_of(&[A]);
    let actor = state.actors.get_mut(&A).unwrap();
    actor.vitals.health.current = 1.0;
    actor.vitals.bleed = Some(bleed_of(9.0));
    actor.vitals.bleed.as_mut().unwrap().next_at = 2;
    let deaths = merged(&mut state, 2, Vec::new());
    assert!(deaths[0].hitters.is_empty());
}

// ---- Bandage

fn add_bandage(scenario: &mut Scenario, id: u32, x: f64) {
    scenario.state.items.insert(
        ItemId(id),
        GroundItem {
            building: None,
            loot: Loot::Bandage,
            unplaced_at: None,
            ..pending_item()
        },
    );
    let mut spec = body(x);
    spec.params.kind = crate::physics::KIND_PROP;
    spec.params.groups = crate::physics::LOOT_GROUP << 16 | 1;
    scenario.body(BodyId::Item(ItemId(id)), spec);
}

#[test]
fn a_bandage_is_left_unless_its_taker_bleeds_and_then_cures_without_healing() {
    let rules = rules();
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    add_bandage(&mut scenario, 20, 10.0);
    let mut game = scenario.start(5, 20);
    let tick = game.step(&rules).unwrap();
    assert!(game.state().items.contains_key(&ItemId(20)));
    assert!(
        !tick
            .changes
            .events
            .iter()
            .any(|event| matches!(event.fact, Fact::Pickup { .. }))
    );

    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    add_bandage(&mut scenario, 20, 10.0);
    let held = &mut scenario.state.actors.get_mut(&A).unwrap().vitals;
    held.bleed = Some(bleed_of(12.0));
    let health = held.health.current;
    let mut game = scenario.start(5, 20);
    let tick = game.step(&rules).unwrap();
    assert!(has(
        &tick,
        Fact::Pickup {
            actor: A,
            item: ItemId(20),
            count: 1
        }
    ));
    assert!(game.state().items.is_empty());
    let held = game.state().actors[&A].vitals;
    assert_eq!(held.bleed, None);
    assert_eq!(held.health.current, health, "a bandage does not heal");
}

// ---- Health kit

#[test]
fn a_kit_channel_heals_clears_bleed_and_spends_one_only_when_it_completes() {
    let rules = kit_rules();
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    medkits(&mut scenario, A, 2);
    let held = &mut scenario.state.actors.get_mut(&A).unwrap().vitals;
    held.health.current = 40.0;
    held.bleed = Some(bleed_of(30.0));
    let mut game = scenario.start(5, 200);
    use_kit(&mut game, 1);
    let started = game.step(&rules).unwrap();
    assert!(has(
        &started,
        Fact::ChannelStarted {
            actor: A,
            target: KIT
        }
    ));
    assert_eq!(game.state().actors[&A].vitals.health.current, 40.0);
    assert_eq!(count(&game), 2);
    // Pressing again during the channel does nothing.
    use_kit(&mut game, 2);
    let again = game.step(&rules).unwrap();
    assert!(!has(
        &again,
        Fact::ChannelStarted {
            actor: A,
            target: KIT
        }
    ));
    let almost = hold(&mut game, &rules, 58);
    assert!(!has(
        &almost,
        Fact::UtilityUsed {
            actor: A,
            utility: Utility::Medkit
        }
    ));
    assert_eq!(count(&game), 2);
    assert!(game.state().actors[&A].vitals.bleed.is_some());
    let done = hold(&mut game, &rules, 1);
    assert!(has(
        &done,
        Fact::UtilityUsed {
            actor: A,
            utility: Utility::Medkit
        }
    ));
    let actor = &game.state().actors[&A];
    assert_eq!(count(&game), 1);
    assert_eq!(
        actor.vitals.health.current,
        40.0 + rules.items.catalogue.consumable(Utility::Medkit).amount
    );
    assert_eq!(actor.vitals.bleed, None);
    assert_eq!(actor.channel, None);
    assert!(actor.deadlines.weapon_ready_at > 1);
}

#[test]
fn movement_and_stun_interrupt_a_kit_channel_without_spending_it() {
    let rules = kit_rules();
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    medkits(&mut scenario, A, 1);
    let mut game = scenario.start(5, 200);
    use_kit(&mut game, 1);
    game.step(&rules).unwrap();
    hold(&mut game, &rules, 20);
    submit(
        &mut game,
        A,
        22,
        22,
        Input {
            movement: [1.0, 0.0],
            ..Input::default()
        },
    );
    let tick = game.step(&rules).unwrap();
    assert!(has(
        &tick,
        Fact::ChannelStopped {
            actor: A,
            target: KIT
        }
    ));
    assert_eq!(count(&game), 1);
    assert_eq!(game.state().actors[&A].vitals.health.current, 90.0);

    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    medkits(&mut scenario, A, 1);
    scenario.state.actors.get_mut(&A).unwrap().statuses.insert(
        Status::Stun,
        Window {
            active_from: 3,
            expires_at: 1000,
        },
    );
    let mut game = scenario.start(5, 200);
    use_kit(&mut game, 1);
    game.step(&rules).unwrap();
    assert!(game.state().actors[&A].channel.is_some());
    let mut stopped = false;
    for _ in 0..4 {
        stopped |= has(
            &game.step(&rules).unwrap(),
            Fact::ChannelStopped {
                actor: A,
                target: KIT,
            },
        );
    }
    assert!(stopped);
    assert_eq!(count(&game), 1);
    assert_eq!(game.state().actors[&A].vitals.health.current, 90.0);
}

#[test]
fn a_kit_is_usable_at_full_health_while_bleeding_and_not_otherwise() {
    let rules = kit_rules();
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    medkits(&mut scenario, A, 1);
    scenario
        .state
        .actors
        .get_mut(&A)
        .unwrap()
        .vitals
        .health
        .current = 100.0;
    let mut game = scenario.start(5, 200);
    use_kit(&mut game, 1);
    let tick = game.step(&rules).unwrap();
    assert!(!has(
        &tick,
        Fact::ChannelStarted {
            actor: A,
            target: KIT
        }
    ));

    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    medkits(&mut scenario, A, 1);
    let held = &mut scenario.state.actors.get_mut(&A).unwrap().vitals;
    held.health.current = 100.0;
    held.bleed = Some(bleed_of(10.0));
    let mut game = scenario.start(5, 200);
    use_kit(&mut game, 1);
    let tick = game.step(&rules).unwrap();
    assert!(has(
        &tick,
        Fact::ChannelStarted {
            actor: A,
            target: KIT
        }
    ));
    let done = hold(&mut game, &rules, 60);
    assert!(has(
        &done,
        Fact::UtilityUsed {
            actor: A,
            utility: Utility::Medkit
        }
    ));
    assert_eq!(game.state().actors[&A].vitals.bleed, None);
    assert_eq!(count(&game), 0);
}

#[test]
fn without_the_kit_channel_a_medkit_stays_instant() {
    let rules = rules();
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    medkits(&mut scenario, A, 2);
    scenario
        .state
        .actors
        .get_mut(&A)
        .unwrap()
        .vitals
        .health
        .current = 40.0;
    let mut game = scenario.start(5, 20);
    use_kit(&mut game, 1);
    let tick = game.step(&rules).unwrap();
    assert!(!has(
        &tick,
        Fact::ChannelStarted {
            actor: A,
            target: KIT
        }
    ));
    assert!(has(
        &tick,
        Fact::UtilityUsed {
            actor: A,
            utility: Utility::Medkit
        }
    ));
    assert_eq!(count(&game), 1);
    assert_eq!(
        game.state().actors[&A].vitals.health.current,
        40.0 + rules.items.catalogue.consumable(Utility::Medkit).amount
    );
}

// ---- Blood (step 4)

#[test]
fn each_bleed_step_throws_a_drop_behind_the_aim_that_lands_and_leaves_at_its_lifetime() {
    let mut rules = rules();
    rules.rules.bleed.as_mut().unwrap().blood_lifetime = 6;
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    let actor = scenario.state.actors.get_mut(&A).unwrap();
    actor.aim = 0.0;
    actor.vitals.bleed = Some(Bleed {
        next_at: 2,
        ..bleed_of(2.0 * BLEEDING.per_tick)
    });
    keep_open(&mut scenario);
    let mut game = scenario.start(5, 40);
    let quiet = game.step(&rules).unwrap();
    assert!(quiet.changes.blood.is_empty() && game.state().blood.is_empty());
    let first = game.step(&rules).unwrap();
    let thrown: Vec<_> = first.changes.blood.values().copied().collect();
    assert_eq!(thrown.len(), 1, "one drop per bleed step");
    assert_eq!(
        game.state().blood.values().copied().collect::<Vec<_>>(),
        thrown
    );
    let drop = thrown[0];
    let from = game.state().blood.values().next().unwrap().from;
    // Aiming along +x, behind is -x: within the 90° arc, past the body.
    let (dx, dy) = (drop.at[0] - from[0], drop.at[1] - from[1]);
    assert!(dx < 0.0 && dy.abs() <= -dx + 1e-9, "{dx}, {dy}");
    assert_eq!(drop.thrown, 2);
    assert!(drop.landed > drop.thrown);
    assert_eq!(drop.until, drop.landed + 6);
    // The second step throws a second drop with the next ID; nothing else adds one.
    hold(&mut game, &rules, BLEEDING.interval);
    assert_eq!(
        game.state().blood.keys().map(|id| id.0).collect::<Vec<_>>(),
        [0, 1]
    );
    assert_eq!(
        game.state().actors[&A].vitals.bleed,
        None,
        "the pool is spent"
    );
    // Each decal leaves at the close of its `until` tick, and the change list names no removal: after the throws it
    // carries only a landing's settled drop.
    while game.state().blood.contains_key(&BloodId(0)) {
        let tick = game.step(&rules).unwrap();
        assert!(
            tick.changes
                .blood
                .values()
                .all(|drop| drop.landed == tick.tick)
        );
        assert!(tick.changes.removed.is_empty());
        assert!(tick.tick < drop.until + 1);
    }
    assert_eq!(
        game.state().blood.keys().map(|id| id.0).collect::<Vec<_>>(),
        [1]
    );
    hold(&mut game, &rules, BLEEDING.interval);
    assert!(game.state().blood.is_empty());
}

#[test]
fn without_bleed_content_no_blood_is_thrown() {
    let rules = Combat::default();
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    scenario.state.actors.get_mut(&A).unwrap().vitals.bleed = Some(Bleed {
        next_at: 1,
        ..bleed_of(4.0)
    });
    keep_open(&mut scenario);
    let mut game = scenario.start(5, 40);
    hold(&mut game, &rules, 8);
    assert!(game.state().blood.is_empty());
}

#[test]
fn a_wall_behind_the_bleeder_stops_each_drop_where_the_whole_decal_fits() {
    // Behind A (aiming +x) is -x, and a wall's face is at x = -25. No drop's decal crosses the face, and those thrown far
    // enough stop with the decal's disk touching it.
    let rules = rules();
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, 0.0);
    let actor = scenario.state.actors.get_mut(&A).unwrap();
    actor.aim = 0.0;
    actor.vitals.bleed = Some(Bleed {
        next_at: 1,
        ..bleed_of(20.0 * BLEEDING.per_tick)
    });
    scenario.static_box(0, [-35.0, -200.0, 10.0, 400.0], false);
    keep_open(&mut scenario);
    let mut game = scenario.start(5, 80);
    hold(&mut game, &rules, 30);
    let drops: Vec<_> = game.state().blood.values().copied().collect();
    assert!(drops.len() >= 5, "{}", drops.len());
    let gaps: Vec<f64> = drops.iter().map(|drop| drop.at[0] + 25.0).collect();
    assert!(
        gaps.iter().all(|&gap| gap >= blood::DECAL_RADIUS - 0.05),
        "{gaps:?}"
    );
    assert!(
        gaps.iter().any(|&gap| gap < blood::DECAL_RADIUS + 0.05),
        "{gaps:?}"
    );
}

/// A's bleed throws one drop on tick 1, landing on tick 1 + the flight. A aims along +x, so the drop flies toward -x.
fn one_drop(scenario: &mut Scenario) {
    add_actor(scenario, A, 0.0);
    let actor = scenario.state.actors.get_mut(&A).unwrap();
    actor.aim = 0.0;
    actor.vitals.bleed = Some(Bleed {
        next_at: 1,
        ..bleed_of(BLEEDING.per_tick)
    });
}

#[test]
fn a_door_shut_during_the_flight_stops_the_drop_where_the_whole_decal_fits() {
    // An open door's face at x = -26 lies across the planned landing; B, standing clear of the doorway, shuts it the tick
    // after the throw. The landing is settled on touchdown against the shut door. Seeds are tried until the planned
    // landing lies past the face, so the door has something to stop.
    const GATE: GateId = GateId(0);
    let rules = rules();
    for seed in 0..64 {
        let mut scenario = Scenario::default();
        one_drop(&mut scenario);
        add_actor(&mut scenario, B, -60.0);
        scenario.state.gates.insert(
            GATE,
            Gate {
                building: None,
                position: [-28.0, 0.0],
                open: true,
                door: true,
                ..Gate::default()
            },
        );
        scenario.gate_box_body(GATE, [-30.0, -200.0, 4.0, 400.0]);
        keep_open(&mut scenario);
        let mut game = scenario.start(seed, 40);
        let thrown = game.step(&rules).unwrap();
        let planned = thrown.changes.blood[&BloodId(0)];
        if planned.at[0] > -26.0 - blood::DECAL_RADIUS - 1.0 {
            continue;
        }
        submit(
            &mut game,
            B,
            2,
            2,
            Input {
                interact: true,
                target: Some(Target::Gate(GATE)),
                ..Input::default()
            },
        );
        game.step(&rules).unwrap();
        assert!(!game.state().gates[&GATE].open, "B shut the door");
        let landing = hold(&mut game, &rules, planned.landed - 2);
        assert_eq!(landing.tick, planned.landed);
        // The landing rewrites the drop, settled against the shut door.
        let settled = game.state().blood[&BloodId(0)];
        assert_eq!(landing.changes.blood[&BloodId(0)], settled);
        let gap = settled.at[0] + 26.0;
        assert!(
            (blood::DECAL_RADIUS - 0.05..blood::DECAL_RADIUS + 0.05).contains(&gap),
            "{gap}"
        );
        return;
    }
    panic!("no seed planned a landing past the door");
}

#[test]
fn a_drop_with_no_room_for_its_decal_even_at_its_origin_is_lost() {
    // A test actor's body is narrower than a decal, so it can stand 5 units from a wall, closer than a decal's radius.
    let rules = rules();
    let mut scenario = Scenario::default();
    one_drop(&mut scenario);
    scenario.static_box(0, [-15.0, -200.0, 10.0, 400.0], false);
    keep_open(&mut scenario);
    let mut game = scenario.start(5, 40);
    let thrown = game.step(&rules).unwrap();
    let planned = thrown.changes.blood[&BloodId(0)];
    let landing = hold(&mut game, &rules, planned.landed - thrown.tick);
    assert_eq!(landing.tick, planned.landed);
    assert!(landing.changes.removed.contains(&Entity::Blood(BloodId(0))));
    assert!(!landing.changes.blood.contains_key(&BloodId(0)));
    assert!(game.state().blood.is_empty());
    assert_eq!(game.state().blood_thrown, 1, "its ID is not reused");
}
