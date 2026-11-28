//! The game's players as the core keeps them (#1214, docs/27 "The state flip", step 6c).
//!
//! One store per world, in roster order, that runs read and write in place of rows of their own.
//! Until the remaining standalone adapters retire, the adapter uploads the store from JavaScript's
//! records before each call (`shared/simulation/player-store.ts`), and the store reports writes
//! back to those records.
use crate::action_types::Item;

/// A player's fixed row (`Row`): role (0 contestant), status (0 active), kit, x, y, heading, hp,
/// maxHp, shield, level, cooldown, attackCd, stun, rank in ID order, view lag (0 when unset).
pub const PLAYER_ROW: usize = 15;

/// A player's packed fields (`PLAYER_ROW` words).
#[derive(Clone, Copy)]
pub(crate) struct Row {
    pub(crate) role: f64,
    pub(crate) status: f64,
    pub(crate) kit: f64,
    pub(crate) x: f64,
    pub(crate) y: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) heading: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) hp: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) max_hp: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) shield: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) level: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) cooldown: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) attack_cd: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) stun: f64,
    pub(crate) rank: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) lag: f64,
}

impl Row {
    /// One packed row (`PLAYER_ROW` words).
    pub(crate) fn read(a: &[f64]) -> Row {
        Row {
            role: a[0],
            status: a[1],
            kit: a[2],
            x: a[3],
            y: a[4],
            heading: a[5],
            hp: a[6],
            max_hp: a[7],
            shield: a[8],
            level: a[9],
            cooldown: a[10],
            attack_cd: a[11],
            stun: a[12],
            rank: a[13],
            lag: a[14],
        }
    }
}

/// Words of `Extra` uploaded: respawnAt, transit arriveAt, the transit's destination station index (-1 none), railCd,
/// cloak, revealed, boost, the actor's world key (`actor:<id>`) and its hook's (`hook:<id>`, #1214 stage 6d.4), and its
/// kills (6e.2, the kill credit an elimination inside a run reads), and whether it is a bot and has a discovery memory
/// (6e.4, which phase 6 reads). An absent field is NaN.
pub const EXTRA_ROW: usize = 12;
/// Words per heard cue (`HeardCue`: x, y, tick, until), after each player's carried items in the upload (6e.4).
pub const CUE: usize = 4;
/// Words per player uploaded: `Row` (`PLAYER_ROW` words), `movedThisTick` (0 when unset), then `Extra`.
pub const STORE_ROW: usize = PLAYER_ROW + 1 + EXTRA_ROW;

/// Words of a player's equipment header in the upload, after every player's fixed row: `selectedSlot` (NaN absent),
/// `weapon`, `keys`, `charging` (the charger's index, -1 none, -2 an unknown charger), the inventory's length (-1 none),
/// whether reserves follow and their three families, whether a reload follows and its slot, instance and until. The
/// inventory's items follow, ten words each (`action_types::Item`; -1 first for an empty slot).
pub const EQUIP_HEAD: usize = 13;
/// Words per carried item (`action_types::Item::row`).
pub const ITEM_ROW: usize = 10;

/// A player's equipment (#1214 stage 6c.3c.1). Items keep their absence mask, so the records' key order survives. Each
/// item's token names the record that mirrors it (6c.3c.2): the upload numbers the carried records in roster and slot
/// order in the upload.
#[derive(Clone, Default)]
pub(crate) struct Equip {
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) selected: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) weapon: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) keys: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) charging: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) inventory: Option<Vec<Option<Item>>>,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) reserves: Option<[f64; 3]>,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) reload: Option<[f64; 3]>,
}

/// An empty slot's row, as `appendItem` writes it.
#[cfg(test)]
const EMPTY_ROW: [f64; ITEM_ROW] = [
    -1.0,
    f64::NAN,
    f64::NAN,
    f64::NAN,
    f64::NAN,
    f64::NAN,
    f64::NAN,
    f64::NAN,
    f64::NAN,
    63.0,
];

/// One inventory row as the adapters write it: `None` for an empty slot.
fn item(row: &[f64]) -> Option<Item> {
    (row[0] != -1.0).then(|| Item::read(row))
}

