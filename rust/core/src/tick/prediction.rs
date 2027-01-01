//! The local player's prediction (29.2 "Prediction and reconciliation"): inputs the server has yet to spend, replayed
//! over its newest frame by the match's own movement rule and solver. The browser passes in frames and inputs, and reads
//! back a pose and what each frame corrected.
//!
//! Nothing is thrown away when the link misbehaves. Every input is kept until a frame's tick passes its stamp, because
//! the server still spends it then, whatever happened to the frames between.

use std::collections::VecDeque;

use super::Kit;
use super::drive::{Carry, drive, drops_tool, uses_tool};
use super::gladiators::{ImpactTuning, Pursuit, launch, slow};
use super::motor::{MotorInput, surface_order};
use super::solve::extent;
use super::{
    ActorKind, BodySpec, Dash, DropSlot, Fling, MotorSurface, MotorTuning, Point, PredictionIsland,
    REPEAT_TICKS, Tick,
};
use crate::grid::Grid;
use crate::layout::Layout;
use crate::math::hypot;

/// How far past the server's newest frame to predict. With no frame for this long the player stops where prediction
/// had them, rather than running on in a world that may have moved.
pub const PREDICTION_HORIZON: Tick = 16;
/// Inputs and predicted poses kept: more than the server buffers ahead and the horizon together.
const KEPT: usize = 64;
const TICK_RATE: f64 = 20.0;
/// Reach past the farthest a body can travel in the horizon: contacts are found this far ahead.
const CONTACT_MARGIN: f64 = 48.0;

/// Fixed geometry, floors and contact material for this match.
#[derive(Clone, Layout)]
pub struct PredictionMap {
    pub walls: Vec<BodySpec>,
    pub gates: Vec<BodySpec>,
    pub surfaces: Vec<MotorSurface>,
    pub impacts: Option<ImpactTuning>,
}

/// An input as sent, stamped with the tick it is for.
#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct PredictionInput {
    pub seq: u64,
    pub tick: Tick,
    pub movement: Point,
    pub aim: f64,
    pub skill: bool,
    #[layout(optional)]
    pub ultimate: bool,
    #[layout(optional)]
    pub attack: bool,
    /// The slot it selects.
    pub slot: Option<u8>,
    pub drop: Option<DropSlot>,
}

/// The server's own word on the player at `tick`: everything the movement rule reads, and the bodies around them.
#[derive(Clone, Layout)]
pub struct PredictionFrame {
    pub tick: Tick,
    /// The last input the server spent.
    pub spent: Option<u64>,
    pub kind: ActorKind,
    pub at: Point,
    /// Absent while the player has no body in play.
    pub body: Option<PredictionBody>,
    /// Pulled by a hook, which is the server's alone to move.
    pub tethered: bool,
    pub tuning: MotorTuning,
    pub webs: Vec<super::SpiderWeb>,
    #[layout(optional)]
    pub hunter: Option<PredictedHunter>,
    #[layout(optional)]
    pub frost: Option<PredictedFrost>,
    #[layout(optional)]
    pub launch_until: Option<Tick>,
    /// Ticks left, as the player's record gives them.
    pub boost: Tick,
    pub stun: Tick,
    pub dash: Option<PredictionDash>,
    pub fling: Option<PredictionFling>,
    /// When the held Dash tool is next ready. Absent without one.
    pub dash_ready_at: Option<Tick>,
    /// The slot selected, which a drop that names none takes.
    pub selected: u8,
    /// Indices into the map's gates.
    pub closed_gates: Vec<usize>,
    /// The other solid bodies the player can see, held still at the frame's poses.
    pub others: Vec<BodySpec>,
}

#[derive(Clone, Copy, Layout)]
pub struct PredictedHunter {
    pub drive: Pursuit,
    pub skill_ready_at: Tick,
    pub ultimate_ready_at: Tick,
    pub weapon_ready_at: Tick,
    pub lunges: u8,
    pub follow_until: Tick,
    pub trigger_down: bool,
}

