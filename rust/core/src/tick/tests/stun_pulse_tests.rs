use super::*;

fn cell(id: u32, charge: u32, capacity: u32) -> Option<CarriedItem> {
    let id = ItemId(id);
    Some(CarriedItem {
        id,
        lineage: id,
        equipment: Equipment {
            kind: EquipmentKind::Cell { charge, capacity },
            quality: 1,
        },
    })
}

fn scenario() -> Scenario {
    let mut scenario = Scenario::default();
    let mut owner = actor(Presence::Active);
    owner.inventory.slots[inventory::TOOL_SLOT] = Some(CarriedItem {
        id: ItemId(100),
        lineage: ItemId(100),
        equipment: Equipment {
            kind: EquipmentKind::Tool {
                kind: ToolKind::StunPulse,
                count: 0,
            },
            quality: 1,
        },
    });
    scenario.state.actors.insert(A, owner);
    scenario.body(BodyId::Actor(A), body(0.0));
    scenario
}

fn pulse(game: &mut Match, tick: Tick, drop: Option<DropSlot>) -> CompletedTick {
    submit(
        game,
        A,
        tick,
        u64::from(tick),
        Input {
            skill: true,
            drop,
            ..Input::default()
        },
    );
    game.step(&combat()).unwrap()
}

fn combat() -> Combat {
    let mut combat = Combat::default();
    combat.items.switches.dedicated_tool_slot = true;
    combat
}

fn pulse_cell(tick: &CompletedTick) -> Option<ItemId> {
    tick.changes
        .events
        .iter()
        .find_map(|event| match event.fact {
            Fact::StunPulse { actor: A, cell } => Some(cell),
            _ => None,
        })
}

#[test]
fn pulse_hits_boundary_through_cover_and_extends_existing_stun() {
    let mut scenario = scenario();
    scenario.state.actors.get_mut(&A).unwrap().inventory.slots[0] = cell(1, 1, 1);
    scenario.state.actors.insert(B, actor(Presence::Active));
    scenario.body(BodyId::Actor(B), body(30.0));
    let mut target = actor(Presence::Active);
    target.statuses.insert(
        Status::Stun,
        Window {
            active_from: 1,
            expires_at: 50,
        },
    );
    scenario.state.actors.insert(C, target);
    scenario.body(BodyId::Actor(C), body(-20.0));
    let outside = ActorId {
        kind: ActorKind::Contestant,
        seat: 3,
    };
    scenario
        .state
        .actors
        .insert(outside, actor(Presence::Active));
    scenario.body(BodyId::Actor(outside), body(-30.01));
    scenario.static_box(0, [14.0, -5.0, 1.0, 10.0], false);
    let mut game = scenario.start(1, 100);
    let tick = pulse(&mut game, 1, None);
    assert_eq!(pulse_cell(&tick), Some(ItemId(1)));
    assert_eq!(
        game.state().actors[&B].statuses[&Status::Stun],
        Window {
            active_from: 2,
            expires_at: 32
        }
    );
    assert_eq!(
        game.state().actors[&C].statuses[&Status::Stun].expires_at,
        50
    );
    assert!(
        !game.state().actors[&outside]
            .statuses
            .contains_key(&Status::Stun)
    );
    assert!(!game.state().actors[&A].statuses.contains_key(&Status::Stun));
}

