//! The passive contestant shield and its carried battery power.
use super::inventory::TOOL_SLOT;
use super::{Actor, ActorKind, EquipmentKind, ItemCatalogue, ItemId, Presence, Tick, ToolKind};

const CHARGE_TIME: Tick = 20;
const RECOVERY_DELAY: Tick = 60;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Projector {
    pub item: ItemId,
    pub phase: Phase,
    pub ready_at: Tick,
    pub shield: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Phase {
    Unpowered,
    Charging,
    Active,
    Recovering,
}

impl Projector {
    pub fn blocks(self) -> bool {
        matches!(self.phase, Phase::Active | Phase::Recovering)
    }
}

fn has_power(actor: &Actor) -> bool {
    actor
        .inventory
        .slots
        .iter()
        .flatten()
        .any(|item| matches!(item.equipment.kind, EquipmentKind::Cell { charge: 1.., .. }))
}

/// Reconcile equipment and power after claims, and before applying damage on the next tick.
pub(super) fn sync(actor: &mut Actor, kind: ActorKind, tick: Tick) {
    let tool = actor.inventory.slots[TOOL_SLOT].filter(|item| {
        kind == ActorKind::Contestant
            && actor.presence == Presence::Active
            && matches!(
                item.equipment.kind,
                EquipmentKind::Tool {
                    kind: ToolKind::ShieldProjector
                }
            )
    });
    let Some(tool) = tool else {
        actor.projector = None;
        return;
    };
    if !has_power(actor) {
        actor.projector = Some(Projector {
            item: tool.id,
            phase: Phase::Unpowered,
            shield: 0.0,
            ready_at: 0,
        });
    } else if actor
        .projector
        .is_none_or(|p| p.item != tool.id || p.phase == Phase::Unpowered)
    {
        actor.projector = Some(Projector {
            item: tool.id,
            phase: Phase::Charging,
            shield: 0.0,
            ready_at: tick.saturating_add(CHARGE_TIME),
        });
    }
}

pub(super) fn advance(actor: &mut Actor, tick: Tick) {
    let Some(projector) = &mut actor.projector else {
        return;
    };
    let capacity = actor.vitals.health.max * 0.5;
    match projector.phase {
        Phase::Unpowered => {}
        Phase::Charging if tick >= projector.ready_at => {
            projector.shield = capacity;
            projector.phase = Phase::Active;
            projector.ready_at = 0;
        }
        Phase::Charging => {
            let remaining = projector.ready_at.saturating_sub(tick).min(CHARGE_TIME);
            projector.shield = capacity * (1.0 - f64::from(remaining) / f64::from(CHARGE_TIME));
        }
        Phase::Active => projector.shield = capacity,
        Phase::Recovering => {
            projector.shield = projector.shield.min(capacity);
            if tick >= projector.ready_at {
                projector.shield =
                    (projector.shield + capacity / f64::from(CHARGE_TIME)).min(capacity);
            }
            if projector.shield >= capacity {
                projector.phase = Phase::Active;
                projector.ready_at = 0;
            }
        }
    }
}

/// A partial hit delays recovery. A complete crack spends exactly one charge before exit or charging claims.
pub(super) fn absorbed(actor: &mut Actor, tick: Tick, catalogue: &ItemCatalogue) -> Option<ItemId> {
    let projector = actor.projector.as_mut().expect("projector absorbed damage");
    if projector.shield > 0.0 {
        projector.phase = Phase::Recovering;
        projector.ready_at = tick.saturating_add(RECOVERY_DELAY);
        return None;
    }
    // Iterator order is the final tie-break, independent of item identity.
    let (item, charge, _) = actor
        .inventory
        .slots
        .iter_mut()
        .flatten()
        .filter_map(|item| match &mut item.equipment.kind {
            EquipmentKind::Cell { charge, capacity } if *charge > 0 => {
                Some((item.id, charge, catalogue.cell_capacity(*capacity)))
            }
            _ => None,
        })
        .min_by_key(|(_, charge, capacity)| (**charge, *capacity))?;
    *charge -= 1;
    let powered = has_power(actor);
    let projector = actor.projector.as_mut().expect("projector cracked");
    if powered {
        projector.phase = Phase::Charging;
        projector.ready_at = tick.saturating_add(CHARGE_TIME);
    } else {
        projector.phase = Phase::Unpowered;
        projector.ready_at = 0;
    }
    Some(item)
}
