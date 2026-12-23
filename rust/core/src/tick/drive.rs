//! What moves an actor for one tick. The match's intake and the client's prediction ([`super::prediction`]) both ask
//! here, so a mechanic that moves the player has one rule (29.5 "Client prediction" has the recipe).

use super::inventory::TOOL_SLOT;
use super::motor::{MotorInput, motor};
use super::{Dash, DropSlot, Motor, MotorSurface, MotorTuning, Tick, Window};
use crate::math::{cos, sin};

pub const DASH_DURATION: Tick = 4;
/// Standalone/test default for `Movement::prepare`; matches read Dash's cooldown from `ItemCatalogue`.
pub const DASH_COOLDOWN: Tick = 120;
pub const DASH_SPEED: f64 = 600.0;
const DASH_ACCEL: f64 = 48_000.0;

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

/// The motor for one tick: a dash along its aim, else walking.
pub(super) fn drive<'a>(
    tuning: &MotorTuning,
    surfaces: impl IntoIterator<Item = &'a MotorSurface>,
    walk: MotorInput,
    dash: Option<Dash>,
) -> Motor {
    match dash {
        Some(dash) => Motor {
            velocity: [cos(dash.aim) * DASH_SPEED, sin(dash.aim) * DASH_SPEED],
            acceleration: DASH_ACCEL,
        },
        None => motor(tuning, surfaces, walk),
    }
}
