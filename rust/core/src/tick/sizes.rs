//! How big each role is, as a match's content states it (52, #1982).
//!
//! A content set states each role's sizes (`shared/config/body.ts`); the setup's tuning carries the three the tick
//! reads beyond the physics body (`BodySpec`): the radius movement and combat treat the role as occupying, the radius
//! a shot contacts, and the room a planned route keeps from geometry.

use super::{ActorId, ActorKind};

/// One role's sizes, in world units.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RoleSizes {
    /// The radius movement and combat treat the role as occupying: a route plans a body this wide.
    pub hurt: f64,
    /// The radius a shot or hook contacts.
    pub hit: f64,
    /// The room a route keeps from geometry.
    pub clearance: f64,
}

/// Both roles' sizes.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ActorSizes {
    pub contestant: RoleSizes,
    pub gladiator: RoleSizes,
}

impl Default for ActorSizes {
    /// The shipped content's sizes, for a core built without a setup. A match always overwrites them from the
    /// setup's tuning, which TypeScript builds from its content.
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
