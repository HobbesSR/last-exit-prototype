//! How far an actor reaches, as a match's content states it (14, 52, #1982).
//!
//! Each reach is a distance in world units. Its `basis` says what it is measured from: `Centre` compares the distance
//! between centres with the reach itself, which is how every shipped set plays; `Edge` lets the reach be the gap between
//! the bodies' edges, so a bigger body reaches as far past its own skin as a smaller one. `reach_limit` is the one place
//! the radii are added, and `shared/config/reach.ts` is its twin (the two must agree).

use super::{ActorId, ActorKind, ActorSizes};
use crate::layout::Layout;

/// What a reach is measured from.
#[derive(Clone, Copy, Debug, Default, Eq, Layout, PartialEq)]
pub enum Basis {
    /// The distance between centres is compared with the reach.
    #[default]
    Centre,
    /// The gap between edges is compared with the reach: the radii of the bodies involved are added to it.
    Edge,
}

/// The greatest distance between centres that a reach allows. A strict (`<`) or inclusive (`<=`) comparison with this
/// is the caller's, as it always was.
///
/// `Centre` returns the reach unchanged, so the shipped sets compare exactly what they compared before. `Edge` adds the
/// reaching body's radius, and the target's where the target is a body of its own (a point target has none).
pub fn reach_limit(reach: f64, basis: Basis, actor_radius: f64, target_radius: f64) -> f64 {
    match basis {
        Basis::Centre => reach,
        Basis::Edge => reach + actor_radius + target_radius,
    }
}

/// Every interaction reach one match states, with the sizes `Edge` adds (the setup's tuning, `Setup::combat`).
#[derive(Clone, Copy, Debug, Layout, PartialEq)]
#[layout(check = Reaches::refused)]
pub struct Reaches {
    pub basis: Basis,
    pub gate: f64,
    pub extraction: f64,
    pub charge: f64,
    pub pickup: f64,
    pub transit: f64,
    pub container: f64,
    pub melee: f64,
    pub warden: f64,
    pub specter: f64,
    pub stun_pulse: f64,
    /// Each role's radii; the decoded setup copies them from `Combat::sizes`, and `Edge` adds the hurt radius.
    #[layout(skip)]
    pub sizes: ActorSizes,
}

impl Reaches {
    /// What a setup may not state.
    fn refused(&self) -> Option<&'static str> {
        ([
            self.gate,
            self.extraction,
            self.charge,
            self.pickup,
            self.transit,
            self.container,
            self.melee,
            self.warden,
            self.specter,
            self.stun_pulse,
        ]
        .iter()
        .any(|&reach| reach <= 0.0))
        .then_some("reaches must be positive")
    }
}

impl Default for Reaches {
    /// The shipped content's reaches, measured from centres, for a core built without a setup.
    fn default() -> Self {
        Self {
            basis: Basis::Centre,
            gate: 85.0,
            extraction: 65.0,
            charge: 70.0,
            pickup: 45.0,
            transit: 70.0,
            container: 60.0,
            melee: 86.0,
            warden: 130.0,
            specter: 450.0,
            stun_pulse: 30.0,
            sizes: ActorSizes::default(),
        }
    }
}

/// Which reach a limit is for.
#[derive(Clone, Copy, Debug)]
pub enum Reach {
    Gate,
    Extraction,
    Charge,
    Pickup,
    Transit,
    Container,
    Melee,
    Warden,
    Specter,
    StunPulse,
}

impl Reaches {
    fn value(&self, reach: Reach) -> f64 {
        match reach {
            Reach::Gate => self.gate,
            Reach::Extraction => self.extraction,
            Reach::Charge => self.charge,
            Reach::Pickup => self.pickup,
            Reach::Transit => self.transit,
            Reach::Container => self.container,
            Reach::Melee => self.melee,
            Reach::Warden => self.warden,
            Reach::Specter => self.specter,
            Reach::StunPulse => self.stun_pulse,
        }
    }

    fn radius(&self, kind: ActorKind) -> f64 {
        self.sizes.of(kind).hurt
    }

    /// The limit on a centre distance for an actor reaching a point or a body with no radius of its own: a gate, an
    /// exit, a station, an item or a container.
    pub fn of(&self, reach: Reach, actor: ActorId) -> f64 {
        reach_limit(self.value(reach), self.basis, self.radius(actor.kind), 0.0)
    }

    /// The limit on a centre distance for one actor reaching another.
    pub fn between(&self, reach: Reach, actor: ActorKind, target: ActorKind) -> f64 {
        reach_limit(
            self.value(reach),
            self.basis,
            self.radius(actor),
            self.radius(target),
        )
    }

    /// The limit on the distance from a point (a trap) to an actor: a range in content that is not one of the reaches
    /// above, which reaches only as far as the target's edge.
    pub fn from_point(&self, range: f64, target: ActorKind) -> f64 {
        reach_limit(range, self.basis, 0.0, self.radius(target))
    }

    /// The widest limit any actor of either role has for `reach`, which a lookup grid must cover.
    pub fn widest(&self, reach: Reach) -> f64 {
        let widest = self
            .radius(ActorKind::Contestant)
            .max(self.radius(ActorKind::Gladiator));
        reach_limit(self.value(reach), self.basis, widest, 0.0)
    }
}

/// Where a gladiator may respawn (14 "Gladiators"): strictly beyond the hazard wall by `hazard_margin`, strictly farther
/// than `contestant_distance` from every active contestant, from a station with `clearance` of room around it.
#[derive(Clone, Copy, Debug, Layout, PartialEq)]
#[layout(check = Respawn::refused)]
pub struct Respawn {
    pub hazard_margin: f64,
    pub contestant_distance: f64,
    pub clearance: f64,
}

impl Respawn {
    /// What a setup may not state.
    fn refused(&self) -> Option<&'static str> {
        (self.hazard_margin <= 0.0 || self.contestant_distance <= 0.0 || self.clearance <= 0.0)
            .then_some("respawn rules must be positive")
    }
}

impl Default for Respawn {
    fn default() -> Self {
        Self {
            hazard_margin: 400.0,
            contestant_distance: 1000.0,
            clearance: 25.0,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_centre_reach_is_unchanged_and_an_edge_reach_adds_the_radii() {
        assert_eq!(reach_limit(86.0, Basis::Centre, 12.0, 23.0), 86.0);
        assert_eq!(reach_limit(86.0, Basis::Edge, 12.0, 23.0), 121.0);
        assert_eq!(reach_limit(45.0, Basis::Edge, 12.0, 0.0), 57.0);
    }

    #[test]
    fn the_widest_limit_covers_both_roles() {
        let reaches = Reaches {
            basis: Basis::Edge,
            ..Reaches::default()
        };
        assert_eq!(reaches.widest(Reach::Gate), 85.0 + 23.0);
        assert_eq!(Reaches::default().widest(Reach::Gate), 85.0);
    }
}