#[test]
fn pulse_uses_the_solved_caster_and_rewound_target_positions() {
    let mut scenario = scenario();
    let caster = scenario.state.actors.get_mut(&A).unwrap();
    caster.inventory.slots[0] = cell(1, 1, 1);
    caster.view_lag = 1;
    scenario.state.actors.insert(B, actor(Presence::Active));
    scenario.body(BodyId::Actor(B), body(100.0));
    let observed_target = [31.0, 0.0];
    scenario.history.insert(
        0,
        RewindFrame {
            poses: BTreeMap::from([(A, [-500.0, 0.0]), (B, observed_target)]),
            ..RewindFrame::default()
        },
    );
    let mut game = scenario.start(1, 100);
    submit(
        &mut game,
        A,
        1,
        1,
        Input {
            movement: [80.0, 0.0],
            skill: true,
            ..Input::default()
        },
    );
    let tick = game.step(&combat()).unwrap();
    let caster_position = tick.solved.position(BodyId::Actor(A)).unwrap();
    let target_position = tick.solved.position(BodyId::Actor(B)).unwrap();
    assert!((observed_target[0] - caster_position[0]).abs() <= 30.0);
    assert!((target_position[0] - caster_position[0]).abs() > 30.0);
    assert!(game.state().actors[&B].statuses.contains_key(&Status::Stun));

    let mut presentation = presentation::Presentation::default();
    let rules = combat();
    let effects = presentation.take(
        tick.tick,
        &tick.changes,
        &tick.discontinuities,
        game.state(),
        0.0,
        &rules.items.catalogue,
    );
    let ring = effects
        .iter()
        .find(|effect| effect.kind == presentation::EffectKind::StunPulse)
        .unwrap();
    assert_eq!(ring.at, caster_position);
    assert_eq!(ring.radius, 30.0);
}

#[test]
fn pulse_spends_lowest_charge_then_capacity_then_slot_and_excludes_dropped_cell() {
    let mut scenario = scenario();
    let slots = &mut scenario.state.actors.get_mut(&A).unwrap().inventory.slots;
    slots[0] = cell(10, 2, 2);
    slots[1] = cell(20, 1, 3);
    slots[2] = cell(30, 1, 2);
    slots[3] = cell(4, 1, 2);
    let mut game = scenario.start(1, 100);
    assert_eq!(
        pulse_cell(&pulse(&mut game, 1, Some(DropSlot::Slot(2)))),
        Some(ItemId(4))
    );
    assert_eq!(pulse_cell(&pulse(&mut game, 2, None)), Some(ItemId(20)));
    assert_eq!(pulse_cell(&pulse(&mut game, 3, None)), Some(ItemId(10)));
    assert_eq!(pulse_cell(&pulse(&mut game, 4, None)), Some(ItemId(10)));
    assert_eq!(pulse_cell(&pulse(&mut game, 5, None)), None);
    for slot in [0, 1, 3] {
        assert!(matches!(
            game.state().actors[&A].inventory.slots[slot]
                .as_ref()
                .unwrap()
                .equipment
                .kind,
            EquipmentKind::Cell { charge: 0, .. }
        ));
    }
}

#[test]
fn pulse_with_no_cell_or_empty_cell_has_no_effect() {
    for battery in [None, cell(1, 0, 1)] {
        let mut scenario = scenario();
        scenario.state.actors.get_mut(&A).unwrap().inventory.slots[0] = battery;
        scenario.state.actors.insert(B, actor(Presence::Active));
        scenario.body(BodyId::Actor(B), body(10.0));
        let mut game = scenario.start(1, 100);
        assert_eq!(pulse_cell(&pulse(&mut game, 1, None)), None);
        assert!(!game.state().actors[&B].statuses.contains_key(&Status::Stun));
    }
}

#[test]
fn pulse_spends_last_charge_before_extraction_claim() {
    let mut scenario = scenario();
    scenario.state.actors.get_mut(&A).unwrap().inventory.slots[0] = cell(1, 1, 1);
    scenario.state.exits.push(Extraction {
        position: [0.0, 0.0],
        slots: 1,
    });
    keep_open(&mut scenario);
    let mut game = scenario.start(1, 100);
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
    for _ in 0..60 {
        game.step(&combat()).unwrap();
    }
    submit(
        &mut game,
        A,
        61,
        61,
        Input {
            skill: true,
            interact: true,
            ..Input::default()
        },
    );
    let tick = game.step(&combat()).unwrap();
    assert_eq!(pulse_cell(&tick), Some(ItemId(1)));
    assert!(!escaped(&tick, A, ItemId(1)));
    assert_eq!(game.state().actors[&A].presence, Presence::Active);
    assert_eq!(game.state().exits[0].slots, 1);
}
