//! 3d.1: the live adapter's word codec. Round trips pin the layout `tick/codec.rs` documents.

use std::collections::BTreeSet;

use super::codec::*;
use super::*;

fn encoded(write: impl FnOnce(&mut Vec<f64>)) -> Vec<f64> {
    let mut words = Vec::new();
    write(&mut words);
    words
}

fn bits(words: &[f64]) -> Vec<u64> {
    words.iter().map(|word| word.to_bits()).collect()
}

fn id(seat: u32) -> ActorId {
    ActorId {
        kind: ActorKind::Gladiator,
        seat,
    }
}

fn item(id: u32, loot: Loot) -> GroundItem {
    GroundItem {
        building: Some(7),
        loot,
        lineage: Some(ItemId(id + 100)),
        unplaced_at: Some([1.5, -2.5]),
        dropped_by: Some(A),
        pickup_ready_at: 77,
    }
}

fn equipment(kind: EquipmentKind) -> Equipment {
    Equipment { kind, quality: 3 }
}

fn carried(id: u32, kind: EquipmentKind) -> Option<CarriedItem> {
    Some(CarriedItem {
        id: ItemId(id),
        lineage: ItemId(id + 1),
        equipment: equipment(kind),
    })
}

fn full_actor() -> Actor {
    let mut full = actor(Presence::Transit);
    full.kit = Some(Kit::Specter);
    full.level = 4;
    full.kills = 9;
    full.sneak = true;
    full.view_lag = 3;
    full.bot = true;
    full.inventory = Inventory {
        slots: [
            carried(
                1,
                EquipmentKind::Firearm {
                    kind: WeaponKind::Shotgun,
                    rounds: 5,
                },
            ),
            carried(
                3,
                EquipmentKind::Stack {
                    kind: Utility::Medkit,
                    count: 2,
                },
            ),
            carried(
                5,
                EquipmentKind::Cell {
                    charge: 40,
                    capacity: 0,
                },
            ),
            None,
            carried(
                7,
                EquipmentKind::Stack {
                    kind: Utility::Medkit,
                    count: 1,
                },
            ),
            carried(
                9,
                EquipmentKind::Tool {
                    kind: ToolKind::Dash,
                    count: 0,
                },
            ),
        ],
        selected: 4,
        reserves: [10, 20, 30],
        keys: 2,
        reload: Some(Reload {
            slot: 0,
            item: ItemId(1),
            ready_at: 90,
        }),
        reloads_completed: 2,
    };
    full.dash = Some(Dash {
        window: Window {
            active_from: 100,
            expires_at: 104,
        },
        aim: 0.75,
    });
    full.channel = Some(Channel {
        target: ChannelTarget::Exit(1),
        cell: ItemId(5),
        started: 33,
    });
    full.respawn_at = Some(500);
    full.transit = Some(Transit {
        destination: StationId(3),
        origin: [4.0, 5.0],
        arrive_at: 60,
    });
    full.aggression = Some(Aggression {
        source: id(8),
        expires_at: 200,
    });
    full.vitals.burnt = 12.5;
    full.vitals.bleed_drained = 18.25;
    full.vitals.hit_damaged = 24.5;
    full.deadlines = Deadlines {
        skill_ready_at: 11,
        weapon_ready_at: 12,
        transit_ready_at: 13,
    };
    for (status, from) in [
        (Status::Boost, 1),
        (Status::Cloak, 2),
        (Status::Reveal, 3),
        (Status::Stun, 4),
    ] {
        full.statuses.insert(
            status,
            Window {
                active_from: from,
                expires_at: from + 10,
            },
        );
    }
    full
}

fn rich_state() -> State {
    let mut state = State::default();
    state.actors.insert(A, full_actor());
    state.actors.insert(id(8), actor(Presence::Pending));
    state.actors.insert(C, actor(Presence::Eliminated));
    state.items.insert(ItemId(1), item(1, Loot::AccessKey));
    state.blood.insert(
        BloodId(4),
        Blood {
            radius: 6.5,
            from: [10.5, -2.0],
            at: [-20.25, 3.0],
            thrown: 6,
            landed: 10,
            until: 50,
        },
    );
    state.blood_thrown = 5;
    state.items.insert(
        ItemId(2),
        item(
            2,
            Loot::Equipment(equipment(EquipmentKind::Firearm {
                kind: WeaponKind::Rifle,
                rounds: 30,
            })),
        ),
    );
    state.items.insert(
        ItemId(3),
        GroundItem {
            building: None,
            lineage: None,
            unplaced_at: None,
            dropped_by: None,
            ..item(
                3,
                Loot::Ammo {
                    family: AmmoFamily::Shotgun,
                    count: 12,
                },
            )
        },
    );
    state.projectiles.insert(
        ProjectileId(1),
        Projectile {
            source: Entity::Actor(A),
            position: [1.0, 2.0],
            velocity: [3.0, 4.0],
            damage: 6.5,
            bleed: 2.5,
            active_from: 5,
            expires_at: 25,
            tool: None,
        },
    );
    state.projectiles.insert(
        ProjectileId(2),
        Projectile {
            source: Entity::Trap(TrapId(2)),
            position: [0.0; 2],
            velocity: [0.0; 2],
            damage: 12.0,
            bleed: 0.0,
            active_from: 1,
            expires_at: 2,
            tool: None,
        },
    );
    state.projectiles.insert(
        ProjectileId(3),
        Projectile {
            source: Entity::Actor(A),
            position: [4.0, 5.0],
            velocity: [12.0, 0.0],
            damage: 50.0,
            bleed: 0.0,
            active_from: 3,
            expires_at: 21,
            tool: Some(ToolKind::ExplosiveGrenade),
        },
    );
    state.hooks.insert(
        HookId(1),
        Hook {
            owner: A,
            phase: HookPhase::Flying {
                position: [1.0, 1.0],
                direction: [0.0, 1.0],
                travelled: 9.0,
            },
            expires_at: 40,
        },
    );
    state.hooks.insert(
        HookId(2),
        Hook {
            owner: id(8),
            phase: HookPhase::Pulling {
                target: A,
                length: 120.0,
            },
            expires_at: 41,
        },
    );
    state.gates.insert(
        GateId(0),
        Gate {
            building: Some(7),
            open: true,
            locked: false,
            door: true,
            position: [10.0, 20.0],
        },
    );
    state.gates.insert(GateId(3), Gate::default());
    let trap = |kind| Trap {
        position: [7.0, 8.0],
        heading: 0.5,
        ready_at: 33,
        kind,
    };
    state
        .traps
        .insert(TrapId(1), trap(TrapKind::Mine { spent: true }));
    state
        .traps
        .insert(TrapId(2), trap(TrapKind::Turret { aiming: true }));
    state.traps.insert(
        TrapId(3),
        trap(TrapKind::Flame {
            offset: 17,
            warning: true,
            firing: false,
        }),
    );
    state.traps.insert(
        TrapId(4),
        trap(TrapKind::Spider {
            home: [3.0, 3.0],
            target: Some(A),
        }),
    );
    state.traps.insert(
        TrapId(5),
        trap(TrapKind::Spider {
            home: [3.0, 3.0],
            target: None,
        }),
    );
    for (n, kind) in [StationKind::Charging, StationKind::Transit]
        .into_iter()
        .enumerate()
    {
        state.stations.insert(
            StationId(n as u32),
            Station {
                kind,
                position: [n as f64, 1.0],
            },
        );
    }
    for (n, (kind, opened, labels)) in [
        (
            ContainerKind::GunCase,
            false,
            vec!["weapon".to_owned(), "pistol".to_owned()],
        ),
        (ContainerKind::StarredCase, true, vec![]),
    ]
    .into_iter()
    .enumerate()
    {
        state.containers.insert(
            ContainerId(n as u32),
            Container {
                kind,
                opened,
                roll: ContainerRoll {
                    key: format!("case-{n}"),
                    weights: [0.0, 0.0, 1.5, 0.0, 2.0, 0.25],
                    labels,
                },
            },
        );
    }
    state.barrels.insert(0, Barrel::default());
    state.barrels.insert(
        1,
        Barrel {
            fuse: Some(12),
            igniter: Some(Entity::Actor(A)),
        },
    );
    state.exits = vec![
        Extraction {
            position: [50.0, 60.0],
            slots: 3,
        },
        Extraction {
            position: [70.0, 80.0],
            slots: 0,
        },
    ];
    state.sensors = vec![[1.0, 2.0], [3.0, 4.0]];
    state.hazard_x = Some(123.0);
    state
}

