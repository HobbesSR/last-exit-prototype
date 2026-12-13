//! Resolve projectile travel against geometry and frozen actor paths (27.2 R6).

use crate::math::hypot;

use super::combat::{Blast, ExplosiveBarrelRules, extend, hit, resolve_blast};
use super::sweep::{first_actor_contact, first_barrel_contact};
use super::{
    ActorId, BodyId, DamageKind, Effects, Entity, Fact, ItemCatalogue, Lifecycle, Presence,
    Projectile, ProjectileId, ResolveView, SpawnKey, Status, ThrowableTuning, ToolKind, actor_word,
    contest_score,
};

const CONTACT_CONTEST: u64 = 0x7072_6f6a_6563_7469;
pub(super) const PROJECTILE_RADIUS: f64 = 2.0;
pub(super) const GRENADE_RADIUS: f64 = 4.0;
const GRENADE_DRAG: f64 = 0.90;

/// How far an unobstructed grenade travels from its thrower before it detonates: one sweep per tick of its life, each
/// slowed by [`GRENADE_DRAG`]. Bots read this to choose a throw (18, B-10).
pub(super) fn grenade_reach(tuning: &ThrowableTuning) -> f64 {
    let mut reach = 0.0;
    let mut step = tuning.speed;
    for _ in 0..tuning.life {
        reach += step;
        step *= GRENADE_DRAG;
    }
    reach
}

// Command shots use their actor and spread ordinal before stable ID allocation.
fn provisional_contest(actor: ActorId, ordinal: u32) -> u64 {
    contest_score(0, ordinal, CONTACT_CONTEST ^ 1, actor_word(actor))
}

fn persistent_contest(id: ProjectileId) -> u64 {
    contest_score(0, 0, CONTACT_CONTEST, u64::from(id.0))
}

fn sweep_grenade<C, P>(
    view: &ResolveView<'_>,
    catalogue: &ItemCatalogue,
    barrel_rules: Option<ExplosiveBarrelRules>,
    effects: &mut Effects<C, P>,
    mut projectile: Projectile,
    tool: ToolKind,
) -> Option<Projectile> {
    let tick = view.start.tick;
    if tick >= projectile.expires_at {
        return None;
    }
    if tick < projectile.active_from {
        return Some(projectile);
    }
    let from = projectile.position;
    let [vx, vy] = projectile.velocity;
    if vx != 0.0 || vy != 0.0 {
        let to = [from[0] + vx, from[1] + vy];
        let wall = view.start.throwable_contact(from, to, GRENADE_RADIUS);
        if wall.is_finite() {
            let t = wall.clamp(0.0, 1.0) * 0.99;
            projectile.position = [from[0] + vx * t, from[1] + vy * t];
            projectile.velocity = [0.0, 0.0];
        } else {
            projectile.position = to;
            projectile.velocity = [vx * GRENADE_DRAG, vy * GRENADE_DRAG];
        }
    }
    if tick.saturating_add(1) < projectile.expires_at {
        return Some(projectile);
    }
    let tuning = catalogue.throwable(tool)?;
    let origin = projectile.position;
    if let Entity::Actor(actor) = projectile.source {
        effects.facts.push(Fact::ThrowableDetonated {
            actor,
            tool,
            at: origin.into(),
        });
    }
    let sight = view.current();
    if tuning.stun_ticks > 0 {
        for (&target, record) in &view.start.state.actors {
            if record.presence == Presence::Active
                && let Some(at) = view.solved.position(BodyId::Actor(target))
                && hypot(at[0] - origin[0], at[1] - origin[1]) <= tuning.blast_radius
                && sight.line_clear(origin, at)
            {
                extend(effects, target, Status::Stun, tick, tuning.stun_ticks);
            }
        }
    }
    if tuning.damage > 0.0 || tuning.impulse > 0.0 {
        resolve_blast(
            view.start.state,
            &view.solved,
            &sight,
            effects,
            Blast {
                origin,
                radius: tuning.blast_radius,
                inclusive: true,
                impulse: tuning.impulse,
                actor_impulse_limit: tuning.actor_impulse_limit,
            },
            |effects, actor, _falloff| {
                if tuning.damage > 0.0 {
                    hit(
                        effects,
                        projectile.source,
                        actor,
                        &[(DamageKind::Direct, tuning.damage)],
                    );
                }
            },
            |effects, prop| {
                if tuning.damage > 0.0
                    && let Some(rules) = barrel_rules
                    && view.start.state.barrels.contains_key(&prop)
                {
                    let igniter = match projectile.source {
                        Entity::Actor(actor) => Some(actor),
                        _ => None,
                    };
                    effects.lifecycle.push(Lifecycle::IgniteBarrel {
                        prop,
                        fuse: rules.chain_fuse_ticks,
                        igniter,
                    });
                }
            },
        );
    }
    None
}

