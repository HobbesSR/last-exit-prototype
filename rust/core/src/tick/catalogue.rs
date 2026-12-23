//! Match-pinned equipment definitions. Legacy equipment tags resolve to stable definition IDs.
use crate::layout::{Layout, Reader, Result, Type, Types};
use std::collections::{BTreeMap, btree_map::Entry};

use super::{AmmoFamily, EquipmentKind, MagazineTuning, Tick, ToolKind, Utility, WeaponKind};

/// The most pellets a shot may spread into.
const MAX_SPREAD: usize = 8;

#[derive(Clone, Debug, Layout)]
#[layout(check = WeaponTuning::refused)]
pub struct WeaponTuning {
    #[layout(optional)]
    pub bloom: f64,
    pub damage: f64,
    pub speed: f64,
    pub life: Tick,
    pub cooldown: Tick,
    pub spread: Vec<f64>,
    /// The rounds a firearm holds when it first appears on the ground.
    pub ammo: u32,
    pub max_ammo: u32,
}

impl WeaponTuning {
    /// What a setup may not state.
    fn refused(&self) -> Option<&'static str> {
        (self.bloom < 0.0 || self.spread.len() > MAX_SPREAD)
            .then_some("invalid weapon bloom or spread")
    }
}

#[derive(Layout)]
pub struct WeaponDefinition {
    #[layout(name = "weaponType")]
    pub kind: WeaponKind,
    #[layout(name = "spec")]
    pub shot: WeaponTuning,
    pub hearing_range: f64,
    pub ammo_family: AmmoFamily,
    #[layout(optional)]
    pub magazine: Option<MagazineTuning>,
}

#[derive(Layout)]
#[layout(check = ConsumableDefinition::refused)]
pub struct ConsumableDefinition {
    pub amount: f64,
    pub stack_capacity: u32,
    pub cooldown: Tick,
}

impl ConsumableDefinition {
    /// What a setup may not state.
    fn refused(&self) -> Option<&'static str> {
        (self.stack_capacity == 0).then_some("item stack capacity must be positive")
    }
}

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
#[layout(check = ThrowableTuning::refused)]
pub struct ThrowableTuning {
    pub stack_capacity: u32,
    pub spawn_count: u32,
    pub cooldown: Tick,
    pub speed: f64,
    pub life: Tick,
    pub blast_radius: f64,
    pub damage: f64,
    pub impulse: f64,
    pub actor_impulse_limit: f64,
    pub stun_ticks: Tick,
    pub silent: bool,
}

impl ThrowableTuning {
    /// What a setup may not state.
    fn refused(&self) -> Option<&'static str> {
        (self.stack_capacity == 0
            || self.spawn_count == 0
            || self.spawn_count > self.stack_capacity
            || self.speed <= 0.0
            || self.life == 0)
            .then_some("invalid throwable tuning")
    }
}

#[derive(Layout)]
pub enum ItemTuning {
    Weapon(#[layout(flatten)] WeaponDefinition),
    Battery {
        /// Whole charges the cell holds (17.8 LR11).
        capacity: u32,
    },
    Consumable(#[layout(flatten)] ConsumableDefinition),
    Tool {
        #[layout(optional)]
        cooldown: Option<Tick>,
        #[layout(optional)]
        throwable: Option<ThrowableTuning>,
    },
    /// A bandage (#1558): on the ground until a bleeding contestant takes it, which ends the bleed.
    Cure,
    Ammo {
        family: AmmoFamily,
        count: u32,
    },
}

#[derive(Layout)]
pub struct ItemDefinition {
    pub tier: u8,
    pub labels: Vec<String>,
    #[layout(flatten)]
    pub tuning: ItemTuning,
}

pub struct ItemCatalogue {
    entries: BTreeMap<String, ItemDefinition>,
    /// The content's authored order, used when forming loot pools.
    order: Vec<String>,
    weapon_ids: [[Option<String>; 5]; WeaponKind::ALL.len()],
}

/// The definitions in authored order, each with its ID.
impl Layout for ItemCatalogue {
    fn put(&self, w: &mut Vec<f64>) {
        self.order.len().put(w);
        for id in &self.order {
            id.put(w);
            self.entries[id].put(w);
        }
    }

    fn get(r: &mut Reader) -> Result<Self> {
        let mut catalogue = Self::empty();
        for _ in 0..r.count()? {
            let id = String::get(r)?;
            let item = ItemDefinition::get(r)?;
            if id.is_empty() || item.tier > 5 {
                return r.fail("invalid item catalogue ID or tier");
            }
            if let ItemTuning::Tool {
                cooldown,
                throwable,
            } = &item.tuning
            {
                if cooldown.is_some() && throwable.is_some() {
                    return r.fail("tool cannot set both cooldown and throwable tuning");
                }
                if (id == "dash" || id == "grappling-hook") && cooldown.is_none() {
                    return r.fail("tool cooldown is required");
                }
            }
            if !catalogue.insert(id, item) {
                return r.fail("duplicate item catalogue ID or weapon kind and tier");
            }
        }
        let based = |weapon: &WeaponDefinition| {
            catalogue.supports(EquipmentKind::Firearm {
                kind: weapon.kind,
                rounds: 0,
            })
        };
        if catalogue
            .iter()
            .any(|(_, item)| matches!(&item.tuning, ItemTuning::Weapon(weapon) if !based(weapon)))
        {
            return r.fail("weapon definition has no canonical tier-one base");
        }
        Ok(catalogue)
    }

    fn describe(types: &mut Types) -> Type {
        let entry = types.record::<Self>("CatalogueEntry", |types| {
            vec![
                ("id", String::describe(types)),
                ("", ItemDefinition::describe(types)),
            ]
        });
        Type::List(Box::new(entry))
    }
}

impl WeaponKind {
    pub const ALL: [Self; 4] = [Self::Pistol, Self::Rifle, Self::Shotgun, Self::Smg];

    pub fn definition_id(self) -> &'static str {
        match self {
            Self::Pistol => "pistol",
            Self::Rifle => "rifle",
            Self::Shotgun => "shotgun",
            Self::Smg => "smg",
        }
    }
}

impl Utility {
    pub fn definition_id(self) -> &'static str {
        match self {
            Self::Medkit => "medkit",
        }
    }
}

