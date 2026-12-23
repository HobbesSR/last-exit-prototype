//! How big each role is, as a match's content states it (52, #1982).
//!
//! A content set states each role's sizes (`shared/config/body.ts`); the setup carries the three the tick
//! reads beyond the physics body (`BodySpec`): the radius movement and combat treat the role as occupying, the radius
//! a shot contacts, and the room a planned route keeps from geometry.

use super::{ActorId, ActorKind};
use crate::layout::Layout;

/// One role's sizes, in world units.
#[derive(Clone, Copy, Debug, Layout, PartialEq)]
#[layout(check = RoleSizes::refused)]
pub struct RoleSizes {
    /// The combat radius. Route joins use the physical body if this exceeds clearance.
    pub hurt: f64,
    /// The radius a shot or hook contacts.
    pub hit: f64,
    /// The room a route keeps from geometry.
    pub clearance: f64,
}

impl RoleSizes {
    /// What a setup may not state.
    fn refused(&self) -> Option<&'static str> {
        (self.hurt <= 0.0 || self.hit <= 0.0 || self.clearance <= 0.0)
            .then_some("role sizes must be positive")
    }
}

/// Both roles' sizes.
#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct ActorSizes {
    pub contestant: RoleSizes,
    pub gladiator: RoleSizes,
}

impl Default for ActorSizes {
    /// The content-21 sizes for a core built without a setup. A match always overwrites them from the
    /// setup (`MatchWorld::sizes`), which TypeScript resolves from its content.
    fn default() -> Self {
        Self {
            contestant: RoleSizes {
                hurt: 12.0,
                hit: 15.0,
                clearance: 14.0,
            },
            gladiator: RoleSizes {
                hurt: 23.0,
                hit: 26.0,
                clearance: 25.0,
            },
        }
    }
}

impl ActorSizes {
    pub fn of(&self, kind: ActorKind) -> RoleSizes {
        match kind {
            ActorKind::Contestant => self.contestant,
            ActorKind::Gladiator => self.gladiator,
        }
    }

    pub fn actor(&self, id: ActorId) -> RoleSizes {
        self.of(id.kind)
    }
}
