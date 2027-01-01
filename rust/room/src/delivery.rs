//! Which bytes each session is sent of each tick (24.2, 24.5.1), and what it is known to hold.
//!
//! - **A view** is one place's, shared by the sessions on it: a player's, the dev view, or the delayed spectators'. It keeps
//!   its keyframes, its slow layers' version and its event window for as long as a session holds it.
//! - **A session on the stream alone** is sent `state`: the view, its layers as changes, or with a keyframe it lacks.
//! - **A player session with datagrams** is sent the view in two parts. `slow` goes on the stream when the layers changed.
//!   `fast`, everything else, goes on a datagram as changes from the newest frame the session acknowledged, or whole.
//! - **A session holds what it took.** Node sends the messages and says which were taken ([`Delivery::delivered`]). One the
//!   transport skipped counts for nothing, and is built again next tick.

use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;

use crate::bytes::Bytes;
use crate::json::text;
use crate::layers::{DiscoveryEncoder, Encoded, Encoder};
use crate::layout::Layout;
use crate::schema::{
    self, Body, Event, FastMessage, FastState, Gate, Item, MatchState, SlowMessage, State,
    StateMessage, Tether,
};
use crate::wire::{Delta, Fast, Layer, Wire};

/// How many ticks of sent fast frames a session's history keeps as baselines, and how long an event stays in a view's
/// frames: 1.6 s (`shared/fast-state.ts`).
const HISTORY_TICKS: u32 = 32;
/// A larger `fast` message goes on the stream: four of the edge's fragments (`shared/fast-state.ts`).
const MAX_DATAGRAM: usize = 1100 * 4;

/// Whose view a session is sent.
#[derive(Clone, Copy, Debug, Eq, Layout, Ord, PartialEq, PartialOrd)]
pub enum Watching {
    Player(#[layout(name = "slot")] u32),
    Dev,
    Spectator,
}

/// A session in a broadcast.
#[derive(Clone, Copy, Debug, Layout)]
pub struct Session {
    /// Node's number for the connection, never used twice.
    pub id: u32,
    pub watching: Watching,
    /// Split between datagrams and the stream.
    pub fast: bool,
    pub json: bool,
    /// The newest fast frame it has acknowledged.
    pub acknowledged: Option<u32>,
}

/// A view by whose it is: a player's by its label, since a place that changes hands starts a new one.
#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub enum ViewKey {
    Player(Rc<str>),
    Dev,
    Spectator,
}

/// The layers, by the bits of the masks here.
const ITEMS: u8 = 1;
const GATES: u8 = 2;
const BODIES: u8 = 4;
const TETHERS: u8 = 8;
const DISCOVERED: u8 = 16;
const SLOW: u8 = ITEMS | GATES | DISCOVERED;

#[derive(Default)]
struct Encoders {
    items: Encoder<Rc<Item>>,
    gates: Encoder<Rc<Gate>>,
    bodies: Encoder<Rc<Body>>,
    tethers: Encoder<Rc<Tether>>,
    discovered: DiscoveryEncoder,
}

/// A view's layers this tick.
struct Layers {
    items: Encoded<Rc<Item>>,
    gates: Encoded<Rc<Gate>>,
    bodies: Encoded<Rc<Body>>,
    tethers: Encoded<Rc<Tether>>,
    discovered: Option<Encoded<u32>>,
}

impl Layers {
    /// The layers whose keyframe a session holding `held` lacks.
    fn missing(&self, held: &[u32; 5]) -> u8 {
        let mut missing = 0;
        for (i, k) in self.keyframes().into_iter().enumerate() {
            if k.is_some_and(|k| held[i] != k) {
                missing |= 1 << i;
            }
        }
        missing
    }

    /// Each layer's keyframe, in the masks' order.
    fn keyframes(&self) -> [Option<u32>; 5] {
        [
            Some(self.items.k()),
            Some(self.gates.k()),
            Some(self.bodies.k()),
            Some(self.tethers.k()),
            self.discovered.as_ref().map(Encoded::k),
        ]
    }

    fn slow(&self, version: u32, whole: u8) -> SlowMessage {
        SlowMessage {
            slow_version: version,
            items: self.items.layer(whole & ITEMS > 0),
            gates: self.gates.layer(whole & GATES > 0),
            discovered: (self.discovered.as_ref()).map(|d| d.layer(whole & DISCOVERED > 0)),
        }
    }
}

/// What a view keeps from tick to tick.
#[derive(Default)]
struct View {
    encoders: Encoders,
    /// The slow layers last sent on the stream, and their version, which rises when what they say does.
    slow: Option<SlowMessage>,
    /// The events its fast frames carry.
    events: Vec<Event>,
}

