//! A match's opening as it is arranged, and the [`State`] it starts from (docs/27.5 stage 9).
//!
//! The records here have the shape a map and its players hold in TypeScript, so an arrangement crosses as it is. What an
//! omitted field means, and which record a thing becomes, is decided here and nowhere in TypeScript. A name refers to a
//! player or a building by its label; everything else is numbered by its place in its own list.

use std::collections::BTreeMap;

use super::*;

/// The shield an actor can hold.
const MAX_SHIELD: f64 = 75.0;
/// Quality 1 is the effective quality when an item omits it.
const COMMON: u8 = 1;

type Built<T> = std::result::Result<T, &'static str>;

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct Spot {
    pub x: f64,
    pub y: f64,
}

impl Spot {
    fn point(self) -> Point {
        [self.x, self.y]
    }
}

#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
pub enum PlayerStatus {
    Active,
    Eliminated,
    /// Out of the world until `respawn_at`.
    Respawning,
    Escaped,
    Stranded,
    /// Refused: a match does not open with anyone in transit.
    Transit,
}

#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
pub enum ItemKind {
    Weapon,
    Cell,
    Med,
    Access,
    Tool,
    Ammo,
    Bandage,
}

/// What an item is, on the ground or carried. Which fields matter follows from `kind`.
#[derive(Clone, Debug, Layout)]
pub struct Item {
    pub kind: ItemKind,
    #[layout(optional)]
    pub lineage_id: Option<ItemId>,
    #[layout(optional)]
    pub quality: Option<u8>,
    /// Omitted: a pistol.
    #[layout(optional)]
    pub weapon_type: Option<WeaponKind>,
    /// A weapon's rounds. Omitted: what its definition first holds.
    #[layout(optional)]
    pub ammo: Option<u32>,
    #[layout(optional)]
    pub charge: Option<u32>,
    #[layout(optional)]
    pub capacity: Option<u32>,
    #[layout(optional)]
    pub count: Option<u32>,
    #[layout(optional)]
    pub family: Option<AmmoFamily>,
    #[layout(optional)]
    pub tool: Option<ToolKind>,
}

#[derive(Clone, Debug, Layout)]
pub struct HeldItem {
    #[layout(flatten)]
    pub item: Item,
    #[layout(optional)]
    pub instance_id: Option<ItemId>,
}

#[derive(Clone, Debug, Layout)]
pub struct MapItem {
    pub id: ItemId,
    #[layout(flatten)]
    pub item: Item,
    #[layout(flatten)]
    pub at: Spot,
    #[layout(optional)]
    pub building_id: Option<String>,
    #[layout(optional)]
    pub dropped_by: Option<String>,
    #[layout(optional)]
    pub pickup_after: Tick,
}

#[derive(Clone, Copy, Debug, Default, Layout)]
pub struct HeldInput {
    #[layout(optional)]
    pub sneak: bool,
}

#[derive(Clone, Copy, Debug, Default, Layout)]
pub struct HeldReserves {
    pub pistol: u32,
    pub automatic: u32,
    pub shotgun: u32,
}

/// A roster place as arranged. Countdowns are ticks still to run: a status holds, and an action waits, that long.
#[derive(Clone, Debug, Layout)]
pub struct Place {
    /// The place's actor, which its label does not say.
    pub actor: ActorId,
    pub id: String,
    /// Only a gladiator brings it into the match.
    pub kit: String,
    pub bot: bool,
    #[layout(flatten)]
    pub at: Spot,
    pub hp: f64,
    pub max_hp: f64,
    pub shield: f64,
    pub keys: u32,
    pub kills: u32,
    pub level: u8,
    pub status: PlayerStatus,
    pub heading: f64,
    pub input: HeldInput,
    #[layout(optional)]
    pub view_lag_ticks: Tick,
    pub cooldown: Tick,
    pub attack_cd: Tick,
    pub rail_cd: Tick,
    pub boost: Tick,
    pub cloak: Tick,
    pub revealed: Tick,
    pub stun: Tick,
    #[layout(optional)]
    pub inventory: Option<Vec<Option<HeldItem>>>,
    #[layout(optional)]
    pub selected_slot: u8,
    #[layout(optional)]
    pub reserves: Option<HeldReserves>,
    #[layout(optional)]
    pub reloads_completed: u32,
    #[layout(optional)]
    pub respawn_at: Option<Tick>,
    #[layout(optional)]
    pub aggressor: Option<String>,
    #[layout(optional)]
    pub aggression_until: Option<Tick>,
}

