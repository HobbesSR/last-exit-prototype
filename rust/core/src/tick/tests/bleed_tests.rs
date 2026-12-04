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
    apply::merge(state, 9, tick, Some(BLEEDING), &mut effects)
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
