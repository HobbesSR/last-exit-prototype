//! Inventory commands and item claims for the staged tick (27.2 R1, R3, R4 and R8).

use crate::layout::Layout;
use std::collections::BTreeSet;

use crate::grid::Grid;
use crate::math::{cos, hypot, sin};

use super::placement::DropPlan;
use super::*;

const STUN_PULSE_DURATION: Tick = 30;
const THROW_PROJECTILE_ORDINAL: u32 = 8;
const OWNER_LOCKOUT: Tick = 20;
const PICKUP_CONTEST: u64 = 0x7069_636b_0000_0000;

/// How a match's inventory and pickups behave, each off unless its content says otherwise.
#[derive(Clone, Copy, Debug, Default, Layout, PartialEq)]
pub struct ItemSwitches {
    /// Four ordinary slots and a dedicated tool slot.
    #[layout(optional)]
    pub dedicated_tool_slot: bool,
    /// Firing while the selected firearm's magazine is empty starts a reload when compatible reserve ammo is held
    /// (#1615).
    #[layout(optional)]
    pub auto_reload: bool,
    /// Firearms require an interaction. Fresh firearm ammo goes into family reserves (#1607).
    #[layout(optional)]
    pub manual_weapon_pickup: bool,
    /// Tools require an interaction: E takes one into the empty tool slot or swaps out the held tool (#1741).
    #[layout(optional)]
    pub manual_tool_pickup: bool,
    /// A medkit channels for `channel_ticks` and heals and ends bleeding on completion, instead of healing at once
    /// (#1558).
    #[layout(optional)]
    pub kit_channel: bool,
}

impl ItemSwitches {
    pub(super) fn ordinary_slot_count(self) -> usize {
        if self.dedicated_tool_slot {
            4
        } else {
            SLOT_COUNT
        }
    }
}

#[derive(Default)]
pub struct ItemRules {
    pub catalogue: ItemCatalogue,
    pub reloading: Option<ReloadTuning>,
    pub drops: DropTuning,
    pub switches: ItemSwitches,
}

#[derive(Clone, Copy, Debug)]
pub enum ItemIntent {
    StunPulse {
        actor: ActorId,
        cell: ItemId,
    },
    Utility {
        actor: ActorId,
        kind: Utility,
    },
    /// Start channelling the carried medkit `cell`.
    Kit {
        actor: ActorId,
        cell: ItemId,
    },
    Drop(DropRequest),
}

#[derive(Clone, Copy, Debug)]
enum DropSource {
    Slot { slot: u8, item: ItemId },
    Reserve { family: AmmoFamily, count: u32 },
}

#[derive(Clone, Copy, Debug)]
pub struct DropRequest {
    pub(super) owner: ActorId,
    source: DropSource,
    mandatory: bool,
}

impl DropRequest {
    pub(super) fn ordinal(self) -> u32 {
        match self.source {
            DropSource::Slot { slot, .. } => u32::from(slot) * 4,
            DropSource::Reserve { family, .. } => (SLOT_COUNT as u32 + family as u32) * 4,
        }
    }

