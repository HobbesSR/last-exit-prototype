//! Fire and casts write spends in intake, then resolve against S0 and solved paths.

use crate::layout::Layout;
use crate::math::{atan2, cos, hypot, sin};

use super::*;

pub(super) const MELEE_CONTEST: u64 = 0x6d65_6c65_0000_0000;
const MELEE_ARC_COSINE: f64 = 0.25;
const MELEE_COOLDOWN: Tick = 13;
const WARDEN_STUN: Tick = 22;
const SPECTER_REVEAL: Tick = 110;

/// Bleed, for content that has it (17.8 LR9, LR10): the pool's fixed drain, and what each weapon kind's shot and the
/// gladiators' melee add to it. Absent means no bleed anywhere.
#[derive(Clone, Copy, Debug)]
pub struct BleedRules {
    pub bleeding: Bleeding,
    /// Pistol, Rifle, Shotgun and Smg, in `WeaponKind` order. A shotgun's every pellet carries it.
    pub weapons: [f64; 4],
    pub melee: f64,
    pub blood: BloodRules,
}

/// Explosive barrel tuning (#1739). Absent: barrel detonation mechanics are off.
#[derive(Clone, Copy, Debug, Layout, PartialEq)]
#[layout(check = ExplosiveBarrelRules::refused)]
pub struct ExplosiveBarrelRules {
    pub radius: f64,
    pub fuse_ticks: u32,
    pub chain_fuse_ticks: u32,
    pub blast_radius: f64,
    pub damage: f64,
    pub impulse: f64,
    pub actor_impulse_limit: f64,
}

impl ExplosiveBarrelRules {
    /// What a setup may not state.
    fn refused(&self) -> Option<&'static str> {
        (self.radius <= 0.0
            || [
                self.blast_radius,
                self.damage,
                self.impulse,
                self.actor_impulse_limit,
            ]
            .iter()
            .any(|&value| value < 0.0))
        .then_some("invalid explosive barrel rules")
    }
}

pub struct CombatRules {
    pub gladiators: Option<gladiators::Roster>,
    /// Warden, Specter, Striker and Hook, in `Kit` order.
    pub melee_damage: [f64; 4],
    pub warden_cooldown: Tick,
    pub specter_cooldown: Tick,
    pub respawn_ticks: Tick,
    /// Absent for content without heard gunfire.
    pub hearing: Option<Hearing>,
    pub bleed: Option<BleedRules>,
    pub death_blood: Option<DeathBloodRules>,
    pub explosive_barrel: Option<ExplosiveBarrelRules>,
}

impl Default for CombatRules {
    fn default() -> Self {
        Self {
            gladiators: None,
            melee_damage: [24.0, 19.0, 29.0, 24.0],
            warden_cooldown: 110,
            specter_cooldown: 150,
            respawn_ticks: 400,
            hearing: None,
            bleed: None,
            death_blood: None,
            explosive_barrel: None,
        }
    }
}

/// The staged tick's movement, combat, inventory, interaction, hazard and admission rules, which a match derives from its
/// content (`content.rs`).
pub struct Combat {
    /// Each role's hurt, hit and clearance sizes, from the match's content (52, #1982).
    pub sizes: ActorSizes,
    /// How far each interaction reaches, from what. The tick reads the match's copy (`Scenario::reaches`), which
    /// `Setup::into_scenario` takes from here.
    pub reaches: Reaches,
    /// Where a gladiator may respawn.
    pub respawn: Respawn,
    pub movement: Movement,
    pub rules: CombatRules,
    pub items: ItemRules,
    pub interactions: InteractionRules,
    pub hazards: HazardRules,
    /// The cell size used to place bot goals on the discovery grid.
    pub discovery_cell_size: f64,
}

