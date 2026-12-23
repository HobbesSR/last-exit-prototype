use super::{AmmoFamily, ItemCatalogue, ItemId, ItemRules, Tick, WeaponKind};
use crate::layout::Layout;

pub const SLOT_COUNT: usize = 6;
pub const TOOL_SLOT: usize = 4;
/// Charge a bot keeps for extraction before spending on battery-powered tools.
pub(super) const EXTRACTION_RESERVE: u32 = 1;

#[derive(Layout)]
pub struct MagazineTuning {
    pub family: AmmoFamily,
    #[layout(name = "magazine")]
    pub capacity: u32,
    pub reload_ticks: Tick,
}

pub struct ReloadTuning {
    /// Indexed by ammo family.
    pub reserve_capacity: [u32; 3],
}

#[derive(Clone, Copy, Debug, Eq, Layout, Ord, PartialEq, PartialOrd)]
pub enum Utility {
    Medkit,
}

#[derive(Clone, Copy, Debug, Eq, Layout, Ord, PartialEq, PartialOrd)]
#[layout(kebab)]
pub enum ToolKind {
    GrapplingHook,
    ShieldProjector,
    StunPulse,
    Dash,
    ExplosiveGrenade,
    Flashbang,
    ConcussionGrenade,
    ThrowingStar,
}

impl ToolKind {
    pub const ALL: [Self; 8] = [
        Self::GrapplingHook,
        Self::ShieldProjector,
        Self::StunPulse,
        Self::Dash,
        Self::ExplosiveGrenade,
        Self::Flashbang,
        Self::ConcussionGrenade,
        Self::ThrowingStar,
    ];

