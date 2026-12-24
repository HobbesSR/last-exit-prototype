//! Current-state hook flight and bounded tether policy (27.2 R5–R6).

use crate::layout::Layout;
use crate::math::{cos, hypot, sin};
use crate::physics::{DT, SUBSTEPS};

use super::solve::TetherEnd;
use super::sweep::first_actor_contact;
use super::{
    ActorSizes, BodyId, Hook, HookPhase, HookRelease, IntakeView, Point, ResolveView, Tether, Tick,
    actor_word,
};

const TICK_SECONDS: f64 = DT * SUBSTEPS as f64;
const CONTACT_CONTEST: u64 = 0x686f_6f6b_0000_0000;

// Independent stand-ins for the first contestant tool playtest.
pub(super) const GRAPPLE: HookTuning = HookTuning {
    range: 480.0,
    speed: 1_800.0,
    max_force: 14_000.0,
    stiffness: 180.0,
    damping: 20.0,
    pull_speed: 540.0,
    duration: 50,
    // Standalone/test fallback for `Movement::prepare`; matches read GrapplingHook's cooldown from `ItemCatalogue`.
    cooldown: 100,
    standoff: 60.0,
    target_distance: 22.0,
    break_distance: 540.0,
};
/// The tension at which the hook lets go. A free pull strains to about 5,500, and a bump on the way passes; only being
/// held in place reaches this.
const GRAPPLE_RELEASE_TENSION: f64 = 12_000.0;
/// The wait after a hook that caught nothing.
pub(super) const MISS_COOLDOWN: Tick = 4;
const ANCHOR_TOLERANCE: f64 = 1.0;

#[derive(Clone, Copy, Debug, Layout)]
pub struct HookTuning {
    pub range: f64,
    pub speed: f64,
    pub max_force: f64,
    pub stiffness: f64,
    pub damping: f64,
    pub pull_speed: f64,
    #[layout(name = "durationTicks")]
    pub duration: u32,
    #[layout(name = "cooldownTicks")]
    pub cooldown: u32,
    pub standoff: f64,
    pub target_distance: f64,
    pub break_distance: f64,
}

impl Default for HookTuning {
    fn default() -> Self {
        Self {
            range: 500.0,
            speed: 900.0,
            max_force: 6_000.0,
            stiffness: 120.0,
            damping: 30.0,
            pull_speed: 240.0,
            duration: 60,
            cooldown: 140,
            standoff: 55.0,
            target_distance: 35.0,
            break_distance: 550.0,
        }
    }
}

/// What a contestant's hook leaves its owner with when it goes.
pub(super) enum Parting {
    /// The rope had them, so they keep their momentum.
    Fling,
    /// It caught nothing, so the next shot comes sooner.
    Rearm,
}

/// Nothing for a gladiator's hook, nor when the holder, the tool or the place is no longer theirs.
pub(super) fn parting(hook: Hook, reason: HookRelease) -> Option<Parting> {
    if matches!(reason, HookRelease::EndpointGone | HookRelease::Relocated) {
        return None;
    }
    match hook.phase {
        HookPhase::Anchored { .. } => Some(Parting::Fling),
        HookPhase::GrappleFlying { .. } => Some(Parting::Rearm),
        _ => None,
    }
}

fn separation(a: Point, b: Point) -> f64 {
    hypot(a[0] - b[0], a[1] - b[1])
}

