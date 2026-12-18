//! The loot draw a container makes when it opens (17.8 LR6, F-24). `shared/simulation/loot-tables.ts`'s `drawLoot` holds
//! the other copy, and a test holds the two equal over random keys, weights and labels (27's two-copies table). The
//! arithmetic is the same as `shared/loot-tiers.ts`'s `itemRoll` and `qualityFromWeights`: 32-bit wrapping integer
//! steps and `f64` sums, none of which differ between hosts.

use std::collections::BTreeMap;

use super::{Equipment, EquipmentKind, ItemCatalogue, ItemDefinition, ItemTuning, Loot, Utility};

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

/// Tier 0..=5 drawn from one 6-slot weight row by `u` (`tierFromWeights`); `None` when no weight is positive.
fn tier_from_weights(weights: &[f64; 6], u: f64) -> Option<u8> {
    let total = weights.iter().fold(0.0, |sum, w| sum + w);
    if total <= 0.0 || !total.is_finite() {
        return None;
    }
    let mut at = u * total;
    for (i, &w) in weights.iter().enumerate() {
        if at < w {
            return Some(i as u8);
        }
        at -= w;
    }
    weights.iter().rposition(|&w| w > 0.0).map(|i| i as u8)
}

/// The definition a site draws, keyed by seed and its stable ID (`drawLoot`). `None` when no tier is available.
/// Explicit `Option<u8>` keeps tier 0 distinct from an empty draw (#1826).
pub fn draw_loot<'a>(
    catalogue: &'a ItemCatalogue,
    seed: u32,
    key: &str,
    weights: &[f64; 6],
    labels: &[String],
) -> Option<(&'a str, &'a ItemDefinition)> {
    let mut pools = BTreeMap::<u8, Vec<(&str, &ItemDefinition)>>::new();
    for (id, item) in catalogue.iter() {
        if item.labels.iter().any(|label| labels.contains(label)) {
            pools.entry(item.tier).or_default().push((id, item));
        }
    }
    let has_pool = |index: usize| pools.contains_key(&(index as u8));
    let available: [f64; 6] = std::array::from_fn(|i| if has_pool(i) { weights[i] } else { 0.0 });
    let tier = if available.iter().any(|&w| w > 0.0) {
        tier_from_weights(
            &available,
            item_roll(seed, &format!("[\"{key}\",\"tier\"]")),
        )?
    } else {
        // Fall back below the row's lowest weighted tier when the matching catalogue is sparse (including to tier 0;
        // a tier-0-only row can never fall up to tier 1).
        let first = weights.iter().position(|&w| w > 0.0)?;
        (0..first).rev().find(|&i| has_pool(i))? as u8
    };
    let pool = pools.get(&tier)?;
    let roll = item_roll(seed, &format!("[\"{key}\",\"item\"]"));
    pool.get((roll * pool.len() as f64).floor() as usize)
        .copied()
}

/// Draw a common-tier item for a trunk (#1826). When the match catalogue assigns tier 0 directly
/// (`content-common-tier-1`), derive eligibility from `item.tier == 0`; otherwise retain the legacy
/// placement filter for `content-20` (bandages and ammunition).
pub(super) fn draw_common<'a>(
    catalogue: &'a ItemCatalogue,
    seed: u32,
    key: &str,
    labels: &[String],
) -> Option<(&'a str, &'a ItemDefinition)> {
    let has_tier_zero = catalogue.iter().any(|(_, item)| item.tier == 0);
    let pool: Vec<_> = catalogue
        .iter()
        .filter(|(id, item)| {
            let eligible = if has_tier_zero {
                item.tier == 0
            } else {
                *id == "bandage" || matches!(item.tuning, ItemTuning::Ammo { .. })
            };
            eligible
                && (labels.is_empty() || item.labels.iter().any(|label| labels.contains(label)))
        })
        .collect();
    let roll = item_roll(seed, &format!("[\"{key}\",\"item\"]"));
    pool.get((roll * pool.len() as f64).floor() as usize)
        .copied()
}

