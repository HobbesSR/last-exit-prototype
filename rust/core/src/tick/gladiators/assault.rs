//! Post-solve attack shapes. A cone can catch several runners. A pellet, rivet or
//! punch takes the nearest exposed body in its own line. No ground fire persists.
use super::super::combat::{MELEE_CONTEST, hit, opponents};
use super::*;
use crate::math::{atan2, cos, hypot, sin};

#[derive(Clone, Copy, Debug)]
pub enum Attack {
    Flame,
    Aura,
    Rivet,
    Spray,
    Shatter,
    Wave,
    Breach,
    Punch { charge: f64, lunge: bool },
}

#[derive(Clone, Copy)]
struct ContactPoint {
    body: BodyId,
    at: Point,
    range: f64,
    current_range: f64,
    angle: f64,
    radius: f64,
}

impl ContactPoint {
    fn on_ray(self, aim: f64) -> bool {
        let offset = aim - self.angle;
        cos(offset) > 0.0 && (sin(offset) * self.range).abs() <= self.radius
    }
}

type Outcome = Effects<InteractionClaim, DropRequest>;

struct Strike<'a> {
    caster: ActorId,
    h: &'a Hunter,
    view: &'a ResolveView<'a>,
    config: &'a GladiatorTuning,
    damage: f64,
    damage_cap: f64,
    aim: f64,
    power: f64,
    barrels: Option<ExplosiveBarrelRules>,
    targets: Vec<ContactPoint>,
}

impl Roster {
    pub(crate) fn attack(
        &self,
        view: &ResolveView<'_>,
        effects: &mut Outcome,
        caster: ActorId,
        attack: Attack,
        barrels: Option<ExplosiveBarrelRules>,
    ) {
        let actor = &view.start.state.actors[&caster];
        let (Some(h), Some(kit)) = (&actor.hunter, actor.kit) else {
            return;
        };
        let Some(mut origin) = view.solved.position(BodyId::Actor(caster)) else {
            return;
        };
        let rules = self.rules(kit).expect("validated hunter");
        let profile = self.profile(kit);
        let wave = matches!(attack, Attack::Wave);
        let mut aim = actor.aim;
        let mut range = profile.range;
        if wave {
            origin = [h.wave_x, h.wave_y];
            aim = h.wave_aim;
            range = self.tuning.ice.wave_range * f64::from(view.start.tick - h.ultimate_at + 1)
                / f64::from(profile.ultimate_ticks);
        } else if matches!(attack, Attack::Aura) {
            range = h.reach;
        } else if matches!(attack, Attack::Flame) {
            range = range.max(h.halo);
        } else if matches!(attack, Attack::Shatter) {
            range = h.reach;
        }
        let sight = if wave {
            view.current()
        } else {
            view.rewound(caster)
        };
        let mut targets = Vec::new();
        let mut check = |body, at: Point, radius| {
            let dx = at[0] - origin[0];
            let dy = at[1] - origin[1];
            let distance = hypot(dx, dy);
            if distance > range + radius {
                return;
            }
            let angle = atan2(dy, dx);
            let facing = cos(angle - aim);
            let eligible = match attack {
                Attack::Aura => distance <= range,
                Attack::Wave => {
                    let step = self.tuning.ice.wave_range / f64::from(profile.ultimate_ticks);
                    facing >= self.tuning.ice.wave_cos && distance >= range - step - radius
                }
                Attack::Breach => facing > 0.0,
                Attack::Spray => facing >= profile.arc_cos && distance <= range,
                Attack::Rivet | Attack::Shatter => {
                    let across = (sin(angle - aim) * distance).abs();
                    if let (Attack::Shatter, Some(spike)) = (attack, self.tuning.ice.freeze) {
                        facing > 0.0 && across <= radius + spike.spike_radius
                    } else {
                        facing >= profile.arc_cos || (facing > 0.0 && across <= radius)
                    }
                }
                Attack::Flame => {
                    (facing >= profile.arc_cos && distance <= profile.range) || distance <= h.halo
                }
                Attack::Punch { .. } => facing >= profile.arc_cos && distance <= range,
            };
            if !eligible {
                return;
            }
            // A glove needs hand clearance. Streams and shots follow flame-trap sight.
            if matches!(attack, Attack::Punch { .. }) {
                if !sight.reach_clear(origin, at) || view.solved.prop_blocks(origin, at, body) {
                    return;
                }
            } else if !sight.line_clear(origin, at) {
                return;
            }
            let Some(current) = view.solved.position(body) else {
                return;
            };
            targets.push(ContactPoint {
                body,
                at,
                range: distance,
                current_range: hypot(current[0] - origin[0], current[1] - origin[1]),
                angle,
                radius,
            });
        };
        for target in opponents(view, caster) {
            if let Some(at) = sight.position(target) {
                check(
                    BodyId::Actor(target),
                    at,
                    view.start.reaches().sizes.contestant.hurt,
                );
            }
        }
        if let Some(barrel) = barrels
            && !wave
        {
            for &prop in view.start.state.barrels.keys() {
                let body = BodyId::Prop(prop);
                if let Some(at) = view.solved.position(body) {
                    check(body, at, barrel.radius);
                }
            }
        }
        // Eligibility uses the caster's view. Contention uses the solved poses and A6 tie-break.
        let contest = MELEE_CONTEST ^ actor_word(caster);
        let rank = |point: &ContactPoint| {
            let score = match point.body {
                BodyId::Actor(id) => {
                    contest_score(view.start.seed, view.start.tick, contest, actor_word(id))
                }
                _ => u64::MAX,
            };
            (score, point.body)
        };
        targets.sort_unstable_by(|a, b| {
            a.current_range
                .total_cmp(&b.current_range)
                .then_with(|| rank(a).cmp(&rank(b)))
        });
        let strike = Strike {
            caster,
            h,
            view,
            config: &self.tuning,
            damage: rules.damage,
            damage_cap: if kit == Kit::Brawler {
                self.tuning.punch.maximum_damage.unwrap_or(f64::INFINITY)
            } else {
                f64::INFINITY
            },
            aim,
            targets,
            power: h.power(&self.tuning),
            barrels,
        };
        strike.resolve(effects, attack);
    }
}

