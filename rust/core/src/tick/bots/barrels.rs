//! Bot awareness for explosive barrels (18, B-14; #1847).
//!
//! When explosive barrel mechanics are active in a match:
//! - Armed contestant bots shoot an intact barrel when a visible enemy stands inside its blast
//!   radius and both the bot and other active contestants are clear of the blast.
//! - Contestant and gladiator bots steer away from visible ignited barrels whose fuse is counting
//!   down.

use std::f64::consts::PI;

use super::*;

/// Share of the barrel's blast radius an enemy must stand within to justify shooting the barrel,
/// leaving headroom for movement during the fuse and meaningful falloff damage.
const BARREL_BLAST_SHARE: f64 = 0.85;
/// Extra safety buffer beyond `blast_radius + actor_radius` when fleeing an ignited barrel.
const FLEE_MARGIN: f64 = 20.0;
/// Lookahead distances probed when steering away from an ignited barrel (longest clear step wins).
const FLEE_PROBES: [f64; 3] = [90.0, 45.0, 24.0];
/// Candidate angular offsets around the away direction.
const FLEE_OFFSETS: [f64; 10] = [0.0, -0.5, 0.5, -1.0, 1.0, -1.5, 1.5, -2.0, 2.0, PI];

/// Steer away from any visible ignited barrel whose blast radius contains the bot or intersects
/// its intended heading. Returns a scaled movement vector `[dx, dy]` when avoidance is needed.
pub(super) fn flee(
    ctx: &Context<'_>,
    id: ActorId,
    pos: Point,
    heading: [f64; 2],
) -> Option<[f64; 2]> {
    let rules = ctx.rules.rules.explosive_barrel?;
    if rules.blast_radius <= 0.0 || ctx.view.state.barrels.is_empty() {
        return None;
    }
    let actor_radius = ctx.radius(id);
    let danger_radius = rules.blast_radius + actor_radius + FLEE_MARGIN;
    let search_radius = danger_radius + FLEE_PROBES[0];

    let mut ignited = Vec::new();
    for (&prop, &barrel) in &ctx.view.state.barrels {
        if barrel.fuse.is_none() {
            continue;
        }
        let Some(bpos) = ctx.bodies.position(BodyId::Prop(prop)) else {
            continue;
        };
        let d = distance(pos, bpos);
        if d < search_radius && ctx.visible_point(pos, bpos) {
            ignited.push((bpos, d));
        }
    }
    if ignited.is_empty() {
        return None;
    }

    let heading_len = hypot(heading[0], heading[1]);
    let ahead = if heading_len > 0.0 {
        let reach = (FLEE_PROBES[0] / heading_len).min(1.0);
        [pos[0] + heading[0] * reach, pos[1] + heading[1] * reach]
    } else {
        pos
    };
    let in_danger = ignited.iter().any(|&(bpos, d)| {
        d < danger_radius || distance(bpos, closest(bpos, pos, ahead)) < danger_radius
    });
    if !in_danger {
        return None;
    }

    // Repulsive direction away from all nearby visible ignited barrels, weighted toward the closest.
    let mut away_x = 0.0;
    let mut away_y = 0.0;
    for &(bpos, d) in &ignited {
        let weight = 1.0 / d.max(1.0);
        if d > 1e-6 {
            away_x += (pos[0] - bpos[0]) / d * weight;
            away_y += (pos[1] - bpos[1]) / d * weight;
        } else {
            away_x += weight;
        }
    }
    let away = if hypot(away_x, away_y) > 1e-6 {
        atan2(away_y, away_x)
    } else {
        0.0
    };

    let heading_norm = heading_len.max(1.0);
    for probe in FLEE_PROBES {
        let mut best = f64::NEG_INFINITY;
        let mut motion = None;
        for offset in FLEE_OFFSETS {
            let (x, y) = (cos(away + offset), sin(away + offset));
            let at = [pos[0] + x * probe, pos[1] + y * probe];
            if !occupy(ctx, at, actor_radius, false)
                || !reach_clear_with_gates(
                    ctx.view.sight,
                    ctx.view.sight_gates,
                    (pos[0], pos[1]),
                    (at[0], at[1]),
                    |i| ctx.gate_open(i),
                )
                .0
            {
                continue;
            }
            let min_clearance = ignited
                .iter()
                .map(|&(bpos, _)| distance(at, bpos))
                .fold(f64::INFINITY, f64::min);
            let route_align = if heading_len > 0.0 {
                (x * heading[0] + y * heading[1]) / heading_norm * 15.0
            } else {
                0.0
            };
            let wall_penalty = if at[0] < ctx.wall() + 100.0 {
                1000.0
            } else {
                0.0
            };
            let score = min_clearance + route_align - wall_penalty;
            if score > best {
                best = score;
                motion = Some([x * 9.0, y * 9.0]);
            }
        }
        if motion.is_some() {
            return motion;
        }
    }
    None
}

