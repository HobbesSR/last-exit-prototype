//! Deaths add credit, never reroll an open hand. Draw by seat and picks already spent,
//! independent of combat and loot RNG.
use super::*;

const DRAFT: u64 = 0x6472_6166_7400_0000;

/// IDs overlap across kits. Publish the names alongside the values so the station
/// and predictor can use the same numbers as match intake (22.7).
pub(crate) mod card {
    macro_rules! cards {
        ($($name:ident = $id:literal),+ $(,)?) => {
            $(pub const $name: u8 = $id;)+
            pub const IDS: &[(&str, u8)] = &[
                $((concat!("CARD_", stringify!($name)), $name)),+
            ];
        };
    }

    cards! {
        AIR_INTAKE = 0,
        SECOND_PASS = 1,
        THRUST_VANES = 2,
        WIDE_EXHAUST = 3,
        PILOT_RING = 4,
        BLOWDOWN = 5,

        INSULATED_TIPS = 0,
        SPLIT_SEAM = 1,
        COLD_RETURN = 2,
        PACKING_SNOW = 3,
        SNOWBALL = 4,
        SNAP_THAW = 5,

        LONG_SPOOL = 0,
        FEED_PAWL = 1,
        CHOKE_SLEEVE = 2,
        BRAKE_SHOES = 3,
        BREECH_CAM = 4,
        THROUGH_SHOT = 5,

        RETURN_SPRING = 0,
        CROSS_STEP = 1,
        SHOCK_MOUNT = 2,
        TRANSFER_PLATE = 3,
        FLYWHEEL = 4,
        SCISSOR_STEP = 5,

        CRASH_CAGE = 6,
        BLOOD_PUMP = 7,
        HOT_WIRING = 8,
        RUNNING_GEAR = 9,
    }

    pub fn kit(id: u8) -> bool {
        id < CRASH_CAGE
    }
}

impl Hunter {
    pub fn rank(&self, card: u8) -> f64 {
        self.cards.iter().filter(|&&id| id == card).count() as f64
    }

    pub(super) fn power(&self, tuning: &GladiatorTuning) -> f64 {
        1.0 + self
            .cards
            .iter()
            .map(|&id| tuning.card_power[usize::from(id)])
            .sum::<f64>()
    }

    fn deal(&mut self, seed: u64, id: ActorId, choices: Option<u32>) {
        self.offer.clear();
        if self.banked == 0 {
            return;
        }
        let mut deck = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
        deck.sort_by_cached_key(|&card| {
            (
                contest_score(
                    seed,
                    self.cards.len() as Tick,
                    DRAFT ^ actor_word(id),
                    u64::from(card),
                ),
                card,
            )
        });
        // Reserve the last draw for the missing pool. If both are present,
        // take the next card in deck order, as in the original three-card deal.
        let (first, rest) = deck.split_at(choices.unwrap_or(DRAFT_COLUMNS) as usize - 1);
        self.offer.extend_from_slice(first);
        let last = rest
            .iter()
            .find(|&&id| first.iter().any(|&other| card::kit(id) != card::kit(other)))
            .expect("both pools have more cards than a hand can contain");
        self.offer.push(*last);
    }

    pub(crate) fn choice(&self, token: u32) -> Option<u8> {
        let index = token.checked_sub(1)?;
        if self.banked == 0 || (index / DRAFT_COLUMNS) as usize != self.cards.len() {
            return None;
        }
        self.offer.get((index % DRAFT_COLUMNS) as usize).copied()
    }

    pub(super) fn cooldown(&self, kit: Kit, base: Tick, ultimate: bool) -> Tick {
        let mut rate = 1.0 + self.rank(card::HOT_WIRING) * 0.16;
        if !ultimate {
            let specific = match kit {
                Kit::Pyromaniac => self.rank(card::SECOND_PASS),
                Kit::Brawler => self.rank(card::CROSS_STEP),
                _ => 0.0,
            };
            rate += specific * 0.18;
        }
        (f64::from(base) / rate).round().max(1.0) as Tick
    }
}

impl Roster {
    pub(crate) fn bank(&self, state: &mut State, seed: u64, deaths: &[Elimination]) {
        let earned = deaths
            .iter()
            .filter(|d| d.actor.kind == ActorKind::Contestant)
            .count() as u32;
        if earned == 0 {
            return;
        }
        for (&id, actor) in &mut state.actors {
            if let Some(hunter) = &mut actor.hunter {
                hunter.banked += earned;
                if hunter.offer.is_empty() {
                    hunter.deal(seed, id, self.tuning.draft_choices);
                }
            }
        }
    }

    /// An extra copy levels the stats. Each variant unlocks on its first pick.
    pub(crate) fn pick(&self, actor: &mut Actor, id: ActorId, seed: u64, token: u32) {
        let Some(hunter) = &mut actor.hunter else {
            return;
        };
        let Some(card) = hunter.choice(token) else {
            return;
        };
        hunter.banked -= 1;
        hunter.cards.push(card);
        let hp = self.tuning.card_health[usize::from(card)];
        actor.vitals.grow(hp, hp);
        hunter.deal(seed, id, self.tuning.draft_choices);
    }
}
