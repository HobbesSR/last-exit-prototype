//! Resolve projectile travel against shot-blocking geometry and frozen actor paths (27.2 R6).

use crate::math::hypot;

use super::combat::{extend, hit};
use super::sweep::first_actor_contact;
use super::{
    ActorId, BodyId, DamageKind, Effects, Entity, Fact, ItemCatalogue, Lifecycle, Presence,
    Projectile, ProjectileId, ResolveView, SpawnKey, Status, ToolKind, actor_word, contest_score,
};

const CONTACT_CONTEST: u64 = 0x7072_6f6a_6563_7469;
const PROJECTILE_RADIUS: f64 = 2.0;
const GRENADE_RADIUS: f64 = 4.0;
const GRENADE_DRAG: f64 = 0.90;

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
        let wall = view.start.shot_contact(from, to, GRENADE_RADIUS);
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
        for body in view.solved.bodies() {
            let at = view.solved.position(body).expect("solved body");
            let range = hypot(at[0] - origin[0], at[1] - origin[1]);
            if range > tuning.blast_radius || !sight.line_clear(origin, at) {
                continue;
            }
            if let BodyId::Actor(target) = body {
                if !view.start.state.active(target) {
                    continue;
                }
                if tuning.damage > 0.0 {
                    hit(
                        effects,
                        projectile.source,
                        target,
                        &[(DamageKind::Direct, tuning.damage)],
                    );
                }
            }
            if tuning.impulse > 0.0 {
                let mut magnitude = tuning.impulse * (1.0 - range / tuning.blast_radius);
                if matches!(body, BodyId::Actor(_)) {
                    magnitude = magnitude.min(tuning.actor_impulse_limit);
                }
                if magnitude > 0.0 {
                    let [dx, dy] = if range == 0.0 {
                        [1.0, 0.0]
                    } else {
                        [(at[0] - origin[0]) / range, (at[1] - origin[1]) / range]
                    };
                    effects
                        .impulses
                        .push((body, [dx * magnitude, dy * magnitude]));
                }
            }
        }
    }
    None
}

// None means the projectile was consumed or has completed its final sweep.
fn sweep<C, P>(
    view: &ResolveView<'_>,
    catalogue: &ItemCatalogue,
    effects: &mut Effects<C, P>,
    mut projectile: Projectile,
    contest: u64,
) -> Option<Projectile> {
    if let Some(tool) = projectile.tool
        && tool != ToolKind::ThrowingStar
    {
        return sweep_grenade(view, catalogue, effects, projectile, tool);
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
    let wall = view.start.shot_contact(from, to, PROJECTILE_RADIUS);
    let owner = match projectile.source {
        Entity::Actor(actor) => Some(actor),
        _ => None,
    };
    if let Some((target, _)) = first_actor_contact(view, owner, from, to, wall, contest) {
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
    effects: &mut Effects<C, P>,
) {
    for (&id, &projectile) in &view.start.state.projectiles {
        match sweep(view, catalogue, effects, projectile, persistent_contest(id)) {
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
