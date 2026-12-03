//! The loot draw a container makes when it opens (17.8 LR6, F-24). `shared/simulation/loot-tables.ts`'s `drawLoot` holds
//! the other copy, and a test holds the two equal over random keys, weights and labels (27's two-copies table). The
//! arithmetic is the same as `shared/loot-tiers.ts`'s `itemRoll` and `qualityFromWeights`: 32-bit wrapping integer
//! steps and `f64` sums, none of which differ between hosts.

use std::collections::BTreeMap;

use super::{
    Equipment, EquipmentKind, ItemCatalogue, ItemDefinition, ItemTuning, Loot, Utility, WeaponKind,
};

/// A uniform value in [0, 1) from the match seed's low word and a key: FNV-1a over UTF-16 code units, then a
/// murmur finaliser (`itemRoll`).
pub fn item_roll(seed: u32, key: &str) -> f64 {
    let mut h = 0x811c_9dc5 ^ seed;
    for unit in key.encode_utf16() {
        h = (h ^ u32::from(unit)).wrapping_mul(0x0100_0193);
    }
    h ^= h >> 16;
    h = h.wrapping_mul(0x85eb_ca6b);
    h ^= h >> 13;
    h = h.wrapping_mul(0xc2b2_ae35);
    h ^= h >> 16;
    f64::from(h) / 4_294_967_296.0
}

/// Quality 1..5 drawn from one mix's weights by `u` (`qualityFromWeights`); 0 when no weight is positive.
fn quality_from_weights(weights: &[f64; 5], u: f64) -> usize {
    let total = weights.iter().fold(0.0, |sum, w| sum + w);
    let mut at = u * total;
    for (i, &w) in weights.iter().enumerate() {
        if at < w {
            return i + 1;
        }
        at -= w;
    }
    weights.iter().rposition(|&w| w > 0.0).map_or(0, |i| i + 1)
}

/// The definition a site draws, keyed by seed and its stable ID (`drawLoot`). `None` when no tier is available.
pub fn draw_loot<'a>(
    catalogue: &'a ItemCatalogue,
    seed: u32,
    key: &str,
    weights: &[f64; 5],
    labels: &[String],
) -> Option<(&'a str, &'a ItemDefinition)> {
    let mut pools = BTreeMap::<u8, Vec<(&str, &ItemDefinition)>>::new();
    for (id, item) in &catalogue.0 {
        if item.labels.iter().any(|label| labels.contains(label)) {
            pools.entry(item.tier).or_default().push((id, item));
        }
    }
    let has_pool = |index: usize| pools.contains_key(&(index as u8 + 1));
    let available: [f64; 5] = std::array::from_fn(|i| if has_pool(i) { weights[i] } else { 0.0 });
    let tier = if available.iter().any(|&w| w > 0.0) {
        quality_from_weights(
            &available,
            item_roll(seed, &format!("[\"{key}\",\"tier\"]")),
        )
    } else {
        // Fall back below the row's tier range when the matching catalogue is sparse.
        let first = weights.iter().position(|&w| w > 0.0)?;
        (0..first).rev().find(|&i| has_pool(i))? + 1
    };
    let pool = pools.get_mut(&(tier as u8))?;
    // Keep the shotgun's original sort position in the TypeScript copy's UTF-16 order.
    fn sort_id(id: &str) -> &str {
        if id == "shotgun" { "scattergun" } else { id }
    }
    pool.sort_by(|a, b| {
        sort_id(a.0)
            .encode_utf16()
            .cmp(sort_id(b.0).encode_utf16())
            .then_with(|| a.0.encode_utf16().cmp(b.0.encode_utf16()))
    });
    let roll = item_roll(seed, &format!("[\"{key}\",\"item\"]"));
    pool.get((roll * pool.len() as f64).floor() as usize)
        .copied()
}