    fn refusal(self) -> Rejection {
        match self.source {
            DropSource::Slot { .. } => Rejection::Drop,
            DropSource::Reserve { family, .. } => Rejection::DropAmmo(family),
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct ItemClaim {
    pub(super) item: ItemId,
    pub(super) distance: f64,
    explicit: bool,
    /// The slot whose item the pickup drops, and that item.
    swap: Option<(u8, CarriedItem)>,
}

fn reject(facts: &mut Vec<Fact>, actor: ActorId, reason: Rejection) {
    facts.push(Fact::Rejected { actor, reason });
}

impl ItemRules {
    fn manual_firearm(&self, loot: Loot) -> bool {
        self.switches.manual_weapon_pickup
            && matches!(
                loot,
                Loot::Equipment(Equipment {
                    kind: EquipmentKind::Firearm { .. },
                    ..
                })
            )
    }

    fn manual_tool(&self, loot: Loot) -> bool {
        self.switches.manual_tool_pickup
            && matches!(
                loot,
                Loot::Equipment(Equipment {
                    kind: EquipmentKind::Tool { .. },
                    ..
                })
            )
    }

    /// Loot that walking over never takes: only E or Hand picks it up (#1607, #1741).
    pub(super) fn manual_pickup(&self, loot: Loot) -> bool {
        self.manual_firearm(loot) || self.manual_tool(loot)
    }

    pub(super) fn ordinary_slot_count(&self) -> usize {
        self.switches.ordinary_slot_count()
    }

    pub(super) fn prepare(
        &self,
        view: &IntakeView<'_>,
        commands: &[Command],
        writes: &mut Intake,
    ) -> (Vec<ItemIntent>, BTreeSet<ActorId>) {
        let tick = view.start.tick;
        let mut intents = Vec::new();
        let mut attacks = BTreeSet::new();
        let mut commands = commands.iter().peekable();
        for (&id, actor) in &view.start.state.actors {
            let command = commands.next_if(|command| command.actor == id);
            if id.kind != ActorKind::Contestant || actor.presence != Presence::Active {
                continue;
            }
            let mut inventory = actor.inventory;
            let stunned = actor
                .statuses
                .get(&Status::Stun)
                .is_some_and(|window| window.contains(tick));
            if let Some((weapon, rounds)) = inventory.complete_reload(tick, stunned, self) {
                writes.facts.push(Fact::Reloaded {
                    actor: id,
                    weapon,
                    rounds,
                });
            }
            if let Some(command) = command {
                if self.switches.dedicated_tool_slot
                    && !stunned
                    && command.input.skill
                    && let Some(origin) = view.bodies.position(BodyId::Actor(id))
                {
                    if let Some(intent) = self.prepare_stun_pulse(command, &mut inventory) {
                        intents.push(intent);
                    } else {
                        self.prepare_throw(command, actor, origin, &mut inventory, writes);
                    }
                }
                let attack = self.prepare_command(
                    command,
                    actor,
                    stunned,
                    &mut inventory,
                    &mut intents,
                    writes,
                );
                if attack {
                    attacks.insert(id);
                }
            }
            if inventory != actor.inventory {
                writes.inventories.insert(id, inventory);
            }
        }
        (intents, attacks)
    }

    fn prepare_stun_pulse(
        &self,
        command: &Command,
        inventory: &mut Inventory,
    ) -> Option<ItemIntent> {
        let dropped = command.input.drop.map(|slot| match slot {
            DropSlot::Selected => inventory.selected,
            DropSlot::Slot(slot) => slot,
        });
        let tool_slot = inventory::TOOL_SLOT as u8;
        if dropped == Some(tool_slot)
            || !inventory.item(tool_slot).is_some_and(|item| {
                matches!(
                    item.equipment.kind,
                    EquipmentKind::Tool {
                        kind: ToolKind::StunPulse,
                        ..
                    }
                )
            })
        {
            return None;
        }
        let cell = inventory.spend_cell(&self.catalogue, dropped)?;
        Some(ItemIntent::StunPulse {
            actor: command.actor,
            cell,
        })
    }

    fn prepare_throw(
        &self,
        command: &Command,
        actor: &Actor,
        origin: Point,
        inventory: &mut Inventory,
        writes: &mut Intake,
    ) {
        let dropped = command.input.drop.map(|slot| match slot {
            DropSlot::Selected => inventory.selected,
            DropSlot::Slot(slot) => slot,
        });
        let tool_slot = inventory::TOOL_SLOT as u8;
        if dropped == Some(tool_slot) {
            return;
        }
        let Some(item) = inventory.item(tool_slot) else {
            return;
        };
        let EquipmentKind::Tool { kind, count } = item.equipment.kind else {
            return;
        };
        let Some(tuning) = self.catalogue.throwable(kind) else {
            return;
        };
        let tick = command.tick;
        if tick < actor.deadlines.skill_ready_at {
            writes.facts.push(Fact::Rejected {
                actor: command.actor,
                reason: Rejection::SkillCooldown,
            });
            return;
        }
        if count == 0 {
            return;
        }
        inventory.use_tool(kind, count);
        writes
            .skill_ready_at
            .insert(command.actor, tick.saturating_add(tuning.cooldown));
        let aim = command.input.aim.unwrap_or(actor.aim);
        writes.projectiles.insert(
            (command.actor, THROW_PROJECTILE_ORDINAL),
            Projectile {
                source: Entity::Actor(command.actor),
                position: origin,
                velocity: [cos(aim) * tuning.speed, sin(aim) * tuning.speed],
                damage: tuning.damage,
                bleed: 0.0,
                active_from: tick,
                expires_at: tick.saturating_add(tuning.life),
                tool: Some(kind),
            },
        );
    }

    fn prepare_command(
        &self,
        command: &Command,
        actor: &Actor,
        stunned: bool,
        inventory: &mut Inventory,
        intents: &mut Vec<ItemIntent>,
        writes: &mut Intake,
    ) -> bool {
        let Command {
            actor: id,
            tick,
            input,
            ..
        } = *command;
        let selected = inventory.selected;
        let drop_slot = input.drop.map(|drop| match drop {
            DropSlot::Selected => selected,
            DropSlot::Slot(slot) => slot,
        });
        if let Some(slot) = drop_slot {
            if let Some(item) = inventory.item(slot) {
                intents.push(ItemIntent::Drop(DropRequest {
                    owner: id,
                    source: DropSource::Slot {
                        slot,
                        item: item.id,
                    },
                    mandatory: false,
                }));
            } else {
                reject(&mut writes.facts, id, Rejection::Drop);
            }
        }
        if let Some(DropAmmo {
            family,
            count: requested,
        }) = input.drop_ammo
        {
            let count = requested.min(inventory.reserves[family as usize]);
            if self.reloading.is_some() && count > 0 {
                intents.push(ItemIntent::Drop(DropRequest {
                    owner: id,
                    source: DropSource::Reserve { family, count },
                    mandatory: false,
                }));
            } else {
                reject(&mut writes.facts, id, Rejection::DropAmmo(family));
            }
        }
        let drops_selected = drop_slot == Some(selected);
        let drops_reload_family = input.drop_ammo.is_some_and(|DropAmmo { family, .. }| {
            inventory
                .selected_weapon()
                .is_some_and(|(kind, _, quality)| {
                    // Disabled reserve commands retain their input precedence.
                    let weapon = self.catalogue.weapon_at_tier(kind, quality);
                    let reload_family = self
                        .reloading
                        .as_ref()
                        .and(weapon.magazine.as_ref())
                        .map_or(weapon.ammo_family, |magazine| magazine.family);
                    family == reload_family
                })
        });
        let reload_wins = input.reload && !drops_selected && !drops_reload_family;
        if input.reload {
            if reload_wins
                && self.reloading.is_some()
                && let Some(reload) = inventory.start_reload(tick, stunned, &self.catalogue)
            {
                writes.facts.push(Fact::ReloadStarted {
                    actor: id,
                    ready_at: reload.ready_at,
                });
            } else {
                reject(&mut writes.facts, id, Rejection::Reload);
            }
        }

        let move_selected = input
            .move_slot
            .is_some_and(|[from, to]| from == selected || to == selected);
        let weapon_blocked = drops_selected || reload_wins;
        if let Some([from, to]) = input.move_slot
            && (move_selected && weapon_blocked
                || drop_slot.is_some_and(|slot| slot == from || slot == to)
                || usize::from(from) >= self.ordinary_slot_count()
                || usize::from(to) >= self.ordinary_slot_count()
                || !inventory.rearrange(from, to, &self.catalogue))
        {
            reject(&mut writes.facts, id, Rejection::MoveSlot);
        }
        if let Some(slot) = input.slot
            && (weapon_blocked
                || move_selected
                || usize::from(slot)
                    >= self.ordinary_slot_count() + usize::from(self.switches.dedicated_tool_slot)
                || !inventory.select(slot))
        {
            reject(&mut writes.facts, id, Rejection::SelectSlot);
        }
        if weapon_blocked
            || move_selected
            || input.slot.is_some()
            || tick < actor.deadlines.weapon_ready_at
            || inventory.reload.is_some()
        {
            return false;
        }
        let bot_utility = input
            .utility_slot
            .filter(|_| command.source == CommandSource::Bot);
        let utility_slot = bot_utility.or(input.attack.then_some(inventory.selected));
        if let Some(slot) = utility_slot
            && drop_slot != Some(slot)
            && let Some(item) = inventory.item(slot)
            && let EquipmentKind::Stack { kind, count } = item.equipment.kind
            && count > 0
            && match kind {
                Utility::Medkit if self.switches.kit_channel => actor.vitals.hurt(),
                Utility::Medkit => actor.vitals.health.short(),
            }
        {
            if self.switches.kit_channel && kind == Utility::Medkit {
                // The kit is spent when the channel completes, and pressing again during it does nothing.
                let channelling = actor
                    .channel
                    .is_some_and(|channel| channel.target == ChannelTarget::Kit);
                if !channelling && !stunned {
                    intents.push(ItemIntent::Kit {
                        actor: id,
                        cell: item.id,
                    });
                }
                return false;
            }
            inventory.use_utility(slot as usize, kind, count);
            writes.weapon_ready_at.insert(
                id,
                tick.saturating_add(self.catalogue.consumable(kind).cooldown),
            );
            intents.push(ItemIntent::Utility { actor: id, kind });
            return false;
        }
        if self.switches.auto_reload
            && self.reloading.is_some()
            && input.attack
            && !drops_reload_family
            && let Some((_, 0, _)) = inventory.selected_weapon()
        {
            if let Some(reload) = inventory.start_reload(tick, stunned, &self.catalogue) {
                writes.facts.push(Fact::ReloadStarted {
                    actor: id,
                    ready_at: reload.ready_at,
                });
            }
            return false;
        }
        input.attack
    }

    pub fn resolve_into<C: From<ItemClaim> + From<Channel>>(
        &self,
        view: &ResolveView<'_>,
        intents: impl Iterator<Item = ItemIntent>,
        effects: &mut Effects<C, DropRequest>,
    ) {
        for intent in intents {
            match intent {
                ItemIntent::StunPulse { actor, cell } => {
                    resolve_stun_pulse(view, effects, actor, cell)
                }
                ItemIntent::Drop(request) => effects.placements.push(request),
                ItemIntent::Kit { actor, cell } => effects.claims.push((
                    actor,
                    Channel {
                        target: ChannelTarget::Kit,
                        cell,
                        started: view.start.tick,
                    }
                    .into(),
                )),
                ItemIntent::Utility { actor, kind } => {
                    let effect = match kind {
                        Utility::Medkit => {
                            VitalEffect::Heal(self.catalogue.consumable(kind).amount)
                        }
                    };
                    effects.vitals.push((actor, effect));
                    effects.facts.push(Fact::UtilityUsed {
                        actor,
                        utility: kind,
                    });
                }
            }
        }
        let items: Vec<_> = view
            .start
            .state
            .items
            .iter()
            .filter_map(|(&id, item)| {
                let position = item.position(view.solved.position(BodyId::Item(id)))?;
                Some((id, item, position))
            })
            .collect();
        let reaches = view.start.reaches();
        let widest = reaches.widest(Reach::Pickup);
        let grid = Grid::for_bounds(
            items
                .iter()
                .map(|&(_, _, [x, y])| [x - widest, y - widest, 2.0 * widest, 2.0 * widest]),
        );
        for (&actor, record) in &view.start.state.actors {
            if actor.kind != ActorKind::Contestant || record.presence != Presence::Active {
                continue;
            }
            let Some(origin) = view.solved.position(BodyId::Actor(actor)) else {
                continue;
            };
            let current_view = view.current();
            let eligible = |item: &GroundItem, position: Point| {
                (item.dropped_by != Some(actor) || view.start.tick >= item.pickup_ready_at)
                    && !self.manual_pickup(item.loot)
                    && !(record.bot
                        && record.inventory.has_cell()
                        && matches!(
                            item.loot,
                            Loot::Equipment(Equipment {
                                kind: EquipmentKind::Cell { .. },
                                ..
                            })
                        ))
                    && !(record.bot
                        && matches!(
                            item.loot,
                            Loot::Equipment(Equipment {
                                kind: EquipmentKind::Tool { kind, count },
                                quality,
                            }) if !super::bots::tools::wants_tool(
                                self,
                                &record.inventory,
                                kind,
                                count,
                                quality,
                            )
                        ))
                    // Only a bleeding contestant takes a bandage.
                    && (!matches!(item.loot, Loot::Bandage) || record.vitals.bleed.is_some())
                    && distance(origin, position) < reaches.of(Reach::Pickup, actor)
            };
            for i in grid.at(origin[0], origin[1]) {
                let (id, item, position) = items[i as usize];
                if eligible(item, position) && current_view.reach_clear(origin, position) {
                    effects.claims.push((
                        actor,
                        ItemClaim {
                            item: id,
                            distance: distance(origin, position),
                            explicit: false,
                            swap: None,
                        }
                        .into(),
                    ));
                }
            }
        }
    }

    /// A kit channel reaching its end: if its holder is still hurt or bleeding and still carries the kit, spend one,
    /// heal, end the bleed and start the cooldown; otherwise stop without spending.
    pub(super) fn finish_kit(
        &self,
        record: &mut Actor,
        actor: ActorId,
        channel: Channel,
        tick: Tick,
        commit: &mut Commit,
    ) {
        let slot = record
            .inventory
            .slots
            .iter()
            .position(|item| item.is_some_and(|item| item.id == channel.cell));
        let count = slot.and_then(|slot| match record.inventory.slots[slot]?.equipment.kind {
            EquipmentKind::Stack {
                kind: Utility::Medkit,
                count,
            } => Some(count),
            _ => None,
        });
        let (Some(slot), Some(count), true) = (slot, count, record.vitals.hurt()) else {
            commit.facts.push(Fact::ChannelStopped {
                actor,
                target: channel.target,
            });
            return;
        };
        let kit = self.catalogue.consumable(Utility::Medkit);
        record.inventory.use_utility(slot, Utility::Medkit, count);
        record.vitals.heal(kit.amount);
        record.vitals.cure();
        record.deadlines.weapon_ready_at = tick.saturating_add(kit.cooldown);
        commit.facts.push(Fact::UtilityUsed {
            actor,
            utility: Utility::Medkit,
        });
    }

    pub(super) fn explicit_candidates(
        &self,
        view: &ResolveView<'_>,
        rewind: &Rewound<'_>,
        actor: ActorId,
        origin: Point,
        nominated: Option<ItemId>,
    ) -> Vec<ItemClaim> {
        let Some(record) = view.start.state.actors.get(&actor) else {
            return Vec::new();
        };
        if actor.kind != ActorKind::Contestant || record.presence != Presence::Active {
            return Vec::new();
        }
        let full = record.inventory.slots[..self.ordinary_slot_count()]
            .iter()
            .all(Option::is_some);
        let manual_rules = self.switches.manual_weapon_pickup || self.switches.manual_tool_pickup;
        if nominated.is_none() && (record.bot || !full && !manual_rules) {
            return Vec::new();
        }
        let items = &view.start.state.items;
        let candidates =
            items.range(nominated.unwrap_or(ItemId(0))..=nominated.unwrap_or(ItemId(u32::MAX)));
        candidates
            .filter_map(|(&id, item)| {
                if (item.dropped_by == Some(actor) && view.start.tick < item.pickup_ready_at)
                    || (record.bot
                        && record.inventory.has_cell()
                        && matches!(
                            item.loot,
                            Loot::Equipment(Equipment {
                                kind: EquipmentKind::Cell { .. },
                                ..
                            })
                        ))
                {
                    return None;
                }
                let manual = self.manual_pickup(item.loot);
                if nominated.is_none() && !full && !manual {
                    return None;
                }
                let current = item.position(view.solved.position(BodyId::Item(id)))?;
                let seen = rewind.item_position(id)?;
                if distance(origin, seen) >= view.start.reaches().of(Reach::Pickup, actor)
                    || !rewind.reach_clear(origin, seen)
                {
                    return None;
                }
                let mut draft = record.inventory;
                let fits = draft
                    .take(id, item.lineage.unwrap_or(id), item.loot, self)
                    .is_some();
                let swap = if full
                    && (!record.bot || nominated == Some(id))
                    && matches!(item.loot, Loot::Equipment(equipment) if !matches!(equipment.kind, EquipmentKind::Tool { .. }))
                    && !record.inventory.selected_item().is_some_and(|held| matches!(held.equipment.kind, EquipmentKind::Tool { .. }))
                    && self.swap_fits(record.inventory, record.inventory.selected, id, *item)
                {
                    record
                        .inventory
                        .selected_item()
                        .map(|held| (record.inventory.selected, held))
                } else {
                    self.tool_swap(record.bot, nominated == Some(id), record.inventory, id, *item)
                };
                let take = fits && (nominated.is_some() || manual);
                if !take && swap.is_none() {
                    return None;
                }
                Some(ItemClaim {
                    item: id,
                    distance: distance(origin, current),
                    explicit: true,
                    swap: if take { None } else { swap },
                })
            })
            .collect()
    }

    /// Under manual tool pickup, a ground tool that does not fit replaces the held tool, whatever is selected (#1741).
    /// A tool of the held kind and tier is never swapped for: it can only top up a stack.
    fn tool_swap(
        &self,
        bot: bool,
        nominated: bool,
        inventory: Inventory,
        id: ItemId,
        item: GroundItem,
    ) -> Option<(u8, CarriedItem)> {
        let Loot::Equipment(Equipment {
            kind: EquipmentKind::Tool { kind, .. },
            quality,
        }) = item.loot
        else {
            return None;
        };
        let held = inventory.slots[inventory::TOOL_SLOT]?;
        let twin = held.equipment.quality == quality
            && matches!(held.equipment.kind, EquipmentKind::Tool { kind: held_kind, .. } if held_kind == kind);
        let slot = inventory::TOOL_SLOT as u8;
        (self.switches.manual_tool_pickup
            && (!bot || nominated)
            && !twin
            && self.swap_fits(inventory, slot, id, item))
        .then_some((slot, held))
    }

    fn swap_fits(&self, mut draft: Inventory, slot: u8, id: ItemId, item: GroundItem) -> bool {
        draft.remove(slot as usize);
        draft
            .take(id, item.lineage.unwrap_or(id), item.loot, self)
            .is_some_and(|transfer| transfer.remaining.is_none())
    }

    pub fn deaths(&self, view: View<'_>, deaths: &[Elimination], pending: &mut Vec<DropRequest>) {
        for death in deaths {
            let owner = death.actor;
            let inventory = &view.state.actors[&owner].inventory;
            for (slot, item) in inventory.slots.iter().enumerate() {
                if let Some(item) = item {
                    pending.push(DropRequest {
                        owner,
                        mandatory: true,
                        source: DropSource::Slot {
                            slot: slot as u8,
                            item: item.id,
                        },
                    });
                }
            }
            for family in [
                AmmoFamily::Pistol,
                AmmoFamily::Automatic,
                AmmoFamily::Shotgun,
            ] {
                let count = inventory.reserves[family as usize];
                if count > 0 {
                    pending.push(DropRequest {
                        owner,
                        mandatory: true,
                        source: DropSource::Reserve { family, count },
                    });
                }
            }
        }
    }

    pub fn settle_claims(
        &self,
        state: &mut State,
        view: ClaimView<'_>,
        mut claims: Vec<(ActorId, ItemClaim)>,
        placement: &mut Placement<DropRequest>,
        commit: &mut Commit,
    ) {
        let rank = |actor, claim: ItemClaim| {
            let key = PICKUP_CONTEST ^ u64::from(claim.item.0);
            (
                contest_score(view.seed, view.tick, key, actor_word(actor)),
                actor,
                claim.item,
            )
        };
        claims.sort_unstable_by(|&(a, left), &(b, right)| {
            right
                .explicit
                .cmp(&left.explicit)
                .then_with(|| left.distance.total_cmp(&right.distance))
                .then_with(|| rank(a, left).cmp(&rank(b, right)))
        });
        let mut awarded = BTreeSet::new();
        for (actor, claim) in claims {
            if awarded.contains(&(actor, claim.item)) {
                continue;
            }
            if self.award(state, view, actor, claim, &mut placement.reserved, commit) {
                awarded.insert((actor, claim.item));
            } else if claim.explicit {
                let reason = if claim.swap.is_some() {
                    Rejection::Swap(claim.item)
                } else {
                    Rejection::Pickup(claim.item)
                };
                reject(&mut commit.facts, actor, reason);
            }
        }
    }

    fn award(
        &self,
        state: &mut State,
        view: ClaimView<'_>,
        actor: ActorId,
        claim: ItemClaim,
        reserved: &mut BTreeMap<SpawnKey, Spawn>,
        commit: &mut Commit,
    ) -> bool {
        let Some(&item) = state.items.get(&claim.item) else {
            return false;
        };
        if item.loot == Loot::Bandage {
            // Consumed where it lies, by a bleeding contestant only; it heals nothing.
            let record = state.actors.get_mut(&actor).expect("claimant");
            if record.vitals.bleed.is_none() {
                return false;
            }
            record.vitals.cure();
            state.items.remove(&claim.item);
            commit.lifecycle.push(Lifecycle::RemoveItem(claim.item));
            commit.facts.push(Fact::Pickup {
                actor,
                item: claim.item,
                count: 1,
            });
            return true;
        }
        let mut draft = state.actors[&actor].inventory;
        if state.actors[&actor].bot
            && draft.has_cell()
            && matches!(
                item.loot,
                Loot::Equipment(Equipment {
                    kind: EquipmentKind::Cell { .. },
                    ..
                })
            )
        {
            return false;
        }
        let outgoing = claim.swap;
        if let Some((slot, held)) = outgoing {
            if draft.item(slot) != Some(held) {
                return false;
            }
            draft.remove(slot as usize);
        }
        let mut loot = item.loot;
        let mut overflow = None;
        // On fresh ground guns, the rounds field carries the one-time bundle. A player drop
        // carries its actual magazine, identified by the same owner field used for lockout.
        if self.manual_firearm(loot)
            && item.dropped_by.is_none()
            && let Loot::Equipment(Equipment {
                kind: EquipmentKind::Firearm { kind, rounds },
                quality,
            }) = &mut loot
            && let Some(tuning) = &self.reloading
            && let Some(magazine) = &self.catalogue.weapon_at_tier(*kind, *quality).magazine
        {
            let family = magazine.family;
            let transferred = draft.take_reserve(family, *rounds, tuning).unwrap_or(0);
            if transferred < *rounds {
                overflow = Some(Loot::Ammo {
                    family,
                    count: *rounds - transferred,
                });
            }
            *rounds = magazine.capacity;
        }
        let Some(transfer) = draft.take(claim.item, item.lineage.unwrap_or(claim.item), loot, self)
        else {
            return false;
        };
        if let Some((slot, held)) = outgoing {
            let request = DropRequest {
                owner: actor,
                source: DropSource::Slot {
                    slot,
                    item: held.id,
                },
                mandatory: false,
            };
            if transfer.remaining.is_some()
                || !self.reserve_drop(state, view, request, Some(claim.item), reserved, commit)
            {
                return false;
            }
        }
        state.actors.get_mut(&actor).expect("claimant").inventory = draft;
        if let Some(remaining) = transfer.remaining {
            state
                .items
                .get_mut(&claim.item)
                .expect("partially picked up")
                .loot = remaining;
        } else {
            state.items.remove(&claim.item);
            commit.lifecycle.push(Lifecycle::RemoveItem(claim.item));
        }
        if let Some(loot) = overflow {
            let at = item
                .position(view.solved.position(BodyId::Item(claim.item)))
                .expect("claimed firearm position");
            reserved.insert(
                SpawnKey {
                    source: Entity::Item(claim.item),
                    ordinal: 0,
                },
                Spawn::Item {
                    id: None,
                    item: GroundItem {
                        loot,
                        lineage: None,
                        unplaced_at: Some(at),
                        ..item
                    },
                    body: None,
                },
            );
        }
        for slot in transfer.split_slots {
            let ordinal = u64::from(actor.seat) * SLOT_COUNT as u64 + slot as u64;
            reserved.insert(
                SpawnKey {
                    source: Entity::Item(claim.item),
                    ordinal,
                },
                Spawn::SplitItem { actor, slot },
            );
        }
        commit.facts.push(Fact::Pickup {
            actor,
            item: claim.item,
            count: transfer.count,
        });
        true
    }

    pub(super) fn place_drop(
        &self,
        state: &mut State,
        view: ClaimView<'_>,
        request: DropRequest,
        reserved: &mut BTreeMap<SpawnKey, Spawn>,
        commit: &mut Commit,
    ) {
        if !request.mandatory && !state.active(request.owner) {
            return;
        }
        if !self.reserve_drop(state, view, request, None, reserved, commit) {
            assert!(
                !request.mandatory,
                "a mandatory drop needs the actor's solved pose"
            );
            reject(&mut commit.facts, request.owner, request.refusal());
            return;
        }
        let inventory = &mut state
            .actors
            .get_mut(&request.owner)
            .expect("dropper")
            .inventory;
        match request.source {
            DropSource::Slot { slot, .. } => inventory.remove(slot as usize),
            DropSource::Reserve { family, count } => inventory.reserves[family as usize] -= count,
        }
    }

    fn reserve_drop(
        &self,
        state: &State,
        view: ClaimView<'_>,
        request: DropRequest,
        replacing: Option<ItemId>,
        reserved: &mut BTreeMap<SpawnKey, Spawn>,
        commit: &Commit,
    ) -> bool {
        let inventory = &state.actors[&request.owner].inventory;
        let (id, lineage, loot, copies) = match request.source {
            DropSource::Slot { slot, item } => {
                let Some(held) = inventory.item(slot).filter(|held| held.id == item) else {
                    return false;
                };
                let mut equipment = held.equipment;
                let copies = if let EquipmentKind::Stack { kind, count } = equipment.kind {
                    if !(1..=self.catalogue.consumable(kind).stack_capacity).contains(&count) {
                        return false;
                    }
                    equipment.kind = EquipmentKind::Stack { kind, count: 1 };
                    count as usize
                } else if let EquipmentKind::Tool { kind, count } = equipment.kind
                    && let Some(tuning) = self.catalogue.throwable(kind)
                {
                    if !(1..=tuning.stack_capacity).contains(&count) {
                        return false;
                    }
                    equipment.kind = EquipmentKind::Tool { kind, count: 1 };
                    count as usize
                } else {
                    1
                };
                (
                    Some(item),
                    Some(held.lineage),
                    Loot::Equipment(equipment),
                    copies,
                )
            }
            DropSource::Reserve { family, count } => {
                if inventory.reserves[family as usize] < count {
                    return false;
                }
                (None, None, Loot::Ammo { family, count }, 1)
            }
        };
        let ordinal = request.ordinal();
        let Some(spots) = self.drops.plan(DropPlan {
            state,
            view,
            reserved,
            commit,
            replacing,
            owner: request.owner,
            ordinal,
            copies,
            mandatory: request.mandatory,
        }) else {
            return false;
        };
        for (copy, spot) in spots.into_iter().enumerate() {
            let key = SpawnKey {
                source: Entity::Actor(request.owner),
                ordinal: u64::from(ordinal) + copy as u64,
            };
            let spawn = Spawn::Item {
                id: if copy == 0 { id } else { None },
                item: GroundItem {
                    building: None,
                    loot,
                    lineage,
                    unplaced_at: spot.body.is_none().then_some(spot.position),
                    dropped_by: Some(request.owner),
                    pickup_ready_at: view.tick.saturating_add(OWNER_LOCKOUT),
                },
                body: spot.body,
            };
            assert!(
                reserved.insert(key, spawn).is_none(),
                "drop request already reserved"
            );
        }
        true
    }
}

fn resolve_stun_pulse<C, P>(
    view: &ResolveView<'_>,
    effects: &mut Effects<C, P>,
    actor: ActorId,
    cell: ItemId,
) {
    let Some(origin) = view.solved.position(BodyId::Actor(actor)) else {
        return;
    };
    effects.facts.push(Fact::StunPulse { actor, cell });
    let rewind = view.rewound(actor);
    for (&target, record) in &view.start.state.actors {
        if target != actor
            && record.presence == Presence::Active
            && rewind.position(target).is_some_and(|at| {
                distance(origin, at)
                    <= view
                        .start
                        .reaches()
                        .between(Reach::StunPulse, actor.kind, target.kind)
            })
        {
            super::combat::extend(
                effects,
                target,
                Status::Stun,
                view.start.tick,
                STUN_PULSE_DURATION,
            );
        }
    }
}

fn distance(from: Point, to: Point) -> f64 {
    hypot(to[0] - from[0], to[1] - from[1])
}
