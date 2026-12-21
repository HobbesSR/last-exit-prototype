//! Burn (#1558 step 5, 17.8 LR10 and "Burn answers"): fire sources deal a share of their damage as burn, which lowers a
//! contestant's maximum health by what reaches health. Every magnitude here is test-local: the content's shares are
//! placeholders, so these pin the mechanics and not the values.

use super::*;

const TRAP: TrapId = TrapId(1);

fn add_actor(scenario: &mut Scenario, id: ActorId, position: Point) {
    scenario.state.actors.insert(id, actor(Presence::Active));
    let mut spec = body(position[0]);
    spec.params.pose[1] = position[1];
    scenario.body(BodyId::Actor(id), spec);
}

fn burning(flame: f64, wall: f64) -> Combat {
    let mut rules = Combat::default();
    rules.hazards.burn = BurnShares { flame, wall };
    rules
}

/// A flame trap at the origin, facing +x, whose fifth tick from the start is a damaging one.
fn flame_scenario() -> Scenario {
    let mut scenario = Scenario::default();
    scenario.state.traps.insert(
        TRAP,
        Trap {
            position: [0.0, 0.0],
            heading: 0.0,
            ready_at: 0,
            kind: TrapKind::Flame {
                offset: 118,
                warning: false,
                firing: false,
            },
        },
    );
    scenario
}

fn run(game: &mut Match, rules: &Combat, ticks: Tick) {
    for _ in 0..ticks {
        game.step(rules).unwrap();
    }
}

#[test]
fn a_flame_s_burn_share_lowers_a_contestant_s_maximum_and_not_a_gladiator_s() {
    let mut scenario = flame_scenario();
    add_actor(&mut scenario, A, [100.0, 0.0]);
    add_actor(&mut scenario, B, [100.0, 40.0]);
    let damage = HazardRules::default().flame.damage;
    let mut game = scenario.start(1, 20);
    run(&mut game, &burning(0.5, 0.0), 5);
    let contestant = game.state().actors[&A].vitals;
    assert_eq!(contestant.health.current, 90.0 - damage);
    assert_eq!(contestant.health.max, 100.0 - damage / 2.0);
    assert_eq!(contestant.burnt, damage / 2.0);
    let gladiator = game.state().actors[&B].vitals;
    assert_eq!(gladiator.health, Pool::new(90.0 - damage, 100.0));
    assert_eq!(gladiator.burnt, 0.0);
}

#[test]
fn without_burn_shares_a_flame_is_wholly_direct() {
    let mut scenario = flame_scenario();
    add_actor(&mut scenario, A, [100.0, 0.0]);
    let damage = HazardRules::default().flame.damage;
    let mut game = scenario.start(1, 20);
    run(&mut game, &Combat::default(), 5);
    let vitals = game.state().actors[&A].vitals;
    assert_eq!(vitals.health, Pool::new(90.0 - damage, 100.0));
    assert_eq!(vitals.burnt, 0.0);
}

#[test]
fn the_shield_takes_burn_before_health_and_spares_the_maximum() {
    let mut scenario = flame_scenario();
    add_actor(&mut scenario, A, [100.0, 0.0]);
    scenario
        .state
        .actors
        .get_mut(&A)
        .unwrap()
        .vitals
        .shield
        .current = 15.0;
    let damage = HazardRules::default().flame.damage;
    assert!(
        damage < 15.0,
        "the test needs a shield that covers one burst"
    );
    let mut game = scenario.start(1, 20);
    run(&mut game, &burning(1.0, 0.0), 5);
    let vitals = game.state().actors[&A].vitals;
    assert_eq!(vitals.shield.current, 15.0 - damage);
    assert_eq!(vitals.health, Pool::new(90.0, 100.0));
    assert_eq!(vitals.burnt, 0.0);
}

#[test]
fn the_hazard_wall_burns_its_share_and_credits_the_match() {
    let mut scenario = Scenario::default();
    add_actor(&mut scenario, A, [0.0, 0.0]);
    scenario.state.hazard_x = Some(100.0);
    let mut game = scenario.start(1, 20);
    let rules = burning(0.0, 1.0);
    let mut burnt = 0.0;
    for _ in 0..20 {
        let tick = game.step(&rules).unwrap();
        let vitals = game.state().actors[&A].vitals;
        if vitals.burnt > burnt {
            assert!(tick.changes.events.iter().any(|event| event.fact
                == Fact::Hit {
                    source: Entity::Match,
                    target: A,
                }));
            burnt = vitals.burnt;
        }
        assert_eq!(vitals.health.max, 100.0 - vitals.burnt);
        assert_eq!(vitals.health.current, 90.0 - vitals.burnt);
    }
    assert!(burnt > 0.0, "the wall burned");
}

#[test]
fn a_burn_elimination_credits_the_burn_s_source() {
    let mut state = State::default();
    let mut record = actor(Presence::Active);
    record.vitals.health.current = 2.0;
    state.actors.insert(A, record);
    let mut effects = TestEffects {
        vitals: vec![(
            A,
            VitalEffect::damage(Entity::Trap(TRAP), DamageKind::Burn, 5.0),
        )],
        ..TestEffects::default()
    };
    let (deaths, _) = apply::merge(&mut state, 9, 1, MergeRules::default(), &mut effects);
    assert_eq!(deaths.len(), 1);
    assert_eq!(deaths[0].hitters, BTreeSet::from([Entity::Trap(TRAP)]));
}