/// What a drawn definition lies on the ground as. A weapon carries its tier as its quality and the content's initial
/// rounds, a battery an empty charge and a consumable one use; a tool has no ground form yet, so it draws nothing.
pub fn loot_of(catalogue: &ItemCatalogue, id: &str, item: &ItemDefinition) -> Option<Loot> {
    let equipment = |kind, quality| Loot::Equipment(Equipment { kind, quality });
    match &item.tuning {
        ItemTuning::Weapon(weapon) => {
            let kind = [WeaponKind::Pistol, WeaponKind::Rifle, WeaponKind::Shotgun]
                .into_iter()
                .find(|kind| kind.definition_id() == id)?;
            debug_assert!(catalogue.supports(EquipmentKind::Firearm { kind, rounds: 0 }));
            // A spawned weapon holds at most one full magazine when reloading is on, and nothing spills
            // beside it (17.8, slice 3 adoption answers); without reloading it holds the content's rounds.
            let rounds = catalogue
                .weapon(kind)
                .magazine
                .as_ref()
                .map_or(weapon.ammo, |magazine| weapon.ammo.min(magazine.capacity));
            Some(equipment(
                EquipmentKind::Firearm { kind, rounds },
                item.tier,
            ))
        }
        ItemTuning::Battery { .. } => Some(equipment(EquipmentKind::Cell { charge: 0 }, 1)),
        ItemTuning::Consumable(_) => {
            let kind = [Utility::Medkit, Utility::Shield]
                .into_iter()
                .find(|kind| kind.definition_id() == id)?;
            Some(equipment(EquipmentKind::Stack { kind, count: 1 }, 1))
        }
        ItemTuning::Tool => None,
        ItemTuning::Ammo { family, count } => Some(Loot::Ammo {
            family: *family,
            count: *count,
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tick::{AmmoFamily, MagazineTuning};

    #[test]
    fn the_roll_is_the_documented_hash() {
        assert!((0.0..1.0).contains(&item_roll(7, "[\"a\",\"tier\"]")));
        assert_eq!(item_roll(0, ""), {
            let mut h = 0x811c_9dc5u32;
            h ^= h >> 16;
            h = h.wrapping_mul(0x85eb_ca6b);
            h ^= h >> 13;
            h = h.wrapping_mul(0xc2b2_ae35);
            h ^= h >> 16;
            f64::from(h) / 4_294_967_296.0
        });
    }

    /// A container's weapon holds the content's rounds, capped at one full magazine when reloading is on (17.8, #1468 slice 3).
    #[test]
    fn a_spawned_weapon_holds_at_most_one_magazine() {
        let rounds = |catalogue: &ItemCatalogue| match loot_of(
            catalogue,
            "pistol",
            &catalogue.0["pistol"],
        ) {
            Some(Loot::Equipment(Equipment {
                kind: EquipmentKind::Firearm { rounds, .. },
                ..
            })) => rounds,
            _ => panic!("a pistol spawns as a firearm"),
        };
        let mut catalogue = ItemCatalogue::default();
        let start = catalogue.weapon(WeaponKind::Pistol).ammo;
        assert_eq!(
            rounds(&catalogue),
            start,
            "without reloading a weapon holds its starting rounds"
        );
        assert!(
            start > 12,
            "the content's pistol starts with more than a magazine"
        );
        catalogue.weapon_mut(WeaponKind::Pistol).magazine = Some(MagazineTuning {
            family: AmmoFamily::Pistol,
            capacity: 12,
            reload_ticks: 20,
        });
        assert_eq!(
            rounds(&catalogue),
            12,
            "with reloading it holds one magazine and nothing more"
        );
    }

    #[test]
    fn quality_walks_the_weights_and_falls_back_to_the_last_positive() {
        assert_eq!(quality_from_weights(&[1.0, 0.0, 3.0, 0.0, 0.0], 0.1), 1);
        assert_eq!(quality_from_weights(&[1.0, 0.0, 3.0, 0.0, 0.0], 0.5), 3);
        assert_eq!(quality_from_weights(&[0.0; 5], 0.5), 0);
    }
}
