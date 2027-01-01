//! Short, visible trap avoidance. Keep the route and rejoin it as soon as the lane is safe.
use super::*;
use crate::physics::{DT, SUBSTEPS};
use crate::tick::projectile::PROJECTILE_RADIUS;

const LOOKAHEAD: f64 = 96.0;
const SHOT_TICKS: f64 = 8.0;

struct Field {
    at: Point,
    radius: f64,
    cone: Option<(Point, f64)>,
    urgent: bool,
}

impl Field {
    /// Signed clearance to the nearest edge of a disc or flame cone.
    fn depth(&self, pos: Point) -> f64 {
        let radial = self.radius - distance(self.at, pos);
        let Some(([x, y], cosine)) = self.cone else {
            return radial;
        };
        let (dx, dy) = (pos[0] - self.at[0], pos[1] - self.at[1]);
        let forward = dx * x + dy * y;
        let side = (dx * y - dy * x).abs();
        radial.min(forward * (1.0 - cosine * cosine).sqrt() - side * cosine)
    }
}

#[derive(Default)]
pub(super) struct Dangers {
    fields: Vec<Field>,
    shots: Vec<Projectile>,
    areas: Vec<[f64; 4]>,
}

impl Dangers {
    pub(super) fn observe(ctx: &Context<'_>, id: ActorId, pos: Point) -> Self {
        let mut seen = Self::default();
        if !ctx.settings.avoidance || id.kind != ActorKind::Contestant {
            return seen;
        }
        let rules = &ctx.rules.hazards;
        let reach = |r| ctx.view.reaches().from_point(r, id.kind);
        for (&key, trap) in &ctx.view.state.traps {
            let at = trap.position;
            let mut cone = None;
            let (radius, urgent) = match trap.kind {
                TrapKind::Mine {
                    spent: false,
                    warning,
                } => (
                    if warning {
                        rules.mine.blast
                    } else {
                        reach(rules.mine.trigger)
                    },
                    warning,
                ),
                TrapKind::Flame {
                    warning, firing, ..
                } if warning || firing => {
                    cone = Some(([cos(trap.heading), sin(trap.heading)], rules.flame.cone));
                    (reach(rules.flame.range), true)
                }
                // Give the gun room to miss. At point blank range there is no time to dodge.
                TrapKind::Turret {
                    deployed_at,
                    aiming,
                    ..
                } if aiming || deployed_at != 0 => {
                    (rules.turret.range.min(rules.turret.speed * 6.0), false)
                }
                TrapKind::Spider {
                    home,
                    target,
                    emerge_at: 0,
                } if !ctx.view.hazard_map.webs.contains_key(&key)
                    || target.is_some()
                    || distance(at, home) > 20.0 =>
                {
                    (reach(rules.spider.grapple), false)
                }
                _ => continue,
            };
            if distance(pos, at) < radius + LOOKAHEAD + 12.0 && ctx.visible_point(pos, at) {
                seen.fields.push(Field {
                    at,
                    radius,
                    cone,
                    urgent,
                });
            }
        }
        for shot in ctx.view.state.projectiles.values() {
            if matches!(shot.source, Entity::Trap(_))
                && distance(pos, shot.position) <= rules.turret.speed * SHOT_TICKS + LOOKAHEAD
                && ctx.visible_point(pos, shot.position)
            {
                seen.shots.push(*shot);
            }
        }
        for &[x, y, w, h] in &ctx.view.hazard_map.areas {
            let near = [pos[0].clamp(x, x + w), pos[1].clamp(y, y + h)];
            if distance(pos, near) < LOOKAHEAD && ctx.visible_point(pos, near) {
                seen.areas.push([x, y, w, h]);
            }
        }
        seen
    }

    // Compare the moving shot with the runner's proposed path, not just the
    // barrel direction. A leading shot can cross a lane that looks clear now.
    fn shot_risk(&self, ctx: &Context<'_>, pos: Point, step: Point) -> f64 {
        let safe = ctx.rules.sizes.contestant.hurt + PROJECTILE_RADIUS + 12.0;
        self.shots
            .iter()
            .map(|shot| {
                let ticks =
                    SHOT_TICKS.min(f64::from(shot.expires_at.saturating_sub(ctx.view.tick)));
                let end = [
                    shot.position[0] + (shot.velocity[0] - step[0]) * ticks,
                    shot.position[1] + (shot.velocity[1] - step[1]) * ticks,
                ];
                let gap = distance(pos, closest(pos, shot.position, end));
                (safe - gap).max(0.0) * 24.0
            })
            .sum()
    }