#[derive(Clone, Debug, Layout)]
pub struct MapGate {
    #[layout(flatten)]
    pub at: Spot,
    /// A door, or a gate nothing opens.
    pub kind: String,
    pub open: bool,
    /// Omitted: only a door is unlocked.
    #[layout(optional)]
    pub locked: Option<bool>,
    #[layout(optional)]
    pub building_id: Option<String>,
}

#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
pub enum MapTrapKind {
    Mine,
    Turret,
    Flame,
    Spider,
}

#[derive(Clone, Debug, Layout)]
pub struct MapTrap {
    pub kind: MapTrapKind,
    #[layout(flatten)]
    pub at: Spot,
    pub home_x: f64,
    pub home_y: f64,
    pub heading: f64,
    /// A phase of its own, so traps alike do not fire together.
    pub offset: Tick,
    pub cooldown: Tick,
    pub spent: bool,
    #[layout(optional)]
    pub aiming: bool,
    #[layout(optional)]
    pub firing: bool,
    #[layout(optional)]
    pub warning: bool,
    #[layout(optional)]
    pub target_id: Option<String>,
}

#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
#[layout(kebab)]
pub enum MapContainerKind {
    GunCase,
    StarredCase,
    AmmoCanister,
    Trunk,
}

#[derive(Clone, Debug, Layout)]
pub struct MapContainer {
    pub id: String,
    pub kind: MapContainerKind,
    #[layout(flatten)]
    pub at: Spot,
    /// Which way a trunk opens.
    #[layout(optional)]
    pub normal: Option<Spot>,
    pub labels: Vec<String>,
    /// Its tier schedule's weights where it stands (`siteWeights`).
    pub weights: [f64; 6],
}

/// Everything the match opens with but its bodies, which the setup lists beside this.
#[derive(Clone, Debug, Default, Layout)]
pub struct Opening {
    /// In roster order.
    pub players: Vec<Place>,
    pub items: Vec<MapItem>,
    /// The ID the arrangement would give its next item, when it has given any. The match numbers new items from the
    /// largest it holds, so another would renumber them.
    #[layout(optional)]
    pub next_item: Option<ItemId>,
    pub gates: Vec<MapGate>,
    pub traps: Vec<MapTrap>,
    pub chargers: Vec<Spot>,
    pub stations: Vec<Spot>,
    pub containers: Vec<MapContainer>,
    pub exits: Vec<Spot>,
    pub sensors: Vec<Spot>,
    /// The explosive barrels' prop numbers.
    pub barrels: Vec<u32>,
    /// Building labels, each at the number the match knows it by.
    pub buildings: Vec<String>,
    pub hazard_x: f64,
    /// Shots already in flight, which only a test arranges.
    pub projectiles: BTreeMap<ProjectileId, Projectile>,
}

/// `values` numbered by position.
fn numbered<K: Ord, V, T>(
    values: Vec<V>,
    key: fn(u32) -> K,
    mut build: impl FnMut(V) -> Built<T>,
) -> Built<BTreeMap<K, T>> {
    (0..)
        .zip(values)
        .map(|(i, value)| Ok((key(i), build(value)?)))
        .collect()
}

impl Item {
    fn equipment(&self, catalogue: &ItemCatalogue) -> Built<Equipment> {
        const UNDEFINED: &str = "opening equipment has no matching item definition";
        let quality = self.quality.unwrap_or(COMMON);
        let kind = match self.kind {
            ItemKind::Weapon => {
                let kind = self.weapon_type.unwrap_or(WeaponKind::Pistol);
                if !catalogue.supports(EquipmentKind::Firearm { kind, rounds: 0 }) {
                    return Err(UNDEFINED);
                }
                let first = catalogue.weapon_at_tier(kind, quality).shot.ammo;
                let rounds = self.ammo.unwrap_or(first);
                EquipmentKind::Firearm { kind, rounds }
            }
            ItemKind::Cell => EquipmentKind::Cell {
                charge: self.charge.unwrap_or(0),
                capacity: self.capacity.unwrap_or(0),
            },
            ItemKind::Med => EquipmentKind::Stack {
                kind: Utility::Medkit,
                count: self.count.unwrap_or(1),
            },
            ItemKind::Tool => {
                let kind = self.tool.ok_or("an opening tool lacks its kind")?;
                // A tool that is not counted holds none.
                let uncounted = u32::from(catalogue.throwable(kind).is_some());
                EquipmentKind::Tool {
                    kind,
                    count: self.count.unwrap_or(uncounted),
                }
            }
            ItemKind::Access | ItemKind::Ammo | ItemKind::Bandage => {
                return Err("an opening slot holds an item that cannot be carried");
            }
        };
        Ok(Equipment { kind, quality })
    }

