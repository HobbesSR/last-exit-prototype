//! Swept contact against the frozen actors' solved paths (27.2 A6, R6).
use crate::physics::SUBSTEPS;

use super::{ActorId, ActorSizes, BodyId, Path, Point, ResolveView, actor_word, contest_score};

/// `impact` (`swept.ts`): the first relative disk intersection of a moving point and a moving
/// actor, including an initial overlap.
fn impact(a: [f64; 2], b: [f64; 2], start: [f64; 2], end: [f64; 2], radius: f64) -> Option<f64> {
    let x = a[0] - start[0];
    let y = a[1] - start[1];
    let dx = b[0] - a[0] - (end[0] - start[0]);
    let dy = b[1] - a[1] - (end[1] - start[1]);
    let c = x * x + y * y - radius * radius;
    if c <= 0.0 {
        return Some(0.0);
    }
    let aa = dx * dx + dy * dy;
    let bb = 2.0 * (x * dx + y * dy);
    let d = bb * bb - 4.0 * aa * c;
    // `!aa`: zero or NaN.
    if aa == 0.0 || aa.is_nan() || d < 0.0 {
        return None;
    }
    let t = (-bb - d.sqrt()) / (2.0 * aa);
    if (0.0..=1.0).contains(&t) {
        Some(t)
    } else {
        None
    }
}

fn path_contact(from: Point, to: Point, path: &Path, radius: f64) -> Option<f64> {
    let sample = |fraction: f64| {
        [
            from[0] + (to[0] - from[0]) * fraction,
            from[1] + (to[1] - from[1]) * fraction,
        ]
    };
    for k in 0..SUBSTEPS {
        let a = sample(k as f64 / SUBSTEPS as f64);
        let b = sample((k + 1) as f64 / SUBSTEPS as f64);
        if let Some(t) = impact(a, b, path[k], path[k + 1], radius) {
            return Some((k as f64 + t) / SUBSTEPS as f64);
        }
    }
    None
}

/// Return the first actor hit before geometry, contacting each at its role's hit radius (`sizes`); policy such as
/// friendly fire belongs to the caller.
pub(super) fn first_actor_contact(
    view: &ResolveView<'_>,
    sizes: &ActorSizes,
    owner: Option<ActorId>,
    from: Point,
    to: Point,
    geometry_toi: f64,
    contest_key: u64,
) -> Option<(ActorId, f64)> {
    let mut first: Option<(ActorId, f64, u64)> = None;
    for &id in view.start.state.actors.keys() {
        if Some(id) == owner || !view.start.state.active(id) {
            continue;
        }
        let Some(path) = view.solved.path(BodyId::Actor(id)) else {
            continue;
        };
        let Some(toi) = path_contact(from, to, &path, sizes.actor(id).hit) else {
            continue;
        };
        // Rapier/Parry's `cast_disk` (`geometry_toi`) can land 1-2 ULPs above `path_contact`'s
        // analytic TOI at an equal-time contact (for instance
        // `combat_tests::geometry_beats_a_later_actor_while_an_equal_time_tie_goes_to_geometry`,
        // where a projectile radius 2 hits wall x=50 and actor x=63 radius 15 at x=48); keep the
        // 1e-12 margin so geometry wins equal-time ties per 27.2 R6.
        if toi + 1e-12 >= geometry_toi {
            continue;
        }
        let score = contest_score(
            view.start.seed,
            view.start.tick,
            contest_key,
            actor_word(id),
        );
        if first.is_none_or(|(best_id, best_toi, best_score)| {
            toi < best_toi || (toi == best_toi && (score, id) < (best_score, best_id))
        }) {
            first = Some((id, toi, score));
        }
    }
    first.map(|(id, toi, _)| (id, toi))
}

/// Return the first explosive barrel hit strictly before `ceiling_toi` (geometry or actor contact).
pub(super) fn first_barrel_contact(
    view: &ResolveView<'_>,
    from: Point,
    to: Point,
    ceiling_toi: f64,
    barrel_radius: f64,
) -> Option<(u32, f64)> {
    let mut first: Option<(u32, f64)> = None;
    for &prop in view.start.state.barrels.keys() {
        let Some(path) = view.solved.path(BodyId::Prop(prop)) else {
            continue;
        };
        let Some(toi) = path_contact(from, to, &path, barrel_radius) else {
            continue;
        };
        if toi + 1e-12 >= ceiling_toi {
            continue;
        }
        if first.is_none_or(|(best_prop, best_toi)| {
            toi < best_toi || (toi == best_toi && prop < best_prop)
        }) {
            first = Some((prop, toi));
        }
    }
    first
}

#[cfg(test)]
mod tests {
    use super::super::ActorKind;
    use super::*;

    #[test]
    fn contact_time_spans_substeps() {
        let path = [[50.0, 0.0]; SUBSTEPS + 1];
        let toi = path_contact([0.0, 0.0], [100.0, 0.0], &path, 15.0).unwrap();
        assert!((toi - 0.35).abs() < 1e-12);
        assert!(path_contact([0.0, 20.0], [100.0, 20.0], &path, 15.0).is_none());
    }

    #[test]
    fn an_actor_moving_into_the_shot_is_met_earlier_than_a_still_one() {
        // The shot flies 45 along y 0; a contestant (radius 15) starting at 70 walks back 7 per substep.
        let still = [[70.0, 0.0]; SUBSTEPS + 1];
        let mut walking = [[0.0; 2]; SUBSTEPS + 1];
        for (k, at) in walking.iter_mut().enumerate() {
            *at = [70.0 - 7.0 * k as f64, 0.0];
        }
        let reach = |path| path_contact([20.0, 0.0], [65.0, 0.0], &path, 15.0).unwrap();
        // Still: contact at x 55, 35 of 45 along. Walking: the gap closes by the actor's own motion too.
        assert!((reach(still) - 35.0 / 45.0).abs() < 1e-12);
        assert!(reach(walking) < reach(still) - 0.05);
    }

    #[test]
    fn a_shot_hurts_inside_the_old_hit_envelope_and_not_outside_it() {
        // Wider than the movement bodies (about 11 and 16): the contestant's 15 and the gladiator's 26.
        let path = [[50.0, 0.0]; SUBSTEPS + 1];
        let sizes = ActorSizes::default();
        for (kind, inside, outside) in [
            (ActorKind::Contestant, 14.0, 16.0),
            (ActorKind::Gladiator, 25.0, 27.0),
        ] {
            let reach = |offset: f64| {
                path_contact([0.0, offset], [100.0, offset], &path, sizes.of(kind).hit)
            };
            assert!(reach(inside).is_some(), "{kind:?}: {inside}");
            assert!(reach(outside).is_none(), "{kind:?}: {outside}");
        }
    }
}
