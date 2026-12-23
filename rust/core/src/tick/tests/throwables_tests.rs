use super::*;
use crate::physics::{BodyParams, KIND_PROP, LOOT_GROUP, SHAPE_CIRCLE};
use crate::sight::{GateSet, SightIndex};
use std::sync::Arc;

fn throwable_tuning(kind: ToolKind) -> ThrowableTuning {
    match kind {
        ToolKind::ConcussionGrenade => ThrowableTuning {
            stack_capacity: 3,
            spawn_count: 2,
            cooldown: 30,
            speed: 24.0,
            life: 18,
            blast_radius: 130.0,
            damage: 0.0,
            impulse: 500.0,
            actor_impulse_limit: 600.0,
            stun_ticks: 0,
            silent: false,
        },
        ToolKind::ThrowingStar => ThrowableTuning {
            stack_capacity: 5,
            spawn_count: 3,
            cooldown: 6,
            speed: 48.0,
            life: 18,
            blast_radius: 0.0,
            damage: 35.0,
            impulse: 0.0,
            actor_impulse_limit: 0.0,
            stun_ticks: 0,
            silent: true,
        },
        ToolKind::Flashbang => ThrowableTuning {
            stack_capacity: 3,
            spawn_count: 2,
            cooldown: 30,
            speed: 24.0,
            life: 18,
            blast_radius: 140.0,
            damage: 0.0,
            impulse: 0.0,
            actor_impulse_limit: 0.0,
            stun_ticks: 40,
            silent: false,
        },
        ToolKind::ExplosiveGrenade => ThrowableTuning {
            stack_capacity: 3,
            spawn_count: 2,
            cooldown: 30,
            speed: 24.0,
            life: 18,
            blast_radius: 120.0,
            damage: 50.0,
            impulse: 300.0,
            actor_impulse_limit: 600.0,
            stun_ticks: 0,
            silent: false,
        },
        _ => panic!("not a throwable"),
    }
}

fn combat() -> Combat {
    let mut combat = Combat::default();
    combat.items.switches.dedicated_tool_slot = true;
    for (kind, tier) in [
        (ToolKind::ConcussionGrenade, 1),
        (ToolKind::ThrowingStar, 2),
        (ToolKind::Flashbang, 3),
        (ToolKind::ExplosiveGrenade, 4),
    ] {
        combat.items.catalogue.insert(
            kind.definition_id().into(),
            ItemDefinition {
                tier,
                labels: vec!["tool".into(), "throwable".into()],
                tuning: ItemTuning::Tool {
                    cooldown: None,
                    throwable: Some(throwable_tuning(kind)),
                },
            },
        );
    }
    combat.items.catalogue.insert(
        "dash".into(),
        ItemDefinition {
            tier: 2,
            labels: vec!["tool".into()],
            tuning: ItemTuning::Tool {
                cooldown: Some(120),
                throwable: None,
            },
        },
    );
    combat
}

fn tool_item(kind: ToolKind, count: u32) -> Loot {
    Loot::Equipment(Equipment {
        kind: EquipmentKind::Tool { kind, count },
        quality: 1,
    })
}

fn carried_tool(id: u32, kind: ToolKind, count: u32) -> CarriedItem {
    CarriedItem {
        id: ItemId(id),
        lineage: ItemId(id),
        equipment: Equipment {
            kind: EquipmentKind::Tool { kind, count },
            quality: 1,
        },
    }
}

fn throw_step(
    game: &mut Match,
    rules: &Combat,
    tick: Tick,
    skill: bool,
    aim: Option<f64>,
) -> CompletedTick {
    submit(
        game,
        A,
        tick,
        u64::from(tick),
        Input {
            skill,
            aim,
            ..Input::default()
        },
    );
    game.step(rules).unwrap()
}

fn prop_body(x: f64, y: f64) -> BodySpec {
    BodySpec {
        params: BodyParams {
            kind: KIND_PROP,
            map_geometry: false,
            pose: [x, y, 0.0, 0.0, 0.0, 0.0],
            material: [0.5, 0.4, 0.0],
            damping: [Some(4.0), Some(4.0)],
            groups: (LOOT_GROUP << 16) | 0x000f,
        },
        shape: SHAPE_CIRCLE,
        dimensions: [8.0, 0.0],
        vertices: Vec::new(),
        speed_limit: f64::INFINITY,
        tip_radius: 0.0,
    }
}

