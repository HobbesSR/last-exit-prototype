//! What a connection's client sends, from its arrival to the tick that spends it (24 "Tick-stamped input", 27.3).
//!
//! A tick spends at most one input. That is what makes reconciliation exact: the client applies each input once to its
//! prediction, so the server must apply it once too.
//!
//! - **An input names the tick it is for** (#1096). It waits here until that tick, so the client's clock decides when it
//!   lands, not the network. One that arrives after its tick has run is late and is refused. One too far ahead is refused
//!   too, and how far that is comes from the round trip the server measured, never from the client.
//! - **Each tick reports its margin:** how many ticks early the worst arrival before it was. The client steers its send
//!   rate by that (`shared/input-clock.ts`).
//! - **An input without a stamp** is spent on the next tick, in arrival order. Only tests, tools and scenarios send one: the
//!   wire requires a stamp. The two are not mixed for one connection.
//! - **The core spends, holds and acknowledges.** Only the input the next tick spends leaves here, as that tick's command, so
//!   a seat change, a newer input or an overflow never meets a command already in the core.
//!
//! Nothing here knows whose the connection is, or whether the match has room for what the input asks.

use std::collections::VecDeque;

use last_exit_core::tick::{DropAmmo, MAX_REWIND_TICKS, Tick};

use crate::layout::Layout;

const TICK_MS: f64 = 50.0;
/// How many ticks of frames a client holds before it draws them.
pub const INTERPOLATION_DELAY: Tick = 2;
/// Unstamped inputs held for a connection. Beyond this the sender is outrunning the tick.
const MAX_DEPTH: usize = 4;
/// The lead every connection gets before its round trip is added: jitter and the client's target margin.
pub const BASE_LEAD: Tick = 4;
/// The largest round trip the server measures (`MAX_RTT_MS`, `server/latency.js`).
const MAX_ROUND_TRIP_MS: f64 = 400.0;
/// Round trips of lead granted on top of the base.
pub const LEAD_ROUND_TRIPS: Tick = 3;
/// The lead for a connection with no measurement yet, and the most any measurement grants (1.4 s).
pub const MAX_LEAD: Tick = BASE_LEAD + LEAD_ROUND_TRIPS * (MAX_ROUND_TRIP_MS / TICK_MS) as Tick;
/// The largest sequence number accepted, and the largest margin reported: what a frame carries them in. An honest client
/// reaches neither.
const LARGEST: i32 = i32::MAX - 1;

/// How many ticks ahead of the next tick a stamp may be, from a round trip the server measured itself, or the most it grants
/// while there is none.
///
/// Three round trips. A reliable socket that loses a packet holds everything behind it for about one and a half (42.48),
/// and a lossy link keeps the client's clock well ahead to ride that out. At two, a poor link's stamps overran the bound 2 to
/// 5% of the time, at three 0.1 to 0.2%. A lead buys a client nothing but its own delay, so this bounds the buffer rather
/// than a cheat.
pub fn lead_from(round_trip_ms: Option<f64>) -> Tick {
    match round_trip_ms {
        Some(ms) if ms.is_finite() && ms >= 0.0 => {
            let trips = (ms.min(MAX_ROUND_TRIP_MS) / TICK_MS).ceil() as Tick;
            BASE_LEAD + LEAD_ROUND_TRIPS * trips
        }
        _ => MAX_LEAD,
    }
}

/// How far behind the match a client sees it: half its round trip, and the frames it holds before it draws. A shot is judged
/// that far back (`tick/rewind.rs`), up to the frames the core keeps.
pub fn view_lag_from(round_trip_ms: Option<f64>) -> Tick {
    match round_trip_ms {
        Some(ms) if ms > 0.0 => {
            let trip = (ms / 2.0 / TICK_MS).round();
            (trip + f64::from(INTERPOLATION_DELAY)).min(MAX_REWIND_TICKS as f64) as Tick
        }
        _ => 0,
    }
}

