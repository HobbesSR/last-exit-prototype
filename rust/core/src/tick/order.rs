use super::state::{ActorId, ActorKind, Tick};

/// Fixed-width SplitMix64 finalizer. Wrapping operations have the same result in every build.
fn mix(mut word: u64) -> u64 {
    word = (word ^ (word >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    word = (word ^ (word >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    word ^ (word >> 31)
}

fn hash(seed: u64, tick: Tick, words: &[u64]) -> u64 {
    let mut value = mix(seed ^ 0x9e37_79b9_7f4a_7c15);
    for word in std::iter::once(u64::from(tick)).chain(words.iter().copied()) {
        value = mix(value ^ word);
    }
    value
}

/// Give each contest its own stable key, including the ID of the contested resource.
/// Compare by (score, canonical ID) so even a hash collision is order independent.
pub fn contest_score(seed: u64, tick: Tick, contest_key: u64, entity_id: u64) -> u64 {
    hash(seed, tick, &[0, contest_key, entity_id])
}

/// Scatter uses its own hash domain and never advances a match RNG.
pub fn scatter_score(
    seed: u64,
    tick: Tick,
    dropper: ActorId,
    slot_or_family: u64,
    copy_index: u32,
) -> u64 {
    hash(
        seed,
        tick,
        &[
            1,
            actor_word(dropper),
            slot_or_family,
            u64::from(copy_index),
        ],
    )
}

pub fn actor_word(actor: ActorId) -> u64 {
    let kind = match actor.kind {
        ActorKind::Contestant => 0,
        ActorKind::Gladiator => 1,
    };
    (kind << 32) | u64::from(actor.seat)
}

/// Shot spread uses its own domain and does not advance a match RNG.
pub(super) fn shot_deviation(seed: u64, tick: Tick, shooter: ActorId) -> f64 {
    let sample = (hash(seed, tick, &[2, actor_word(shooter)]) >> 32) as u32;
    (f64::from(sample) / f64::from(u32::MAX)) * 2.0 - 1.0
}

/// A thrown drop's arc position and distance (`blood.rs`), each in 0..=1, from its own domain: no match RNG advances.
pub(super) fn blood_sample(seed: u64, tick: Tick, bleeder: ActorId) -> [f64; 2] {
    let word = hash(seed, tick, &[3, actor_word(bleeder)]);
    let unit = |half: u64| (half & 0xffff_ffff) as f64 / f64::from(u32::MAX);
    [unit(word >> 32), unit(word)]
}

/// A death burst drop's sector offset, reach and size (`blood.rs`), each in [0, 1), from its own domain: no match RNG advances.
pub(super) fn death_blood_sample(seed: u64, tick: Tick, actor: ActorId, index: u32) -> [f64; 3] {
    let word = hash(seed, tick, &[4, actor_word(actor), u64::from(index)]);
    let mask = (1_u64 << 21) - 1;
    let scale = (1_u64 << 21) as f64;
    let unit = |shift: u32| ((word >> shift) & mask) as f64 / scale;
    [unit(42), unit(21), unit(0)]
}

/// The inverse of [`actor_word`]: none for a word no actor has.
pub fn actor_from_word(word: u64) -> Option<ActorId> {
    let kind = match word >> 32 {
        0 => ActorKind::Contestant,
        1 => ActorKind::Gladiator,
        _ => return None,
    };
    Some(ActorId {
        kind,
        seat: (word & 0xffff_ffff) as u32,
    })
}
