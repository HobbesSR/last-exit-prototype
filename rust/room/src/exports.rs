//! What Node calls. A [`Room`] follows one match (`LiveMatch`, the core's), which each call that reads it is given.
//!
//! Every call that takes a value reads its words (`layout.rs`) from the room's input buffer.

use std::collections::VecDeque;
use std::rc::Rc;
use std::slice;
use std::sync::LazyLock;

use last_exit_core::tick::codec::LiveMatch;
use last_exit_core::tick::{Inbound, Tick};

use crate::delivery::{Delivery, Session, ViewKey, Watching};
use crate::frames::{ActorShapes, Frame, Frames, MEMBERS, Opening, Recorder};
use crate::ids::WireIds;
use crate::intake::{Held, Intake, SeatChange};
use crate::json::{key, object, text as json};
use crate::layout::{Boundary, Layout, Writer, decode};
use crate::receive::{ClientInput, lead_from, view_lag_from};
use crate::records::{Phase, Seat};
use crate::schema::{self, Event, State, StateMessage};
use crate::yard::{Waiting, YardFrames};

/// How a room starts following a match that has not stepped.
#[derive(Layout)]
pub struct Start {
    pub opening: Opening,
    pub seats: Vec<Seat>,
    /// What is known of each place's connection, in the same order.
    pub held: Vec<Held>,
    /// Whether a player picks where a transit station takes them.
    pub selectable_transit: bool,
    /// The version its messages carry.
    pub wire_version: u32,
    /// How far behind the match a spectator is shown it.
    pub spectator_delay: Tick,
}

/// A tick's broadcast: every session there is, and the revisions of the current roster and of the delayed frame's.
#[derive(Layout)]
pub struct Broadcast {
    pub sessions: Vec<Session>,
    pub revision: u32,
    pub delayed_revision: u32,
}

/// How a room's waiting yard starts, before its match has loaded.
#[derive(Layout)]
pub struct YardStart {
    pub wire_key: Option<Vec<u32>>,
    pub wire_version: u32,
}

/// A room's waiting yard.
pub struct Yard {
    frames: YardFrames,
    wire_version: u32,
    input: Vec<f64>,
    message: Rc<Vec<u8>>,
}

pub struct Room {
    frames: Frames,
    intake: Intake,
    recorder: Recorder,
    delivery: Delivery,
    /// The frame as things stand, until something changes them.
    current: Option<Rc<Frame>>,
    /// The frames remembered for spectators, one a tick, oldest first.
    history: VecDeque<Rc<Frame>>,
    spectator_delay: Tick,
    /// Every place's last view, once the match is gone.
    last: Option<Vec<State>>,
    input: Vec<f64>,
    /// The last text written, and the last short list of numbers.
    text: String,
    words: Vec<u32>,
    /// The last recorded frame's members: each one's number in [`MEMBERS`], and where its text ends, plus one, or zero for a
    /// list that is the last frame's.
    members: Vec<u32>,
}

/// Whose view a caller asks for: 0 the player's at `slot`, 1 the dev view, 2 the delayed spectators'.
fn watching(number: u32, slot: u32) -> Watching {
    match number {
        0 => Watching::Player(slot),
        1 => Watching::Dev,
        _ => Watching::Spectator,
    }
}

impl Room {
    /// The frame as things stand. `game` is none once the match is gone, which keeps its last.
    fn frame(&mut self, game: Option<&LiveMatch>) -> Rc<Frame> {
        if let (None, Some(game)) = (&self.current, game) {
            self.current = Some(Rc::new(self.frames.frame(game, &self.intake)));
        }
        self.current
            .clone()
            .expect("a match that is gone left its last frame")
    }

    /// The newest remembered frame a spectator may be shown, or the oldest there is.
    fn delayed(&mut self, game: Option<&LiveMatch>) -> Rc<Frame> {
        let cutoff = self.frames.tick().saturating_sub(self.spectator_delay);
        let shown = self.history.iter().rev().find(|f| f.tick <= cutoff);
        match shown.or(self.history.front()).cloned() {
            Some(frame) => frame,
            None => self.frame(game),
        }
    }

