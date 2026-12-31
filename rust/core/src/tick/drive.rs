//! What moves an actor for one tick. The match's intake and the client's prediction ([`super::prediction`]) both ask
//! here, so a mechanic that moves the player has one rule (29.5 "Client prediction" has the recipe).

use super::inventory::TOOL_SLOT;
use super::motor::{MotorInput, motor};
use super::{Dash, DropSlot, Fling, Motor, MotorSurface, MotorTuning, Point, Tick, Window};
use crate::math::{cos, hypot, sin};

pub const DASH_DURATION: Tick = 4;
/// Standalone/test default for `Movement::prepare`; matches read Dash's cooldown from `ItemCatalogue`.
pub const DASH_COOLDOWN: Tick = 120;
pub const DASH_SPEED: f64 = 600.0;
const DASH_ACCEL: f64 = 48_000.0;
pub const FLING_DURATION: Tick = 12;
/// How much of the walking motor's grip is left on a contestant their own rope is pulling: enough to steer the swing,
/// too little to fight the rope.
const ROPED_GRIP: f64 = 0.25;
/// The cosine past which a walk goes against a fling: over 120 degrees from it. Eight-way keys are up to 22.5 degrees off
/// the way meant, so a turn across a fling can point a little back along it.
const AGAINST: f64 = -0.5;

impl Dash {
    pub(super) fn begin(tick: Tick, aim: f64) -> Self {
        Self {
            window: Window {
                active_from: tick,
                expires_at: tick.saturating_add(DASH_DURATION),
            },
            aim,
        }
    }

    /// Whether it carries the actor on `tick`. A stun stops it.
    pub(super) fn carries(self, tick: Tick, stunned: bool) -> bool {
        !stunned && self.window.contains(tick)
    }
}

impl Fling {
    pub(super) fn begin(tick: Tick, velocity: Point) -> Self {
        Self {
            window: Window {
                active_from: tick,
                expires_at: tick.saturating_add(FLING_DURATION),
            },
            velocity,
        }
    }

    /// Whether it carries the actor on `tick`. A stun stops it, and so does walking against it.
    pub(super) fn carries(self, tick: Tick, stunned: bool, axes: Point) -> bool {
        !stunned
            && self.window.contains(tick)
            && axes[0] * self.velocity[0] + axes[1] * self.velocity[1]
                >= AGAINST * hypot(axes[0], axes[1]) * hypot(self.velocity[0], self.velocity[1])
    }

    /// The walk with what is left of the momentum added. Walking along it goes no faster than either alone.
    fn over(self, tick: Tick, walk: Point) -> Point {
        let left =
            f64::from(self.window.expires_at.saturating_sub(tick)) / f64::from(FLING_DURATION);
        let carried = self.velocity.map(|v| v * left);
        let sum = [walk[0] + carried[0], walk[1] + carried[1]];
        let limit = hypot(walk[0], walk[1]).max(hypot(carried[0], carried[1]));
        let speed = hypot(sum[0], sum[1]);
        if speed <= limit {
            return sum;
        }
        sum.map(|v| v * limit / speed)
    }
}

/// What moves an actor besides their feet.
#[derive(Clone, Copy)]
pub(super) enum Carry {
    Dash(Dash),
    /// Their own grappling hook has an anchor.
    Rope,
    Fling(Fling),
}

/// Whether a drop takes the held tool, with this slot selected.
pub(super) fn drops_tool(drop: Option<DropSlot>, selected: u8) -> bool {
    let slot = match drop {
        Some(DropSlot::Slot(slot)) => slot,
        Some(DropSlot::Selected) => selected,
        None => return false,
    };
    usize::from(slot) == TOOL_SLOT
}

/// Whether a skill press reaches the held tool: not while stunned, nor while dropping it.
pub(super) fn uses_tool(pressed: bool, stunned: bool, dropping: bool) -> bool {
    pressed && !stunned && !dropping
}

/// The motor for one tick: a dash along its aim, else walking, loosened by a rope or added to a fling.
pub(super) fn drive<'a>(
    tick: Tick,
    tuning: &MotorTuning,
    surfaces: impl IntoIterator<Item = &'a MotorSurface>,
    webs: impl IntoIterator<Item = &'a super::SpiderWeb>,
    walk: MotorInput,
    carry: Option<Carry>,
) -> Motor {
    if let Some(Carry::Dash(dash)) = carry {
        return Motor {
            velocity: [cos(dash.aim) * DASH_SPEED, sin(dash.aim) * DASH_SPEED],
            acceleration: DASH_ACCEL,
        };
    }
    let mut walking = motor(tuning, surfaces, walk);
    // Count overlapping silk once. Forced movement keeps its own velocity.
    if carry.is_none()
        && walk.kind == super::ActorKind::Contestant
        && let Some(web) = webs.into_iter().find(|w| w.contains(walk.position))
    {
        for v in &mut walking.velocity {
            *v *= web.speed;
        }
    }
    match carry {
        Some(Carry::Rope) => Motor {
            acceleration: walking.acceleration * ROPED_GRIP,
            ..walking
        },
        Some(Carry::Fling(fling)) => Motor {
            velocity: fling.over(tick, walking.velocity),
            ..walking
        },
        _ => walking,
    }
}
