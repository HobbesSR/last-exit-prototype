//! The passive contestant shield and its carried battery power.
use super::inventory::{EXTRACTION_RESERVE, TOOL_SLOT};
use super::{Actor, ActorKind, EquipmentKind, ItemCatalogue, ItemId, Presence, Tick, ToolKind};
use crate::layout::Layout;

const CHARGE_TIME: Tick = 20;
const RECOVERY_DELAY: Tick = 60;
/// Shield capacity as a share of max health, matching `PROJECTOR_CAPACITY_RATIO` in `shared/simulation/rules.ts`.
pub const CAPACITY_RATIO: f64 = 0.5;

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
pub struct Projector {
    pub item: ItemId,
    pub phase: Phase,
    pub ready_at: Tick,
    pub shield: f64,
}

#[derive(Clone, Copy, Debug, Layout, PartialEq)]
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

pub(super) fn prepare(state: &mut super::State, tick: Tick) {
    for (&id, actor) in &mut state.actors {
        sync(actor, id.kind, tick);
        advance(actor, tick);
    }
}

fn has_power(actor: &Actor) -> bool {
    let reserve = if actor.bot { EXTRACTION_RESERVE } else { 0 };
    actor.inventory.has_charge_above(reserve)
}

/// Reconcile equipment and power after claims, and before applying damage on the next tick.
pub(super) fn sync(actor: &mut Actor, kind: ActorKind, tick: Tick) {
    let tool = actor.inventory.slots[TOOL_SLOT].filter(|item| {
        kind == ActorKind::Contestant
            && actor.presence == Presence::Active
            && matches!(
                item.equipment.kind,
                EquipmentKind::Tool {
                    kind: ToolKind::ShieldProjector,
                    ..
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
    let capacity = actor.vitals.health.max * CAPACITY_RATIO;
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
    let item = actor.inventory.spend_cell(catalogue, None)?;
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