fn state_round_trip(state: &State) -> State {
    let words = encoded(|w| put_state(w, state));
    let mut reader = Reader::new(&words);
    let back = get_state(&mut reader).expect("a state decodes");
    assert!(reader.is_empty());
    back
}

#[test]
fn every_row_has_its_documented_stride() {
    let state = rich_state();
    let base = encoded(|w| put_state(w, &State::default())).len();
    // An empty state is ten empty sections (barrels ninth, exit list tenth), an empty sensor section,
    // the hazard wall's option (present, x), an empty blood section and the count of drops thrown.
    assert_eq!(base, 10 + 1 + 2 + 1 + 1);
    let mut one = State::default();
    one.actors.insert(A, state.actors[&A].clone());
    assert_eq!(encoded(|w| put_state(w, &one)).len() - base, ACTOR_STRIDE);
    let size = |put: fn(&mut State)| {
        let mut one = State::default();
        put(&mut one);
        encoded(|w| put_state(w, &one)).len() - base
    };
    assert_eq!(
        size(|s| {
            s.items.insert(ItemId(1), pending_item());
        }),
        ITEM_STRIDE
    );
    assert_eq!(
        size(|s| {
            s.barrels.insert(
                0,
                Barrel {
                    fuse: Some(12),
                    igniter: Some(Entity::Actor(A)),
                },
            );
        }),
        BARREL_STRIDE
    );
    for (name, stride, row) in [
        (
            "blood",
            BLOOD_STRIDE,
            size(|s| {
                s.blood.insert(BloodId(4), rich_state().blood[&BloodId(4)]);
            }),
        ),
        (
            "projectile",
            PROJECTILE_STRIDE,
            size(|s| {
                s.projectiles
                    .insert(ProjectileId(1), rich_state().projectiles[&ProjectileId(1)]);
            }),
        ),
        (
            "hook",
            HOOK_STRIDE,
            size(|s| {
                s.hooks.insert(HookId(2), rich_state().hooks[&HookId(2)]);
            }),
        ),
        (
            "gate",
            GATE_STRIDE,
            size(|s| {
                s.gates.insert(GateId(3), Gate::default());
            }),
        ),
        (
            "trap",
            TRAP_STRIDE,
            size(|s| {
                s.traps.insert(TrapId(4), rich_state().traps[&TrapId(4)]);
            }),
        ),
        (
            "station",
            STATION_STRIDE,
            size(|s| {
                s.stations
                    .insert(StationId(0), rich_state().stations[&StationId(0)]);
            }),
        ),
    ] {
        assert_eq!(row, stride, "{name}");
    }
}

#[test]
fn state_tables_round_trip_every_variant() {
    let state = rich_state();
    assert_eq!(state_round_trip(&state), state);
    let empty = State::default();
    assert_eq!(state_round_trip(&empty), empty);
}

#[test]
fn a_status_window_may_be_absent_per_status() {
    let mut state = State::default();
    let mut partial = actor(Presence::Active);
    partial.statuses.insert(
        Status::Cloak,
        Window {
            active_from: 4,
            expires_at: 9,
        },
    );
    state.actors.insert(A, partial);
    assert_eq!(state_round_trip(&state), state);
}

fn every_fact() -> Vec<Fact> {
    let spot = EventPoint::from([12.25, -8.5]);
    let mut facts = vec![
        Fact::Hit {
            source: Entity::Projectile(ProjectileId(4)),
            target: A,
        },
        Fact::Eliminated { actor: A },
        Fact::Respawned { actor: B },
        Fact::KillCredited {
            actor: A,
            target: B,
        },
        Fact::Assisted {
            actor: A,
            target: B,
        },
        Fact::KillRewarded { actor: B },
        Fact::Placed {
            source: Entity::Hook(HookId(1)),
            placed: Entity::Item(ItemId(9)),
        },
        Fact::Boosted { actor: B },
        Fact::ShotFired {
            actor: A,
            weapon: WeaponKind::Rifle,
        },
        Fact::ReloadStarted {
            actor: A,
            ready_at: 31,
        },
        Fact::Reloaded {
            actor: A,
            weapon: WeaponKind::Shotgun,
            rounds: 6,
        },
        Fact::Pickup {
            actor: A,
            item: ItemId(2),
            count: 3,
        },
        Fact::Escaped {
            actor: A,
            cell: ItemId(5),
            exit: 1,
            slots: 2,
            remaining: 4,
        },
        Fact::ChannelStarted {
            actor: A,
            target: ChannelTarget::Station(StationId(1)),
        },
        Fact::ChannelStopped {
            actor: A,
            target: ChannelTarget::Exit(1),
        },
        Fact::CellCharged {
            actor: A,
            station: StationId(1),
        },
        Fact::GateChanged {
            actor: A,
            gate: GateId(2),
            open: true,
        },
        Fact::GateObserved {
            actor: A,
            gate: GateId(2),
            open: false,
            locked: true,
        },
        Fact::TransitDeparted {
            actor: A,
            destination: StationId(4),
        },
        Fact::TransitLanded {
            actor: A,
            destination: StationId(4),
        },
        Fact::UtilityUsed {
            actor: A,
            utility: Utility::Medkit,
        },
        Fact::MeleeSwung { actor: B },
        Fact::WardenPulsed { actor: B },
        Fact::StunPulse {
            actor: A,
            cell: ItemId(5),
        },
        Fact::Dashed { actor: A },
        Fact::ThrowableDetonated {
            actor: A,
            tool: ToolKind::ExplosiveGrenade,
            at: spot,
        },
        Fact::SpecterScanned { actor: B },
        Fact::HookFired { owner: B },
        Fact::HookAttached {
            owner: B,
            target: A,
        },
        Fact::MineExploded { trap: TrapId(1) },
        Fact::BarrelExploded {
            prop: 2,
            at: spot,
            radius: 160,
        },
        Fact::SpiderGrappled {
            trap: TrapId(4),
            target: A,
            at: spot,
        },
        Fact::Heard {
            listener: A,
            at: spot,
            until: 88,
        },
        Fact::Contact(Contact {
            substep: 3,
            a: BodyId::Actor(A),
            b: BodyId::Gate(GateId(1)),
            kind: ContactKind::Started,
        }),
        Fact::Contact(Contact {
            substep: 0,
            a: BodyId::Prop(2),
            b: BodyId::Geometry(7),
            kind: ContactKind::Stopped,
        }),
        Fact::ContainerOpened {
            actor: A,
            container: ContainerId(2),
        },
        Fact::Finished,
    ];
    for reason in [
        HookRelease::Cancelled,
        HookRelease::Expired,
        HookRelease::Obstructed,
        HookRelease::FriendlyContact,
        HookRelease::Range,
        HookRelease::Standoff,
        HookRelease::Separation,
        HookRelease::EndpointGone,
        HookRelease::Relocated,
    ] {
        facts.push(Fact::HookReleased { owner: B, reason });
    }
    for reason in [
        Rejection::SkillCooldown,
        Rejection::HookCapacity,
        Rejection::Drop,
        Rejection::DropAmmo(AmmoFamily::Automatic),
        Rejection::Reload,
        Rejection::SelectSlot,
        Rejection::MoveSlot,
        Rejection::Pickup(ItemId(4)),
        Rejection::Swap(ItemId(5)),
        Rejection::Interaction(None),
        Rejection::Interaction(Some(Target::Extraction)),
        Rejection::Interaction(Some(Target::Station(StationId(2)))),
        Rejection::Interaction(Some(Target::Gate(GateId(3)))),
        Rejection::Interaction(Some(Target::Item(ItemId(6)))),
        Rejection::Interaction(Some(Target::Unresolved)),
        Rejection::Interaction(Some(Target::Container(ContainerId(7)))),
        Rejection::GateLocked(GateId(1)),
        Rejection::GateOccupied(GateId(2)),
        Rejection::GateContested(GateId(3)),
        Rejection::Transit(StationId(2)),
    ] {
        facts.push(Fact::Rejected { actor: A, reason });
    }
    facts
}

