//! When a contestant bot spends the tool in its tool slot, and when it saves it (18, B-10).
//!
//! Each tool reads the planner's cues for the tick and presses Q through the ordinary input path, so the core applies
//! the tool's own targeting, cooldown, stack and charge rules. A tool with no decision here is never pressed.

use super::*;

/// What the planner decided this tick that tool choices read.
pub(super) struct Situation {
    pub pos: Point,
    /// This tick's planned movement, not normalised.
    pub heading: [f64; 2],
    /// The nearest visible enemy, where it is and how far.
    pub nearest: Option<(ActorId, Point, f64)>,
    pub threatened: bool,
    /// The bot stands still to select its starting kit.
    pub kit_start: bool,
}

/// Carried charge a bot keeps for extraction before spending on battery-powered tools.
const EXTRACTION_RESERVE: u32 = 1;
/// How far inside the pulse radius an enemy must stand when the bot decides, since both move before it resolves.
const PULSE_MARGIN: f64 = 4.0;
/// The farthest a bot throws a star, the same reach it fires a gun at.
const STAR_RANGE: f64 = 450.0;
/// The share of a blast radius the landing point must be within the enemy, since it moves during the fuse.
const BLAST_SHARE: f64 = 0.75;
/// A contestant's walking speed in units per second, to bound how far it closes on its own grenade.
const WALK_SPEED: f64 = 180.0;
/// Simulation ticks per second.
const TICK_RATE: f64 = 20.0;

const SUPPORTED_TOOLS: [ToolKind; 7] = [
    ToolKind::Dash,
    ToolKind::ShieldProjector,
    ToolKind::StunPulse,
    ToolKind::ExplosiveGrenade,
    ToolKind::Flashbang,
    ToolKind::ConcussionGrenade,
    ToolKind::ThrowingStar,
];

/// Whether a starred case could yield a tool the bot can use with its current inventory (18, B-10).
pub(super) fn any_supported_tool(items: &ItemRules, inventory: &Inventory) -> bool {
    items.dedicated_tool_slot
        && SUPPORTED_TOOLS.iter().any(|&kind| {
            items.catalogue.get(kind.definition_id()).is_some() && can_use_tool(inventory, kind)
        })
}

fn can_use_tool(inventory: &Inventory, kind: ToolKind) -> bool {
    SUPPORTED_TOOLS.contains(&kind)
        && (kind != ToolKind::ShieldProjector || has_spare_charge(inventory))
}

/// A bot takes a tool it can use into an empty tool slot and tops up a matching throwable stack (18, B-10).
pub(in crate::tick) fn wants_tool(
    items: &ItemRules,
    inventory: &Inventory,
    kind: ToolKind,
    count: u32,
    quality: u8,
) -> bool {
    if !items.dedicated_tool_slot || !can_use_tool(inventory, kind) {
        return false;
    }
    let throwable = items.catalogue.throwable(kind);
    if throwable.is_some() && count == 0 {
        return false;
    }
    match inventory.slots[inventory::TOOL_SLOT] {
        None => true,
        Some(held) => {
            held.equipment.quality == quality
                && throwable.is_some_and(|tuning| {
                    matches!(held.equipment.kind,
                        EquipmentKind::Tool { kind: held_kind, count: held_count }
                            if held_kind == kind && held_count < tuning.stack_capacity)
                })
        }
    }
}