    fn view(&mut self, game: Option<&LiveMatch>, watching: Watching) -> State {
        let slot = match watching {
            Watching::Player(slot) => slot,
            Watching::Dev => return self.frame(game).directed(self.frames.ids()),
            Watching::Spectator => return self.delayed(game).directed(self.frames.ids()),
        };
        let frame = self.frame(game);
        match (game, &self.last) {
            (Some(game), _) => self.frames.view(game, &frame, slot),
            (None, Some(last)) => last[slot as usize].clone(),
            (None, None) => unreachable!("a match that is gone left its last views"),
        }
    }
}

/// The wire schema's description, and the boundary's, as JSON.
static SCHEMA: LazyLock<String> = LazyLock::new(|| schema::schema().json());
static BOUNDARY: LazyLock<String> = LazyLock::new(|| {
    Boundary::default()
        .root::<Start>(Writer::JavaScript)
        .root::<Vec<Seat>>(Writer::JavaScript)
        .root::<SeatChange>(Writer::JavaScript)
        .root::<ClientInput>(Writer::JavaScript)
        .root::<Event>(Writer::JavaScript)
        .root::<Broadcast>(Writer::JavaScript)
        .root::<YardStart>(Writer::JavaScript)
        .root::<ActorShapes>(Writer::JavaScript)
        .root::<Waiting>(Writer::JavaScript)
        .json()
});
static MEMBER_NAMES: LazyLock<String> = LazyLock::new(|| MEMBERS.join(","));

/// The texts above, by number: `tools/build-core.mjs` reads the first two, and the loader the recorded members' names.
#[unsafe(no_mangle)]
pub extern "C" fn room_text(which: u32) -> *const u8 {
    text(which).as_ptr()
}

#[unsafe(no_mangle)]
pub extern "C" fn room_text_length(which: u32) -> usize {
    text(which).len()
}

fn text(which: u32) -> &'static str {
    match which {
        0 => &SCHEMA,
        1 => &BOUNDARY,
        _ => &MEMBER_NAMES,
    }
}

/// Follows `game`, which has not stepped, from `len` words of a [`Start`]. Null when they do not decode.
///
/// # Safety
/// `game` is live and `words` holds `len` `f64`s.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_new(
    game: *mut LiveMatch,
    words: *const f64,
    len: usize,
) -> *mut Room {
    // SAFETY: the caller's contract.
    let (game, words) = unsafe { (&mut *game, slice::from_raw_parts(words, len)) };
    let Ok(start) = decode::<Start>(words) else {
        return std::ptr::null_mut();
    };
    let actors = start.opening.places.iter().map(|place| place.actor);
    let intake = Intake::new(actors.zip(start.held), start.selectable_transit);
    let seats = start.seats.into_iter().map(Into::into).collect();
    Box::into_raw(Box::new(Room {
        frames: Frames::new(game, start.opening, seats),
        intake,
        recorder: Recorder::default(),
        delivery: Delivery::new(start.wire_version),
        current: None,
        history: VecDeque::new(),
        spectator_delay: start.spectator_delay,
        last: None,
        input: Vec::new(),
        text: String::new(),
        words: Vec::new(),
        members: Vec::new(),
    }))
}

/// # Safety
/// `room` came from `room_new` and is freed once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_free(room: *mut Room) {
    // SAFETY: the caller's contract.
    drop(unsafe { Box::from_raw(room) });
}

/// The input buffer, resized to `words`. Each call may move it.
///
/// # Safety
/// `room` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_input(room: *mut Room, words: usize) -> *mut f64 {
    // SAFETY: the caller's contract.
    let input = unsafe { &mut (*room).input };
    input.resize(words, 0.0);
    input.as_mut_ptr()
}

/// Who holds each roster place now: a list of [`Seat`]s in the input buffer, in roster order. 0 when it does not decode or
/// is not the roster's length.
///
/// # Safety
/// `room` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_seat(room: *mut Room) -> u32 {
    // SAFETY: the caller's contract.
    let room = unsafe { &mut *room };
    match decode::<Vec<Seat>>(&room.input) {
        Ok(seats) if seats.len() == room.frames.places().len() => {
            if room
                .frames
                .seat(seats.into_iter().map(Into::into).collect())
            {
                room.current = None;
            }
            1
        }
        _ => 0,
    }
}

impl Room {
    /// Queues rows for the next tick. False when the match refuses one.
    fn queue(&mut self, game: &mut LiveMatch, rows: impl IntoIterator<Item = Inbound>) -> bool {
        let tick = game.tick() + 1;
        rows.into_iter().all(|row| game.queue(tick, row))
    }
}

