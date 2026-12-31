use std::collections::{BTreeMap, BTreeSet};

use super::input::{Carried, Inbound};
use super::inventory::{ToolKind, Utility};
use super::solve::{Bodies, BodySpec, Contact};
use super::state::{
    ActorId, ActorKind, Aggression, Barrel, BodyId, ChannelTarget, ContainerId, Deadlines, Entity,
    Fling, GroundItem, Hook, HookId, HookPhase, ItemId, Point, Presence, Projectile, ProjectileId,
    State, Status, Tick, Trap, TrapId, WeaponKind, Window,
};
use super::vitals::{Context, Damage, DamageKind, Settled, Settlement};
use super::{Actor, AmmoFamily, ItemCatalogue, actor_word, contest_score, ordered_sum};
use super::{GateId, StationId, Target};
use crate::layout::{self, Layout, Reader, Type, Types};

const KILL_CREDIT_CONTEST: u64 = 0x6b69_6c6c_0000_0000;
const AGGRESSION_CONTEST: u64 = 0x6167_6772_0000_0000;
const BLEED_CREDIT_CONTEST: u64 = 0x626c_6564_0000_0000;
const AGGRESSION_DURATION: Tick = 200;

#[derive(Clone, Copy, Debug)]
pub enum VitalEffect {
    Damage(Damage),
    Heal(f64),
    Shield(f64),
    /// End the target's bleed.
    Cure,
}

impl VitalEffect {
    /// A hit's direct damage from `source`.
    pub fn direct(source: Entity, amount: f64) -> Self {
        Self::damage(source, DamageKind::Direct, amount)
    }

    /// A hit's bleed part from `source`: it adds to the target's pending bleed rather than damaging a layer.
    pub fn bleed(source: Entity, amount: f64) -> Self {
        Self::damage(source, DamageKind::Bleed, amount)
    }

    /// A hit's part of any kind from `source`: damage arrives tagged, and `vitals.rs` decides what the kind does.
    pub fn damage(source: Entity, kind: DamageKind, amount: f64) -> Self {
        Self::Damage(Damage {
            source,
            kind,
            amount,
        })
    }
}

#[derive(Clone, Copy, Debug)]
pub enum StatusEffect {
    Extend(Window),
    Clear,
}

#[derive(Clone, Copy, Debug)]
pub enum Lifecycle {
    SetPresence {
        actor: ActorId,
        presence: Presence,
    },
    ScheduleRespawn {
        actor: ActorId,
        ready_at: Tick,
    },
    RemoveItem(ItemId),
    SyncGate(GateId),
    RemoveProjectile(ProjectileId),
    UpdateProjectile {
        id: ProjectileId,
        projectile: Projectile,
    },
    RemoveHook(HookId),
    UpdateHook {
        id: HookId,
        hook: Hook,
    },
    UpdateTrap {
        id: TrapId,
        trap: Trap,
    },
    UpdateBarrel {
        prop: u32,
        barrel: Barrel,
    },
    IgniteBarrel {
        prop: u32,
        fuse: u32,
        igniter: Option<Entity>,
    },
    RemoveBarrel(u32),
    Warp {
        body: BodyId,
        to: Point,
        angle: f64,
    },
}

pub enum Spawn {
    Actor {
        id: ActorId,
        body: BodySpec,
        arrival: ActorArrival,
    },
    AdmitItem {
        id: ItemId,
        body: BodySpec,
    },
    Item {
        id: Option<ItemId>,
        item: GroundItem,
        body: Option<BodySpec>,
    },
    SplitItem {
        actor: ActorId,
        slot: usize,
    },
    Projectile(Projectile),
    Hook(Hook),
}

#[derive(Clone, Copy)]
pub enum ActorArrival {
    Respawn,
    Transit(StationId),
    /// An absent actor entering near a point, facing an aim (`Observation::Arrive`).
    Arrival {
        at: Point,
        aim: f64,
    },
}

/// The source and its canonical local ordinal identify a placement, independently of where
/// the placement ranked in arbitration. Successful placements receive IDs in this order.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub struct SpawnKey {
    pub source: Entity,
    pub ordinal: u64,
}