pub(super) fn prepare(
    tuning: &HookTuning,
    view: &IntakeView<'_>,
    mut hook: Hook,
) -> Result<Option<(Hook, Tether)>, HookRelease> {
    if view.start.tick >= hook.expires_at {
        return Err(HookRelease::Expired);
    }
    let a = BodyId::Actor(hook.owner);
    let from = view.bodies.position(a).ok_or(HookRelease::EndpointGone)?;
    if let HookPhase::Anchored {
        point,
        length,
        item,
    } = hook.phase
    {
        let distance = separation(from, point);
        if distance <= tuning.standoff {
            return Err(HookRelease::Standoff);
        }
        let direction = [
            (point[0] - from[0]) / distance,
            (point[1] - from[1]) / distance,
        ];
        let probe = [
            point[0] + direction[0] * ANCHOR_TOLERANCE,
            point[1] + direction[1] * ANCHOR_TOLERANCE,
        ];
        let hit = view.start.grapple_contact(from, probe) * (distance + ANCHOR_TOLERANCE);
        if !hit.is_finite() || hit < distance - ANCHOR_TOLERANCE {
            return Err(HookRelease::Obstructed);
        }
        let length = (length - tuning.pull_speed * TICK_SECONDS).max(tuning.target_distance);
        hook.phase = HookPhase::Anchored {
            point,
            length,
            item,
        };
        return Ok(Some((
            hook,
            Tether {
                a,
                b: TetherEnd::Anchor {
                    point,
                    break_force: GRAPPLE_RELEASE_TENSION,
                },
                length,
                stiffness: tuning.stiffness,
                damping: tuning.damping,
                max_force: tuning.max_force,
                break_distance: tuning.break_distance,
            },
        )));
    }
    let HookPhase::Pulling { target, length } = hook.phase else {
        return Ok(None);
    };
    let b = BodyId::Actor(target);
    let to = view
        .bodies
        .position(b)
        .filter(|_| view.start.state.active(target))
        .ok_or(HookRelease::EndpointGone)?;
    let distance = separation(from, to);
    if distance <= tuning.standoff {
        return Err(HookRelease::Standoff);
    }
    if distance > tuning.break_distance {
        return Err(HookRelease::Separation);
    }
    if view.start.solid_contact(from, to).is_finite() {
        return Err(HookRelease::Obstructed);
    }
    let length = (length - tuning.pull_speed * TICK_SECONDS).max(tuning.target_distance);
    hook.phase = HookPhase::Pulling { target, length };
    Ok(Some((
        hook,
        Tether {
            a,
            b: TetherEnd::Body(b),
            length,
            stiffness: tuning.stiffness,
            damping: tuning.damping,
            max_force: tuning.max_force,
            break_distance: tuning.break_distance,
        },
    )))
}

pub(super) fn sweep(
    tuning: &HookTuning,
    view: &ResolveView<'_>,
    sizes: &ActorSizes,
    mut hook: Hook,
) -> Result<Hook, HookRelease> {
    if let HookPhase::GrappleFlying {
        position,
        aim,
        travelled,
        item,
    } = hook.phase
    {
        let step = (tuning.speed * TICK_SECONDS).min(tuning.range - travelled);
        if step <= 0.0 {
            return Err(HookRelease::Range);
        }
        let delta = [cos(aim) * step, sin(aim) * step];
        let end = [position[0] + delta[0], position[1] + delta[1]];
        let hit = view.start.grapple_contact(position, end);
        if hit.is_finite() {
            let point = [position[0] + delta[0] * hit, position[1] + delta[1] * hit];
            let from = view
                .solved
                .position(BodyId::Actor(hook.owner))
                .ok_or(HookRelease::EndpointGone)?;
            let length = separation(from, point);
            if length > tuning.range {
                return Err(HookRelease::Range);
            }
            if length <= tuning.standoff {
                return Err(HookRelease::Standoff);
            }
            hook.phase = HookPhase::Anchored {
                point,
                length,
                item,
            };
        } else if travelled + step >= tuning.range {
            return Err(HookRelease::Range);
        } else if view.start.tick + 1 >= hook.expires_at {
            return Err(HookRelease::Expired);
        } else {
            hook.phase = HookPhase::GrappleFlying {
                position: end,
                aim,
                travelled: travelled + step,
                item,
            };
        }
        return Ok(hook);
    }
    let HookPhase::Flying {
        position,
        direction,
        travelled,
    } = hook.phase
    else {
        unreachable!("sweep requires a flying hook");
    };
    let step = (tuning.speed * TICK_SECONDS).min(tuning.range - travelled);
    if step <= 0.0 {
        return Err(HookRelease::Range);
    }
    let end = [
        position[0] + direction[0] * step,
        position[1] + direction[1] * step,
    ];
    let wall = view.start.solid_contact(position, end);
    let contest = CONTACT_CONTEST ^ actor_word(hook.owner);
    if let Some((target, _)) =
        first_actor_contact(view, sizes, Some(hook.owner), position, end, wall, contest)
    {
        if target.kind == hook.owner.kind {
            return Err(HookRelease::FriendlyContact);
        }
        let from = view
            .solved
            .position(BodyId::Actor(hook.owner))
            .ok_or(HookRelease::EndpointGone)?;
        let to = view
            .solved
            .position(BodyId::Actor(target))
            .ok_or(HookRelease::EndpointGone)?;
        let length = separation(from, to);
        if length > tuning.range {
            return Err(HookRelease::Range);
        }
        if view.start.solid_contact(from, to).is_finite() {
            return Err(HookRelease::Obstructed);
        }
        hook.phase = HookPhase::Pulling { target, length };
    } else if wall.is_finite() {
        return Err(HookRelease::Obstructed);
    } else if travelled + step >= tuning.range {
        return Err(HookRelease::Range);
    } else if view.start.tick + 1 >= hook.expires_at {
        return Err(HookRelease::Expired);
    } else {
        hook.phase = HookPhase::Flying {
            position: end,
            direction,
            travelled: travelled + step,
        };
    }
    Ok(hook)
}
