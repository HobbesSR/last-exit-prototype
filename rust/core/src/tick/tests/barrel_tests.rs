use std::sync::Arc;

use super::*;
use crate::physics::{BodyParams, KIND_PROP, PROP_GROUP, QUERY_SOLID_PROP, SHAPE_BOX, SHAPE_CIRCLE};
use crate::sight::{GateSet, SightIndex};

fn barrel_rules() -> ExplosiveBarrelRules {
    ExplosiveBarrelRules {
        radius: 14.0,
        fuse_ticks: 18,
        chain_fuse_ticks: 6,
        blast_radius: 160.0,
        damage: 75.0,
        impulse: 400.0,
        actor_impulse_limit: 600.0,
    }
}

fn barrel_body(at: Point) -> BodySpec {
    BodySpec {
        params: BodyParams {
            kind: KIND_PROP,
            map_geometry: false,
            pose: [at[0], at[1], 0.0, 0.0, 0.0, 0.0],
            material: [2.5, 0.4, 0.0],
            damping: [Some(2.5), Some(2.5)],
            groups: ((PROP_GROUP | QUERY_SOLID_PROP) << 16) | 0x0007,
        },
        shape: SHAPE_CIRCLE,
        dimensions: [14.0, 0.0],
        vertices: Vec::new(),
        speed_limit: f64::INFINITY,
        tip_radius: 14.0,
    }
}

fn crate_body(at: Point) -> BodySpec {
    BodySpec {
        params: BodyParams {
            kind: KIND_PROP,
            map_geometry: false,
            pose: [at[0], at[1], 0.0, 0.0, 0.0, 0.0],
            material: [2.0, 0.4, 0.0],
            damping: [Some(2.0), Some(2.0)],
            groups: ((PROP_GROUP | QUERY_SOLID_PROP) << 16) | 0x0007,
        },
        shape: SHAPE_BOX,
        dimensions: [24.0, 12.0],
        vertices: Vec::new(),
        speed_limit: f64::INFINITY,
        tip_radius: 26.832_815_729_997_478,
    }
}

fn actor_at(at: Point) -> BodySpec {
    let mut spec = body(at[0]);
    spec.params.pose[1] = at[1];
    spec
}

fn combat_with_barrels() -> Combat {
    let mut combat = Combat::default();
    combat.rules.explosive_barrel = Some(barrel_rules());
    combat
}

fn add_actor(scenario: &mut Scenario, id: ActorId, at: Point, hp: f64, kit: Option<Kit>) {
    let mut record = actor(Presence::Active);
    record.vitals.health.current = hp;
    record.vitals.health.max = hp;
    record.kit = kit;
    scenario.state.actors.insert(id, record);
    scenario.body(BodyId::Actor(id), actor_at(at));
}

fn equip_pistol(scenario: &mut Scenario, id: ActorId) {
    let record = scenario.state.actors.get_mut(&id).unwrap();
    let item = ItemId(id.seat + 1);
    record.inventory.slots[0] = Some(CarriedItem {
        id: item,
        lineage: item,
        equipment: Equipment {
            kind: EquipmentKind::Firearm {
                kind: WeaponKind::Pistol,
                rounds: 12,
            },
            quality: 1,
        },
    });
}

fn push_cmd(game: &mut Match, actor_id: ActorId, tick: Tick, input: Input) {
    submit(game, actor_id, tick, u64::from(tick), input);
}