#[test]
fn every_event_and_entity_round_trips() {
    let mut events: Vec<Event> = every_fact()
        .into_iter()
        .enumerate()
        .map(|(n, fact)| Event {
            id: n as u64,
            tick: 9,
            fact,
        })
        .collect();
    // Entity tags with no fact of their own.
    for (n, source) in [
        Entity::Prop(3),
        Entity::Geometry(4),
        Entity::Gate(GateId(5)),
        Entity::Station(StationId(6)),
        Entity::Container(ContainerId(8)),
        Entity::Match,
    ]
    .into_iter()
    .enumerate()
    {
        events.push(Event {
            id: 1000 + n as u64,
            tick: 9,
            fact: Fact::Placed {
                source,
                placed: Entity::Actor(id(n as u32)),
            },
        });
    }
    let changes = Changes {
        events: events.clone(),
        ..Changes::default()
    };
    let words = encoded(|w| put_changes(w, &changes));
    let empty = encoded(|w| put_changes(w, &Changes::default()));
    assert_eq!(words.len(), empty.len() + events.len() * EVENT_STRIDE);
    let back = get_changes(&mut Reader::new(&words)).unwrap();
    assert_eq!(back, changes);
}

#[test]
fn changes_round_trip_every_field() {
    let state = rich_state();
    let changes = Changes {
        actors: state.actors.clone(),
        items: state.items.clone(),
        projectiles: state.projectiles.clone(),
        hooks: state.hooks.clone(),
        gates: state.gates.clone(),
        traps: state.traps.clone(),
        containers: state.containers.clone(),
        barrels: state.barrels.clone(),
        exits: state.exits.clone(),
        hazard_x: Some(-80.0),
        blood: state.blood.clone(),
        removed: vec![
            Entity::Item(ItemId(1)),
            Entity::Projectile(ProjectileId(2)),
            Entity::Hook(HookId(3)),
        ],
        poses: BTreeMap::from([
            (BodyId::Actor(A), at([1.0, 2.0])),
            (BodyId::Item(ItemId(4)), at([3.0, 4.0])),
            (BodyId::Container(ContainerId(1)), at([3.5, 4.5])),
            (
                BodyId::Prop(5),
                Pose {
                    at: [5.0, 6.0],
                    angle: -0.5,
                    velocity: [7.0, -8.0],
                    spin: 0.25,
                    sleeping: true,
                },
            ),
        ]),
        events: every_fact()
            .into_iter()
            .map(|fact| Event {
                id: 1 << 40,
                tick: 3,
                fact,
            })
            .collect(),
    };
    let words = encoded(|w| put_changes(w, &changes));
    let mut reader = Reader::new(&words);
    assert_eq!(get_changes(&mut reader).unwrap(), changes);
    assert!(reader.is_empty());
    let none = Changes::default();
    let words = encoded(|w| put_changes(w, &none));
    assert_eq!(get_changes(&mut Reader::new(&words)).unwrap(), none);
}

/// A pose at rest at `point`.
fn at(point: Point) -> Pose {
    Pose {
        at: point,
        ..Pose::default()
    }
}

#[test]
fn snapshots_round_trip() {
    let snapshot = Snapshot {
        tick: 12,
        state: rich_state(),
        poses: BTreeMap::from([(BodyId::Actor(A), at([9.0, 8.0]))]),
    };
    let words = encoded(|w| put_snapshot(w, &snapshot));
    assert_eq!(get_snapshot(&mut Reader::new(&words)).unwrap(), snapshot);
}

fn every_input() -> Vec<Input> {
    let full = Input {
        movement: [0.5, -1.0],
        aim: Some(1.25),
        sneak: true,
        attack: true,
        utility_slot: Some(2),
        skill: true,
        interact: true,
        target: Some(Target::Gate(GateId(4))),
        slot: Some(3),
        move_slot: Some((1, 5)),
        drop: Some(DropSlot::Slot(2)),
        reload: true,
        drop_ammo: Some((AmmoFamily::Shotgun, 7)),
        transit: Some(StationId(2)),
    };
    let mut inputs = vec![Input::default(), full];
    for target in [
        Target::Extraction,
        Target::Station(StationId(1)),
        Target::Item(ItemId(2)),
        Target::Container(ContainerId(3)),
        Target::Unresolved,
    ] {
        inputs.push(Input {
            target: Some(target),
            ..Input::default()
        });
    }
    inputs.push(Input {
        drop: Some(DropSlot::Selected),
        ..Input::default()
    });
    inputs
}

fn every_inbound() -> Vec<Inbound> {
    let mut inbound = Vec::new();
    for (n, input) in every_input().into_iter().enumerate() {
        for source in [CommandSource::Player, CommandSource::Bot] {
            inbound.push(Inbound::Command(Command {
                actor: A,
                source,
                tick: 5,
                seq: (1 << 40) + n as u64,
                input,
            }));
        }
    }
    inbound.extend([
        Inbound::Observation(Observation::ViewLag { actor: A, ticks: 4 }),
        Inbound::Observation(Observation::InputLead { actor: A, ticks: 2 }),
        Inbound::Observation(Observation::Join {
            actor: C,
            kit: None,
            bot_label: None,
        }),
        Inbound::Observation(Observation::Join {
            actor: C,
            kit: Some(Kit::Hook),
            bot_label: Some((2, true)),
        }),
        Inbound::Observation(Observation::Leave { actor: C }),
        Inbound::Observation(Observation::Teleport {
            body: BodyId::Actor(A),
            to: [3.0, 4.0],
        }),
        Inbound::Observation(Observation::Arrive {
            actor: C,
            at: [5.0, -6.0],
            aim: 1.25,
        }),
        Inbound::Observation(Observation::Depart { actor: B }),
        Inbound::Carried(Carried::Impulse {
            body: BodyId::Item(ItemId(2)),
            impulse: [1.0, -1.0],
        }),
        Inbound::Carried(Carried::KillReward { actor: B }),
        Inbound::Carried(Carried::GateObserved {
            actor: A,
            gate: GateId(2),
            open: true,
            locked: false,
        }),
    ]);
    inbound
}

#[test]
fn inbound_rows_round_trip_at_one_stride() {
    for inbound in every_inbound() {
        let words = encoded(|w| put_inbound(w, &inbound));
        assert_eq!(words.len(), INBOUND_STRIDE);
        let mut reader = Reader::new(&words);
        assert_eq!(get_inbound(&mut reader).unwrap(), inbound);
        assert!(reader.is_empty());
    }
}