/// Press Q for the carried tool when it earns its cost, and suppress the close-range cue otherwise.
pub(super) fn choose(
    ctx: &Context<'_>,
    id: ActorId,
    actor: &Actor,
    situation: &Situation,
    input: &mut Input,
) {
    let Some(item) = actor.inventory.slots[inventory::TOOL_SLOT] else {
        return;
    };
    let EquipmentKind::Tool { kind, count } = item.equipment.kind else {
        return;
    };
    // The planner's close-range Q is a kit cue. Pressed blindly it would cancel a grapple, spend charge on an empty
    // pulse or waste a throw.
    input.skill = false;
    let tick = ctx.view.tick;
    if situation.kit_start || active_status(actor, Status::Stun, tick) {
        return;
    }
    let ready = tick >= actor.deadlines.skill_ready_at;
    match kind {
        ToolKind::Dash if ready => dash(ctx, id, actor, situation, input),
        ToolKind::StunPulse => stun_pulse(ctx, actor, situation, input),
        // The grapple waits for an anchor choice; the shield projector is passive and has no Q.
        ToolKind::GrapplingHook | ToolKind::ShieldProjector | ToolKind::Dash => {}
        ToolKind::ExplosiveGrenade
        | ToolKind::Flashbang
        | ToolKind::ConcussionGrenade
        | ToolKind::ThrowingStar => {
            if ready
                && count > 0
                && let Some(tuning) = ctx.rules.items.catalogue.throwable(kind)
            {
                throw(ctx, id, kind, tuning, situation, input);
            }
        }
    }
}

/// Dash along a clear movement line to retreat when hurt, outrun the hazard wall or close mid-range distance.
fn dash(ctx: &Context<'_>, id: ActorId, actor: &Actor, situation: &Situation, input: &mut Input) {
    let Situation { pos, heading, .. } = *situation;
    let length = hypot(heading[0], heading[1]);
    if length <= 0.0 {
        return;
    }
    let reach = movement::DASH_SPEED * (f64::from(movement::DASH_DURATION) / TICK_RATE);
    let (x, y) = (heading[0] / length, heading[1] / length);
    let clear = ctx.swept_clear(
        Some(id),
        pos,
        [pos[0] + x * reach, pos[1] + y * reach],
        clearance(id),
    );
    let retreat =
        situation.threatened && actor.vitals.health.current < actor.vitals.health.max * 0.5;
    let rush_wall = pos[0] < ctx.wall() + 200.0 && x > 0.3;
    let close_in = situation.nearest.is_some_and(|(_, at, d)| {
        d > 140.0 && d < 350.0 && ((at[0] - pos[0]) * x + (at[1] - pos[1]) * y) > 0.7 * d
    });
    if clear && (retreat || rush_wall || close_in) {
        input.aim = Some(atan2(heading[1], heading[0]));
        input.attack = false;
        input.skill = true;
    }
}

/// Pulse when an enemy that is not already stunned stands inside the pulse, and the bot carries charge beyond what it
/// keeps for extraction.
fn stun_pulse(ctx: &Context<'_>, actor: &Actor, situation: &Situation, input: &mut Input) {
    let Some((enemy, _, d)) = situation.nearest else {
        return;
    };
    if !has_spare_charge(&actor.inventory)
        || d > items::STUN_PULSE_RADIUS - PULSE_MARGIN
        || active_status(&ctx.view.state.actors[&enemy], Status::Stun, ctx.view.tick)
    {
        return;
    }
    input.skill = true;
}

/// Whether the bot's batteries can spend a charge and keep one for extraction.
pub(in crate::tick) fn has_spare_charge(inventory: &Inventory) -> bool {
    let charge: u64 = inventory
        .slots
        .iter()
        .flatten()
        .map(|item| match item.equipment.kind {
            EquipmentKind::Cell { charge, .. } => u64::from(charge),
            _ => 0,
        })
        .sum();
    charge > u64::from(EXTRACTION_RESERVE)
}

/// Throw at the nearest visible enemy when the throw can reach it without harming the bot or another contestant.
fn throw(
    ctx: &Context<'_>,
    id: ActorId,
    kind: ToolKind,
    tuning: &ThrowableTuning,
    situation: &Situation,
    input: &mut Input,
) {
    let Some((enemy, at, d)) = situation.nearest else {
        return;
    };
    let pos = situation.pos;
    if !ctx.line(pos, at) {
        return;
    }
    let aim = atan2(at[1] - pos[1], at[0] - pos[0]);
    let worth = if kind == ToolKind::ThrowingStar {
        d <= (tuning.speed * f64::from(tuning.life)).min(STAR_RANGE)
            && !ally_in_line(ctx, id, enemy, pos, at)
    } else {
        grenade(ctx, id, enemy, at, aim, tuning, situation)
    };
    if worth {
        input.aim = Some(aim);
        input.skill = true;
    }
}

