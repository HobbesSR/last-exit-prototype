//! Steering and motor modifiers shared by match intake and the prediction island.
use super::*;
use crate::math::{atan2, cos, sin};

#[derive(Clone, Copy, Debug, Layout)]
pub struct Pursuit {
    pub kit: Kit,
    pub profile: Profile,
    pub jet: JetTuning,
    pub punch: PunchTuning,
    pub boost_aim: f64,
    pub boost_until: Tick,
    pub ultimate_until: Tick,
    pub ultimate_at: Tick,
    pub skill_at: Tick,
    pub lunge_until: Tick,
    pub steering_rank: f64,
    pub pace_rank: f64,
    pub brake_rank: f64,
}

impl Pursuit {
    pub(super) fn of(roster: &Roster, kit: Kit, h: &Hunter) -> Self {
        Self {
            kit,
            profile: roster.profile(kit),
            jet: roster.tuning.jet,
            punch: roster.tuning.punch,
            boost_aim: h.boost_aim,
            boost_until: h.boost_until,
            ultimate_until: h.ultimate_until,
            ultimate_at: h.ultimate_at,
            skill_at: h.skill_at,
            lunge_until: h.lunge_until,
            steering_rank: h.rank(card::THRUST_VANES),
            pace_rank: h.rank(card::RUNNING_GEAR),
            brake_rank: h.rank(card::BRAKE_SHOES),
        }
    }

    /// The Brawler can set up a lateral strike. The Pyromaniac always aims along the thrust.
    pub(crate) fn direction(kit: Kit, movement: Point, aim: f64) -> f64 {
        if kit == Kit::Brawler && movement != [0.0; 2] {
            atan2(movement[1], movement[0])
        } else {
            aim
        }
    }

    pub(crate) fn boost_end(kit: Kit, tick: Tick, duration: Tick, follow: &mut Tick) -> Tick {
        if kit == Kit::Brawler && tick < *follow {
            *follow = 0;
            tick.saturating_add((duration / 2).max(1))
        } else {
            tick.saturating_add(duration)
        }
    }

    /// Returns the allowed aim this tick. Target velocity stays a bounded motor request so
    /// current momentum and collisions still matter during a turn.
    pub(crate) fn drive(&mut self, tick: Tick, aim: f64, motor: &mut Motor) -> f64 {
        if self.kit == Kit::Pyromaniac && (tick < self.boost_until || tick < self.ultimate_until) {
            let ultimate = tick < self.ultimate_until;
            let (start, speed, turn) = if ultimate {
                (
                    self.ultimate_at,
                    self.jet.ultimate_speed,
                    self.jet.ultimate_turn,
                )
            } else {
                (self.skill_at, self.jet.speed, self.jet.turn)
            };
            let opening = if tick < start.saturating_add(3) && self.steering_rank > 0.0 {
                1.6
            } else {
                1.0
            };
            let limit = turn * (1.0 + 0.23 * self.steering_rank) * opening;
            let delta = aim - self.boost_aim;
            let shortest = atan2(sin(delta), cos(delta));
            self.boost_aim += shortest.clamp(-limit, limit);
            thrust(motor, self.boost_aim, speed);
            return self.boost_aim;
        }
        if self.kit == Kit::Brawler && (tick < self.boost_until || tick < self.lunge_until) {
            thrust(motor, self.boost_aim, self.punch.dash_speed);
            return if tick < self.lunge_until {
                self.boost_aim
            } else {
                aim
            };
        }
        let walking = motor.velocity != [0.0; 2];
        let grip = if walking {
            self.profile.traction
        } else if self.kit == Kit::Hook {
            self.profile.braking * (1.0 + self.brake_rank * 0.4)
        } else {
            self.profile.braking
        };
        motor.velocity = motor
            .velocity
            .map(|v| v * self.profile.speed * (1.0 + 0.06 * self.pace_rank));
        motor.acceleration *= grip;
        aim
    }
}

fn thrust(motor: &mut Motor, angle: f64, speed: f64) {
    motor.velocity = [cos(angle) * speed, sin(angle) * speed];
    motor.acceleration = 13_000.0;
}

pub fn slow(motor: &mut Motor, marks: u8, slow_per_mark: f64, frozen: bool) {
    if frozen {
        motor.velocity = [0.0; 2];
        // Brake a full sprint in one tick. Contacts and pulls still go through solve.
        motor.acceleration = 13_000.0;
        return;
    }
    let speed = (1.0 - f64::from(marks) * slow_per_mark).max(0.5);
    motor.velocity = motor.velocity.map(|v| v * speed);
}

/// A punched runner can bend the flight, but full braking would stop a
/// 600-unit/s launch in two body lengths. The actual impulse stays in solve.
pub fn launch(motor: &mut Motor, tick: Tick, until: Option<Tick>) {
    if until.is_some_and(|end| tick < end) {
        motor.acceleration *= 0.25;
    }
}