#[test]
fn discontinuities_discovery_memory_and_cues_round_trip() {
    for marker in [
        Discontinuity::Placed(BodyId::Actor(A)),
        Discontinuity::Warped(BodyId::Item(ItemId(1))),
        Discontinuity::DevWarped {
            body: BodyId::Actor(C),
            request: 2,
        },
        Discontinuity::Removed(BodyId::Prop(2)),
        Discontinuity::Removed(BodyId::Gate(GateId(3))),
        Discontinuity::Placed(BodyId::Geometry(4)),
    ] {
        let words = encoded(|w| put_discontinuity(w, marker));
        assert_eq!(words.len(), DISCONTINUITY_STRIDE);
        assert_eq!(get_discontinuity(&mut Reader::new(&words)), Ok(marker));
    }
    let discovery = Discovery {
        gates: vec![
            GateObservation {
                actor: A,
                gate: GateId(1),
                open: false,
                locked: true,
            },
            GateObservation {
                actor: C,
                gate: GateId(2),
                open: true,
                locked: false,
            },
        ],
        samples: vec![DiscoverySample {
            actor: A,
            eye: [10.0, 20.0],
        }],
    };
    let words = encoded(|w| put_discovery(w, &discovery));
    assert_eq!(get_discovery(&mut Reader::new(&words)).unwrap(), discovery);

    let memory = Memory {
        discovered: BTreeSet::from([1, 5, 9]),
        seen: BTreeSet::from([2]),
        seen_order: vec![2],
        surveyed: BTreeSet::new(),
        items: BTreeMap::from([(
            ItemId(3),
            RememberedItem {
                at: [4.0, 5.0],
                item: item(3, Loot::AccessKey),
            },
        )]),
        item_order: vec![ItemId(3)],
        containers: BTreeMap::new(),
        exits: BTreeMap::new(),
        gates: BTreeMap::from([(
            GateId(1),
            DoorMemory {
                open: true,
                locked: false,
            },
        )]),
        revision: 12,
    };
    let words = encoded(|w| put_memory(w, Some(&memory)));
    assert_eq!(get_memory(&mut Reader::new(&words)).unwrap(), Some(memory));
    let words = encoded(|w| put_memory(w, None));
    assert_eq!(words, [0.0]);
    assert_eq!(get_memory(&mut Reader::new(&words)).unwrap(), None);

    let cues = vec![
        Cue {
            at: [1.0, 2.0],
            tick: 3,
            until: 9,
        },
        Cue {
            at: [5.0, 6.0],
            tick: 4,
            until: 10,
        },
    ];
    let words = encoded(|w| put_cues(w, &cues));
    assert_eq!(words.len(), 1 + 2 * CUE_STRIDE);
    assert_eq!(get_cues(&mut Reader::new(&words)).unwrap(), cues);
}

fn station(scenario: &mut Scenario, id: u32, kind: StationKind, x: f64) {
    scenario.state.stations.insert(
        StationId(id),
        Station {
            kind,
            position: [x, 0.0],
        },
    );
}

/// A scenario with a locked door, a rail, loot, an extraction and a held cell, which a few ticks
/// of commands and a teleport change in every table the codec carries.
fn busy_scenario() -> (Scenario, GateId) {
    let mut scenario = Scenario::default();
    for (id, x) in [(C, 0.0), (A, 100.0), (B, 140.0)] {
        scenario.state.actors.insert(id, actor(Presence::Active));
        scenario.body(BodyId::Actor(id), body(x));
    }
    let cell = ItemId(40);
    scenario.state.actors.get_mut(&A).unwrap().inventory.slots[0] = carried(
        cell.0,
        EquipmentKind::Cell {
            charge: 100,
            capacity: 0,
        },
    );
    let gate = GateId(0);
    scenario.state.gates.insert(
        gate,
        Gate {
            building: None,
            open: false,
            locked: true,
            door: true,
            position: [120.0, 0.0],
        },
    );
    let mut door = body(120.0);
    door.params.kind = crate::physics::KIND_STATIC;
    scenario.body(BodyId::Gate(gate), door);
    station(&mut scenario, 1, StationKind::Charging, 100.0);
    station(&mut scenario, 2, StationKind::Transit, 300.0);
    scenario.state.exits = vec![Extraction {
        position: [0.0, 0.0],
        slots: 2,
    }];
    scenario.state.items.insert(
        ItemId(5),
        GroundItem {
            building: None,
            unplaced_at: None,
            ..pending_item()
        },
    );
    let mut loot = body(900.0);
    loot.params.kind = crate::physics::KIND_PROP;
    loot.params.groups = crate::physics::LOOT_GROUP << 16 | 1;
    scenario.body(BodyId::Item(ItemId(5)), loot);
    scenario.state.sensors = vec![[50.0, 50.0]];
    (scenario, gate)
}

#[test]
fn a_richer_snapshot_decodes_as_setup_tables() {
    let (scenario, gate) = busy_scenario();
    let mut game = scenario.start(7, 30);
    let rules = Combat::default();
    submit(
        &mut game,
        A,
        1,
        1,
        Input {
            interact: true,
            target: Some(Target::Gate(gate)),
            movement: [50.0, 0.0],
            ..Input::default()
        },
    );
    for tick in 1..=4 {
        if tick == 2 {
            assert!(game.submit(
                tick,
                Inbound::Observation(Observation::Teleport {
                    body: BodyId::Actor(C),
                    to: [3.0, 4.0]
                })
            ));
        }
        game.step(&rules).unwrap();
    }
    let snapshot = game.snapshot();
    // The snapshot's tables are valid setup tables: the same decoder reads them.
    assert_eq!(state_round_trip(&snapshot.state), snapshot.state);
    let words = encoded(|w| put_snapshot(w, &snapshot));
    assert_eq!(get_snapshot(&mut Reader::new(&words)).unwrap(), snapshot);
    assert_eq!(snapshot.state.actors[&A].view_lag, 0);
    assert!(!snapshot.poses.is_empty());

    let setup = Setup {
        seed: 7,
        time_limit: 30,
        state: snapshot.state.clone(),
        bodies: Vec::new(),
        hazard_areas: Vec::new(),
        wall: None,
        entry_x: 0.0,
        bots: Default::default(),
        known: Vec::new(),
        bounds: None,
        combat: Combat::default(),
        endless: false,
    };
    assert_eq!(
        Setup::decode(&setup.encode()).unwrap().state,
        snapshot.state
    );
}

#[test]
fn a_stepped_tick_decodes_to_the_same_outputs() {
    let (scenario, gate) = busy_scenario();
    let mut game = scenario.start(50, 20);
    let rules = Combat::default();
    submit(
        &mut game,
        A,
        1,
        1,
        Input {
            interact: true,
            target: Some(Target::Gate(gate)),
            ..Input::default()
        },
    );
    submit(
        &mut game,
        C,
        1,
        1,
        Input {
            movement: [10.0, 0.0],
            ..Input::default()
        },
    );
    assert!(game.submit(
        2,
        Inbound::Observation(Observation::Teleport {
            body: BodyId::Actor(C),
            to: [3.0, 4.0]
        })
    ));
    let (mut gates, mut samples, mut markers, mut events) = (0, 0, 0, 0);
    for _ in 0..12 {
        let tick = game.step(&rules).unwrap();
        let words = encoded(|w| put_completed(w, &tick));
        let mut reader = Reader::new(&words);
        let decoded = get_completed(&mut reader).unwrap();
        assert!(reader.is_empty());
        assert_eq!(decoded.tick, tick.tick);
        assert_eq!(decoded.inbound, tick.inbound);
        assert_eq!(decoded.changes, tick.changes);
        assert_eq!(decoded.discontinuities, tick.discontinuities);
        assert_eq!(decoded.discovery, tick.discovery);
        gates += tick.discovery.gates.len();
        samples += tick.discovery.samples.len();
        markers += tick.discontinuities.len();
        events += tick.changes.events.len();
    }
    // The run must have exercised each part, so the equalities above were not over empties.
    assert!(gates > 0 && samples > 0 && markers > 0 && events > 0);
}

