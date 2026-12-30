//! Movement, Overdrive and hook skill rules at the intake and resolve boundaries.

use std::collections::{BTreeMap, BTreeSet};
use std::convert::Infallible;

use super::solve::MAX_CONSTRAINTS;
use crate::floor_drag::{Floor, SURFACE_STRIDE};
use crate::grid::Grid;
use crate::math::{cos, sin};

use super::drive::{Carry, DASH_COOLDOWN, drive, drops_tool, uses_tool};
use super::hook::{self, Parting};
use super::inventory::TOOL_SLOT;
use super::motor::{MotorInput, surface_order};
use super::*;

const HOOK_CAPACITY_CONTEST: u64 = 0x686f_6f6b_0000_0001;

pub struct Movement {
    pub motor: MotorTuning,
    /// In [`surface_order`], with an index over them.
    surfaces: Vec<MotorSurface>,
    surface_index: Grid,
    pub hook: HookTuning,
    pub boost_duration: Tick,
    pub boost_cooldown: Tick,
}

impl Default for Movement {
    fn default() -> Self {
        Self {
            motor: MotorTuning {
                base_speed: [180.0, 160.0],
                boost: [1.45, 1.5],
                stun: 0.35,
                sneak: 0.55,
                acceleration: 3600.0,
                braking: 3600.0,
            },
            surfaces: Vec::new(),
            surface_index: Grid::for_bounds([]),
            hook: HookTuning::default(),
            boost_duration: 55,
            boost_cooldown: 95,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub enum MovementIntent {
    Boost(ActorId),
    Dash(ActorId),
    Launch(Hook),
    Release { owner: ActorId, reason: HookRelease },
}

impl Movement {
    #[cfg(test)]
    pub(super) fn surfaces(&self) -> &[MotorSurface] {
        &self.surfaces
    }

    pub fn new(
        motor: MotorTuning,
        surfaces: Vec<MotorSurface>,
        hook: HookTuning,
        boost_duration: Tick,
        boost_cooldown: Tick,
    ) -> Self {
        let mut movement = Self {
            motor,
            surfaces,
            surface_index: Grid::for_bounds([]),
            hook,
            boost_duration,
            boost_cooldown,
        };
        movement.index_surfaces();
        movement
    }

    #[cfg(test)]
    pub fn with_surfaces(mut self, surfaces: Vec<MotorSurface>) -> Self {
        self.surfaces = surfaces;
        self.index_surfaces();
        self
    }

    /// Orders the surfaces and builds the index over them.
    fn index_surfaces(&mut self) {
        let surfaces = &mut self.surfaces;
        surfaces.sort_unstable_by(surface_order);
        self.surface_index = Grid::for_bounds(surfaces.iter().map(|surface| {
            [
                surface.origin[0],
                surface.origin[1],
                surface.size[0],
                surface.size[1],
            ]
        }));
    }

    /// Bake drag rules once, with the same authored overlap order as actor motors.
    pub fn floor_drag(&self) -> Floor {
        let mut rows = Vec::with_capacity(self.surfaces.len() * SURFACE_STRIDE);
        for surface in &self.surfaces {
            rows.extend(surface.origin);
            rows.extend(surface.size);
            rows.push(surface.drag.unwrap_or(1.0));
        }
        Floor::from_input(&rows).indexed()
    }

    pub fn prepare(
        &self,
        view: &IntakeView<'_>,
        commands: &[Command],
        writes: &mut Intake,
    ) -> Vec<MovementIntent> {
        self.prepare_with_catalogue(view, commands, None, writes)
    }

    pub fn prepare_with_catalogue(
        &self,
        view: &IntakeView<'_>,
        commands: &[Command],
        catalogue: Option<&ItemCatalogue>,
        writes: &mut Intake,
    ) -> Vec<MovementIntent> {
        let tick = view.start.tick;
        let state = view.start.state;
        let inputs: BTreeMap<_, _> = commands
            .iter()
            .map(|command| (command.actor, command.input))
            .collect();
        let mut intents = Vec::new();
        let mut consumed_skill = BTreeSet::new();
        let mut active_hooks = 0;
        let mut roped = BTreeSet::new();
        let mut flings = BTreeMap::new();
        for (&id, &record) in &state.hooks {
            let owns_hook = state.actors.get(&record.owner).is_some_and(|owner| {
                owner.presence == Presence::Active
                    && if record.tool().is_some() {
                        record.has_tool(owner)
                            && !inputs.get(&record.owner).copied().is_some_and(|input| {
                                drops_tool(input.drop, owner.inventory.selected)
                            })
                    } else {
                        owner.kit == Some(Kit::Hook)
                    }
            });
            let change = if !owns_hook {
                Err(HookRelease::EndpointGone)
            } else if tick < record.expires_at
                && inputs.get(&record.owner).is_some_and(|input| input.skill)
            {
                consumed_skill.insert(record.owner);
                Err(HookRelease::Cancelled)
            } else {
                hook::prepare(&self.hook_tuning(record, state), view, record)
            };
            match change {
                Ok(update) => {
                    active_hooks += 1;
                    if let Some((next, tether)) = update {
                        if next.tool().is_some() {
                            roped.insert(record.owner);
                        }
                        writes.hooks.insert(id, Some(next));
                        writes.tethers.insert(id, tether);
                    }
                }
                Err(reason) => {
                    writes.hooks.insert(id, None);
                    match hook::parting(record, reason) {
                        Some(Parting::Fling) => {
                            let body = BodyId::Actor(record.owner);
                            if let Some(velocity) = view.bodies.velocity(body) {
                                flings.insert(record.owner, Fling::begin(tick, velocity));
                            }
                        }
                        Some(Parting::Rearm) => {
                            writes
                                .skill_ready_at
                                .insert(record.owner, tick.saturating_add(hook::MISS_COOLDOWN));
                        }
                        None => {}
                    }
                    intents.push(MovementIntent::Release {
                        owner: record.owner,
                        reason,
                    });
                }
            }
        }

        let mut launches = Vec::new();
        for (&id, actor) in &state.actors {
            let body = BodyId::Actor(id);
            let Some(position) = view.bodies.position(body).filter(|_| state.active(id)) else {
                continue;
            };
            let input = inputs.get(&id).copied().unwrap_or_default();
            let aim = input.aim.unwrap_or(actor.aim);
            if input.aim.is_some() {
                writes.aim.insert(id, aim);
            }
            let sneak = input.sneak && id.kind == ActorKind::Contestant;
            if sneak != actor.sneak {
                writes.sneak.insert(id, sneak);
            }
            let status = |kind| {
                actor
                    .statuses
                    .get(&kind)
                    .is_some_and(|window| window.contains(tick))
            };
            let mut boosted = status(Status::Boost);
            let stunned = status(Status::Stun);
            let mut active_dash = actor.dash.filter(|dash| dash.carries(tick, stunned));
            if id.kind == ActorKind::Contestant
                && uses_tool(
                    input.skill,
                    stunned,
                    drops_tool(input.drop, actor.inventory.selected),
                )
                && !consumed_skill.contains(&id)
                && let Some(item) = actor.inventory.slots[TOOL_SLOT]
            {
                match item.equipment.kind {
                    EquipmentKind::Tool {
                        kind: ToolKind::GrapplingHook,
                        ..
                    } => {
                        if tick < actor.deadlines.skill_ready_at {
                            writes.facts.push(Fact::Rejected {
                                actor: id,
                                reason: Rejection::SkillCooldown,
                            });
                        } else {
                            launches.push(Hook {
                                owner: id,
                                expires_at: tick.saturating_add(hook::GRAPPLE.duration),
                                phase: HookPhase::GrappleFlying {
                                    position,
                                    aim,
                                    travelled: 0.0,
                                    item: item.id,
                                },
                            });
                        }
                    }
                    EquipmentKind::Tool {
                        kind: ToolKind::Dash,
                        ..
                    } => {
                        if tick < actor.deadlines.skill_ready_at {
                            writes.facts.push(Fact::Rejected {
                                actor: id,
                                reason: Rejection::SkillCooldown,
                            });
                        } else {
                            let dash = Dash::begin(tick, aim);
                            let cooldown = match catalogue {
                                Some(catalogue) => catalogue
                                    .tool_cooldown(ToolKind::Dash)
                                    .expect("validated dash tool cooldown"),
                                // Standalone `Movement::prepare` without a catalogue uses the standalone/test default.
                                None => DASH_COOLDOWN,
                            };
                            writes
                                .skill_ready_at
                                .insert(id, tick.saturating_add(cooldown));
                            writes.dashes.insert(id, Some(dash));
                            active_dash = Some(dash);
                            intents.push(MovementIntent::Dash(id));
                        }
                    }
                    _ => {}
                }
            } else if actor.dash.is_some() && active_dash.is_none() {
                writes.dashes.insert(id, None);
            }
            if input.skill && id.kind == ActorKind::Gladiator && !consumed_skill.contains(&id) {
                match actor.kit {
                    Some(Kit::Striker | Kit::Hook)
                        if tick < actor.deadlines.skill_ready_at
                            || actor.hunter.is_some() && stunned =>
                    {
                        writes.facts.push(Fact::Rejected {
                            actor: id,
                            reason: Rejection::SkillCooldown,
                        });
                    }
                    Some(Kit::Striker) => {
                        let cooldown = self
                            .boost_cooldown
                            .saturating_sub(12 * u32::from(actor.level.saturating_sub(1)))
                            .max(45);
                        writes
                            .skill_ready_at
                            .insert(id, tick.saturating_add(cooldown));
                        writes.boosts.insert(
                            id,
                            Window {
                                active_from: tick,
                                expires_at: tick.saturating_add(self.boost_duration),
                            },
                        );
                        boosted = self.boost_duration != 0 || boosted;
                        intents.push(MovementIntent::Boost(id));
                    }
                    Some(Kit::Hook) => {
                        launches.push(Hook {
                            owner: id,
                            expires_at: tick.saturating_add(self.hook.duration),
                            phase: HookPhase::Flying {
                                position,
                                direction: [cos(aim), sin(aim)],
                                travelled: 0.0,
                            },
                        });
                    }
                    _ => {}
                }
            }
            let fling = (flings.get(&id).copied().or(actor.fling))
                .filter(|fling| fling.carries(tick, stunned, input.movement))
                .filter(|_| !roped.contains(&id));
            if fling != actor.fling {
                writes.flings.insert(id, fling);
            }
            let carry = (active_dash.map(Carry::Dash))
                .or(roped.contains(&id).then_some(Carry::Rope))
                .or(fling.map(Carry::Fling));
            writes.motors.insert(
                body,
                drive(
                    tick,
                    &self.motor,
                    self.surface_index
                        .at(position[0], position[1])
                        .into_iter()
                        .map(|i| &self.surfaces[i as usize]),
                    MotorInput {
                        kind: id.kind,
                        position,
                        axes: input.movement,
                        boosted,
                        stunned,
                        sneak,
                    },
                    carry,
                ),
            );
        }

        let available = MAX_CONSTRAINTS.saturating_sub(active_hooks);
        if launches.len() > available {
            launches.sort_unstable_by_key(|hook| {
                (
                    contest_score(
                        view.start.seed,
                        tick,
                        HOOK_CAPACITY_CONTEST,
                        actor_word(hook.owner),
                    ),
                    hook.owner,
                )
            });
        }
        for (index, launch) in launches.into_iter().enumerate() {
            if index < available {
                let cooldown = if launch.tool().is_some() {
                    match catalogue {
                        Some(catalogue) => catalogue
                            .tool_cooldown(ToolKind::GrapplingHook)
                            .expect("validated grappling-hook tool cooldown"),
                        // Standalone `Movement::prepare` without a catalogue uses the standalone/test default.
                        None => self.hook_tuning(launch, state).cooldown,
                    }
                } else {
                    self.hook_tuning(launch, state).cooldown
                };
                writes
                    .skill_ready_at
                    .insert(launch.owner, tick.saturating_add(cooldown));
                intents.push(MovementIntent::Launch(launch));
            } else {
                writes.facts.push(Fact::Rejected {
                    actor: launch.owner,
                    reason: Rejection::HookCapacity,
                });
            }
        }
        intents
    }

    fn hook_tuning(&self, hook: Hook, state: &State) -> HookTuning {
        if hook.tool().is_some() {
            return hook::GRAPPLE;
        }
        let mut tuning = self.hook;
        if let Some(hunter) = state
            .actors
            .get(&hook.owner)
            .and_then(|a| a.hunter.as_ref())
        {
            let spool = hunter.spool_scale();
            tuning.range *= spool;
            tuning.break_distance *= spool;
            if spool > 1.0
                && let HookPhase::Pulling { length, .. } = hook.phase
                && length > self.hook.range * 0.7
            {
                tuning.pull_speed *= 1.7;
                tuning.max_force *= 1.5;
            }
        }
        tuning
    }

    pub fn resolve_into<C, P>(
        &self,
        view: &ResolveView<'_>,
        sizes: &ActorSizes,
        intents: impl IntoIterator<Item = MovementIntent>,
        effects: &mut Effects<C, P>,
    ) {
        effects
            .facts
            .extend(view.solved.contacts.iter().copied().map(Fact::Contact));
        for (&id, &record) in &view.start.state.hooks {
            let result = match record.phase {
                HookPhase::Flying { .. } | HookPhase::GrappleFlying { .. } => hook::sweep(
                    &self.hook_tuning(record, view.start.state),
                    view,
                    sizes,
                    record,
                ),
                HookPhase::Pulling { .. } if view.solved.tether_broke(id) => {
                    Err(HookRelease::Separation)
                }
                HookPhase::Anchored { .. } if view.solved.tether_broke(id) => {
                    Err(HookRelease::Tension)
                }
                _ => continue,
            };
            match result {
                Ok(next) => {
                    effects
                        .lifecycle
                        .push(Lifecycle::UpdateHook { id, hook: next });
                    attached(&mut effects.facts, next);
                }
                Err(reason) => {
                    effects.lifecycle.push(Lifecycle::RemoveHook(id));
                    part(view, record, reason, effects);
                    effects.facts.push(Fact::HookReleased {
                        owner: record.owner,
                        reason,
                    });
                }
            }
        }
        for intent in intents {
            match intent {
                MovementIntent::Boost(actor) => effects.facts.push(Fact::Boosted { actor }),
                MovementIntent::Dash(actor) => effects.facts.push(Fact::Dashed { actor }),
                MovementIntent::Release { owner, reason } => {
                    effects.facts.push(Fact::HookReleased { owner, reason })
                }
                MovementIntent::Launch(launch) => {
                    effects.facts.push(Fact::HookFired {
                        owner: launch.owner,
                    });
                    match hook::sweep(
                        &self.hook_tuning(launch, view.start.state),
                        view,
                        sizes,
                        launch,
                    ) {
                        Ok(next) => {
                            effects.new_hooks.insert(launch.owner, next);
                            attached(&mut effects.facts, next);
                        }
                        Err(reason) => {
                            part(view, launch, reason, effects);
                            effects.facts.push(Fact::HookReleased {
                                owner: launch.owner,
                                reason,
                            });
                        }
                    }
                }
            }
        }
    }
}

/// A hook let go in the solve or missed. Momentum starts on the next tick, since this one is solved; a miss's cooldown
/// counts from this one, as a cancelled flight's does.
fn part<C, P>(
    view: &ResolveView<'_>,
    hook: Hook,
    reason: HookRelease,
    effects: &mut Effects<C, P>,
) {
    let tick = view.start.tick;
    match hook::parting(hook, reason) {
        Some(Parting::Fling) => {
            if let Some(velocity) = view.solved.velocity(BodyId::Actor(hook.owner)) {
                effects
                    .flings
                    .insert(hook.owner, Fling::begin(tick.saturating_add(1), velocity));
            }
        }
        Some(Parting::Rearm) => {
            effects
                .skill_ready_at
                .insert(hook.owner, tick.saturating_add(hook::MISS_COOLDOWN));
        }
        None => {}
    }
}

fn attached(facts: &mut Vec<Fact>, hook: Hook) {
    if let HookPhase::Pulling { target, .. } = hook.phase {
        facts.push(Fact::HookAttached {
            owner: hook.owner,
            target,
        });
    }
}

impl Mechanics for Movement {
    type Intent = MovementIntent;
    type Claim = Infallible;
    type Placement = Infallible;

    fn intake(
        &self,
        view: IntakeView<'_>,
        _inbound: &[Inbound],
        commands: &[Command],
        writes: &mut Intake,
    ) -> Vec<Self::Intent> {
        self.prepare(&view, commands, writes)
    }

    fn resolve(
        &self,
        view: ResolveView<'_>,
        intents: &[Self::Intent],
    ) -> Effects<Self::Claim, Self::Placement> {
        let mut effects = Effects::default();
        self.resolve_into(
            &view,
            &ActorSizes::default(),
            intents.iter().copied(),
            &mut effects,
        );
        effects
    }

    fn claims(
        &self,
        _state: &mut State,
        _stage: ClaimStage<'_>,
        _claims: Vec<(ActorId, Self::Claim)>,
        _placement: &mut Placement<Self::Placement>,
        _commit: &mut Commit,
    ) {
    }

    fn place(
        &self,
        _state: &mut State,
        _view: ClaimView<'_>,
        placement: Placement<Self::Placement>,
        _commit: &mut Commit,
    ) -> BTreeMap<SpawnKey, Spawn> {
        placement.reserved
    }
}
