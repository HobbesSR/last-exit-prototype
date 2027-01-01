//! Wall exposure and traps read S0 and the solved paths (27.2 R5, R6 and R10).

use crate::grid::Grid;
use crate::layout::Layout;
use crate::math::{atan2, cos, hypot, js_round, sin};

use super::combat::{Blast, ExplosiveBarrelRules, extend, hit, resolve_blast};
use super::*;

pub(super) const WALL_INTERVAL: Tick = 5;
const WALL_DAMAGE: f64 = 9.0;
const AREA_INTERVAL: Tick = 12;
const AREA_DAMAGE: f64 = 5.0;
const MINE_MOVEMENT: f64 = 0.5;
const SPIDER_REACHED: f64 = 20.0;
const SPIDER_RADIUS: f64 = 15.0;
pub(super) const TARGET_CONTEST: u64 = 0x7472_6170_0000_0000;

#[derive(Debug, PartialEq)]
pub struct Wall {
    pub map_width: f64,
    pub grace_ticks: Tick,
    pub close_tick: Tick,
}

pub(super) struct HazardMap {
    pub(super) areas: Vec<[f64; 4]>,
    grid: Grid,
    wall: Option<Wall>,
    pub(super) webs: BTreeMap<TrapId, SpiderWeb>,
}

impl HazardMap {
    pub(super) fn new(
        areas: Vec<[f64; 4]>,
        wall: Option<Wall>,
        webs: BTreeMap<TrapId, SpiderWeb>,
    ) -> Self {
        let grid = Grid::for_bounds(areas.iter().copied());
        Self {
            areas,
            grid,
            wall,
            webs,
        }
    }

    pub(super) fn wall_at(&self, tick: Tick) -> Option<f64> {
        let wall = self.wall.as_ref()?;
        if tick <= wall.grace_ticks {
            return Some(-80.0);
        }
        let progress = if tick >= wall.close_tick {
            1.0
        } else {
            f64::from(tick - wall.grace_ticks) / f64::from(wall.close_tick - wall.grace_ticks)
        };
        Some(js_round(-80.0 + progress * (wall.map_width + 100.0)))
    }

    fn touches_area(&self, [x, y]: Point) -> bool {
        self.grid.at(x, y).into_iter().any(|index| {
            let [left, top, w, h] = self.areas[index as usize];
            x > left && x < left + w && y > top && y < top + h
        })
    }
}

#[derive(Clone, Copy, Layout)]
pub struct MineTuning {
    pub trigger: f64,
    pub blast: f64,
    pub damage: f64,
    /// Ticks from the step that sets it off to the blast. Omitted: it blows at once.
    #[layout(optional)]
    pub fuse: Tick,
}

/// How hard a mine's blast pushes: at most `world` for a body, and `actor` in all for an actor.
pub struct MinePush {
    pub world: f64,
    pub actor: f64,
}

#[derive(Clone, Copy, Layout)]
pub struct TurretTuning {
    pub range: f64,
    pub cooldown: Tick,
    pub speed: f64,
    pub damage: f64,
    pub life: Tick,
    #[layout(optional)]
    pub lead: bool,
    /// Time for a full stroke in either direction. Zero is the instant mount.
    #[layout(optional)]
    pub deploy_ticks: Tick,
    #[layout(optional)]
    pub hold_ticks: Tick,
}

#[derive(Clone, Copy, Layout)]
#[layout(check = FlameTuning::refused)]
pub struct FlameTuning {
    pub cycle: Tick,
    pub warn_at: Tick,
    pub fire_at: Tick,
    pub interval: Tick,
    pub range: f64,
    pub cone: f64,
    pub damage: f64,
    /// Warning ticks after acquisition. Zero keeps the map-offset cycle.
    /// Both modes share the reserved rest (warn_at) and burn (cycle - fire_at).
    #[layout(optional)]
    pub trigger_delay: Tick,
}

