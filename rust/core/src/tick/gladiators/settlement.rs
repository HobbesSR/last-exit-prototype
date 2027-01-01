//! Consequences of a landed attack. No resolve writes a hunter, or sees another
//! attack's marks, chamber, shield or launch in the same tick.
use super::super::combat::{hit, opponents};
use super::*;
use crate::math::hypot;

#[derive(Clone, Copy)]
pub enum KitEffect {
    Chill {
        target: ActorId,
        caster: ActorId,
        marks: u8,
        expires_at: Tick,
        freeze_ticks: Tick,
    },
    Shatter {
        caster: ActorId,
        target: ActorId,
        marks: u8,
    },
    WaveHit {
        caster: ActorId,
        target: ActorId,
    },
    Punch {
        caster: ActorId,
        target: ActorId,
        charge: f64,
        force: f64,
    },
    Slam(ActorId),
    Flywheel(ActorId),
    Release {
        owner: ActorId,
        reason: HookRelease,
        reset: Tick,
    },
    ShieldDelay {
        actor: ActorId,
        until: Tick,
    },
}

impl Roster {
    pub(crate) fn resolve(
        &self,
        view: &ResolveView<'_>,
        effects: &mut Effects<InteractionClaim, DropRequest>,
    ) {
        let tick = view.start.tick;
        self.impacts(view, effects);
        for fact in &effects.facts {
            match *fact {
                Fact::HookReleased { owner, reason } if owner.kind == ActorKind::Gladiator => {
                    effects.kits.push(KitEffect::Release {
                        owner,
                        reason,
                        reset: self.tuning.winch.reset,
                    });
                }
                Fact::Hit { target, .. }
                    if view.start.state.actors[&target].kit == Some(Kit::Frost) =>
                {
                    effects.kits.push(KitEffect::ShieldDelay {
                        actor: target,
                        until: tick.saturating_add(self.tuning.ice.shield_delay),
                    });
                }
                _ => {}
            }
        }
        for (&id, actor) in &view.start.state.actors {
            if actor.kit != Some(Kit::Frost) || actor.presence != Presence::Active {
                continue;
            }
            if let Some(hunter) = &actor.hunter
                && tick >= hunter.shield_at
                && !effects
                    .facts
                    .iter()
                    .any(|fact| matches!(fact, Fact::Hit { target, .. } if *target == id))
            {
                let cap = self.tuning.ice.shield + 6.0 * hunter.rank(card::PACKING_SNOW);
                let gap = cap.min(actor.vitals.shield.max) - actor.vitals.shield.current;
                if gap > 0.0 {
                    effects.vitals.push((id, VitalEffect::Shield(gap.min(2.0))));
                }
            }
        }
    }

    fn impacts(
        &self,
        view: &ResolveView<'_>,
        effects: &mut Effects<InteractionClaim, DropRequest>,
    ) {
        let rules = self.tuning.impact;
        let tick = view.start.tick;
        let state = view.start.state;
        for (&id, &speed) in view.solved.wall_impacts() {
            let target = &state.actors[&id];
            let mut scale = 1.0;
            if let (Some(h), Some(kit)) = (&target.hunter, target.kit) {
                scale = self.profile(kit).impact_scale / (1.0 + h.rank(card::CRASH_CAGE) * 0.15);
                if kit == Kit::Brawler {
                    scale /= 1.0 + h.rank(card::SHOCK_MOUNT) * 0.35;
                }
            }
            let launch = target.launched_by.filter(|by| by.expires_at > tick);
            let cap = launch
                .and(self.tuning.punch.impact_cap)
                .unwrap_or(rules.maximum_damage);
            let damage = ((speed - rules.safe_speed) * rules.damage_per_speed)
                .min(rules.maximum_damage.min(cap))
                * scale;
            let source = launch.map_or(Entity::Match, |by| Entity::Actor(by.source));
            hit(effects, source, id, &[(DamageKind::Direct, damage)]);
            effects.kits.push(KitEffect::Slam(id));

            let Some(by) = launch else { continue };
            let Some(h) = state
                .actors
                .get(&by.source)
                .and_then(|owner| owner.hunter.as_ref())
            else {
                continue;
            };
            if h.rank(card::SHOCK_MOUNT) > 0.0 && state.active(by.source) {
                effects.vitals.push((by.source, VitalEffect::Shield(18.0)));
            }
            if h.rank(card::FLYWHEEL) > 0.0 && state.active(by.source) {
                effects.kits.push(KitEffect::Flywheel(by.source));
            }
            if h.rank(card::TRANSFER_PLATE) > 0.0
                && let Some(at) = view.solved.position(BodyId::Actor(id))
            {
                for other in opponents(view, by.source) {
                    if other == id || Some(other) == by.other_target {
                        continue;
                    }
                    let Some(to) = view.solved.position(BodyId::Actor(other)) else {
                        continue;
                    };
                    if hypot(to[0] - at[0], to[1] - at[1]) < self.tuning.punch.shock_radius
                        && view.current().line_clear(at, to)
                    {
                        hit(
                            effects,
                            source,
                            other,
                            &[(DamageKind::Direct, damage * 0.65)],
                        );
                    }
                }
            }
        }
    }

    pub(crate) fn decay(&self, state: &mut State, tick: Tick) {
        for actor in state.actors.values_mut() {
            actor
                .frost
                .retain_mut(|f| f.decay(tick, self.tuning.ice.decay));
            if actor
                .launched_by
                .is_some_and(|launch| tick >= launch.expires_at)
            {
                actor.launched_by = None;
            }
        }
    }
}