impl ItemCatalogue {
    pub fn empty() -> Self {
        Self {
            entries: BTreeMap::new(),
            order: Vec::new(),
            weapon_ids: Default::default(),
        }
    }

    pub fn insert(&mut self, id: String, item: ItemDefinition) -> bool {
        if let ItemTuning::Weapon(weapon) = &item.tuning {
            let Some(tier) = item.tier.checked_sub(1).filter(|tier| *tier < 5) else {
                return false;
            };
            if self.weapon_ids[weapon.kind as usize][tier as usize].is_some() {
                return false;
            }
        }
        let Entry::Vacant(entry) = self.entries.entry(id) else {
            return false;
        };
        if let ItemTuning::Weapon(weapon) = &item.tuning {
            self.weapon_ids[weapon.kind as usize][usize::from(item.tier - 1)] =
                Some(entry.key().clone());
        }
        self.order.push(entry.key().clone());
        entry.insert(item);
        true
    }

    pub fn iter(&self) -> impl ExactSizeIterator<Item = (&str, &ItemDefinition)> {
        self.order.iter().map(|id| (id.as_str(), &self.entries[id]))
    }

    pub fn get(&self, id: &str) -> Option<&ItemDefinition> {
        self.entries.get(id)
    }

    pub fn get_mut(&mut self, id: &str) -> Option<&mut ItemDefinition> {
        self.entries.get_mut(id)
    }

    pub fn supports(&self, kind: EquipmentKind) -> bool {
        let (id, tag) = match kind {
            EquipmentKind::Firearm { kind, .. } => (kind.definition_id(), 0),
            EquipmentKind::Cell { .. } => ("cell", 1),
            EquipmentKind::Stack { kind, .. } => (kind.definition_id(), 2),
            EquipmentKind::Tool { kind, .. } => (kind.definition_id(), 3),
        };
        match (self.get(id), tag, kind) {
            (
                Some(ItemDefinition {
                    tier: 1,
                    tuning: ItemTuning::Weapon(weapon),
                    ..
                }),
                0,
                EquipmentKind::Firearm { kind, .. },
            ) => weapon.kind == kind,
            (
                Some(ItemDefinition {
                    tuning: ItemTuning::Battery { .. },
                    ..
                }),
                1,
                _,
            ) => true,
            (
                Some(ItemDefinition {
                    tuning: ItemTuning::Consumable(_),
                    ..
                }),
                2,
                _,
            ) => true,
            (
                Some(ItemDefinition {
                    tuning: ItemTuning::Tool { throwable, .. },
                    ..
                }),
                3,
                EquipmentKind::Tool { count, .. },
            ) => match throwable {
                Some(_) => count >= 1,
                None => count == 0,
            },
            _ => false,
        }
    }