/// What a client names to interact with. Whether it is on the map is settled when the input is spent.
#[derive(Clone, Debug, Layout, PartialEq)]
pub enum ClientTarget {
    Extraction,
    Gate(#[layout(name = "gateIdx")] u64),
    Station(#[layout(name = "id")] String),
    /// By its outward ID.
    Item(#[layout(name = "id")] u32),
    Container(#[layout(name = "id")] u32),
    /// Sent malformed. The core rejects the interact, so the player learns why.
    Unresolved,
}

/// A client's input once the protocol has checked and clamped its fields (`sanitizeInput`, `shared/client-input.ts`).
#[derive(Clone, Debug, Layout, PartialEq)]
pub struct ClientInput {
    pub seq: u64,
    pub tick: Option<u64>,
    pub x: f64,
    pub y: f64,
    pub aim: f64,
    pub attack: bool,
    pub skill: bool,
    pub interact: bool,
    pub drop: bool,
    pub reload: bool,
    #[layout(optional)]
    pub ultimate: bool,
    #[layout(optional)]
    pub recover: bool,
    #[layout(optional)]
    pub station_open: bool,
    pub draft: Option<u32>,
    pub slot: Option<u8>,
    pub move_slot: Option<[u8; 2]>,
    pub drop_ammo: Option<DropAmmo>,
    pub transit: Option<String>,
    pub target: Option<ClientTarget>,
}

/// One connection's input.
#[derive(Clone, Debug, Default)]
pub struct Receiver {
    /// The next sequence number it may send: one past the last that arrived, spent or not.
    next: u64,
    queue: VecDeque<ClientInput>,
    /// The worst margin that arrived since the last tick, and the one the last tick reports.
    arriving: Option<i32>,
    pub margin: Option<i32>,
    /// The lead its measured round trip grants.
    pub lead: Option<Tick>,
    /// One past the last sequence number a tick has spent: zero before any.
    pub consumed: u32,
    /// How many ticks its active player has gone without a new input; none for a place nobody has held.
    pub stalled: Option<u32>,
}

impl Receiver {
    /// A connection that has sent nothing: a join or a resume never spends what the one before it queued.
    pub fn fresh() -> Self {
        Self {
            stalled: Some(0),
            ..Self::default()
        }
    }

    /// Queues an input, `tick` being the last that has run. False when it is refused: out of order, late, or too far ahead.
    /// What it tells of the connection counts even then.
    pub fn admit(&mut self, input: ClientInput, tick: Tick) -> bool {
        if input.seq < self.next || input.seq > LARGEST as u64 {
            return false;
        }
        self.next = input.seq + 1;
        let Some(stamp) = input.tick else {
            self.queue.push_back(input);
            // The newest is the closest to what the player now intends, so the oldest goes.
            while self.queue.len() > MAX_DEPTH {
                self.queue.pop_front();
            }
            return true;
        };
        let margin = stamp as i64 - (i64::from(tick) + 1);
        let reported = margin.clamp(-i64::from(LARGEST), LARGEST.into()) as i32;
        self.arriving = Some(self.arriving.map_or(reported, |worst| worst.min(reported)));
        if margin < 0 || margin > self.lead.unwrap_or(MAX_LEAD).into() {
            return false;
        }
        // A newer input replaces whatever is queued for its tick or later, as from a client whose clock stepped back, so
        // spending still follows sequence order. One whose tick has run goes too: nothing takes a player's input while they
        // are out, so it would otherwise pile up for the rest of the match.
        let last = u64::from(tick);
        self.queue
            .retain(|queued| queued.tick.is_some_and(|at| at > last && at < stamp));
        self.queue.push_back(input);
        true
    }

    /// Takes the input `tick` spends, if there is one: stamped for it, or the oldest without a stamp. One whose tick ran
    /// without spending it, because the player was not active then, goes unspent.
    pub fn take(&mut self, tick: Tick) -> Option<ClientInput> {
        let tick = u64::from(tick);
        while (self.queue.front()).is_some_and(|head| head.tick.is_some_and(|at| at < tick)) {
            self.queue.pop_front();
        }
        let due = |head: &mut ClientInput| head.tick.is_none_or(|at| at == tick);
        self.queue.pop_front_if(due)
    }

    /// The tick is over, and `consumed` is one past the last sequence number spent for this connection's player.
    pub fn acknowledge(&mut self, consumed: u32, active: bool) {
        if consumed != self.consumed {
            self.stalled = Some(0);
        } else if active {
            self.stalled = Some(self.stalled.unwrap_or(0) + 1);
        }
        self.consumed = consumed;
        self.margin = self.arriving.take();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(seq: u64, tick: Option<u64>) -> ClientInput {
        ClientInput {
            seq,
            tick,
            x: 0.0,
            y: 0.0,
            aim: 0.0,
            attack: false,
            skill: false,
            interact: false,
            drop: false,
            reload: false,
            ultimate: false,
            recover: false,
            station_open: false,
            draft: None,
            slot: None,
            move_slot: None,
            drop_ammo: None,
            transit: None,
            target: None,
        }
    }
    fn spent(receiver: &mut Receiver, tick: Tick) -> Option<u64> {
        receiver.take(tick).map(|input| input.seq)
    }

    #[test]
    fn unstamped_inputs_are_spent_one_a_tick_in_order_and_the_oldest_overflow() {
        let mut r = Receiver::fresh();
        for seq in 0..6 {
            assert!(r.admit(input(seq, None), 0));
        }
        assert!(!r.admit(input(5, None), 0), "a repeat");
        let spent: Vec<_> = (1..=5).map(|tick| spent(&mut r, tick)).collect();
        assert_eq!(spent, [Some(2), Some(3), Some(4), Some(5), None]);
    }

    #[test]
    fn a_stamped_input_waits_for_its_tick_and_no_other() {
        let mut r = Receiver::fresh();
        assert!(r.admit(input(0, Some(12)), 9));
        assert_eq!(spent(&mut r, 11), None);
        assert_eq!(spent(&mut r, 12), Some(0));
        assert!(r.admit(input(1, Some(14)), 12));
        assert_eq!(spent(&mut r, 15), None, "its tick has run");
        assert_eq!(spent(&mut r, 14), None, "and it is gone");
    }

    #[test]
    fn input_nobody_takes_does_not_pile_up() {
        let mut r = Receiver::fresh();
        for tick in 0..1000 {
            assert!(r.admit(input(tick, Some(tick + 3)), tick as Tick));
            assert!(r.queue.len() <= 3);
        }
        assert_eq!(
            spent(&mut r, 1001),
            Some(998),
            "what is still to come stays"
        );
    }

    #[test]
    fn late_and_far_stamps_are_refused_and_still_reported() {
        let mut r = Receiver::fresh();
        r.lead = Some(lead_from(Some(40.0)));
        assert_eq!(r.lead, Some(7));
        assert!(!r.admit(input(0, Some(10)), 10), "late");
        assert!(!r.admit(input(1, Some(19)), 10), "past the lead");
        assert!(r.admit(input(2, Some(18)), 10), "the lead itself");
        assert!(
            !r.admit(input(1, Some(12)), 10),
            "a refused one still arrived"
        );
        r.acknowledge(0, true);
        assert_eq!((r.margin, r.stalled, r.consumed), (Some(-1), Some(1), 0));
        r.acknowledge(3, true);
        assert_eq!((r.margin, r.stalled, r.consumed), (None, Some(0), 3));
        r.acknowledge(3, false);
        assert_eq!(r.stalled, Some(0), "only an active player stalls");
    }

    #[test]
    fn a_newer_input_replaces_what_is_queued_for_its_tick_or_later() {
        let mut r = Receiver::fresh();
        for (seq, tick) in [(0, 1), (1, 2), (2, 3), (3, 2)] {
            assert!(r.admit(input(seq, Some(tick)), 0));
        }
        let spent: Vec<_> = (1..=3).map(|tick| spent(&mut r, tick)).collect();
        assert_eq!(spent, [Some(0), Some(3), None]);
    }

    #[test]
    fn numbers_no_honest_client_reaches_are_refused_and_change_nothing_else() {
        let mut r = Receiver::fresh();
        assert!(!r.admit(input(1 << 40, Some(2)), 0));
        assert!(!r.admit(input(0, Some(1 << 40)), 0));
        r.acknowledge(0, true);
        assert_eq!(r.margin, Some(LARGEST));
        assert!(r.admit(input(1, Some(2)), 0));
    }

    #[test]
    fn a_lead_grows_with_the_round_trip_to_a_bound() {
        assert_eq!(MAX_LEAD, 28);
        let leads = [0.0, 1.0, 50.0, 51.0, 400.0, 9000.0].map(|ms| lead_from(Some(ms)));
        assert_eq!(leads, [4, 7, 7, 10, 28, 28]);
        for unmeasured in [None, Some(f64::NAN), Some(-1.0)] {
            assert_eq!(lead_from(unmeasured), MAX_LEAD);
            assert_eq!(view_lag_from(unmeasured), 0);
        }
        let lags = [0.0, 40.0, 60.0, 9000.0].map(|ms| view_lag_from(Some(ms)));
        assert_eq!(lags, [0, 2, 3, 10]);
    }
}
