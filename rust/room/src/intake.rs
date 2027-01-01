//! A match's receive boundary (27.3 "Node adapter (3d.2)"): what arrives between ticks becomes the rows the core is given for
//! the next one.
//!
//! - A person's input waits in their [`Receiver`] until its tick, then goes to the core as that tick's command.
//! - A measured round trip, a change of who holds a place and a dev teleport go to the core as observations when they arrive.
//! - What the core has spent comes back after each tick, as acknowledgement.

use last_exit_core::tick::codec::LiveMatch;
use last_exit_core::tick::{
    ActorId, BodyId, BotLabel, Command, CommandSource, ContainerId, DropSlot, GateId, Inbound,
    Input, ItemId, Kit, Observation, Point, Presence, StationId, Target, Tick,
};

use crate::ids::{Counter, WireIds};
use crate::layout::Layout;
use crate::receive::{ClientInput, ClientTarget, Receiver, lead_from, view_lag_from};
use crate::records::Station;

/// What is known of a place's connection before its match starts.
#[derive(Clone, Debug, Layout)]
pub struct Held {
    /// Whether a person holds it, not a bot.
    pub person: bool,
    pub view_lag: Tick,
    pub lead: Option<Tick>,
    /// Whether anyone has ever held it, or left it.
    pub taken: bool,
}

/// Who takes a place over: a bot when `person` is false.
#[derive(Clone, Copy, Debug, Layout)]
pub struct SeatChange {
    pub slot: u32,
    pub person: bool,
    /// A gladiator's kit, when a new player brings one.
    pub kit: Option<Kit>,
    /// What a bot in this place decides by from now on, when its label is new.
    pub bot_label: Option<BotLabel>,
}

struct Place {
    actor: ActorId,
    person: bool,
    /// The view lag last given to the core, which it may not have taken yet.
    view_lag: Tick,
    receiver: Receiver,
}

pub struct Intake {
    places: Vec<Place>,
    selectable_transit: bool,
}

fn active(game: &LiveMatch, actor: ActorId) -> bool {
    game.game().state().actors[&actor].presence == Presence::Active
}

/// As JavaScript's `Math.round`: halves go up.
fn round(value: f64) -> f64 {
    let floor = value.floor();
    if value - floor >= 0.5 {
        floor + 1.0
    } else {
        floor
    }
}

impl Intake {
    /// `places` are in roster order.
    pub fn new(places: impl Iterator<Item = (ActorId, Held)>, selectable_transit: bool) -> Self {
        let place = |(actor, held): (ActorId, Held)| {
            let mut receiver = if held.taken {
                Receiver::fresh()
            } else {
                Receiver::default()
            };
            receiver.lead = held.lead;
            Place {
                actor,
                person: held.person,
                view_lag: held.view_lag,
                receiver,
            }
        };
        Self {
            places: places.map(place).collect(),
            selectable_transit,
        }
    }

    pub fn receiver(&self, slot: u32) -> &Receiver {
        &self.places[slot as usize].receiver
    }

    /// Queues what the client at `slot` sent, `tick` being the last completed. False when it is refused.
    pub fn admit(&mut self, slot: u32, input: ClientInput, tick: Tick) -> bool {
        (self.places.get_mut(slot as usize)).is_some_and(|place| place.receiver.admit(input, tick))
    }

    /// The commands of the tick `game` is about to run. A bot's place has none, and a player who is not active keeps what waits.
    pub fn due(&mut self, game: &LiveMatch, ids: &WireIds, stations: &[Station]) -> Vec<Inbound> {
        let tick = game.tick() + 1;
        let selectable = self.selectable_transit;
        let held = self
            .places
            .iter_mut()
            .filter(|place| place.person && active(game, place.actor));
        held.filter_map(|place| {
            let input = place.receiver.take(tick)?;
            Some(Inbound::Command(Command {
                actor: place.actor,
                source: CommandSource::Player,
                tick,
                seq: input.seq,
                input: spent(&input, game, ids, stations, selectable),
            }))
        })
        .collect()
    }

    /// The tick has completed.
    pub fn acknowledge(&mut self, game: &LiveMatch) {
        for place in self.places.iter_mut().filter(|place| place.person) {
            let spent = game.game().acknowledged(place.actor);
            let consumed = spent.map_or(0, |seq| seq as u32 + 1);
            place
                .receiver
                .acknowledge(consumed, active(game, place.actor));
        }
    }