#[derive(Clone, Copy, Layout)]
pub struct SpiderTuning {
    pub leash: f64,
    pub acquire: f64,
    pub step: f64,
    pub grapple: f64,
    pub cooldown: Tick,
    pub stun: Tick,
    pub damage: f64,
}

/// The share of each fire source's damage dealt as burn (17.8 "Burn answers", #1558): 0 deals none, 1 deals it all.
/// Content without burn leaves both at 0, so its hits are wholly direct, as before.
#[derive(Clone, Copy, Debug, Default, Layout, PartialEq)]
#[layout(check = BurnShares::refused)]
pub struct BurnShares {
    pub flame: f64,
    pub wall: f64,
}

impl BurnShares {
    /// What a setup may not state.
    fn refused(&self) -> Option<&'static str> {
        (![self.flame, self.wall]
            .iter()
            .all(|share| (0.0..=1.0).contains(share)))
        .then_some("burn share outside 0..1")
    }
}

impl BurnShares {
    /// A hit of `damage` with `share` of it as burn: the direct part and the burn part, tagged.
    fn split(damage: f64, share: f64) -> [(DamageKind, f64); 2] {
        let burn = damage * share;
        [
            (DamageKind::Direct, damage - burn),
            (DamageKind::Burn, burn),
        ]
    }
}

pub struct HazardRules {
    pub mine: MineTuning,
    pub mine_push: MinePush,
    pub turret: TurretTuning,
    pub flame: FlameTuning,
    pub spider: SpiderTuning,
    pub burn: BurnShares,
}

impl Default for HazardRules {
    fn default() -> Self {
        Self {
            mine: MineTuning {
                trigger: 65.0,
                blast: 120.0,
                damage: 45.0,
                fuse: 0,
            },
            mine_push: MinePush {
                world: 300.0,
                actor: 600.0,
            },
            turret: TurretTuning {
                range: 650.0,
                cooldown: 35,
                speed: 24.0,
                damage: 12.0,
                life: 30,
                lead: false,
                deploy_ticks: 0,
                hold_ticks: 0,
            },
            flame: FlameTuning {
                cycle: 160,
                warn_at: 80,
                fire_at: 120,
                interval: 5,
                range: 240.0,
                cone: 0.8,
                damage: 6.0,
                trigger_delay: 0,
            },
            spider: SpiderTuning {
                leash: 360.0,
                acquire: 240.0,
                step: 5.0,
                grapple: 150.0,
                cooldown: 50,
                stun: 30,
                damage: 10.0,
            },
            burn: BurnShares::default(),
        }
    }
}

impl HazardRules {
    pub(super) fn wall_hit(&self) -> [(DamageKind, f64); 2] {
        BurnShares::split(WALL_DAMAGE, self.burn.wall)
    }