fn surface(key: u32, priority: f64, drag: Option<f64>) -> MotorSurface {
    MotorSurface {
        id: format!("{key:010}"),
        priority,
        origin: [0.0, 0.0],
        size: [50.0, 50.0],
        speed: 0.5,
        traction: 0.25,
        braking: 0.75,
        drag,
    }
}

fn sample_setup() -> Setup {
    let rules = CombatRules {
        hearing: Some(Hearing {
            ticks: 40,
            width: 960.0,
            height: 480.0,
            cell_size: 160.0,
        }),
        bleed: Some(BleedRules {
            bleeding: Bleeding {
                interval: 7,
                share: 0.2,
                floor: 1.5,
                bound: 120.0,
            },
            weapons: [6.0, 3.0, 2.0, 2.5],
            melee: 10.0,
            blood: BloodRules {
                lifetime: 90,
                flight_ticks: 9,
                near_distance: 14.5,
                far_distance: 60.0,
                arc_radians: 1.0,
            },
        }),
        death_blood: Some(DeathBloodRules {
            lifetime: 90,
            count: 8,
            flight_ticks: 6,
            near_distance: 16.0,
            far_distance: 56.0,
            min_fullness: 0.4,
            max_fullness: 1.0,
        }),
        explosive_barrel: Some(ExplosiveBarrelRules {
            radius: 14.0,
            fuse_ticks: 18,
            chain_fuse_ticks: 6,
            blast_radius: 160.0,
            damage: 75.0,
            impulse: 400.0,
            actor_impulse_limit: 600.0,
        }),
        ..CombatRules::default()
    };
    let mut catalogue = ItemCatalogue::default();
    for (kind, capacity, hearing_range, family, rounds, reload_ticks) in [
        (WeaponKind::Pistol, 140, 100.0, AmmoFamily::Shotgun, 9, 18),
        (WeaponKind::Rifle, 340, 200.0, AmmoFamily::Automatic, 24, 34),
        (WeaponKind::Shotgun, 100, 300.0, AmmoFamily::Pistol, 8, 31),
    ] {
        let weapon = catalogue.weapon_mut(kind);
        weapon.capacity = capacity;
        weapon.hearing_range = hearing_range;
        weapon.magazine = Some(MagazineTuning {
            family,
            capacity: rounds,
            reload_ticks,
        });
    }
    catalogue.weapon_mut(WeaponKind::Shotgun).shot.spread = vec![-0.1, 0.0, 0.1];
    catalogue.get_mut("cell").unwrap().tuning = ItemTuning::Battery { capacity: 4 };
    assert!(catalogue.insert(
        "bandage".into(),
        ItemDefinition {
            tier: 1,
            labels: vec!["health".into()],
            tuning: ItemTuning::Cure,
        },
    ));
    let medkit = catalogue.get_mut("medkit").unwrap();
    medkit.tier = 3;
    medkit.labels = vec!["d\u{e9}fense".into(), "consumable".into()];
    medkit.tuning = ItemTuning::Consumable(ConsumableDefinition {
        amount: 25.0,
        stack_capacity: 4,
        cooldown: 17,
    });
    let mut movement = Movement::default().with_surfaces(vec![
        surface(2, 1.0, None),
        surface(1, 1.0, Some(0.5)),
        surface(0, 5.0, Some(2.0)),
    ]);
    movement.boost_duration = 61;
    // Neither role at the shipped sizes, so the words cannot match a default by accident.
    let sizes = ActorSizes {
        contestant: RoleSizes {
            hurt: 11.5,
            hit: 14.25,
            clearance: 13.75,
        },
        gladiator: RoleSizes {
            hurt: 22.5,
            hit: 27.0,
            clearance: 24.5,
        },
    };
    let combat = Combat {
        sizes,
        // Edge, and every reach and respawn rule off its shipped value, in field order.
        reaches: Reaches {
            basis: Basis::Edge,
            gate: 81.5,
            extraction: 62.25,
            charge: 73.0,
            pickup: 41.5,
            transit: 67.75,
            container: 58.0,
            melee: 88.5,
            warden: 126.0,
            specter: 441.5,
            stun_pulse: 33.25,
            sizes,
        },
        respawn: Respawn {
            hazard_margin: 411.5,
            contestant_distance: 987.25,
            clearance: 27.5,
        },
        movement,
        rules,
        items: ItemRules {
            catalogue,
            dedicated_tool_slot: true,
            auto_reload: true,
            manual_weapon_pickup: true,
            manual_tool_pickup: true,
            reloading: Some(ReloadTuning {
                reserve_capacity: [60, 100, 40],
            }),
            drops: DropTuning {
                ground_capacity: 99,
                optional_body_capacity: 7,
                body_capacity: 9,
                drop_reserve: 2,
            },
            kit_channel: true,
        },
        interactions: InteractionRules {
            tile: 44.0,
            transit_base: 1.5,
            transit_per_unit: 0.25,
            channel_ticks: 33,
        },
        hazards: HazardRules {
            burn: BurnShares {
                flame: 0.75,
                wall: 0.25,
            },
            ..HazardRules::default()
        },
        discovery_cell_size: 196.0,
    };
    let mut state = State::default();
    for id in [A, C] {
        state.actors.insert(id, actor(Presence::Active));
    }
    let mut hull = body(0.0);
    hull.shape = 2;
    hull.vertices = vec![0.0, 0.0, 10.0, 0.0, 10.0, 10.0, 0.0, 10.0];
    let mut loot = body(5.0);
    loot.params.kind = crate::physics::KIND_PROP;
    loot.params.groups = crate::physics::LOOT_GROUP << 16 | 1;
    loot.params.damping = [None, Some(0.5)];
    Setup {
        seed: 0x0000_0001_8000_0002,
        time_limit: 25,
        state,
        bodies: vec![
            (BodyId::Actor(A), body(0.0)),
            (BodyId::Actor(C), body(200.0)),
            (BodyId::Geometry(1), hull),
            (BodyId::Item(ItemId(9)), loot),
        ],
        hazard_areas: vec![[1.0, 2.0, 3.0, 4.0]],
        wall: Some((960.0, 5, 20)),
        entry_x: 123.5,
        bots: Default::default(),
        known: Vec::new(),
        bounds: Some([0.0, 0.0, 1000.0, 500.0]),
        combat,
        endless: true,
    }
}