impl Default for Combat {
    fn default() -> Self {
        Self {
            sizes: ActorSizes::default(),
            reaches: Reaches::default(),
            respawn: Respawn::default(),
            movement: Movement::default(),
            rules: CombatRules::default(),
            items: ItemRules::default(),
            interactions: InteractionRules::default(),
            hazards: HazardRules::default(),
            discovery_cell_size: 192.0,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub enum CombatIntent {
    Movement(MovementIntent),
    Items(ItemIntent),
    Interaction(ActorId, CommandSource, InteractionIntent),
    Fire(ActorId, WeaponKind, u8),
    Hunter(ActorId, gladiators::Attack),
    Melee(ActorId, Kit),
    Warden(ActorId),
    Specter(ActorId),
}

impl Combat {
    pub(super) fn station_light_ticks(&self) -> Tick {
        self.rules
            .gladiators
            .as_ref()
            .map_or(0, |roster| roster.tuning.station_light_ticks)
    }

    pub fn prepare(
        &self,
        view: &IntakeView<'_>,
        commands: &[Command],
        writes: &mut Intake,
    ) -> Vec<CombatIntent> {
        let mut intents: Vec<_> = self
            .movement
            .prepare_with_catalogue(view, commands, Some(&self.items.catalogue), writes)
            .into_iter()
            .map(CombatIntent::Movement)
            .collect();
        let (items, attacks) = self.items.prepare(view, commands, writes);
        intents.extend(items.into_iter().map(CombatIntent::Items));
        let tick = view.start.tick;
        if let Some(roster) = &self.rules.gladiators {
            roster.prepare(view, commands, writes, &mut intents);
        }
        for command in commands {
            let id = command.actor;
            let actor = &view.start.state.actors[&id];
            if actor.hunter.is_some() {
                continue;
            }
            if let Some(interaction) = InteractionIntent::from_input(command.input) {
                intents.push(CombatIntent::Interaction(id, command.source, interaction));
            }
            let Some(position) = view.bodies.position(BodyId::Actor(id)) else {
                continue;
            };
            if id.kind == ActorKind::Gladiator {
                if command.input.skill {
                    intents.extend(self.prepare_skill(command, actor, writes));
                }
                if command.input.attack
                    && tick >= actor.deadlines.weapon_ready_at
                    && let Some(kit) = actor.kit
                {
                    writes
                        .weapon_ready_at
                        .insert(id, tick.saturating_add(MELEE_COOLDOWN));
                    intents.push(CombatIntent::Melee(id, kit));
                }
            } else if attacks.contains(&id) {
                intents.extend(self.prepare_fire(
                    command,
                    actor,
                    position,
                    view.start.seed,
                    writes,
                ));
            }
        }
        intents
    }

    fn prepare_skill(
        &self,
        command: &Command,
        actor: &Actor,
        writes: &mut Intake,
    ) -> Option<CombatIntent> {
        let id = command.actor;
        let (cooldown, intent) = match actor.kit {
            Some(Kit::Warden) => (self.rules.warden_cooldown, CombatIntent::Warden(id)),
            Some(Kit::Specter) => (self.rules.specter_cooldown, CombatIntent::Specter(id)),
            _ => return None,
        };
        let tick = command.tick;
        if tick < actor.deadlines.skill_ready_at {
            writes.facts.push(Fact::Rejected {
                actor: id,
                reason: Rejection::SkillCooldown,
            });
            return None;
        }
        let reduction = 12 * Tick::from(actor.level.saturating_sub(1));
        let cooldown = cooldown.saturating_sub(reduction).max(45);
        writes
            .skill_ready_at
            .insert(id, tick.saturating_add(cooldown));
        Some(intent)
    }

    fn prepare_fire(
        &self,
        command: &Command,
        actor: &Actor,
        position: Point,
        seed: u64,
        writes: &mut Intake,
    ) -> Option<CombatIntent> {
        let input = command.input;
        let tick = command.tick;
        let id = command.actor;
        let inventory = writes.inventories.get(&id).unwrap_or(&actor.inventory);
        let (kind, rounds, quality) = inventory.selected_weapon()?;
        if rounds == 0 {
            return None;
        }
        let weapon = &self.items.catalogue.weapon_at_tier(kind, quality).shot;
        let mut aim = input.aim.unwrap_or(actor.aim);
        if weapon.bloom > 0.0 {
            aim += weapon.bloom * order::shot_deviation(seed, tick, id);
        }
        writes
            .inventories
            .entry(id)
            .or_insert(actor.inventory)
            .spend_round();
        writes
            .weapon_ready_at
            .insert(id, tick.saturating_add(weapon.cooldown));
        for (ordinal, spread) in weapon.spread.iter().enumerate() {
            let angle = aim + spread;
            let projectile = Projectile {
                source: Entity::Actor(id),
                position,
                velocity: [cos(angle) * weapon.speed, sin(angle) * weapon.speed],
                damage: weapon.damage,
                bleed: self
                    .rules
                    .bleed
                    .map_or(0.0, |bleed| bleed.weapons[kind as usize]),
                active_from: tick,
                expires_at: tick.saturating_add(weapon.life.saturating_sub(1)),
                tool: None,
            };
            writes.projectiles.insert((id, ordinal as u32), projectile);
        }
        Some(CombatIntent::Fire(id, kind, quality))
    }

    pub fn resolve_into(
        &self,
        view: &ResolveView<'_>,
        intents: &[CombatIntent],
        effects: &mut Effects<InteractionClaim, DropRequest>,
    ) {
        let movement = intents.iter().filter_map(|intent| match *intent {
            CombatIntent::Movement(movement) => Some(movement),
            _ => None,
        });
        self.movement
            .resolve_into(view, &self.sizes, movement, effects);
        self.items.resolve_into(
            view,
            intents.iter().filter_map(|intent| match *intent {
                CombatIntent::Items(item) => Some(item),
                _ => None,
            }),
            effects,
        );
        self.interactions.resolve_into(
            view,
            intents.iter().filter_map(|intent| match *intent {
                CombatIntent::Interaction(actor, source, interaction) => {
                    Some((actor, source, interaction))
                }
                _ => None,
            }),
            &self.items,
            effects,
        );
        barrels::resolve_into(view, self.rules.explosive_barrel, effects);
        projectile::resolve_into(
            view,
            &self.sizes,
            &self.items.catalogue,
            self.rules.explosive_barrel,
            effects,
        );
        self.hazards
            .resolve_into(view, self.rules.explosive_barrel, effects);
        for intent in intents {
            match *intent {
                CombatIntent::Movement(_)
                | CombatIntent::Items(_)
                | CombatIntent::Interaction(..) => {}
                CombatIntent::Fire(actor, weapon, quality) => {
                    effects.facts.push(Fact::ShotFired { actor, weapon });
                    if let Some(hearing) = &self.rules.hearing {
                        hearing.resolve_into(
                            view,
                            effects,
                            actor,
                            self.items
                                .catalogue
                                .weapon_at_tier(weapon, quality)
                                .hearing_range,
                        );
                    }
                    effects
                        .statuses
                        .push((actor, Status::Cloak, StatusEffect::Clear));
                }
                CombatIntent::Hunter(actor, attack) => {
                    if let Some(roster) = &self.rules.gladiators {
                        roster.attack(view, effects, actor, attack, self.rules.explosive_barrel);
                    }
                }
                CombatIntent::Melee(actor, kit) => self.melee(view, effects, actor, kit),
                CombatIntent::Warden(actor) => {
                    warden(view, effects, actor, self.rules.explosive_barrel)
                }
                CombatIntent::Specter(actor) => specter(view, effects, actor),
            }
        }
        if let Some(roster) = &self.rules.gladiators {
            roster.resolve(view, effects);
        }
    }

    fn melee<C, P>(
        &self,
        view: &ResolveView<'_>,
        effects: &mut Effects<C, P>,
        caster: ActorId,
        kit: Kit,
    ) {
        let Some(origin) = view.solved.position(BodyId::Actor(caster)) else {
            return;
        };
        effects.facts.push(Fact::MeleeSwung { actor: caster });
        let actor = &view.start.state.actors[&caster];
        let rewind = view.rewound(caster);
        let contest = MELEE_CONTEST ^ actor_word(caster);
        let target = opponents(view, caster)
            .filter_map(|target| {
                let position = rewind.position(target)?;
                let [dx, dy] = [position[0] - origin[0], position[1] - origin[1]];
                let distance = hypot(dx, dy);
                let eligible = distance
                    < view
                        .start
                        .reaches()
                        .between(Reach::Melee, caster.kind, target.kind)
                    && cos(atan2(dy, dx) - actor.aim) > MELEE_ARC_COSINE
                    && rewind.line_clear(origin, position);
                if !eligible {
                    return None;
                }
                let current = view.solved.position(BodyId::Actor(target))?;
                Some((
                    target,
                    hypot(current[0] - origin[0], current[1] - origin[1]),
                ))
            })
            .min_by(|&(a, da), &(b, db)| {
                let rank = |target| {
                    (
                        contest_score(
                            view.start.seed,
                            view.start.tick,
                            contest,
                            actor_word(target),
                        ),
                        target,
                    )
                };
                da.total_cmp(&db).then_with(|| rank(a).cmp(&rank(b)))
            });
        if let Some((target, _)) = target {
            let damage = self.rules.melee_damage[kit as usize]
                + 4.0 * f64::from(actor.level.saturating_sub(1));
            let bleed = self.rules.bleed.map_or(0.0, |bleed| bleed.melee);
            let parts = [(DamageKind::Direct, damage), (DamageKind::Bleed, bleed)];
            hit(effects, Entity::Actor(caster), target, &parts);
        }
        if let Some(barrel_rules) = self.rules.explosive_barrel
            && !view.start.state.barrels.is_empty()
        {
            for &prop in view.start.state.barrels.keys() {
                let Some(position) = view.solved.position(BodyId::Prop(prop)) else {
                    continue;
                };
                let [dx, dy] = [position[0] - origin[0], position[1] - origin[1]];
                let distance = hypot(dx, dy);
                if distance < view.start.reaches().of(Reach::Melee, caster) + barrel_rules.radius
                    && cos(atan2(dy, dx) - actor.aim) > MELEE_ARC_COSINE
                    && rewind.line_clear(origin, position)
                {
                    effects.lifecycle.push(Lifecycle::IgniteBarrel {
                        prop,
                        fuse: barrel_rules.fuse_ticks,
                        igniter: Some(Entity::Actor(caster)),
                    });
                }
            }
        }
    }
}

pub(super) fn opponents<'a>(
    view: &'a ResolveView<'_>,
    caster: ActorId,
) -> impl Iterator<Item = ActorId> + 'a {
    view.start
        .state
        .actors
        .iter()
        .filter_map(move |(&id, actor)| {
            (id.kind != caster.kind && actor.presence == Presence::Active).then_some(id)
        })
}

fn warden<C, P>(
    view: &ResolveView<'_>,
    effects: &mut Effects<C, P>,
    caster: ActorId,
    barrel_rules: Option<ExplosiveBarrelRules>,
) {
    let Some(origin) = view.solved.position(BodyId::Actor(caster)) else {
        return;
    };
    effects.facts.push(Fact::WardenPulsed { actor: caster });
    let rewind = view.rewound(caster);
    let damage = 18.0 + 5.0 * f64::from(view.start.state.actors[&caster].level);
    for target in opponents(view, caster) {
        if let Some(position) = rewind.position(target)
            && hypot(position[0] - origin[0], position[1] - origin[1])
                < view
                    .start
                    .reaches()
                    .between(Reach::Warden, caster.kind, target.kind)
            && rewind.line_clear(origin, position)
        {
            hit(
                effects,
                Entity::Actor(caster),
                target,
                &[(DamageKind::Direct, damage)],
            );
            extend(effects, target, Status::Stun, view.start.tick, WARDEN_STUN);
        }
    }
    if let Some(rules) = barrel_rules
        && !view.start.state.barrels.is_empty()
    {
        for &prop in view.start.state.barrels.keys() {
            if let Some(position) = view.solved.position(BodyId::Prop(prop))
                && hypot(position[0] - origin[0], position[1] - origin[1])
                    < view.start.reaches().of(Reach::Warden, caster) + rules.radius
                && rewind.line_clear(origin, position)
            {
                effects.lifecycle.push(Lifecycle::IgniteBarrel {
                    prop,
                    fuse: rules.fuse_ticks,
                    igniter: Some(Entity::Actor(caster)),
                });
            }
        }
    }
}

fn specter<C, P>(view: &ResolveView<'_>, effects: &mut Effects<C, P>, caster: ActorId) {
    let Some(origin) = view.solved.position(BodyId::Actor(caster)) else {
        return;
    };
    effects.facts.push(Fact::SpecterScanned { actor: caster });
    for target in opponents(view, caster) {
        if let Some(position) = view.solved.position(BodyId::Actor(target))
            && hypot(position[0] - origin[0], position[1] - origin[1])
                < view
                    .start
                    .reaches()
                    .between(Reach::Specter, caster.kind, target.kind)
        {
            extend(
                effects,
                target,
                Status::Reveal,
                view.start.tick,
                SPECTER_REVEAL,
            );
        }
    }
}

pub(super) fn extend<C, P>(
    effects: &mut Effects<C, P>,
    target: ActorId,
    kind: Status,
    tick: Tick,
    duration: Tick,
) {
    let active_from = tick.saturating_add(1);
    let window = Window {
        active_from,
        expires_at: active_from.saturating_add(duration),
    };
    effects
        .statuses
        .push((target, kind, StatusEffect::Extend(window)));
}

/// A hit: its parts from one source, each tagged with its kind, so the vitals rule needs nothing of where it came from.
/// The direct part is always applied, as a hit always was; another part only when it is positive.
pub(super) fn hit<C, P>(
    effects: &mut Effects<C, P>,
    source: Entity,
    target: ActorId,
    parts: &[(DamageKind, f64)],
) {
    effects.facts.push(Fact::Hit { source, target });
    for &(kind, amount) in parts {
        if kind == DamageKind::Direct || amount > 0.0 {
            effects
                .vitals
                .push((target, VitalEffect::damage(source, kind, amount)));
        }
    }
}

/// Radial blast parameters shared between mines (`hazards.rs`) and grenades (`projectile.rs`).
pub(super) struct Blast {
    pub origin: Point,
    pub radius: f64,
    pub inclusive: bool,
    pub impulse: f64,
    pub actor_impulse_limit: f64,
}

/// Applies line-of-sight radial blast hits and distance-scaled impulses across solved bodies.
pub(super) fn resolve_blast<C, P>(
    state: &State,
    solved: &AfterSolve<'_>,
    sight: &Rewound<'_>,
    effects: &mut Effects<C, P>,
    blast: Blast,
    mut on_actor: impl FnMut(&mut Effects<C, P>, ActorId, f64),
    mut on_prop: impl FnMut(&mut Effects<C, P>, u32),
) {
    if blast.radius <= 0.0 {
        return;
    }
    for body in solved.bodies_near(blast.origin, blast.radius) {
        let at = solved.position(body).expect("solved body");
        let range = hypot(at[0] - blast.origin[0], at[1] - blast.origin[1]);
        let outside = if blast.inclusive {
            range > blast.radius
        } else {
            range >= blast.radius
        };
        if outside || !sight.line_clear(blast.origin, at) {
            continue;
        }
        let falloff = (1.0 - range / blast.radius).max(0.0);
        let mut magnitude = blast.impulse * falloff;
        match body {
            BodyId::Actor(actor) => {
                if !state.active(actor) {
                    continue;
                }
                on_actor(effects, actor, falloff);
                magnitude = magnitude.min(blast.actor_impulse_limit);
            }
            BodyId::Prop(prop) => {
                on_prop(effects, prop);
            }
            _ => {}
        }
        if magnitude > 0.0 {
            let [dx, dy] = if range == 0.0 {
                [1.0, 0.0]
            } else {
                [
                    (at[0] - blast.origin[0]) / range,
                    (at[1] - blast.origin[1]) / range,
                ]
            };
            effects
                .impulses
                .push((body, [dx * magnitude, dy * magnitude]));
        }
    }
}

impl Mechanics for Combat {
    type Intent = CombatIntent;
    type Claim = InteractionClaim;
    type Placement = DropRequest;

