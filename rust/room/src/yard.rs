//! The waiting yard's frames (`shared/simulation/waiting.ts`, 22.5), in the shape a match's have and by the same codec, body
//! lifetimes and outward IDs. Node keeps who is there, since people come and go before the match does.

use std::collections::BTreeMap;
use std::rc::Rc;

use last_exit_core::tick::codec::LiveMatch;
use last_exit_core::tick::{
    ActorId, ActorKind, BodyId, Command, CommandSource, Discontinuity as Marker, Inbound, Input,
    Pose, Presence, REPEAT_TICKS, Tick,
};

use crate::frames::{ActorShapes, Lives};
use crate::ids::{Counter, WireIds};
use crate::layout::Layout;
use crate::receive::{ClientInput, Receiver};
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
    connections: BTreeMap<u32, Connection>,
}

/// The input of someone waiting.
#[derive(Default)]
struct Connection {
    receiver: Receiver,
    /// Taken while their seat was still arriving, so the match could not spend it. It is their command on the first tick their
    /// body is in, unless a newer one is due then.
    carried: Option<ClientInput>,
    /// Which way they last looked before the match had loaded.
    facing: f64,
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
            connections: BTreeMap::new(),
        }
    }

    pub fn open(&mut self, shapes: ActorShapes) {
        self.shapes = Some(shapes);
    }

    pub fn people(&mut self, waiting: Waiting) {
        self.waiting = waiting;
    }

    pub fn connect(&mut self, slot: u32) {
        let connection = Connection {
            receiver: Receiver::fresh(),
            ..Connection::default()
        };
        self.connections.insert(slot, connection);
    }

    pub fn leave(&mut self, slot: u32) {
        self.connections.remove(&slot);
    }

    pub fn admit(&mut self, slot: u32, input: ClientInput, tick: Tick) -> bool {
        (self.connections.get_mut(&slot))
            .is_some_and(|connection| connection.receiver.admit(input, tick))
    }

    pub fn facing(&self, slot: u32) -> f64 {
        self.connections.get(&slot).map_or(0.0, |c| c.facing)
    }

    /// Takes everyone's input for the yard's tick. False when the match refuses a command.
    ///
    /// Someone whose seat is still freeing, or whose body is still arriving, cannot spend it yet, so it is carried. Without a
    /// match there is nothing to move, and they only turn.
    pub fn spend(&mut self, game: Option<&mut LiveMatch>) -> bool {
        let tick = self.waiting.tick;
        let Some(game) = game else {
            for person in &self.waiting.people {
                let Some(connection) = self.connections.get_mut(&person.slot) else {
                    continue;
                };
                let receiver = &mut connection.receiver;
                let input = receiver.take(tick);
                let consumed = (input.as_ref()).map_or(receiver.consumed, |i| i.seq as u32 + 1);
                receiver.acknowledge(consumed, true);
                match input {
                    Some(input) => connection.facing = input.aim,
                    None if receiver.stalled > Some(REPEAT_TICKS) => connection.facing = 0.0,
                    None => {}
                }
            }
            return true;
        };
        let at = game.tick() + 1;
        let mut queued = true;
        for person in &self.waiting.people {
            let Some(connection) = self.connections.get_mut(&person.slot) else {
                continue;
            };
            // Taken whether or not it can be spent.
            let due = connection.receiver.take(tick);
            let input = due.or(connection.carried.take());
            let Some(actor) = seated(game, person) else {
                connection.carried = input;
                continue;
            };
            let Some(input) = input else { continue };
            queued &= game.queue(
                at,
                Inbound::Command(Command {
                    actor,
                    source: CommandSource::Player,
                    tick: at,
                    seq: input.seq,
                    // Nobody can be harmed in the yard, so nothing else reaches the match.
                    input: Input {
                        movement: [input.x, input.y],
                        aim: Some(input.aim),
                        sneak: input.sneak,
                        ..Input::default()
                    },
                }),
            );
        }
        queued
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
        for person in &self.waiting.people {
            let Some(connection) = self.connections.get_mut(&person.slot) else {
                continue;
            };
            // A seat the match has spent nothing for yet (a new one, or one a new connection took over) keeps what this
            // connection last had acknowledged.
            let spent = person.actor.and_then(|a| game.game().acknowledged(a));
            let receiver = &mut connection.receiver;
            let consumed = spent.map_or(receiver.consumed, |seq| seq as u32 + 1);
            receiver.acknowledge(consumed, seated(game, person).is_some());
        }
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
        let own = own.first().map(|p| {
            let connection = self.connections.get(&slot);
            own_record(p, connection.map(|c| &c.receiver), at(p))
        });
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

/// The person's actor, once its body is in.
fn seated(game: &LiveMatch, person: &Person) -> Option<ActorId> {
    let actors = &game.game().state().actors;
    (person.actor).filter(|actor| actors[actor].presence == Presence::Active)
}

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
        hunter: None,
        frost: None,
        slam_at: None,
        x,
        y,
    }
}

fn own_record(p: &Person, receiver: Option<&Receiver>, (x, y): Place) -> Own {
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
        last_seq: Some(receiver.map_or(-1, |r| r.consumed as i32 - 1)),
        input_stalled: receiver.and_then(|r| r.stalled),
        input_margin: receiver.and_then(|r| r.margin),
        player_idx: Some(p.slot),
        ..Own::default()
    }
}
