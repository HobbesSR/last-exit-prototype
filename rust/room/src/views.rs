//! What each viewer is sent of a frame (24, 15).
//!
//! - **A player's view** holds what the core admits (`Presentation::admit`): whatever could become visible before the next
//!   update. Its client decides what is actually seen.
//! - **A directed view** (dev, delayed spectator) holds the whole frame, and nobody's private record.
//!
//! A viewer is sent only the fields a record of [`crate::schema`] declares, with their IDs in outward form.

use std::collections::BTreeSet;
use std::rc::Rc;

use last_exit_core::tick::BodyId;
use last_exit_core::tick::codec::LiveMatch;

use crate::frames::{Frame, Frames, Outward};
use crate::ids::WireIds;
use crate::records as frame;
use crate::schema::{
    AmmoFamily, Body, Dash, EffectKind, Event, EventKind, Fling, Gate, Heard, HunterStatus, Item,
    MatchState, Observed, Own, Owner, PlayerStatus, Projectile, Reload, State, Trap,
};
use crate::wire::{Layer, PerKind, Wire};

impl Outward for frame::GroundItem {
    type Sent = Item;
    fn sent(&self, ids: &WireIds, _: bool) -> Item {
        let mut item = Item {
            id: Some(self.id),
            x: self.x,
            y: self.y,
            building_id: self.building_id.as_deref().map(Into::into),
            tier: self.tier,
            ..stock(&self.stock)
        };
        item.outward(ids);
        item
    }
}

fn stock(stock: &frame::Stock) -> Item {
    Item {
        id: None,
        x: None,
        y: None,
        kind: Some(stock.kind),
        weapon_type: stock.weapon_type,
        ammo: stock.ammo,
        charge: stock.charge,
        capacity: stock.capacity,
        count: stock.count,
        building_id: None,
        tier: None,
        quality: stock.quality.map(Into::into),
        family: stock.family,
        tool: stock.tool,
    }
}

impl Outward for Gate {
    type Sent = Self;
    fn sent(&self, _: &WireIds, _: bool) -> Self {
        self.clone()
    }
}

/// `whole` with its velocity, which only a body the viewer predicts is sent with.
impl Outward for frame::Body {
    type Sent = Body;
    fn sent(&self, ids: &WireIds, whole: bool) -> Body {
        let mut body = Body {
            id: self.id,
            kind: self.kind,
            shape: Some(self.shape.clone()),
            x: self.x,
            y: self.y,
            angle: self.angle,
            vx: whole.then_some(self.vx),
            vy: whole.then_some(self.vy),
            generation: self.generation,
            owner: self.owner.clone(),
            discontinuity: self.discontinuity,
        };
        body.outward(ids);
        body
    }
}

/// What anyone the player is sent to learns of it.
pub fn observed(p: &frame::Player) -> Observed {
    Observed {
        player_idx: p.player_idx,
        heading: p.heading,
        status: p.status,
        hp: p.hp,
        max_hp: p.max_hp,
        shield: p.shield,
        weapon: p.weapon,
        cloak: p.cloak,
        revealed: p.revealed,
        x: p.x,
        y: p.y,
        hunter: p.hunter.clone(),
        frost: p.frost,
        slam_at: p.slam_at,
    }
}