#[test]
fn q_slot_stacks_same_throwable_respects_capacity_and_rejects_other_tools() {
    let rules = combat();
    let mut inv = Inventory::default();

    // Pick up 2 explosive grenades into empty Q slot, preserving selected slot 0.
    let t1 = inv
        .take(
            ItemId(1),
            ItemId(1),
            tool_item(ToolKind::ExplosiveGrenade, 2),
            &rules.items,
        )
        .expect("takes first stack");
    assert_eq!(t1.count, 2);
    assert_eq!(t1.remaining, None);
    assert_eq!(inv.selected, 0);
    assert_eq!(
        inv.slots[inventory::TOOL_SLOT].unwrap().equipment.kind,
        EquipmentKind::Tool {
            kind: ToolKind::ExplosiveGrenade,
            count: 2,
        }
    );

    // Different tool is rejected while Q slot is occupied.
    assert!(
        inv.take(
            ItemId(2),
            ItemId(2),
            tool_item(ToolKind::Flashbang, 1),
            &rules.items
        )
        .is_none()
    );
    assert!(
        inv.take(
            ItemId(3),
            ItemId(3),
            tool_item(ToolKind::Dash, 0),
            &rules.items
        )
        .is_none()
    );

    // Picking up 2 more of the same grenade stacks to capacity 3 and leaves 1 on the ground.
    let t2 = inv
        .take(
            ItemId(4),
            ItemId(4),
            tool_item(ToolKind::ExplosiveGrenade, 2),
            &rules.items,
        )
        .expect("stacks up to capacity");
    assert_eq!(t2.count, 1);
    assert_eq!(t2.remaining, Some(tool_item(ToolKind::ExplosiveGrenade, 1)));
    assert_eq!(
        inv.slots[inventory::TOOL_SLOT].unwrap().equipment.kind,
        EquipmentKind::Tool {
            kind: ToolKind::ExplosiveGrenade,
            count: 3,
        }
    );

    // Full stack rejects additional pickups of the same kind.
    assert!(
        inv.take(
            ItemId(5),
            ItemId(5),
            tool_item(ToolKind::ExplosiveGrenade, 1),
            &rules.items
        )
        .is_none()
    );
}

#[test]
fn throw_consumes_one_unit_rejects_cooldown_and_clears_last_unit() {
    let rules = combat();
    let mut scenario = Scenario::default();
    let mut owner = actor(Presence::Active);
    owner.inventory.slots[inventory::TOOL_SLOT] =
        Some(carried_tool(10, ToolKind::ExplosiveGrenade, 2));
    scenario.state.actors.insert(A, owner);
    scenario.body(BodyId::Actor(A), body(0.0));
    let mut game = scenario.start(1, 200);

    // Tick 1: throw first unit (2 -> 1).
    let first = throw_step(&mut game, &rules, 1, true, Some(0.0));
    assert_eq!(
        game.state().actors[&A].inventory.slots[inventory::TOOL_SLOT]
            .unwrap()
            .equipment
            .kind,
        EquipmentKind::Tool {
            kind: ToolKind::ExplosiveGrenade,
            count: 1,
        }
    );
    assert_eq!(game.state().projectiles.len(), 1);
    assert_eq!(game.state().actors[&A].deadlines.skill_ready_at, 31);
    assert!(first.changes.events.iter().any(|e| matches!(
        e.fact,
        Fact::Placed {
            source: Entity::Actor(A),
            placed: Entity::Projectile(_),
        }
    )));

    // Tick 2: Q during cooldown is rejected and does NOT consume the remaining unit.
    let rejected = throw_step(&mut game, &rules, 2, true, Some(0.0));
    assert!(rejected.changes.events.iter().any(|e| matches!(
        e.fact,
        Fact::Rejected {
            actor: A,
            reason: Rejection::SkillCooldown,
        }
    )));
    assert_eq!(
        game.state().actors[&A].inventory.slots[inventory::TOOL_SLOT]
            .unwrap()
            .equipment
            .kind,
        EquipmentKind::Tool {
            kind: ToolKind::ExplosiveGrenade,
            count: 1,
        }
    );
    assert_eq!(game.state().projectiles.len(), 1);

    // Wait until cooldown expires at tick 31, then throw the last unit (1 -> None).
    for tick in 3..31 {
        throw_step(&mut game, &rules, tick, false, None);
    }
    let last = throw_step(&mut game, &rules, 31, true, Some(0.0));
    assert!(game.state().actors[&A].inventory.slots[inventory::TOOL_SLOT].is_none());
    assert!(last.changes.events.iter().any(|e| matches!(
        e.fact,
        Fact::Placed {
            source: Entity::Actor(A),
            placed: Entity::Projectile(_),
        }
    )));
}