#[derive(Clone, Layout)]
pub struct PredictedFrost {
    pub chill_through: Vec<Tick>,
    pub slow_per_mark: f64,
    pub frozen_until: Option<Tick>,
}

#[derive(Clone, Layout)]
pub struct PredictionBody {
    pub id: u32,
    pub generation: u32,
    /// Put here this tick, not moved here.
    pub placed: bool,
    pub spec: BodySpec,
}

/// A dash under way: its first tick without it, and which way it goes.
#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct PredictionDash {
    pub until: Tick,
    pub aim: f64,
}

/// The momentum a grappling hook left: its first tick without it, and the velocity it began with.
#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct PredictionFling {
    pub until: Tick,
    pub velocity: Point,
}

/// Why the shown pose is the server's rather than a prediction.
#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
pub enum PredictionHold {
    Absent,
    Tethered,
}

/// Why a frame moved the shown player, which decides how that should look (25).
#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
pub enum CorrectionCause {
    /// The server put the player somewhere: a spawn, teleport or transit.
    Placed,
    /// The server moved them by another input than predicted: one arrived late or never.
    Input,
    /// The server used the predicted input and they still ended elsewhere: a shove, a blast, a door.
    World,
    /// Prediction stopped, started or caught up, so the pose jumped between two ticks and neither was wrong.
    Handover,
}

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct Correction {
    /// From the pose shown before the frame to the one after it.
    pub by: Point,
    pub cause: CorrectionCause,
}

/// The player to show, and what the call did.
#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct Predicted {
    pub tick: Tick,
    pub at: Point,
    pub steering: Option<f64>,
    pub hold: Option<PredictionHold>,
    pub correction: Option<Correction>,
    /// Ticks replayed over the frame.
    pub replayed: u32,
    /// Between the frame's pose and the one predicted for its tick.
    pub error: Option<f64>,
}

/// The player mid-replay, as of a finished tick.
#[derive(Clone, Copy)]
struct Walker {
    tick: Tick,
    at: Point,
    boost: Tick,
    stun: Tick,
    dash: Option<Dash>,
    fling: Option<Fling>,
    dash_ready_at: Option<Tick>,
    selected: u8,
    held: Option<PredictionInput>,
    hunter: Option<PredictedHunter>,
    steering: Option<f64>,
}

/// The newest pose shown for a tick, and the input that moved it.
struct Shown {
    tick: Tick,
    at: Point,
    seq: Option<u64>,
}

pub struct Prediction {
    walls: Vec<BodySpec>,
    index: Grid,
    gates: Vec<BodySpec>,
    /// In [`surface_order`].
    surfaces: Vec<MotorSurface>,
    impacts: Option<ImpactTuning>,
    /// By tick, with those already spent kept to learn what the server is repeating.
    inputs: VecDeque<PredictionInput>,
    frame: Option<PredictionFrame>,
    /// The input the server last spent.
    spent: Option<PredictionInput>,
    island: Option<PredictionIsland>,
    walker: Option<Walker>,
    /// By tick.
    shown: VecDeque<Shown>,
}

/// The shape's bounding box, widened by its reach so any rotation fits.
fn bounds(spec: &BodySpec) -> [f64; 4] {
    let ([x, y, ..], r) = (spec.params.pose, extent(spec));
    [x - r, y - r, 2.0 * r, 2.0 * r]
}

fn keep<T>(list: &mut VecDeque<T>) {
    while list.len() > KEPT {
        list.pop_front();
    }
}

impl PredictionFrame {
    fn hold(&self) -> Option<PredictionHold> {
        match self.body {
            None => Some(PredictionHold::Absent),
            Some(_) if self.tethered => Some(PredictionHold::Tethered),
            Some(_) => None,
        }
    }
}

impl Prediction {
    pub fn new(map: PredictionMap) -> Self {
        let mut surfaces = map.surfaces;
        surfaces.sort_unstable_by(surface_order);
        Self {
            index: Grid::for_bounds(map.walls.iter().map(bounds)),
            walls: map.walls,
            gates: map.gates,
            surfaces,
            impacts: map.impacts,
            inputs: VecDeque::new(),
            frame: None,
            spent: None,
            island: None,
            walker: None,
            shown: VecDeque::new(),
        }
    }

