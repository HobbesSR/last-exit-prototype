use super::*;
use crate::physics::{DT, SUBSTEPS};
use crate::tick::gladiators::{DRAFT_COLUMNS, Frost, card};

/// A sound or fresh trail is worth following past a distant station while healthy.
pub(super) fn station(
    ctx: &Context<'_>,
    actor: &Actor,
    pos: Point,
    investigating: bool,
) -> Option<Point> {
    let hunter = actor.hunter.as_ref()?;
    let health = &actor.vitals.health;
    if hunter.banked == 0 && !health.short() {
        return None;
    }
    let short_detour = investigating && health.current * 2.0 > health.max && hunter.banked < 3;
    ctx.view
        .state
        .stations
        .values()
        .filter(|s| s.kind == StationKind::Transit && s.position[0] > ctx.wall() + 120.0)
        .filter(|s| !short_detour || distance(pos, s.position) < 600.0)
        .min_by(|a, b| distance(pos, a.position).total_cmp(&distance(pos, b.position)))
        .map(|s| s.position)
}

pub(super) fn draft(pilot: Kit, hunter: &super::super::gladiators::Hunter) -> Option<u32> {
    use card::*;
    if hunter.banked == 0 {
        return None;
    }
    // Complete a combination this pilot can use before learning an unrelated trick.
    let pairs = match pilot {
        Kit::Pyromaniac => [(PILOT_RING, WIDE_EXHAUST), (SECOND_PASS, BLOWDOWN)],
        Kit::Frost => [(INSULATED_TIPS, SNOWBALL), (COLD_RETURN, PACKING_SNOW)],
        Kit::Hook => [(CHOKE_SLEEVE, THROUGH_SHOT), (LONG_SPOOL, BRAKE_SHOES)],
        Kit::Brawler => [(SCISSOR_STEP, CROSS_STEP), (SHOCK_MOUNT, FLYWHEEL)],
        _ => return None,
    };
    let (column, _) = hunter.offer.iter().enumerate().min_by_key(|&(_, &id)| {
        let rank = hunter.cards.iter().filter(|&&old| old == id).count();
        let completes = rank == 0
            && pairs.iter().any(|&(a, b)| {
                id == a && hunter.cards.contains(&b) || id == b && hunter.cards.contains(&a)
            });
        (!completes, rank, !card::kit(id))
    })?;
    Some(1 + DRAFT_COLUMNS * hunter.cards.len() as u32 + column as u32)
}

/// Hunters know the static map. Ignore gates here so a wall probe beyond a
/// visible runner cannot disclose a door's live state on the other side.
pub(super) fn wall_between(ctx: &Context<'_>, a: Point, b: Point) -> bool {
    !reach_clear_with_gates(
        ctx.view.sight,
        ctx.view.sight_gates,
        (a[0], a[1]),
        (b[0], b[1]),
        |_| true,
    )
    .0
}

/// At glove range, a runner beside a wall can be punched diagonally into it.
/// Keep a straight launch when it already leads into cover or all lanes are open.
pub(super) fn slam_aim(ctx: &Context<'_>, at: Point, straight: f64, gap: f64, speed: f64) -> f64 {
    // Contact is tested after the motor advances. Leave room in the
    // punch arc for a lunge to carry us to one side of the runner.
    let travel = speed * DT * SUBSTEPS as f64;
    let offset = 0.62 * (1.0 - travel / gap.max(1.0)).max(0.0);
    let wall_ahead = |angle| {
        let end = [at[0] + 50.0 * cos(angle), at[1] + 50.0 * sin(angle)];
        wall_between(ctx, at, end)
    };
    [straight, straight - offset, straight + offset]
        .into_iter()
        .find(|&angle| wall_ahead(angle))
        .unwrap_or(straight)
}

