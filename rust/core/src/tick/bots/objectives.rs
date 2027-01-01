use super::*;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Goal {
    Cell(u32),
    Loot(LootTarget),
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum LootTarget {
    Item(ItemId),
    Container(ContainerId),
}

#[derive(Default)]
pub(super) struct Pursuit {
    cell: Option<u32>,
    entered: Option<Tick>,
    abandoned: BTreeSet<u32>,
    ignored: BTreeMap<LootTarget, Tick>,
    goal: Option<Goal>,
    closest: f64,
    progressed: Tick,
    seen: BTreeSet<u32>,
    seen_count: usize,
    frontier: Vec<u32>,
}

impl Pursuit {
    pub fn abandon(&mut self) {
        if let Some(cell) = self.cell.take() {
            self.abandoned.insert(cell);
        }
    }

    pub fn ignore(&mut self, item: LootTarget, tick: Tick) {
        self.ignored.insert(item, tick.saturating_add(600));
    }

    fn stalled(&mut self, tick: Tick, goal: Goal, d: f64) -> bool {
        if self.goal == Some(goal) && d >= self.closest - 16.0 {
            return tick - self.progressed > 120;
        }
        self.goal = Some(goal);
        self.closest = d;
        self.progressed = tick;
        false
    }

    pub fn track_loot(
        &mut self,
        tick: Tick,
        pos: Point,
        loot: Option<(LootTarget, Point)>,
    ) -> bool {
        self.cell = None;
        if let Some((target, at)) = loot {
            return target != LootTarget::Item(ItemId(0))
                && self.stalled(tick, Goal::Loot(target), distance(pos, at));
        }
        self.goal = None;
        false
    }

    pub fn reset_progress(&mut self) {
        self.goal = None;
    }

    fn refresh_frontier(&mut self, known: &[u32], cols: usize, rows: usize) {
        for &cell in &known[self.seen_count..] {
            if !self.seen.insert(cell) {
                continue;
            }
            self.frontier.retain(|&candidate| candidate != cell);
            let (col, row) = (cell as usize % cols, cell as usize / cols);
            let neighbors = [
                (col + 1 < cols).then_some(cell + 1),
                (row + 1 < rows).then_some(cell + cols as u32),
                (row > 0).then(|| cell - cols as u32),
                (col > 0).then(|| cell - 1),
            ];
            for next in neighbors.into_iter().flatten() {
                if !self.seen.contains(&next) && !self.frontier.contains(&next) {
                    self.frontier.push(next);
                }
            }
        }
        self.seen_count = known.len();
    }

    fn explore(
        &mut self,
        ctx: &Context<'_>,
        memory: &Memory,
        pos: Point,
        avoid: &[Cue],
    ) -> Option<Point> {
        let tick = ctx.view.tick;
        let ground = |cell: u32, [x, y]: Point| {
            !memory.surveyed.contains(&cell)
                || ctx.actor_bodies.inside([x, y], 0.0, ctx.view.bounds)
        };
        let loud = |at| avoid.iter().any(|cue| distance(cue.at, at) < 900.0);
        if self.cell.is_some_and(|cell| loud(ctx.centre(cell))) {
            self.cell = None;
        }
        if let Some(cell) = self.cell {
            let at = ctx.centre(cell);
            let settled =
                memory.seen.contains(&cell) || at[0] <= ctx.wall() + 300.0 || !ground(cell, at);
            let inside = ctx.cell_at(pos) == Some(cell);
            let arrived = if inside {
                tick - *self.entered.get_or_insert(tick) > DISCOVERY_INTERVAL
            } else {
                self.entered = None;
                false
            };
            if !settled && !arrived && !self.stalled(tick, Goal::Cell(cell), distance(pos, at)) {
                return Some(at);
            }
            if !memory.seen.contains(&cell) {
                self.abandoned.insert(cell);
            }
            self.cell = None;
        }
        let crate::navigation::Grid { cols, rows, .. } = ctx.grid();
        if cols == 0 || rows == 0 {
            return None;
        }
        self.refresh_frontier(&memory.seen_order, cols, rows);
        let best = self
            .frontier
            .iter()
            .filter_map(|&cell| {
                let at = ctx.centre(cell);
                (!self.abandoned.contains(&cell)
                    && at[0] > ctx.wall() + 300.0
                    && ground(cell, at)
                    && !loud(at))
                .then(|| (cell, at, distance(pos, at) - (at[0] - pos[0]) * 0.5))
            })
            .min_by(|a, b| a.2.total_cmp(&b.2))?;
        self.cell = Some(best.0);
        self.entered = None;
        Some(best.1)
    }
}

/// Below this health a contestant bot uses a medkit.
const MEDKIT_LINE: f64 = 65.0;

/// Health once the pending bleed has drained: what a bot judges its health by (B-06).
pub(super) fn after_bleed(vitals: &Vitals) -> f64 {
    vitals.health.current - vitals.bleed.map_or(0.0, |bleed| bleed.pending)
}

/// Bleeding badly: the pending bleed would take health below the medkit line, so the bot seeks a cure or heals (B-06,
/// Corey 2026-12-04). A bot that is not bleeding is never bleeding badly; below the line it heals as before.
pub(super) fn bleeding_badly(vitals: &Vitals) -> bool {
    vitals.bleed.is_some() && after_bleed(vitals) < MEDKIT_LINE
}

pub(super) struct EquipmentIntent {
    pub input: Input,
    pub cell: Option<u32>,
    pub cell_chargeable: bool,
    inventory: Inventory,
    selected: Option<u8>,
    hp: f64,
    /// Whether the bot would take a bandage it knows of nearby (B-06): bleeding badly with no kit about to cure it.
    wants_bandage: bool,
    /// The bot starts a channelled kit this tick, so it stands still, as at a charger (review 1350).
    pub kit_start: bool,
}

impl EquipmentIntent {
    /// `threatened`: a threat is in sight, so a channelled kit is not started (B-04).
    pub fn new(ctx: &Context<'_>, id: ActorId, has_inventory: bool, threatened: bool) -> Self {
        let actor = &ctx.view.state.actors[&id];
        let tick = ctx.view.tick;
        let kit_channel = ctx.rules.items.switches.kit_channel;
        let mut view = Self {
            input: Input::default(),
            cell: None,
            cell_chargeable: false,
            inventory: actor.inventory,
            selected: None,
            hp: after_bleed(&actor.vitals),
            wants_bandage: id.kind == ActorKind::Contestant && bleeding_badly(&actor.vitals),
            kit_start: false,
        };
        // Whether a medkit used now would take: the core's own test, so a kit it cannot use is never selected (a burnt
        // maximum below the line at full health, say). A channelled kit also mends bleed alone.
        let kit_applies = if kit_channel {
            actor.vitals.hurt()
        } else {
            actor.vitals.health.short()
        };
        let mut cells =
            actor
                .inventory
                .slots
                .iter()
                .flatten()
                .filter_map(|item| match item.equipment.kind {
                    EquipmentKind::Cell { charge, capacity } => Some((charge, capacity)),
                    _ => None,
                });
        view.cell = cells.clone().next().map(|(charge, _)| charge);
        view.cell_chargeable = cells
            .any(|(charge, capacity)| charge < ctx.rules.items.catalogue.cell_capacity(capacity));
        if !has_inventory {
            return view;
        }
        let slots = &actor.inventory.slots;
        let utility = slots.iter().position(|item| {
            item.is_some_and(|item| match item.equipment.kind {
                // A channelled kit starts only with no threat in sight (B-04).
                EquipmentKind::Stack {
                    kind: Utility::Medkit,
                    ..
                } => {
                    after_bleed(&actor.vitals) < MEDKIT_LINE
                        && kit_applies
                        && !(kit_channel && threatened)
                }
                _ => false,
            })
        });
        let loaded = slots
            .iter()
            .enumerate()
            .filter_map(|(slot, item)| {
                let equipment = item.as_ref()?.equipment;
                matches!(equipment.kind, EquipmentKind::Firearm { rounds, .. } if rounds > 0)
                    .then_some((equipment.quality, std::cmp::Reverse(slot)))
            })
            .max()
            .map(|(_, std::cmp::Reverse(slot))| slot);
        let selected = utility
            .or(loaded)
            .or_else(|| {
                slots.iter().position(|item| {
                    item.is_some_and(|item| reloadable(ctx, &actor.inventory, item.equipment))
                })
            })
            .unwrap_or(0) as u8;
        view.selected = Some(selected);
        if selected != actor.inventory.selected {
            view.input.slot = Some(selected);
        }
        if let Some(utility) = utility
            && actor.deadlines.weapon_ready_at <= tick
            && id.kind == ActorKind::Contestant
            && let EquipmentKind::Stack { kind, count } = slots[utility].unwrap().equipment.kind
        {
            let applies = match kind {
                Utility::Medkit => kit_applies,
            };
            if applies {
                view.input.utility_slot = Some(utility as u8);
                if kind == Utility::Medkit {
                    // A completed kit channel ends the bleed as well as healing.
                    let from = if kit_channel {
                        view.wants_bandage = false;
                        view.kit_start = true;
                        actor.vitals.health.current
                    } else {
                        view.hp
                    };
                    view.hp = (from + ctx.rules.items.catalogue.consumable(Utility::Medkit).amount)
                        .min(actor.vitals.health.max);
                }
                if count <= 1 {
                    view.inventory.slots[utility] = None;
                }
            }
        }
        view
    }

    pub fn reload(&self, ctx: &Context<'_>, actor: &Actor, no_enemy: bool) -> bool {
        self.selected.and_then(|slot| actor.inventory.item(slot)).is_some_and(|held| {
            matches!(held.equipment.kind, EquipmentKind::Firearm { rounds, .. } if (rounds == 0 || no_enemy)
                && reloadable(ctx, &actor.inventory, held.equipment))
        })
    }
}

fn is_cell(loot: Loot) -> bool {
    matches!(
        loot,
        Loot::Equipment(Equipment {
            kind: EquipmentKind::Cell { .. },
            ..
        })
    )
}

fn reloadable(ctx: &Context<'_>, inventory: &Inventory, item: Equipment) -> bool {
    ctx.rules.items.reloading.as_ref().is_some_and(|_| {
        matches!(item.kind, EquipmentKind::Firearm { kind, rounds }
        if ctx.rules.items.catalogue.weapon_at_tier(kind, item.quality).magazine.as_ref().is_some_and(|magazine| inventory.reloadable_rounds(magazine, rounds) > 0))
    })
}

fn accessible(ctx: &Context<'_>, memory: Option<&Memory>, item: &GroundItem, keys: u32) -> bool {
    keys > 0
        || item.building.is_none_or(|building| {
            memory.is_none_or(|memory| {
                !memory.gates.iter().any(|(id, seen)| {
                    seen.locked
                        && !seen.open
                        && ctx
                            .view
                            .state
                            .gates
                            .get(id)
                            .is_some_and(|gate| gate.building == Some(building))
                })
            })
        })
}

fn carried_ammo_room(ctx: &Context<'_>, inventory: &Inventory, family: Option<AmmoFamily>) -> bool {
    let items = &ctx.rules.items;
    let Some(tuning) = &items.reloading else {
        return false;
    };
    inventory.slots.iter().flatten().any(|item| {
        let EquipmentKind::Firearm { kind, .. } = item.equipment.kind else {
            return false;
        };
        items
            .catalogue
            .weapon_at_tier(kind, item.equipment.quality)
            .magazine
            .as_ref()
            .is_some_and(|magazine| {
                family.is_none_or(|family| family == magazine.family)
                    && inventory.reserve_room(magazine.family, tuning) > 0
            })
    })
}

fn wants_loot(ctx: &Context<'_>, equip: &EquipmentIntent, loot: Loot) -> bool {
    let inventory = &equip.inventory;
    let items = &ctx.rules.items;
    let refill = |kind: WeaponKind, quality, rounds| {
        if let Some(tuning) = &items.reloading {
            items
                .catalogue
                .weapon_at_tier(kind, quality)
                .magazine
                .as_ref()
                .is_some_and(|magazine| inventory.reserve_room(magazine.family, tuning) > 0)
        } else {
            rounds < items.catalogue.weapon_at_tier(kind, quality).shot.max_ammo
        }
    };
    match loot {
        Loot::AccessKey => true,
        // Sought only while bleeding badly (B-06); the core lets a bleeding contestant take one in reach regardless.
        Loot::Bandage => equip.wants_bandage,
        Loot::Ammo { family, .. } => carried_ammo_room(ctx, inventory, Some(family)),
        Loot::Equipment(source) => {
            let empty = inventory.slots[..items.ordinary_slot_count()]
                .iter()
                .any(Option::is_none);
            let matches = inventory
                .slots
                .iter()
                .flatten()
                .filter(|item| item.equipment.quality == source.quality);
            match source.kind {
                EquipmentKind::Stack { kind, .. } => {
                    (kind != Utility::Medkit || equip.hp < 75.0)
                        && (empty
                            || matches.clone().any(|i| {
                                matches!(i.equipment.kind,
                        EquipmentKind::Stack { kind: held, count } if held == kind && count < items.catalogue.consumable(kind).stack_capacity)
                            }))
                }
                EquipmentKind::Firearm { kind, rounds } => {
                    let mut matched = matches.filter_map(|i| match i.equipment.kind {
                        EquipmentKind::Firearm { kind: held, rounds } if held == kind => {
                            Some(rounds)
                        }
                        _ => None,
                    });
                    rounds != 0
                        && !matched.clone().any(|r| !refill(kind, source.quality, r))
                        && (empty || matched.any(|r| refill(kind, source.quality, r)))
                }
                EquipmentKind::Tool { kind, count } => {
                    super::tools::wants_tool(items, inventory, kind, count, source.quality)
                }
                EquipmentKind::Cell { .. } => false,
            }
        }
    }
}

fn wants_manual_firearm(ctx: &Context<'_>, inventory: &Inventory, item: &GroundItem) -> bool {
    let Loot::Equipment(equipment) = item.loot else {
        return false;
    };
    let EquipmentKind::Firearm { rounds, .. } = equipment.kind else {
        return false;
    };
    item.dropped_by.is_none() || rounds > 0 || reloadable(ctx, inventory, equipment)
}

fn nearby_loot(pos: Point, at: Point, retained: bool) -> bool {
    let margin = if retained { 30.0 } else { 0.0 };
    at[0] >= pos[0] - 60.0 - margin && distance(pos, at) < 210.0 + margin
}

pub(super) fn visible_upgrade(
    ctx: &Context<'_>,
    actor: ActorId,
    pos: Point,
    id: ItemId,
) -> Option<(Point, u8, upgrades::Upgrade)> {
    let seen = ctx.memory.get(&actor)?.items.get(&id)?;
    let Loot::Equipment(equipment) = seen.item.loot else {
        return None;
    };
    if equipment.quality <= 1 || !matches!(equipment.kind, EquipmentKind::Firearm { .. }) {
        return None;
    }
    let item = ctx.view.state.items.get(&id)?;
    let inventory = &ctx.view.state.actors[&actor].inventory;
    let mut upgrade_equipment = equipment;
    if ctx.rules.items.switches.manual_weapon_pickup {
        if !wants_manual_firearm(ctx, inventory, item) {
            return None;
        }
        // Upgrade selection only needs to know whether the ground weapon is usable.
        if let EquipmentKind::Firearm { ref mut rounds, .. } = upgrade_equipment.kind {
            *rounds = 1;
        }
    }
    let upgrade = upgrades::select_upgrade(inventory, upgrade_equipment, &ctx.rules.items)?;
    let at = item.position(ctx.bodies.position(BodyId::Item(id)))?;
    if at[0] <= ctx.wall() + 100.0
        || item.loot != seen.item.loot
        || (item.dropped_by == Some(actor) && ctx.view.tick < item.pickup_ready_at)
        || !ctx.visible_point(pos, at)
    {
        return None;
    }
    Some((at, equipment.quality, upgrade))
}

/// A firearm or tool that only an interaction takes (#1607, #1741), which the bot wants and can take without a swap.
pub(super) fn visible_manual_pickup(
    ctx: &Context<'_>,
    actor: ActorId,
    pos: Point,
    id: ItemId,
) -> Option<Point> {
    let item = ctx.view.state.items.get(&id)?;
    let rules = &ctx.rules.items;
    let Loot::Equipment(equipment) = item.loot else {
        return None;
    };
    if !rules.manual_pickup(item.loot) {
        return None;
    }
    let seen = ctx.memory.get(&actor).map(|memory| memory.items.get(&id));
    let inventory = &ctx.view.state.actors[&actor].inventory;
    let at = item.position(ctx.bodies.position(BodyId::Item(id)))?;
    let wanted = match equipment.kind {
        EquipmentKind::Tool { kind, count } => {
            super::tools::wants_tool(rules, inventory, kind, count, equipment.quality)
        }
        _ => {
            inventory.slots[..rules.ordinary_slot_count()]
                .iter()
                .any(Option::is_none)
                && wants_manual_firearm(ctx, inventory, item)
        }
    };
    (wanted
        && nearby_loot(pos, at, false)
        && at[0] > ctx.wall() + 100.0
        && seen.is_none_or(|seen| seen.is_some_and(|seen| item.loot == seen.item.loot))
        && !(item.dropped_by == Some(actor) && ctx.view.tick < item.pickup_ready_at)
        && ctx.visible_point(pos, at))
    .then_some(at)
}

#[allow(clippy::too_many_arguments)]
pub(super) fn choose(
    ctx: &Context<'_>,
    id: ActorId,
    pos: Point,
    lead: Option<Point>,
    opportunistic: bool,
    enemy: Option<f64>,
    pursuit: &mut Pursuit,
    equip: &mut EquipmentIntent,
) -> (Point, bool, Option<LootTarget>, super::GoalKind) {
    let tick = ctx.view.tick;
    let memory = ctx.memory.get(&id);
    let actor = &ctx.view.state.actors[&id];
    let known = |at| ctx.discovered(memory, at);
    let mut items = Vec::new();
    if let Some(memory) = memory {
        items.extend(
            memory
                .item_order
                .iter()
                .map(|&id| (id, memory.items[&id].at, memory.items[&id].item)),
        );
    } else {
        items.extend(ctx.view.state.items.iter().filter_map(|(&id, item)| {
            item.position(ctx.bodies.position(BodyId::Item(id)))
                .map(|at| (id, at, *item))
        }));
    }
    let allowed = |id, at: Point, item: &GroundItem| {
        at[0] > ctx.wall() + 100.0
            && (memory.is_none()
                || pursuit
                    .ignored
                    .get(&LootTarget::Item(id))
                    .is_none_or(|&until| until <= tick))
            && accessible(ctx, memory, item, actor.inventory.keys)
    };
    let exit = ctx.known_exit_from(pos, known, |index| ctx.exit_spent(memory, index));
    let mut goal = (exit, false, None, super::GoalKind::Exit);
    let charged = equip.cell.is_some_and(|charge| charge >= 1);
    let objective = if equip.cell.is_none() {
        items
            .iter()
            .filter(|&&(id, at, item)| is_cell(item.loot) && allowed(id, at, &item))
            .min_by(|a, b| distance(pos, a.1).total_cmp(&distance(pos, b.1)))
            .map(|&(id, at, _)| {
                (
                    at,
                    false,
                    Some(LootTarget::Item(id)),
                    super::GoalKind::Battery,
                )
            })
    } else if !charged {
        ctx.view
            .state
            .stations
            .values()
            .filter(|s| {
                s.kind == StationKind::Charging
                    && s.position[0] > ctx.wall() + 100.0
                    && known(s.position)
            })
            .min_by(|a, b| distance(pos, a.position).total_cmp(&distance(pos, b.position)))
            .map(|s| (s.position, false, None, super::GoalKind::Charger))
    } else {
        None
    };
    let item_rules = &ctx.rules.items;
    let ordinary_slots = &equip.inventory.slots[..item_rules.ordinary_slot_count()];
    let pursuing_battery = objective.is_some() && equip.cell.is_none();
    let free_slots = ordinary_slots.iter().filter(|item| item.is_none()).count();
    let battery_drop_slot = if pursuing_battery && free_slots == 0 {
        ordinary_slots
            .iter()
            .position(|item| {
                item.is_some_and(|item| match item.equipment.kind {
                    EquipmentKind::Firearm { rounds, .. } => {
                        rounds == 0 && !reloadable(ctx, &actor.inventory, item.equipment)
                    }
                    _ => true,
                })
            })
            .or_else(|| {
                item_rules
                    .switches
                    .dedicated_tool_slot
                    .then_some(ordinary_slots.len() - 1)
            })
    } else {
        None
    };
    if let Some(slot) = battery_drop_slot {
        equip.input.drop = Some(DropSlot::Slot(slot as u8));
    }
    let previous_loot = match pursuit.goal {
        Some(Goal::Loot(target)) => Some(target),
        _ => None,
    };
    // Range selects a new errand. A real route around a wall can initially
    // increase both distance and backtracking. Keep the same progress clock
    // until the item is lost, outranked, unreachable or stalled.
    let in_loot_range = |target, at| {
        let retained = previous_loot == Some(target);
        ctx.settings.avoidance && retained || nearby_loot(pos, at, retained)
    };
    let loot = if item_rules.switches.dedicated_tool_slot && pursuing_battery && free_slots <= 1 {
        None
    } else if actor.channel.is_none() && enemy.is_none_or(|d| d > 250.0) {
        if let Some(slot) = battery_drop_slot {
            equip.inventory.slots[slot] = None;
        }
        let loose = items.iter().filter_map(|&(item_id, at, item)| {
            let target = LootTarget::Item(item_id);
            if !in_loot_range(target, at) || !allowed(item_id, at, &item) {
                return None;
            }
            let (at, tier) = visible_upgrade(ctx, id, pos, item_id)
                .filter(|&(at, _, _)| in_loot_range(target, at))
                .map_or((at, 0), |(at, tier, _)| (at, tier));
            let wanted = if item_rules.switches.manual_weapon_pickup
                && matches!(
                    item.loot,
                    Loot::Equipment(Equipment {
                        kind: EquipmentKind::Firearm { .. },
                        ..
                    })
                ) {
                free_slots > 0 && wants_manual_firearm(ctx, &equip.inventory, &item)
            } else {
                wants_loot(ctx, equip, item.loot)
            };
            (tier > 0 || wanted).then_some((target, at, tier, false))
        });
        let cases = memory
            .into_iter()
            .flat_map(|m| &m.containers)
            .filter_map(|(&id, case)| {
                let target = LootTarget::Container(id);
                ((match case.kind {
                    ContainerKind::AmmoCanister => carried_ammo_room(ctx, &equip.inventory, None),
                    ContainerKind::StarredCase => {
                        free_slots > 0
                            || (equip.inventory.slots[inventory::TOOL_SLOT].is_none()
                                && super::tools::any_supported_tool(item_rules, &equip.inventory))
                    }
                    ContainerKind::GunCase => free_slots > 0,
                    ContainerKind::Trunk { .. } => {
                        free_slots > 0
                            || equip.wants_bandage
                            || carried_ammo_room(ctx, &equip.inventory, None)
                    }
                }) && case.at[0] > ctx.wall() + 100.0
                    && in_loot_range(target, case.at)
                    && pursuit
                        .ignored
                        .get(&target)
                        .is_none_or(|&until| until <= tick))
                .then_some((target, case.at, 0, case.kind == ContainerKind::StarredCase))
            });
        loose
            .chain(cases)
            .min_by(|a, b| {
                (b.2, b.3)
                    .cmp(&(a.2, a.3))
                    .then_with(|| (Some(b.0) == previous_loot).cmp(&(Some(a.0) == previous_loot)))
                    .then_with(|| distance(pos, a.1).total_cmp(&distance(pos, b.1)))
            })
            .map(|(target, at, _, _)| {
                let kind = match target {
                    LootTarget::Item(_) => super::GoalKind::LootItem,
                    LootTarget::Container(_) => super::GoalKind::LootContainer,
                };
                (at, false, Some(target), kind)
            })
    } else {
        None
    };
    if let Some(objective) = objective {
        goal = objective;
    } else if let Some(memory) = memory
        && loot.is_none()
        && !(charged && known(exit))
    {
        if let Some(lead) = lead {
            goal.0 = lead;
            goal.3 = super::GoalKind::Lead;
        } else {
            let avoid = if ctx.settings.hearing && !opportunistic {
                ctx.cues.heard(id, tick)
            } else {
                Vec::new()
            };
            if let Some(at) = pursuit.explore(ctx, memory, pos, &avoid) {
                goal = (at, true, None, super::GoalKind::Explore);
            } else if !known(exit) {
                goal.0 = pos;
                goal.3 = super::GoalKind::Stay;
            }
        }
    }
    loot.unwrap_or(goal)
}