/// What a drawn definition lies on the ground as. A weapon carries its tier as its quality and the content's initial
/// rounds, a battery an empty charge and a consumable one use; the grappling hook becomes a tool.
pub fn loot_of(catalogue: &ItemCatalogue, id: &str, item: &ItemDefinition) -> Option<Loot> {
    let equipment = |kind, quality| Loot::Equipment(Equipment { kind, quality });
    match &item.tuning {
        ItemTuning::Weapon(weapon) => {
            let kind = weapon.kind;
            debug_assert!(catalogue.supports(EquipmentKind::Firearm { kind, rounds: 0 }));
            // A spawned weapon holds at most one full magazine when reloading is on, and nothing spills
            // beside it (17.8, slice 3 adoption answers); without reloading it holds the content's rounds.
            let rounds = weapon
                .magazine
                .as_ref()
                .map_or(weapon.ammo, |magazine| weapon.ammo.min(magazine.capacity));
            Some(equipment(
                EquipmentKind::Firearm { kind, rounds },
                item.tier,
            ))
        }
        ItemTuning::Battery { capacity } => Some(equipment(
            EquipmentKind::Cell {
                charge: 0,
                capacity: if id != "cell"
                    || catalogue
                        .iter()
                        .filter(|(_, item)| matches!(item.tuning, ItemTuning::Battery { .. }))
                        .count()
                        > 1
                {
                    *capacity
                } else {
                    0
                },
            },
            1,
        )),
        ItemTuning::Consumable(_) => {
            let kind = [Utility::Medkit]
                .into_iter()
                .find(|kind| kind.definition_id() == id)?;
            Some(equipment(EquipmentKind::Stack { kind, count: 1 }, 1))
        }
        ItemTuning::Tool { throwable, .. } => super::ToolKind::ALL
            .into_iter()
            .find(|kind| kind.definition_id() == id)
            .map(|kind| {
                equipment(
                    EquipmentKind::Tool {
                        kind,
                        count: throwable.as_ref().map_or(0, |t| t.spawn_count),
                    },
                    1,
                )
            }),
        ItemTuning::Cure => Some(Loot::Bandage),
        ItemTuning::Ammo { family, count } => Some(Loot::Ammo {
            family: *family,
            count: *count,
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tick::{AmmoFamily, MagazineTuning, WeaponDefinition, WeaponKind, WeaponTuning};

    #[test]
    fn battery_capacity_depends_on_battery_definitions() {
        let mut catalogue = ItemCatalogue::default();
        let capacity = |catalogue: &ItemCatalogue, id: &str| match loot_of(
            catalogue,
            id,
            catalogue.get(id).unwrap(),
        ) {
            Some(Loot::Equipment(Equipment {
                kind: EquipmentKind::Cell { capacity, .. },
                ..
            })) => capacity,
            _ => panic!("a battery spawns as a cell"),
        };
        assert_eq!(capacity(&catalogue, "cell"), 0);
        assert!(catalogue.insert(
            "cell-3".into(),
            ItemDefinition {
                tier: 3,
                labels: vec![],
                tuning: ItemTuning::Battery { capacity: 3 }
            },
        ));
        assert_eq!(capacity(&catalogue, "cell"), 1);
        assert_eq!(capacity(&catalogue, "cell-3"), 3);
        let mut tool_catalogue = ItemCatalogue::default();
        assert!(tool_catalogue.insert(
            "shield-projector".into(),
            ItemDefinition {
                tier: 3,
                labels: vec![],
                tuning: ItemTuning::Tool {
                    cooldown: None,
                    throwable: None,
                },
            },
        ));
        assert_eq!(capacity(&tool_catalogue, "cell"), 0);
    }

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
            catalogue.get("pistol").unwrap(),
        ) {
            Some(Loot::Equipment(Equipment {
                kind: EquipmentKind::Firearm { rounds, .. },
                ..
            })) => rounds,
            _ => panic!("a pistol spawns as a firearm"),
        };
        let mut catalogue = ItemCatalogue::default();
        let start = catalogue.weapon_at_tier(WeaponKind::Pistol, 1).ammo;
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
    fn tier_variant_spawns_and_resolves_its_own_tuning() {
        let mut catalogue = ItemCatalogue::default();
        let variant = || ItemDefinition {
            tier: 3,
            labels: vec!["weapon".into()],
            tuning: ItemTuning::Weapon(WeaponDefinition {
                kind: WeaponKind::Pistol,
                shot: WeaponTuning {
                    bloom: 0.0,
                    damage: 23.0,
                    speed: 40.0,
                    life: 8,
                    cooldown: 9,
                    spread: vec![0.0],
                },
                capacity: 50,
                ammo: 19,
                hearing_range: 321.0,
                ammo_family: AmmoFamily::Automatic,
                magazine: Some(MagazineTuning {
                    family: AmmoFamily::Automatic,
                    capacity: 7,
                    reload_ticks: 11,
                }),
            }),
        };
        assert!(catalogue.insert("pistol-tier-3".into(), variant()));
        assert!(!catalogue.insert("duplicate".into(), variant()));
        assert_eq!(
            catalogue.weapon_at_tier(WeaponKind::Pistol, 3).shot.damage,
            23.0
        );
        assert_eq!(
            catalogue.weapon_at_tier(WeaponKind::Pistol, 2).shot.damage,
            catalogue.weapon_at_tier(WeaponKind::Pistol, 1).shot.damage
        );
        let spawned = loot_of(
            &catalogue,
            "pistol-tier-3",
            catalogue.get("pistol-tier-3").unwrap(),
        );
        assert!(matches!(
            spawned,
            Some(Loot::Equipment(Equipment {
                kind: EquipmentKind::Firearm {
                    kind: WeaponKind::Pistol,
                    rounds: 7
                },
                quality: 3
            }))
        ));
    }

    #[test]
    fn quality_walks_the_weights_and_falls_back_to_the_last_positive() {
        assert_eq!(
            tier_from_weights(&[0.0, 1.0, 0.0, 3.0, 0.0, 0.0], 0.1),
            Some(1)
        );
        assert_eq!(
            tier_from_weights(&[0.0, 1.0, 0.0, 3.0, 0.0, 0.0], 0.5),
            Some(3)
        );
        assert_eq!(
            tier_from_weights(&[1.0, 0.0, 0.0, 0.0, 0.0, 0.0], 0.5),
            Some(0)
        );
        assert_eq!(tier_from_weights(&[0.0; 6], 0.5), None);
    }
}