#[test]
fn shot_ignites_barrel_then_wall_blocked_falloff_blast_damages_pushes_and_removes() {
    let mut scenario = Scenario::default();
    // Wall at x=250..270 blocking line of sight between barrel at (200, 0) and hidden C at (290, 0).
    scenario.static_box(1, [250.0, -80.0, 20.0, 160.0], false);
    scenario.sight(
        Arc::new(SightIndex::new(
            &[250.0, -80.0, 250.0, 80.0],
            &[1, -1, 1, 2, 0, 1, 2, 0, 0],
            &[],
            &[0],
            &[0, 0, 0, 0, 0],
        )),
        Arc::new(GateSet::new(&[], &[0], &[], &[0, 0, 0, 0, 0])),
    );

    // Shooter A at (60, 0) shoots east (+X) at barrel 0 at (200, 0).
    add_actor(&mut scenario, A, [60.0, 0.0], 100.0, None);
    equip_pistol(&mut scenario, A);
    // Victim B at (200, 50) (distance 50) and hidden C behind the wall at (290, 0) (distance 90).
    add_actor(&mut scenario, B, [200.0, 50.0], 150.0, Some(Kit::Warden));
    add_actor(&mut scenario, C, [290.0, 0.0], 100.0, None);
    // Explosive barrel prop 0 at (200, 0), dynamic crate prop 1 at (200, -80) (distance 80).
    scenario.state.barrels.insert(0, Barrel::default());
    scenario.body(BodyId::Prop(0), barrel_body([200.0, 0.0]));
    scenario.body(BodyId::Prop(1), crate_body([200.0, -80.0]));

    let mut game = scenario.start(1, 200);
    let combat = combat_with_barrels();
    let mut presentation = presentation::Presentation::default();

    let b_hp_before = game.state().actors[&B].vitals.health.current;
    let c_hp_before = game.state().actors[&C].vitals.health.current;
    let crate_before = game.position(BodyId::Prop(1)).expect("crate");
    let c_before = game.position(BodyId::Actor(C)).expect("C");

    let mut ignited_tick = None;
    let mut exploded_tick = None;
    let mut explosion_effect = None;

    for tick in 1..=35 {
        if tick == 1 {
            push_cmd(
                &mut game,
                A,
                tick,
                Input {
                    attack: true,
                    aim: Some(0.0),
                    ..Input::default()
                },
            );
        }
        let done = game.step(&combat).expect("step");
        let effects = presentation.take(
            done.tick,
            &done.changes,
            &done.discontinuities,
            game.state(),
            120.0,
            &combat.items.catalogue,
        );
        if ignited_tick.is_none()
            && game
                .state()
                .barrels
                .get(&0)
                .and_then(|b| b.fuse)
                .is_some()
        {
            ignited_tick = Some(done.tick);
            assert_eq!(game.state().barrels[&0].fuse, Some(18));
            assert_eq!(game.state().barrels[&0].igniter, Some(Entity::Actor(A)));
        }
        if done
            .changes
            .events
            .iter()
            .any(|e| matches!(e.fact, Fact::BarrelExploded { prop: 0, .. }))
        {
            exploded_tick = Some(done.tick);
            explosion_effect = effects
                .iter()
                .find(|e| e.kind == presentation::EffectKind::Explosion)
                .map(|e| e.radius);
            assert!(
                done.discontinuities
                    .contains(&Discontinuity::Removed(BodyId::Prop(0))),
                "barrel body is removed on detonation"
            );
            break;
        }
    }

    let ignited_tick = ignited_tick.expect("shot ignited barrel");
    let exploded_tick = exploded_tick.expect("barrel detonated");
    assert_eq!(exploded_tick - ignited_tick, 18, "detonates after fuse_ticks");
    assert!(!game.state().barrels.contains_key(&0));
    assert!(game.position(BodyId::Prop(0)).is_none());
    let effect_radius = explosion_effect.expect("explosion effect emitted");
    assert_eq!(effect_radius, 160.0);

    // Victim B at distance 50 takes linear-falloff damage: 75 * (1 - 50/160) ≈ 51.56.
    let b_damage = b_hp_before - game.state().actors[&B].vitals.health.current;
    let expected_b = 75.0 * (1.0 - 50.0 / 160.0);
    assert!(
        (b_damage - expected_b).abs() < 1.0,
        "expected linear falloff damage ~{expected_b}, got {b_damage}"
    );
    // Victim C behind the wall takes no damage.
    assert_eq!(game.state().actors[&C].vitals.health.current, c_hp_before);

    // Step one more tick so carried blast impulses move B and the crate, while C stays put.
    game.step(&combat).expect("impulse step");
    let b_after = game.position(BodyId::Actor(B)).expect("B");
    let c_after = game.position(BodyId::Actor(C)).expect("C");
    let crate_after = game.position(BodyId::Prop(1)).expect("crate");
    assert!(
        b_after[1] > 50.5,
        "B pushed south away from blast: {b_after:?}"
    );
    assert!(
        crate_after[1] < crate_before[1] - 0.5,
        "dynamic crate pushed north away from blast: {crate_before:?} -> {crate_after:?}"
    );
    assert!(
        (c_after[0] - c_before[0]).abs() < 1e-6 && (c_after[1] - c_before[1]).abs() < 1e-6,
        "C behind wall unmoved: {c_before:?} -> {c_after:?}"
    );
}