impl Strike<'_> {
    fn resolve(&self, effects: &mut Outcome, attack: Attack) {
        match attack {
            Attack::Flame | Attack::Aura => {
                let damage = if matches!(attack, Attack::Aura) {
                    self.config.jet.aura_damage
                } else {
                    self.damage
                };
                for target in &self.targets {
                    self.damage(effects, target.body, DamageKind::Burn, damage);
                }
            }
            Attack::Breach => {
                let mut pellets = BTreeMap::<BodyId, f64>::new();
                let pierce = self.h.rank(card::THROUGH_SHOT) > 0.0;
                for slot in -2..=2 {
                    let aim = self.aim + f64::from(slot) * self.h.spread;
                    let mut line = self.targets.iter().filter(|p| p.on_ray(aim));
                    if let Some(first) = line.next() {
                        *pellets.entry(first.body).or_default() += 1.0;
                        if pierce
                            && matches!(first.body, BodyId::Actor(_))
                            && let Some(next) = line.next()
                        {
                            *pellets.entry(next.body).or_default() += 0.5;
                        }
                    }
                }
                for (body, count) in pellets {
                    self.damage(effects, body, DamageKind::Direct, self.damage * count);
                }
            }
            Attack::Wave => {
                for target in &self.targets {
                    let BodyId::Actor(id) = target.body else {
                        continue;
                    };
                    if self.h.wave_hits.contains(&id) {
                        continue;
                    }
                    self.chill(effects, id, Frost::FULL);
                    effects.kits.push(KitEffect::WaveHit {
                        caster: self.caster,
                        target: id,
                    });
                }
            }
            Attack::Punch { charge, lunge } => {
                let limit = if self.h.attack_kind == 4 { 2 } else { 1 };
                for point in self.targets.iter().take(limit) {
                    let BodyId::Actor(target) = point.body else {
                        self.damage(effects, point.body, DamageKind::Direct, self.damage);
                        break;
                    };
                    let force = self.config.punch.force
                        * (0.18 + 0.82 * charge)
                        * (1.0 + 0.2 * self.h.rank(card::TRANSFER_PLATE));
                    effects
                        .impulses
                        .push((point.body, [force * cos(self.aim), force * sin(self.aim)]));
                    effects.kits.push(KitEffect::Punch {
                        caster: self.caster,
                        target,
                        charge,
                        force,
                    });
                    let bonus =
                        self.config.punch.charge_bonus * charge + if lunge { 10.0 } else { 0.0 };
                    self.damage(effects, point.body, DamageKind::Direct, self.damage + bonus);
                }
            }
            Attack::Spray => {
                for point in &self.targets {
                    if let BodyId::Actor(target) = point.body {
                        self.frost_hit(effects, target, point, self.h.reach * 0.7);
                    }
                    self.damage(effects, point.body, DamageKind::Direct, self.damage);
                }
            }
            Attack::Rivet | Attack::Shatter => {
                let Some(first) = self.targets.first() else {
                    return;
                };
                let BodyId::Actor(target) = first.body else {
                    self.damage(effects, first.body, DamageKind::Direct, self.damage);
                    return;
                };
                let damage = match attack {
                    Attack::Rivet => {
                        self.frost_hit(effects, target, first, 260.0);
                        self.damage
                    }
                    Attack::Shatter => self.shatter(effects, target, first.at),
                    _ => unreachable!(),
                };
                self.damage(effects, first.body, DamageKind::Direct, damage);
            }
        }
    }

    fn damage(&self, effects: &mut Outcome, body: BodyId, kind: DamageKind, base: f64) {
        match body {
            BodyId::Actor(target) => {
                let damage = (self.power * base).min(self.damage_cap);
                hit(
                    effects,
                    Entity::Actor(self.caster),
                    target,
                    &[(kind, damage)],
                );
                let drain = self.h.rank(card::BLOOD_PUMP);
                if drain > 0.0 {
                    let health = self.view.start.state.actors[&target].vitals.health.current;
                    let heal = damage.min(health) * (0.10 * drain).min(0.5);
                    effects.vitals.push((self.caster, VitalEffect::Heal(heal)));
                }
            }
            BodyId::Prop(prop) => {
                if let Some(rules) = self.barrels {
                    effects.lifecycle.push(Lifecycle::IgniteBarrel {
                        prop,
                        fuse: rules.fuse_ticks,
                        igniter: Some(Entity::Actor(self.caster)),
                    });
                }
            }
            _ => unreachable!(),
        }
    }

    fn frost_hit(
        &self,
        effects: &mut Outcome,
        target: ActorId,
        point: &ContactPoint,
        long_range: f64,
    ) {
        let marks = self.view.start.state.actors[&target].marks_from(self.caster);
        let long =
            point.range >= long_range && self.h.rank(card::INSULATED_TIPS) > 0.0 && marks == 0;
        self.chill(effects, target, if long { 2 } else { 1 });
        if self.h.rank(card::SNOWBALL) > 0.0 && marks >= 2 {
            self.snowball(effects, target, point.at);
        }
    }

    fn chill(&self, effects: &mut Outcome, target: ActorId, marks: u8) {
        let duration = self
            .config
            .ice
            .duration
            .saturating_add((12.0 * self.h.rank(card::INSULATED_TIPS)) as Tick);
        effects.kits.push(KitEffect::Chill {
            target,
            caster: self.caster,
            marks,
            expires_at: self.view.start.tick.saturating_add(duration),
            freeze_ticks: self.config.ice.freeze.map_or(0, |ice| ice.ticks),
        });
    }

    fn snowball(&self, effects: &mut Outcome, target: ActorId, at: Point) {
        let sight = self.view.rewound(self.caster);
        for other in opponents(self.view, self.caster).filter(|&id| id != target) {
            if let Some(to) = sight.position(other)
                && hypot(to[0] - at[0], to[1] - at[1]) < 130.0
                && sight.line_clear(at, to)
            {
                self.chill(effects, other, 1);
                self.damage(
                    effects,
                    BodyId::Actor(other),
                    DamageKind::Direct,
                    self.damage * 0.5,
                );
            }
        }
    }

    fn shatter(&self, effects: &mut Outcome, target: ActorId, at: Point) -> f64 {
        let runner = &self.view.start.state.actors[&target];
        let marks = runner.marks_from(self.caster);
        effects.kits.push(KitEffect::Shatter {
            caster: self.caster,
            target,
            marks,
        });
        if self.h.rank(card::PACKING_SNOW) > 0.0 && marks > 0 {
            effects
                .vitals
                .push((self.caster, VitalEffect::Shield(6.0 * f64::from(marks))));
        }
        let split = self.h.rank(card::SPLIT_SEAM);
        if marks == Frost::FULL && split > 0.0 {
            let sight = self.view.rewound(self.caster);
            for other in opponents(self.view, self.caster).filter(|&id| id != target) {
                let Some(point) = sight.position(other) else {
                    continue;
                };
                let (dx, dy) = (point[0] - at[0], point[1] - at[1]);
                if hypot(dx, dy) < 170.0
                    && cos(atan2(dy, dx) - self.aim) > 0.62
                    && sight.line_clear(at, point)
                {
                    self.damage(
                        effects,
                        BodyId::Actor(other),
                        DamageKind::Direct,
                        self.damage,
                    );
                }
            }
        }
        let ice = self.config.ice;
        if marks == Frost::FULL && ice.freeze.is_some() {
            let body = BodyId::Actor(target);
            effects.facts.push(Fact::Shattered {
                actor: self.caster,
                at: self
                    .view
                    .solved
                    .position(body)
                    .expect("exposed target")
                    .into(),
            });
            // Keep credit, absorption, death drops and assists on the usual hit path.
            return runner.vitals.lethal_direct();
        }
        let base = ice.freeze.map_or(self.damage, |f| f.spike_damage);
        base + f64::from(marks) * ice.shatter * (1.0 + 0.10 * split)
    }
}