/// Choose an intact explosive barrel to shoot when a visible enemy stands inside its blast radius
/// and both the shooter and other active contestants are clear of the blast.
pub(super) fn target_barrel(
    ctx: &Context<'_>,
    id: ActorId,
    actor: &Actor,
    pos: Point,
    slot: u8,
    nearest: Option<(ActorId, Point, f64)>,
) -> Option<Point> {
    if id.kind != ActorKind::Contestant {
        return None;
    }
    let rules = ctx.rules.rules.explosive_barrel?;
    if rules.blast_radius <= 0.0 || ctx.view.state.barrels.is_empty() {
        return None;
    }
    let (enemy, enemy_pos, _) = nearest?;
    let has_loaded_firearm = actor
        .inventory
        .slots
        .get(slot as usize)
        .copied()
        .flatten()
        .is_some_and(|item| {
            matches!(
                item.equipment.kind,
                EquipmentKind::Firearm { rounds, .. } if rounds > 0
            )
        });
    if !has_loaded_firearm {
        return None;
    }

    let range = attack_range(ctx, actor, slot);
    let self_clearance = rules.blast_radius + ctx.radius(id);
    let effective_blast = rules.blast_radius * BARREL_BLAST_SHARE;

    let mut best: Option<(f64, Point)> = None;
    for (&prop, &barrel) in &ctx.view.state.barrels {
        if barrel.fuse.is_some() {
            continue;
        }
        let Some(bpos) = ctx.bodies.position(BodyId::Prop(prop)) else {
            continue;
        };
        let enemy_dist = distance(bpos, enemy_pos);
        if enemy_dist > effective_blast || !ctx.line(bpos, enemy_pos) {
            continue;
        }
        let self_dist = distance(pos, bpos);
        if self_dist >= range || self_dist <= self_clearance || !ctx.visible_point(pos, bpos) {
            continue;
        }
        if ally_in_line(ctx, id, enemy, pos, bpos)
            || contestant_in_blast(ctx, id, enemy, bpos, rules.blast_radius)
        {
            continue;
        }
        if best.is_none_or(|(best_dist, _)| enemy_dist < best_dist) {
            best = Some((enemy_dist, bpos));
        }
    }
    best.map(|(_, bpos)| bpos)
}

#[cfg(test)]
mod tests {
    use super::super::tests::{contestant, hunter, place, plan, record};
    use super::*;
    use crate::physics::{BodyParams, KIND_PROP, PROP_GROUP, QUERY_SOLID_PROP, SHAPE_CIRCLE};
    use crate::sight::{GateSet, SightIndex};

    const BOT: Point = [200.0, 200.0];

    fn barrel_rules() -> Combat {
        let mut rules = Combat::default();
        rules.rules.explosive_barrel = Some(ExplosiveBarrelRules {
            radius: 14.0,
            fuse_ticks: 18,
            chain_fuse_ticks: 6,
            blast_radius: 160.0,
            damage: 75.0,
            impulse: 400.0,
            actor_impulse_limit: 600.0,
        });
        rules
    }

    fn armed_contestant() -> Actor {
        let mut actor = record(true);
        actor.inventory.slots[0] = Some(CarriedItem {
            id: ItemId(10),
            lineage: ItemId(10),
            equipment: Equipment {
                kind: EquipmentKind::Firearm {
                    kind: WeaponKind::Rifle,
                    rounds: 12,
                },
                quality: 1,
            },
        });
        actor.inventory.selected = 0;
        actor
    }