/// A client input the protocol has checked, a [`ClientInput`] in the input buffer, from the connection at `slot`. 0 when it is
/// refused: out of order, late, too far ahead, or not one.
///
/// # Safety
/// `room` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_admit(room: *mut Room, slot: u32) -> u32 {
    // SAFETY: the caller's contract.
    let room = unsafe { &mut *room };
    let tick = room.frames.tick();
    decode::<ClientInput>(&room.input)
        .is_ok_and(|input| room.intake.admit(slot, input, tick))
        .into()
}

/// Gives the match the commands its next tick spends. 0 when it refuses one.
///
/// # Safety
/// `room` and `game` are live, and `room` follows `game`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_submit_due(room: *mut Room, game: *mut LiveMatch) -> u32 {
    // SAFETY: the caller's contract.
    let (room, game) = unsafe { (&mut *room, &mut *game) };
    let (ids, stations) = (room.frames.ids(), room.frames.stations());
    let due = room.intake.due(game, ids, stations);
    room.queue(game, due).into()
}

/// The round trip measured for the connection at `slot`, or that it has none, a NaN. 0 when the match refuses what changed.
///
/// # Safety
/// As [`room_submit_due`], and `slot` is a place.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_measured(
    room: *mut Room,
    game: *mut LiveMatch,
    slot: u32,
    round_trip_ms: f64,
) -> u32 {
    // SAFETY: the caller's contract.
    let (room, game) = unsafe { (&mut *room, &mut *game) };
    let rows = room.intake.measured(slot, measured(round_trip_ms));
    room.current = None;
    room.queue(game, rows).into()
}

fn measured(round_trip_ms: f64) -> Option<f64> {
    (!round_trip_ms.is_nan()).then_some(round_trip_ms)
}

/// How far behind the match a client with this round trip sees it, and the lead its stamps get: for measurements taken before
/// a match starts.
#[unsafe(no_mangle)]
pub extern "C" fn room_view_lag_from(round_trip_ms: f64) -> Tick {
    view_lag_from(measured(round_trip_ms))
}

#[unsafe(no_mangle)]
pub extern "C" fn room_lead_from(round_trip_ms: f64) -> Tick {
    lead_from(measured(round_trip_ms))
}

/// A place changes hands, as the [`SeatChange`] in the input buffer says. The match is told unless `recorded` is not 0: a
/// replay gives it the row its recording holds. 0 when it does not decode, or the match refuses it.
///
/// # Safety
/// As [`room_submit_due`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_change_seat(
    room: *mut Room,
    game: *mut LiveMatch,
    recorded: u32,
) -> u32 {
    // SAFETY: the caller's contract.
    let (room, game) = unsafe { (&mut *room, &mut *game) };
    let Ok(change) = decode::<SeatChange>(&room.input) else {
        return 0;
    };
    let Some(place) = room.frames.places().get(change.slot as usize) else {
        return 0;
    };
    let actor = place.actor;
    let row = room.intake.change(change);
    room.frames
        .hand_over(actor, game.tick() + 1, !change.person);
    room.current = None;
    (recorded != 0 || room.queue(game, [row])).into()
}

/// Asks for a dev teleport of the player at `slot` on the next tick. 0 when they are not active or the point is not one, and 2
/// when the match refuses it.
///
/// # Safety
/// As [`room_submit_due`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_teleport(
    room: *mut Room,
    game: *mut LiveMatch,
    slot: u32,
    x: f64,
    y: f64,
) -> u32 {
    // SAFETY: the caller's contract.
    let (room, game) = unsafe { (&mut *room, &mut *game) };
    match room.intake.teleport(game, slot, [x, y]) {
        None => 0,
        Some(row) if room.queue(game, [row]) => 1,
        Some(_) => 2,
    }
}

/// Takes the tick the match has just completed.
///
/// # Safety
/// `room` and `game` are live, and `room` follows `game`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_take(room: *mut Room, game: *const LiveMatch) {
    // SAFETY: the caller's contract.
    let (room, game) = unsafe { (&mut *room, &*game) };
    room.frames.take(game);
    room.intake.acknowledge(game);
    room.current = None;
}

/// The room ended the match, stranding its active contestants when `strand` is not 0.
///
/// # Safety
/// `room` and `game` are live, and `room` follows `game`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_end(room: *mut Room, game: *const LiveMatch, strand: u32) {
    // SAFETY: the caller's contract.
    let (room, game) = unsafe { (&mut *room, &*game) };
    room.frames.end(game, strand != 0);
    room.current = None;
}

