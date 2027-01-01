//! Intake spends resources and publishes attack intents. Only resolve decides who they hit.
use super::*;

struct Cast<'a> {
    id: ActorId,
    tick: Tick,
    actor: &'a Actor,
    input: Input,
    // Only a real sample can start or release fire. An existing charge still runs on the clock.
    trigger_down: bool,
    origin: Point,
    aim: f64,
    kit: Kit,
    rules: KitRules,
    profile: Profile,
    tuning: &'a GladiatorTuning,
    hunter: Hunter,
}

impl Roster {
    pub(crate) fn prepare(
        &self,
        view: &IntakeView<'_>,
        commands: &[Command],
        writes: &mut Intake,
        intents: &mut Vec<CombatIntent>,
    ) {
        let tick = view.start.tick;
        for (&id, actor) in &view.start.state.actors {
            let body = BodyId::Actor(id);
            let Some(origin) = view
                .bodies
                .position(body)
                .filter(|_| actor.presence == Presence::Active)
            else {
                continue;
            };
            if let Some(motor) = writes.motors.get_mut(&body) {
                if let Some(frost) = actor.strongest_frost() {
                    motion::slow(
                        motor,
                        frost.marks,
                        self.tuning.ice.slow_per_mark,
                        frost.frozen,
                    );
                }
                motion::launch(motor, tick, actor.launched_by.map(|by| by.expires_at));
            }
            let (Some(hunter), Some(kit)) = (&actor.hunter, actor.kit) else {
                continue;
            };
            let command = commands.iter().find(|c| c.actor == id);
            let input = command.map_or_else(Input::default, |c| c.input);
            let mut cast = Cast {
                id,
                tick,
                actor,
                input,
                trigger_down: command
                    .filter(|c| c.tick == tick)
                    .map_or(hunter.trigger_down, |c| c.input.attack),
                origin,
                kit,
                rules: self.rules(kit).expect("validated hunter"),
                profile: self.profile(kit),
                tuning: &self.tuning,
                hunter: hunter.clone(),
                aim: input.aim.unwrap_or(actor.aim),
            };
            cast.start(writes);
            if let Some(motor) = writes.motors.get_mut(&body) {
                let mut drive = Pursuit::of(self, kit, &cast.hunter);
                let old = drive.boost_aim;
                cast.aim = drive.drive(tick, cast.aim, motor);
                cast.hunter.boost_aim = drive.boost_aim;
                if kit == Kit::Pyromaniac && cast.ultimate() {
                    let wide = cast.hunter.rank(card::WIDE_EXHAUST);
                    let turning = (drive.boost_aim - old).abs() > 0.04;
                    let edge = if turning && wide > 0.0 { 0.2 } else { 0.0 };
                    cast.hunter.reach = self.tuning.jet.aura_radius * (1.0 + 0.12 * wide + edge);
                }
                writes.aim.insert(id, cast.aim);
            }
            cast.fire(writes, intents);
            if let Some(command) = command {
                cast.interact(command.source, intents, writes);
            }
            cast.hunter.trigger_down = cast.trigger_down;
            writes.hunters.insert(id, cast.hunter);
        }
    }
}

