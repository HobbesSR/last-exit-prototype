use super::*;
use crate::tick::movement::{DASH_COOLDOWN, DASH_DURATION};

fn scenario() -> Scenario {
    let mut scenario = Scenario::default();
    let mut owner = actor(Presence::Active);
    owner.inventory.slots[inventory::TOOL_SLOT] = Some(CarriedItem {
        id: ItemId(100),
        lineage: ItemId(100),
        equipment: Equipment {
            kind: EquipmentKind::Tool {
                kind: ToolKind::Dash,
                count: 0,
            },
            quality: 1,
        },
    });
    scenario.state.actors.insert(A, owner);
    scenario.body(BodyId::Actor(A), body(0.0));
    scenario
}

fn combat() -> Combat {
    let mut combat = Combat::default();
    combat.items.switches.dedicated_tool_slot = true;
    combat.items.catalogue.insert(
        "dash".into(),
        ItemDefinition {
            tier: 2,
            labels: vec!["tool".into()],
            tuning: ItemTuning::Tool {
                cooldown: Some(DASH_COOLDOWN),
                throwable: None,
            },
        },
    );
    combat
}

fn step_dash(game: &mut Match, tick: Tick, skill: bool, aim: Option<f64>) -> CompletedTick {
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
    game.step(&combat()).unwrap()
}

fn has_dashed(tick: &CompletedTick, actor: ActorId) -> bool {
    tick.changes
        .events
        .iter()
        .any(|e| matches!(e.fact, Fact::Dashed { actor: a } if a == actor))
}

#[test]
fn q_immediately_dashes_in_aim_direction_and_respects_cooldown_for_repeat_use() {
    let mut game = scenario().start(1, 1000);
    let first = step_dash(&mut game, 1, true, Some(0.0));
    assert!(has_dashed(&first, A));
    let mut presentation = presentation::Presentation::default();
    let rules = combat();
    let effects = presentation.take(
        first.tick,
        &first.changes,
        &first.discontinuities,
        game.state(),
        0.0,
        &rules.items.catalogue,
    );
    assert!(
        effects
            .iter()
            .any(|effect| effect.kind == presentation::EffectKind::Dash)
    );
    let p1 = first.solved.position(BodyId::Actor(A)).unwrap()[0];
    assert!(p1 > 20.0, "dash moves immediately on activation tick: {p1}");

    // Turning aim during the dash does not steer it off its activation direction.
    for tick in 2..=DASH_DURATION {
        let step = step_dash(&mut game, tick, false, Some(std::f64::consts::FRAC_PI_2));
        assert!(step.solved.position(BodyId::Actor(A)).unwrap()[1].abs() < 1e-6);
    }
    let after_dash = game.state().actors[&A].deadlines.skill_ready_at;
    assert_eq!(after_dash, 1 + DASH_COOLDOWN);

    // Advance until one tick before cooldown expires, then press Q: rejected.
    for tick in (DASH_DURATION + 1)..(1 + DASH_COOLDOWN - 1) {
        step_dash(&mut game, tick, false, None);
    }
    let early = step_dash(&mut game, 1 + DASH_COOLDOWN - 1, true, Some(0.0));
    assert!(!has_dashed(&early, A));
    assert!(early.changes.events.iter().any(|e| matches!(
        e.fact,
        Fact::Rejected {
            actor: A,
            reason: Rejection::SkillCooldown
        }
    )));

    // Pressing Q once cooldown is ready dashes again with unlimited uses.
    let before_repeat_x = game
        .step(&combat())
        .unwrap()
        .solved
        .position(BodyId::Actor(A))
        .unwrap()[0];
    let repeat = step_dash(
        &mut game,
        1 + DASH_COOLDOWN + 1,
        true,
        Some(std::f64::consts::PI),
    );
    assert!(has_dashed(&repeat, A));
    assert!(
        repeat.solved.position(BodyId::Actor(A)).unwrap()[0] < before_repeat_x - 20.0,
        "repeat dash moves left in new aim direction"
    );
}

#[test]
fn dash_collides_with_map_geometry_and_other_actors_and_replays_identically() {
    let other_id = ActorId {
        kind: ActorKind::Contestant,
        seat: 11,
    };
    let build = || {
        let mut s = scenario();
        // Wall 40 units ahead (left edge at x = 40, actor radius ~11.3).
        s.static_box(1, [40.0, -50.0, 20.0, 100.0], false);
        // Second contestant directly below A's post-wall position at (39, 30).
        s.state.actors.insert(other_id, actor(Presence::Active));
        let mut other_body = body(39.0);
        other_body.params.pose[1] = 30.0;
        s.body(BodyId::Actor(other_id), other_body);
        s.start(1, 1000)
    };

    let mut run_one = build();
    let mut run_two = build();

    // Dash right into the wall: body stops outside x = 40.
    for tick in 1..=DASH_DURATION {
        let a = step_dash(&mut run_one, tick, tick == 1, Some(0.0));
        let b = step_dash(&mut run_two, tick, tick == 1, Some(0.0));
        assert_eq!(
            a.solved.position(BodyId::Actor(A)),
            b.solved.position(BodyId::Actor(A))
        );
        assert!(a.solved.position(BodyId::Actor(A)).unwrap()[0] < 40.0);
    }

    // Advance both runs identically until cooldown is ready, then dash down into the other actor.
    let ready = 1 + DASH_COOLDOWN;
    let mut before_y = 30.0;
    for tick in (DASH_DURATION + 1)..ready {
        let a = step_dash(&mut run_one, tick, false, None);
        let b = step_dash(&mut run_two, tick, false, None);
        before_y = a.solved.position(BodyId::Actor(other_id)).unwrap()[1];
        assert_eq!(
            a.solved.position(BodyId::Actor(other_id)),
            b.solved.position(BodyId::Actor(other_id))
        );
    }
    for tick in ready..ready + DASH_DURATION {
        let a = step_dash(
            &mut run_one,
            tick,
            tick == ready,
            Some(std::f64::consts::FRAC_PI_2),
        );
        let b = step_dash(
            &mut run_two,
            tick,
            tick == ready,
            Some(std::f64::consts::FRAC_PI_2),
        );
        assert_eq!(
            a.solved.position(BodyId::Actor(A)),
            b.solved.position(BodyId::Actor(A))
        );
        assert_eq!(
            a.solved.position(BodyId::Actor(other_id)),
            b.solved.position(BodyId::Actor(other_id))
        );
    }
    let after_y = run_one
        .step(&combat())
        .unwrap()
        .solved
        .position(BodyId::Actor(other_id))
        .unwrap()[1];
    assert!(
        after_y > before_y + 1.0,
        "dashing into another actor pushes it via normal collision authority: {before_y} -> {after_y}"
    );
}

#[test]
fn dash_reads_cooldown_from_catalogue() {
    let mut game = scenario().start(1, 100);
    let mut rules = combat();
    rules.items.catalogue.get_mut("dash").unwrap().tuning = ItemTuning::Tool {
        cooldown: Some(45),
        throwable: None,
    };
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
    let first = game.step(&rules).unwrap();
    assert!(has_dashed(&first, A));
    assert_eq!(game.state().actors[&A].deadlines.skill_ready_at, 1 + 45);
}