    fn intake(
        &self,
        view: IntakeView<'_>,
        inbound: &[Inbound],
        commands: &[Command],
        writes: &mut Intake,
    ) -> Vec<Self::Intent> {
        for entry in inbound {
            if let Inbound::Carried(Carried::GateObserved {
                actor,
                gate,
                open,
                locked,
            }) = *entry
            {
                writes.facts.push(Fact::GateObserved {
                    actor,
                    gate,
                    open,
                    locked,
                });
            }
        }
        self.prepare(&view, commands, writes)
    }

    fn resolve(
        &self,
        view: ResolveView<'_>,
        intents: &[Self::Intent],
    ) -> Effects<Self::Claim, Self::Placement> {
        let mut effects = Effects::default();
        self.resolve_into(&view, intents, &mut effects);
        effects
    }

    fn before_merge(&self, state: &mut State, tick: Tick) -> MergeRules<'_> {
        let catalogue = &self.items.catalogue;
        let projector_catalogue = catalogue
            .get(ToolKind::ShieldProjector.definition_id())
            .map(|_| catalogue);
        if projector_catalogue.is_some() {
            projector::prepare(state, tick);
        }
        MergeRules {
            bleeding: self.rules.bleed.map(|bleed| bleed.bleeding),
            projector_catalogue,
        }
    }