#[test]
fn setup_round_trips_and_keeps_motor_surface_order() {
    let mut setup = sample_setup();
    setup.bots.blood_search = true;
    let words = setup.encode();
    let back = Setup::decode(&words).expect("a setup decodes");
    // Combat has no equality, so the re-encoding must be bit identical.
    assert_eq!(bits(&back.encode()), bits(&words));
    assert!(back.bots.blood_search);
    assert_eq!(back.seed, 0x0000_0001_8000_0002);
    assert_eq!(back.state, setup.state);
    assert_eq!(back.bodies.len(), 4);
    // Priority 5 first, then the equal-priority pair by key.
    let ids: Vec<_> = back
        .combat
        .movement
        .surfaces()
        .iter()
        .map(|s| s.id.as_str())
        .collect();
    assert_eq!(ids, ["0000000000", "0000000001", "0000000002"]);
    let items = &back.combat.items.catalogue;
    assert_eq!(
        items.weapon_at_tier(WeaponKind::Shotgun, 1).shot.spread,
        [-0.1, 0.0, 0.1]
    );
    assert_eq!(
        items
            .weapon_at_tier(WeaponKind::Pistol, 1)
            .magazine
            .as_ref()
            .unwrap()
            .family,
        AmmoFamily::Shotgun
    );
    assert_eq!(items.battery_capacity(), 4);
    assert_eq!(items.consumable(Utility::Medkit).amount, 25.0);
    let medkit = items.get("medkit").unwrap();
    assert_eq!(medkit.tier, 3);
    assert_eq!(medkit.labels, ["d\u{e9}fense", "consumable"]);
    assert_eq!(
        items.iter().map(|(id, _)| id).collect::<Vec<_>>(),
        ["pistol", "rifle", "shotgun", "cell", "medkit", "bandage"]
    );
    assert!(matches!(
        items.get("bandage").unwrap().tuning,
        ItemTuning::Cure
    ));
    assert!(back.combat.items.auto_reload);
    assert!(back.combat.items.manual_weapon_pickup);
    assert!(back.combat.items.manual_tool_pickup);
    assert!(back.combat.items.kit_channel);
    let bleed = back.combat.rules.bleed.expect("bleed rules round trip");
    assert_eq!(
        bleed.bleeding,
        Bleeding {
            interval: 7,
            share: 0.2,
            floor: 1.5,
            bound: 120.0
        }
    );
    assert_eq!(bleed.weapons, [6.0, 3.0, 2.0, 2.5]);
    assert_eq!(bleed.melee, 10.0);
    assert_eq!(bleed.blood, setup.combat.rules.bleed.unwrap().blood);
    assert_eq!(
        back.combat.hazards.burn,
        BurnShares {
            flame: 0.75,
            wall: 0.25
        }
    );
    assert_eq!(back.wall, Some((960.0, 5, 20)));
    assert_eq!(back.combat.sizes, setup.combat.sizes);
    assert_eq!(back.combat.reaches, setup.combat.reaches);
    assert_eq!(back.combat.respawn, setup.combat.respawn);
    assert_eq!(
        back.combat.interactions.tile,
        setup.combat.interactions.tile
    );
    assert_eq!(
        back.combat.discovery_cell_size,
        setup.combat.discovery_cell_size
    );
    assert_eq!(back.combat.reaches.sizes, back.combat.sizes);
}

#[test]
fn the_scenario_takes_its_reaches_from_the_setup() {
    let setup = sample_setup();
    let (scenario, ..) = setup.into_scenario(Handles::default());
    assert_eq!(scenario.reaches, sample_setup().combat.reaches);
}

#[test]
fn setup_rejects_a_reach_respawn_rule_or_world_size_that_is_not_positive() {
    for index in 0..15 {
        let mut setup = sample_setup();
        let reaches = &mut setup.combat.reaches;
        let respawn = &mut setup.combat.respawn;
        let field = [
            &mut reaches.gate,
            &mut reaches.extraction,
            &mut reaches.charge,
            &mut reaches.pickup,
            &mut reaches.transit,
            &mut reaches.container,
            &mut reaches.melee,
            &mut reaches.warden,
            &mut reaches.specter,
            &mut reaches.stun_pulse,
            &mut respawn.hazard_margin,
            &mut respawn.contestant_distance,
            &mut respawn.clearance,
            &mut setup.combat.interactions.tile,
            &mut setup.combat.discovery_cell_size,
        ]
        .into_iter()
        .nth(index)
        .unwrap();
        *field = 0.0;
        let Err(error) = Setup::decode(&setup.encode()) else {
            panic!("accepted a zero tuning value: index {index}");
        };
        assert_eq!(
            error.what,
            match index {
                0..10 => "reaches must be positive",
                10..13 => "respawn rules must be positive",
                _ => "world sizes must be positive",
            }
        );
    }
}

#[test]
fn setup_rejects_a_role_size_that_is_not_positive() {
    for (gladiator, field) in [
        (false, 0),
        (false, 1),
        (false, 2),
        (true, 0),
        (true, 1),
        (true, 2),
    ] {
        let mut setup = sample_setup();
        let role = if gladiator {
            &mut setup.combat.sizes.gladiator
        } else {
            &mut setup.combat.sizes.contestant
        };
        *[&mut role.hurt, &mut role.hit, &mut role.clearance][field] = 0.0;
        let Err(error) = Setup::decode(&setup.encode()) else {
            panic!("accepted a zero size: gladiator {gladiator}, field {field}");
        };
        assert_eq!(error.what, "role sizes must be positive");
    }
}

#[test]
fn setup_rejects_invalid_blood_flight() {
    let mut setup = sample_setup();
    let nominal = setup.combat.rules.bleed.unwrap().blood;
    for blood in [
        BloodRules {
            flight_ticks: 0,
            ..nominal
        },
        BloodRules {
            near_distance: -1.0,
            ..nominal
        },
        BloodRules {
            far_distance: nominal.near_distance - 1.0,
            ..nominal
        },
        BloodRules {
            arc_radians: 0.0,
            ..nominal
        },
        BloodRules {
            arc_radians: std::f64::consts::TAU + 1.0,
            ..nominal
        },
    ] {
        setup.combat.rules.bleed.as_mut().unwrap().blood = blood;
        let Err(error) = Setup::decode(&setup.encode()) else {
            panic!("accepted invalid blood flight: {blood:?}");
        };
        assert_eq!(error.what, "invalid blood flight");
    }
}

#[test]
fn setup_rejects_invalid_death_blood() {
    let mut setup = sample_setup();
    let nominal = setup.combat.rules.death_blood.unwrap();
    for death in [
        DeathBloodRules {
            count: 0,
            ..nominal
        },
        DeathBloodRules {
            count: 65,
            ..nominal
        },
        DeathBloodRules {
            flight_ticks: 0,
            ..nominal
        },
        DeathBloodRules {
            near_distance: -1.0,
            ..nominal
        },
        DeathBloodRules {
            far_distance: nominal.near_distance - 1.0,
            ..nominal
        },
        DeathBloodRules {
            min_fullness: -0.1,
            ..nominal
        },
        DeathBloodRules {
            max_fullness: 1.1,
            ..nominal
        },
        DeathBloodRules {
            min_fullness: 0.8,
            max_fullness: 0.4,
            ..nominal
        },
    ] {
        setup.combat.rules.death_blood = Some(death);
        let Err(error) = Setup::decode(&setup.encode()) else {
            panic!("accepted invalid death blood: {death:?}");
        };
        assert_eq!(error.what, "invalid death blood");
    }
}

#[test]
fn setup_round_trips_a_weapon_tier_variant() {
    let mut setup = sample_setup();
    let catalogue = &mut setup.combat.items.catalogue;
    let variant = ItemDefinition {
        tier: 4,
        labels: vec!["weapon".into()],
        tuning: ItemTuning::Weapon(WeaponDefinition {
            kind: WeaponKind::Rifle,
            shot: WeaponTuning {
                bloom: 0.0,
                damage: 31.0,
                speed: 37.0,
                life: 10,
                cooldown: 11,
                spread: vec![0.2],
            },
            capacity: 80,
            ammo: 20,
            hearing_range: 420.0,
            ammo_family: AmmoFamily::Automatic,
            magazine: Some(MagazineTuning {
                family: AmmoFamily::Automatic,
                capacity: 15,
                reload_ticks: 12,
            }),
        }),
    };
    assert!(catalogue.insert("rifle-tier-4".into(), variant));
    let words = setup.encode();
    let back = Setup::decode(&words).expect("tier variant decodes");
    assert_eq!(bits(&back.encode()), bits(&words));
    let weapon = back
        .combat
        .items
        .catalogue
        .weapon_at_tier(WeaponKind::Rifle, 4);
    assert_eq!(weapon.kind, WeaponKind::Rifle);
    assert_eq!(weapon.shot.damage, 31.0);
    assert_eq!(weapon.magazine.as_ref().unwrap().reload_ticks, 12);
}