#[test]
fn explosive_grenade_stops_at_wall_and_applies_damage_impulse_and_explosion_effect() {
    let rules = combat();
    let mut scenario = Scenario::default();
    let mut owner = actor(Presence::Active);
    owner.inventory.slots[inventory::TOOL_SLOT] =
        Some(carried_tool(10, ToolKind::ExplosiveGrenade, 1));
    scenario.state.actors.insert(A, owner);
    scenario.body(BodyId::Actor(A), body(0.0));

    // Victim B in blast range ahead of the wall, and hidden C behind the wall.
    scenario.state.actors.insert(C, actor(Presence::Active));
    scenario.body(BodyId::Actor(C), body(200.0));
    let shielded = ActorId {
        kind: ActorKind::Contestant,
        seat: 12,
    };
    scenario
        .state
        .actors
        .insert(shielded, actor(Presence::Active));
    scenario.body(BodyId::Actor(shielded), body(255.0));
    scenario.static_box(1, [220.0, -60.0, 20.0, 120.0], false);
    scenario.sight(
        Arc::new(SightIndex::new(
            &[220.0, -60.0, 220.0, 60.0],
            &[1, -1, 1, 2, 0, 1, 2, 0, 0],
            &[],
            &[0],
            &[0, 0, 0, 0, 0],
        )),
        Arc::new(GateSet::new(&[], &[0], &[], &[0, 0, 0, 0, 0])),
    );

    let mut game = scenario.start(1, 200);
    throw_step(&mut game, &rules, 1, true, Some(0.0));

    // Advance through the 18-tick fuse (detonates on tick 18).
    let mut detonation = None;
    for tick in 2..=18 {
        let step = throw_step(&mut game, &rules, tick, false, None);
        if step
            .changes
            .events
            .iter()
            .any(|e| matches!(e.fact, Fact::ThrowableDetonated { .. }))
        {
            detonation = Some(step);
        }
    }
    let detonation = detonation.expect("grenade detonates at fuse expiry");
    assert!(game.state().projectiles.is_empty());
    assert_eq!(game.state().actors[&C].vitals.health.current, 40.0);
    assert_eq!(game.state().actors[&shielded].vitals.health.current, 90.0);

    let mut presentation = presentation::Presentation::default();
    let effects = presentation.take(
        detonation.tick,
        &detonation.changes,
        &detonation.discontinuities,
        game.state(),
        0.0,
        &rules.items.catalogue,
    );
    assert!(effects.iter().any(|e| {
        e.kind == presentation::EffectKind::Explosion && (e.radius - 120.0).abs() < 1e-6
    }));

    // Impulse carries to tick 19 and pushes C backward (left, since grenade stopped past C at wall).
    let before_c = game.position(BodyId::Actor(C)).unwrap()[0];
    let pushed = throw_step(&mut game, &rules, 19, false, None);
    let after_c = pushed.solved.position(BodyId::Actor(C)).unwrap()[0];
    assert!(
        after_c < before_c - 1.0,
        "explosive blast pushes C: {before_c} -> {after_c}"
    );
}