/// The fields phase 1 reads beyond `Row`.
#[derive(Clone, Copy, Default)]
pub(crate) struct Extra {
    pub(crate) respawn_at: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) arrive_at: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) destination: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) rail_cd: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) cloak: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) revealed: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) boost: f64,
    pub(crate) key: f64,
    /// The world key of this player's hook (`hook:<id>`), interned by JavaScript, so the core names a hook it launches
    /// with the key JavaScript's table holds.
    pub(crate) hook_key: f64,
    /// `kills`, which the kill credit counts on (6e.2).
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) kills: f64,
    /// Whether the player is a bot, and whether it holds a discovery memory (`p.discovery`): phase 6 reads both (6e.4).
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) bot: f64,
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) discovery: f64,
}

#[derive(Default)]
pub struct Players {
    /// Each player's fields, in roster order.
    pub(crate) rows: Vec<Row>,
    /// Each player's `movedThisTick`, in roster order.
    pub(crate) moved: Vec<f64>,
    /// Each player's further fields, in roster order.
    pub(crate) extra: Vec<Extra>,
    /// Each player's equipment, in roster order.
    pub(crate) equip: Vec<Equip>,
    /// The cues each player heard (`p.heard`), in roster order (#1214 stage 6e.4): phase 3 reads and writes them.
    pub(crate) heard: Vec<Vec<[f64; CUE]>>,
    input: Vec<f64>,
}

impl Players {
    /// The upload buffer, resized to `words`: every player's fixed row, then each one's equipment.
    pub fn input(&mut self, words: usize) -> &mut [f64] {
        self.input.resize(words, 0.0);
        &mut self.input
    }

    /// Replace the store with the uploaded rows.
    pub fn load(&mut self, count: usize) {
        assert!(
            self.input.len() >= count * STORE_ROW,
            "the upload holds every player"
        );
        self.rows.clear();
        self.moved.clear();
        self.extra.clear();
        self.equip.clear();
        self.heard.clear();
        let mut at = count * STORE_ROW;
        for _ in 0..count {
            let h = &self.input[at..at + EQUIP_HEAD];
            at += EQUIP_HEAD;
            let inventory = (h[4] >= 0.0).then(|| {
                let items = (0..h[4] as usize)
                    .map(|k| item(&self.input[at + k * ITEM_ROW..at + (k + 1) * ITEM_ROW]))
                    .collect();
                at += h[4] as usize * ITEM_ROW;
                items
            });
            let cues = self.input[at] as usize;
            self.heard.push(
                self.input[at + 1..at + 1 + cues * CUE]
                    .as_chunks::<CUE>()
                    .0
                    .to_vec(),
            );
            at += 1 + cues * CUE;
            self.equip.push(Equip {
                selected: h[0],
                weapon: h[1],
                keys: h[2],
                charging: h[3],
                inventory,
                reserves: (h[5] != 0.0).then_some([h[6], h[7], h[8]]),
                reload: (h[9] != 0.0).then_some([h[10], h[11], h[12]]),
            });
        }
        assert_eq!(
            at,
            self.input.len(),
            "the upload ends with the last equipment"
        );
        for row in self.input[..count * STORE_ROW].as_chunks::<STORE_ROW>().0 {
            self.rows.push(Row::read(&row[..PLAYER_ROW]));
            self.moved.push(row[PLAYER_ROW]);
            let e = &row[PLAYER_ROW + 1..];
            self.extra.push(Extra {
                respawn_at: e[0],
                arrive_at: e[1],
                destination: e[2],
                rail_cd: e[3],
                cloak: e[4],
                revealed: e[5],
                boost: e[6],
                key: e[7],
                hook_key: e[8],
                kills: e[9],
                bot: e[10],
                discovery: e[11],
            });
        }
    }