/// Puts the [`Event`] in the input buffer on the last completed tick, as if the tick had made it. For scenarios. 0 when it
/// does not decode.
///
/// # Safety
/// `room` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_arrange_event(room: *mut Room) -> u32 {
    // SAFETY: the caller's contract.
    let room = unsafe { &mut *room };
    let Ok(event) = decode::<Event>(&room.input) else {
        return 0;
    };
    room.frames.arrange_event(event);
    room.current = None;
    1
}

/// Writes the current frame's state as a recording stores it, and returns how many members it has. `room_recorded` is their
/// text, and `room_recorded_members` two words for each (`Room::members`).
///
/// # Safety
/// `room` is live, and `game` is the live match it follows, or null once that is gone.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_record(room: *mut Room, game: *const LiveMatch) -> usize {
    // SAFETY: the caller's contract.
    let (room, game) = unsafe { (&mut *room, game.as_ref()) };
    let frame = room.frame(game);
    room.recorder.record(&room.frames, &frame);
    room.members.clear();
    for &(name, end) in &room.recorder.members {
        let end = end.map_or(0, |end| end as u32 + 1);
        room.members.extend([name as u32, end]);
    }
    room.recorder.members.len()
}

/// # Safety
/// `room` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_recorded(room: *const Room) -> *const u8 {
    // SAFETY: the caller's contract.
    unsafe { (*room).recorder.text.as_ptr() }
}

/// # Safety
/// `room` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_recorded_members(room: *const Room) -> *const u32 {
    // SAFETY: the caller's contract.
    unsafe { (*room).members.as_ptr() }
}

/// Keeps the current frame for spectators, in place of one already kept for its tick.
///
/// # Safety
/// `room` is live, and `game` is the live match it follows, or null once that is gone.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_remember(room: *mut Room, game: *const LiveMatch) {
    // SAFETY: the caller's contract.
    let (room, game) = unsafe { (&mut *room, game.as_ref()) };
    let frame = room.frame(game);
    if room.history.back().is_some_and(|f| f.tick == frame.tick) {
        room.history.pop_back();
    }
    room.history.push_back(frame);
    while room.history.len() > room.spectator_delay as usize + 2 {
        room.history.pop_front();
    }
}

/// Starts the [`Broadcast`] in the input buffer. 0 when it does not decode, or watches a place there is not.
///
/// # Safety
/// As [`room_remember`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_broadcast(room: *mut Room, game: *const LiveMatch) -> u32 {
    // SAFETY: the caller's contract.
    let (room, game) = unsafe { (&mut *room, game.as_ref()) };
    let Ok(broadcast) = decode::<Broadcast>(&room.input) else {
        return 0;
    };
    let frames = &room.frames;
    let key = |session: Session| {
        let key = match session.watching {
            Watching::Player(slot) => ViewKey::Player(frames.label_at(slot)?),
            Watching::Dev => ViewKey::Dev,
            Watching::Spectator => ViewKey::Spectator,
        };
        Some((session, key))
    };
    let Some(roster) = broadcast.sessions.into_iter().map(key).collect() else {
        return 0;
    };
    let mut delivery = std::mem::take(&mut room.delivery);
    delivery.broadcast(roster, |_, watching| {
        let revision = match watching {
            Watching::Spectator => broadcast.delayed_revision,
            _ => broadcast.revision,
        };
        (room.view(game, watching), revision)
    });
    room.delivery = delivery;
    1
}

/// Builds what the broadcast's session at `index` is sent, and returns how many messages. `room_words` has five words for
/// each, in sending order: where its bytes are and how many, a number the sessions sent the same bytes share (or 0), whether
/// it goes on a datagram, and 1 for a `fast` message sent whole or 2 for one against a baseline.
///
/// # Safety
/// `room` is live, and `index` is in the broadcast.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_build(room: *mut Room, index: usize) -> usize {
    // SAFETY: the caller's contract.
    let room = unsafe { &mut *room };
    room.delivery.build(index);
    room.words.clear();
    for message in &room.delivery.outgoing {
        let bytes = &message.payload.bytes;
        room.words.extend([
            bytes.as_ptr() as usize as u32,
            bytes.len() as u32,
            message.payload.shared,
            message.datagram.into(),
            u32::from(message.fast) + u32::from(message.delta),
        ]);
    }
    room.delivery.outgoing.len()
}