    pub(super) fn resolve_into<C, P>(
        &self,
        view: &ResolveView<'_>,
        barrel_rules: Option<ExplosiveBarrelRules>,
        effects: &mut Effects<C, P>,
    ) {
        let start = view.start;
        let wall_due = start.tick.is_multiple_of(WALL_INTERVAL);
        let area_due = start.tick.is_multiple_of(AREA_INTERVAL);
        if !wall_due && !area_due && start.state.traps.is_empty() {
            return;
        }
        let mut actors: Vec<_> = start
            .state
            .actors
            .iter()
            .filter(|(_, actor)| actor.presence == Presence::Active)
            .filter_map(|(&id, _)| Some((id, view.solved.position(BodyId::Actor(id))?)))
            .collect();
        for &(id, position) in &actors {
            if wall_due && start.state.hazard_x.is_some_and(|wall| position[0] < wall) {
                hit(effects, Entity::Match, id, &self.wall_hit());
            }
            if area_due
                && start.state.actors[&id].hunter.is_none()
                && start.hazard_map.touches_area(position)
            {
                hit(
                    effects,
                    Entity::Match,
                    id,
                    &[(DamageKind::Direct, AREA_DAMAGE)],
                );
            }
        }

        // The shrinking arena still pressures both teams. Traps only see contestants
        // in the draft game. A blast already triggered by someone else remains physical.
        actors.retain(|&(id, _)| start.state.actors[&id].hunter.is_none());
        let targets = Targets {
            start,
            solved: view.solved,
            sight: view.current(),
            actors: &actors,
        };
        for (&id, &previous) in &start.state.traps {
            let mut trap = previous;
            trap.kind = match previous.kind {
                TrapKind::Mine { spent: true, .. } => continue,
                TrapKind::Mine { warning, .. } => {
                    // Without a fuse it can't be lit, and its deadline stays as the map authored it.
                    let fused = self.mine.fuse > 0;
                    let burning = fused && warning;
                    let lit = burning || self.mine.triggered(&targets, trap.position);
                    if fused && lit && !burning {
                        trap.ready_at = start.tick.saturating_add(self.mine.fuse);
                    }
                    let spent = lit && (!fused || start.tick >= trap.ready_at);
                    if spent {
                        self.mine.explode(
                            &self.mine_push,
                            &targets,
                            id,
                            trap.position,
                            barrel_rules,
                            effects,
                        );
                    }
                    TrapKind::Mine {
                        spent,
                        warning: lit && !spent,
                    }
                }
                TrapKind::Turret { .. } => self.turret.resolve(&targets, id, &mut trap, effects),
                TrapKind::Flame { offset, .. } => {
                    self.flame
                        .resolve(&targets, id, &mut trap, offset, self.burn.flame, effects)
                }
                TrapKind::Spider { .. } => self.spider.resolve(&targets, id, &mut trap, effects),
            };
            if trap != previous {
                effects.lifecycle.push(Lifecycle::UpdateTrap { id, trap });
            }
        }
    }
}

struct Targets<'a, 'b> {
    start: View<'a>,
    solved: AfterSolve<'a>,
    sight: Rewound<'a>,
    actors: &'b [(ActorId, Point)],
}

impl Targets<'_, '_> {
    fn nearest(
        &self,
        trap: TrapId,
        origin: Point,
        eligible: impl Fn(ActorId, Point, f64) -> bool,
    ) -> Option<(ActorId, Point)> {
        self.closest_contact(trap, origin, |id, at, range| {
            eligible(id, at, range) && self.sight.line_clear(origin, at)
        })
    }

    fn closest_contact(
        &self,
        trap: TrapId,
        origin: Point,
        eligible: impl Fn(ActorId, Point, f64) -> bool,
    ) -> Option<(ActorId, Point)> {
        let contest = TARGET_CONTEST ^ u64::from(trap.0);
        let rank = |id| {
            (
                contest_score(self.start.seed, self.start.tick, contest, actor_word(id)),
                id,
            )
        };
        self.actors
            .iter()
            .filter_map(|&(id, at)| {
                let range = distance(origin, at);
                eligible(id, at, range).then_some((id, at, range))
            })
            .min_by(|&(a, _, da), &(b, _, db)| {
                da.total_cmp(&db).then_with(|| rank(a).cmp(&rank(b)))
            })
            .map(|(id, at, _)| (id, at))
    }
}

impl MineTuning {
    /// Whether a step sets it off. Nothing puts a lit mine out, and its blast takes whoever is near when the fuse ends.
    fn triggered(&self, targets: &Targets<'_, '_>, origin: Point) -> bool {
        targets.actors.iter().any(|&(actor, at)| {
            distance(origin, at) < targets.start.reaches().from_point(self.trigger, actor.kind)
                && targets
                    .solved
                    .distance_travelled(BodyId::Actor(actor))
                    .is_some_and(|length| length > MINE_MOVEMENT)
                && targets.sight.line_clear(origin, at)
        })
    }