impl Cast<'_> {
    fn ultimate(&self) -> bool {
        self.tick < self.hunter.ultimate_until
    }

    fn locked(&self) -> bool {
        (self.kit == Kit::Pyromaniac && self.ultimate()) || self.tick < self.hunter.lunge_until
    }

    fn stunned(&self) -> bool {
        self.actor.incapacitated(self.tick)
    }

    fn start(&mut self, writes: &mut Intake) {
        let tick = self.tick;
        self.hunter.firing = false;
        if !self.ultimate() {
            self.hunter.lunges = 0;
        }
        let input = self.input;
        if input.movement != [0.0; 2]
            || input.attack
            || input.skill
            || input.ultimate
            || input.interact
            || input.transit.is_some()
            || input.draft.is_some()
            || self.stunned()
        {
            self.hunter.stop_recovery();
        }
        if input.ultimate {
            if tick >= self.hunter.ultimate_ready_at && !self.stunned() && !self.locked() {
                self.ignite(writes);
            } else {
                writes.facts.push(Fact::Rejected {
                    actor: self.id,
                    reason: Rejection::SkillCooldown,
                });
            }
        }
        if self.kit == Kit::Hook {
            // Movement already arbitrated a launch, a cancellation or a full constraint pool.
            if input.skill
                && writes
                    .skill_ready_at
                    .get(&self.id)
                    .is_some_and(|&ready| ready > tick)
            {
                self.set_skill(writes);
            }
            self.reload();
        } else if input.skill && !self.locked() {
            let follow = self.kit == Kit::Brawler && tick < self.hunter.follow_until;
            let ready = tick >= self.actor.deadlines.skill_ready_at || follow;
            if ready && !self.stunned() && self.spend_coolant(|tank| tank.spike_cost) {
                if follow {
                    self.hunter.skill_at = tick;
                } else {
                    self.set_skill(writes);
                }
                if matches!(self.kit, Kit::Brawler | Kit::Pyromaniac) {
                    self.hunter.boost_until = Pursuit::boost_end(
                        self.kit,
                        tick,
                        self.profile.skill_ticks,
                        &mut self.hunter.follow_until,
                    );
                    self.hunter.boost_aim = Pursuit::direction(self.kit, input.movement, self.aim);
                    self.hunter.boost_refund = !follow;
                    if self.kit == Kit::Pyromaniac && self.hunter.rank(card::AIR_INTAKE) > 0.0 {
                        self.hunter.heat = (self.hunter.heat - 30.0).max(0.0);
                    }
                }
            } else {
                writes.facts.push(Fact::Rejected {
                    actor: self.id,
                    reason: Rejection::SkillCooldown,
                });
            }
        }
        if self.kit == Kit::Brawler
            && self.hunter.lunges > 0
            && input.attack
            && !self.hunter.trigger_down
            && self.tick >= self.actor.deadlines.weapon_ready_at
            && !self.locked()
            && !self.stunned()
        {
            self.hunter.lunges -= 1;
            self.hunter.boost_until = 0;
            self.hunter.boost_aim = self.aim;
            self.hunter.lunge_until = tick.saturating_add(self.tuning.punch.lunge_ticks);
            self.hunter.charge_at = 0;
            self.mark_attack(3, self.profile.attack_ticks, writes);
        }
    }

    fn ignite(&mut self, writes: &mut Intake) {
        let h = &mut self.hunter;
        h.ultimate_at = self.tick;
        h.ultimate_until = self.tick.saturating_add(self.profile.ultimate_ticks);
        h.ultimate_total = h.cooldown(self.kit, self.profile.ultimate_cooldown, true);
        h.ultimate_ready_at = self.tick.saturating_add(h.ultimate_total);
        match self.kit {
            Kit::Pyromaniac => {
                h.boost_aim = self.aim;
                h.boost_until = 0;
            }
            Kit::Frost => {
                [h.wave_x, h.wave_y] = self.origin;
                h.wave_aim = self.aim;
                h.wave_hits.clear();
            }
            Kit::Hook => {
                if self.actor.deadlines.skill_ready_at > self.tick {
                    writes.skill_ready_at.insert(self.id, self.tick);
                }
            }
            Kit::Brawler => {
                h.lunges = 3;
                h.flywheel_used = false;
                h.charge_at = 0;
            }
            _ => unreachable!(),
        }
    }

    fn set_skill(&mut self, writes: &mut Intake) {
        self.hunter.skill_at = self.tick;
        self.hunter.skill_total = self.hunter.cooldown(self.kit, self.rules.cooldown, false);
        writes
            .skill_ready_at
            .insert(self.id, self.tick.saturating_add(self.hunter.skill_total));
    }

    fn mark_attack(&mut self, kind: u8, cooldown: Tick, writes: &mut Intake) {
        if self.kit == Kit::Brawler {
            self.hunter.left_hand = !self.hunter.left_hand;
        }
        self.hunter.attack_at = self.tick;
        self.hunter.attack_kind = kind;
        self.hunter.attack_aim = self.aim;
        self.hunter.reach = self.profile.range;
        writes
            .weapon_ready_at
            .insert(self.id, self.tick.saturating_add(cooldown));
    }

    // Only the spray kit has a tank. Debit an accepted cast once, even on a miss.
    fn spend_coolant(&mut self, cost: impl FnOnce(IceTank) -> u32) -> bool {
        let Some(remaining) = &mut self.hunter.coolant else {
            return true;
        };
        let cost = cost(self.tuning.ice.tank.expect("tank for this hunter"));
        if *remaining < cost {
            return false;
        }
        *remaining -= cost;
        true
    }

    fn interact(
        &self,
        source: CommandSource,
        intents: &mut Vec<CombatIntent>,
        writes: &mut Intake,
    ) {
        let busy = self.input.movement != [0.0; 2]
            || self.input.attack
            || self.input.skill
            || self.input.ultimate;
        let Some(intent) = InteractionIntent::from_input(self.input) else {
            if self.input.station_open && !busy && !self.locked() && !self.stunned() {
                intents.push(CombatIntent::Interaction(
                    self.id,
                    source,
                    InteractionIntent::Attend,
                ));
            }
            return;
        };
        if self.locked()
            || self.stunned()
            || (self.input.recover && (busy || self.hunter.recovery_station.is_some()))
        {
            writes.facts.push(Fact::Rejected {
                actor: self.id,
                reason: Rejection::Interaction(None),
            });
        } else {
            intents.push(CombatIntent::Interaction(self.id, source, intent));
        }
    }

    fn fire(&mut self, writes: &mut Intake, intents: &mut Vec<CombatIntent>) {
        let ready = self.tick >= self.actor.deadlines.weapon_ready_at;
        let held = self.input.attack && !self.stunned();
        let id = self.id;
        let mut fire = |attack| intents.push(CombatIntent::Hunter(id, attack));
        match self.kit {
            Kit::Pyromaniac => {
                if let Some(attack) = self.flame(held, ready, writes) {
                    fire(attack);
                }
            }
            Kit::Frost => {
                if self.ultimate() {
                    fire(Attack::Wave);
                }
                let freeze = self.tuning.ice.freeze;
                if self.hunter.skill_at == self.tick {
                    self.mark_attack(2, self.profile.skill_ticks, writes);
                    if let Some(ice) = freeze {
                        self.hunter.reach = ice.spike_range;
                    }
                    fire(Attack::Shatter);
                } else if ready {
                    if held && self.spend_coolant(|tank| tank.spray_cost) {
                        self.mark_attack(1, self.cadence(card::COLD_RETURN), writes);
                        self.hunter.firing = freeze.is_some();
                        fire(if freeze.is_some() {
                            Attack::Spray
                        } else {
                            Attack::Rivet
                        });
                    } else if let (Some(tank), Some(left)) =
                        (self.tuning.ice.tank, &mut self.hunter.coolant)
                    {
                        *left = left.saturating_add(tank.regen_per_tick).min(tank.capacity);
                    }
                } else {
                    self.hunter.firing = held && freeze.is_some() && self.hunter.attack_kind == 1;
                }
            }
            Kit::Hook => {
                if held && ready && !self.hunter.trigger_down && self.hunter.ammo > 0 {
                    self.mark_attack(1, self.profile.attack_ticks, writes);
                    self.hunter.ammo -= 1;
                    let choke = self.hunter.rank(card::CHOKE_SLEEVE);
                    let tight = self.hunter.next_chamber && choke > 0.0;
                    self.hunter.spread = self.tuning.winch.spread / (1.0 + choke * 0.16)
                        * if tight { 0.65 } else { 1.0 };
                    self.hunter.next_chamber = false;
                    if self.hunter.reload_until == 0 {
                        self.start_reload();
                    }
                    fire(Attack::Breach);
                }
            }
            Kit::Brawler => {
                if self.tick < self.hunter.lunge_until {
                    fire(Attack::Punch {
                        charge: 1.0,
                        lunge: true,
                    });
                } else if self.hunter.lunges == 0 && ready && !self.stunned() {
                    if let Some(charge) = self.punch(held, writes) {
                        fire(Attack::Punch {
                            charge,
                            lunge: false,
                        });
                    }
                } else {
                    self.hunter.charge_at = 0;
                }
            }
            _ => unreachable!(),
        }
    }

    fn cadence(&self, rank: u8) -> Tick {
        (f64::from(self.profile.attack_ticks) / (1.0 + self.hunter.rank(rank) * 0.16))
            .round()
            .max(2.0) as Tick
    }

    fn flame(&mut self, held: bool, ready: bool, writes: &mut Intake) -> Option<Attack> {
        let jet = self.tuning.jet;
        let afterburner = self.ultimate();
        let can_vent = !self.stunned() && !afterburner && self.tick >= self.hunter.locked_until;
        let firing = held && !afterburner && self.tick >= self.hunter.locked_until;
        let h = &mut self.hunter;
        h.firing = firing || afterburner;
        h.halo = 0.0;
        let halo = jet.aura_radius * (1.0 + 0.12 * h.rank(card::WIDE_EXHAUST));
        if firing {
            if self.tick < h.boost_until && h.rank(card::PILOT_RING) > 0.0 {
                h.halo = halo;
            }
            h.heat = (h.heat + jet.heat_per_tick).min(100.0);
            if h.heat >= 100.0 {
                h.locked_until = self.tick.saturating_add(jet.lock_ticks);
            }
        } else {
            let vent =
                h.heat >= 75.0 && !h.vented && h.trigger_down && !self.trigger_down && can_vent;
            if vent {
                if h.rank(card::SECOND_PASS) > 0.0 {
                    let deadline = writes
                        .skill_ready_at
                        .entry(self.id)
                        .or_insert(self.actor.deadlines.skill_ready_at);
                    *deadline = deadline.saturating_sub(25);
                }
                h.vented = true;
            }
            h.heat =
                (h.heat - jet.cool_per_tick * (1.0 + 0.28 * h.rank(card::AIR_INTAKE))).max(0.0);
            if h.heat < 35.0 {
                h.vented = false;
            }
            if vent && h.rank(card::BLOWDOWN) > 0.0 {
                self.mark_attack(3, self.profile.attack_ticks, writes);
                self.hunter.reach = halo * 1.35;
                return Some(Attack::Aura);
            }
        }
        if !h.firing || !ready {
            return None;
        }
        let radius = h.reach;
        self.mark_attack(
            if afterburner { 2 } else { 1 },
            self.profile.attack_ticks,
            writes,
        );
        if afterburner {
            self.hunter.reach = radius;
            Some(Attack::Aura)
        } else {
            Some(Attack::Flame)
        }
    }

    fn start_reload(&mut self) {
        // A Feed pawl pick during this interval applies to the next barrel.
        let rate = 1.0 + self.hunter.rank(card::FEED_PAWL) * 0.22;
        let duration = (f64::from(self.tuning.winch.reload) / rate)
            .round()
            .max(2.0) as Tick;
        self.hunter.reload_at = self.tick;
        self.hunter.reload_until = self.tick.saturating_add(duration);
    }

    fn reload(&mut self) {
        if self.hunter.reload_until > 0 && self.tick >= self.hunter.reload_until {
            self.hunter.ammo = (self.hunter.ammo + 1).min(2);
            if self.hunter.ammo == 2 {
                self.hunter.reload_at = 0;
                self.hunter.reload_until = 0;
            } else {
                self.start_reload();
            }
        }
    }

    fn punch(&mut self, held: bool, writes: &mut Intake) -> Option<f64> {
        if self.hunter.charge_at == 0 {
            if held {
                self.hunter.charge_at = self.tick;
            }
            return None;
        }
        let bonus = if self.hunter.primed { 0.4 } else { 0.0 };
        let elapsed = self.tick.saturating_sub(self.hunter.charge_at);
        let charge =
            (f64::from(elapsed) / f64::from(self.tuning.punch.charge_ticks) + bonus).min(1.0);
        if self.trigger_down && charge < 1.0 {
            return None;
        }
        self.hunter.charge_at = 0;
        self.hunter.primed = false;
        let scissor = self.hunter.boost_refund
            && self.tick < self.hunter.boost_until.saturating_add(7)
            && self.hunter.rank(card::SCISSOR_STEP) > 0.0;
        let kind = if scissor {
            4
        } else if charge >= 0.65 {
            2
        } else {
            1
        };
        self.mark_attack(kind, self.cadence(card::RETURN_SPRING), writes);
        Some(if scissor { charge.max(0.65) } else { charge })
    }
}