// None means the projectile was consumed or has completed its final sweep.
fn sweep<C, P>(
    view: &ResolveView<'_>,
    catalogue: &ItemCatalogue,
    barrel_rules: Option<ExplosiveBarrelRules>,
    effects: &mut Effects<C, P>,
    mut projectile: Projectile,
    contest: u64,
) -> Option<Projectile> {
    if let Some(tool) = projectile.tool
        && tool != ToolKind::ThrowingStar
    {
        return sweep_grenade(view, catalogue, barrel_rules, effects, projectile, tool);
    }
    let tick = view.start.tick;
    if tick >= projectile.expires_at {
        return None;
    }
    if tick < projectile.active_from {
        return Some(projectile);
    }
    let from = projectile.position;
    let to = [
        from[0] + projectile.velocity[0],
        from[1] + projectile.velocity[1],
    ];
    let wall = if projectile.tool == Some(ToolKind::ThrowingStar) {
        view.start.throwable_contact(from, to, PROJECTILE_RADIUS)
    } else {
        view.start.shot_contact(from, to, PROJECTILE_RADIUS)
    };
    let owner = match projectile.source {
        Entity::Actor(actor) => Some(actor),
        _ => None,
    };
    let actor_hit = first_actor_contact(view, owner, from, to, wall, contest);
    let barrel_ceiling = actor_hit.map_or(wall, |(_, toi)| toi);
    if let Some(rules) = barrel_rules
        && !view.start.state.barrels.is_empty()
        && let Some((prop, _)) =
            first_barrel_contact(view, from, to, barrel_ceiling, rules.radius)
    {
        effects.lifecycle.push(Lifecycle::IgniteBarrel {
            prop,
            fuse: rules.fuse_ticks,
            igniter: owner,
        });
        return None;
    }
    if let Some((target, _)) = actor_hit {
        hit(
            effects,
            projectile.source,
            target,
            &[
                (DamageKind::Direct, projectile.damage),
                (DamageKind::Bleed, projectile.bleed),
            ],
        );
        return None;
    }
    if wall.is_finite() || tick.saturating_add(1) >= projectile.expires_at {
        return None;
    }
    projectile.position = to;
    Some(projectile)
}

pub(super) fn resolve_into<C, P>(
    view: &ResolveView<'_>,
    catalogue: &ItemCatalogue,
    barrel_rules: Option<ExplosiveBarrelRules>,
    effects: &mut Effects<C, P>,
) {
    for (&id, &projectile) in &view.start.state.projectiles {
        match sweep(
            view,
            catalogue,
            barrel_rules,
            effects,
            projectile,
            persistent_contest(id),
        ) {
            Some(projectile) => effects
                .lifecycle
                .push(Lifecycle::UpdateProjectile { id, projectile }),
            None => effects.lifecycle.push(Lifecycle::RemoveProjectile(id)),
        }
    }
    for (&(actor, ordinal), &projectile) in view.launched_projectiles {
        if let Some(projectile) = sweep(
            view,
            catalogue,
            barrel_rules,
            effects,
            projectile,
            provisional_contest(actor, ordinal),
        ) {
            effects.new_projectiles.insert(
                SpawnKey {
                    source: Entity::Actor(actor),
                    ordinal: u64::from(ordinal),
                },
                projectile,
            );
        }
    }
}