    /// The store in the upload's layout, written into the upload buffer, for tests that hold it equal to a fresh upload.
    #[cfg(test)]
    pub fn dump(&mut self) -> &[f64] {
        let mut words = std::mem::take(&mut self.input);
        words.clear();
        for ((r, e), &moved) in self.rows.iter().zip(&self.extra).zip(&self.moved) {
            words.extend_from_slice(&[
                r.role,
                r.status,
                r.kit,
                r.x,
                r.y,
                r.heading,
                r.hp,
                r.max_hp,
                r.shield,
                r.level,
                r.cooldown,
                r.attack_cd,
                r.stun,
                r.rank,
                r.lag,
                moved,
                e.respawn_at,
                e.arrive_at,
                e.destination,
                e.rail_cd,
                e.cloak,
                e.revealed,
                e.boost,
                e.key,
                e.hook_key,
                e.kills,
                e.bot,
                e.discovery,
            ]);
        }
        for (q, cues) in self.equip.iter().zip(&self.heard) {
            let (res, rel) = (q.reserves.unwrap_or([0.0; 3]), q.reload.unwrap_or([0.0; 3]));
            words.extend_from_slice(&[
                q.selected,
                q.weapon,
                q.keys,
                q.charging,
                q.inventory.as_ref().map_or(-1.0, |i| i.len() as f64),
                if q.reserves.is_some() { 1.0 } else { 0.0 },
                res[0],
                res[1],
                res[2],
                if q.reload.is_some() { 1.0 } else { 0.0 },
                rel[0],
                rel[1],
                rel[2],
            ]);
            for slot in q.inventory.iter().flatten() {
                words.extend_from_slice(&slot.as_ref().map_or(EMPTY_ROW, Item::row));
            }
            words.push(cues.len() as f64);
            words.extend(cues.iter().flatten());
        }
        self.input = words;
        &self.input
    }

    pub fn len(&self) -> usize {
        self.extra.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_upload_replaces_the_store_in_roster_order() {
        let mut players = Players::default();
        // Two fixed rows, then the first player's equipment with one weapon and an empty slot, the second's with none,
        // each ending with an empty list of heard cues.
        let words = 2 * STORE_ROW + EQUIP_HEAD + 2 * ITEM_ROW + 1 + EQUIP_HEAD + 1;
        let input = players.input(words);
        for (i, word) in input[..2 * STORE_ROW].iter_mut().enumerate() {
            *word = i as f64;
        }
        let first = 2 * STORE_ROW;
        input[first..first + EQUIP_HEAD].copy_from_slice(&[
            1.0, 2.0, 3.0, -1.0, 2.0, 1.0, 4.0, 5.0, 6.0, 0.0, 0.0, 0.0, 0.0,
        ]);
        let items = first + EQUIP_HEAD;
        input[items..items + ITEM_ROW].copy_from_slice(&[
            0.0,
            1.0,
            7.0,
            f64::NAN,
            f64::NAN,
            9.0,
            9.0,
            1.0,
            0.0,
            6.0,
        ]);
        input[items + ITEM_ROW..items + 2 * ITEM_ROW].copy_from_slice(&EMPTY_ROW);
        let second = items + 2 * ITEM_ROW + 1;
        input[second..second + EQUIP_HEAD].copy_from_slice(&[
            f64::NAN,
            0.0,
            0.0,
            -1.0,
            -1.0,
            0.0,
            0.0,
            0.0,
            0.0,
            0.0,
            0.0,
            0.0,
            0.0,
        ]);
        players.load(2);
        assert_eq!(players.len(), 2);
        assert_eq!(players.rows[1].role, STORE_ROW as f64);
        assert_eq!(
            players.moved,
            vec![PLAYER_ROW as f64, (STORE_ROW + PLAYER_ROW) as f64]
        );
        assert_eq!(players.extra[0].respawn_at, (PLAYER_ROW + 1) as f64);
        assert_eq!(players.extra[1].key, (2 * STORE_ROW - 5) as f64);
        assert_eq!(players.extra[1].hook_key, (2 * STORE_ROW - 4) as f64);
        assert_eq!(players.extra[1].kills, (2 * STORE_ROW - 3) as f64);
        assert_eq!(players.extra[1].discovery, (2 * STORE_ROW - 1) as f64);
        assert!(players.heard.iter().all(Vec::is_empty));
        let q = &players.equip[0];
        assert_eq!(
            (q.selected, q.weapon, q.keys, q.charging),
            (1.0, 2.0, 3.0, -1.0)
        );
        assert_eq!(q.reserves, Some([4.0, 5.0, 6.0]));
        assert!(q.reload.is_none());
        let inventory = q.inventory.as_ref().expect("an inventory");
        assert_eq!(
            (
                inventory.len(),
                inventory[0].as_ref().map(|i| i.ammo),
                inventory[1].is_none()
            ),
            (2, Some(7.0), true)
        );
        assert!(players.equip[1].inventory.is_none());
        // The dump gives the upload back, tokens written 0.
        let dumped = players.dump().to_vec();
        assert_eq!(dumped.len(), words);
        assert_eq!(dumped[items + 2], 7.0);
    }
}