/// The viewer's own record, with the dash or fling under way, the cells it has discovered and the gunfire it hears.
fn own(
    p: &frame::Player,
    dash: Option<Dash>,
    fling: Option<Fling>,
    discovered: Option<&[u32]>,
    heard: Vec<Heard>,
    admitted: &BTreeSet<u32>,
) -> Own {
    let mut build = p.build.clone();
    if let Some(build) = &mut build
        && let Some(targets) = &mut build.frosted
    {
        targets.retain(|mark| admitted.contains(&mark.player_idx));
        if targets.is_empty() {
            build.frosted = None;
        }
    }
    Own {
        x: p.x,
        y: p.y,
        hp: Some(p.hp),
        max_hp: Some(p.max_hp),
        shield: Some(p.shield),
        keys: Some(p.keys),
        weapon: Some(p.weapon),
        kills: Some(p.kills),
        level: Some(p.level),
        status: Some(p.status),
        cooldown: Some(p.cooldown.into()),
        rail_cd: Some(p.rail_cd),
        cloak: Some(p.cloak),
        revealed: Some(p.revealed),
        boost: Some(p.boost),
        stun: Some(p.stun),
        dash,
        fling,
        heading: Some(p.heading),
        last_seq: Some(p.last_seq),
        input_stalled: p.input_stalled,
        input_margin: p.input_margin,
        inventory: p.inventory.as_ref().map(|slots| {
            slots
                .iter()
                .map(|slot| slot.as_ref().map(|item| stock(&item.stock)))
                .collect()
        }),
        selected_slot: p.selected_slot,
        reserves: p.reserves.map(|held| {
            PerKind(vec![
                (AmmoFamily::Pistol, held.pistol),
                (AmmoFamily::Automatic, held.automatic),
                (AmmoFamily::Shotgun, held.shotgun),
            ])
        }),
        reload: p.reload.map(|reload| Reload {
            slot: reload.slot,
            until: reload.until.into(),
        }),
        reloads_completed: p.reloads_completed,
        channel: p.channel.clone(),
        bleed: p.bleed,
        burnt: p.burnt,
        bleed_drained: p.bleed_drained,
        hit_damaged: p.hit_damaged,
        respawn_at: p.respawn_at,
        discovered: discovered.map(|cells| Layer::Plain(Rc::new(cells.to_vec()))),
        projector: p.projector.clone(),
        player_idx: Some(p.player_idx),
        heard: (!heard.is_empty()).then_some(heard),
        hunter: p.hunter.clone(),
        frost: p.frost,
        slam_at: p.slam_at,
        launch_until: p.launch_until,
        frozen_until: p.frozen_until,
        chill_through: p.chill_through.clone(),
        build,
        journey: p.journey.clone(),
        attack_cd: (p.build.is_some() && p.attack_cd > 0).then_some(p.attack_cd),
    }
}

fn trap(trap: &frame::Trap) -> Trap {
    Trap {
        id: trap.id.to_string(),
        kind: trap.kind,
        x: trap.x,
        y: trap.y,
        home_x: Some(trap.home_x),
        home_y: Some(trap.home_y),
        heading: Some(trap.heading),
        offset: Some(trap.offset),
        cooldown: Some(trap.cooldown.into()),
        spent: Some(trap.spent),
        aiming: trap.aiming,
        deployed_at: trap.deployed_at,
        retract_at: trap.retract_at,
        firing: trap.firing,
        warning: trap.warning,
        web: trap.web,
        awake: trap.awake,
        emerge_at: trap.emerge_at,
    }
}

fn projectile(shot: &frame::Projectile) -> Projectile {
    Projectile {
        id: shot.id,
        owner: shot.owner.to_string(),
        trap: shot.trap,
        x: shot.x,
        y: shot.y,
        dx: shot.dx,
        dy: shot.dy,
        life: shot.life,
        damage: shot.damage,
        tool: shot.tool,
    }
}

/// The records `keep` admits, in outward form.
fn sent<T, S: Wire>(
    records: &[T],
    ids: &WireIds,
    keep: impl Fn(usize, &T) -> bool,
    to: impl Fn(&T) -> S,
) -> Vec<S> {
    let kept = records.iter().enumerate().filter(|(i, r)| keep(*i, r));
    kept.map(|(_, record)| {
        let mut record = to(record);
        record.outward(ids);
        record
    })
    .collect()
}

/// A trap's own events concern only the player they happened to.
fn concerns(event: &Event, viewer: Option<u32>) -> bool {
    match event.kind {
        EventKind::ShieldCracked | EventKind::StunPulse => {
            viewer.is_some() && event.actor.as_ref().map(|actor| actor.player_idx) == viewer
        }
        _ => true,
    }
}