/// Lead the line from consecutive sightings. Losing sight or switching targets
/// costs one tick of observation. Never cut an active reel to start a new one.
pub(super) fn tow_aim(
    ctx: &Context<'_>,
    id: ActorId,
    pos: Point,
    (enemy, at, range): (ActorId, Point, f64),
    previous: Option<LastSeen>,
) -> Option<f64> {
    let old = previous.filter(|p| p.actor == enemy && p.tick.saturating_add(1) == ctx.view.tick)?;
    if ctx.view.state.hooks.values().any(|hook| hook.owner == id) {
        return None;
    }
    let tuning = ctx.rules.movement.hook;
    let hunter = ctx.view.state.actors[&id].hunter.as_ref()?;
    let reach = tuning.range * hunter.spool_scale();
    let step = tuning.speed * DT * SUBSTEPS as f64;
    let predict = |ticks: f64| {
        [
            at[0] + (at[0] - old.at[0]) * ticks,
            at[1] + (at[1] - old.at[1]) * ticks,
        ]
    };
    // Re-estimate flight time once for a runner moving away or closing in.
    let aim = predict(distance(pos, predict(range / step)) / step);
    (distance(pos, aim) <= reach && ctx.line(pos, aim) && !wall_between(ctx, pos, aim))
        .then(|| atan2(aim[1] - pos[1], aim[0] - pos[0]))
}

