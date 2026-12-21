use super::*;
use crate::tick::projector::Phase;

fn carried(id: u32, kind: EquipmentKind) -> Option<CarriedItem> {
    let id = ItemId(id);
    Some(CarriedItem {
        id,
        lineage: id,
        equipment: Equipment { kind, quality: 1 },
    })
}

fn equipped() -> Actor {
    let mut owner = actor(Presence::Active);
    owner.inventory.slots[inventory::TOOL_SLOT] = carried(
        0,
        EquipmentKind::Tool {
            kind: ToolKind::ShieldProjector,
            count: 0,
        },
    );
    owner
}

fn settle(state: &mut State, tick: Tick, damage: f64) -> Vec<Fact> {
    let mut effects = TestEffects::default();
    if damage > 0.0 {
        effects
            .vitals
            .push((A, VitalEffect::direct(Entity::Match, damage)));
    }
    projector::prepare(state, tick);
    apply::merge(
        state,
        9,
        tick,
        MergeRules {
            projector_catalogue: Some(&ItemCatalogue::default()),
            ..MergeRules::default()
        },
        &mut effects,
    );
    effects.facts
}

#[test]
fn projector_recharges_only_after_a_quiet_period_and_is_inactive_on_equip_and_crack() {
    let mut state = State::default();
    let mut owner = equipped();
    owner.inventory.slots[0] = carried(
        1,
        EquipmentKind::Cell {
            charge: 2,
            capacity: 2,
        },
    );
    state.actors.insert(A, owner);
    assert!(settle(&mut state, 1, 2.0).is_empty());
    assert_eq!(state.actors[&A].vitals.health.current, 88.0);
    settle(&mut state, 20, 2.0);
    assert_eq!(state.actors[&A].vitals.health.current, 86.0);

    assert!(settle(&mut state, 21, 10.0).is_empty());
    assert_eq!(state.actors[&A].projector.unwrap().shield, 40.0);
    settle(&mut state, 80, 0.0);
    assert_eq!(state.actors[&A].projector.unwrap().shield, 40.0);
    settle(&mut state, 81, 0.0);
    assert_eq!(state.actors[&A].projector.unwrap().shield, 42.5);

    state.actors.get_mut(&A).unwrap().vitals.shield.current = 1.0;
    assert_eq!(
        settle(&mut state, 82, 48.5),
        [Fact::ShieldCracked {
            actor: A,
            cell: ItemId(1)
        }]
    );
    assert_eq!(state.actors[&A].vitals.health.current, 83.5);
    settle(&mut state, 101, 6.0);
    assert_eq!(state.actors[&A].vitals.health.current, 77.5);
    settle(&mut state, 102, 0.0);
    assert_eq!(state.actors[&A].projector.unwrap().phase, Phase::Active);
    assert_eq!(state.actors[&A].projector.unwrap().shield, 50.0);
    assert_eq!(
        settle(&mut state, 103, 50.0),
        [Fact::ShieldCracked {
            actor: A,
            cell: ItemId(1)
        }]
    );
    assert_eq!(state.actors[&A].projector.unwrap().phase, Phase::Unpowered);
    assert_eq!(state.actors[&A].projector.unwrap().ready_at, 0);
    settle(&mut state, 123, 1.0);
    assert_eq!(state.actors[&A].vitals.health.current, 76.5);
}

#[test]
fn a_bot_projector_stops_at_the_extraction_reserve_and_rearms_when_recharged() {
    let mut state = State::default();
    let mut owner = equipped();
    owner.bot = true;
    let battery = |charge| {
        carried(
            1,
            EquipmentKind::Cell {
                charge,
                capacity: 2,
            },
        )
    };
    owner.inventory.slots[0] = battery(2);
    state.actors.insert(A, owner);
    settle(&mut state, 1, 0.0);
    assert_eq!(
        settle(&mut state, 21, 50.0),
        [Fact::ShieldCracked {
            actor: A,
            cell: ItemId(1)
        }]
    );
    assert_eq!(state.actors[&A].projector.unwrap().phase, Phase::Unpowered);
    assert!(settle(&mut state, 41, 10.0).is_empty());
    assert_eq!(state.actors[&A].vitals.health.current, 80.0);
    assert_eq!(state.actors[&A].inventory.slots[0], battery(1));

    state.actors.get_mut(&A).unwrap().inventory.slots[0] = battery(2);
    settle(&mut state, 42, 0.0);
    assert_eq!(state.actors[&A].projector.unwrap().phase, Phase::Charging);
    settle(&mut state, 62, 0.0);
    assert_eq!(state.actors[&A].projector.unwrap().phase, Phase::Active);
}

#[test]
fn a_crack_spends_by_charge_then_capacity_then_inventory_slot() {
    let mut state = State::default();
    let mut owner = equipped();
    for (slot, id, charge, capacity) in [(0, 10, 2, 2), (1, 20, 1, 3), (2, 30, 1, 2), (3, 4, 1, 2)]
    {
        owner.inventory.slots[slot] = carried(id, EquipmentKind::Cell { charge, capacity });
    }
    state.actors.insert(A, owner);
    settle(&mut state, 1, 0.0);
    for (tick, id) in [(21, 30), (41, 4), (61, 20), (81, 10)] {
        assert_eq!(
            settle(&mut state, tick, 50.0),
            [Fact::ShieldCracked {
                actor: A,
                cell: ItemId(id)
            }]
        );
    }
    assert_eq!(state.actors[&A].vitals.health.current, 90.0);
}

#[test]
fn shield_projector_ignores_q_and_loses_its_charge_when_dropped() {
    let mut scenario = Scenario::default();
    let mut owner = equipped();
    owner.inventory.slots[0] = carried(
        1,
        EquipmentKind::Cell {
            charge: 1,
            capacity: 1,
        },
    );
    scenario.state.actors.insert(A, owner);
    scenario.body(BodyId::Actor(A), body(0.0));
    let mut rules = Combat::default();
    assert!(rules.items.catalogue.insert(
        "shield-projector".into(),
        ItemDefinition {
            tier: 3,
            labels: vec!["tool".into()],
            tuning: ItemTuning::Tool {
                cooldown: None,
                throwable: None,
            },
        }
    ));
    let mut game = scenario.start(9, 60);
    for _ in 1..=21 {
        game.step(&rules).unwrap();
    }
    submit(
        &mut game,
        A,
        22,
        1,
        Input {
            skill: true,
            ..Input::default()
        },
    );
    game.step(&rules).unwrap();
    assert!(game.state().hooks.is_empty());
    assert_eq!(
        game.state().actors[&A].projector.unwrap().phase,
        Phase::Active
    );

    submit(
        &mut game,
        A,
        23,
        2,
        Input {
            drop: Some(DropSlot::Slot(inventory::TOOL_SLOT as u8)),
            ..Input::default()
        },
    );
    game.step(&rules).unwrap();
    assert!(game.state().actors[&A].projector.is_none());
    assert!(game.state().items.contains_key(&ItemId(0)));
}