/// A view's frame this tick.
struct Built {
    state: State,
    layers: Layers,
    revision: u32,
    /// Made when the first session on the view needs them.
    slow_version: Option<u32>,
    fast: Option<Rc<FastState>>,
    /// The `state` messages its sessions share, by the keyframes they carry and whether they are JSON.
    shared: BTreeMap<(u8, bool), Payload>,
}

#[derive(Default)]
struct Held {
    keyframes: [u32; 5],
    slow_version: u32,
    /// The fast frames it was sent, by tick; none for a tick sent twice (a paused room's re-send), since the reader may hold
    /// either.
    history: BTreeMap<u32, Option<Rc<FastState>>>,
}

#[derive(Clone)]
pub struct Payload {
    pub bytes: Rc<Vec<u8>>,
    /// The number other sessions sent the same bytes this tick see; zero for bytes of its own.
    pub shared: u32,
}

/// A message to send, in the order they are given.
pub struct Outgoing {
    pub payload: Payload,
    pub datagram: bool,
    /// Whether it is a `fast` message, and one against a baseline.
    pub fast: bool,
    pub delta: bool,
    then: Taken,
}

/// What a session holds once it has taken a message.
enum Taken {
    Keyframes(u8),
    Slow { version: u32, whole: u8 },
    Fast(u32, Rc<FastState>),
}

#[derive(Default)]
pub struct Delivery {
    version: u32,
    views: BTreeMap<ViewKey, View>,
    sessions: BTreeMap<u32, Held>,
    built: BTreeMap<ViewKey, Built>,
    roster: Vec<(Session, ViewKey)>,
    shared: u32,
    pub outgoing: Vec<Outgoing>,
}

fn match_state(state: &State) -> &MatchState {
    match state {
        State::Live(state) | State::Finished(state) => state,
        State::Waiting(_) => unreachable!("a match has no waiting frame"),
    }
}

fn with(state: &State, change: impl FnOnce(&mut MatchState)) -> State {
    let mut state = state.clone();
    match &mut state {
        State::Live(state) | State::Finished(state) => change(state),
        State::Waiting(_) => unreachable!("a match has no waiting frame"),
    }
    state
}

fn plain<T>(layer: &Layer<T>) -> &Rc<Vec<T>> {
    match layer {
        Layer::Plain(list) => list,
        Layer::Keyed(_) => unreachable!("a view holds its lists whole"),
    }
}

fn message(version: u32, id: u32, record: &impl Wire) -> Rc<Vec<u8>> {
    let mut bytes = Bytes::message(version, id);
    record.write(&mut bytes);
    Rc::new(bytes.out)
}

impl Delivery {
    /// `version` is the wire's.
    pub fn new(version: u32) -> Self {
        Self {
            version,
            ..Self::default()
        }
    }

    /// Starts a tick's broadcast to every session there is, each with its view's key. `view` gives a view's state and its
    /// roster's revision. A view no session holds, and a session no longer here, are forgotten.
    pub fn broadcast(
        &mut self,
        roster: Vec<(Session, ViewKey)>,
        mut view: impl FnMut(&ViewKey, Watching) -> (State, u32),
    ) {
        self.outgoing.clear();
        self.built.clear();
        self.shared = 0;
        let mut fast = BTreeSet::new();
        for (session, key) in &roster {
            if session.fast {
                fast.insert(key.clone());
            }
            if self.built.contains_key(key) {
                continue;
            }
            let (state, revision) = view(key, session.watching);
            let kept = self.views.entry(key.clone()).or_default();
            let layers = kept.encoders.encode(match_state(&state));
            let built = Built {
                state,
                layers,
                revision,
                slow_version: None,
                fast: None,
                shared: BTreeMap::new(),
            };
            self.built.insert(key.clone(), built);
        }
        let built = &self.built;
        self.views.retain(|key, _| built.contains_key(key));
        for (key, view) in &mut self.views {
            // One no longer delivered in two parts, such as a player's resumed on a WebSocket.
            if !fast.contains(key) {
                view.events.clear();
            }
        }
        let here: BTreeSet<u32> = roster.iter().map(|(session, _)| session.id).collect();
        self.sessions.retain(|id, _| here.contains(id));
        self.roster = roster;
    }

