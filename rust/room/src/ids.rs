//! Keyed outward IDs (#1164, docs/24.4 "Keyed outward IDs").
//!
//! Match-wide counters are allocated before a view is filtered, so a client that saw them raw could count what it cannot see.
//! Each outward ID passes through a keyed one-to-one mapping as its record is made for a viewer. Internal IDs, their order
//! and recordings stay as they are.
//!
//! The mapping is a 4-round Feistel network over two halves of [`BITS`]. An outward ID is never zero, while a counter may
//! start at zero, so an ID is shifted up by one, then permuted, again while the result is zero. An ID outside the domain
//! panics: a counter that outgrows it must fail, never wrap into another's ID.

const BITS: u32 = 20;
/// One past the largest ID that has an outward form.
pub const LIMIT: u32 = (1 << BITS) - 1;
const HALF: u32 = BITS / 2;
const MASK: u32 = (1 << HALF) - 1;

pub type Key = [u32; 4];

/// The counters whose IDs are mapped. Each has a permutation of its own, so equal IDs of two counters do not show as equal.
#[derive(Clone, Copy, Debug)]
pub enum Counter {
    Item,
    Body,
    Tether,
    Serial,
    Blood,
}

/// One match's mapping, or none: then an ID is sent as it is.
#[derive(Default)]
pub struct WireIds(Option<[Key; 5]>);

fn round(half: u32, key: u32) -> u32 {
    let mut h = (half ^ key).wrapping_mul(0x9e37_79b1);
    h ^= h >> 15;
    h = h.wrapping_mul(0x85eb_ca77);
    h ^= h >> 13;
    h & MASK
}

fn permute(value: u32, key: &Key) -> u32 {
    let (mut l, mut r) = (value >> HALF, value & MASK);
    for &k in key {
        (l, r) = (r, l ^ round(r, k));
    }
    (l << HALF) | r
}

fn unpermute(value: u32, key: &Key) -> u32 {
    let (mut l, mut r) = (value >> HALF, value & MASK);
    for &k in key.iter().rev() {
        (l, r) = (r ^ round(l, k), l);
    }
    (l << HALF) | r
}

/// One counter's key: each word of the match's mixed with the counter's number.
fn of_counter(key: &Key, counter: u32) -> Key {
    let mut index = 0;
    key.map(|word| {
        let mixed = word ^ (counter + 1).wrapping_mul(0x9e37_79b9) ^ index;
        index += 1;
        let mut h = mixed.wrapping_mul(0x85eb_ca6b);
        h ^= h >> 13;
        h = h.wrapping_mul(0xc2b2_ae35);
        h ^ (h >> 16)
    })
}

impl WireIds {
    /// From a key as Node writes it.
    pub fn from_words(key: Option<&[u32]>) -> Self {
        Self::new(key.map(|key| key.try_into().expect("a wire key is four words")))
    }

    pub fn new(key: Option<Key>) -> Self {
        Self(key.map(|key| [0, 1, 2, 3, 4].map(|counter| of_counter(&key, counter))))
    }

    pub fn outward(&self, id: u32, counter: Counter) -> u32 {
        let Some(keys) = &self.0 else { return id };
        assert!(
            id < LIMIT,
            "{counter:?} ID {id} is outside the outward domain"
        );
        let key = &keys[counter as usize];
        let mut out = permute(id + 1, key);
        while out == 0 {
            out = permute(out, key);
        }
        out
    }

    /// The counter's ID that `id` stands for, or none for one no counter gives: what a client names comes back through here.
    pub fn inward(&self, id: u32, counter: Counter) -> Option<u32> {
        let Some(keys) = &self.0 else { return Some(id) };
        if !(1..=LIMIT).contains(&id) {
            return None;
        }
        let key = &keys[counter as usize];
        let mut inner = unpermute(id, key);
        while inner == 0 {
            inner = unpermute(inner, key);
        }
        Some(inner - 1)
    }
}

/// A field that holds an ID, or may.
pub trait Id {
    fn map(&mut self, ids: &WireIds, counter: Counter);
}

impl Id for u32 {
    fn map(&mut self, ids: &WireIds, counter: Counter) {
        *self = ids.outward(*self, counter);
    }
}

impl Id for Option<u32> {
    fn map(&mut self, ids: &WireIds, counter: Counter) {
        if let Some(id) = self {
            id.map(ids, counter);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn a_key_permutes_each_counter_its_own_way_and_never_yields_zero() {
        let ids = WireIds::new(Some([11, 222, 3333, 44444]));
        let seen: BTreeSet<_> = (0..LIMIT)
            .map(|id| ids.outward(id, Counter::Item))
            .collect();
        assert_eq!(seen.len(), LIMIT as usize);
        assert!(!seen.contains(&0));
        assert_ne!(ids.outward(7, Counter::Item), ids.outward(7, Counter::Body));
        assert_eq!(WireIds::default().outward(0, Counter::Item), 0);
        assert!(
            (0..LIMIT).all(|id| {
                ids.inward(ids.outward(id, Counter::Item), Counter::Item) == Some(id)
            })
        );
        for foreign in [0, LIMIT + 1, u32::MAX] {
            assert_eq!(ids.inward(foreign, Counter::Item), None);
        }
    }

    #[test]
    #[should_panic(expected = "outside the outward domain")]
    fn an_id_past_the_domain_fails() {
        WireIds::new(Some([0; 4])).outward(LIMIT, Counter::Blood);
    }
}