#[test]
fn flashbang_extends_stun_window_without_adding_and_emits_flash_effect() {
    let rules = combat();
    let mut scenario = Scenario::default();
    let mut owner = actor(Presence::Active);
    owner.inventory.slots[inventory::TOOL_SLOT] = Some(carried_tool(10, ToolKind::Flashbang, 1));
    scenario.state.actors.insert(A, owner);
    scenario.body(BodyId::Actor(A), body(0.0));

    // Target C already has a shorter stun that expires at tick 30; target B has a longer stun to tick 80.
    let mut c_actor = actor(Presence::Active);
    c_actor.statuses.insert(
        Status::Stun,
        Window {
            active_from: 1,
            expires_at: 30,
        },
    );
    scenario.state.actors.insert(C, c_actor);
    scenario.body(BodyId::Actor(C), body(200.0));

    let mut b_actor = actor(Presence::Active);
    b_actor.statuses.insert(
        Status::Stun,
        Window {
            active_from: 1,
            expires_at: 80,
        },
    );
    scenario.state.actors.insert(B, b_actor);
    scenario.body(BodyId::Actor(B), body(210.0));

    let mut game = scenario.start(1, 200);
    throw_step(&mut game, &rules, 1, true, Some(0.0));
    let mut detonation = None;
    for tick in 2..=18 {
        let step = throw_step(&mut game, &rules, tick, false, None);
        if step
            .changes
            .events
            .iter()
            .any(|e| matches!(e.fact, Fact::ThrowableDetonated { .. }))
        {
            detonation = Some(step);
        }
    }
    let detonation = detonation.expect("flashbang detonates");
    assert_eq!(
        game.state().actors[&C].statuses[&Status::Stun],
        Window {
            active_from: 19,
            expires_at: 59
        }
    );
    assert_eq!(
        game.state().actors[&B].statuses[&Status::Stun].expires_at,
        80
    );
    assert_eq!(game.state().actors[&C].vitals.health.current, 90.0);

    let mut presentation = presentation::Presentation::default();
    let effects = presentation.take(
        detonation.tick,
        &detonation.changes,
        &detonation.discontinuities,
        game.state(),
        0.0,
        &rules.items.catalogue,
    );
    assert!(
        effects.iter().any(|e| {
            e.kind == presentation::EffectKind::Flash && (e.radius - 140.0).abs() < 1e-6
        })
    );
}

#[test]
fn concussion_grenade_applies_physical_impulse_without_damage_and_emits_concussion_effect() {
    let rules = combat();
    let mut scenario = Scenario::default();
    let mut owner = actor(Presence::Active);
    owner.inventory.slots[inventory::TOOL_SLOT] =
        Some(carried_tool(10, ToolKind::ConcussionGrenade, 1));
    scenario.state.actors.insert(A, owner);
    scenario.body(BodyId::Actor(A), body(0.0));

    scenario.state.actors.insert(C, actor(Presence::Active));
    scenario.body(BodyId::Actor(C), body(240.0));
    scenario.body(BodyId::Prop(0), prop_body(230.0, 0.0));

    let mut game = scenario.start(1, 200);
    throw_step(&mut game, &rules, 1, true, Some(0.0));
    let mut detonation = None;
    for tick in 2..=18 {
        let step = throw_step(&mut game, &rules, tick, false, None);
        if step
            .changes
            .events
            .iter()
            .any(|e| matches!(e.fact, Fact::ThrowableDetonated { .. }))
        {
            detonation = Some(step);
        }
    }
    let detonation = detonation.expect("concussion detonates");
    assert_eq!(game.state().actors[&C].vitals.health.current, 90.0);

    let mut presentation = presentation::Presentation::default();
    let effects = presentation.take(
        detonation.tick,
        &detonation.changes,
        &detonation.discontinuities,
        game.state(),
        0.0,
        &rules.items.catalogue,
    );
    assert!(effects.iter().any(|e| {
        e.kind == presentation::EffectKind::Concussion && (e.radius - 130.0).abs() < 1e-6
    }));

    let before_c = game.position(BodyId::Actor(C)).unwrap()[0];
    let before_prop = game.position(BodyId::Prop(0)).unwrap()[0];
    let after = throw_step(&mut game, &rules, 19, false, None);
    let after_c = after.solved.position(BodyId::Actor(C)).unwrap()[0];
    let after_prop = after.solved.position(BodyId::Prop(0)).unwrap()[0];
    assert!(
        after_c > before_c + 1.0,
        "concussion pushes C away: {before_c} -> {after_c}"
    );
    assert!(
        after_prop > before_prop + 1.0,
        "concussion pushes prop away: {before_prop} -> {after_prop}"
    );
}

