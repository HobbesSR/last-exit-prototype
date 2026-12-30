//! Deaths add credit, never reroll an open hand. Draw by seat and picks already spent,
//! independent of combat and loot RNG.
use super::*;

const DRAFT: u64 = 0x6472_6166_7400_0000;

/// A card ID names a row of the player's kit deck in shared/gladiator-cards.ts.
/// The last four rows have the same effects in every deck.
pub(crate) mod card {
    pub const AIR_INTAKE: u8 = 0;
    pub const SECOND_PASS: u8 = 1;
    pub const THRUST_VANES: u8 = 2;
    pub const WIDE_EXHAUST: u8 = 3;
    pub const PILOT_RING: u8 = 4;
    pub const BLOWDOWN: u8 = 5;

    pub const INSULATED_TIPS: u8 = 0;
    pub const SPLIT_SEAM: u8 = 1;
    pub const COLD_RETURN: u8 = 2;
    pub const PACKING_SNOW: u8 = 3;
    pub const SNOWBALL: u8 = 4;
    pub const SNAP_THAW: u8 = 5;

    pub const LONG_SPOOL: u8 = 0;
    pub const FEED_PAWL: u8 = 1;
    pub const CHOKE_SLEEVE: u8 = 2;
    pub const BRAKE_SHOES: u8 = 3;
    pub const BREECH_CAM: u8 = 4;
    pub const THROUGH_SHOT: u8 = 5;

    pub const RETURN_SPRING: u8 = 0;
    pub const CROSS_STEP: u8 = 1;
    pub const SHOCK_MOUNT: u8 = 2;
    pub const TRANSFER_PLATE: u8 = 3;
    pub const FLYWHEEL: u8 = 4;
    pub const SCISSOR_STEP: u8 = 5;

    pub const CRASH_CAGE: u8 = 6;
    pub const BLOOD_PUMP: u8 = 7;
    pub const HOT_WIRING: u8 = 8;
    pub const RUNNING_GEAR: u8 = 9;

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

    fn deal(&mut self, seed: u64, id: ActorId) {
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
        // Every hand includes a kit variant and a shared card.
        self.offer.extend_from_slice(&deck[..2]);
        let third = deck[2..]
            .iter()
            .find(|&&id| card::kit(id) != card::kit(deck[0]) || card::kit(id) != card::kit(deck[1]))
            .expect("at least three choices per pool");
        self.offer.push(*third);
    }

    pub(crate) fn choice(&self, token: u32) -> Option<u8> {
        let index = token.checked_sub(1)? as usize;
        if self.banked == 0 || index / 3 != self.cards.len() {
            return None;
        }
        self.offer.get(index % 3).copied()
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
                    hunter.deal(seed, id);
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
        hunter.deal(seed, id);
    }
}