    /// The server's frame: everything after it is replayed from it. An older one than the last changes nothing.
    pub fn correct(&mut self, frame: PredictionFrame) -> Option<Predicted> {
        let previous = self.frame.take();
        if let Some(last) = previous.as_ref().filter(|last| frame.tick <= last.tick) {
            let last = last.clone();
            self.frame = Some(last);
            return self.predicted(None, 0, None);
        }
        let shown = self.shown.iter().find(|s| s.tick == frame.tick);
        let error = shown.map(|s| hypot(s.at[0] - frame.at[0], s.at[1] - frame.at[1]));
        let expected = shown.is_some_and(|s| s.seq == frame.spent);
        let before = self.shown.back().map(|s| (s.tick, s.at));
        if self.spent.map(|i| i.seq) != frame.spent {
            let seq = frame.spent;
            self.spent = self.inputs.iter().copied().find(|i| Some(i.seq) == seq);
        }
        let life = |f: &PredictionFrame| f.body.as_ref().map(|b| (b.id, b.generation));
        let placed = frame.body.as_ref().is_some_and(|b| b.placed)
            || previous.as_ref().is_some_and(|p| life(p) != life(&frame));
        let was = previous.as_ref().map(PredictionFrame::hold);
        let (hold, tick) = (frame.hold(), frame.tick);
        self.frame = Some(frame);
        let replayed = self.replay();

        let now = self.walker.expect("a frame places the player");
        let correction = before.and_then(|(shown_tick, at)| {
            let cause = if placed {
                CorrectionCause::Placed
            } else if was != Some(hold) {
                CorrectionCause::Handover
            } else if hold.is_some() || shown_tick < tick && replayed == 0 {
                // Following the server's own motion corrects nothing.
                return None;
            } else if shown_tick != now.tick {
                CorrectionCause::Handover
            } else if expected {
                CorrectionCause::World
            } else {
                CorrectionCause::Input
            };
            let by = [now.at[0] - at[0], now.at[1] - at[1]];
            (placed || by != [0.0, 0.0]).then_some(Correction { by, cause })
        });
        self.predicted(correction, replayed, error)
    }

    /// An input as it is sent. One stamped at or before another is the client's clock stepping back, and supersedes it, as
    /// it does on the server.
    pub fn input(&mut self, input: PredictionInput) -> Option<Predicted> {
        let current = self.frame.as_ref().is_none_or(|f| input.tick > f.tick);
        if !current || self.inputs.back().is_some_and(|last| input.seq <= last.seq) {
            return self.predicted(None, 0, None);
        }
        let back = self
            .inputs
            .back()
            .is_some_and(|last| input.tick <= last.tick);
        self.inputs.retain(|i| i.tick < input.tick);
        self.inputs.push_back(input);
        keep(&mut self.inputs);
        self.frame.as_ref()?;
        if !back {
            self.advance();
            return self.predicted(None, 0, None);
        }
        let before = self.walker.map(|w| w.at);
        let replayed = self.replay();
        let correction = before.zip(self.walker).map(|(at, now)| Correction {
            by: [now.at[0] - at[0], now.at[1] - at[1]],
            cause: CorrectionCause::Handover,
        });
        self.predicted(correction, replayed, None)
    }

    fn predicted(
        &self,
        correction: Option<Correction>,
        replayed: u32,
        error: Option<f64>,
    ) -> Option<Predicted> {
        let (walker, frame) = (self.walker?, self.frame.as_ref()?);
        Some(Predicted {
            tick: walker.tick,
            at: walker.at,
            steering: walker.steering,
            hold: frame.hold(),
            correction,
            replayed,
            error,
        })
    }