#[test]
fn throwing_star_is_fast_silent_high_damage_with_very_short_cooldown() {
    let mut rules = combat();
    rules.rules.hearing = Some(Hearing {
        ticks: 80,
        width: 1000.0,
        height: 1000.0,
        cell_size: 200.0,
    });
    let mut scenario = Scenario::default();
    let mut owner = actor(Presence::Active);
    owner.inventory.slots[inventory::TOOL_SLOT] = Some(carried_tool(10, ToolKind::ThrowingStar, 3));
    scenario.state.actors.insert(A, owner);
    scenario.body(BodyId::Actor(A), body(0.0));
    scenario.state.actors.insert(C, actor(Presence::Active));
    scenario.body(BodyId::Actor(C), body(40.0));

    let mut game = scenario.start(1, 200);
    let tick1 = throw_step(&mut game, &rules, 1, true, Some(0.0));
    assert_eq!(game.state().actors[&C].vitals.health.current, 55.0);
    assert!(
        !tick1
            .changes
            .events
            .iter()
            .any(|e| matches!(e.fact, Fact::ShotFired { .. } | Fact::Heard { .. }))
    );
    assert_eq!(game.state().actors[&A].deadlines.skill_ready_at, 7);

    // Very short 6-tick cooldown allows another throw at tick 7.
    for tick in 2..7 {
        throw_step(&mut game, &rules, tick, false, None);
    }
    throw_step(&mut game, &rules, 7, true, Some(0.0));
    assert_eq!(game.state().actors[&C].vitals.health.current, 20.0);
    assert_eq!(
        game.state().actors[&A].inventory.slots[inventory::TOOL_SLOT]
            .unwrap()
            .equipment
            .kind,
        EquipmentKind::Tool {
            kind: ToolKind::ThrowingStar,
            count: 1,
        }
    );
}

#[test]
fn dropping_throwable_stack_scatters_single_units_that_restack_on_pickup() {
    let rules = combat();
    let mut scenario = Scenario::default();
    let mut owner = actor(Presence::Active);
    owner.inventory.slots[inventory::TOOL_SLOT] = Some(carried_tool(10, ToolKind::ThrowingStar, 3));
    scenario.state.actors.insert(A, owner);
    scenario.body(BodyId::Actor(A), body(0.0));
    let mut game = scenario.start(1, 200);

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
    game.step(&rules).unwrap();
    assert!(game.state().actors[&A].inventory.slots[inventory::TOOL_SLOT].is_none());
    let stars: Vec<_> = game
        .state()
        .items
        .values()
        .filter(|item| {
            matches!(
                item.loot,
                Loot::Equipment(Equipment {
                    kind: EquipmentKind::Tool {
                        kind: ToolKind::ThrowingStar,
                        count: 1,
                    },
                    ..
                })
            )
        })
        .collect();
    assert_eq!(stars.len(), 3, "dropping a 3-stack scatters 3 single units");
}

#[test]
fn oversized_ground_throwable_splits_with_distinct_id_and_preserved_lineage() {
    let rules = combat();
    let mut inv = Inventory::default();
    let split = inv
        .take(
            ItemId(20),
            ItemId(7),
            tool_item(ToolKind::ExplosiveGrenade, 4),
            &rules.items,
        )
        .expect("empty Q takes capacity from oversized ground stack");
    assert_eq!(split.count, 3);
    assert_eq!(split.split_slots, vec![inventory::TOOL_SLOT]);
    assert_eq!(
        split.remaining,
        Some(tool_item(ToolKind::ExplosiveGrenade, 1))
    );

    let mut scenario = Scenario::default();
    scenario.state.actors.insert(A, actor(Presence::Active));
    scenario.body(BodyId::Actor(A), body(0.0));
    scenario.state.items.insert(
        ItemId(20),
        GroundItem {
            building: None,
            loot: tool_item(ToolKind::ExplosiveGrenade, 4),
            lineage: Some(ItemId(7)),
            unplaced_at: Some([10.0, 0.0]),
            dropped_by: None,
            pickup_ready_at: 0,
        },
    );
    let mut game = scenario.start(1, 200);
    submit(
        &mut game,
        A,
        1,
        1,
        Input {
            interact: true,
            target: Some(Target::Item(ItemId(20))),
            ..Input::default()
        },
    );
    game.step(&rules).unwrap();

    let carried = game.state().actors[&A].inventory.slots[inventory::TOOL_SLOT]
        .expect("oversized ground stack fills Q");
    assert_ne!(carried.id, ItemId(20), "split Q stack gets a fresh ItemId");
    assert_eq!(carried.lineage, ItemId(7), "split preserves lineage");
    assert_eq!(
        carried.equipment.kind,
        EquipmentKind::Tool {
            kind: ToolKind::ExplosiveGrenade,
            count: 3,
        }
    );
    let remaining = game
        .state()
        .items
        .get(&ItemId(20))
        .expect("remainder stays on the ground under its original ItemId");
    assert_eq!(remaining.lineage, Some(ItemId(7)));
    assert_eq!(remaining.loot, tool_item(ToolKind::ExplosiveGrenade, 1));
}