    /// Builds what the broadcast's session at `index` is sent, into `outgoing`.
    pub fn build(&mut self, index: usize) {
        self.outgoing.clear();
        let (session, key) = self.roster[index].clone();
        let (Some(view), Some(built)) = (self.views.get_mut(&key), self.built.get_mut(&key)) else {
            unreachable!("a broadcast builds every session's view")
        };
        let held = self.sessions.entry(session.id).or_default();
        let missing = built.layers.missing(&held.keyframes);
        if !session.fast {
            let made = &mut self.shared;
            let shared = &mut built.shared;
            let payload = shared.entry((missing, session.json)).or_insert_with(|| {
                *made += 1;
                let bytes = built
                    .layers
                    .state(&built.state, built.revision, missing)
                    .bytes(self.version, session.json);
                Payload {
                    bytes,
                    shared: *made,
                }
            });
            self.outgoing.push(Outgoing {
                payload: payload.clone(),
                datagram: false,
                fast: false,
                delta: false,
                then: Taken::Keyframes(missing),
            });
            return;
        }
        let version = *built
            .slow_version
            .get_or_insert_with(|| view.slow_version(&built.layers));
        let whole = missing & SLOW;
        if held.slow_version != version || whole > 0 {
            let slow = built.layers.slow(version, whole);
            self.outgoing.push(Outgoing {
                payload: Payload {
                    bytes: message(self.version, schema::SLOW, &slow),
                    shared: 0,
                },
                datagram: false,
                fast: false,
                delta: false,
                then: Taken::Slow { version, whole },
            });
        }
        let now = built
            .fast
            .get_or_insert_with(|| Rc::new(view.fast(&built.state)))
            .clone();
        let was = session
            .acknowledged
            .and_then(|tick| Some((tick, held.history.get(&tick)?.clone()?)));
        let delta = was.is_some();
        let state = match was {
            Some((id, was)) => Delta::Against {
                id,
                was,
                now: now.clone(),
            },
            None => Delta::Whole(now.clone()),
        };
        let fast = FastMessage {
            roster_revision: built.revision,
            slow_version: version,
            state,
        };
        let bytes = message(self.version, schema::FAST, &fast);
        self.outgoing.push(Outgoing {
            datagram: bytes.len() <= MAX_DATAGRAM,
            payload: Payload { bytes, shared: 0 },
            fast: true,
            delta,
            then: Taken::Fast(match_state(&built.state).tick, now),
        });
    }

    /// The session at `index` took the messages built for it whose bits are set in `taken`.
    pub fn delivered(&mut self, index: usize, taken: u32) {
        let (session, key) = &self.roster[index];
        let keyframes = self.built[key].layers.keyframes();
        let held = self.sessions.entry(session.id).or_default();
        for (i, message) in self.outgoing.drain(..).enumerate() {
            if taken & (1 << i) == 0 {
                continue;
            }
            let whole = match message.then {
                Taken::Keyframes(whole) => whole,
                Taken::Slow { version, whole } => {
                    held.slow_version = version;
                    whole
                }
                Taken::Fast(tick, frame) => {
                    let again = held.history.contains_key(&tick);
                    held.history.insert(tick, (!again).then_some(frame));
                    held.history.retain(|&sent, _| sent + HISTORY_TICKS > tick);
                    0
                }
            };
            for (i, k) in keyframes.iter().enumerate() {
                if whole & (1 << i) > 0 {
                    held.keyframes[i] = k.expect("a layer sent whole has a keyframe");
                }
            }
        }
    }
}

impl Encoders {
    fn encode(&mut self, state: &MatchState) -> Layers {
        let (bodies, tethers) = (state.bodies.as_ref(), state.tethers.as_ref());
        let cells = state.own.as_ref().and_then(|own| own.discovered.as_ref());
        // In this order, so keyframes are numbered as they always were.
        Layers {
            items: self.items.encode(plain(&state.items)),
            gates: self.gates.encode(plain(&state.gates)),
            bodies: (self.bodies).encode(plain(bodies.expect("a match draws bodies"))),
            tethers: (self.tethers).encode(plain(tethers.expect("a match draws tethers"))),
            discovered: cells.map(|cells| self.discovered.encode(plain(cells))),
        }
    }
}

impl Layers {
    /// The view with its layers as a session is sent them, `whole` with their keyframes.
    fn state(&self, state: &State, revision: u32, whole: u8) -> StateMessage {
        let state = with(state, |state| {
            state.items = self.items.layer(whole & ITEMS > 0);
            state.gates = self.gates.layer(whole & GATES > 0);
            state.bodies = Some(self.bodies.layer(whole & BODIES > 0));
            state.tethers = Some(self.tethers.layer(whole & TETHERS > 0));
            if let Some(own) = &mut state.own {
                let cells = self.discovered.as_ref();
                own.discovered = cells.map(|cells| cells.layer(whole & DISCOVERED > 0));
            }
            state.roster_revision = revision;
        });
        StateMessage { state }
    }
}