impl Frame {
    /// What every view of the frame holds, with nothing yet that depends on the viewer's place.
    fn shared(&self, ids: &WireIds, viewer: Option<u32>) -> MatchState {
        let active = |p: &&frame::Player| {
            p.role == frame::Role::Contestant && p.status == PlayerStatus::Active
        };
        let hunter_view =
            viewer.is_some_and(|slot| self.players[slot as usize].role == frame::Role::Gladiator);
        let hunters: Vec<_> = self
            .players
            .iter()
            .filter(|p| p.build.is_some())
            .map(|p| {
                let down = p.status == PlayerStatus::Respawning;
                HunterStatus {
                    player_idx: p.player_idx,
                    down,
                    respawn_at: if hunter_view && down {
                        p.respawn_at
                    } else {
                        None
                    },
                }
            })
            .collect();
        MatchState {
            tick: self.tick,
            hazard_x: self.hazard_x,
            slots: self.slots,
            exit_slots: self.exit_slots.clone(),
            contestants_active: self.players.iter().filter(active).count() as u32,
            hunters: (!hunters.is_empty()).then_some(hunters),
            bodies: None,
            tethers: None,
            hook_flights: None,
            prediction_tethered: None,
            hook_active: None,
            own: None,
            players: Vec::new(),
            items: Layer::default(),
            gates: Layer::Plain(self.gates.sent(ids)),
            traps: Vec::new(),
            projectiles: Vec::new(),
            effects: Vec::new(),
            opened_trunks: None,
            lit_stations: None,
            blood: None,
            events: Some(sent(
                &self.events,
                ids,
                |_, event| concerns(event, viewer),
                Clone::clone,
            )),
            roster_revision: 0,
        }
    }

    fn state(&self, state: MatchState) -> State {
        match self.phase {
            frame::Phase::Live => State::Live(state),
            frame::Phase::Finished => State::Finished(state),
        }
    }

    /// The whole frame, as someone who plays no part in it is shown it.
    pub fn directed(&self, ids: &WireIds) -> State {
        let tethers = sent(&self.tethers, ids, |_, _| true, Clone::clone);
        let some = |list: Vec<u32>| (!list.is_empty()).then_some(list);
        self.state(MatchState {
            bodies: Some(Layer::Plain(self.bodies.sent(ids))),
            tethers: Some(Layer::Plain(Rc::new(
                tethers.into_iter().map(Rc::new).collect(),
            ))),
            hook_flights: Some(sent(&self.hook_flights, ids, |_, _| true, Clone::clone)),
            players: self.players.iter().map(observed).collect(),
            items: Layer::Plain(self.items.sent(ids)),
            traps: sent(&self.traps, ids, |_, _| true, trap),
            projectiles: sent(&self.projectiles, ids, |_, _| true, projectile),
            effects: sent(
                &self.effects,
                ids,
                |_, effect| effect.kind != EffectKind::CameraFlash,
                Clone::clone,
            ),
            opened_trunks: some(self.opened_trunks.clone()),
            lit_stations: (!self.lit_stations.is_empty()).then(|| self.lit_stations.clone()),
            blood: (!self.blood.is_empty())
                .then(|| sent(&self.blood, ids, |_, _| true, Clone::clone)),
            ..self.shared(ids, None)
        })
    }
}