    fn explode<C, P>(
        &self,
        push: &MinePush,
        targets: &Targets<'_, '_>,
        id: TrapId,
        origin: Point,
        barrel_rules: Option<ExplosiveBarrelRules>,
        effects: &mut Effects<C, P>,
    ) {
        effects.facts.push(Fact::MineExploded { trap: id });
        resolve_blast(
            targets.start.state,
            &targets.solved,
            &targets.sight,
            effects,
            Blast {
                origin,
                radius: self.blast,
                inclusive: false,
                impulse: push.world,
                actor_impulse_limit: push.actor,
            },
            |effects, actor, _falloff| {
                hit(
                    effects,
                    Entity::Trap(id),
                    actor,
                    &[(DamageKind::Direct, self.damage)],
                );
            },
            |effects, prop| {
                if let Some(rules) = barrel_rules
                    && targets.start.state.barrels.contains_key(&prop)
                {
                    effects.lifecycle.push(Lifecycle::IgniteBarrel {
                        prop,
                        fuse: rules.chain_fuse_ticks,
                        igniter: Some(Entity::Trap(id)),
                    });
                }
            },
        );
    }
}

impl TurretTuning {
    fn resolve<C, P>(
        &self,
        targets: &Targets<'_, '_>,
        id: TrapId,
        trap: &mut Trap,
        effects: &mut Effects<C, P>,
    ) -> TrapKind {
        let target = targets.nearest(id, trap.position, |target, _, range| {
            range < targets.start.reaches().from_point(self.range, target.kind)
        });
        let tick = targets.start.tick;
        let mount = self.mount(trap.kind, tick, target.is_some());
        let (TrapKind::Turret { aiming: true, .. }, Some((actor, at))) = (mount, target) else {
            return mount;
        };
        let aim = if self.lead {
            targets
                .solved
                .velocity(BodyId::Actor(actor))
                .and_then(|velocity| self.intercept(trap.position, at, velocity))
                .filter(|&predicted| targets.sight.line_clear(trap.position, predicted))
                .unwrap_or(at)
        } else {
            at
        };
        trap.heading = heading(trap.position, aim);
        if tick >= trap.ready_at {
            trap.ready_at = tick.saturating_add(self.cooldown);
            let active_from = tick.saturating_add(1);
            let source = Entity::Trap(id);
            effects.new_projectiles.insert(
                SpawnKey { source, ordinal: 0 },
                Projectile {
                    source,
                    position: trap.position,
                    velocity: step(trap.heading, self.speed),
                    damage: self.damage,
                    bleed: 0.0,
                    active_from,
                    expires_at: active_from.saturating_add(self.life.saturating_sub(1)),
                    tool: None,
                },
            );
        }
        mount
    }

    /// Reversing the stroke takes exactly as long as the barrel has been descending.
    /// Shot recovery runs independently of the mount, including while stowed.
    fn mount(&self, previous: TrapKind, tick: Tick, seen: bool) -> TrapKind {
        let TrapKind::Turret {
            mut deployed_at,
            mut retract_at,
            ..
        } = previous
        else {
            unreachable!()
        };
        if self.deploy_ticks > 0 {
            if seen {
                if deployed_at == 0 {
                    deployed_at = tick.saturating_add(self.deploy_ticks);
                } else if retract_at != 0 && tick > retract_at {
                    let lowered = (tick - retract_at).min(self.deploy_ticks);
                    deployed_at = tick.saturating_add(lowered);
                }
                retract_at = 0;
            } else if deployed_at != 0 {
                if retract_at == 0 {
                    retract_at = tick.saturating_add(self.hold_ticks).max(deployed_at);
                }
                if tick >= retract_at.saturating_add(self.deploy_ticks) {
                    deployed_at = 0;
                    retract_at = 0;
                }
            }
        }
        TrapKind::Turret {
            aiming: seen && tick >= deployed_at,
            deployed_at,
            retract_at,
        }
    }