    pub fn definition_id(self) -> &'static str {
        match self {
            Self::GrapplingHook => "grappling-hook",
            Self::ShieldProjector => "shield-projector",
            Self::StunPulse => "stun-pulse",
            Self::Dash => "dash",
            Self::ExplosiveGrenade => "explosive-grenade",
            Self::Flashbang => "flashbang",
            Self::ConcussionGrenade => "concussion-grenade",
            Self::ThrowingStar => "throwing-star",
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
#[layout(ids = "EquipmentId")]
pub enum EquipmentKind {
    Firearm {
        #[layout(name = "weapon")]
        kind: WeaponKind,
        rounds: u32,
    },
    Stack {
        #[layout(name = "utility")]
        kind: Utility,
        count: u32,
    },
    Cell {
        charge: u32,
        /// Zero uses the match's legacy cell capacity.
        capacity: u32,
    },
    Tool {
        #[layout(name = "tool")]
        kind: ToolKind,
        count: u32,
    },
}

#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
pub struct Equipment {
    pub kind: EquipmentKind,
    /// Quality 1 is also the effective quality when content omits the field.
    pub quality: u8,
}

#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
pub struct CarriedItem {
    pub id: ItemId,
    pub lineage: ItemId,
    pub equipment: Equipment,
}

impl Inventory {
    /// Whether the total charge across carried cells is above the given reserve.
    pub(super) fn has_charge_above(&self, reserve: u32) -> bool {
        let charge: u64 = self
            .slots
            .iter()
            .flatten()
            .map(|item| match item.equipment.kind {
                EquipmentKind::Cell { charge, .. } => u64::from(charge),
                _ => 0,
            })
            .sum();
        charge > u64::from(reserve)
    }

    /// Prefer a charged battery with the fewest charges, then the smallest capacity,
    /// then the earliest slot. An outgoing item cannot power the action.
    pub(super) fn spend_cell(
        &mut self,
        catalogue: &ItemCatalogue,
        excluded_slot: Option<u8>,
    ) -> Option<ItemId> {
        let (id, charge, _) = self
            .slots
            .iter_mut()
            .enumerate()
            .filter(|(slot, _)| Some(*slot as u8) != excluded_slot)
            .filter_map(|(_, slot)| {
                let item = slot.as_mut()?;
                match &mut item.equipment.kind {
                    EquipmentKind::Cell { charge, capacity } if *charge > 0 => {
                        Some((item.id, charge, catalogue.cell_capacity(*capacity)))
                    }
                    _ => None,
                }
            })
            .min_by_key(|(_, charge, capacity)| (**charge, *capacity))?;
        *charge -= 1;
        Some(id)
    }
}

#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
pub enum Loot {
    AccessKey,
    Equipment(Equipment),
    Ammo {
        family: AmmoFamily,
        count: u32,
    },
    /// A bandage (#1558): never carried. A bleeding contestant in reach consumes it, which ends the bleed.
    Bandage,
}

#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
pub struct Reload {
    pub slot: u8,
    pub item: ItemId,
    pub ready_at: Tick,
}

#[derive(Clone, Copy, Debug, Default, Eq, Layout, PartialEq)]
pub struct Inventory {
    pub slots: [Option<CarriedItem>; SLOT_COUNT],
    pub selected: u8,
    pub reserves: [u32; 3],
    pub keys: u32,
    pub reload: Option<Reload>,
    pub reloads_completed: u32,
}

#[derive(Debug, Eq, PartialEq)]
pub(super) struct Transfer {
    pub count: u32,
    pub remaining: Option<Loot>,
    pub split_slots: Vec<usize>,
}

impl Transfer {
    fn whole(count: u32) -> Self {
        Self {
            count,
            remaining: None,
            split_slots: Vec::new(),
        }
    }

    fn partial(count: u32, remaining: Loot) -> Self {
        Self {
            remaining: Some(remaining),
            ..Self::whole(count)
        }
    }
}

impl Inventory {
    pub(super) fn reloadable_rounds(&self, magazine: &MagazineTuning, rounds: u32) -> u32 {
        available(
            self.reserves[magazine.family as usize],
            rounds,
            magazine.capacity,
        )
    }

    pub(super) fn reserve_room(&self, family: AmmoFamily, tuning: &ReloadTuning) -> u32 {
        tuning.reserve_capacity[family as usize].saturating_sub(self.reserves[family as usize])
    }

    pub fn selected_item(&self) -> Option<CarriedItem> {
        self.item(self.selected)
    }

    pub(super) fn item(&self, slot: u8) -> Option<CarriedItem> {
        self.slots.get(usize::from(slot)).copied().flatten()
    }

    pub(super) fn selected_weapon(&self) -> Option<(WeaponKind, u32, u8)> {
        let item = self.selected_item()?;
        match item.equipment.kind {
            EquipmentKind::Firearm { kind, rounds } => Some((kind, rounds, item.equipment.quality)),
            _ => None,
        }
    }

    pub(super) fn spend_round(&mut self) {
        let item = self.slots[self.selected as usize]
            .as_mut()
            .expect("selected firearm");
        let EquipmentKind::Firearm { rounds, .. } = &mut item.equipment.kind else {
            unreachable!("firearm was validated");
        };
        *rounds -= 1;
    }

    pub(super) fn select(&mut self, slot: u8) -> bool {
        if usize::from(slot) >= SLOT_COUNT {
            return false;
        }
        self.selected = slot;
        self.cancel_changed_reload();
        true
    }

    pub(super) fn rearrange(&mut self, from: u8, to: u8, catalogue: &ItemCatalogue) -> bool {
        let Some(mut source) = self.item(from) else {
            return false;
        };
        if from == to || usize::from(to) >= SLOT_COUNT {
            return false;
        }
        if let Some(target) = &mut self.slots[to as usize]
            && let Some((mut left, kind)) = matching_stacks(source.equipment, target.equipment)
        {
            let EquipmentKind::Stack { count, .. } = &mut target.equipment.kind else {
                unreachable!("matched stack");
            };
            let take = available(left, *count, catalogue.consumable(kind).stack_capacity);
            if take == 0 {
                return false;
            }
            *count += take;
            left -= take;
            source.equipment.kind = EquipmentKind::Stack { kind, count: left };
            self.slots[from as usize] = (left > 0).then_some(source);
            if left == 0 && self.selected == from {
                self.selected = to;
            }
        } else {
            self.slots.swap(from as usize, to as usize);
            self.selected = match self.selected {
                slot if slot == from => to,
                slot if slot == to => from,
                slot => slot,
            };
        }
        self.cancel_changed_reload();
        true
    }

    pub(super) fn remove(&mut self, slot: usize) {
        self.slots[slot] = None;
        self.cancel_changed_reload();
    }

    pub(super) fn use_tool(&mut self, kind: ToolKind, count: u32) {
        if count <= 1 {
            self.remove(TOOL_SLOT);
        } else {
            self.slots[TOOL_SLOT]
                .as_mut()
                .expect("tool to spend")
                .equipment
                .kind = EquipmentKind::Tool {
                kind,
                count: count - 1,
            };
        }
    }

    pub(super) fn use_utility(&mut self, slot: usize, kind: Utility, count: u32) {
        if count == 1 {
            self.remove(slot);
        } else {
            self.slots[slot]
                .as_mut()
                .expect("utility to spend")
                .equipment
                .kind = EquipmentKind::Stack {
                kind,
                count: count - 1,
            };
        }
    }

    fn cancel_changed_reload(&mut self) {
        if self.reload.is_some_and(|reload| {
            self.selected != reload.slot
                || self.selected_item().map(|item| item.id) != Some(reload.item)
        }) {
            self.reload = None;
        }
    }

    pub(super) fn complete_reload(
        &mut self,
        tick: Tick,
        stunned: bool,
        rules: &ItemRules,
    ) -> Option<(WeaponKind, u32)> {
        self.cancel_changed_reload();
        if stunned {
            self.reload = None;
        }
        let reload = self.reload.filter(|reload| tick >= reload.ready_at)?;
        self.reload = None;
        rules.reloading.as_ref()?;
        let item = self.slots[reload.slot as usize]
            .as_mut()
            .expect("validated reload");
        let EquipmentKind::Firearm { kind, rounds } = &mut item.equipment.kind else {
            return None;
        };
        let magazine = rules
            .catalogue
            .weapon_at_tier(*kind, item.equipment.quality)
            .magazine
            .as_ref()?;
        let reserve = &mut self.reserves[magazine.family as usize];
        let take = available(*reserve, *rounds, magazine.capacity);
        *reserve -= take;
        *rounds += take;
        self.reloads_completed += 1;
        Some((*kind, take))
    }

    pub(super) fn start_reload(
        &mut self,
        tick: Tick,
        stunned: bool,
        catalogue: &ItemCatalogue,
    ) -> Option<Reload> {
        let (kind, rounds, quality) = self.selected_weapon()?;
        let magazine = catalogue.weapon_at_tier(kind, quality).magazine.as_ref()?;
        if stunned || self.reload.is_some() || self.reloadable_rounds(magazine, rounds) == 0 {
            return None;
        }
        let reload = Reload {
            slot: self.selected,
            item: self.selected_item()?.id,
            ready_at: tick.saturating_add(magazine.reload_ticks),
        };
        self.reload = Some(reload);
        Some(reload)
    }

    pub(super) fn has_cell(&self) -> bool {
        self.slots
            .iter()
            .flatten()
            .any(|item| matches!(item.equipment.kind, EquipmentKind::Cell { .. }))
    }

    pub(super) fn take(
        &mut self,
        id: ItemId,
        lineage: ItemId,
        loot: Loot,
        rules: &ItemRules,
    ) -> Option<Transfer> {
        let equipment = match loot {
            Loot::AccessKey => {
                self.keys = self.keys.checked_add(1)?;
                return Some(Transfer::whole(1));
            }
            Loot::Ammo { family, count } => {
                let taken = self.take_reserve(family, count, rules.reloading.as_ref()?)?;
                return Some(if taken == count {
                    Transfer::whole(taken)
                } else {
                    Transfer::partial(
                        taken,
                        Loot::Ammo {
                            family,
                            count: count - taken,
                        },
                    )
                });
            }
            Loot::Equipment(equipment) => equipment,
            // A bandage is consumed where it lies (`ItemRules::award`), never carried.
            Loot::Bandage => return None,
        };
        if let EquipmentKind::Tool { kind, count } = equipment.kind {
            if !rules.switches.dedicated_tool_slot {
                return None;
            }
            if let Some(tuning) = rules.catalogue.throwable(kind) {
                if count == 0 {
                    return None;
                }
                if let Some(existing) = &mut self.slots[TOOL_SLOT] {
                    if existing.equipment.quality != equipment.quality {
                        return None;
                    }
                    let EquipmentKind::Tool {
                        kind: held_kind,
                        count: held,
                    } = &mut existing.equipment.kind
                    else {
                        return None;
                    };
                    if *held_kind != kind {
                        return None;
                    }
                    let take = available(count, *held, tuning.stack_capacity);
                    if take == 0 {
                        return None;
                    }
                    *held += take;
                    return Some(if take == count {
                        Transfer::whole(take)
                    } else {
                        Transfer::partial(
                            take,
                            Loot::Equipment(Equipment {
                                kind: EquipmentKind::Tool {
                                    kind,
                                    count: count - take,
                                },
                                ..equipment
                            }),
                        )
                    });
                }
                let take = count.min(tuning.stack_capacity);
                self.insert(
                    TOOL_SLOT,
                    id,
                    lineage,
                    Equipment {
                        kind: EquipmentKind::Tool { kind, count: take },
                        ..equipment
                    },
                );
                return Some(if take == count {
                    Transfer::whole(take)
                } else {
                    Transfer {
                        count: take,
                        remaining: Some(Loot::Equipment(Equipment {
                            kind: EquipmentKind::Tool {
                                kind,
                                count: count - take,
                            },
                            ..equipment
                        })),
                        split_slots: vec![TOOL_SLOT],
                    }
                });
            }
            if self.slots[TOOL_SLOT].is_some() {
                return None;
            }
            self.insert(TOOL_SLOT, id, lineage, equipment);
            return Some(Transfer::whole(1));
        }
        if !rules.switches.manual_weapon_pickup
            && let EquipmentKind::Firearm { kind, rounds } = equipment.kind
            && let Some(existing) = self.slots.iter_mut().flatten().find(|item| {
                item.equipment.quality == equipment.quality
                    && matches!(item.equipment.kind, EquipmentKind::Firearm { kind: held, .. } if held == kind)
            })
        {
            let taken = if let Some(tuning) = &rules.reloading {
                self.take_reserve(rules.catalogue.weapon_at_tier(kind, equipment.quality).magazine.as_ref()?.family, rounds, tuning)?
            } else {
                let EquipmentKind::Firearm { rounds: held, .. } = &mut existing.equipment.kind else {
                    unreachable!("matched firearm");
                };
                let take = available(rounds, *held, rules.catalogue.weapon_at_tier(kind, equipment.quality).shot.max_ammo);
                *held += take;
                take
            };
            return (taken > 0).then(|| {
                if taken == rounds {
                    Transfer::whole(taken)
                } else {
                    Transfer::partial(taken, Loot::Equipment(Equipment {
                        kind: EquipmentKind::Firearm { kind, rounds: rounds - taken },
                        ..equipment
                    }))
                }
            });
        }
        if let EquipmentKind::Stack { kind, count } = equipment.kind {
            if count == 0 {
                return None;
            }
            let mut remaining = count;
            for item in self.slots.iter_mut().flatten() {
                if matching_stacks(equipment, item.equipment).is_some()
                    && let EquipmentKind::Stack { count: held, .. } = &mut item.equipment.kind
                {
                    let take = available(
                        remaining,
                        *held,
                        rules.catalogue.consumable(kind).stack_capacity,
                    );
                    *held += take;
                    remaining -= take;
                }
            }
            if remaining == 0 {
                return Some(Transfer::whole(count));
            }
            let mut split_slots = Vec::new();
            while remaining > 0
                && let Some(slot) = self.slots[..rules.ordinary_slot_count()]
                    .iter()
                    .position(Option::is_none)
            {
                let take = remaining.min(rules.catalogue.consumable(kind).stack_capacity);
                self.insert(
                    slot,
                    id,
                    lineage,
                    Equipment {
                        kind: EquipmentKind::Stack { kind, count: take },
                        ..equipment
                    },
                );
                remaining -= take;
                if remaining > 0 {
                    split_slots.push(slot);
                }
            }
            let remaining_loot = if remaining == 0 {
                None
            } else {
                Some(Loot::Equipment(Equipment {
                    kind: EquipmentKind::Stack {
                        kind,
                        count: remaining,
                    },
                    ..equipment
                }))
            };
            return (remaining < count).then_some(Transfer {
                count: count - remaining,
                remaining: remaining_loot,
                split_slots,
            });
        }
        let slot = self.slots[..rules.ordinary_slot_count()]
            .iter()
            .position(Option::is_none)?;
        self.insert(slot, id, lineage, equipment);
        Some(Transfer::whole(1))
    }

    fn insert(&mut self, slot: usize, id: ItemId, lineage: ItemId, equipment: Equipment) {
        let select = !matches!(equipment.kind, EquipmentKind::Tool { .. })
            && (self.selected_item().is_none()
                || matches!(equipment.kind, EquipmentKind::Firearm { .. })
                    && self.selected_weapon().is_none());
        self.slots[slot] = Some(CarriedItem {
            id,
            lineage,
            equipment,
        });
        if select {
            self.selected = slot as u8;
            self.cancel_changed_reload();
        }
    }

    pub(super) fn take_reserve(
        &mut self,
        family: AmmoFamily,
        count: u32,
        tuning: &ReloadTuning,
    ) -> Option<u32> {
        let index = family as usize;
        let take = count.min(self.reserve_room(family, tuning));
        let reserve = &mut self.reserves[index];
        if take == 0 {
            return None;
        }
        *reserve += take;
        Some(take)
    }
}

fn matching_stacks(source: Equipment, target: Equipment) -> Option<(u32, Utility)> {
    match (source.kind, target.kind) {
        (EquipmentKind::Stack { kind, count }, EquipmentKind::Stack { kind: other, .. })
            if source.quality == target.quality && kind == other =>
        {
            Some((count, kind))
        }
        _ => None,
    }
}

fn available(incoming: u32, held: u32, capacity: u32) -> u32 {
    incoming.min(capacity.saturating_sub(held))
}