/// The caller has already filtered for distance, sight and cover. React to the
/// authoritative trigger and charge, including when a human hands over mid-swing.
pub(super) fn combat(
    actor: &Actor,
    distance: Option<f64>,
    reach: f64,
    tick: Tick,
    marks: u8,
    spike_range: Option<f64>,
    input: &mut Input,
) {
    input.attack = false;
    input.skill = false;
    input.ultimate = false;
    let (Some(h), Some(d)) = (&actor.hunter, distance) else {
        return;
    };
    let ready = tick >= actor.deadlines.weapon_ready_at;
    let skill = tick >= actor.deadlines.skill_ready_at || tick < h.follow_until;
    let ultimate = tick >= h.ultimate_ready_at;
    match actor.kit {
        Some(Kit::Pyromaniac) if tick >= h.ultimate_until => {
            let vent = h.heat >= 75.0
                && !h.vented
                && h.trigger_down
                && (h.rank(card::BLOWDOWN) > 0.0 || !skill && h.rank(card::SECOND_PASS) > 0.0);
            input.attack = d < reach && tick >= h.locked_until && !vent;
            input.ultimate = ultimate && d < 350.0 && (d > reach || h.heat > 65.0);
            input.skill = skill && !input.ultimate && d > 100.0 && d < 450.0;
        }
        Some(Kit::Frost) => {
            input.attack = d <= reach;
            if let Some(range) = spike_range {
                // Keep the spike for a freeze while in spray range or waiting for the wave.
                input.ultimate = ultimate && skill && marks < 2 && d < 540.0;
                let waiting = input.attack || input.ultimate || tick < h.ultimate_until;
                input.skill = skill && d <= range && (marks == Frost::FULL || !waiting);
            } else {
                input.skill = skill && marks >= 2 && d <= reach;
                input.ultimate = ultimate && marks < 2 && d < 540.0;
            }
        }
        Some(Kit::Hook) => {
            // Spend a spare barrel at range, save the other for standoff.
            let range = if h.ammo == 2 { reach } else { reach * 0.55 };
            input.attack = d < range && ready && !h.trigger_down && h.ammo > 0;
            input.skill = skill && d > 80.0;
            input.ultimate = ultimate && d < 400.0 && !skill;
        }
        Some(Kit::Brawler) => {
            let lunging_range = d < 190.0 && (tick >= h.boost_until || d <= reach);
            input.ultimate = ultimate && lunging_range;
            let running = h.lunges > 0 || input.ultimate;
            input.attack = ready
                && if running {
                    lunging_range && !h.trigger_down
                } else {
                    d < reach + 40.0
                };
            // Walking loses ground to a sprint. Step until a lunge can connect.
            input.skill = skill && (!running || !lunging_range) && d > reach && d < 600.0;
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tick::gladiators::Hunter;

    #[test]
    fn drafts_prefer_kit_cards_and_use_current_offer_token() {
        let mut hunter = Hunter {
            banked: 2,
            cards: vec![4, 1],
            offer: vec![6, 2, 7],
            ..Hunter::default()
        };
        assert_eq!(draft(Kit::Pyromaniac, &hunter), Some(8));
        hunter.offer = vec![7, 4, 6];
        assert_eq!(draft(Kit::Pyromaniac, &hunter), Some(7));
        hunter.offer = vec![0, 3, 7];
        assert_eq!(draft(Kit::Pyromaniac, &hunter), Some(8)); // Pilot ring + Wide exhaust.
        assert_eq!(draft(Kit::Frost, &hunter), Some(7)); // Snowball + Insulated tips.
        hunter.offer = vec![6, 3];
        let token = draft(Kit::Pyromaniac, &hunter).unwrap();
        assert_eq!(hunter.choice(token), Some(card::WIDE_EXHAUST));
        assert_eq!(hunter.choice(9), None); // Reserved third column is empty.
        hunter.banked = 0;
        assert_eq!(draft(Kit::Pyromaniac, &hunter), None);
    }

    #[test]
    fn hook_pulses_and_frost_spends_two_marks() {
        let mut actor = super::super::tests::record(true);
        actor.hunter = Some(Hunter {
            ammo: 2,
            ..Hunter::default()
        });
        actor.kit = Some(Kit::Hook);
        let mut input = Input::default();
        combat(&actor, Some(100.0), 300.0, 10, 0, None, &mut input);
        assert!(input.attack);
        actor.hunter.as_mut().unwrap().trigger_down = true;
        combat(&actor, Some(100.0), 300.0, 11, 0, None, &mut input);
        assert!(!input.attack);
        actor.kit = Some(Kit::Frost);
        combat(&actor, Some(100.0), 420.0, 12, 1, None, &mut input);
        assert!(!input.skill);
        combat(&actor, Some(100.0), 420.0, 13, 2, None, &mut input);
        assert!(input.skill);
        combat(&actor, Some(100.0), 270.0, 14, 2, Some(760.0), &mut input);
        assert!(input.attack && !input.skill);
        combat(&actor, Some(100.0), 270.0, 15, 3, Some(760.0), &mut input);
        assert!(input.skill);
        combat(&actor, Some(700.0), 270.0, 16, 0, Some(760.0), &mut input);
        assert!(input.skill && !input.attack);
    }

    #[test]
    fn brawler_charges_in_reach_and_lunges_from_further_out() {
        let mut actor = super::super::tests::record(true);
        actor.kit = Some(Kit::Brawler);
        actor.hunter = Some(Hunter {
            ultimate_ready_at: 55,
            ..Hunter::default()
        });
        let mut input = Input::default();
        combat(&actor, Some(60.0), 83.0, 11, 0, None, &mut input);
        assert!(input.attack);
        combat(&actor, Some(180.0), 83.0, 12, 0, None, &mut input);
        assert!(input.skill && !input.attack);
        combat(&actor, Some(180.0), 83.0, 56, 0, None, &mut input);
        assert!(input.ultimate && input.attack && !input.skill);
        combat(&actor, Some(325.0), 83.0, 57, 0, None, &mut input);
        assert!(input.skill && !input.ultimate && !input.attack);
    }
    #[test]
    fn station_actions_are_still_and_prioritize_drafts() {
        use super::super::tests::{hunter, place, plan, record};
        let id = hunter(0);
        let decide = |banked, recovering, pursuing| {
            let (inputs, _) = plan(
                &Combat::default(),
                &[(id, false, false)],
                false,
                100,
                |scenario| {
                    let mut actor = record(true);
                    actor.kit = Some(Kit::Frost);
                    actor.vitals.health.current = 50.0;
                    actor.hunter = Some(Hunter {
                        banked,
                        offer: vec![6, 2, 7],
                        recover_until: recovering,
                        ..Hunter::default()
                    });
                    place(scenario, id, [200.0, 200.0], actor);
                    scenario.state.stations.insert(
                        StationId(0),
                        Station {
                            kind: StationKind::Transit,
                            position: [220.0, 200.0],
                        },
                    );
                },
                |game| {
                    if pursuing {
                        game.bots.actors.entry(id).or_default().last_seen = Some(LastSeen {
                            actor: ActorId {
                                kind: ActorKind::Contestant,
                                seat: 0,
                            },
                            at: [500.0, 200.0],
                            tick: 99,
                        });
                    }
                },
            );
            inputs[0]
        };
        let chase = decide(2, 0, true);
        assert_eq!(chase.draft, None);
        assert!(chase.movement[0] > 0.0);
        let draft = decide(2, 0, false);
        assert_eq!(draft.draft, Some(2));
        assert!(!draft.recover);
        assert_eq!(draft.movement, [0.0, 0.0]);
        let recover = decide(0, 0, false);
        assert!(recover.recover);
        assert_eq!(recover.movement, [0.0, 0.0]);
        let channel = decide(0, 150, false);
        assert!(!channel.recover && !channel.attack && !channel.skill && !channel.interact);
        assert_eq!(channel.movement, [0.0, 0.0]);
    }
}