pub(crate) fn apply_effects(state: &mut State, tick: Tick, effects: Vec<KitEffect>) {
    // Spend tick-start marks before applying any new frost from this tick.
    for effect in &effects {
        if let KitEffect::Shatter {
            caster,
            target,
            marks,
        } = *effect
            && marks > 0
        {
            state
                .actors
                .get_mut(&target)
                .expect("shatter target")
                .frost
                .retain(|f| f.source != caster);
        }
    }
    let mut launches = BTreeMap::<ActorId, (f64, ActorId)>::new();
    for effect in effects {
        match effect {
            KitEffect::Chill {
                target,
                caster,
                marks,
                expires_at,
                freeze_ticks,
            } => {
                state.actors.get_mut(&target).expect("chilled actor").chill(
                    caster,
                    marks,
                    expires_at,
                    tick,
                    freeze_ticks,
                );
            }
            KitEffect::Shatter { caster, marks, .. } => {
                let actor = state.actors.get_mut(&caster).expect("ice hunter");
                let h = actor.hunter.as_ref().expect("shatter");
                if h.rank(card::COLD_RETURN) > 0.0 {
                    actor.deadlines.weapon_ready_at = tick.saturating_add(1);
                }
                if marks == Frost::FULL && h.rank(card::SNAP_THAW) > 0.0 {
                    actor.deadlines.skill_ready_at =
                        actor.deadlines.skill_ready_at.min(tick.saturating_add(20));
                }
            }
            KitEffect::WaveHit { caster, target } => {
                let actor = state.actors.get_mut(&caster).expect("ice hunter");
                actor
                    .hunter
                    .as_mut()
                    .expect("cold front")
                    .wave_hits
                    .push(target);
            }
            KitEffect::Punch {
                caster,
                target,
                charge,
                force,
            } => {
                let entry = launches.entry(target).or_insert((force, caster));
                if force > entry.0 || (force == entry.0 && caster < entry.1) {
                    *entry = (force, caster);
                }
                let actor = state.actors.get_mut(&caster).expect("brawler");
                let h = actor.hunter.as_mut().expect("piston gloves");
                if h.lunge_until > tick {
                    h.lunge_until = 0;
                    h.attack_at = tick;
                }
                if h.boost_refund && tick < h.boost_until.saturating_add(7) {
                    actor.deadlines.skill_ready_at = actor
                        .deadlines
                        .skill_ready_at
                        .saturating_sub(h.skill_total / 4);
                    if charge >= 0.65 && h.rank(card::CROSS_STEP) > 0.0 {
                        // The extra half-step expires without erasing the underlying cooldown.
                        h.follow_until = tick.saturating_add(10);
                    }
                    h.boost_refund = false;
                }
                if charge < 0.65 && h.rank(card::RETURN_SPRING) > 0.0 {
                    h.primed = true;
                }
            }
            KitEffect::Slam(id) => {
                let actor = state.actors.get_mut(&id).expect("impact");
                actor.launched_by = None;
                actor.slam_at = tick;
            }
            KitEffect::Flywheel(id) => {
                let actor = state.actors.get_mut(&id).expect("brawler");
                let h = actor.hunter.as_mut().expect("piston gloves");
                if tick >= h.ultimate_until {
                    actor.deadlines.weapon_ready_at = tick.saturating_add(1);
                } else if !h.flywheel_used {
                    h.lunges = (h.lunges + 1).min(3);
                    h.flywheel_used = true;
                }
            }
            KitEffect::ShieldDelay { actor, until } => {
                if let Some(h) = &mut state.actors.get_mut(&actor).expect("shield owner").hunter {
                    h.shield_at = until;
                }
            }
            KitEffect::Release {
                owner,
                reason,
                reset,
            } => {
                let Some(actor) = state.actors.get_mut(&owner) else {
                    continue;
                };
                let Some(h) = &mut actor.hunter else { continue };
                h.next_chamber = true;
                let complete = reason == HookRelease::Standoff;
                let winched = complete && tick < h.ultimate_until;
                let ready = complete && h.rank(card::BREECH_CAM) > 0.0;
                if ready {
                    actor.deadlines.weapon_ready_at = tick.saturating_add(1);
                }
                if winched {
                    actor.deadlines.skill_ready_at = actor
                        .deadlines
                        .skill_ready_at
                        .min(tick.saturating_add(reset));
                }
                let feed = reason == HookRelease::Cancelled && h.rank(card::FEED_PAWL) > 0.0;
                if winched || ready || feed {
                    h.ammo = (h.ammo + u8::from(winched) + u8::from(ready || feed)).min(2);
                    if h.ammo == 2 {
                        h.reload_at = 0;
                        h.reload_until = 0;
                    }
                }
            }
        }
    }
    for (&target, &(force, source)) in &launches {
        // One punch per caster this tick, with at most two targets. Pair them now:
        // the first slam clears its launch before a later slam can check it.
        let other_target = launches.iter().find_map(|(&other, &(_, caster))| {
            (caster == source && other != target).then_some(other)
        });
        // The impulse lands on T+1. Cap reduced grip even if Transfer Plate
        // stacks beyond the speed limit. A slam restores traction immediately.
        let flight = ((force / 120.0).round() as Tick).clamp(1, 8);
        let actor = state.actors.get_mut(&target).expect("launch target");
        actor.launched_by = Some(PunchLaunch {
            source,
            expires_at: tick.saturating_add(1 + flight),
            other_target,
        });
    }
}