    /// Validates equipment carried inside an inventory slot (`Stack` capacities apply elsewhere; throwables cap Q).
    pub fn supports_carried(&self, kind: EquipmentKind) -> bool {
        if let EquipmentKind::Tool { kind: tool, count } = kind
            && let Some(tuning) = self.throwable(tool)
        {
            return (1..=tuning.stack_capacity).contains(&count);
        }
        self.supports(kind)
    }

    pub fn weapon_at_tier(&self, kind: WeaponKind, tier: u8) -> &WeaponDefinition {
        let tiers = &self.weapon_ids[kind as usize];
        let id = tiers
            .get(usize::from(tier.saturating_sub(1)))
            .and_then(Option::as_deref)
            .or(tiers[0].as_deref())
            .expect("validated tier-1 weapon definition");
        let ItemTuning::Weapon(weapon) = &self.entries[id].tuning else {
            unreachable!("validated weapon definition");
        };
        weapon
    }

    pub fn weapon_mut(&mut self, kind: WeaponKind) -> &mut WeaponDefinition {
        let ItemTuning::Weapon(weapon) = &mut self
            .get_mut(kind.definition_id())
            .expect("weapon definition")
            .tuning
        else {
            unreachable!("validated weapon definition");
        };
        weapon
    }

    pub fn consumable(&self, kind: Utility) -> &ConsumableDefinition {
        let ItemTuning::Consumable(tuning) = &self.entries[kind.definition_id()].tuning else {
            unreachable!("validated consumable definition");
        };
        tuning
    }

    pub fn throwable(&self, kind: ToolKind) -> Option<&ThrowableTuning> {
        let ItemTuning::Tool { throwable, .. } = &self.get(kind.definition_id())?.tuning else {
            return None;
        };
        throwable.as_ref()
    }

    /// Authored cooldown in ticks for a tool (`throwable.cooldown` or tool `cooldown`), when present.
    pub fn tool_cooldown(&self, kind: ToolKind) -> Option<Tick> {
        let ItemTuning::Tool {
            cooldown,
            throwable,
        } = &self.get(kind.definition_id())?.tuning
        else {
            return None;
        };
        throwable.as_ref().map(|t| t.cooldown).or(*cooldown)
    }

    pub fn battery_capacity(&self) -> u32 {
        let ItemTuning::Battery { capacity } = self.entries["cell"].tuning else {
            unreachable!("validated battery definition");
        };
        capacity
    }

    pub fn cell_capacity(&self, capacity: u32) -> u32 {
        if capacity == 0 {
            self.battery_capacity()
        } else {
            capacity
        }
    }
}

impl Default for ItemCatalogue {
    fn default() -> Self {
        // Match SHIPPED_ITEM_IDS in shared/simulation/item-catalogue.ts.
        let mut catalogue = Self::empty();
        let shots = [
            WeaponTuning {
                bloom: 0.0,
                damage: 10.0,
                speed: 35.0,
                life: 24,
                cooldown: 8,
                spread: vec![0.0],
                ammo: 48,
                max_ammo: 192,
            },
            WeaponTuning {
                bloom: 0.0,
                damage: 6.0,
                speed: 44.0,
                life: 28,
                cooldown: 4,
                spread: vec![0.0],
                ammo: 90,
                max_ammo: 360,
            },
            WeaponTuning {
                bloom: 0.0,
                damage: 7.0,
                speed: 30.0,
                life: 12,
                cooldown: 18,
                spread: vec![-0.18, -0.09, 0.0, 0.09, 0.18],
                ammo: 24,
                max_ammo: 96,
            },
        ];
        for ((kind, ammo_family), shot) in [
            (WeaponKind::Pistol, AmmoFamily::Pistol),
            (WeaponKind::Rifle, AmmoFamily::Automatic),
            (WeaponKind::Shotgun, AmmoFamily::Shotgun),
        ]
        .into_iter()
        .zip(shots)
        {
            catalogue.insert(
                kind.definition_id().into(),
                ItemDefinition {
                    tier: 1,
                    labels: vec!["weapon".into()],
                    tuning: ItemTuning::Weapon(WeaponDefinition {
                        kind,
                        shot,
                        hearing_range: 0.0,
                        ammo_family,
                        magazine: None,
                    }),
                },
            );
        }
        for (id, tuning, label) in [
            ("cell", ItemTuning::Battery { capacity: 1 }, "battery"),
            (
                "medkit",
                ItemTuning::Consumable(ConsumableDefinition {
                    amount: 40.0,
                    stack_capacity: 3,
                    cooldown: 20,
                }),
                "consumable",
            ),
        ] {
            catalogue.insert(
                id.into(),
                ItemDefinition {
                    tier: 1,
                    labels: vec![label.into()],
                    tuning,
                },
            );
        }
        catalogue
    }
}
