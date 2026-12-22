//! The waiting yard's frames (`shared/simulation/waiting.ts`, 22.5), in the shape a match's have and by the same codec, body
//! lifetimes and outward IDs. Node keeps who is there, since people come and go before the match does.

use std::collections::BTreeMap;
use std::rc::Rc;

use last_exit_core::tick::codec::LiveMatch;
use last_exit_core::tick::{
    ActorId, ActorKind, BodyId, Discontinuity as Marker, Pose, Presence, Tick,
};

use crate::frames::{ActorShapes, Lives};
use crate::ids::{Counter, WireIds};
use crate::layout::Layout;
use crate::records::Margin;
use crate::schema::{
    Body, BodyKind, Discontinuity, Observed, Own, Owner, PlayerStatus, State, WaitingState,
};
use crate::wire::Layer;

/// Someone waiting.
#[derive(Clone, Debug, Layout)]
pub struct Person {
    pub slot: u32,
    /// Their actor in the yard's match, once they have a seat there.
    pub actor: Option<ActorId>,
    pub x: f64,
    pub y: f64,
    pub heading: f64,
    pub hp: f64,
    /// One past the last input sequence the yard has spent.
    pub consumed: u32,
    pub input_stalled: Option<u32>,
    pub input_margin: Option<Margin>,
}

/// The yard as Node has it: everyone in arrival order.
#[derive(Clone, Debug, Default, Layout)]
pub struct Waiting {
    pub tick: Tick,
    pub people: Vec<Person>,
}

pub struct YardFrames {
    ids: WireIds,
    shapes: Option<ActorShapes>,
    lives: Lives,
    poses: BTreeMap<BodyId, Pose>,
    waiting: Waiting,
}

/// Everyone's body in slot order, each with its actor's slot.
type Bodies = Vec<(u32, Body)>;

impl YardFrames {
    pub fn new(ids: WireIds) -> Self {
        Self {
            ids,
            shapes: None,
            lives: Lives::default(),
            poses: BTreeMap::new(),
            waiting: Waiting::default(),
        }
    }

    pub fn open(&mut self, shapes: ActorShapes) {
        self.shapes = Some(shapes);
    }

    pub fn people(&mut self, waiting: Waiting) {
        self.waiting = waiting;
    }

    /// The yard's last completed tick, which follows the one taken before.
    pub fn take(&mut self, game: &LiveMatch) {
        let done = &game
            .last()
            .expect("the yard has completed a tick")
            .completed;
        for marker in &done.discontinuities {
            if let Marker::Removed(body) = marker {
                self.poses.remove(body);
            }
        }
        self.lives.take(&done.discontinuities);
        self.poses.extend(&done.changes.poses);
    }

    fn bodies(&self, game: Option<&LiveMatch>) -> Bodies {
        let (Some(game), Some(shapes)) = (game, &self.shapes) else {
            return Vec::new();
        };
        let actors = &game.game().state().actors;
        let mut bodies = Vec::new();
        for person in &self.waiting.people {
            let Some(actor) = person.actor else {
                continue;
            };
            let id = BodyId::Actor(actor);
            let active = actors[&actor].presence == Presence::Active;
            let (true, Some(pose)) = (active, self.poses.get(&id)) else {
                continue;
            };
            let life = self.lives.get(id).expect("a posed body has a lifetime");
            let shape = match actor.kind {
                ActorKind::Contestant => &shapes.contestant,
                ActorKind::Gladiator => &shapes.gladiator,
            };
            let body = Body {
                id: self.ids.outward(life.id, Counter::Body),
                kind: BodyKind::Actor,
                shape: Some(Rc::new(shape.clone())),
                x: pose.at[0],
                y: pose.at[1],
                angle: pose.angle,
                vx: Some(pose.velocity[0]),
                vy: Some(pose.velocity[1]),
                generation: life.generation,
                owner: Owner::Actor {
                    player_idx: person.slot,
                },
                discontinuity: (self.lives.placed().contains(&id)).then_some(Discontinuity::Placed),
            };
            bodies.push((person.slot, body));
        }
        bodies.sort_by_key(|(slot, _)| *slot);
        bodies
    }

    /// What the person at `slot` is sent: everyone there, since the yard is small and the lobby lists them already.
    pub fn view(&self, game: Option<&LiveMatch>, slot: u32, roster_revision: u32) -> State {
        let bodies = self.bodies(game);
        // A person with a body carries their place there only (24.4).
        let at = |p: &Person| {
            let bodied = bodies.iter().any(|(slot, _)| *slot == p.slot);
            (!bodied).then_some((p.x, p.y)).unzip()
        };
        let (own, others): (Vec<_>, Vec<_>) =
            (self.waiting.people.iter()).partition(|p| p.slot == slot);
        let own = own.first().map(|p| own_record(p, at(p)));
        let players = others.iter().map(|p| observed(p, at(p))).collect();
        let observed_body = |(owner, mut body): (u32, Body)| {
            if owner != slot {
                (body.vx, body.vy) = (None, None);
            }
            Rc::new(body)
        };
        State::Waiting(WaitingState {
            tick: self.waiting.tick,
            own,
            players,
            bodies: Some(Layer::Plain(Rc::new(
                bodies.into_iter().map(observed_body).collect(),
            ))),
            tethers: None,
            hook_flights: None,
            items: Layer::default(),
            gates: Layer::default(),
            traps: Vec::new(),
            projectiles: Vec::new(),
            effects: Vec::new(),
            events: Vec::new(),
            roster_revision,
        })
    }
}

type Place = (Option<f64>, Option<f64>);

/// Nothing in the yard changes what a person starts with, so most of a record is what everyone has.
fn observed(p: &Person, (x, y): Place) -> Observed {
    Observed {
        player_idx: p.slot,
        heading: p.heading,
        status: PlayerStatus::Active,
        hp: p.hp,
        max_hp: p.hp,
        shield: 0.0,
        weapon: 0,
        cloak: 0,
        revealed: 0,
        x,
        y,
    }
}

fn own_record(p: &Person, (x, y): Place) -> Own {
    Own {
        x,
        y,
        hp: Some(p.hp),
        max_hp: Some(p.hp),
        shield: Some(0.0),
        keys: Some(0),
        weapon: Some(0),
        kills: Some(0),
        level: Some(1),
        status: Some(PlayerStatus::Active),
        cooldown: Some(0.0),
        rail_cd: Some(0),
        cloak: Some(0),
        revealed: Some(0),
        boost: Some(0),
        stun: Some(0),
        heading: Some(p.heading),
        last_seq: Some(p.consumed as i32 - 1),
        input_stalled: p.input_stalled,
        input_margin: p.input_margin.map(Margin::signed),
        player_idx: Some(p.slot),
        ..Own::default()
    }
}
