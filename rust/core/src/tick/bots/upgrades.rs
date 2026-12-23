use super::*;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum Upgrade {
    FreeSlot,
    Replace(u8),
}

/// Select a viable higher-quality firearm and, when needed, a firearm to drop.
pub(super) fn select_upgrade(
    inventory: &Inventory,
    target: Equipment,
    rules: &ItemRules,
) -> Option<Upgrade> {
    let usable = |equipment: Equipment| match equipment.kind {
        EquipmentKind::Firearm { kind, rounds } => {
            rounds > 0
                || (rules.reloading.is_some()
                    && rules
                        .catalogue
                        .weapon_at_tier(kind, equipment.quality)
                        .magazine
                        .as_ref()
                        .is_some_and(|magazine| inventory.reloadable_rounds(magazine, rounds) > 0))
        }
        _ => false,
    };
    if !usable(target) {
        return None;
    }

    let slots = &inventory.slots[..rules.ordinary_slot_count()];
    if slots
        .iter()
        .flatten()
        .any(|item| usable(item.equipment) && item.equipment.quality >= target.quality)
    {
        return None;
    }
    if slots.iter().any(Option::is_none) {
        return Some(Upgrade::FreeSlot);
    }
    slots
        .iter()
        .enumerate()
        .filter_map(|(slot, item)| {
            let equipment = item.as_ref()?.equipment;
            match equipment.kind {
                EquipmentKind::Firearm { .. } if equipment.quality < target.quality => {
                    Some((equipment.quality, slot))
                }
                _ => None,
            }
        })
        .min()
        .map(|(_, slot)| Upgrade::Replace(slot as u8))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn firearm(quality: u8, rounds: u32) -> Equipment {
        Equipment {
            kind: EquipmentKind::Firearm {
                kind: WeaponKind::Pistol,
                rounds,
            },
            quality,
        }
    }

    fn carried(id: u32, equipment: Equipment) -> Option<CarriedItem> {
        Some(CarriedItem {
            id: ItemId(id),
            lineage: ItemId(id),
            equipment,
        })
    }

    #[test]
    fn requires_a_usable_strictly_better_firearm() {
        let rules = ItemRules::default();
        let mut inventory = Inventory::default();
        inventory.slots[0] = carried(1, firearm(2, 1));
        assert_eq!(select_upgrade(&inventory, firearm(2, 1), &rules), None);
        assert_eq!(select_upgrade(&inventory, firearm(3, 0), &rules), None);
        assert_eq!(
            select_upgrade(&inventory, firearm(3, 1), &rules),
            Some(Upgrade::FreeSlot)
        );
    }

    #[test]
    fn full_inventory_replaces_lowest_tier_first_and_preserves_other_items() {
        let rules = ItemRules {
            switches: ItemSwitches {
                dedicated_tool_slot: true,
                ..ItemSwitches::default()
            },
            ..ItemRules::default()
        };
        let mut inventory = Inventory::default();
        inventory.slots[0] = carried(
            1,
            Equipment {
                kind: EquipmentKind::Cell {
                    charge: 1,
                    capacity: 0,
                },
                quality: 1,
            },
        );
        inventory.slots[1] = carried(2, firearm(2, 1));
        inventory.slots[2] = carried(3, firearm(1, 1));
        inventory.slots[3] = carried(4, firearm(1, 1));
        inventory.slots[4] = carried(5, firearm(5, 1));
        assert_eq!(
            select_upgrade(&inventory, firearm(3, 1), &rules),
            Some(Upgrade::Replace(2))
        );
        inventory.slots[2] = carried(
            3,
            Equipment {
                kind: EquipmentKind::Stack {
                    kind: Utility::Medkit,
                    count: 1,
                },
                quality: 1,
            },
        );
        inventory.slots[3] = inventory.slots[2];
        inventory.slots[1] = inventory.slots[2];
        assert_eq!(select_upgrade(&inventory, firearm(3, 1), &rules), None);
    }

    #[test]
    fn empty_unreloadable_held_firearm_does_not_block_upgrade() {
        let rules = ItemRules::default();
        let mut inventory = Inventory::default();
        inventory.slots[0] = carried(1, firearm(5, 0));
        assert_eq!(
            select_upgrade(&inventory, firearm(2, 1), &rules),
            Some(Upgrade::FreeSlot)
        );
    }
}