#[test]
fn melee_and_warden_attacks_ignite_barrels() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, C, [-400.0, 0.0], 100.0, None);
    add_actor(&mut scenario, B, [200.0, 0.0], 150.0, Some(Kit::Warden));
    // Barrel 0 east (within melee reach and arc), Barrel 1 west (outside melee arc, inside Warden pulse).
    scenario.state.barrels.insert(0, Barrel::default());
    scenario.body(BodyId::Prop(0), barrel_body([260.0, 0.0]));
    scenario.state.barrels.insert(1, Barrel::default());
    scenario.body(BodyId::Prop(1), barrel_body([110.0, 0.0]));

    let mut game = scenario.start(2, 100);
    let combat = combat_with_barrels();

    push_cmd(
        &mut game,
        B,
        1,
        Input {
            attack: true,
            aim: Some(0.0),
            ..Input::default()
        },
    );
    game.step(&combat).expect("melee step");
    assert_eq!(game.state().barrels[&0].fuse, Some(18));
    assert_eq!(game.state().barrels[&1].fuse, None);

    push_cmd(
        &mut game,
        B,
        2,
        Input {
            skill: true,
            ..Input::default()
        },
    );
    game.step(&combat).expect("warden pulse step");
    assert_eq!(game.state().barrels[&1].fuse, Some(18));
}

#[test]
fn barrel_explosion_chains_to_nearby_barrel_with_stagger_and_pushes_it() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, C, [-400.0, 0.0], 100.0, None);
    // Barrel 0 already on its final tick; Barrel 1 intact 100 units east (inside 160 blast radius).
    scenario.state.barrels.insert(
        0,
        Barrel {
            fuse: Some(1),
            igniter: Some(Entity::Actor(A)),
        },
    );
    scenario.body(BodyId::Prop(0), barrel_body([200.0, 0.0]));
    scenario.state.barrels.insert(1, Barrel::default());
    scenario.body(BodyId::Prop(1), barrel_body([300.0, 0.0]));

    let mut game = scenario.start(3, 100);
    let combat = combat_with_barrels();

    // Tick 1: barrel 0 detonates and chain-ignites barrel 1 with chain_fuse_ticks (6).
    let done1 = game.step(&combat).expect("tick 1");
    assert!(
        done1
            .changes
            .events
            .iter()
            .any(|e| matches!(e.fact, Fact::BarrelExploded { prop: 0, .. }))
    );
    assert!(!game.state().barrels.contains_key(&0));
    assert_eq!(game.state().barrels[&1].fuse, Some(6));
    assert_eq!(game.state().barrels[&1].igniter, Some(Entity::Actor(A)));

    // Tick 2: barrel 1 is pushed east by barrel 0's blast impulse while counting down.
    game.step(&combat).expect("tick 2");
    let b1_pos = game.position(BodyId::Prop(1)).expect("barrel 1");
    assert!(
        b1_pos[0] > 300.5,
        "chaining barrel was pushed east: {b1_pos:?}"
    );
    assert_eq!(game.state().barrels[&1].fuse, Some(5));

    // Advance 5 more ticks: barrel 1 detonates on tick 7 (stagger = 6 ticks after barrel 0).
    let mut b1_exploded = None;
    for _ in 0..5 {
        let done = game.step(&combat).expect("tick");
        if done
            .changes
            .events
            .iter()
            .any(|e| matches!(e.fact, Fact::BarrelExploded { prop: 1, .. }))
        {
            b1_exploded = Some(done.tick);
        }
    }
    assert_eq!(b1_exploded, Some(7));
    assert!(!game.state().barrels.contains_key(&1));
}
