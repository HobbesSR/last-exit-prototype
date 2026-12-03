//! Match-pinned equipment definitions. Legacy equipment tags resolve to stable definition IDs.
use std::collections::BTreeMap;

use super::{AmmoFamily, EquipmentKind, MagazineTuning, Tick, Utility, WeaponKind};

#[derive(Clone, Debug)]
pub struct WeaponTuning {
    pub damage: f64,
    pub speed: f64,
    pub life: Tick,
    pub cooldown: Tick,
    pub spread: Vec<f64>,
}

pub struct WeaponDefinition {
    pub shot: WeaponTuning,
    pub capacity: u32,
    /// The rounds a firearm holds when it first appears on the ground: the content's `ammo`.
    pub ammo: u32,
    pub hearing_range: f64,
    pub ammo_family: AmmoFamily,
    pub magazine: Option<MagazineTuning>,
}

pub struct ConsumableDefinition {
    pub amount: f64,
    pub stack_capacity: u32,
    pub cooldown: Tick,
}

pub enum ItemTuning {
    Weapon(WeaponDefinition),
    Battery { charge_ticks: Tick },
    Consumable(ConsumableDefinition),
    Tool,
    Ammo { family: AmmoFamily, count: u32 },
}

pub struct ItemDefinition {
    pub tier: u8,
    pub labels: Vec<String>,
    pub tuning: ItemTuning,
}

pub struct ItemCatalogue(pub BTreeMap<String, ItemDefinition>);

impl WeaponKind {
    pub fn definition_id(self) -> &'static str {
        match self {
            Self::Pistol => "pistol",
            Self::Rifle => "rifle",
            Self::Shotgun => "shotgun",
        }
    }
}

impl Utility {
    pub fn definition_id(self) -> &'static str {
        match self {
            Self::Medkit => "medkit",
            Self::Shield => "shield",
        }
    }
}

impl ItemCatalogue {
    pub fn supports(&self, kind: EquipmentKind) -> bool {
        let (id, tag) = match kind {
            EquipmentKind::Firearm { kind, .. } => (kind.definition_id(), 0),
            EquipmentKind::Cell { .. } => ("cell", 1),
            EquipmentKind::Stack { kind, .. } => (kind.definition_id(), 2),
        };
        matches!(
            (self.0.get(id).map(|item| &item.tuning), tag),
            (Some(ItemTuning::Weapon(_)), 0)
                | (Some(ItemTuning::Battery { .. }), 1)
                | (Some(ItemTuning::Consumable(_)), 2)
        )
    }

    pub fn weapon(&self, kind: WeaponKind) -> &WeaponDefinition {
        let ItemTuning::Weapon(weapon) = &self.0[kind.definition_id()].tuning else {
            unreachable!("validated weapon definition");
        };
        weapon
    }

    pub fn weapon_mut(&mut self, kind: WeaponKind) -> &mut WeaponDefinition {
        let ItemTuning::Weapon(weapon) = &mut self
            .0
            .get_mut(kind.definition_id())
            .expect("weapon definition")
            .tuning
        else {
            unreachable!("validated weapon definition");
        };
        weapon
    }

    pub fn consumable(&self, kind: Utility) -> &ConsumableDefinition {
        let ItemTuning::Consumable(tuning) = &self.0[kind.definition_id()].tuning else {
            unreachable!("validated consumable definition");
        };
        tuning
    }

    pub fn charge_ticks(&self) -> Tick {
        let ItemTuning::Battery { charge_ticks } = self.0["cell"].tuning else {
            unreachable!("validated battery definition");
        };
        charge_ticks
    }
}

impl Default for ItemCatalogue {
    fn default() -> Self {
        let mut entries = BTreeMap::new();
        let shots = [
            WeaponTuning {
                damage: 10.0,
                speed: 35.0,
                life: 24,
                cooldown: 8,
                spread: vec![0.0],
            },
            WeaponTuning {
                damage: 6.0,
                speed: 44.0,
                life: 28,
                cooldown: 4,
                spread: vec![0.0],
            },
            WeaponTuning {
                damage: 7.0,
                speed: 30.0,
                life: 12,
                cooldown: 18,
                spread: vec![-0.18, -0.09, 0.0, 0.09, 0.18],
            },
        ];
        for ((kind, capacity, ammo, ammo_family), shot) in [
            (WeaponKind::Pistol, 192, 48, AmmoFamily::Pistol),
            (WeaponKind::Rifle, 360, 90, AmmoFamily::Automatic),
            (WeaponKind::Shotgun, 96, 24, AmmoFamily::Shotgun),
        ]
        .into_iter()
        .zip(shots)
        {
            entries.insert(
                kind.definition_id().into(),
                ItemDefinition {
                    tier: 1,
                    labels: vec!["weapon".into()],
                    tuning: ItemTuning::Weapon(WeaponDefinition {
                        shot,
                        capacity,
                        ammo,
                        hearing_range: 0.0,
                        ammo_family,
                        magazine: None,
                    }),
                },
            );
        }
        for (id, tuning, label) in [
            ("cell", ItemTuning::Battery { charge_ticks: 100 }, "battery"),
            (
                "medkit",
                ItemTuning::Consumable(ConsumableDefinition {
                    amount: 40.0,
                    stack_capacity: 3,
                    cooldown: 20,
                }),
                "consumable",
            ),
            (
                "shield",
                ItemTuning::Consumable(ConsumableDefinition {
                    amount: 30.0,
                    stack_capacity: 3,
                    cooldown: 20,
                }),
                "consumable",
            ),
        ] {
            entries.insert(
                id.into(),
                ItemDefinition {
                    tier: 1,
                    labels: vec![label.into()],
                    tuning,
                },
            );
        }
        Self(entries)
    }
}
