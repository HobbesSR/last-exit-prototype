//! The values that cross to JavaScript (`tick/codec.rs`): every variant round trips, and malformed words are refused.

use std::collections::BTreeSet;

use super::bots::Hunting;
use super::codec::*;
use super::content::*;
use super::opening::*;
use super::*;
use crate::layout::{Layout, decode};

fn encoded(value: &impl Layout) -> Vec<f64> {
    let mut words = Vec::new();
    value.put(&mut words);
    words
}

/// What `value`'s words decode to, every word read.
fn round_trip<T: Layout>(value: &T) -> T {
    decode(&encoded(value)).expect("a value's own words decode")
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
    state.traps.insert(
        TrapId(1),
        trap(TrapKind::Mine {
            spent: true,
            warning: true,
        }),
    );
    state.traps.insert(
        TrapId(2),
        trap(TrapKind::Turret {
            aiming: true,
            deployed_at: 12,
            retract_at: 0,
        }),
    );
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
            emerge_at: 0,
        }),
    );
    state.traps.insert(
        TrapId(5),
        trap(TrapKind::Spider {
            home: [3.0, 3.0],
            target: None,
            emerge_at: 0,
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

#[test]
fn state_tables_round_trip_every_variant() {
    let state = rich_state();
    assert_eq!(round_trip(&state), state);
    let empty = State::default();
    assert_eq!(round_trip(&empty), empty);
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
    assert_eq!(round_trip(&state), state);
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
        HookRelease::Tension,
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
        events,
        ..Changes::default()
    };
    assert_eq!(round_trip(&changes), changes);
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
        station_lights: BTreeMap::from([(StationId(1), 88)]),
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
    assert_eq!(round_trip(&changes), changes);
    assert_eq!(round_trip(&Changes::default()), Changes::default());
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
    assert_eq!(round_trip(&snapshot), snapshot);
}

fn every_input() -> Vec<Input> {
    let full = Input {
        ultimate: true,
        recover: true,
        station_open: true,
        draft: Some(32),
        movement: [0.5, -1.0],
        aim: Some(1.25),
        attack: true,
        utility_slot: Some(2),
        skill: true,
        interact: true,
        target: Some(Target::Gate(GateId(4))),
        slot: Some(3),
        move_slot: Some([1, 5]),
        drop: Some(DropSlot::Slot(2)),
        reload: true,
        drop_ammo: Some(DropAmmo {
            family: AmmoFamily::Shotgun,
            count: 7,
        }),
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
            bot_label: Some(BotLabel {
                rank: 2,
                opportunistic: true,
            }),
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
fn inbound_rows_round_trip() {
    for inbound in every_inbound() {
        assert_eq!(round_trip(&inbound), inbound);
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
        assert_eq!(round_trip(&marker), marker);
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
    assert_eq!(round_trip(&discovery), discovery);

    let memory = Memory {
        discovered: BTreeSet::from([1, 5, 9]),
        seen: BTreeSet::from([2]),
        surveyed: BTreeSet::new(),
        items: BTreeMap::from([(
            ItemId(3),
            RememberedItem {
                at: [4.0, 5.0],
                item: item(3, Loot::AccessKey),
            },
        )]),
        gates: BTreeMap::from([(
            GateId(1),
            DoorMemory {
                open: true,
                locked: false,
            },
        )]),
        revision: 12,
        ..Memory::default()
    };
    // The bot's own orderings, and what it remembers of containers and exits, stay in the core.
    let whole = Memory {
        seen_order: vec![2],
        item_order: vec![ItemId(3)],
        exits: BTreeMap::from([(0, true)]),
        ..memory.clone()
    };
    assert_eq!(round_trip(&whole), memory);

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
    assert_eq!(round_trip(&cues), cues);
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
    assert_eq!(round_trip(&snapshot.state), snapshot.state);
    assert_eq!(round_trip(&snapshot), snapshot);
    assert_eq!(snapshot.state.actors[&A].view_lag, 0);
    assert!(!snapshot.poses.is_empty());

    let setup = Setup {
        seed: 7,
        time_limit: 30,
        state: snapshot.state.clone(),
        bodies: BTreeMap::new(),
        hazard_areas: Vec::new(),
        webs: BTreeMap::new(),
        wall: false,
        entry_x: 0.0,
        roster: Vec::new(),
        known: BTreeMap::new(),
        bounds: None,
        endless: false,
        ..sample_setup()
    };
    assert_eq!(reopened(&setup).unwrap().state, snapshot.state);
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
        let decoded = round_trip(&tick);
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

const WALL: Wall = Wall {
    map_width: 1000.0,
    grace_ticks: 5,
    close_tick: 21,
};

/// Content with every rule stated, and no two related values equal.
fn sample_content() -> MatchRules {
    let kit = |damage, cooldown| {
        Some(KitRules {
            damage,
            cooldown,
            profile: None,
        })
    };
    MatchRules {
        items: ItemSwitches {
            dedicated_tool_slot: true,
            auto_reload: true,
            manual_weapon_pickup: true,
            manual_tool_pickup: true,
            kit_channel: true,
        },
        actor_physics: ActorPhysics { max_impulse: 610.0 },
        world_physics: WorldPhysics {
            max_impulse: 310.0,
            drop_reserve: 2,
        },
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
            sizes: ActorSizes::default(),
        },
        respawn: Respawn {
            hazard_margin: 411.5,
            contestant_distance: 987.25,
            clearance: 27.5,
        },
        hook: HookTuning {
            duration: 61,
            cooldown: 141,
            ..HookTuning::default()
        },
        item_instances: ItemInstances {
            ground_capacity: 99,
        },
        reloading: Some(Reloading {
            reserves: Reserves {
                pistol: 60,
                automatic: 100,
                shotgun: 40,
            },
        }),
        gladiators: None,
        kits: Kits {
            warden: kit(21.0, 101),
            specter: kit(22.0, 102),
            striker: kit(23.0, 103),
            hook: kit(24.0, 104),
            pyromaniac: None,
            frost: None,
            brawler: None,
        },
        traps: Traps {
            camera: None,
            mine: MineTuning {
                trigger: 66.0,
                blast: 121.0,
                damage: 46.0,
                fuse: 22,
            },
            turret: TurretTuning {
                range: 651.0,
                cooldown: 36,
                speed: 25.0,
                damage: 13.0,
                life: 31,
                lead: false,
                deploy_ticks: 10,
                hold_ticks: 20,
            },
            flame: FlameTuning {
                cycle: 161,
                warn_at: 81,
                fire_at: 121,
                interval: 6,
                range: 241.0,
                cone: 0.6,
                damage: 5.0,
                trigger_delay: 0,
            },
            spider: SpiderTuning {
                leash: 401.0,
                acquire: 301.0,
                step: 6.0,
                grapple: 31.0,
                cooldown: 91,
                stun: 21,
                damage: 15.0,
            },
        },
        exit_slots: 2,
        channel_ticks: 33,
        gladiator_respawn_ticks: 401,
        hazard_grace_ticks: 5,
        hazard_close_lead_ticks: 4,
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
        bleed: Some(BleedContent {
            interval_ticks: 7,
            share: 0.2,
            floor: 1.5,
            weapons: WeaponBleed {
                pistol: 6.0,
                rifle: 3.0,
                shotgun: 2.0,
                smg: 2.5,
            },
            melee: 10.0,
            blood_ticks: 95,
            flight: BloodFlight {
                flight_ticks: 9,
                near_distance: 14.5,
                far_distance: 60.0,
                arc_radians: 1.0,
            },
        }),
        burn: Some(BurnShares {
            flame: 0.75,
            wall: 0.25,
        }),
        hearing: Some(HeardGunfire { ticks: 40 }),
        transit_time: Some(TransitTime {
            base: 1.5,
            per_unit: 0.25,
        }),
        hearing_response: Some(HearingResponse::Temperament),
        hunting: Some(Hunting::Front),
        hunter_planning: Some(HunterPlanning::Portals),
        transit: Some(TransitChoice::Selectable),
        blood_search: true,
        hazard_escape: true,
        bot_avoidance: true,
    }
}

/// A player with nothing arranged but its place.
fn place(actor: ActorId, label: &str) -> Place {
    Place {
        actor,
        id: label.into(),
        kit: "hook".into(),
        bot: false,
        at: Spot { x: 0.0, y: 0.0 },
        hp: 90.0,
        max_hp: 100.0,
        shield: 0.0,
        keys: 0,
        kills: 0,
        level: 1,
        status: PlayerStatus::Active,
        heading: 0.0,
        view_lag_ticks: 0,
        cooldown: 0,
        attack_cd: 0,
        rail_cd: 0,
        boost: 0,
        cloak: 0,
        revealed: 0,
        stun: 0,
        inventory: None,
        selected_slot: 0,
        reserves: None,
        reloads_completed: 0,
        respawn_at: None,
        aggressor: None,
        aggression_until: None,
    }
}

/// `setup` as its words read back, holding the state a test gave it in place of its opening's.
fn reopened(setup: &Setup) -> Result<Setup> {
    let mut back: Setup = decode(&setup.encode())?;
    back.state = decode(&encoded(&setup.state))?;
    match back.refused() {
        Some(what) => Err(CodecError {
            at: 0,
            what,
            opening_actor: None,
        }),
        None => Ok(back),
    }
}

fn sample_setup() -> Setup {
    let mut catalogue = ItemCatalogue::default();
    for (kind, capacity, hearing_range, family, rounds, reload_ticks) in [
        (WeaponKind::Pistol, 140, 100.0, AmmoFamily::Shotgun, 9, 18),
        (WeaponKind::Rifle, 340, 200.0, AmmoFamily::Automatic, 24, 34),
        (WeaponKind::Shotgun, 100, 300.0, AmmoFamily::Pistol, 8, 31),
    ] {
        let weapon = catalogue.weapon_mut(kind);
        weapon.shot.max_ammo = capacity;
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
    let world = MatchWorld {
        camera_headings: Vec::new(),
        // Neither role at the shipped sizes, so the words cannot match a default by accident.
        sizes: ActorSizes {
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
        },
        motor: MotorTuning {
            base_speed: [181.0, 161.0],
            boost: [1.4, 1.6],
            stun: 0.3,
            acceleration: 3500.0,
            braking: 3400.0,
        },
        surfaces: vec![
            surface(2, 1.0, None),
            surface(1, 1.0, Some(0.5)),
            surface(0, 5.0, Some(2.0)),
        ],
        boost_duration: 61,
        contestant_health: 120.0,
        extent: [1000.0, 500.0],
        tile: 44.0,
        discovery_cell_size: 196.0,
        optional_body_capacity: 7,
        body_capacity: 9,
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
        opening: Opening {
            players: [(A, "c0"), (C, "c2")]
                .map(|(id, label)| place(id, label))
                .into(),
            ..Opening::default()
        },
        state,
        bodies: BTreeMap::from([
            (BodyId::Actor(A), body(0.0)),
            (BodyId::Actor(C), body(200.0)),
            (BodyId::Geometry(1), hull),
            (BodyId::Item(ItemId(9)), loot),
        ]),
        hazard_areas: vec![[1.0, 2.0, 3.0, 4.0]],
        webs: BTreeMap::new(),
        wall: true,
        entry_x: 123.5,
        roster: Vec::new(),
        known: BTreeMap::new(),
        bounds: Some([0.0, 0.0, 1000.0, 500.0]),
        content: sample_content(),
        catalogue,
        world,
        endless: true,
    }
}

#[test]
fn setup_round_trips_and_keeps_motor_surface_order() {
    let setup = sample_setup();
    let words = setup.encode();
    let back: Setup = decode(&words).expect("a setup decodes");
    // The content has no equality, so the re-encoding must be bit identical.
    assert_eq!(bits(&back.encode()), bits(&words));
    assert_eq!(back.seed, 0x0000_0001_8000_0002);
    assert!(
        back.state.actors.is_empty(),
        "only opening it gives it a state"
    );
    let actors = Setup::decode(&words).unwrap().state.actors;
    assert_eq!(actors.into_keys().collect::<Vec<_>>(), [C, A]);
    assert_eq!(back.bodies.len(), 4);
    let items = &back.catalogue;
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
}

fn thing(kind: ItemKind) -> Item {
    Item {
        kind,
        lineage_id: None,
        quality: None,
        weapon_type: None,
        ammo: None,
        charge: None,
        capacity: None,
        count: None,
        family: None,
        tool: None,
    }
}

fn lying(id: u32, item: Item) -> MapItem {
    MapItem {
        id: ItemId(id),
        item,
        at: Spot { x: 5.0, y: 6.0 },
        building_id: None,
        dropped_by: None,
        pickup_after: 0,
    }
}

fn opened(opening: Opening) -> std::result::Result<State, &'static str> {
    let mut setup = sample_setup();
    let tool = |throwable| ItemDefinition {
        tier: 1,
        labels: Vec::new(),
        tuning: ItemTuning::Tool {
            cooldown: None,
            throwable,
        },
    };
    let star = ThrowableTuning {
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
    };
    (setup.catalogue).insert("throwing-star".into(), tool(Some(star)));
    setup.catalogue.insert("stun-pulse".into(), tool(None));
    opening.state(2, &setup.catalogue)
}

#[test]
fn an_opening_item_takes_what_it_leaves_out_from_its_definition() {
    let tool = |kind| Item {
        tool: Some(kind),
        ..thing(ItemKind::Tool)
    };
    let pistol = sample_setup()
        .catalogue
        .weapon_at_tier(WeaponKind::Pistol, 1)
        .shot
        .ammo;
    let cases = [
        (
            // No such tier is defined, so it takes the first tier's rounds.
            Item {
                quality: Some(3),
                ..thing(ItemKind::Weapon)
            },
            EquipmentKind::Firearm {
                kind: WeaponKind::Pistol,
                rounds: pistol,
            },
        ),
        (
            thing(ItemKind::Weapon),
            EquipmentKind::Firearm {
                kind: WeaponKind::Pistol,
                rounds: pistol,
            },
        ),
        (
            thing(ItemKind::Cell),
            EquipmentKind::Cell {
                charge: 0,
                capacity: 0,
            },
        ),
        (
            thing(ItemKind::Med),
            EquipmentKind::Stack {
                kind: Utility::Medkit,
                count: 1,
            },
        ),
        (
            tool(ToolKind::ThrowingStar),
            EquipmentKind::Tool {
                kind: ToolKind::ThrowingStar,
                count: 1,
            },
        ),
        (
            tool(ToolKind::StunPulse),
            EquipmentKind::Tool {
                kind: ToolKind::StunPulse,
                count: 0,
            },
        ),
    ];
    for (item, kind) in cases {
        let quality = item.quality.unwrap_or(1);
        let state = opened(Opening {
            items: vec![lying(4, item)],
            ..Opening::default()
        });
        let ground = state.unwrap().items[&ItemId(4)];
        assert_eq!(ground.loot, Loot::Equipment(Equipment { kind, quality }));
        assert_eq!(
            (ground.lineage, ground.unplaced_at),
            (None, Some([5.0, 6.0]))
        );
    }
}

#[test]
fn an_opening_resolves_its_labels_and_countdowns() {
    let trap = |kind, target: Option<&str>| MapTrap {
        kind,
        at: Spot { x: 1.0, y: 2.0 },
        home_x: 3.0,
        home_y: 4.0,
        heading: 0.5,
        offset: 6,
        cooldown: 7,
        spent: true,
        aiming: false,
        firing: true,
        warning: false,
        target_id: target.map(Into::into),
    };
    let held = HeldItem {
        item: Item {
            lineage_id: Some(ItemId(3)),
            count: Some(2),
            ..thing(ItemKind::Med)
        },
        instance_id: Some(ItemId(8)),
    };
    let state = opened(Opening {
        players: vec![
            Place {
                cloak: 1,
                boost: 3,
                attack_cd: 4,
                rail_cd: 2,
                aggressor: Some("hunter".into()),
                aggression_until: Some(9),
                inventory: Some(vec![None, Some(held)]),
                reserves: Some(HeldReserves {
                    pistol: 1,
                    automatic: 2,
                    shotgun: 3,
                }),
                ..place(A, "runner")
            },
            Place {
                cooldown: 11,
                status: PlayerStatus::Respawning,
                respawn_at: Some(12),
                ..place(B, "hunter")
            },
        ],
        items: vec![MapItem {
            building_id: Some("barn".into()),
            dropped_by: Some("runner".into()),
            ..lying(2, thing(ItemKind::Access))
        }],
        next_item: Some(ItemId(9)),
        traps: vec![
            trap(MapTrapKind::Spider, Some("runner")),
            trap(MapTrapKind::Flame, None),
        ],
        chargers: vec![Spot { x: 1.0, y: 1.0 }],
        stations: vec![Spot { x: 2.0, y: 2.0 }],
        exits: vec![Spot { x: 3.0, y: 3.0 }],
        buildings: vec!["annex".into(), "barn".into()],
        ..Opening::default()
    })
    .unwrap();
    let (runner, hunter) = (&state.actors[&A], &state.actors[&B]);
    assert_eq!((runner.kit, hunter.kit), (None, Some(Kit::Hook)));
    let until = |expires_at| Window {
        active_from: 0,
        expires_at,
    };
    assert_eq!(
        runner.statuses,
        BTreeMap::from([(Status::Boost, until(3)), (Status::Cloak, until(1))])
    );
    assert_eq!(
        (runner.deadlines, hunter.deadlines.skill_ready_at),
        (
            Deadlines {
                skill_ready_at: 0,
                weapon_ready_at: 4,
                transit_ready_at: 2
            },
            11
        )
    );
    assert_eq!(
        runner.aggression,
        Some(Aggression {
            source: B,
            expires_at: 9
        })
    );
    assert_eq!(runner.inventory.reserves, [1, 2, 3]);
    let carried = runner.inventory.slots[1].unwrap();
    assert_eq!((carried.id, carried.lineage), (ItemId(8), ItemId(3)));
    assert_eq!(
        (hunter.presence, hunter.respawn_at),
        (Presence::Pending, Some(12))
    );
    let key = state.items[&ItemId(2)];
    assert_eq!((key.building, key.dropped_by), (Some(1), Some(A)));
    let (spider, flame) = (state.traps[&TrapId(0)], state.traps[&TrapId(1)]);
    assert_eq!((spider.position, spider.ready_at), ([1.0, 2.0], 7));
    assert_eq!(
        spider.kind,
        TrapKind::Spider {
            home: [3.0, 4.0],
            target: Some(A),
            emerge_at: 0,
        }
    );
    assert_eq!(
        flame.kind,
        TrapKind::Flame {
            offset: 6,
            warning: false,
            firing: true
        }
    );
    assert_eq!(state.stations[&StationId(1)].kind, StationKind::Transit);
    assert_eq!(state.exits[0].slots, 2);
}

#[test]
fn an_opening_gate_that_is_no_door_is_locked_unless_it_says_otherwise() {
    let gate = |kind: &str, locked| MapGate {
        at: Spot { x: 0.0, y: 0.0 },
        kind: kind.into(),
        open: false,
        locked,
        building_id: None,
    };
    let state = opened(Opening {
        gates: vec![
            gate("door", None),
            gate("grille", None),
            gate("grille", Some(false)),
            gate("door", Some(true)),
        ],
        ..Opening::default()
    });
    let gates = state.unwrap().gates.into_values();
    assert_eq!(
        gates
            .map(|gate| (gate.door, gate.locked))
            .collect::<Vec<_>>(),
        [(true, false), (false, true), (false, false), (true, true)]
    );
}

#[test]
fn an_opening_the_match_cannot_hold_is_refused() {
    let players = |places: Vec<Place>| Opening {
        players: places,
        ..Opening::default()
    };
    let ground = |items: Vec<MapItem>| Opening {
        items,
        ..Opening::default()
    };
    let holding = |instance_id, kind| {
        let item = thing(kind);
        players(vec![Place {
            inventory: Some(vec![Some(HeldItem { item, instance_id })]),
            ..place(A, "a")
        }])
    };
    let key = |id| lying(id, thing(ItemKind::Access));
    for (opening, why) in [
        (
            players(vec![place(A, "a"), place(B, "a")]),
            "two opening players share a label",
        ),
        (
            players(vec![place(A, "a"), place(A, "b")]),
            "two opening players share a seat",
        ),
        (
            players(vec![Place {
                status: PlayerStatus::Transit,
                ..place(A, "a")
            }]),
            "an opening player is in transit",
        ),
        (
            players(vec![Place {
                kit: "none".into(),
                ..place(B, "b")
            }]),
            "unknown opening kit",
        ),
        (
            holding(None, ItemKind::Med),
            "an opening slot holds an unidentified item",
        ),
        (
            holding(Some(ItemId(1)), ItemKind::Med),
            "an opening slot holds a stack without its count",
        ),
        (
            Opening {
                buildings: vec!["barn".into(), "barn".into()],
                ..Opening::default()
            },
            "two buildings share a label",
        ),
        (
            holding(Some(ItemId(1)), ItemKind::Bandage),
            "an opening slot holds an item that cannot be carried",
        ),
        (
            ground(vec![key(1), key(1)]),
            "two opening items share an ID",
        ),
        (
            ground(vec![lying(1, thing(ItemKind::Ammo))]),
            "opening ammo lacks its family or count",
        ),
        (
            ground(vec![lying(
                1,
                Item {
                    weapon_type: Some(WeaponKind::Smg),
                    ..thing(ItemKind::Weapon)
                },
            )]),
            "opening equipment has no matching item definition",
        ),
        (
            ground(vec![MapItem {
                building_id: Some("barn".into()),
                ..key(1)
            }]),
            "the opening names a building it does not list",
        ),
        (
            ground(vec![MapItem {
                dropped_by: Some("nobody".into()),
                ..key(1)
            }]),
            "an unknown player dropped an opening item",
        ),
        (
            Opening {
                next_item: Some(ItemId(3)),
                ..ground(vec![key(1)])
            },
            "the next item ID is not one past the largest held",
        ),
    ] {
        assert_eq!(opened(opening).err(), Some(why));
    }
}

#[test]
fn a_match_derives_its_tuning_from_its_content() {
    let content = sample_content();
    let sizes = sample_setup().world.sizes;
    let (scenario, combat, ..) = sample_setup().into_scenario(Handles::default());
    assert_eq!(scenario.hazard_wall, Some(WALL));
    let reaches = Reaches {
        sizes,
        ..content.reaches
    };
    assert_eq!(scenario.reaches, reaches);
    let Combat {
        movement,
        rules,
        items,
        interactions,
        hazards,
        ..
    } = &combat;
    assert_eq!((combat.reaches, combat.sizes), (reaches, sizes));
    assert_eq!(combat.respawn, content.respawn);
    assert_eq!(combat.discovery_cell_size, 196.0);
    // Priority 5 first, then the equal-priority pair by key.
    let ids: Vec<_> = (movement.surfaces().iter())
        .map(|s| s.id.as_str())
        .collect();
    assert_eq!(ids, ["0000000000", "0000000001", "0000000002"]);
    assert_eq!(movement.motor.base_speed, [181.0, 161.0]);
    assert_eq!(
        (movement.boost_duration, movement.boost_cooldown),
        (61, 103)
    );
    assert_eq!((movement.hook.duration, movement.hook.cooldown), (61, 141));
    assert_eq!(rules.melee_damage, [21.0, 22.0, 23.0, 24.0]);
    assert_eq!((rules.warden_cooldown, rules.specter_cooldown), (101, 102));
    assert_eq!(rules.respawn_ticks, 401);
    let hearing = rules.hearing.as_ref().unwrap();
    assert_eq!(
        (hearing.ticks, hearing.width, hearing.height),
        (40, 1000.0, 500.0)
    );
    assert_eq!(hearing.cell_size, 196.0);
    let bleed = rules.bleed.unwrap();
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
    assert_eq!((bleed.melee, bleed.blood.lifetime), (10.0, 95));
    assert_eq!(bleed.blood.flight, content.bleed.unwrap().flight);
    assert_eq!(rules.death_blood, content.death_blood);
    assert_eq!(rules.explosive_barrel, content.explosive_barrel);
    assert_eq!(items.switches, content.items);
    let reserves = items.reloading.as_ref().unwrap().reserve_capacity;
    assert_eq!(reserves, [60, 100, 40]);
    let drops = &items.drops;
    assert_eq!((drops.ground_capacity, drops.drop_reserve), (99, 2));
    assert_eq!((drops.optional_body_capacity, drops.body_capacity), (7, 9));
    assert_eq!((interactions.tile, interactions.channel_ticks), (44.0, 33));
    assert_eq!(
        (interactions.transit_base, interactions.transit_per_unit),
        (1.5, 0.25)
    );
    assert_eq!((hazards.mine.trigger, hazards.turret.range), (66.0, 651.0));
    assert_eq!((hazards.flame.range, hazards.spider.leash), (241.0, 401.0));
    assert_eq!(
        (hazards.mine_push.world, hazards.mine_push.actor),
        (310.0, 610.0)
    );
    assert_eq!(Some(hazards.burn), content.burn);

    let bots = content.bots(Vec::new());
    assert!(
        bots.hearing
            && bots.portals
            && bots.selectable_transit
            && bots.blood_search
            && bots.hazard_escape
    );
    assert!(bots.hunting == Some(Hunting::Front));
}

#[test]
fn a_rule_the_content_leaves_out_is_off() {
    let mut setup = sample_setup();
    let content = &mut setup.content;
    content.items = ItemSwitches::default();
    content.kits.specter = None;
    content.world_physics.drop_reserve = 0;
    content.hazard_close_lead_ticks = 0;
    content.blood_search = false;
    content.hazard_escape = false;
    (content.reloading, content.death_blood) = (None, None);
    (content.explosive_barrel, content.bleed) = (None, None);
    (content.burn, content.hearing) = (None, None);
    (content.transit_time, content.transit) = (None, None);
    (content.hearing_response, content.hunting) = (None, None);
    content.hunter_planning = None;
    let bots = content.bots(Vec::new());
    assert!(
        !(bots.hearing
            || bots.portals
            || bots.selectable_transit
            || bots.blood_search
            || bots.hazard_escape)
    );
    assert!(bots.hunting.is_none());
    let (scenario, combat, ..) = setup.into_scenario(Handles::default());
    assert_eq!(scenario.hazard_wall.unwrap().close_tick, 25);
    let Combat {
        rules,
        items,
        interactions,
        hazards,
        ..
    } = &combat;
    assert!(rules.bleed.is_none() && rules.hearing.is_none() && rules.death_blood.is_none());
    assert!(rules.explosive_barrel.is_none() && items.reloading.is_none());
    assert_eq!(hazards.burn, BurnShares::default());
    assert_eq!(rules.melee_damage, [21.0, 0.0, 23.0, 24.0]);
    assert_eq!(rules.specter_cooldown, 0);
    assert_eq!(
        (interactions.transit_base, interactions.transit_per_unit),
        (0.0, 0.0)
    );
}

#[test]
fn the_wall_closes_its_lead_before_the_end_but_no_later_than_halfway_after_grace() {
    let mut content = sample_content();
    (content.hazard_grace_ticks, content.hazard_close_lead_ticks) = (1200, 600);
    let close = |limit| content.wall(1000.0, limit).close_tick;
    assert_eq!(close(7200), 6600);
    // Five seconds are left after grace, then none.
    assert_eq!((close(1300), close(800)), (1250, 800));
}

#[test]
fn setup_rejects_a_reach_respawn_rule_or_world_size_that_is_not_positive() {
    for index in 0..15 {
        let mut setup = sample_setup();
        let reaches = &mut setup.content.reaches;
        let respawn = &mut setup.content.respawn;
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
            &mut setup.world.tile,
            &mut setup.world.discovery_cell_size,
        ]
        .into_iter()
        .nth(index)
        .unwrap();
        *field = 0.0;
        let Err(error) = reopened(&setup) else {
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
            &mut setup.world.sizes.gladiator
        } else {
            &mut setup.world.sizes.contestant
        };
        *[&mut role.hurt, &mut role.hit, &mut role.clearance][field] = 0.0;
        let Err(error) = reopened(&setup) else {
            panic!("accepted a zero size: gladiator {gladiator}, field {field}");
        };
        assert_eq!(error.what, "role sizes must be positive");
    }
}

#[test]
fn setup_rejects_invalid_blood_flight() {
    let mut setup = sample_setup();
    let nominal = setup.content.bleed.unwrap().flight;
    for blood in [
        BloodFlight {
            flight_ticks: 0,
            ..nominal
        },
        BloodFlight {
            near_distance: -1.0,
            ..nominal
        },
        BloodFlight {
            far_distance: nominal.near_distance - 1.0,
            ..nominal
        },
        BloodFlight {
            arc_radians: 0.0,
            ..nominal
        },
        BloodFlight {
            arc_radians: std::f64::consts::TAU + 1.0,
            ..nominal
        },
    ] {
        setup.content.bleed.as_mut().unwrap().flight = blood;
        let Err(error) = reopened(&setup) else {
            panic!("accepted invalid blood flight: {blood:?}");
        };
        assert_eq!(error.what, "invalid blood flight");
    }
}

#[test]
fn setup_rejects_invalid_death_blood() {
    let mut setup = sample_setup();
    let nominal = setup.content.death_blood.unwrap();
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
        setup.content.death_blood = Some(death);
        let Err(error) = reopened(&setup) else {
            panic!("accepted invalid death blood: {death:?}");
        };
        assert_eq!(error.what, "invalid death blood");
    }
}

#[test]
fn setup_round_trips_a_weapon_tier_variant() {
    let mut setup = sample_setup();
    let catalogue = &mut setup.catalogue;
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
                ammo: 20,
                max_ammo: 80,
            },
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
    let back: Setup = decode(&words).expect("tier variant decodes");
    assert_eq!(bits(&back.encode()), bits(&words));
    let weapon = back.catalogue.weapon_at_tier(WeaponKind::Rifle, 4);
    assert_eq!(weapon.kind, WeaponKind::Rifle);
    assert_eq!(weapon.shot.damage, 31.0);
    assert_eq!(weapon.magazine.as_ref().unwrap().reload_ticks, 12);
}

#[test]
fn a_decoded_setup_runs_through_the_live_match() {
    let mut live = LiveMatch::new(&sample_setup().encode(), Handles::default())
        .expect("a valid setup starts a match");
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
    let mut rows = Vec::new();
    for (seq, spoiled) in [(4, false), (5, true), (6, false)] {
        let mut row = encoded(&command(seq));
        if spoiled {
            // An unknown tag: this row is refused and the next still lands.
            row[0] = 77.0;
        }
        rows.push(row.len() as f64);
        rows.extend(row);
    }
    live.input(rows.len()).copy_from_slice(&rows);
    assert_eq!(live.submit(1, 3), 2);
    assert_eq!(live.flags(), [1, 0, 1]);
    assert!(live.step());
    let tick = decode::<LiveStep>(live.output()).unwrap().completed;
    assert_eq!(tick.tick, 1);
    assert_eq!(tick.inbound, [command(4), command(6)]);
    assert_eq!(live.acknowledged(actor_word(A) as f64), 6.0);
    assert_eq!(live.acknowledged(actor_word(C) as f64), -1.0);
    live.snapshot();
    let snapshot: Snapshot = decode(live.output()).unwrap();
    assert_eq!(snapshot.tick, 1);
    assert!(snapshot.poses[&BodyId::Actor(A)].at[0] > 0.0);
    live.memory(actor_word(A) as f64);
    assert_eq!(
        decode::<Option<Memory>>(live.output()),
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
    // The first player's status: after the seed, the time limit, the count, and its actor, label, kit, bot, position,
    // health, shield, keys, kills and level.
    tag[21] = 9.0;
    assert_eq!(
        Setup::decode(&tag).err().map(|e| e.what),
        Some("unknown tag")
    );
    let mut count = words.clone();
    count[2] = 1e6;
    assert!(Setup::decode(&count).is_err());
    assert!(Setup::decode(&[]).is_err());
}

/// A length that is no whole count, or runs past the buffer, is refused with every row after it, however well formed they
/// are: nothing says where the next one starts. Rows before it stand.
#[test]
fn a_bad_row_length_refuses_the_rest() {
    let setup = sample_setup().encode();
    let framed = |seq| {
        let mut row = encoded(&Inbound::Command(Command {
            actor: A,
            source: CommandSource::Player,
            tick: 1,
            seq,
            input: Input::default(),
        }));
        row.insert(0, row.len() as f64);
        row
    };
    let flags = |rows: &[f64], count| {
        let mut live = LiveMatch::new(&setup, Handles::default()).expect("a valid setup starts");
        live.input(rows.len()).copy_from_slice(rows);
        live.submit(1, count);
        live.flags().to_vec()
    };
    let (first, second) = (framed(4), framed(5));
    assert_eq!(flags(&[&first[..], &second].concat(), 2), [1, 1]);
    let length = first[0];
    for bad in [length + 0.5, -length, 1e9, f64::NAN, f64::INFINITY] {
        // In place of a valid row's length.
        let mut spoiled = first.clone();
        spoiled[0] = bad;
        assert_eq!(flags(&spoiled, 1), [0], "{bad} for {length}");
        assert_eq!(flags(&[&spoiled[..], &second].concat(), 2), [0, 0]);
        // Alone before a valid row, and between two.
        assert_eq!(flags(&[&[bad][..], &second].concat(), 2), [0, 0], "{bad}");
        let between = [&first[..], &[bad], &second].concat();
        assert_eq!(flags(&between, 3), [1, 0, 0], "{bad} between rows");
    }
}

/// A NaN or an infinity in any word fails to decode, since no value stands for absence.
#[test]
fn non_finite_words_never_decode() {
    fn refuses<T: Layout>(value: &T) {
        let words = encoded(value);
        for at in 0..words.len() {
            for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
                let mut mutated = words.clone();
                mutated[at] = bad;
                assert!(decode::<T>(&mutated).is_err(), "word {at} as {bad}");
            }
        }
    }
    refuses(&rich_state());
    every_inbound().iter().for_each(refuses);
}

#[test]
fn a_table_takes_each_id_once_in_order() {
    let row = |id: u32| [f64::from(id), f64::from(id)];
    let table = |ids: [u32; 2]| -> Vec<f64> {
        std::iter::once(2.0)
            .chain(ids.into_iter().flat_map(row))
            .collect()
    };
    let read = |ids| decode::<BTreeMap<u32, u32>>(&table(ids));
    assert_eq!(read([1, 2]), Ok(BTreeMap::from([(1, 1), (2, 2)])));
    assert!(read([1, 1]).is_err() && read([2, 1]).is_err());
    assert!(decode::<BTreeSet<u32>>(&[2.0, 3.0, 3.0]).is_err());
}

#[test]
fn a_container_or_body_the_match_cannot_hold_is_refused() {
    let refusal = |change: fn(&mut Setup)| {
        let mut setup = sample_setup();
        setup.state.containers = rich_state().containers;
        change(&mut setup);
        reopened(&setup).err().map(|e| e.what)
    };
    fn case(setup: &mut Setup) -> &mut Container {
        setup.state.containers.get_mut(&ContainerId(0)).unwrap()
    }
    let trunk = |normal| ContainerKind::Trunk {
        at: [0.0, 0.0],
        normal,
    };
    assert_eq!(
        decode(&encoded(&trunk([0.0, -1.0]))),
        Ok(trunk([0.0, -1.0]))
    );
    assert!(decode::<ContainerKind>(&encoded(&trunk([0.6, 0.8]))).is_err());
    for (change, what) in [
        (
            (|_| ()) as fn(&mut Setup),
            "the containers and their body rows disagree",
        ),
        (|s| case(s).roll.weights[1] = -1.0, "negative tier weight"),
        (
            |s| case(s).roll.key = "a\"b".into(),
            "invalid container key",
        ),
        (
            |s| case(s).roll.key = String::new(),
            "invalid container key",
        ),
        (
            |s| {
                let hull = s.bodies.get_mut(&BodyId::Geometry(1)).unwrap();
                hull.vertices.pop();
            },
            "not a valid body shape",
        ),
    ] {
        assert_eq!(refusal(change), Some(what));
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
    setup.known = BTreeMap::from([(
        C,
        Known {
            surveyed: vec![3, 4],
            gates: BTreeMap::from([(GateId(0), door)]),
        },
    )]);
    let back = reopened(&setup).expect("arranged knowledge decodes");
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
fn arranged_knowledge_names_contestants_and_gates_of_the_map() {
    let refused = |who, gates: &[GateId]| {
        let mut setup = sample_setup();
        setup.state.actors.insert(B, actor(Presence::Active));
        let shut = DoorMemory {
            open: false,
            locked: false,
        };
        let known = Known {
            surveyed: vec![1],
            gates: gates.iter().map(|&gate| (gate, shut)).collect(),
        };
        setup.known.insert(who, known);
        reopened(&setup).is_err()
    };
    assert!(refused(B, &[]), "a gladiator knows nothing arranged");
    assert!(refused(C, &[GateId(7)]), "a gate the map lacks");
    assert!(!refused(C, &[]) && !refused(A, &[]));
}

#[test]
fn a_setup_whose_opening_exceeds_its_body_capacity_is_refused() {
    // The sample's actors and static bodies, with the rest of the opening made of `count` containers.
    let with_cases = |count: usize| {
        let mut setup = sample_setup();
        setup.state.containers.clear();
        setup.state.items.clear();
        setup.bodies.retain(|id, spec| {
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
            setup.bodies.insert(BodyId::Container(id), case);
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
    let room = DropTuning::ceiling(base.world.body_capacity) - active;
    assert!(reopened(&with_cases(room)).is_ok(), "at the ceiling");
    assert_eq!(
        reopened(&with_cases(room + 1)).err().map(|e| e.what),
        Some("the opening holds more moving bodies than the dynamic-body ceiling")
    );
    // A capacity beyond the hard guard is held to the guard.
    let wide = |count: usize| {
        let mut setup = with_cases(count);
        setup.world.body_capacity = 4 * super::super::solve::MAX_DYNAMIC;
        setup
    };
    let room = super::super::solve::MAX_DYNAMIC - active;
    assert!(reopened(&wide(room)).is_ok(), "at the guard");
    assert!(reopened(&wide(room + 1)).is_err(), "past the guard");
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
        .catalogue
        .insert("explosive-grenade".into(), grenade_def(4));
    assert_eq!(
        reopened(&bad_spawn).err().map(|e| e.what),
        Some("invalid throwable tuning")
    );

    // Opening validation permits oversized ground stacks (> stack_capacity).
    let mut ground_oversized = sample_setup();
    ground_oversized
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
    assert!(reopened(&ground_oversized).is_ok());

    let mut dash_cooldown_setup = sample_setup();
    dash_cooldown_setup.catalogue.insert(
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
    let decoded = reopened(&dash_cooldown_setup).unwrap();
    assert_eq!(decoded.catalogue.tool_cooldown(ToolKind::Dash), Some(75));

    for missing in ["dash", "grappling-hook"] {
        let mut bad_tool = sample_setup();
        bad_tool.catalogue.insert(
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
            reopened(&bad_tool).err().map(|e| e.what),
            Some("tool cooldown is required"),
            "{missing} without cooldown is refused"
        );
    }

    let mut mixed_tool = sample_setup();
    mixed_tool.catalogue.insert(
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
        reopened(&mixed_tool).err().map(|e| e.what),
        Some("tool cannot set both cooldown and throwable tuning")
    );

    // Opening validation still refuses carried Q-slot stacks exceeding stack_capacity.
    let mut carried_oversized = sample_setup();
    carried_oversized
        .catalogue
        .insert("explosive-grenade".into(), grenade_def(2));
    carried_oversized.content.items.dedicated_tool_slot = true;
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
        reopened(&carried_oversized).err().map(|e| e.what),
        Some("opening equipment has no matching item definition")
    );
}
