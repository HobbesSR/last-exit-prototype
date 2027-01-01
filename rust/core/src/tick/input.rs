use crate::layout::Layout;
use std::collections::BTreeMap;

use super::state::{ActorId, BodyId, ContainerId, GateId, ItemId, Kit, Point, StationId, Tick};

/// How long a tick with no new input repeats the last one's movement and aim before the player is taken to be idle. A single
/// late packet is far more common than a player letting go of every key. The client's prediction does the same.
pub const REPEAT_TICKS: Tick = 10;

#[derive(Clone, Copy, Debug, Eq, Layout, Ord, PartialEq, PartialOrd)]
#[layout(ids = "TargetId", value = "id")]
pub enum Target {
    Extraction,
    Station(StationId),
    Gate(GateId),
    Item(ItemId),
    Container(ContainerId),
    /// A nomination the receive boundary could not map: malformed, or naming nothing on the
    /// map. It is never eligible, so a pressed interact is rejected and, under R8, nothing
    /// else is tried.
    Unresolved,
}

#[derive(Clone, Copy, Debug, Eq, Layout, Ord, PartialEq, PartialOrd)]
pub enum AmmoFamily {
    Pistol,
    Automatic,
    Shotgun,
}

#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
pub enum DropSlot {
    Selected,
    Slot(u8),
}

/// So much of a reserve, dropped as one item.
#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
pub struct DropAmmo {
    pub family: AmmoFamily,
    pub count: u32,
}

#[derive(Clone, Copy, Debug, Default, Layout, PartialEq)]
pub struct Input {
    pub movement: Point,
    pub aim: Option<f64>,
    pub attack: bool,
    pub utility_slot: Option<u8>,
    pub skill: bool,
    pub interact: bool,
    pub target: Option<Target>,
    pub slot: Option<u8>,
    pub move_slot: Option<[u8; 2]>,
    pub drop: Option<DropSlot>,
    pub reload: bool,
    #[layout(optional)]
    pub ultimate: bool,
    #[layout(optional)]
    pub recover: bool,
    #[layout(optional)]
    pub station_open: bool,
    pub draft: Option<u32>,
    pub drop_ammo: Option<DropAmmo>,
    pub transit: Option<StationId>,
}

impl Input {
    pub(super) fn held(self) -> Self {
        Self {
            movement: self.movement,
            aim: self.aim,
            ..Self::default()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Input;

    #[test]
    fn held_input_does_not_repeat_gladiator_commands() {
        let held = Input {
            movement: [1.0, 0.0],
            ultimate: true,
            recover: true,
            draft: Some(4),
            ..Input::default()
        }
        .held();
        assert_eq!(held.movement, [1.0, 0.0]);
        assert!(!held.ultimate && !held.recover);
        assert_eq!(held.draft, None);
    }
}

#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
pub enum CommandSource {
    Player,
    Bot,
}

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct Command {
    pub actor: ActorId,
    pub source: CommandSource,
    pub tick: Tick,
    pub seq: u64,
    pub input: Input,
}

/// What a bot decides by the label its seat now has: where it falls among the others, and its temperament.
#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
pub struct BotLabel {
    pub rank: usize,
    pub opportunistic: bool,
}

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
#[layout(ids = "ObservationId")]
pub enum Observation {
    ViewLag {
        actor: ActorId,
        ticks: Tick,
    },
    InputLead {
        actor: ActorId,
        ticks: Tick,
    },
    Join {
        actor: ActorId,
        kit: Option<Kit>,
        bot_label: Option<BotLabel>,
    },
    Leave {
        actor: ActorId,
    },
    Teleport {
        body: BodyId,
        to: Point,
    },
    /// An absent actor (pending, with no respawn due) enters the match at the nearest clear spot to `at`, facing
    /// `aim`, through the tick's placement. The waiting yard's arrivals (#1428); a match never sends it.
    Arrive {
        actor: ActorId,
        at: Point,
        aim: f64,
    },
    /// An active actor leaves the match at the end of the tick, as an elimination would but with no event, and
    /// becomes absent (pending, with no respawn). The waiting yard's departures (#1428); a match never sends it.
    Depart {
        actor: ActorId,
    },
}

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
#[layout(ids = "CarriedId")]
pub enum Carried {
    Impulse {
        body: BodyId,
        impulse: Point,
    },
    KillReward {
        actor: ActorId,
    },
    GateObserved {
        actor: ActorId,
        gate: GateId,
        open: bool,
        locked: bool,
    },
}

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub enum Inbound {
    Command(Command),
    Observation(Observation),
    Carried(Carried),
}

/// Receive-side lead and sequence admission stays at the boundary. This spends at most
/// one stamped command per active actor and exposes only spent sequences for acknowledgment.
#[derive(Default)]
pub(super) struct InputState {
    acknowledged: BTreeMap<ActorId, u64>,
    held: BTreeMap<ActorId, Command>,
}

impl InputState {
    pub(super) fn spend(&mut self, command: Command) {
        self.acknowledged.insert(command.actor, command.seq);
        self.held.insert(command.actor, command);
    }

    /// A seat changing hands (join or leave) starts its input over: nothing held, and nothing
    /// spent, since a resumed connection numbers its commands from the start again.
    pub(super) fn reset(&mut self, actor: ActorId) {
        self.held.remove(&actor);
        self.acknowledged.remove(&actor);
    }

    pub(super) fn acknowledged(&self, actor: ActorId) -> Option<u64> {
        self.acknowledged.get(&actor).copied()
    }

    pub(super) fn held(&self, actor: ActorId, tick: Tick) -> Option<Command> {
        let spent = *self.held.get(&actor)?;
        // Keep the original stamp. A movement repeat carries no new sample of the trigger.
        (tick - spent.tick <= REPEAT_TICKS).then(|| Command {
            input: spent.input.held(),
            ..spent
        })
    }
}