    fn on_area(&self, [x, y]: Point) -> bool {
        self.areas
            .iter()
            .any(|&[a, b, w, h]| x > a && y > b && x < a + w && y < b + h)
    }

    fn in_field(&self, pos: Point) -> bool {
        self.on_area(pos) || self.fields.iter().any(|f| f.urgent && f.depth(pos) > 0.0)
    }

    /// Starting a channel in a shot lane is risky. Once committed, allow a
    /// survivable hit: the channel takes longer than a turret's shot interval.
    pub(super) fn urgent(&self, ctx: &Context<'_>, actor: &Actor, pos: Point) -> bool {
        if self.in_field(pos) {
            return true;
        }
        if self.shot_risk(ctx, pos, [0.0; 2]) == 0.0 {
            return false;
        }
        let Some(channel) = actor.channel else {
            return true;
        };
        let remaining = channel
            .started
            .saturating_add(ctx.rules.interactions.channel_ticks)
            .saturating_sub(ctx.view.tick);
        let gun = ctx.rules.hazards.turret;
        let hits = (remaining / gun.cooldown.max(1)).saturating_add(1);
        let life = objectives::after_bleed(&actor.vitals) + actor.vitals.shield.current;
        life <= f64::from(hits) * gun.damage * self.shots.len() as f64
    }

    fn risk(&self, ctx: &Context<'_>, pos: Point, to: Point, goal: Point) -> f64 {
        let speed = ctx.rules.movement.motor.base_speed[0] * DT * SUBSTEPS as f64;
        let length = distance(pos, to);
        let scale = speed / length.max(speed);
        let step = [(to[0] - pos[0]) * scale, (to[1] - pos[1]) * scale];
        let mut risk = self.shot_risk(ctx, pos, step);
        for d in [24.0, 56.0, LOOKAHEAD] {
            let t = d / length.max(d);
            let ahead = [pos[0] + (to[0] - pos[0]) * t, pos[1] + (to[1] - pos[1]) * t];
            if self.on_area(ahead) {
                risk += 65.0;
            }
            for field in &self.fields {
                // A short-range threat must not permanently seal an objective.
                if !field.urgent && field.depth(goal) > -8.0 {
                    continue;
                }
                let depth = field.depth(ahead) + 8.0;
                if depth > 0.0 {
                    risk += if field.urgent {
                        100.0 + depth
                    } else {
                        45.0 + depth
                    };
                }
            }
        }
        risk
    }

    /// Probe headings in order of increasing deviation. Score progress as well
    /// as exposure so a bot skirts a threat instead of repeatedly backing up.
    pub(super) fn steer(
        &self,
        ctx: &Context<'_>,
        id: ActorId,
        pos: Point,
        goal: Point,
    ) -> Option<Point> {
        if self.fields.is_empty() && self.shots.is_empty() && self.areas.is_empty() {
            return None;
        }
        let direct = self.risk(ctx, pos, goal, goal);
        if direct == 0.0 {
            return None;
        }
        // Leave enough room to brake just beyond a live warning's edge.
        let urgent = self.on_area(pos)
            || self.fields.iter().any(|f| f.urgent && f.depth(pos) > -24.0)
            || self.shot_risk(ctx, pos, [0.0; 2]) > 0.0;
        let remaining = distance(pos, goal);
        // At a tight bend don't overshoot the turn. Only a live threat can
        // force a retreat. With no room to pass an idle mine, keep moving
        // through the choke and use the fuse to clear the blast.
        let probe = if urgent {
            LOOKAHEAD
        } else {
            remaining.min(LOOKAHEAD)
        };
        let angle = atan2(goal[1] - pos[1], goal[0] - pos[0]);
        let radius = ctx.radius(id);
        let mut best = direct + (remaining - probe).max(0.0);
        let mut result = None;
        for turn in [1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7, 8] {
            let a = angle + f64::from(turn) * std::f64::consts::FRAC_PI_8;
            let candidate = [pos[0] + probe * cos(a), pos[1] + probe * sin(a)];
            let gap = distance(candidate, goal);
            if !urgent && gap + 1.0 >= remaining {
                continue;
            }
            let cost = gap + self.risk(ctx, pos, candidate, goal);
            if cost + 0.01 < best
                && candidate[0] > ctx.wall() + 100.0
                && dynamic::known_segment(ctx, id, pos, candidate, radius)
                && ctx.swept_clear(Some(id), pos, candidate, radius)
            {
                best = cost;
                result = Some(candidate);
            }
        }
        result
    }
}