    fn add_barrel(scenario: &mut Scenario, prop_id: u32, at: Point, fuse: Option<u32>) {
        scenario.body_specs.insert(
            BodyId::Prop(prop_id),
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
            },
        );
        scenario.state.barrels.insert(
            prop_id,
            Barrel {
                fuse,
                igniter: None,
            },
        );
    }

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

    #[test]
    fn contestant_shoots_intact_barrel_when_enemy_is_in_blast_and_self_is_clear() {
        let barrel_at = [420.0, 260.0];
        let rules = barrel_rules();
        let (inputs, _) = plan(
            &rules,
            &[(contestant(0), false, true), (hunter(0), false, true)],
            false,
            700,
            |scenario| {
                place(scenario, contestant(0), BOT, armed_contestant());
                place(scenario, hunter(0), [450.0, 200.0], record(false));
                // Barrel at [420, 260]: ~228 units from bot (> 160 + 12), ~67 units from hunter (< 160 * 0.85).
                add_barrel(scenario, 1, barrel_at, None);
            },
            |_| {},
        );
        let input = inputs[0];
        assert!(input.attack, "bot should fire at the intact barrel");
        let aim = input.aim.expect("aim set");
        let expected = atan2(barrel_at[1] - BOT[1], barrel_at[0] - BOT[0]);
        assert!(
            (aim - expected).abs() < 1e-6,
            "bot should aim at the barrel ({expected}), got {aim}"
        );
    }

    #[test]
    fn contestant_skips_barrel_when_self_or_rival_contestant_is_inside_blast() {
        let rules = barrel_rules();

        // Case 1: bot itself is inside the barrel's blast radius.
        let (inputs, _) = plan(
            &rules,
            &[(contestant(0), false, true), (hunter(0), false, true)],
            false,
            700,
            |scenario| {
                place(scenario, contestant(0), BOT, armed_contestant());
                place(scenario, hunter(0), [360.0, 200.0], record(false));
                add_barrel(scenario, 1, [300.0, 250.0], None); // ~112 units from bot (< 172)
            },
            |_| {},
        );
        let aim = inputs[0].aim.expect("aim set");
        let hunter_aim = atan2(0.0, 360.0 - BOT[0]);
        assert!(
            (aim - hunter_aim).abs() < 1e-6,
            "bot should aim at the hunter instead of blowing itself up"
        );

        // Case 2: another active contestant is inside the barrel's blast radius.
        let (inputs, _) = plan(
            &rules,
            &[
                (contestant(0), false, true),
                (hunter(0), false, true),
                (contestant(1), false, true),
            ],
            false,
            700,
            |scenario| {
                place(scenario, contestant(0), BOT, armed_contestant());
                place(scenario, hunter(0), [460.0, 200.0], record(false));
                place(scenario, contestant(1), [470.0, 260.0], record(false));
                add_barrel(scenario, 1, [420.0, 260.0], None); // 50 units from contestant(1) (< 172)
            },
            |_| {},
        );
        let aim = inputs[0].aim.expect("aim set");
        let hunter_aim = atan2(0.0, 460.0 - BOT[0]);
        assert!(
            (aim - hunter_aim).abs() < 1e-6,
            "bot should skip barrel when another contestant is inside blast radius"
        );
    }

    #[test]
    fn contestant_skips_barrel_when_wall_blocks_blast_to_enemy() {
        let rules = barrel_rules();
        let (inputs, _) = plan(
            &rules,
            &[(contestant(0), false, true), (hunter(0), false, true)],
            false,
            700,
            |scenario| {
                place(scenario, contestant(0), BOT, armed_contestant());
                place(scenario, hunter(0), [450.0, 140.0], record(false));
                add_barrel(scenario, 1, [450.0, 240.0], None);
                // Horizontal sight-blocking wall between y=140 and y=240 around x=400..500.
                wall(scenario, [400.0, 190.0, 500.0, 190.0]);
            },
            |_| {},
        );
        let aim = inputs[0].aim.expect("aim set");
        let hunter_aim = atan2(140.0 - BOT[1], 450.0 - BOT[0]);
        assert!(
            (aim - hunter_aim).abs() < 1e-6,
            "bot should not shoot a barrel separated from the enemy by a wall"
        );
    }

    #[test]
    fn bots_flee_away_from_ignited_barrel() {
        let rules = barrel_rules();

        // Contestant next to an ignited barrel moves away from it.
        let (inputs, _) = plan(
            &rules,
            &[(contestant(0), false, true)],
            false,
            700,
            |scenario| {
                place(scenario, contestant(0), [300.0, 200.0], armed_contestant());
                scenario.state.exits.push(Extraction {
                    position: [600.0, 200.0],
                    slots: 1,
                });
                add_barrel(scenario, 1, [350.0, 200.0], Some(10));
            },
            |_| {},
        );
        assert!(
            inputs[0].movement[0] < -0.5,
            "contestant should move away (-x) from ignited barrel to its east, got {:?}",
            inputs[0].movement
        );

        // Gladiator next to an ignited barrel also moves away from it.
        let (inputs, _) = plan(
            &rules,
            &[(hunter(0), false, true), (contestant(0), false, true)],
            false,
            700,
            |scenario| {
                place(scenario, hunter(0), [300.0, 200.0], record(true));
                place(scenario, contestant(0), [420.0, 200.0], record(false));
                add_barrel(scenario, 1, [350.0, 200.0], Some(10));
            },
            |_| {},
        );
        assert!(
            inputs[0].movement[0] < -0.5,
            "gladiator should move away (-x) from ignited barrel to its east, got {:?}",
            inputs[0].movement
        );
    }

    #[test]
    fn intact_barrel_does_not_trigger_flee() {
        let rules = barrel_rules();
        let (inputs, _) = plan(
            &rules,
            &[(contestant(0), false, true)],
            false,
            700,
            |scenario| {
                place(scenario, contestant(0), [300.0, 200.0], armed_contestant());
                scenario.state.exits.push(Extraction {
                    position: [600.0, 200.0],
                    slots: 1,
                });
                add_barrel(scenario, 1, [350.0, 200.0], None);
            },
            |_| {},
        );
        assert!(
            inputs[0].movement[0] > 0.5,
            "intact barrel should not cause the bot to flee away from its exit, got {:?}",
            inputs[0].movement
        );
    }

    #[test]
    fn wounded_contestant_with_medkit_flees_ignited_barrel_instead_of_channelling() {
        let mut rules = barrel_rules();
        rules.items.switches.kit_channel = true;
        let (inputs, _) = plan(
            &rules,
            &[(contestant(0), false, true)],
            false,
            700,
            |scenario| {
                let mut actor = armed_contestant();
                actor.vitals.health.current = 40.0;
                actor.inventory.slots[1] = Some(CarriedItem {
                    id: ItemId(11),
                    lineage: ItemId(11),
                    equipment: Equipment {
                        kind: EquipmentKind::Stack {
                            kind: Utility::Medkit,
                            count: 1,
                        },
                        quality: 1,
                    },
                });
                place(scenario, contestant(0), [300.0, 200.0], actor);
                scenario.state.exits.push(Extraction {
                    position: [600.0, 200.0],
                    slots: 1,
                });
                add_barrel(scenario, 1, [350.0, 200.0], Some(10));
            },
            |_| {},
        );
        assert!(
            inputs[0].movement[0] < -0.5,
            "wounded contestant with ready medkit should flee (-x) from lit barrel, got {:?}",
            inputs[0].movement
        );
        assert_eq!(
            inputs[0].utility_slot, None,
            "bot should not start a channelled medkit beside a lit barrel"
        );
    }

    #[test]
    fn fleeing_ignited_barrel_suppresses_untargeted_interact_beside_charger_or_exit() {
        let rules = barrel_rules();
        let (inputs, _) = plan(
            &rules,
            &[(contestant(0), false, true)],
            false,
            700,
            |scenario| {
                let mut actor = armed_contestant();
                actor.inventory.slots[1] = Some(CarriedItem {
                    id: ItemId(12),
                    lineage: ItemId(12),
                    equipment: Equipment {
                        kind: EquipmentKind::Cell {
                            charge: 1,
                            capacity: 3,
                        },
                        quality: 1,
                    },
                });
                place(scenario, contestant(0), [300.0, 200.0], actor);
                scenario.state.exits.push(Extraction {
                    position: [280.0, 200.0],
                    slots: 1,
                });
                add_barrel(scenario, 1, [350.0, 200.0], Some(10));
            },
            |_| {},
        );
        assert!(
            inputs[0].movement[0] < -0.5,
            "contestant should flee (-x) from lit barrel beside exit, got {:?}",
            inputs[0].movement
        );
        assert!(
            !inputs[0].interact,
            "fleeing a lit barrel should not send untargeted interact beside an exit"
        );
        assert_eq!(inputs[0].target, None);
    }
}