    /// The round trip the server measured for `slot`, or that it no longer has one. Only a change is an observation. The core
    /// rewinds by the view lag, and the lead is kept here.
    pub fn measured(&mut self, slot: u32, round_trip_ms: Option<f64>) -> Vec<Inbound> {
        let place = &mut self.places[slot as usize];
        let actor = place.actor;
        let mut rows = Vec::new();
        let lag = view_lag_from(round_trip_ms);
        // Compared with the last given, taken or not, so a correction before the next tick is never lost.
        if lag != place.view_lag {
            place.view_lag = lag;
            rows.push(Observation::ViewLag { actor, ticks: lag });
        }
        let lead = round_trip_ms.map(|ms| lead_from(Some(ms)));
        if lead != place.receiver.lead {
            place.receiver.lead = lead;
            let ticks = lead.unwrap_or(0);
            rows.push(Observation::InputLead { actor, ticks });
        }
        rows.into_iter().map(Inbound::Observation).collect()
    }

    /// A connection takes a place over, or leaves it to its bot. Nothing the one before it queued is ever spent. The core
    /// clears its held input, lag and spent sequence when it takes the row.
    pub fn change(&mut self, change: SeatChange) -> Inbound {
        let place = &mut self.places[change.slot as usize];
        place.person = change.person;
        place.view_lag = 0;
        place.receiver = Receiver::fresh();
        let actor = place.actor;
        Inbound::Observation(if change.person {
            Observation::Join {
                actor,
                kit: change.kit,
                bot_label: change.bot_label,
            }
        } else {
            Observation::Leave { actor }
        })
    }

    /// A dev teleport of an active player's body (24), to a whole point. The core refuses one the body could not stand on.
    pub fn teleport(&self, game: &LiveMatch, slot: u32, to: Point) -> Option<Inbound> {
        let actor = self.places.get(slot as usize)?.actor;
        let sound = to.iter().all(|at| at.is_finite()) && active(game, actor);
        sound.then(|| {
            Inbound::Observation(Observation::Teleport {
                body: BodyId::Actor(actor),
                to: to.map(round),
            })
        })
    }
}

/// A client's input as the core's.
///
/// A drop is the selected slot's, or the one named with it: a drag into the world names its source. A nomination that names
/// nothing on the map reaches the core as unresolved, like a malformed one. R8 allows no other gesture then, so any rail
/// destination goes too, and movement and combat stand (review 1049).
fn spent(
    input: &ClientInput,
    game: &LiveMatch,
    ids: &WireIds,
    stations: &[Station],
    selectable_transit: bool,
) -> Input {
    let target = (input.target.as_ref()).map(|named| target_of(named, game, ids, stations));
    let failed = target == Some(Target::Unresolved);
    let destination = (input.transit.as_deref()).filter(|_| selectable_transit && !failed);
    let transit = destination.map(|id| station(stations, |s| !s.charging && s.id == id));
    let named = match input.slot {
        Some(slot) if input.drop => Some(DropSlot::Slot(slot)),
        _ if input.drop => Some(DropSlot::Selected),
        _ => None,
    };
    Input {
        movement: [input.x, input.y],
        aim: Some(input.aim),
        attack: input.attack,
        utility_slot: None,
        skill: input.skill,
        // An unknown station must not fall through to a local interact.
        interact: (input.interact || input.target == Some(ClientTarget::Unresolved))
            && transit != Some(None),
        target,
        slot: input.slot.filter(|_| !input.drop),
        move_slot: input.move_slot,
        drop: named,
        reload: input.reload,
        ultimate: input.ultimate,
        recover: input.recover,
        station_open: input.station_open,
        draft: input.draft,
        drop_ammo: input.drop_ammo,
        transit: transit.flatten(),
    }
}

fn station(stations: &[Station], is: impl Fn(&Station) -> bool) -> Option<StationId> {
    Some(StationId(stations.iter().position(is)? as u32))
}

fn target_of(
    named: &ClientTarget,
    game: &LiveMatch,
    ids: &WireIds,
    stations: &[Station],
) -> Target {
    let state = game.game().state();
    let found = match named {
        ClientTarget::Extraction => Some(Target::Extraction),
        ClientTarget::Gate(index) => (u32::try_from(*index).ok().map(GateId))
            .filter(|gate| state.gates.contains_key(gate))
            .map(Target::Gate),
        ClientTarget::Station(id) => station(stations, |s| s.id == *id).map(Target::Station),
        ClientTarget::Item(id) => ids
            .inward(*id, Counter::Item)
            .map(|id| Target::Item(ItemId(id))),
        ClientTarget::Container(id) => Some(ContainerId(*id))
            .filter(|container| state.containers.contains_key(container))
            .map(Target::Container),
        ClientTarget::Unresolved => None,
    };
    found.unwrap_or(Target::Unresolved)
}