/// A grenade flies a fixed distance along the aim and bursts at its fuse. Throw it when the enemy is near that point,
/// nothing stops it short, and the burst misses the bot, which may keep walking toward it, and every other contestant.
/// A concussion grenade only displaces, so it is kept for a threat.
fn grenade(
    ctx: &Context<'_>,
    id: ActorId,
    enemy: ActorId,
    at: Point,
    aim: f64,
    tuning: &ThrowableTuning,
    situation: &Situation,
) -> bool {
    if tuning.damage <= 0.0 && tuning.stun_ticks == 0 && !situation.threatened {
        return false;
    }
    let pos = situation.pos;
    let reach = projectile::grenade_reach(tuning);
    let (x, y) = (cos(aim), sin(aim));
    let landing = [pos[0] + x * reach, pos[1] + y * reach];
    let radius = tuning.blast_radius;
    if distance(landing, at) > radius * BLAST_SHARE
        || ctx
            .view
            .shot_contact(pos, landing, projectile::GRENADE_RADIUS)
            .is_finite()
        || !ctx.line(landing, at)
    {
        return false;
    }
    let [hx, hy] = situation.heading;
    let length = hypot(hx, hy);
    let closing = if length > 0.0 {
        ((hx * x + hy * y) / length).max(0.0)
    } else {
        0.0
    };
    let advance = closing * WALK_SPEED * f64::from(tuning.life) / TICK_RATE;
    if reach - advance <= radius + ctx.radius(id) {
        return false;
    }
    !ctx.settings.roster.iter().any(|&(other, ..)| {
        other != id
            && other != enemy
            && other.kind == ActorKind::Contestant
            && ctx.view.state.actors[&other].presence == Presence::Active
            && ctx
                .point(other)
                .is_some_and(|p| distance(p, landing) <= radius + ctx.radius(other))
    })
}

#[cfg(test)]
mod tests {
    use super::super::tests::{contestant, hunter, place, plan, record};
    use super::*;
    use crate::physics::{BodyParams, KIND_PROP, SHAPE_CIRCLE};
    use crate::sight::{GateSet, SightIndex};
    use crate::tick::discovery::RememberedContainer;

    const BOT: Point = [300.0, 200.0];