    fn after_merge(
        &self,
        state: &mut State,
        stage: ApplyStage<'_>,
        deaths: &[Elimination],
        bled: Vec<(ActorId, f64)>,
    ) {
        let tick = stage.tick;
        if let Some(roster) = &self.rules.gladiators {
            roster.bank(state, stage.seed, deaths);
            roster.after_deaths(state, deaths);
        }
        // Each bleed tick throws a drop from where the bleeder stands, before an elimination removes its body.
        if let Some(rules) = self.rules.bleed.map(|bleed| bleed.blood) {
            let stood: Vec<_> = bled
                .into_iter()
                .filter_map(|(actor, fullness)| {
                    Some(blood::Bleeder {
                        actor,
                        at: stage.bodies.position(BodyId::Actor(actor))?,
                        aim: state.actors[&actor].aim,
                        fullness,
                    })
                })
                .collect();
            // Walls, closed doors and the map's edge stop a drop, never props or actors.
            let drops: Vec<_> = stood
                .into_iter()
                .map(|bleeder| {
                    blood::throw(stage.seed, tick, bleeder, rules, |from, to, radius| {
                        stage.bodies.contact(false, false, from, to, radius)
                    })
                })
                .collect();
            blood::add(&mut state.blood, &mut state.blood_thrown, drops);
        }
        // Death blood bursts from where each eliminated actor stood, before sync removes its body (#1621).
        if let Some(rules) = self.rules.death_blood {
            let stood: Vec<_> = deaths
                .iter()
                .filter_map(|death| {
                    Some((
                        death.actor,
                        stage.bodies.position(BodyId::Actor(death.actor))?,
                    ))
                })
                .collect();
            for (actor, at) in stood {
                let drops =
                    blood::throw_burst(stage.seed, tick, actor, at, rules, |from, to, radius| {
                        stage.bodies.contact(false, false, from, to, radius)
                    });
                blood::add(&mut state.blood, &mut state.blood_thrown, drops);
            }
        }
    }