    /// Starts again from the server's frame and steps every tick inputs are known for.
    fn replay(&mut self) -> u32 {
        let frame = self.frame.as_ref().expect("a frame to replay from");
        self.walker = Some(Walker {
            tick: frame.tick,
            at: frame.at,
            hunter: frame.hunter,
            steering: None,
            boost: frame.boost,
            stun: frame.stun,
            dash: frame.dash.map(|dash| {
                let mut under_way = Dash::begin(frame.tick, dash.aim);
                under_way.window.expires_at = dash.until;
                under_way
            }),
            fling: frame.fling.map(|fling| {
                let mut under_way = Fling::begin(frame.tick, fling.velocity);
                under_way.window.expires_at = fling.until;
                under_way
            }),
            dash_ready_at: frame.dash_ready_at,
            selected: frame.selected,
            held: self.spent,
        });
        self.island = frame.hold().is_none().then(|| self.surroundings(frame));
        self.shown.retain(|s| s.tick < frame.tick);
        self.shown.push_back(Shown {
            tick: frame.tick,
            at: frame.at,
            seq: frame.spent,
        });
        self.advance()
    }

    /// The player's body among the walls, closed gates and other bodies it could reach within the horizon.
    fn surroundings(&self, frame: &PredictionFrame) -> PredictionIsland {
        let own = &frame.body.as_ref().expect("a body to predict").spec;
        let [x, y] = frame.at;
        let travel = own.speed_limit * f64::from(PREDICTION_HORIZON) / TICK_RATE;
        let reach = extent(own) + travel + CONTACT_MARGIN;
        let near = |spec: &&BodySpec| {
            let ([sx, sy, ..], r) = (spec.params.pose, reach + extent(spec));
            (sx - x).abs() <= r && (sy - y).abs() <= r
        };
        let walls = self
            .index
            .candidates(x - reach, y - reach, x + reach, y + reach)
            .into_iter()
            .map(|i| &self.walls[i as usize]);
        let gates = frame.closed_gates.iter().filter_map(|&i| self.gates.get(i));
        let bodies = walls
            .chain(gates)
            .chain(&frame.others)
            .filter(near)
            .chain([own])
            .cloned()
            .collect();
        PredictionIsland::new(bodies, self.impacts).expect("one actor among fixed bodies")
    }

    /// Steps to the newest input's tick, or as far as the horizon.
    fn advance(&mut self) -> u32 {
        let (Some(frame), Some(newest), Some(island)) =
            (&self.frame, self.inputs.back(), &mut self.island)
        else {
            return 0;
        };
        let until = newest.tick.min(frame.tick + PREDICTION_HORIZON);
        let walker = self.walker.as_mut().expect("a frame places the player");
        let mut steps = 0;
        while walker.tick < until {
            let tick = walker.tick + 1;
            let own = self.inputs.iter().find(|i| i.tick == tick).copied();
            // What the server does with a tick no input came for (`InputState::held`).
            let repeat = (walker.held)
                .filter(|held| tick.saturating_sub(held.tick) <= REPEAT_TICKS)
                .map(|held| PredictionInput {
                    skill: false,
                    ultimate: false,
                    attack: false,
                    slot: None,
                    drop: None,
                    ..held
                });
            let motor = walker.motor(tick, frame, &self.surfaces, own.or(repeat));
            walker.at = island.advance(motor);
            walker.tick = tick;
            walker.held = own.or(walker.held);
            self.shown.push_back(Shown {
                tick,
                at: walker.at,
                seq: walker.held.map(|i| i.seq),
            });
            steps += 1;
        }
        keep(&mut self.shown);
        steps
    }
}