    fn rules() -> Combat {
        let mut rules = Combat::default();
        rules.items.dedicated_tool_slot = true;
        let explosive = ThrowableTuning {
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
        for (kind, throwable) in [
            (ToolKind::ExplosiveGrenade, Some(explosive)),
            (ToolKind::ThrowingStar, Some(star)),
            (ToolKind::Dash, None),
            (ToolKind::StunPulse, None),
            (ToolKind::GrapplingHook, None),
            (ToolKind::ShieldProjector, None),
        ] {
            rules.items.catalogue.insert(
                kind.definition_id().into(),
                ItemDefinition {
                    tier: 1,
                    labels: vec!["tool".into()],
                    tuning: ItemTuning::Tool(throwable),
                },
            );
        }
        rules
    }

    fn carried(id: u32, kind: EquipmentKind) -> Option<CarriedItem> {
        Some(CarriedItem {
            id: ItemId(id),
            lineage: ItemId(id),
            equipment: Equipment { kind, quality: 1 },
        })
    }

    fn tool(kind: ToolKind, count: u32) -> EquipmentKind {
        EquipmentKind::Tool { kind, count }
    }

    /// A contestant at [`BOT`] holding `held` and a cell with `charge`, its exit at `exit`.
    fn bot(scenario: &mut Scenario, held: EquipmentKind, charge: u32, exit: Point) {
        scenario.state.exits.push(Extraction {
            position: exit,
            slots: 1,
        });
        let mut actor = record(true);
        actor.inventory.slots[0] = carried(
            101,
            EquipmentKind::Cell {
                charge,
                capacity: 3,
            },
        );
        actor.inventory.slots[inventory::TOOL_SLOT] = carried(100, held);
        place(scenario, contestant(0), BOT, actor);
    }

    /// A sight-blocking wall segment across the whole 1,400 × 400 planning map's grid.
    fn wall(scenario: &mut Scenario, segment: [f64; 4]) {
        let cells = 7 * 2;
        let mut grid = vec![0, 0, 7, 2];
        grid.extend(0..=cells);
        grid.extend(std::iter::repeat_n(0, cells as usize));
        scenario.sight(
            Arc::new(SightIndex::new(
                &segment,
                &grid,
                &[],
                &[0],
                &[0, 0, 0, 0, 0],
            )),
            Arc::new(GateSet::new(&[], &[0], &[], &[0, 0, 0, 0, 0])),
        );
    }

    /// The contestant's input with `held`, a gladiator at `enemy` and `extra` arranging the rest.
    fn decide(
        held: EquipmentKind,
        charge: u32,
        exit: Point,
        enemy: Point,
        extra: impl FnOnce(&mut Scenario),
    ) -> Input {
        let rival = contestant(1);
        plan(
            &rules(),
            &[
                (contestant(0), false, true),
                (hunter(0), false, true),
                (rival, false, true),
            ],
            false,
            700,
            |scenario| {
                bot(scenario, held, charge, exit);
                place(scenario, hunter(0), enemy, record(false));
                extra(scenario);
                if !scenario.state.actors.contains_key(&rival) {
                    let mut away = record(false);
                    away.presence = Presence::Eliminated;
                    place(scenario, rival, [1300.0, 380.0], away);
                }
            },
            |_| {},
        )
        .0[0]
    }

    #[test]
    fn a_grenade_is_thrown_to_burst_on_an_enemy_and_saved_when_it_would_hurt_the_wrong_body() {
        let grenade = tool(ToolKind::ExplosiveGrenade, 2);
        let west = [40.0, 200.0];
        let enemy = [500.0, 200.0];
        let use_it = decide(grenade, 1, west, enemy, |_| {});
        assert!(use_it.skill, "an enemy where the grenade bursts");
        assert_eq!(use_it.aim, Some(0.0));

        // Another contestant stands where it would burst.
        let crowded = decide(grenade, 1, west, enemy, |scenario| {
            place(scenario, contestant(1), [520.0, 260.0], record(false));
        });
        assert!(!crowded.skill, "a rival in the blast");

        // Walking toward its own burst, the bot would be inside it at the fuse.
        let closing = decide(grenade, 1, [1300.0, 200.0], enemy, |_| {});
        assert!(!closing.skill, "closing on its own grenade");

        // A wall behind the enemy would stop it short; the bot still sees the enemy.
        let blocked = decide(grenade, 1, west, [450.0, 200.0], |scenario| {
            wall(scenario, [480.0, 0.0, 480.0, 400.0]);
        });
        assert!(!blocked.skill, "a wall short of the landing point");
        assert!(
            decide(grenade, 1, west, [450.0, 200.0], |_| {}).skill,
            "the same enemy without the wall"
        );

        // Too close: the burst would land well past it.
        assert!(!decide(grenade, 1, west, [360.0, 200.0], |_| {}).skill);
        // An empty stack throws nothing.
        assert!(!decide(tool(ToolKind::ExplosiveGrenade, 0), 1, west, enemy, |_| {}).skill);
    }

    #[test]
    fn a_star_is_thrown_on_a_clear_line_and_saved_with_a_rival_in_it() {
        let star = tool(ToolKind::ThrowingStar, 3);
        let west = [40.0, 200.0];
        assert!(decide(star, 1, west, [600.0, 200.0], |_| {}).skill);
        let crossed = decide(star, 1, west, [600.0, 200.0], |scenario| {
            place(scenario, contestant(1), [450.0, 205.0], record(false));
        });
        assert!(!crossed.skill, "a rival in the throw's line");
        assert!(
            !decide(star, 1, west, [900.0, 200.0], |_| {}).skill,
            "out of range"
        );
    }

    #[test]
    fn a_stun_pulse_spends_only_spare_charge_on_an_enemy_inside_it() {
        let pulse = tool(ToolKind::StunPulse, 0);
        let west = [40.0, 200.0];
        let touching = [320.0, 200.0];
        assert!(decide(pulse, 2, west, touching, |_| {}).skill);
        assert!(
            !decide(pulse, 1, west, touching, |_| {}).skill,
            "its last charge is kept for extraction"
        );
        assert!(
            !decide(pulse, 3, west, [360.0, 200.0], |_| {}).skill,
            "an enemy outside the pulse"
        );
        let stunned = decide(pulse, 3, west, touching, |scenario| {
            scenario
                .state
                .actors
                .get_mut(&hunter(0))
                .unwrap()
                .statuses
                .insert(
                    Status::Stun,
                    Window {
                        active_from: 0,
                        expires_at: 10_000,
                    },
                );
        });
        assert!(!stunned.skill, "an enemy already stunned");
    }

    #[test]
    fn a_grapple_or_shield_is_never_pressed_blindly_at_close_range() {
        for held in [ToolKind::GrapplingHook, ToolKind::ShieldProjector] {
            let input = decide(tool(held, 0), 2, [40.0, 200.0], [340.0, 200.0], |_| {});
            assert!(!input.skill, "{held:?}");
        }
    }

    #[test]
    fn a_bot_takes_a_tool_it_can_use_into_an_empty_tool_slot() {
        // The exit lies west and the tool east, near enough to detour for.
        let heads_east = |ground: EquipmentKind, held: Option<EquipmentKind>, charge: u32| {
            plan(
                &rules(),
                &[(contestant(0), false, true)],
                false,
                700,
                |scenario| {
                    scenario.state.exits.push(Extraction {
                        position: [40.0, 200.0],
                        slots: 1,
                    });
                    let mut actor = record(true);
                    if charge > 0 {
                        actor.inventory.slots[0] = carried(
                            101,
                            EquipmentKind::Cell {
                                charge,
                                capacity: charge,
                            },
                        );
                    }
                    actor.inventory.slots[inventory::TOOL_SLOT] =
                        held.and_then(|kind| carried(100, kind));
                    place(scenario, contestant(0), [400.0, 200.0], actor);
                    scenario.state.items.insert(
                        ItemId(20),
                        GroundItem {
                            building: None,
                            loot: Loot::Equipment(Equipment {
                                kind: ground,
                                quality: 1,
                            }),
                            lineage: None,
                            unplaced_at: Some([550.0, 200.0]),
                            dropped_by: None,
                            pickup_ready_at: 0,
                        },
                    );
                },
                |_| {},
            )
            .0[0]
                .movement[0]
                > 0.0
        };
        let dash = tool(ToolKind::Dash, 0);
        let projector = tool(ToolKind::ShieldProjector, 0);
        let stars = |count| tool(ToolKind::ThrowingStar, count);
        assert!(heads_east(dash, None, 0), "a dash for an empty slot");
        assert!(
            heads_east(stars(2), Some(stars(3)), 0),
            "stars to top up a stack"
        );
        assert!(!heads_east(stars(2), Some(stars(5)), 0), "a full stack");
        assert!(!heads_east(dash, Some(stars(1)), 0), "never a swap");
        assert!(
            !heads_east(tool(ToolKind::GrapplingHook, 0), None, 2),
            "no grapple without an anchor choice"
        );
        assert!(!heads_east(projector, None, 0), "no battery");
        assert!(
            !heads_east(projector, None, 1),
            "only the extraction reserve"
        );
        assert!(heads_east(projector, None, 2), "spare charge");
        assert!(
            !heads_east(projector, Some(dash), 2),
            "does not replace a carried tool"
        );
    }

    #[test]
    fn a_grenade_is_saved_when_its_swept_radius_would_clip_a_corner_the_sight_ray_clears() {
        let grenade = tool(ToolKind::ExplosiveGrenade, 2);
        let west = [40.0, 200.0];
        let enemy = [500.0, 200.0];
        // A static box ending at y = 198 leaves y = 200 clear for a zero-width sight ray,
        // but a radius-4 grenade swept along y = 200 clips the bottom edge at y = 198.
        let clipped = decide(grenade, 1, west, enemy, |scenario| {
            scenario.static_box(1, [400.0, 100.0, 16.0, 98.0], false);
        });
        assert!(
            !clipped.skill,
            "radius-4 grenade clips corner that zero-width sight ray clears"
        );
    }

    #[test]
    fn a_bot_with_full_ordinary_slots_can_still_seek_and_take_a_tool() {
        let mut scenario = Scenario::default();
        scenario.bounds([0.0, 0.0], [1400.0, 400.0]);
        let empty_grid = [0, 0, 0, 0, 0];
        scenario.discovery(
            crate::discovery::DiscoveryMap::new(
                &[14.0, 4.0, 100.0, 1400.0, 400.0, 4000.0],
                &[1; 14 * 4],
                &[],
                &[],
                &[],
            ),
            SightIndex::new(&[], &empty_grid, &[], &[0], &empty_grid),
            GateSet::new(&[], &[0], &[], &empty_grid),
        );
        scenario.state.exits.push(Extraction {
            position: [40.0, 200.0],
            slots: 1,
        });
        let mut actor = record(true);
        for (slot, entry) in actor.inventory.slots.iter_mut().enumerate().take(4) {
            *entry = carried(
                10 + slot as u32,
                EquipmentKind::Cell {
                    charge: u32::from(slot == 0),
                    capacity: 1,
                },
            );
        }
        place(&mut scenario, contestant(0), [400.0, 200.0], actor);
        scenario.state.containers.insert(
            ContainerId(1),
            Container {
                kind: ContainerKind::StarredCase,
                opened: false,
                roll: ContainerRoll {
                    key: "case-1".into(),
                    weights: [1.0, 0.0, 0.0, 0.0, 0.0],
                    labels: vec!["tool".into()],
                },
            },
        );
        scenario.body(
            BodyId::Container(ContainerId(1)),
            BodySpec {
                params: BodyParams {
                    kind: KIND_PROP,
                    map_geometry: false,
                    pose: [550.0, 200.0, 0.0, 0.0, 0.0, 0.0],
                    material: [1.0, 0.0, 0.0],
                    damping: [None; 2],
                    groups: (0x0004 << 16) | 0x0007,
                },
                shape: SHAPE_CIRCLE,
                dimensions: [14.0, 0.0],
                vertices: Vec::new(),
                speed_limit: 0.0,
                tip_radius: 0.0,
            },
        );
        // The bot starts with only its extraction reserve. Both tools are in reach.
        for (id, kind) in [
            (20, ToolKind::GrapplingHook),
            (21, ToolKind::ShieldProjector),
        ] {
            scenario.state.items.insert(
                ItemId(id),
                GroundItem {
                    building: None,
                    loot: Loot::Equipment(Equipment {
                        kind: tool(kind, 0),
                        quality: 1,
                    }),
                    lineage: None,
                    unplaced_at: Some([405.0, 200.0]),
                    dropped_by: None,
                    pickup_ready_at: 0,
                },
            );
        }
        let mut game = scenario.start(1, 20);
        game.bots = Planner::new(
            Settings {
                roster: vec![(contestant(0), false, true, 0)],
                ..Settings::default()
            },
            0.0,
            None,
        );
        let rules = rules();
        let mut memory = Memory::default();
        memory.discovered.insert(0);
        memory.containers.insert(
            ContainerId(1),
            RememberedContainer {
                kind: ContainerKind::StarredCase,
                at: [550.0, 200.0],
                angle: 0.0,
            },
        );
        game.memory.insert(contestant(0), memory);
        let commands = collect(&mut game, &rules, 1, &[]);
        assert!(
            commands[0].input.movement[0] > 0.0,
            "bot with full ordinary slots and empty tool slot heads east toward starred case"
        );
        for command in commands {
            assert!(game.submit(command.tick, Inbound::Command(command)));
        }
        game.step(&rules).unwrap();
        assert!(
            game.state().actors[&contestant(0)].inventory.slots[inventory::TOOL_SLOT].is_none(),
            "automatic pickup leaves the grapple and saves the extraction charge"
        );
        let actor = game.state.actors.get_mut(&contestant(0)).unwrap();
        actor.inventory.slots[1] = carried(
            11,
            EquipmentKind::Cell {
                charge: 1,
                capacity: 1,
            },
        );
        for command in collect(&mut game, &rules, 2, &[]) {
            assert!(game.submit(command.tick, Inbound::Command(command)));
        }
        game.step(&rules).unwrap();
        let actor = &game.state().actors[&contestant(0)];
        assert_eq!(
            actor.inventory.slots[inventory::TOOL_SLOT].unwrap().id,
            ItemId(21),
            "automatic pickup equips the projector from two separately charged cells"
        );
        assert_eq!(
            actor.projector.unwrap().phase,
            crate::tick::projector::Phase::Charging
        );
    }

    #[test]
    fn repeatable_tick_witness_bot_picks_up_uses_and_saves_stun_pulse() {
        let mut scenario = Scenario::default();
        scenario.bounds([0.0, 0.0], [1400.0, 400.0]);
        scenario.state.exits.push(Extraction {
            position: [40.0, 200.0],
            slots: 1,
        });
        let mut actor = record(true);
        actor.inventory.slots[0] = carried(
            101,
            EquipmentKind::Cell {
                charge: 2,
                capacity: 3,
            },
        );
        place(&mut scenario, contestant(0), [300.0, 200.0], actor);
        place(&mut scenario, hunter(0), [310.0, 200.0], record(false));
        scenario.state.items.insert(
            ItemId(20),
            GroundItem {
                building: None,
                loot: Loot::Equipment(Equipment {
                    kind: tool(ToolKind::StunPulse, 0),
                    quality: 1,
                }),
                lineage: None,
                unplaced_at: Some([305.0, 200.0]),
                dropped_by: None,
                pickup_ready_at: 0,
            },
        );
        let mut game = scenario.start(1, 20);
        game.bots = Planner::new(
            Settings {
                roster: vec![(contestant(0), false, true, 0), (hunter(0), false, true, 1)],
                ..Settings::default()
            },
            0.0,
            None,
        );
        let rules = rules();

        // Tick 1: automatic pickup claims the stun pulse into TOOL_SLOT.
        let commands = collect(&mut game, &rules, 1, &[]);
        for command in commands {
            assert!(game.submit(command.tick, Inbound::Command(command)));
        }
        game.step(&rules).unwrap();
        assert!(matches!(
            game.state().actors[&contestant(0)].inventory.slots[inventory::TOOL_SLOT],
            Some(item) if matches!(
                item.equipment.kind,
                EquipmentKind::Tool {
                    kind: ToolKind::StunPulse,
                    ..
                }
            )
        ));

        // Tick 2: bot sees the gladiator in range with 2 charges, activates stun pulse (2 -> 1).
        let commands = collect(&mut game, &rules, 2, &[]);
        assert!(
            commands[0].input.skill,
            "bot activates picked-up stun pulse"
        );
        for command in commands {
            assert!(game.submit(command.tick, Inbound::Command(command)));
        }
        let step2 = game.step(&rules).unwrap();
        assert!(
            step2
                .changes
                .events
                .iter()
                .any(|e| matches!(e.fact, Fact::StunPulse { actor, .. } if actor == contestant(0)))
        );
        assert!(
            game.state().actors[&hunter(0)]
                .statuses
                .contains_key(&Status::Stun),
            "gladiator is stunned"
        );

        // Tick 3: with only 1 charge left (EXTRACTION_RESERVE), bot saves the stun pulse.
        let commands = collect(&mut game, &rules, 3, &[]);
        assert!(
            !commands[0].input.skill,
            "bot saves stun pulse when only extraction reserve remains"
        );
        for command in commands {
            assert!(game.submit(command.tick, Inbound::Command(command)));
        }
        game.step(&rules).unwrap();
        assert_eq!(
            game.state().actors[&contestant(0)].inventory.slots[0]
                .unwrap()
                .equipment
                .kind,
            EquipmentKind::Cell {
                charge: 1,
                capacity: 3,
            },
            "last cell charge is preserved"
        );
    }
}
