//! Explosive barrel fuse countdown, detonation, and blast chaining (#1739).

use super::combat::{Blast, ExplosiveBarrelRules, hit, resolve_blast};
use super::{Barrel, BodyId, DamageKind, Effects, Entity, Fact, Lifecycle, ResolveView};

/// Count down already-ignited barrels and detonate those whose fuse reaches zero.
/// Runs before projectile, hazard and melee resolution so countdowns and removals commit before
/// same-tick ignitions, while chain ignitions shorten still-living barrels cleanly.
pub(super) fn resolve_into<C, P>(
    view: &ResolveView<'_>,
    rules: Option<ExplosiveBarrelRules>,
    effects: &mut Effects<C, P>,
) {
    let Some(rules) = rules else {
        return;
    };
    if view.start.state.barrels.is_empty() {
        return;
    }
    // Pass 1: decrement surviving burning barrels before any detonations emit chain ignitions.
    for (&prop, &barrel) in &view.start.state.barrels {
        if let Some(remaining) = barrel.fuse
            && remaining > 1
        {
            effects.lifecycle.push(Lifecycle::UpdateBarrel {
                prop,
                barrel: Barrel {
                    fuse: Some(remaining - 1),
                    igniter: barrel.igniter,
                },
            });
        }
    }
    // Pass 2: detonate barrels whose fuse expires this tick.
    let sight = view.current();
    for (&prop, &barrel) in &view.start.state.barrels {
        let Some(remaining) = barrel.fuse else {
            continue;
        };
        if remaining > 1 {
            continue;
        }
        let Some(origin) = view.solved.position(BodyId::Prop(prop)) else {
            effects.lifecycle.push(Lifecycle::RemoveBarrel(prop));
            continue;
        };
        effects.facts.push(Fact::BarrelExploded {
            prop,
            at: origin.into(),
            radius: rules.blast_radius.round().max(0.0) as u32,
        });
        let source = barrel.igniter.map_or(Entity::Prop(prop), Entity::Actor);
        resolve_blast(
            view.start.state,
            &view.solved,
            &sight,
            effects,
            Blast {
                origin,
                radius: rules.blast_radius,
                inclusive: true,
                impulse: rules.impulse,
                actor_impulse_limit: rules.actor_impulse_limit,
            },
            |effects, actor, falloff| {
                let damage = rules.damage * falloff;
                if damage > 0.0 {
                    hit(effects, source, actor, &[(DamageKind::Direct, damage)]);
                }
            },
            |effects, other_prop| {
                if other_prop != prop && view.start.state.barrels.contains_key(&other_prop) {
                    effects.lifecycle.push(Lifecycle::IgniteBarrel {
                        prop: other_prop,
                        fuse: rules.chain_fuse_ticks,
                        igniter: barrel.igniter,
                    });
                }
            },
        );
        effects.lifecycle.push(Lifecycle::RemoveBarrel(prop));
    }
}
