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

/// Carried charge a bot keeps for extraction rather than spend on a stun pulse. An agent's placeholder.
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
    if carried_charge(actor) <= EXTRACTION_RESERVE
        || d > items::STUN_PULSE_RADIUS - PULSE_MARGIN
        || active_status(&ctx.view.state.actors[&enemy], Status::Stun, ctx.view.tick)
    {
        return;
    }
    input.skill = true;
}

/// Every charge the bot carries, across its cells.
fn carried_charge(actor: &Actor) -> u32 {
    actor
        .inventory
        .slots
        .iter()
        .flatten()
        .map(|item| match item.equipment.kind {
            EquipmentKind::Cell { charge, .. } => charge,
            _ => 0,
        })
        .sum()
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
        || !ctx.line(pos, landing)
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
    use crate::sight::{GateSet, SightIndex};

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
        let heads_east = |ground: EquipmentKind, held: Option<EquipmentKind>| {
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
        let stars = |count| tool(ToolKind::ThrowingStar, count);
        assert!(heads_east(dash, None), "a dash for an empty slot");
        assert!(
            heads_east(stars(2), Some(stars(3))),
            "stars to top up a stack"
        );
        assert!(!heads_east(stars(2), Some(stars(5))), "a full stack");
        assert!(!heads_east(dash, Some(stars(1))), "never a swap");
        assert!(
            !heads_east(tool(ToolKind::GrapplingHook, 0), None),
            "no grapple without an anchor choice"
        );
    }
}