    fn loot(&self, catalogue: &ItemCatalogue) -> Built<Loot> {
        Ok(match self.kind {
            ItemKind::Access => Loot::AccessKey,
            ItemKind::Bandage => Loot::Bandage,
            ItemKind::Ammo => {
                let (Some(family), Some(count)) = (self.family, self.count) else {
                    return Err("opening ammo lacks its family or count");
                };
                Loot::Ammo { family, count }
            }
            _ => Loot::Equipment(self.equipment(catalogue)?),
        })
    }
}

impl HeldItem {
    fn carried(&self, catalogue: &ItemCatalogue) -> Built<CarriedItem> {
        let id = self
            .instance_id
            .ok_or("an opening slot holds an unidentified item")?;
        // One lying on the ground may leave its count out; a slot states what it holds.
        let counted = match self.item.kind {
            ItemKind::Med => true,
            ItemKind::Tool => {
                (self.item.tool).is_some_and(|kind| catalogue.throwable(kind).is_some())
            }
            _ => false,
        };
        if counted && self.item.count.is_none() {
            return Err("an opening slot holds a stack without its count");
        }
        Ok(CarriedItem {
            id,
            lineage: self.item.lineage_id.unwrap_or(id),
            equipment: self.item.equipment(catalogue)?,
        })
    }
}

impl Place {
    fn actor(self, catalogue: &ItemCatalogue, named: &BTreeMap<String, ActorId>) -> Built<Actor> {
        let presence = match self.status {
            PlayerStatus::Active => Presence::Active,
            PlayerStatus::Eliminated => Presence::Eliminated,
            PlayerStatus::Respawning => Presence::Pending,
            PlayerStatus::Escaped => Presence::Escaped,
            PlayerStatus::Stranded => Presence::Stranded,
            PlayerStatus::Transit => return Err("an opening player is in transit"),
        };
        let kit = match self.actor.kind {
            ActorKind::Contestant => None,
            ActorKind::Gladiator => Some(Kit::named(&self.kit).ok_or("unknown opening kit")?),
        };
        let mut inventory = Inventory {
            selected: self.selected_slot,
            keys: self.keys,
            reloads_completed: self.reloads_completed,
            ..Inventory::default()
        };
        let held = self.inventory.unwrap_or_default();
        for (slot, item) in inventory.slots.iter_mut().zip(held) {
            *slot = item.map(|item| item.carried(catalogue)).transpose()?;
        }
        if let Some(HeldReserves {
            pistol,
            automatic,
            shotgun,
        }) = self.reserves
        {
            inventory.reserves = [pistol, automatic, shotgun];
        }
        let source = self.aggressor.and_then(|label| named.get(&label).copied());
        // A countdown `v` is over at tick `v`, so a status holds over [0, v).
        let window = |(status, expires_at)| {
            let active_from = 0;
            (expires_at > 0).then_some((
                status,
                Window {
                    active_from,
                    expires_at,
                },
            ))
        };
        let statuses = [
            (Status::Boost, self.boost),
            (Status::Cloak, self.cloak),
            (Status::Reveal, self.revealed),
            (Status::Stun, self.stun),
        ];
        Ok(Actor {
            presence,
            kit,
            level: self.level,
            kills: self.kills,
            vitals: Vitals::new(
                Pool::new(self.hp, self.max_hp),
                Pool::new(self.shield, MAX_SHIELD),
            ),
            aim: self.heading,
            sneak: self.input.sneak,
            view_lag: self.view_lag_ticks,
            inventory,
            hunter: None,
            frost: Vec::new(),
            launched_by: None,
            slam_at: 0,
            projector: None,
            dash: None,
            fling: None,
            channel: None,
            respawn_at: self.respawn_at,
            transit: None,
            bot: self.bot,
            aggression: source
                .zip(self.aggression_until)
                .map(|(source, expires_at)| Aggression { source, expires_at }),
            deadlines: Deadlines {
                skill_ready_at: self.cooldown,
                weapon_ready_at: self.attack_cd,
                transit_ready_at: self.rail_cd,
            },
            statuses: statuses.into_iter().filter_map(window).collect(),
        })
    }
}

impl MapTrap {
    fn trap(self, named: &BTreeMap<String, ActorId>) -> Trap {
        let kind = match self.kind {
            MapTrapKind::Mine => TrapKind::Mine {
                spent: self.spent,
                warning: self.warning,
            },
            MapTrapKind::Turret => TrapKind::Turret {
                aiming: self.aiming,
            },
            MapTrapKind::Flame => TrapKind::Flame {
                offset: self.offset,
                warning: self.warning,
                firing: self.firing,
            },
            MapTrapKind::Spider => TrapKind::Spider {
                home: [self.home_x, self.home_y],
                target: self.target_id.and_then(|label| named.get(&label).copied()),
            },
        };
        Trap {
            position: self.at.point(),
            heading: self.heading,
            ready_at: self.cooldown,
            kind,
        }
    }
}