    // Solve |target + velocity * t - origin| = speed * t in full game ticks.
    fn intercept(&self, origin: Point, target: Point, velocity: Point) -> Option<Point> {
        let [vx, vy] = velocity.map(|v| v * crate::physics::DT * crate::physics::SUBSTEPS as f64);
        let [x, y] = [target[0] - origin[0], target[1] - origin[1]];
        let a = vx * vx + vy * vy - self.speed * self.speed;
        let b = 2.0 * (x * vx + y * vy);
        let c = x * x + y * y;
        if !a.is_finite() || !b.is_finite() || !c.is_finite() || self.speed <= 0.0 {
            return None;
        }
        let time = if a.abs() < 1e-12 {
            if b == 0.0 {
                return None;
            }
            -c / b
        } else {
            let discriminant = b * b - 4.0 * a * c;
            if discriminant < 0.0 {
                return None;
            }
            let root = discriminant.sqrt();
            [(-b - root) / (2.0 * a), (-b + root) / (2.0 * a)]
                .into_iter()
                .filter(|t| *t > 0.0 && t.is_finite())
                .min_by(f64::total_cmp)?
        };
        (time > 0.0 && time <= f64::from(self.life))
            .then_some([target[0] + vx * time, target[1] + vy * time])
    }
}

impl FlameTuning {
    fn refused(&self) -> Option<&'static str> {
        (self.cycle == 0
            || self.interval == 0
            || self.range <= 0.0
            || !(-1.0..1.0).contains(&self.cone)
            || self.trigger_delay > 0 && self.cycle <= self.fire_at)
            .then_some("invalid flame timing or field")
    }

    fn resolve<C, P>(
        &self,
        targets: &Targets<'_, '_>,
        id: TrapId,
        trap: &mut Trap,
        offset: Tick,
        burn: f64,
        effects: &mut Effects<C, P>,
    ) -> TrapKind {
        let tick = targets.start.tick;
        let (warning, firing, pulse) = if self.trigger_delay > 0 {
            let duration = self.cycle - self.fire_at;
            let (was_warning, was_firing) = match trap.kind {
                TrapKind::Flame {
                    warning, firing, ..
                } => (warning, firing),
                _ => unreachable!(),
            };
            if was_warning && tick >= trap.ready_at {
                trap.ready_at = tick.saturating_add(duration);
                (false, true, true)
            } else if was_firing && tick >= trap.ready_at {
                trap.ready_at = tick.saturating_add(self.warn_at);
                (false, false, false)
            } else if was_warning {
                (true, false, false)
            } else if was_firing {
                let fire_start = trap.ready_at.saturating_sub(duration);
                (
                    false,
                    true,
                    tick.saturating_sub(fire_start)
                        .is_multiple_of(self.interval),
                )
            } else if tick >= trap.ready_at
                && targets
                    .actors
                    .iter()
                    .any(|&(actor, at)| self.contains(targets, trap, actor, at))
            {
                trap.ready_at = tick.saturating_add(self.trigger_delay);
                (true, false, false)
            } else {
                (false, false, false)
            }
        } else {
            let phase = (u64::from(tick) + u64::from(offset)) % u64::from(self.cycle);
            let firing = phase >= u64::from(self.fire_at);
            (
                phase >= u64::from(self.warn_at) && !firing,
                firing,
                tick.is_multiple_of(self.interval),
            )
        };
        if firing && pulse {
            for &(actor, at) in targets.actors {
                if self.contains(targets, trap, actor, at) {
                    let parts = BurnShares::split(self.damage, burn);
                    hit(effects, Entity::Trap(id), actor, &parts);
                }
            }
        }
        TrapKind::Flame {
            offset,
            warning,
            firing,
        }
    }

    fn contains(&self, targets: &Targets<'_, '_>, trap: &Trap, actor: ActorId, at: Point) -> bool {
        distance(trap.position, at) < targets.start.reaches().from_point(self.range, actor.kind)
            && cos(heading(trap.position, at) - trap.heading) > self.cone
            && targets.sight.line_clear(trap.position, at)
    }
}

