//! What Node calls. A [`Room`] follows one match (`LiveMatch`, the core's), which each call that reads it is given.
//!
//! Every call that takes a value reads its words (`layout.rs`) from the room's input buffer.

use std::slice;
use std::sync::LazyLock;

use last_exit_core::tick::codec::LiveMatch;
use last_exit_core::tick::{ActorId, Tick, actor_from_word};

use crate::frames::{Frames, MEMBERS, Opening, Recorder};
use crate::layout::{Boundary, Layout, Writer, decode};
use crate::records::Seat;
use crate::schema::{self, Event};

/// How a room starts following a match that has not stepped.
#[derive(Layout)]
pub struct Start {
    pub opening: Opening,
    pub seats: Vec<Seat>,
}

pub struct Room {
    frames: Frames,
    recorder: Recorder,
    input: Vec<f64>,
    /// The last recorded frame's members: each one's number in [`MEMBERS`], and where its text ends, plus one, or zero for a
    /// list that is the last frame's.
    members: Vec<u32>,
}

/// The wire schema's description, and the boundary's, as JSON.
static SCHEMA: LazyLock<String> = LazyLock::new(|| schema::schema().json());
static BOUNDARY: LazyLock<String> = LazyLock::new(|| {
    Boundary::default()
        .root::<Start>(Writer::JavaScript)
        .root::<Vec<Seat>>(Writer::JavaScript)
        .root::<Event>(Writer::JavaScript)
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
    let seats = start.seats.into_iter().map(Into::into).collect();
    Box::into_raw(Box::new(Room {
        frames: Frames::new(game, start.opening, seats),
        recorder: Recorder::default(),
        input: Vec::new(),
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
            room.frames
                .seat(seats.into_iter().map(Into::into).collect());
            1
        }
        _ => 0,
    }
}

/// The match queued a change of `actor`'s seat for `tick`: to a bot, or to a person. 0 for an unknown actor.
///
/// # Safety
/// `room` is live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_hand_over(
    room: *mut Room,
    actor: f64,
    tick: Tick,
    to_bot: u32,
) -> u32 {
    // SAFETY: the caller's contract.
    let frames = unsafe { &mut (*room).frames };
    let known = |actor: &ActorId| frames.slot_of(*actor).is_some();
    let Some(actor) = actor_from_word(actor as u64).filter(known) else {
        return 0;
    };
    frames.hand_over(actor, tick, to_bot != 0);
    1
}

/// Takes the tick the match has just completed.
///
/// # Safety
/// `room` and `game` are live, and `room` follows `game`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_take(room: *mut Room, game: *const LiveMatch) {
    // SAFETY: the caller's contract.
    unsafe { (*room).frames.take(&*game) }
}

/// The room ended the match, stranding its active contestants when `strand` is not 0.
///
/// # Safety
/// `room` and `game` are live, and `room` follows `game`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_end(room: *mut Room, game: *const LiveMatch, strand: u32) {
    // SAFETY: the caller's contract.
    unsafe { (*room).frames.end(&*game, strand != 0) }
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
    1
}

/// Writes the current frame's state as a recording stores it, and returns how many members it has. `room_recorded` is their
/// text, and `room_recorded_members` two words for each (`Room::members`).
///
/// # Safety
/// `room` and `game` are live, and `room` follows `game`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn room_record(room: *mut Room, game: *const LiveMatch) -> usize {
    // SAFETY: the caller's contract.
    let (room, game) = unsafe { (&mut *room, &*game) };
    let frame = room.frames.frame(game);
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