impl MapContainer {
    fn container(self) -> Built<Container> {
        let kind = match self.kind {
            MapContainerKind::GunCase => ContainerKind::GunCase,
            MapContainerKind::StarredCase => ContainerKind::StarredCase,
            MapContainerKind::AmmoCanister => ContainerKind::AmmoCanister,
            MapContainerKind::Trunk => ContainerKind::Trunk {
                at: self.at.point(),
                normal: self.normal.ok_or("a trunk lacks its normal")?.point(),
            },
        };
        let roll = ContainerRoll {
            key: self.id,
            weights: self.weights,
            labels: self.labels,
        };
        Ok(Container {
            kind,
            opened: false,
            roll,
        })
    }
}

impl Opening {
    /// The state the match opens in, or why it cannot open.
    pub fn state(self, exit_slots: u32, catalogue: &ItemCatalogue) -> Built<State> {
        let count = self.players.len();
        let named: BTreeMap<_, _> = (self.players.iter())
            .map(|place| (place.id.clone(), place.actor))
            .collect();
        if named.len() != count {
            return Err("two opening players share a label");
        }
        let listed = self.buildings.len();
        let buildings: BTreeMap<_, _> = self.buildings.into_iter().zip(0..).collect();
        if buildings.len() != listed {
            return Err("two buildings share a label");
        }
        let building = |label: Option<String>| match label {
            None => Ok(None),
            Some(label) => (buildings.get(&label).copied().map(Some))
                .ok_or("the opening names a building it does not list"),
        };
        let mut actors = BTreeMap::new();
        for place in self.players {
            let id = place.actor;
            if (actors.insert(id, place.actor(catalogue, &named)?)).is_some() {
                return Err("two opening players share a seat");
            }
        }
        let mut items = BTreeMap::new();
        for MapItem {
            id,
            item,
            at,
            building_id,
            dropped_by,
            pickup_after,
        } in self.items
        {
            let dropped_by = match dropped_by {
                None => None,
                Some(label) => {
                    Some(*(named.get(&label)).ok_or("an unknown player dropped an opening item")?)
                }
            };
            let ground = GroundItem {
                building: building(building_id)?,
                loot: item.loot(catalogue)?,
                lineage: item.lineage_id.filter(|&lineage| lineage != id),
                // The match places every ground item itself, on its first tick.
                unplaced_at: Some(at.point()),
                dropped_by,
                pickup_ready_at: pickup_after,
            };
            if items.insert(id, ground).is_some() {
                return Err("two opening items share an ID");
            }
        }
        let held = (actors.values())
            .flat_map(|actor: &Actor| actor.inventory.slots.iter().flatten())
            .flat_map(|item| [item.id, item.lineage]);
        let lying = (items.iter()).flat_map(|(&id, item)| [id, item.lineage.unwrap_or(id)]);
        let largest = held.chain(lying).max().map_or(0, |id| id.0);
        if (self.next_item).is_some_and(|next| next.0 != largest.saturating_add(1)) {
            return Err("the next item ID is not one past the largest held");
        }
        let station = |kind| {
            move |at: Spot| Station {
                kind,
                position: at.point(),
            }
        };
        let stations = (self
            .chargers
            .into_iter()
            .map(station(StationKind::Charging)))
        .chain(self.stations.into_iter().map(station(StationKind::Transit)));
        Ok(State {
            actors,
            items,
            projectiles: self.projectiles,
            gates: numbered(self.gates, GateId, |gate| {
                let door = gate.kind == "door";
                Ok(Gate {
                    building: building(gate.building_id)?,
                    open: gate.open,
                    locked: gate.locked.unwrap_or(!door),
                    door,
                    position: gate.at.point(),
                })
            })?,
            traps: numbered(self.traps, TrapId, |trap| Ok(trap.trap(&named)))?,
            stations: (0..).map(StationId).zip(stations).collect(),
            containers: numbered(self.containers, ContainerId, MapContainer::container)?,
            barrels: (self.barrels.into_iter())
                .map(|prop| (prop, Barrel::default()))
                .collect(),
            exits: (self.exits.into_iter())
                .map(|at| Extraction {
                    position: at.point(),
                    slots: exit_slots,
                })
                .collect(),
            sensors: self.sensors.into_iter().map(Spot::point).collect(),
            hazard_x: Some(self.hazard_x),
            ..State::default()
        })
    }
}