#[test]
fn a_decoded_setup_runs_through_the_live_match() {
    let mut live = LiveMatch::new(&sample_setup().encode(), Handles::default())
        .expect("a valid setup starts a match");
    let input = live.input(3 * INBOUND_STRIDE);
    let command = |seq| {
        Inbound::Command(Command {
            actor: A,
            source: CommandSource::Player,
            tick: 1,
            seq,
            input: Input {
                movement: [100.0, 0.0],
                ..Input::default()
            },
        })
    };
    let rows = encoded(|w| {
        put_inbound(w, &command(4));
        // A row with a bad tag is refused and the next row still lands.
        let mut bad = encoded(|w| put_inbound(w, &command(5)));
        bad[0] = 77.0;
        w.extend(bad);
        put_inbound(w, &command(6));
    });
    input.copy_from_slice(&rows);
    assert_eq!(live.submit(1, 3), 2);
    assert_eq!(live.flags(), [1, 0, 1]);
    assert!(live.step());
    let tick = get_completed(&mut Reader::new(live.output())).unwrap();
    assert_eq!(tick.tick, 1);
    assert_eq!(tick.inbound, [command(4), command(6)]);
    assert_eq!(live.acknowledged(actor_word(A) as f64), 6.0);
    assert_eq!(live.acknowledged(actor_word(C) as f64), -1.0);
    live.snapshot();
    let snapshot = get_snapshot(&mut Reader::new(live.output())).unwrap();
    assert_eq!(snapshot.tick, 1);
    assert!(snapshot.poses[&BodyId::Actor(A)].at[0] > 0.0);
    live.memory(actor_word(A) as f64);
    assert_eq!(
        get_memory(&mut Reader::new(live.output())),
        Ok(Some(Memory::default()))
    );
    live.memory(actor_word(B) as f64);
    assert_eq!(live.output(), [0.0]);
    live.heard(actor_word(A) as f64);
    assert_eq!(live.output(), [0.0]);
    for _ in 1..25 {
        assert!(live.step());
    }
    assert!(!live.step());
    assert!(live.output().is_empty());
}

#[test]
fn malformed_setup_is_an_error_and_never_a_panic() {
    let words = sample_setup().encode();
    for len in 0..words.len() {
        assert!(Setup::decode(&words[..len]).is_err(), "prefix {len}");
    }
    let mut longer = words.clone();
    longer.push(0.0);
    assert!(Setup::decode(&longer).is_err());
    // Every word, replaced by values no field accepts, decodes or fails but never panics. A bad
    // tag or count must be an error.
    for at in 0..words.len() {
        for bad in [f64::NAN, -1.0, 0.5, 99.0, 1e300, f64::INFINITY] {
            let mut mutated = words.clone();
            mutated[at] = bad;
            let _ = Setup::decode(&mutated);
        }
    }
    let mut tag = words.clone();
    // The first actor's presence word: after the header (3), the count (1) and its actor word.
    tag[5] = 9.0;
    assert_eq!(
        Setup::decode(&tag).err().map(|e| e.what),
        Some("unknown tag")
    );
    let mut count = words.clone();
    count[3] = 1e6;
    assert!(Setup::decode(&count).is_err());
    assert!(Setup::decode(&[]).is_err());
}

/// A NaN or an infinity in any word either fails to decode or is dropped as padding: whatever
/// decodes re-encodes to finite words, since no value stands for absence.
#[test]
fn non_finite_words_never_decode_into_a_value() {
    type Decode = fn(&[f64]) -> Option<Vec<f64>>;
    let state = encoded(|w| put_state(w, &sample_setup().state));
    let decode_state: Decode = |words| {
        let state = get_state(&mut Reader::new(words)).ok()?;
        Some(encoded(|w| put_state(w, &state)))
    };
    let decode_inbound: Decode = |words| {
        let inbound = get_inbound(&mut Reader::new(words)).ok()?;
        Some(encoded(|w| put_inbound(w, &inbound)))
    };
    let mut rows = vec![(state, decode_state)];
    rows.extend(
        every_inbound()
            .iter()
            .map(|inbound| (encoded(|w| put_inbound(w, inbound)), decode_inbound)),
    );
    for (words, decode) in rows {
        for at in 0..words.len() {
            for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
                let mut mutated = words.clone();
                mutated[at] = bad;
                let Some(again) = decode(&mutated) else {
                    continue;
                };
                for (i, word) in again.iter().enumerate() {
                    assert!(
                        word.is_finite(),
                        "word {at} as {bad} decoded into word {i} = {word}"
                    );
                }
            }
        }
    }
}

#[test]
fn live_match_retains_roofs_without_discovery() {
    let roofs = crate::discovery::DiscoveryMap::new(
        &[1.0, 1.0, 192.0, 100.0, 100.0, 0.0],
        &[1],
        &[],
        &[
            7.0, 100.0, 100.0, 100.0, 100.0, 100.0, 100.0, 50.0, 1.0, 0.0, 0.0,
        ],
        &[3.0, 400.0, 400.0, 100.0, 100.0],
        &[],
    );
    let live = LiveMatch::new(
        &sample_setup().encode(),
        Handles {
            roofs: Some(&roofs),
            ..Handles::default()
        },
    )
    .expect("a valid setup starts without discovery");
    drop(roofs);
    assert_eq!(live.entry_x(), 123.5);
    let retained = live.covers().expect("roof tables are retained");
    assert_eq!(retained.roof_at(120.0, 120.0), Some(7));
    assert_eq!(retained.roof_at(420.0, 420.0), Some(3));
    assert_eq!(retained.roof_at(300.0, 300.0), None);
    assert!(retained.conceals([300.0, 300.0], [120.0, 120.0]));
    assert!(retained.conceals([120.0, 120.0], [420.0, 420.0]));
    assert!(!retained.conceals([430.0, 430.0], [420.0, 420.0]));
}

#[test]
fn arranged_knowledge_round_trips_and_seeds_memory_before_the_opening_discovery() {
    let mut setup = sample_setup();
    setup.state.gates.insert(
        GateId(0),
        Gate {
            building: None,
            open: false,
            locked: true,
            door: true,
            position: [50.0, 50.0],
        },
    );
    let door = DoorMemory {
        open: true,
        locked: false,
    };
    setup.known = vec![Known {
        actor: C,
        surveyed: vec![3, 4],
        gates: vec![(GateId(0), door)],
    }];
    let back = Setup::decode(&setup.encode()).expect("arranged knowledge decodes");
    assert_eq!(back.known, setup.known);
    let (scenario, ..) = back.into_scenario(Handles::default());
    let game = scenario.start(1, 25);
    // Only what was arranged: the layout and a door as remembered, which the live gate need not match.
    let memory = game.memory(C).expect("a contestant has a memory");
    assert_eq!(memory.surveyed, BTreeSet::from([3, 4]));
    assert_eq!(memory.gates[&GateId(0)], door);
    assert!(memory.discovered.is_empty() && memory.seen.is_empty() && memory.items.is_empty());
    assert_eq!(
        game.memory(A),
        Some(&Memory::default()),
        "an unarranged contestant starts empty"
    );
}