impl StateMessage {
    /// The message as a session's join negotiated.
    pub fn bytes(&self, version: u32, json: bool) -> Rc<Vec<u8>> {
        if json {
            let state = text(self);
            return Rc::new(format!("{{\"type\":\"state\",{}", &state[1..]).into_bytes());
        }
        message(version, schema::STATE, self)
    }
}

impl View {
    /// The slow layers' version this tick. It rises when what they say changes, so a tick that changes no item, gate or
    /// discovery sends none.
    fn slow_version(&mut self, layers: &Layers) -> u32 {
        let last = self.slow.as_ref();
        let version = last.map_or(0, |slow| slow.slow_version);
        let slow = layers.slow(version, 0);
        if last.is_some_and(|last| slow.same(last)) {
            return version;
        }
        let slow_version = version + 1;
        self.slow = Some(SlowMessage {
            slow_version,
            ..slow
        });
        slow_version
    }

    /// The fast part of a view: without its slow layers, rounded, and with the events of its window. Rounded before it is
    /// compared, so a value moving within its quantum sends nothing.
    fn fast(&mut self, state: &State) -> FastState {
        let mut fast = match_state(state).clone();
        fast.items = Layer::default();
        fast.gates = Layer::default();
        if let Some(own) = &mut fast.own {
            own.discovered = None;
        }
        fast.round();
        if let Some(events) = &mut fast.events {
            // What is kept and no longer in the frame is older than all that is.
            let now: BTreeSet<u32> = events.iter().map(|event| event.id).collect();
            self.events
                .retain(|event| !now.contains(&event.id) && event.tick + HISTORY_TICKS > fast.tick);
            self.events.append(events);
            events.clone_from(&self.events);
        }
        match state {
            State::Live(_) => FastState::Live(Fast(fast)),
            _ => FastState::Finished(Fast(fast)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::schema::{BodyKind, Owner, Shape};

    fn body(id: u32, x: f64) -> Rc<Body> {
        Rc::new(Body {
            id,
            kind: BodyKind::Prop,
            shape: Some(Rc::new(Shape::Circle { radius: 6.0 })),
            x,
            y: 0.0,
            angle: 0.0,
            vx: None,
            vy: None,
            generation: 1,
            owner: Owner::Prop {
                prop_id: id,
                profile: None,
                fuse: None,
            },
            discontinuity: None,
        })
    }

    fn state(tick: u32, bodies: Vec<Rc<Body>>) -> State {
        State::Live(MatchState {
            tick,
            hazard_x: 0.0,
            slots: 0,
            exit_slots: Vec::new(),
            contestants_active: 0,
            hunters: None,
            bodies: Some(Layer::Plain(Rc::new(bodies))),
            tethers: Some(Layer::default()),
            hook_flights: None,
            prediction_tethered: None,
            hook_active: None,
            own: None,
            players: Vec::new(),
            items: Layer::default(),
            gates: Layer::default(),
            traps: Vec::new(),
            projectiles: Vec::new(),
            effects: Vec::new(),
            opened_trunks: None,
            lit_stations: None,
            blood: None,
            events: None,
            roster_revision: 0,
        })
    }

    /// Sends the state to a dev session for each of `takes`, which says whether that one takes it. Gives each payload's
    /// shared number and whether it carries the bodies' keyframe.
    fn send(delivery: &mut Delivery, state: &State, takes: &[bool]) -> Vec<(u32, bool)> {
        let session = |id| Session {
            id,
            watching: Watching::Dev,
            fast: false,
            json: true,
            acknowledged: None,
        };
        let roster = (0..takes.len() as u32).map(|id| (session(id), ViewKey::Dev));
        delivery.broadcast(roster.collect(), |_, _| (state.clone(), 1));
        let mut sent = Vec::new();
        for (i, take) in takes.iter().enumerate() {
            delivery.build(i);
            let [message] = &delivery.outgoing[..] else {
                panic!("a view on the stream is one message")
            };
            let text = String::from_utf8(message.payload.bytes.to_vec()).unwrap();
            let bodies = text.split("\"bodies\":").nth(1).unwrap();
            let whole = bodies.split('}').next().unwrap().contains("\"all\":");
            sent.push((message.payload.shared, whole));
            delivery.delivered(i, u32::from(*take));
        }
        sent
    }

    #[test]
    fn a_session_that_missed_a_keyframe_is_sent_it_while_others_share_changes() {
        let mut delivery = Delivery::new(1);
        let first = state(0, vec![body(1, 0.0), body(2, 0.0)]);
        assert_eq!(send(&mut delivery, &first, &[true, true]), [(1, true); 2]);
        let moved = state(1, vec![body(1, 20.0), body(2, 0.0)]);
        // A third arrives, and holds nothing yet.
        let sent = send(&mut delivery, &moved, &[true, true, true]);
        assert_eq!(sent, [(1, false), (1, false), (2, true)]);
        // The bodies turn round, which is a new keyframe, and the first session is not sent it.
        let turned = state(2, vec![body(2, 0.0), body(1, 20.0)]);
        let sent = send(&mut delivery, &turned, &[false, true, true]);
        assert_eq!(sent, [(1, true); 3]);
        let after = state(3, vec![body(2, 9.0), body(1, 20.0)]);
        let sent = send(&mut delivery, &after, &[true, true, true]);
        assert_eq!(sent, [(1, true), (2, false), (2, false)]);
        let sent = send(&mut delivery, &after, &[true, true, true]);
        assert_eq!(sent, [(1, false); 3]);
    }

    #[test]
    fn a_view_nobody_holds_is_forgotten() {
        let mut delivery = Delivery::new(1);
        let first = state(0, vec![body(1, 0.0)]);
        send(&mut delivery, &first, &[true]);
        send(&mut delivery, &first, &[]);
        assert!(delivery.views.is_empty() && delivery.sessions.is_empty());
        assert_eq!(send(&mut delivery, &first, &[true]), [(1, true)]);
    }

    /// Sends the state to one player with datagrams, who has acknowledged `acknowledged` and takes the messages `taken`
    /// marks. Gives each message's size, whether it goes on a datagram, and whether it is against a baseline.
    fn send_fast(
        delivery: &mut Delivery,
        state: &State,
        acknowledged: Option<u32>,
        taken: u32,
    ) -> Vec<(usize, bool, bool)> {
        let session = Session {
            id: 7,
            watching: Watching::Player(0),
            fast: true,
            json: false,
            acknowledged,
        };
        let key = ViewKey::Player("p".into());
        delivery.broadcast(vec![(session, key)], |_, _| (state.clone(), 1));
        delivery.build(0);
        let sent = |m: &Outgoing| (m.payload.bytes.len(), m.datagram, m.delta);
        let sent = delivery.outgoing.iter().map(sent).collect();
        delivery.delivered(0, taken);
        sent
    }

    #[test]
    fn a_fast_frame_is_a_delta_from_one_the_session_took_and_goes_on_the_stream_when_too_large() {
        let mut delivery = Delivery::new(1);
        let crowd = |tick, x| state(tick, (0..400).map(|id| body(id, x)).collect());
        // The slow layers first, then a whole frame of 400 bodies. The session takes only the slow message.
        let sent = send_fast(&mut delivery, &crowd(1, 0.0), None, 0b01);
        let [(_, false, false), (large, false, false)] = sent[..] else {
            panic!("{sent:?}")
        };
        assert!(large > MAX_DATAGRAM);
        // It holds the slow layers now, and never took tick 1, so tick 2 is whole whatever it says it holds.
        let sent = send_fast(&mut delivery, &crowd(2, 0.0), Some(1), 1);
        assert!(matches!(sent[..], [(_, false, false)]), "{sent:?}");
        // Nothing moved since tick 2, which it took.
        let sent = send_fast(&mut delivery, &crowd(3, 0.0), Some(2), 1);
        assert!(matches!(sent[..], [(..100, true, true)]), "{sent:?}");
        // Tick 3 again: the session may hold either of the two, so neither is a baseline.
        send_fast(&mut delivery, &crowd(3, 0.0), Some(2), 1);
        let sent = send_fast(&mut delivery, &crowd(4, 0.0), Some(3), 1);
        assert!(matches!(sent[..], [(_, false, false)]), "{sent:?}");
        // A frame too old to be held any more.
        let sent = send_fast(&mut delivery, &crowd(4 + HISTORY_TICKS, 0.0), Some(4), 1);
        assert!(matches!(sent[..], [(_, _, true)]), "{sent:?}");
        let sent = send_fast(&mut delivery, &crowd(5 + HISTORY_TICKS, 0.0), Some(4), 1);
        assert!(matches!(sent[..], [(_, false, false)]), "{sent:?}");
    }
}