/// The session at `index` took the messages built for it whose bits are set in `taken`.
///
/// # Safety
/// As [`room_build`], which was called for `index` last.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_delivered(room: *mut Room, index: usize, taken: u32) {
    // SAFETY: the caller's contract.
    unsafe { (*room).delivery.delivered(index, taken) }
}

/// Writes a view's state as JSON to `room_text_written`, and returns its length: for a session's first map, which carries
/// it whole. `watching` and `slot` are a [`Watching`]'s ([`watching`]).
///
/// # Safety
/// As [`room_remember`], and `slot` is a place.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_view(
    room: *mut Room,
    game: *const LiveMatch,
    watching: u32,
    slot: u32,
) -> usize {
    // SAFETY: the caller's contract.
    let (room, game) = unsafe { (&mut *room, game.as_ref()) };
    room.text = json(&room.view(game, self::watching(watching, slot)));
    room.text.len()
}

/// Writes what a map payload shows a viewer as JSON to `room_text_written`, and returns its length: `items` as they are sent
/// and `gates`. A player's items are each at their place. A directed viewer's bodies say where theirs are.
///
/// # Safety
/// As [`room_remember`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_ground(
    room: *mut Room,
    game: *const LiveMatch,
    watching: u32,
) -> usize {
    // SAFETY: the caller's contract.
    let (room, game) = unsafe { (&mut *room, game.as_ref()) };
    let watching = self::watching(watching, 0);
    let frame = match watching {
        Watching::Spectator => room.delayed(game),
        _ => room.frame(game),
    };
    let items = match watching {
        Watching::Player(_) => Rc::new(room.frames.placed_items(&frame)),
        _ => frame.items.sent(room.frames.ids()),
    };
    room.text.clear();
    object(&mut room.text, |out| {
        key(out, "items");
        out.push_str(&json(&items));
        key(out, "gates");
        out.push_str(&json(&frame.gates));
    });
    room.text.len()
}

/// The last text written.
///
/// # Safety
/// `room` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_text_written(room: *const Room) -> *const u8 {
    // SAFETY: the caller's contract.
    unsafe { (*room).text.as_ptr() }
}

/// Whether the match is over, the tick a spectator is shown, then each place's status by its number on the wire: what Node
/// reads of a tick. Returns where they are.
///
/// # Safety
/// As [`room_remember`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_summary(room: *mut Room, game: *const LiveMatch) -> *const u32 {
    // SAFETY: the caller's contract.
    let (room, game) = unsafe { (&mut *room, game.as_ref()) };
    let delayed = room.delayed(game).tick;
    let frame = room.frame(game);
    room.words.clear();
    room.words
        .extend([(frame.phase == Phase::Finished).into(), delayed]);
    let statuses = frame.players.iter().map(|p| p.status as u32);
    room.words.extend(statuses);
    room.words.as_ptr()
}

/// The last short list of numbers written.
///
/// # Safety
/// `room` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_words(room: *const Room) -> *const u32 {
    // SAFETY: the caller's contract.
    unsafe { (*room).words.as_ptr() }
}

/// The match is about to go. Keeps its last frame and every place's last view, for whoever still asks.
///
/// # Safety
/// `room` and `game` are live, and `room` follows `game`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_close(room: *mut Room, game: *const LiveMatch) {
    // SAFETY: the caller's contract.
    let (room, game) = unsafe { (&mut *room, &*game) };
    let frame = room.frame(Some(game));
    let slots = 0..frame.players.len() as u32;
    room.last = Some(
        slots
            .map(|slot| room.frames.view(game, &frame, slot))
            .collect(),
    );
}

/// Starts a waiting yard from a [`YardStart`]'s words, which may be anywhere in memory. Null when they do not decode.
///
/// # Safety
/// `words` holds `length` words.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn yard_new(words: *const f64, length: usize) -> *mut Yard {
    // SAFETY: the caller's contract.
    let words = unsafe { slice::from_raw_parts(words, length) };
    let Ok(start) = decode::<YardStart>(words) else {
        return std::ptr::null_mut();
    };
    Box::into_raw(Box::new(Yard {
        frames: YardFrames::new(WireIds::from_words(start.wire_key.as_deref())),
        wire_version: start.wire_version,
        input: Vec::new(),
        message: Rc::default(),
    }))
}