impl Frames {
    /// What the player at `slot` is sent of `frame`, which is the current one.
    pub fn view(&self, game: &LiveMatch, frame: &Frame, slot: u32) -> State {
        let ids = self.ids();
        let actor = self.places()[slot as usize].actor;
        let presented = game.presented();
        let admitted = presented.admit(game.game().state(), actor, self.reach(), self.stranded());
        let players: BTreeSet<_> = admitted
            .players
            .iter()
            .filter_map(|&actor| self.slot_of(actor))
            .collect();
        let bodies = admitted
            .bodies
            .iter()
            .map(|&body| {
                let kept = self
                    .drawn(body)
                    .unwrap_or_else(|| panic!("{body:?} is admitted and not drawn"));
                // Velocity only for what the viewer predicts: itself, and everything but another player.
                let own = |idx| idx == slot;
                let whole = match kept.record.owner {
                    Owner::Actor { player_idx } => own(player_idx),
                    _ => true,
                };
                kept.sent(ids, whole)
            })
            .collect();
        let me = &frame.players[slot as usize];
        let mut heard = if me.journey.is_some() {
            Vec::new()
        } else {
            game.game().heard(actor)
        };
        heard.retain(|cue| cue.until > frame.tick);
        let heard = heard.iter().map(|cue| Heard {
            x: cue.at[0],
            y: cue.at[1],
            tick: cue.tick,
            until: cue.until,
        });
        let dash = (game.game().state().actors[&actor].dash)
            .filter(|dash| dash.window.contains(frame.tick + 1))
            .map(|dash| Dash {
                until: dash.window.expires_at,
                aim: dash.aim,
            });
        let fling = (game.game().state().actors[&actor].fling)
            .filter(|fling| fling.window.contains(frame.tick + 1))
            .map(|fling| Fling {
                until: fling.window.expires_at,
                vx: fling.velocity[0],
                vy: fling.velocity[1],
            });
        let body = self.drawn(BodyId::Actor(actor)).map(|b| b.record.id);
        let pulls = |end: u32| Some(end) == body;
        let mine = || frame.hook_flights.iter().filter(|f| f.caster_idx == slot);
        let tethers = sent(
            &frame.tethers,
            ids,
            |_, t| admitted.tethers.iter().any(|id| id.0 == t.id),
            Clone::clone,
        );
        let blood = sent(
            &frame.blood,
            ids,
            |_, drop| {
                admitted
                    .blood
                    .binary_search_by_key(&drop.id, |id| id.0)
                    .is_ok()
            },
            Clone::clone,
        );
        frame.state(MatchState {
            bodies: Some(Layer::Plain(Rc::new(bodies))),
            tethers: Some(Layer::Plain(Rc::new(
                tethers.into_iter().map(Rc::new).collect(),
            ))),
            hook_flights: Some(sent(
                &frame.hook_flights,
                ids,
                |_, flight| admitted.flights.iter().any(|id| id.0 == flight.id),
                Clone::clone,
            )),
            // Whether the viewer is pulled or has a hook out, when the other end is not its to see.
            prediction_tethered: Some(
                mine().any(|flight| flight.anchored == Some(true))
                    || frame.tethers.iter().any(|t| pulls(t.a) || pulls(t.b)),
            ),
            hook_active: Some(mine().next().is_some() || frame.tethers.iter().any(|t| pulls(t.a))),
            own: Some(own(
                me,
                dash,
                fling,
                presented.learned(actor),
                heard.collect(),
                &players,
            )),
            players: (frame.players.iter())
                .filter(|p| p.player_idx != slot && players.contains(&p.player_idx))
                .map(observed)
                .collect(),
            items: Layer::Plain(Rc::new(self.ground_of(&admitted.items))),
            traps: sent(
                &frame.traps,
                ids,
                |i, _| admitted.traps.iter().any(|id| id.0 as usize == i),
                trap,
            ),
            projectiles: sent(
                &frame.projectiles,
                ids,
                |_, shot| admitted.projectiles.iter().any(|id| id.0 == shot.id),
                projectile,
            ),
            effects: sent(
                &frame.effects,
                ids,
                |i, _| admitted.effects.binary_search(&(i as u32)).is_ok(),
                Clone::clone,
            ),
            opened_trunks: (!admitted.opened_trunks.is_empty())
                .then(|| admitted.opened_trunks.iter().map(|id| id.0).collect()),
            lit_stations: (!admitted.lit_stations.is_empty()).then(|| {
                admitted
                    .lit_stations
                    .iter()
                    .map(|id| self.stations()[id.0 as usize].id.clone())
                    .collect()
            }),
            blood: (!blood.is_empty()).then_some(blood),
            ..frame.shared(ids, Some(slot))
        })
    }
}