    fn finish_apply(&self, state: &mut State, tick: Tick, rules: MergeRules<'_>) {
        if let Some(roster) = &self.rules.gladiators {
            roster.decay(state, tick);
        }
        // Claims, placement and stranding can change equipment or presence. Don't advance twice.
        if rules.projector_catalogue.is_some() {
            for (&id, actor) in &mut state.actors {
                projector::sync(actor, id.kind, tick);
            }
        }
    }

    fn eliminations(
        &self,
        state: View<'_>,
        deaths: &[Elimination],
        placements: &mut Vec<Self::Placement>,
        commit: &mut Commit,
    ) {
        self.items.deaths(state, deaths, placements);
        commit.lifecycle.extend(deaths.iter().filter_map(|death| {
            if death.actor.kind != ActorKind::Gladiator {
                return None;
            }
            let delay = self
                .rules
                .gladiators
                .as_ref()
                .map_or(self.rules.respawn_ticks, |roster| {
                    roster.respawn_delay(state.state, death.actor)
                });
            Some(Lifecycle::ScheduleRespawn {
                actor: death.actor,
                ready_at: state.tick.saturating_add(delay.max(1)),
            })
        }));
    }

    fn claims(
        &self,
        state: &mut State,
        stage: ClaimStage<'_>,
        claims: Vec<(ActorId, Self::Claim)>,
        placement: &mut Placement<Self::Placement>,
        commit: &mut Commit,
    ) {
        commit.charging = self
            .interactions
            .settle(state, stage, claims, self, placement, commit);
    }

    fn place(
        &self,
        state: &mut State,
        view: ClaimView<'_>,
        placement: Placement<Self::Placement>,
        commit: &mut Commit,
    ) -> BTreeMap<SpawnKey, Spawn> {
        let tick = view.tick;
        let spawns = placement::place(state, view, self, placement, commit);
        let charging = std::mem::take(&mut commit.charging);
        self.interactions
            .charge(state, tick, charging, &self.items, commit);
        spawns
    }
}