/// # Safety
/// `yard` came from [`yard_new`], and nothing uses it after.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn yard_free(yard: *mut Yard) {
    // SAFETY: the caller's contract.
    drop(unsafe { Box::from_raw(yard) });
}

/// The yard's input buffer, `words` long.
///
/// # Safety
/// `yard` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn yard_input(yard: *mut Yard, words: usize) -> *mut f64 {
    // SAFETY: the caller's contract.
    let yard = unsafe { &mut *yard };
    yard.input.clear();
    yard.input.resize(words, 0.0);
    yard.input.as_mut_ptr()
}

/// The yard's match has loaded: the input buffer holds its [`ActorShapes`]. 0 when they do not decode.
///
/// # Safety
/// `yard` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn yard_open(yard: *mut Yard) -> u32 {
    // SAFETY: the caller's contract.
    let yard = unsafe { &mut *yard };
    decode(&yard.input).is_ok_and(|shapes| {
        yard.frames.open(shapes);
        true
    }) as u32
}

/// Follows the tick the yard's match has just completed.
///
/// # Safety
/// `yard` and `game` are live, and `yard` follows `game`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn yard_take(yard: *mut Yard, game: *const LiveMatch) {
    // SAFETY: the caller's contract.
    unsafe { (*yard).frames.take(&*game) }
}

/// Someone enters the yard at `slot` on a new connection. Their input starts over.
///
/// # Safety
/// `yard` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn yard_connect(yard: *mut Yard, slot: u32) {
    // SAFETY: the caller's contract.
    unsafe { (*yard).frames.connect(slot) }
}

/// Whoever is at `slot` leaves.
///
/// # Safety
/// `yard` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn yard_leave(yard: *mut Yard, slot: u32) {
    // SAFETY: the caller's contract.
    unsafe { (*yard).frames.leave(slot) }
}

/// A client input for the person at `slot`, as [`room_admit`] takes one. `tick` is the yard's last.
///
/// # Safety
/// `yard` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn yard_admit(yard: *mut Yard, slot: u32, tick: Tick) -> u32 {
    // SAFETY: the caller's contract.
    let yard = unsafe { &mut *yard };
    decode::<ClientInput>(&yard.input)
        .is_ok_and(|input| yard.frames.admit(slot, input, tick))
        .into()
}

/// Spends what everyone last told of (`yard_people`) has queued for the yard's tick: as commands for the match's next tick, or
/// standing still when there is no match yet. 0 when the match refuses one.
///
/// # Safety
/// `yard` is live, and `game` is the live match it follows, or null before that has loaded.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn yard_spend(yard: *mut Yard, game: *mut LiveMatch) -> u32 {
    // SAFETY: the caller's contract.
    unsafe { (*yard).frames.spend(game.as_mut()) }.into()
}

/// Which way the person at `slot` looks while there is no match to say.
///
/// # Safety
/// `yard` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn yard_facing(yard: *const Yard, slot: u32) -> f64 {
    // SAFETY: the caller's contract.
    unsafe { (*yard).frames.facing(slot) }
}

/// Everyone who is there, a [`Waiting`] in the input buffer. 0 when it does not decode.
///
/// # Safety
/// `yard` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn yard_people(yard: *mut Yard) -> u32 {
    // SAFETY: the caller's contract.
    let yard = unsafe { &mut *yard };
    decode(&yard.input).is_ok_and(|waiting| {
        yard.frames.people(waiting);
        true
    }) as u32
}

/// Writes the `state` message for the person at `slot`, as JSON or as the codec's bytes, to `yard_message_bytes`, and returns
/// its length.
///
/// # Safety
/// `yard` is live, and `game` is the live match it follows, or null before that has loaded and once it is gone.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn yard_message(
    yard: *mut Yard,
    game: *const LiveMatch,
    slot: u32,
    revision: u32,
    json: u32,
) -> usize {
    // SAFETY: the caller's contract.
    let (yard, game) = unsafe { (&mut *yard, game.as_ref()) };
    let state = yard.frames.view(game, slot, revision);
    yard.message = StateMessage { state }.bytes(yard.wire_version, json != 0);
    yard.message.len()
}

/// # Safety
/// `yard` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn yard_message_bytes(yard: *const Yard) -> *const u8 {
    // SAFETY: the caller's contract.
    unsafe { (*yard).message.as_ptr() }
}