#[test]
fn arranged_knowledge_names_contestants_in_actor_order_and_gates_of_the_map() {
    let refused = |known: Vec<Known>| {
        let mut setup = sample_setup();
        setup.state.actors.insert(B, actor(Presence::Active));
        setup.known = known;
        Setup::decode(&setup.encode()).is_err()
    };
    let know = |actor, gates: Vec<(GateId, DoorMemory)>| Known {
        actor,
        surveyed: vec![1],
        gates,
    };
    let shut = DoorMemory {
        open: false,
        locked: false,
    };
    assert!(
        refused(vec![know(B, vec![])]),
        "a gladiator knows nothing arranged"
    );
    assert!(
        refused(vec![know(A, vec![]), know(C, vec![])]),
        "out of actor order"
    );
    assert!(refused(vec![know(C, vec![]), know(C, vec![])]), "twice");
    assert!(
        refused(vec![know(C, vec![(GateId(7), shut)])]),
        "a gate the map lacks"
    );
    assert!(!refused(vec![know(C, vec![]), know(A, vec![])]));
}

#[test]
fn a_setup_whose_opening_exceeds_its_body_capacity_is_refused() {
    // The sample's actors and static bodies, with the rest of the opening made of `count` containers.
    let with_cases = |count: usize| {
        let mut setup = sample_setup();
        setup.state.containers.clear();
        setup.state.items.clear();
        setup.bodies.retain(|(id, spec)| {
            matches!(id, BodyId::Actor(_)) || spec.params.kind == crate::physics::KIND_STATIC
        });
        for i in 0..count as u32 {
            let id = ContainerId(i);
            setup.state.containers.insert(
                id,
                Container {
                    kind: ContainerKind::GunCase,
                    opened: false,
                    roll: ContainerRoll {
                        key: format!("case-{i}"),
                        weights: [0.0, 1.0, 0.0, 0.0, 0.0, 0.0],
                        labels: vec!["weapon".into()],
                    },
                },
            );
            let mut case = body(f64::from(i) * 40.0);
            case.params.kind = crate::physics::KIND_PROP;
            setup.bodies.push((BodyId::Container(id), case));
        }
        setup
    };
    let base = with_cases(0);
    let active = base
        .bodies
        .iter()
        .filter(|(id, _)| matches!(id, BodyId::Actor(actor) if base.state.active(*actor)))
        .count();
    // The setup's own body capacity is the ceiling, and the solver's hard guard caps it (#1469).
    let room = base.combat.items.drops.body_limit() - active;
    assert!(
        Setup::decode(&with_cases(room).encode()).is_ok(),
        "at the ceiling"
    );
    assert_eq!(
        Setup::decode(&with_cases(room + 1).encode())
            .err()
            .map(|e| e.what),
        Some("the opening holds more moving bodies than the dynamic-body ceiling")
    );
    // A capacity beyond the hard guard is held to the guard.
    let wide = |count: usize| {
        let mut setup = with_cases(count);
        setup.combat.items.drops.body_capacity = 4 * super::super::solve::MAX_DYNAMIC;
        setup
    };
    let room = super::super::solve::MAX_DYNAMIC - active;
    assert!(Setup::decode(&wide(room).encode()).is_ok(), "at the guard");
    assert!(
        Setup::decode(&wide(room + 1).encode()).is_err(),
        "past the guard"
    );
}

#[test]
fn throwable_setup_enforces_carried_and_spawn_caps_while_permitting_ground_stacks() {
    let tuning = |spawn_count| ThrowableTuning {
        stack_capacity: 3,
        spawn_count,
        cooldown: 30,
        speed: 24.0,
        life: 18,
        blast_radius: 120.0,
        damage: 50.0,
        impulse: 300.0,
        actor_impulse_limit: 600.0,
        stun_ticks: 0,
        silent: false,
    };
    let grenade_def = |spawn_count| ItemDefinition {
        tier: 4,
        labels: vec!["tool".into(), "throwable".into()],
        tuning: ItemTuning::Tool {
            cooldown: None,
            throwable: Some(tuning(spawn_count)),
        },
    };

    // Catalogue decode refuses spawn_count > stack_capacity.
    let mut bad_spawn = sample_setup();
    bad_spawn
        .combat
        .items
        .catalogue
        .insert("explosive-grenade".into(), grenade_def(4));
    assert_eq!(
        Setup::decode(&bad_spawn.encode()).err().map(|e| e.what),
        Some("invalid throwable tuning")
    );

    // Opening validation permits oversized ground stacks (> stack_capacity).
    let mut ground_oversized = sample_setup();
    ground_oversized
        .combat
        .items
        .catalogue
        .insert("explosive-grenade".into(), grenade_def(2));
    ground_oversized.state.items.insert(
        ItemId(99),
        item(
            99,
            Loot::Equipment(equipment(EquipmentKind::Tool {
                kind: ToolKind::ExplosiveGrenade,
                count: 4,
            })),
        ),
    );
    assert!(Setup::decode(&ground_oversized.encode()).is_ok());

    let mut dash_cooldown_setup = sample_setup();
    dash_cooldown_setup.combat.items.catalogue.insert(
        "dash".into(),
        ItemDefinition {
            tier: 2,
            labels: vec!["tool".into()],
            tuning: ItemTuning::Tool {
                cooldown: Some(75),
                throwable: None,
            },
        },
    );
    let decoded = Setup::decode(&dash_cooldown_setup.encode()).unwrap();
    assert_eq!(
        decoded.combat.items.catalogue.tool_cooldown(ToolKind::Dash),
        Some(75)
    );

    for missing in ["dash", "grappling-hook"] {
        let mut bad_tool = sample_setup();
        bad_tool.combat.items.catalogue.insert(
            missing.into(),
            ItemDefinition {
                tier: 2,
                labels: vec!["tool".into()],
                tuning: ItemTuning::Tool {
                    cooldown: None,
                    throwable: None,
                },
            },
        );
        assert_eq!(
            Setup::decode(&bad_tool.encode()).err().map(|e| e.what),
            Some("tool cooldown is required"),
            "{missing} without cooldown is refused"
        );
    }

    let mut mixed_tool = sample_setup();
    mixed_tool.combat.items.catalogue.insert(
        "explosive-grenade".into(),
        ItemDefinition {
            tier: 4,
            labels: vec!["tool".into(), "throwable".into()],
            tuning: ItemTuning::Tool {
                cooldown: Some(15),
                throwable: Some(tuning(2)),
            },
        },
    );
    assert_eq!(
        Setup::decode(&mixed_tool.encode()).err().map(|e| e.what),
        Some("tool cannot set both cooldown and throwable tuning")
    );

    // Opening validation still refuses carried Q-slot stacks exceeding stack_capacity.
    let mut carried_oversized = sample_setup();
    carried_oversized
        .combat
        .items
        .catalogue
        .insert("explosive-grenade".into(), grenade_def(2));
    carried_oversized.combat.items.dedicated_tool_slot = true;
    carried_oversized
        .state
        .actors
        .get_mut(&A)
        .unwrap()
        .inventory
        .slots[inventory::TOOL_SLOT] = carried(
        77,
        EquipmentKind::Tool {
            kind: ToolKind::ExplosiveGrenade,
            count: 4,
        },
    );
    assert_eq!(
        Setup::decode(&carried_oversized.encode())
            .err()
            .map(|e| e.what),
        Some("opening equipment has no matching item definition")
    );
}