impl Walker {
    /// The movement rule for `tick`, over what the player's record said and what the replay has started since.
    fn motor(
        &mut self,
        tick: Tick,
        frame: &PredictionFrame,
        surfaces: &[MotorSurface],
        input: Option<PredictionInput>,
    ) -> super::Motor {
        // The record counts the tick it was taken after, so a status ends one tick before it reads zero.
        self.boost = self.boost.saturating_sub(1);
        self.stun = self.stun.saturating_sub(1);
        let thaw = frame.frost.as_ref().and_then(|f| f.frozen_until);
        let frozen = thaw.is_some_and(|until| tick < until);
        let input = input.filter(|_| !frozen);
        let stunned = self.stun > 0 || frozen;
        let dropping = input.is_some_and(|i| drops_tool(i.drop, self.selected));
        if let Some(input) = input
            && uses_tool(input.skill, stunned, dropping)
            && self.dash_ready_at.is_some_and(|ready| tick >= ready)
        {
            self.dash = Some(Dash::begin(tick, input.aim));
            // Its cooldown outlasts the horizon.
            self.dash_ready_at = None;
        }
        if dropping {
            self.dash_ready_at = None;
        }
        self.selected = input.and_then(|i| i.slot).unwrap_or(self.selected);
        let axes = input.map_or([0.0, 0.0], |i| i.movement);
        self.fling = (self.fling).filter(|fling| fling.carries(tick, stunned, axes));
        let dash = self.dash.filter(|dash| dash.carries(tick, stunned));
        let mut motor = drive(
            tick,
            &frame.tuning,
            surfaces,
            &frame.webs,
            MotorInput {
                kind: frame.kind,
                position: self.at,
                axes,
                boosted: self.boost > 0,
                stunned,
            },
            (dash.map(Carry::Dash)).or(self.fling.map(Carry::Fling)),
        );
        if let Some(frost) = &frame.frost {
            let marks = frost
                .chill_through
                .iter()
                .filter(|&&end| tick <= end)
                .count();
            slow(&mut motor, marks as u8, frost.slow_per_mark, frozen);
        }
        launch(&mut motor, tick, frame.launch_until);
        if let Some(hunter) = &mut self.hunter {
            // Repeated movement (or a gap after a correction) has no trigger edge.
            if let Some(i) = input.filter(|i| i.tick == tick) {
                let pressed = i.attack && !hunter.trigger_down;
                hunter.trigger_down = i.attack;
                if !stunned {
                    hunter.press(i, tick, pressed);
                }
            }
            let drive = &mut hunter.drive;
            let aim = input.map_or(drive.boost_aim, |i| i.aim);
            let heading = drive.drive(tick, aim, &mut motor);
            self.steering = ((drive.kit == Kit::Pyromaniac
                && (tick < drive.boost_until || tick < drive.ultimate_until))
                || tick < drive.lunge_until)
                .then_some(heading);
        }
        motor
    }
}

impl PredictedHunter {
    /// The frame fixes any outcome involving a target. Only a player's own thrust, steering
    /// and dash requests can start here, using the same drive as the match.
    fn press(&mut self, input: PredictionInput, tick: Tick, pressed: bool) {
        let d = &mut self.drive;
        if tick < d.lunge_until || (d.kit == Kit::Pyromaniac && tick < d.ultimate_until) {
            return;
        }
        if input.ultimate && tick >= self.ultimate_ready_at {
            d.ultimate_at = tick;
            d.ultimate_until = tick.saturating_add(d.profile.ultimate_ticks);
            self.ultimate_ready_at = Tick::MAX;
            if d.kit == Kit::Pyromaniac {
                d.boost_aim = input.aim;
                d.boost_until = 0;
                return;
            }
            if d.kit == Kit::Brawler {
                self.lunges = 3;
            }
        }
        if input.skill
            && (tick >= self.skill_ready_at || tick < self.follow_until)
            && matches!(d.kit, Kit::Brawler | Kit::Pyromaniac)
        {
            d.skill_at = tick;
            if tick >= self.follow_until {
                self.skill_ready_at = Tick::MAX;
            }
            d.boost_until =
                Pursuit::boost_end(d.kit, tick, d.profile.skill_ticks, &mut self.follow_until);
            d.boost_aim = Pursuit::direction(d.kit, input.movement, input.aim);
        }
        if d.kit == Kit::Brawler
            && pressed
            && tick < d.ultimate_until
            && self.lunges > 0
            && tick >= self.weapon_ready_at
        {
            self.lunges -= 1;
            d.boost_until = 0;
            d.boost_aim = input.aim;
            d.lunge_until = tick.saturating_add(d.punch.lunge_ticks);
            self.weapon_ready_at = tick.saturating_add(d.profile.attack_ticks);
        }
    }
}

#[cfg(test)]
mod tests;