impl SpiderTuning {
    fn resolve<C, P>(
        &self,
        targets: &Targets<'_, '_>,
        id: TrapId,
        trap: &mut Trap,
        effects: &mut Effects<C, P>,
    ) -> TrapKind {
        let TrapKind::Spider {
            home,
            target,
            emerge_at,
        } = trap.kind
        else {
            unreachable!()
        };
        let tick = targets.start.tick;
        let web = targets.start.hazard_map.webs.get(&id);
        let retained = target
            .filter(|&actor| {
                targets.start.state.active(actor)
                    && targets.start.state.actors[&actor].hunter.is_none()
            })
            .and_then(|actor| Some((actor, targets.solved.position(BodyId::Actor(actor))?)))
            .filter(|&(_, at)| distance(home, at) < self.leash);
        let target = retained.or_else(|| {
            if let Some(web) = web {
                // A runner can round a corner on the last substep. The silk felt
                // the crossing, but the grapple still needs a clear line below.
                return targets.closest_contact(id, home, |actor, _, range| {
                    actor.kind == ActorKind::Contestant
                        && range < self.leash
                        && targets
                            .solved
                            .path(BodyId::Actor(actor))
                            .is_some_and(|path| path.windows(2).any(|p| web.touches(p[0], p[1])))
                });
            }
            targets.nearest(id, trap.position, |target, at, _| {
                distance(home, at)
                    < targets
                        .start
                        .reaches()
                        .from_point(self.acquire, target.kind)
            })
        });
        if let Some(web) = web
            && let Some((actor, at)) = target
            && (tick < emerge_at
                || (retained.is_none() && distance(home, trap.position) <= SPIDER_REACHED))
        {
            trap.heading = heading(home, at);
            trap.position = home;
            return TrapKind::Spider {
                home,
                target: Some(actor),
                emerge_at: if tick < emerge_at {
                    emerge_at
                } else {
                    tick.saturating_add(web.crawl_ticks)
                },
            };
        }
        let destination = target.map_or(home, |(_, at)| at);
        trap.heading = heading(trap.position, destination);
        if distance(trap.position, destination) > SPIDER_REACHED {
            let [dx, dy] = step(trap.heading, self.step);
            let next = [trap.position[0] + dx, trap.position[1] + dy];
            if distance(home, next) <= self.leash && spider_fits(targets, next) {
                trap.position = next;
            }
        }
        if let Some((actor, at)) = target
            && tick >= trap.ready_at
            && distance(trap.position, at)
                < targets.start.reaches().from_point(self.grapple, actor.kind)
            && targets.sight.line_clear(trap.position, at)
        {
            trap.ready_at = tick.saturating_add(self.cooldown);
            hit(
                effects,
                Entity::Trap(id),
                actor,
                &[(DamageKind::Direct, self.damage)],
            );
            extend(effects, actor, Status::Stun, tick, self.stun);
            effects.facts.push(Fact::SpiderGrappled {
                trap: id,
                target: actor,
                at: at.into(),
            });
        }
        TrapKind::Spider {
            home,
            target: target.map(|(actor, _)| actor),
            emerge_at: 0,
        }
    }
}

fn spider_fits(targets: &Targets<'_, '_>, at: Point) -> bool {
    let [x, y] = at;
    let radius = SPIDER_RADIUS;
    targets
        .start
        .bounds
        .is_none_or(|[min_x, min_y, max_x, max_y]| {
            x - radius >= min_x && x + radius <= max_x && y - radius >= min_y && y + radius <= max_y
        })
        && targets.start.clear_with_gates(at, radius)
}

fn distance(from: Point, to: Point) -> f64 {
    hypot(to[0] - from[0], to[1] - from[1])
}

fn heading(from: Point, to: Point) -> f64 {
    atan2(to[1] - from[1], to[0] - from[0])
}

fn step(heading: f64, length: f64) -> Point {
    [cos(heading) * length, sin(heading) * length]
}