#[derive(Clone, Copy, Debug, Eq, Layout, Ord, PartialEq, PartialOrd)]
#[layout(ids = "RejectionId")]
pub enum Rejection {
    SkillCooldown,
    HookCapacity,
    Drop,
    DropAmmo(#[layout(name = "family")] AmmoFamily),
    Reload,
    SelectSlot,
    MoveSlot,
    Pickup(#[layout(name = "item")] ItemId),
    Swap(#[layout(name = "item")] ItemId),
    Interaction(#[layout(name = "target")] Option<Target>),
    GateLocked(#[layout(name = "gate")] GateId),
    GateOccupied(#[layout(name = "gate")] GateId),
    GateContested(#[layout(name = "gate")] GateId),
    Transit(#[layout(name = "station")] StationId),
}

#[derive(Clone, Copy, Debug, Eq, Layout, Ord, PartialEq, PartialOrd)]
pub enum HookRelease {
    Cancelled,
    Expired,
    Obstructed,
    FriendlyContact,
    Range,
    Standoff,
    Separation,
    EndpointGone,
    Relocated,
    /// The rope of a grappling hook took more than its hold allows.
    Tension,
}

/// Retain the exact solved pose in the event while keeping a total order for publication.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub struct EventPoint([u64; 2]);

impl From<Point> for EventPoint {
    fn from(position: Point) -> Self {
        Self(position.map(f64::to_bits))
    }
}

impl Layout for EventPoint {
    fn put(&self, w: &mut Vec<f64>) {
        self.position().put(w);
    }
    fn get(r: &mut Reader) -> layout::Result<Self> {
        Point::get(r).map(Self::from)
    }
    fn describe(types: &mut Types) -> Type {
        Point::describe(types)
    }
}

impl EventPoint {
    pub fn position(self) -> Point {
        self.0.map(f64::from_bits)
    }
}

#[derive(Clone, Copy, Debug, Eq, Layout, Ord, PartialEq, PartialOrd)]
#[layout(ids = "FactId")]
pub enum Fact {
    Hit {
        source: Entity,
        target: ActorId,
    },
    Rejected {
        actor: ActorId,
        reason: Rejection,
    },
    Eliminated {
        actor: ActorId,
    },
    Respawned {
        actor: ActorId,
    },
    KillCredited {
        actor: ActorId,
        target: ActorId,
    },
    Assisted {
        actor: ActorId,
        target: ActorId,
    },
    KillRewarded {
        actor: ActorId,
    },
    Placed {
        source: Entity,
        placed: Entity,
    },
    Boosted {
        actor: ActorId,
    },
    ShotFired {
        actor: ActorId,
        weapon: WeaponKind,
    },
    ReloadStarted {
        actor: ActorId,
        ready_at: Tick,
    },
    Reloaded {
        actor: ActorId,
        weapon: WeaponKind,
        rounds: u32,
    },
    Pickup {
        actor: ActorId,
        item: ItemId,
        count: u32,
    },
    /// A contestant opened a container (#1468); whatever it rolled is placed as a ground item in the same tick.
    ContainerOpened {
        actor: ActorId,
        container: ContainerId,
    },
    ShieldCracked {
        actor: ActorId,
        cell: ItemId,
    },
    StunPulse {
        actor: ActorId,
        cell: ItemId,
    },
    Dashed {
        actor: ActorId,
    },
    ThrowableDetonated {
        actor: ActorId,
        tool: ToolKind,
        at: EventPoint,
    },
    /// `slots` is what remains at exit `exit` after this escape's slot, and `remaining` what remains over every
    /// exit, so each escape keeps its own counts through canonical event order.
    Escaped {
        actor: ActorId,
        cell: ItemId,
        exit: u32,
        slots: u32,
        remaining: u32,
    },
    ChannelStarted {
        actor: ActorId,
        target: ChannelTarget,
    },
    ChannelStopped {
        actor: ActorId,
        target: ChannelTarget,
    },
    CellCharged {
        actor: ActorId,
        station: StationId,
    },
    GateChanged {
        actor: ActorId,
        gate: GateId,
        open: bool,
    },
    GateObserved {
        actor: ActorId,
        gate: GateId,
        open: bool,
        locked: bool,
    },
    TransitDeparted {
        actor: ActorId,
        destination: StationId,
    },
    TransitLanded {
        actor: ActorId,
        destination: StationId,
    },
    UtilityUsed {
        actor: ActorId,
        utility: Utility,
    },
    MeleeSwung {
        actor: ActorId,
    },
    WardenPulsed {
        actor: ActorId,
    },
    SpecterScanned {
        actor: ActorId,
    },
    HookFired {
        owner: ActorId,
    },
    HookAttached {
        owner: ActorId,
        target: ActorId,
    },
    HookReleased {
        owner: ActorId,
        reason: HookRelease,
    },
    MineExploded {
        trap: TrapId,
    },
    BarrelExploded {
        prop: u32,
        at: EventPoint,
        radius: u32,
    },
    SpiderGrappled {
        trap: TrapId,
        target: ActorId,
        at: EventPoint,
    },
    /// A listener heard a shot from the cell centred at `at` (R11).
    Heard {
        listener: ActorId,
        at: EventPoint,
        until: Tick,
    },
    Contact(Contact),
    Finished,
    /// A newly exposed contestant. Order simultaneous sightings by camera, then actor.
    CameraSpotted {
        sensor: u32,
        actor: ActorId,
    },
    Shattered {
        actor: ActorId,
        at: EventPoint,
    },
}

impl Fact {
    pub(super) fn source(self) -> Entity {
        match self {
            Self::Hit { source, .. } | Self::Placed { source, .. } => source,
            Self::Rejected { actor, .. }
            | Self::Eliminated { actor }
            | Self::Respawned { actor }
            | Self::KillCredited { actor, .. }
            | Self::Assisted { actor, .. }
            | Self::KillRewarded { actor }
            | Self::Boosted { actor }
            | Self::ShotFired { actor, .. }
            | Self::ReloadStarted { actor, .. }
            | Self::Reloaded { actor, .. }
            | Self::Pickup { actor, .. }
            | Self::ContainerOpened { actor, .. }
            | Self::ShieldCracked { actor, .. }
            | Self::StunPulse { actor, .. }
            | Self::Dashed { actor }
            | Self::ThrowableDetonated { actor, .. }
            | Self::Escaped { actor, .. }
            | Self::ChannelStarted { actor, .. }
            | Self::ChannelStopped { actor, .. }
            | Self::CellCharged { actor, .. }
            | Self::GateChanged { actor, .. }
            | Self::GateObserved { actor, .. }
            | Self::TransitDeparted { actor, .. }
            | Self::TransitLanded { actor, .. }
            | Self::UtilityUsed { actor, .. }
            | Self::MeleeSwung { actor }
            | Self::WardenPulsed { actor }
            | Self::SpecterScanned { actor }
            | Self::Shattered { actor, .. }
            | Self::Heard {
                listener: actor, ..
            } => Entity::Actor(actor),
            Self::HookFired { owner }
            | Self::HookAttached { owner, .. }
            | Self::HookReleased { owner, .. } => Entity::Actor(owner),
            Self::MineExploded { trap } | Self::SpiderGrappled { trap, .. } => Entity::Trap(trap),
            Self::BarrelExploded { prop, .. } => Entity::Prop(prop),
            Self::Contact(contact) => Entity::from(contact.a),
            Self::CameraSpotted { .. } | Self::Finished => Entity::Match,
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, Layout, PartialEq)]
pub struct Event {
    pub id: u64,
    pub tick: Tick,
    pub fact: Fact,
}

/// Data emitted by resolve. Claims and placement requests retain their mechanic's typed
/// payload. Apply commits them in separate stages using the corresponding rule.
pub struct Effects<C, P> {
    pub kits: Vec<super::gladiators::KitEffect>,
    pub vitals: Vec<(ActorId, VitalEffect)>,
    pub statuses: Vec<(ActorId, Status, StatusEffect)>,
    pub camera_contacts: BTreeSet<(u32, ActorId)>,
    pub impulses: Vec<(BodyId, Point)>,
    pub claims: Vec<(ActorId, C)>,
    pub placements: Vec<P>,
    pub new_hooks: BTreeMap<ActorId, Hook>,
    /// What a grappling hook that let go in the solve leaves its owner with.
    pub flings: BTreeMap<ActorId, Fling>,
    /// Sooner cooldowns, for grappling hooks that caught nothing.
    pub skill_ready_at: BTreeMap<ActorId, Tick>,
    pub new_projectiles: BTreeMap<SpawnKey, Projectile>,
    pub lifecycle: Vec<Lifecycle>,
    pub facts: Vec<Fact>,
}

impl<C, P> Default for Effects<C, P> {
    fn default() -> Self {
        Self {
            kits: Vec::new(),
            vitals: Vec::new(),
            statuses: Vec::new(),
            camera_contacts: BTreeSet::new(),
            impulses: Vec::new(),
            claims: Vec::new(),
            placements: Vec::new(),
            new_hooks: BTreeMap::new(),
            flings: BTreeMap::new(),
            skill_ready_at: BTreeMap::new(),
            new_projectiles: BTreeMap::new(),
            lifecycle: Vec::new(),
            facts: Vec::new(),
        }
    }
}

#[derive(Default)]
pub struct Commit {
    pub lifecycle: Vec<Lifecycle>,
    pub deadlines: BTreeMap<ActorId, Deadlines>,
    pub carried: Vec<Carried>,
    pub facts: Vec<Fact>,
    pub(super) charging: super::interaction::ChargeChanges,
    pub(super) instant_rails: Vec<(ActorId, super::Transit)>,
    /// Absent actors entering at the nearest clear spot to a point, facing an aim (`Observation::Arrive`).
    pub(super) arrivals: Vec<(ActorId, Point, f64)>,
}

#[derive(Debug)]
pub struct Elimination {
    pub actor: ActorId,
    pub hitters: BTreeSet<Entity>,
}

#[derive(Default)]
struct Incoming {
    settlement: Settlement,
    hitters: BTreeSet<Entity>,
}

/// Apply one actor's vitals and return any cell spent on a projector crack.
pub(super) fn settle_actor(
    actor: &mut Actor,
    settlement: &Settlement,
    context: &Context,
    projector_catalogue: Option<&ItemCatalogue>,
) -> (Settled, Option<ItemId>) {
    if let Some(catalogue) = projector_catalogue
        && let Some(projector) = &mut actor.projector
        && projector.blocks()
    {
        let before = projector.shield;
        let settled =
            actor
                .vitals
                .settle_with_projector(settlement, context, &mut projector.shield);
        let cracked = if projector.shield < before {
            super::projector::absorbed(actor, context.now, catalogue)
        } else {
            None
        };
        (settled, cracked)
    } else {
        (actor.vitals.settle(settlement, context), None)
    }
}

pub(super) fn merge<C, P>(
    state: &mut State,
    seed: u64,
    tick: Tick,
    rules: super::MergeRules<'_>,
    effects: &mut Effects<C, P>,
) -> (Vec<Elimination>, Vec<(ActorId, f64)>) {
    let super::MergeRules {
        bleeding,
        projector_catalogue,
    } = rules;
    let mut incoming = BTreeMap::<ActorId, Incoming>::new();
    for (target, effect) in effects.vitals.drain(..) {
        if !state.active(target) {
            continue;
        }
        let target = incoming.entry(target).or_default();
        match effect {
            VitalEffect::Heal(n) => target.settlement.heal.push(n),
            VitalEffect::Shield(n) => target.settlement.shield.push(n),
            VitalEffect::Cure => target.settlement.cure = true,
            VitalEffect::Damage(damage) => {
                target.settlement.add(damage);
                if damage.amount > 0.0 && damage.kind.lands() {
                    target.hitters.insert(damage.source);
                }
            }
        }
    }
    let mut eliminated = Vec::new();
    for (id, delta) in incoming {
        let actor = state.actors.get_mut(&id).expect("active actor");
        let context = Context {
            now: tick,
            // Only a contestant bleeds, and only where content has bleed.
            bleeding: bleeding.filter(|_| id.kind == ActorKind::Contestant),
            // Only a contestant loses maximum health to burn (LR10).
            burns: id.kind == ActorKind::Contestant,
            credit: bleeding
                .and_then(|_| ranked_hitter(seed, tick, BLEED_CREDIT_CONTEST, id, &delta.hitters)),
        };
        let (settled, cracked) =
            settle_actor(actor, &delta.settlement, &context, projector_catalogue);
        if let Some(cell) = cracked {
            effects.facts.push(Fact::ShieldCracked { actor: id, cell });
        }
        if let Some(source) = ranked_hitter(seed, tick, AGGRESSION_CONTEST, id, &delta.hitters) {
            actor.aggression = Some(Aggression {
                source,
                expires_at: tick.saturating_add(AGGRESSION_DURATION),
            });
        }
        if settled.depleted {
            actor.vitals.cure();
            eliminated.push(Elimination {
                actor: id,
                hitters: delta.hitters,
            });
        }
    }
    // The actors whose pool drained a step this tick, in actor order, with how full it was: each throws blood
    // (`blood.rs`), sized by that.
    let mut bled = Vec::new();
    if let Some(rules) = bleeding {
        // After the tick's hits and before statuses: each bleeding actor's pool drains when its time comes.
        let dead: BTreeSet<_> = eliminated.iter().map(|death| death.actor).collect();
        for (&id, actor) in state.actors.iter_mut() {
            if actor.presence != Presence::Active || dead.contains(&id) {
                continue;
            }
            let Some(credit) = actor.vitals.bleed.map(|held| held.credit) else {
                continue;
            };
            let Some(step) = actor.vitals.bleed_out(tick, rules) else {
                continue;
            };
            bled.push((id, step.fullness));
            if step.depleted {
                eliminated.push(Elimination {
                    actor: id,
                    hitters: credit.map(Entity::Actor).into_iter().collect(),
                });
            }
        }
    }

    let mut statuses = BTreeMap::<(ActorId, Status), Option<Window>>::new();
    for (actor, kind, edit) in effects.statuses.drain(..) {
        if !state.active(actor) {
            continue;
        }
        let initial = state.actors[&actor].statuses.get(&kind).copied();
        match edit {
            StatusEffect::Clear => {
                statuses.insert((actor, kind), None);
            }
            StatusEffect::Extend(window) => {
                statuses
                    .entry((actor, kind))
                    .and_modify(|resolved| {
                        if let Some(current) = resolved {
                            *current = later(*current, window);
                        }
                    })
                    .or_insert_with(|| {
                        Some(initial.map_or(window, |current| later(current, window)))
                    });
            }
        }
    }
    for ((actor, kind), window) in statuses {
        let current = &mut state.actors.get_mut(&actor).expect("active actor").statuses;
        if let Some(window) = window {
            current.insert(kind, window);
        } else {
            current.remove(&kind);
        }
    }
    // Expire old decals even when this rule set throws no new blood.
    super::blood::expire(&mut state.blood, tick);
    (eliminated, bled)
}

fn actor_hitter(source: Entity, target: ActorId) -> Option<ActorId> {
    match source {
        Entity::Actor(actor) if actor != target => Some(actor),
        _ => None,
    }
}

fn ranked_hitter(
    seed: u64,
    tick: Tick,
    contest: u64,
    target: ActorId,
    hitters: &BTreeSet<Entity>,
) -> Option<ActorId> {
    hitters
        .iter()
        .filter_map(|&source| actor_hitter(source, target))
        .min_by_key(|&actor| {
            (
                contest_score(seed, tick, contest ^ actor_word(target), actor_word(actor)),
                actor,
            )
        })
}

pub(super) fn credit_eliminations(
    state: &mut State,
    seed: u64,
    tick: Tick,
    deaths: &[Elimination],
    commit: &mut Commit,
) {
    for death in deaths {
        let target = death.actor;
        let Some(actor) = ranked_hitter(seed, tick, KILL_CREDIT_CONTEST, target, &death.hitters)
        else {
            continue;
        };
        if let Some(record) = state.actors.get_mut(&actor) {
            record.kills = record.kills.saturating_add(1);
        }
        commit.facts.push(Fact::KillCredited { actor, target });
        if actor.kind == ActorKind::Gladiator
            && state
                .actors
                .get(&actor)
                .is_none_or(|record| record.hunter.is_none())
        {
            commit.carried.push(Carried::KillReward { actor });
        }
        commit
            .facts
            .extend(death.hitters.iter().filter_map(|&source| {
                let helper = actor_hitter(source, target)?;
                (helper != actor).then_some(Fact::Assisted {
                    actor: helper,
                    target,
                })
            }));
    }
}

pub(super) fn reward_kills(state: &mut State, inbound: &[Inbound], facts: &mut Vec<Fact>) {
    for entry in inbound {
        let Inbound::Carried(Carried::KillReward { actor }) = *entry else {
            continue;
        };
        if let Some(record) = state.actors.get_mut(&actor)
            && record.hunter.is_none()
        {
            record.level = record.level.saturating_add(1).min(4);
            record.vitals.grow(20.0, 45.0);
            record.deadlines.skill_ready_at = 0;
            facts.push(Fact::KillRewarded { actor });
        }
    }
}

fn later(a: Window, b: Window) -> Window {
    // Choose the latest expiry and then the earliest start for equal expiries.
    if a.expires_at > b.expires_at
        || (a.expires_at == b.expires_at && a.active_from < b.active_from)
    {
        a
    } else {
        b
    }
}

pub(super) fn impulses(
    pushes: impl IntoIterator<Item = (BodyId, Point)>,
) -> BTreeMap<BodyId, Point> {
    let mut by_body = BTreeMap::<BodyId, [Vec<f64>; 2]>::new();
    for (body, [x, y]) in pushes {
        let [xs, ys] = by_body.entry(body).or_default();
        xs.push(x);
        ys.push(y);
    }
    by_body
        .into_iter()
        .map(|(body, axes)| (body, axes.map(|axis| ordered_sum(&axis))))
        .collect()
}

#[derive(Default)]
pub(super) struct Ids {
    item: u32,
    projectile: u32,
    hook: u32,
    event: u64,
}

#[derive(Default)]
pub(super) struct Additions {
    actors: BTreeMap<ActorId, (BodySpec, ActorArrival)>,
    items: BTreeMap<ItemId, (Option<GroundItem>, Option<BodySpec>)>,
}

impl Additions {
    /// Items whose bodies enter the world in this apply.
    pub(super) fn admitted_items(&self) -> Vec<ItemId> {
        self.items
            .iter()
            .filter_map(|(&id, (_, body))| body.is_some().then_some(id))
            .collect()
    }
}

impl Ids {
    pub(super) fn from_state(state: &State) -> Self {
        let ground = state
            .items
            .iter()
            .flat_map(|(&id, item)| [id, item.lineage.unwrap_or(id)]);
        let held = state.actors.values().flat_map(|actor| {
            actor
                .inventory
                .slots
                .iter()
                .flatten()
                .flat_map(|item| [item.id, item.lineage])
        });
        Self {
            item: ground.chain(held).map(|id| id.0).max().unwrap_or(0),
            projectile: state.projectiles.last_key_value().map_or(0, |(id, _)| id.0),
            hook: state.hooks.last_key_value().map_or(0, |(id, _)| id.0),
            event: 0,
        }
    }

    pub(super) fn spawn(
        &mut self,
        state: &mut State,
        spawns: impl IntoIterator<Item = (SpawnKey, Spawn)>,
        facts: &mut Vec<Fact>,
    ) -> Additions {
        let mut additions = Additions::default();
        for (key, spawn) in spawns {
            let placed = match spawn {
                Spawn::Actor { id, body, arrival } => {
                    additions.actors.insert(id, (body, arrival));
                    Entity::Actor(id)
                }
                Spawn::AdmitItem { id, body } => {
                    assert!(additions.items.insert(id, (None, Some(body))).is_none());
                    Entity::Item(id)
                }
                Spawn::SplitItem { actor, slot } => {
                    let item = state
                        .actors
                        .get_mut(&actor)
                        .expect("pickup winner")
                        .inventory
                        .slots[slot]
                        .as_mut()
                        .expect("split pickup");
                    item.id = ItemId(next(&mut self.item));
                    continue;
                }
                Spawn::Item { id, item, body } => {
                    let id = id.unwrap_or_else(|| ItemId(next(&mut self.item)));
                    assert!(
                        additions.items.insert(id, (Some(item), body)).is_none(),
                        "item identity already on ground"
                    );
                    Entity::Item(id)
                }
                Spawn::Projectile(projectile) => {
                    let id = ProjectileId(next(&mut self.projectile));
                    state.projectiles.insert(id, projectile);
                    Entity::Projectile(id)
                }
                Spawn::Hook(hook) => {
                    let id = HookId(next(&mut self.hook));
                    state.hooks.insert(id, hook);
                    Entity::Hook(id)
                }
            };
            facts.push(Fact::Placed {
                source: key.source,
                placed,
            });
        }
        additions
    }

    pub(super) fn publish(&mut self, tick: Tick, mut facts: Vec<Fact>) -> Vec<Event> {
        facts.sort_unstable_by_key(|&fact| (fact.source(), fact));
        facts
            .into_iter()
            .map(|fact| {
                self.event = self.event.checked_add(1).expect("event IDs exhausted");
                Event {
                    id: self.event,
                    tick,
                    fact,
                }
            })
            .collect()
    }
}

fn next(id: &mut u32) -> u32 {
    *id = id.checked_add(1).expect("entity IDs exhausted");
    *id
}

pub(super) fn sync(
    state: &mut State,
    bodies: &mut Bodies,
    lifecycle: Vec<Lifecycle>,
    additions: Additions,
    deaths: &[Elimination],
    facts: &mut Vec<Fact>,
) -> Synced {
    let mut presence_changes = BTreeMap::new();
    let mut respawns = BTreeMap::new();
    let mut warps = BTreeMap::new();
    let mut removed = BTreeSet::new();
    for effect in lifecycle {
        match effect {
            Lifecycle::SetPresence { actor, presence } => {
                let old = presence_changes.insert(actor, presence);
                assert!(
                    old.is_none_or(|old| old == presence),
                    "unresolved presence changes"
                );
            }
            Lifecycle::ScheduleRespawn { actor, ready_at } => {
                respawns.insert(actor, ready_at);
            }
            Lifecycle::RemoveItem(id) => {
                state.items.remove(&id);
                removed.insert(BodyId::Item(id));
            }
            Lifecycle::SyncGate(id) => bodies.sync_gate(id, state.gates[&id].open),
            Lifecycle::RemoveProjectile(id) => {
                state.projectiles.remove(&id);
            }
            Lifecycle::UpdateProjectile { id, projectile } => {
                if let Some(current) = state.projectiles.get_mut(&id) {
                    *current = projectile;
                }
            }
            Lifecycle::RemoveHook(id) => {
                state.hooks.remove(&id);
            }
            Lifecycle::UpdateHook { id, hook } => {
                if let Some(current) = state.hooks.get_mut(&id) {
                    *current = hook;
                }
            }
            Lifecycle::UpdateTrap { id, trap } => {
                *state.traps.get_mut(&id).expect("resolved trap") = trap;
            }
            Lifecycle::UpdateBarrel { prop, barrel } => {
                if let Some(current) = state.barrels.get_mut(&prop) {
                    *current = barrel;
                }
            }
            Lifecycle::IgniteBarrel {
                prop,
                fuse,
                igniter,
            } => {
                if let Some(current) = state.barrels.get_mut(&prop) {
                    current.fuse = Some(current.fuse.map_or(fuse, |rem| rem.min(fuse)));
                    if current.igniter.is_none() {
                        current.igniter = igniter;
                    }
                }
            }
            Lifecycle::RemoveBarrel(prop) => {
                state.barrels.remove(&prop);
                removed.insert(BodyId::Prop(prop));
            }
            Lifecycle::Warp { body, to, angle } => {
                let old = warps.insert(body, (to, angle));
                assert!(old.is_none_or(|old| old == (to, angle)), "unresolved warps");
            }
        }
    }
    // A death overrides other lifecycle requests, including a same-tick departure.
    for death in deaths {
        let record = state
            .actors
            .get_mut(&death.actor)
            .expect("eliminated actor");
        record.respawn_at = respawns.get(&death.actor).copied();
        let presence = if record.respawn_at.is_some() {
            Presence::Pending
        } else {
            Presence::Eliminated
        };
        presence_changes.insert(death.actor, presence);
    }
    for (actor, presence) in presence_changes {
        if let Some(record) = state.actors.get_mut(&actor) {
            record.presence = presence;
            if presence != Presence::Active {
                record.inventory.reload = None;
                record.channel = None;
                removed.insert(BodyId::Actor(actor));
            }
        }
    }
    let mut synced = Synced::default();
    for &id in &removed {
        if bodies.remove(id) {
            synced.despawned.push(id);
        }
    }
    for (&id, &(to, angle)) in &warps {
        if !removed.contains(&id) {
            bodies.warp(id, to, angle);
            synced.warped.push(id);
        }
    }
    for (id, (body, arrival)) in additions.actors {
        bodies.insert(BodyId::Actor(id), body);
        synced.placed.push(BodyId::Actor(id));
        let record = state.actors.get_mut(&id).expect("admitted actor");
        record.presence = Presence::Active;
        match arrival {
            ActorArrival::Respawn => {
                record.respawn_at = None;
                record.vitals.renew();
                record.statuses.remove(&Status::Boost);
                record.statuses.remove(&Status::Stun);
                record.dash = None;
                record.fling = None;
                facts.push(Fact::Respawned { actor: id });
            }
            ActorArrival::Transit(destination) => {
                record.transit = None;
                facts.push(Fact::TransitLanded {
                    actor: id,
                    destination,
                });
            }
            // The newcomer faces its own way, not the seat's last occupant's.
            ActorArrival::Arrival { aim, .. } => record.aim = aim,
        }
    }
    for (id, (item, body)) in additions.items {
        if let Some(item) = item {
            assert!(
                state.items.insert(id, item).is_none(),
                "item already on ground"
            );
        }
        if let Some(body) = body {
            bodies.insert(BodyId::Item(id), body);
            synced.placed.push(BodyId::Item(id));
            state.items.get_mut(&id).expect("admitted item").unplaced_at = None;
        }
    }
    let actors = &state.actors;
    state.hooks.retain(|_, hook| {
        let target = match hook.phase {
            HookPhase::Flying { .. }
            | HookPhase::GrappleFlying { .. }
            | HookPhase::Anchored { .. } => None,
            HookPhase::Pulling { target, .. } => Some(target),
        };
        let active = |id| {
            actors
                .get(&id)
                .is_some_and(|actor| actor.presence == Presence::Active)
        };
        let warped = |id| warps.contains_key(&BodyId::Actor(id));
        let lost_tool = hook.tool().is_some()
            && !actors
                .get(&hook.owner)
                .is_some_and(|actor| hook.has_tool(actor));
        let reason =
            if !active(hook.owner) || lost_tool || target.is_some_and(|target| !active(target)) {
                HookRelease::EndpointGone
            } else if warped(hook.owner) || target.is_some_and(warped) {
                HookRelease::Relocated
            } else {
                return true;
            };
        facts.push(Fact::HookReleased {
            owner: hook.owner,
            reason,
        });
        false
    });
    synced.removed = removed;
    synced
}

/// The bodies an apply moved discontinuously: what the recording's markers name (26) and what
/// the rewind capture and the change list read.
#[derive(Default)]
pub(super) struct Synced {
    /// Bodies leaving play, whether or not they had a body.
    pub(super) removed: BTreeSet<BodyId>,
    /// The subset of `removed` that had a body in the world.
    pub(super) despawned: Vec<BodyId>,
    pub(super) warped: Vec<BodyId>,
    pub(super) placed: Vec<BodyId>,
}
