//! The word layout between the new tick and JavaScript (27.3 "Live adapter (3d.1)"), and the live
//! match the WASM exports wrap. `shared/simulation/tick-codec.ts` mirrors this file: this module is
//! the layout's one owner.
//!
//! # Rules
//!
//! Everything is a flat `f64` word (27, rule 1).
//! - Integers are exact. A `u64` that is a sequence number, an event ID or a revision stays at or
//!   below 2^53, and a debug build asserts it. A `u32` or smaller reads back through a range check.
//! - A bool is 0 or 1. Any other word is a decode error.
//! - A row is fixed length per kind, with a `pub const` stride. An absent optional or enum payload
//!   is zero padded, so a reader steps by stride.
//! - An **Option** is a presence word, then its words (zeros when absent).
//! - Every word is finite. No NaN or infinity stands for a missing value, and a decoder refuses
//!   one wherever it appears.
//! - An **enum** is a tag word, then its payload padded to the widest variant. The tag numbers are
//!   the variants' declaration order, except where a table below says otherwise.
//! - A **section** is a count word, then that many rows.
//! - An **actor** is one word, [`actor_word`](super::actor_word): `(kind << 32) | seat`.
//! - An **entity** is `(tag, value)`, a **body** the same with the tags that name a body.
//!   Entity tags: Actor 0 (value: actor word), Item 1, Projectile 2, Hook 3, Gate 4, Trap 5,
//!   Station 6, Prop 7, Geometry 8, Match 9 (value 0), Container 10, Blood 11. A body uses Actor, Item, Gate, Prop,
//!   Geometry and Container, with the same numbers.
//! - A **point** is `x, y`.
//! - **Fieldless enums** are the index in their declaration order: presence (Pending, Active,
//!   Eliminated, Escaped, Transit, Stranded), kit (Warden, Specter, Striker, Hook), weapon (Pistol,
//!   Rifle, Shotgun, Smg), ammo family (Pistol, Automatic, Shotgun), utility (Medkit), station kind
//!   (Charging, Transit), command source (Player, Bot), contact kind (Started, Stopped), hook
//!   release (Cancelled, Expired, Obstructed, FriendlyContact, Range, Standoff, Separation,
//!   EndpointGone, Relocated, Snapped).
//!
//! # State rows
//!
//! | Row | Stride | Words |
//! | --- | --- | --- |
//! | Equipment | [`EQUIPMENT_WORDS`] 4 | tag (Firearm 0, Stack 1, Cell 2, Tool 3), p1, p2, quality. Firearm: weapon, rounds. Stack: utility, count. Cell: charge, capacity (0 uses legacy). Tool: kind (GrapplingHook 0, ShieldProjector 1, StunPulse 2, Dash 3, ExplosiveGrenade 4, Flashbang 5, ConcussionGrenade 6, ThrowingStar 7), count (0 for non-stackable) |
//! | Inventory | [`INVENTORY_WORDS`] 52 | 6 slots of (present, id, lineage, equipment) = 42, selected, 3 reserves, keys, reload option (present, slot, item, ready_at), reloads_completed |
//! | Loot | [`LOOT_WORDS`] 5 | tag (AccessKey 0, Equipment 1, Ammo 2, Bandage 3), then equipment (4), or family and count, zero padded |
//! | Actor | [`ACTOR_STRIDE`] 112 | actor word, presence, kit option (2), level, kills, hp, max_hp, shield, max_shield, aim, sneak, view_lag, inventory (52), channel option (present, target tag Station 0, Exit 1 or Kit 2, target value, cell, started), respawn_at option (2), transit option (present, destination, origin x, y, arrive_at), bot, aggression option (present, source actor word, expires_at), bleed option (present, pending, next_at, credit option (present, actor word)), burnt, bleed_drained, hit_damaged, deadlines (skill, weapon, transit), statuses (Boost, Cloak, Reveal, Stun: each present, active_from, expires_at), projector (item ID plus 1 or 0, phase, deadline, shield), dash option (present, active_from, expires_at, aim) |
//! | Ground item | [`ITEM_STRIDE`] 16 | id, loot (5), lineage option (2), unplaced_at option (3), dropped_by option (2), pickup_ready_at, building option (2) |
//! | Projectile | [`PROJECTILE_STRIDE`] 13 | id, source entity (2), position, velocity, damage, bleed, active_from, expires_at, tool option (2) |
//! | Hook | [`HOOK_STRIDE`] 9 | id, owner, phase tag, payload (5: Flying 0 has position, direction, travelled; Pulling 1 has target actor word, length; GrappleFlying 2 has position, aim, travelled, tool item ID; Anchored 3 has point, length, tool item ID), expires_at |
//! | Gate | [`GATE_STRIDE`] 8 | id, open, locked, door, position, building option (2) |
//! | Trap | [`TRAP_STRIDE`] 10 | id, position, heading, ready_at, kind tag (Mine 0, Turret 1, Flame 2, Spider 3), payload (4: Mine spent; Turret aiming; Flame offset, warning, firing; Spider home (2), target option (2)) |
//! | Station | [`STATION_STRIDE`] 4 | id, kind, position |
//! | Container | [`CONTAINER_MIN_STRIDE`] 11 and up | id, kind (GunCase 0, StarredCase 1, AmmoCanister 2, Trunk 3 followed by marker, normal and common flag), opened, 6 tier weights (tiers 0–5), key (length-prefixed ASCII bytes), a section of label texts. The one variable-length state row; trunks have no dynamic body |
//! | Barrel | [`BARREL_STRIDE`] 6 | prop id, fuse option (2), igniter entity option (3); its position is its `BodyId::Prop` body's |
//! | Exit | [`EXTRACTION_WORDS`] 3 | position, slots. The exits are a section of these |
//! | Blood | [`BLOOD_STRIDE`] 9 | id, from, at, thrown, landed, until, radius (`blood.rs`) |
//!
//! # State tables
//!
//! The one table encoding, shared by setup, the change list and the snapshot: actors, ground
//! items, projectiles, hooks, gates, traps, stations, containers and barrels (each a section), the exit list,
//! the sensors (a section of points), the `hazard_x` option, the blood (a section) and the count of drops thrown. A snapshot's tables therefore decode as a
//! valid setup's tables.
//!
//! # Setup
//!
//! `seed_high, seed_low` (two `u32` words), `time_limit`, the state tables, then
//! - **bodies**, a section of rows: body (2 words), kind, map geometry, shape, a, b,
//!   `x, y, angle, vx, vy, omega`, mass, friction, restitution, the linear and angular damping
//!   options (2 each), groups, loot, speed limit, tip radius, vertex count, then the vertices'
//!   `x, y`. This is the one variable-length row ([`BODY_HEADER`] 25
//!   words before the vertices), so a reader steps by its own count. The loot word is derived on
//!   encode (a prop in the loot group) and ignored on decode, which derives it again;
//! - **motor surfaces**, a section of [`SURFACE_ROW`] 11 words: key, priority, origin, size, speed,
//!   traction, braking, drag option (2);
//! - **hazard areas**, a section of boxes `x, y, w, h`;
//! - the **wall** option: present, `map_width`, `grace_ticks`, `close_tick` (4);
//! - the **bounds** option: present, `min x, min y, max x, max y` (5), then entry x (1);
//! - the **tuning**: motor, hook, boost duration and cooldown, item catalogue, melee and
//!   respawn rules, optional hearing grid and cue lifetime, optional reserve capacities, drop
//!   capacities, transit rules, optional bleed, death-blood and explosive-barrel rules (7 words when present), and trap rules. The catalogue is a count followed by definitions:
//!   ID (length-prefixed UTF-8 bytes), tier, a section of UTF-8 labels, kind and kind-specific
//!   tuning. Weapon tuning includes bloom, spread (count and offsets), capacity, hearing range and
//!   an optional magazine. Batteries carry their capacity in whole charges and consumables carry effect amount.
//!   The tuning ends with role sizes, interaction reaches and respawn rules, then the tile and discovery sizes.
//! - the **bot settings**: hearing, hunting, portals, selectable transit, blood search, then the roster, a section
//!   of `actor, opportunistic, inventory, rank`;
//! - the **arranged knowledge**, a section per contestant: actor, a section of surveyed cells, a
//!   section of remembered doors `gate, open, locked`;
//! - the **endless** flag: only the time limit ends the match (the waiting yard's, #1428).
//!
//! **Motor surface IDs.** `MotorSurface.id` is a string, and only the order it gives matters:
//! equal priorities tie by the UTF-16 order of the ID (`surface_order`). JavaScript supplies each
//! surface's *rank* in that order as the key word, so no string crosses and the order is
//! preserved. Decode rebuilds the ID as the key zero padded to ten digits, which sorts the same way
//! as the number.
//!
//! # Outputs
//!
//! | Value | Words |
//! | --- | --- |
//! | Snapshot | tick, state tables, poses (a section of [`POSE_STRIDE`] 9: body, position, angle, velocity, spin, sleeping flag) |
//! | Changes | actors, items, projectiles, hooks, gates, traps, containers, barrels (sections of the state rows), exits (a section, empty when no exit changed), `hazard_x` option (present, value), blood written in the tick (a section: drops thrown, and drops landing with their settled place; a decal leaves at its `until` tick, unlisted, and a drop lost at touchdown is a removed entity), removed (a section of entities), poses, events (a section of [`EVENT_STRIDE`] 9) |
//! | Event | id, tick, fact tag, fact payload ([`FACT_PAYLOAD`] 6) |
//! | Inbound | [`INBOUND_STRIDE`] 32: tag (Command 0, Observation 1, Carried 2), payload (31) |
//! | Command payload | actor, source, tick, seq, input ([`INPUT_WORDS`] 27) |
//! | Observation payload | tag (ViewLag 0, InputLead 1, Join 2, Leave 3, Teleport 4, Arrive 5, Depart 6), then actor and ticks; actor and kit option (2); actor; body and `to`; actor, `at` and aim; actor |
//! | Carried payload | tag (Impulse 0, KillReward 1, GateObserved 2), then body and impulse; actor; actor, gate, open, locked |
//! | Input | movement, aim option (2), sneak, attack, utility slot option (2), skill, interact, target option (present, tag Extraction 0, Station 1, Gate 2, Item 3, Unresolved 4, Container 5, value), slot option (2), move slot option (present, from, to), drop option (present, tag Selected 0 or Slot 1, slot), reload, drop-ammo option (present, family, count), transit option (2) |
//! | Discontinuity | [`DISCONTINUITY_STRIDE`] 4: tag (Placed 0, Warped 1, Removed 2, DevWarped 3), body, request (zero padding except DevWarped) |
//! | Gate observation | [`GATE_OBSERVATION_STRIDE`] 4: actor, gate, open, locked |
//! | Discovery sample | [`SAMPLE_STRIDE`] 3: actor, eye |
//! | Discovery | a section of gate observations, a section of samples |
//! | Completed tick | tick, inbound section, changes, discontinuities section, discovery. The solved paths stay in Rust |
//! | Live step | a completed tick, then the effects it made (a section of [`EFFECT_STRIDE`] 6: event index, kind code, `at`, radius, the first tick it is no longer drawn; `presentation.rs`) |
//! | Admission | tick, viewer count, then per viewer: its actor word; sections (a count, then rows) of players (actor words), items (IDs), bodies (2 words each), tethers, flights, traps, projectiles (IDs), effects (indices into the live effects) blood and opened trunks (IDs); the count of its discovered cells, or -1 for none; a section of the cells from the caller's `held` on, in the order learned; its live cues, in the layout of Cue (`admission.rs`) |
//! | Memory | presence word (0 for no memory), then `discovered`, `seen`, `surveyed` (sections of cell words), items (a section of [`REMEMBERED_ITEM_STRIDE`] 18: position, ground item row), gates (a section of [`DOOR_MEMORY_STRIDE`] 3: gate, open, locked), revision |
//! | Cue | [`CUE_STRIDE`] 4: `at`, tick, until. Heard is a section of cues, oldest first |
//!
//! The fact payloads, by tag (words after the tag, zero padded to 6): 0 Hit (source entity, target);
//! 1 Rejected (actor, reason tag, 3 payload words); 2 Eliminated (actor); 3 Respawned (actor);
//! 4 KillCredited (actor, target); 5 Assisted (actor, target); 6 KillRewarded (actor); 7 Placed
//! (source entity, placed entity); 8 Boosted (actor); 9 ShotFired (actor, weapon); 10 ReloadStarted
//! (actor, ready_at); 11 Reloaded (actor, weapon, rounds); 12 Pickup (actor, item, count);
//! 13 Escaped (actor, cell, exit, slots remaining at it, slots remaining over every exit); 14 ChannelStarted, 15 ChannelStopped (actor, target tag Station 0, Exit 1 or Kit 2, value), 16 CellCharged (actor,
//! station); 17 GateChanged (actor, gate, open); 18 GateObserved (actor, gate, open, locked);
//! 19 TransitDeparted, 20 TransitLanded (actor, station); 21 UtilityUsed (actor, utility);
//! 22 MeleeSwung, 23 WardenPulsed, 24 SpecterScanned (actor); 25 HookFired (owner);
//! 26 HookAttached (owner, target); 27 HookReleased (owner, reason); 28 MineExploded (trap);
//! 29 SpiderGrappled (trap, target, at x, y); 30 Heard (listener, at x, y, until); 31 Contact
//! (substep, body a, body b, kind); 32 Finished; 33 ContainerOpened (actor, container); 34 ShieldCracked (actor, cell);
//! 35 StunPulse (actor, cell); 36 Dashed (actor); 37 ThrowableDetonated (actor, tool, at x, y);
//! 38 BarrelExploded (prop, at x, y, radius).
//! A rejection's reason tags are: SkillCooldown 0,
//! HookCapacity 1, Drop 2, DropAmmo 3 (family), Reload 4, SelectSlot 5, MoveSlot 6, Pickup 7
//! (item), Swap 8 (item), Interaction 9 (present, target tag, value), GateLocked 10,
//! GateOccupied 11, GateContested 12 (gate), Transit 13 (station).

use std::collections::{BTreeMap, BTreeSet};

use super::*;
use crate::discovery::DiscoveryMap;
use crate::physics::{self, BodyParams, KIND_PROP, LOOT_GROUP};
use crate::sight::{GateSet, SightIndex};

pub const EQUIPMENT_WORDS: usize = 4;
pub const INVENTORY_WORDS: usize = SLOT_COUNT * (3 + EQUIPMENT_WORDS) + 1 + 3 + 1 + 4 + 1;
pub const LOOT_WORDS: usize = 1 + EQUIPMENT_WORDS;
pub const ACTOR_STRIDE: usize = 112;
pub const ITEM_STRIDE: usize = 1 + LOOT_WORDS + 2 + 3 + 2 + 1 + 2;
pub const PROJECTILE_STRIDE: usize = 13;
pub const BLOOD_STRIDE: usize = 9;
pub const HOOK_STRIDE: usize = 9;
pub const GATE_STRIDE: usize = 8;
pub const TRAP_STRIDE: usize = 10;
pub const STATION_STRIDE: usize = 4;
/// A container row's fixed words: id, kind, opened, weights (5), the key's length and the label count.
pub const CONTAINER_MIN_STRIDE: usize = 11;
/// An exit row: position, slots.
pub const EXTRACTION_WORDS: usize = 3;
pub const POSE_STRIDE: usize = 9;
pub const FACT_PAYLOAD: usize = 6;
pub const EVENT_STRIDE: usize = 3 + FACT_PAYLOAD;
pub const INPUT_WORDS: usize = 27;
pub const INBOUND_STRIDE: usize = 1 + 4 + INPUT_WORDS;
pub const DISCONTINUITY_STRIDE: usize = 4;
pub const GATE_OBSERVATION_STRIDE: usize = 4;
pub const SAMPLE_STRIDE: usize = 3;
pub const REMEMBERED_ITEM_STRIDE: usize = 2 + ITEM_STRIDE;
pub const DOOR_MEMORY_STRIDE: usize = 3;
pub const CUE_STRIDE: usize = 4;
/// A body row's words before its vertices: the body (2), then 23 words up to the vertex count.
pub const BODY_HEADER: usize = 2 + 23;
pub const SURFACE_ROW: usize = 11;
pub const MAX_SPREAD: usize = 8;
/// Why decoding or starting a match failed. Opening placement follows decoding, at word zero.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct CodecError {
    pub at: usize,
    pub what: &'static str,
    pub opening_actor: Option<ActorId>,
}

pub type Result<T> = std::result::Result<T, CodecError>;

const SAFE_INTEGER: u64 = 1 << 53;

/// Reads words front to back. Every failure is an error, never a panic.
pub struct Reader<'a> {
    words: &'a [f64],
    at: usize,
}

impl<'a> Reader<'a> {
    pub fn new(words: &'a [f64]) -> Self {
        Self { words, at: 0 }
    }

    pub fn is_empty(&self) -> bool {
        self.at == self.words.len()
    }

    fn fail<T>(&self, what: &'static str) -> Result<T> {
        Err(CodecError {
            at: self.at,
            what,
            opening_actor: None,
        })
    }

    fn word(&mut self) -> Result<f64> {
        let Some(&word) = self.words.get(self.at) else {
            return self.fail("truncated");
        };
        self.at += 1;
        Ok(word)
    }

    fn finite(&mut self) -> Result<f64> {
        let word = self.word()?;
        if word.is_finite() {
            Ok(word)
        } else {
            self.at -= 1;
            self.fail("not finite")
        }
    }

    fn u64(&mut self) -> Result<u64> {
        let word = self.word()?;
        if word >= 0.0 && word.fract() == 0.0 && word <= SAFE_INTEGER as f64 {
            Ok(word as u64)
        } else {
            self.at -= 1;
            self.fail("not an integer")
        }
    }

    fn u32(&mut self) -> Result<u32> {
        let word = self.u64()?;
        u32::try_from(word).or_else(|_| {
            self.at -= 1;
            self.fail("integer out of range")
        })
    }

    fn u8(&mut self) -> Result<u8> {
        let word = self.u64()?;
        u8::try_from(word).or_else(|_| {
            self.at -= 1;
            self.fail("integer out of range")
        })
    }

    fn bool(&mut self) -> Result<bool> {
        match self.word()? {
            0.0 => Ok(false),
            1.0 => Ok(true),
            _ => {
                self.at -= 1;
                self.fail("not a bool")
            }
        }
    }

    fn point(&mut self) -> Result<Point> {
        Ok([self.finite()?, self.finite()?])
    }

    /// A section's count, checked against the words left so a bad count cannot allocate.
    fn count(&mut self, stride: usize) -> Result<usize> {
        let count = self.u32()? as usize;
        if count.saturating_mul(stride) > self.words.len() - self.at {
            self.at -= 1;
            return self.fail("count exceeds the buffer");
        }
        Ok(count)
    }

    fn skip(&mut self, words: usize) -> Result<()> {
        if words > self.words.len() - self.at {
            return self.fail("truncated");
        }
        self.at += words;
        Ok(())
    }

    /// A table index: the word names one entry of `table`.
    fn pick<T: Copy>(&mut self, table: &[T]) -> Result<T> {
        let index = self.u32()? as usize;
        match table.get(index) {
            Some(&value) => Ok(value),
            None => {
                self.at -= 1;
                self.fail("unknown tag")
            }
        }
    }

    /// Reads a value in exactly `width` words, however many it uses.
    fn padded<T>(&mut self, width: usize, read: impl FnOnce(&mut Self) -> Result<T>) -> Result<T> {
        let end = self.at + width;
        if end > self.words.len() {
            return self.fail("truncated");
        }
        let value = read(self)?;
        if self.at > end {
            return self.fail("payload overruns its row");
        }
        self.at = end;
        Ok(value)
    }

    fn option<T>(
        &mut self,
        width: usize,
        read: impl FnOnce(&mut Self) -> Result<T>,
    ) -> Result<Option<T>> {
        if self.bool()? {
            read(self).map(Some)
        } else {
            self.skip(width)?;
            Ok(None)
        }
    }

    fn actor(&mut self) -> Result<ActorId> {
        let word = self.u64()?;
        match actor_from_word(word) {
            Some(actor) => Ok(actor),
            None => {
                self.at -= 1;
                self.fail("not an actor")
            }
        }
    }

    fn entity(&mut self) -> Result<Entity> {
        let tag = self.u32()?;
        let value = self.u64()?;
        let id = |r: &Self| u32::try_from(value).or_else(|_| r.fail("integer out of range"));
        Ok(match tag {
            0 => Entity::Actor(self.actor_from(value)?),
            1 => Entity::Item(ItemId(id(self)?)),
            2 => Entity::Projectile(ProjectileId(id(self)?)),
            3 => Entity::Hook(HookId(id(self)?)),
            4 => Entity::Gate(GateId(id(self)?)),
            5 => Entity::Trap(TrapId(id(self)?)),
            6 => Entity::Station(StationId(id(self)?)),
            7 => Entity::Prop(id(self)?),
            8 => Entity::Geometry(id(self)?),
            9 => Entity::Match,
            10 => Entity::Container(ContainerId(id(self)?)),
            11 => Entity::Blood(BloodId(id(self)?)),
            _ => return self.fail("unknown entity tag"),
        })
    }

    fn actor_from(&self, value: u64) -> Result<ActorId> {
        actor_from_word(value).map_or_else(|| self.fail("not an actor"), Ok)
    }

    fn body(&mut self) -> Result<BodyId> {
        Ok(match self.entity()? {
            Entity::Actor(id) => BodyId::Actor(id),
            Entity::Item(id) => BodyId::Item(id),
            Entity::Prop(id) => BodyId::Prop(id),
            Entity::Gate(id) => BodyId::Gate(id),
            Entity::Geometry(id) => BodyId::Geometry(id),
            Entity::Container(id) => BodyId::Container(id),
            _ => return self.fail("not a body"),
        })
    }
}

trait Put {
    fn int(&mut self, value: impl Into<u64>);
    fn size(&mut self, value: usize);
    fn flag(&mut self, value: bool);
    fn point(&mut self, value: Point);
    fn actor(&mut self, value: ActorId);
    fn entity(&mut self, value: Entity);
    fn body(&mut self, value: BodyId);
    fn pad_to(&mut self, end: usize);
}

impl Put for Vec<f64> {
    fn int(&mut self, value: impl Into<u64>) {
        let value = value.into();
        debug_assert!(value <= SAFE_INTEGER, "{value} does not fit a word exactly");
        self.push(value as f64);
    }

    fn size(&mut self, value: usize) {
        self.int(value as u64);
    }

    fn flag(&mut self, value: bool) {
        self.push(f64::from(u8::from(value)));
    }

    fn point(&mut self, value: Point) {
        self.extend(value);
    }

    fn actor(&mut self, value: ActorId) {
        self.int(actor_word(value));
    }

    fn entity(&mut self, value: Entity) {
        let (tag, id): (u32, u64) = match value {
            Entity::Actor(id) => (0, actor_word(id)),
            Entity::Item(id) => (1, id.0.into()),
            Entity::Projectile(id) => (2, id.0.into()),
            Entity::Hook(id) => (3, id.0.into()),
            Entity::Gate(id) => (4, id.0.into()),
            Entity::Trap(id) => (5, id.0.into()),
            Entity::Station(id) => (6, id.0.into()),
            Entity::Prop(id) => (7, id.into()),
            Entity::Geometry(id) => (8, id.into()),
            Entity::Match => (9, 0),
            Entity::Container(id) => (10, id.0.into()),
            Entity::Blood(id) => (11, id.0.into()),
        };
        self.int(tag);
        self.int(id);
    }

    fn body(&mut self, value: BodyId) {
        self.entity(value.into());
    }

    fn pad_to(&mut self, end: usize) {
        debug_assert!(self.len() <= end, "a payload overran its row");
        self.resize(end, 0.0);
    }
}

/// Writes an option: presence, then the words, or zeros for `width` words.
fn put_option<T>(
    w: &mut Vec<f64>,
    width: usize,
    value: Option<T>,
    write: impl FnOnce(&mut Vec<f64>, T),
) {
    let start = w.len();
    match value {
        Some(value) => {
            w.flag(true);
            write(w, value);
        }
        None => w.flag(false),
    }
    w.pad_to(start + 1 + width);
}

fn put_pick<T: PartialEq>(w: &mut Vec<f64>, table: &[T], value: &T) {
    let index = table
        .iter()
        .position(|entry| entry == value)
        .expect("every variant is in its table");
    w.int(index as u64);
}

const PRESENCE: [Presence; 6] = [
    Presence::Pending,
    Presence::Active,
    Presence::Eliminated,
    Presence::Escaped,
    Presence::Transit,
    Presence::Stranded,
];
const KITS: [Kit; 4] = [Kit::Warden, Kit::Specter, Kit::Striker, Kit::Hook];
const WEAPONS: [WeaponKind; WeaponKind::ALL.len()] = WeaponKind::ALL;
const FAMILIES: [AmmoFamily; 3] = [
    AmmoFamily::Pistol,
    AmmoFamily::Automatic,
    AmmoFamily::Shotgun,
];
const UTILITIES: [Utility; 1] = [Utility::Medkit];
const TOOLS: [ToolKind; 8] = [
    ToolKind::GrapplingHook,
    ToolKind::ShieldProjector,
    ToolKind::StunPulse,
    ToolKind::Dash,
    ToolKind::ExplosiveGrenade,
    ToolKind::Flashbang,
    ToolKind::ConcussionGrenade,
    ToolKind::ThrowingStar,
];
const PROJECTOR_PHASES: [projector::Phase; 4] = [
    projector::Phase::Unpowered,
    projector::Phase::Charging,
    projector::Phase::Active,
    projector::Phase::Recovering,
];
const STATION_KINDS: [StationKind; 2] = [StationKind::Charging, StationKind::Transit];
const SOURCES: [CommandSource; 2] = [CommandSource::Player, CommandSource::Bot];
const CONTACTS: [ContactKind; 2] = [ContactKind::Started, ContactKind::Stopped];
const STATUSES: [Status; 4] = [Status::Boost, Status::Cloak, Status::Reveal, Status::Stun];
const RELEASES: [HookRelease; 10] = [
    HookRelease::Cancelled,
    HookRelease::Expired,
    HookRelease::Obstructed,
    HookRelease::FriendlyContact,
    HookRelease::Range,
    HookRelease::Standoff,
    HookRelease::Separation,
    HookRelease::EndpointGone,
    HookRelease::Relocated,
    HookRelease::Snapped,
];

// ---- Inventory and loot

fn put_equipment(w: &mut Vec<f64>, equipment: Equipment) {
    match equipment.kind {
        EquipmentKind::Firearm { kind, rounds } => {
            w.int(0u32);
            put_pick(w, &WEAPONS, &kind);
            w.int(rounds);
        }
        EquipmentKind::Stack { kind, count } => {
            w.int(1u32);
            put_pick(w, &UTILITIES, &kind);
            w.int(count);
        }
        EquipmentKind::Cell { charge, capacity } => {
            w.int(2u32);
            w.int(charge);
            w.int(capacity);
        }
        EquipmentKind::Tool { kind, count } => {
            w.int(3u32);
            put_pick(w, &TOOLS, &kind);
            w.int(count);
        }
    }
    w.int(equipment.quality);
}

fn get_equipment(r: &mut Reader) -> Result<Equipment> {
    let tag = r.u32()?;
    let kind = match tag {
        0 => EquipmentKind::Firearm {
            kind: r.pick(&WEAPONS)?,
            rounds: r.u32()?,
        },
        1 => EquipmentKind::Stack {
            kind: r.pick(&UTILITIES)?,
            count: r.u32()?,
        },
        2 => EquipmentKind::Cell {
            charge: r.u32()?,
            capacity: r.u32()?,
        },
        3 => EquipmentKind::Tool {
            kind: r.pick(&TOOLS)?,
            count: r.u32()?,
        },
        _ => return r.fail("unknown equipment tag"),
    };
    Ok(Equipment {
        kind,
        quality: r.u8()?,
    })
}

fn put_loot(w: &mut Vec<f64>, loot: Loot) {
    let start = w.len();
    match loot {
        Loot::AccessKey => w.int(0u32),
        Loot::Equipment(equipment) => {
            w.int(1u32);
            put_equipment(w, equipment);
        }
        Loot::Ammo { family, count } => {
            w.int(2u32);
            put_pick(w, &FAMILIES, &family);
            w.int(count);
        }
        Loot::Bandage => w.int(3u32),
    }
    w.pad_to(start + LOOT_WORDS);
}

fn get_loot(r: &mut Reader) -> Result<Loot> {
    r.padded(LOOT_WORDS, |r| {
        Ok(match r.u32()? {
            0 => Loot::AccessKey,
            1 => Loot::Equipment(get_equipment(r)?),
            2 => Loot::Ammo {
                family: r.pick(&FAMILIES)?,
                count: r.u32()?,
            },
            3 => Loot::Bandage,
            _ => return r.fail("unknown loot tag"),
        })
    })
}

fn put_inventory(w: &mut Vec<f64>, inventory: &Inventory) {
    let start = w.len();
    for slot in &inventory.slots {
        put_option(w, 2 + EQUIPMENT_WORDS, *slot, |w, item| {
            w.int(item.id.0);
            w.int(item.lineage.0);
            put_equipment(w, item.equipment);
        });
    }
    w.int(inventory.selected);
    for reserve in inventory.reserves {
        w.int(reserve);
    }
    w.int(inventory.keys);
    put_option(w, 3, inventory.reload, |w, reload| {
        w.int(reload.slot);
        w.int(reload.item.0);
        w.int(reload.ready_at);
    });
    w.int(inventory.reloads_completed);
    debug_assert_eq!(w.len() - start, INVENTORY_WORDS);
}

fn get_inventory(r: &mut Reader) -> Result<Inventory> {
    let mut inventory = Inventory::default();
    for slot in &mut inventory.slots {
        *slot = r.option(2 + EQUIPMENT_WORDS, |r| {
            Ok(CarriedItem {
                id: ItemId(r.u32()?),
                lineage: ItemId(r.u32()?),
                equipment: get_equipment(r)?,
            })
        })?;
    }
    inventory.selected = r.u8()?;
    for reserve in &mut inventory.reserves {
        *reserve = r.u32()?;
    }
    inventory.keys = r.u32()?;
    inventory.reload = r.option(3, |r| {
        Ok(Reload {
            slot: r.u8()?,
            item: ItemId(r.u32()?),
            ready_at: r.u32()?,
        })
    })?;
    inventory.reloads_completed = r.u32()?;
    Ok(inventory)
}

// ---- State rows

fn put_actor(w: &mut Vec<f64>, id: ActorId, actor: &Actor) {
    let start = w.len();
    w.actor(id);
    put_pick(w, &PRESENCE, &actor.presence);
    put_option(w, 1, actor.kit, |w, kit| put_pick(w, &KITS, &kit));
    w.int(actor.level);
    w.int(actor.kills);
    w.extend([
        actor.vitals.health.current,
        actor.vitals.health.max,
        actor.vitals.shield.current,
        actor.vitals.shield.max,
        actor.aim,
    ]);
    w.flag(actor.sneak);
    w.int(actor.view_lag);
    put_inventory(w, &actor.inventory);
    put_option(w, 4, actor.channel, |w, channel| {
        put_channel_target(w, channel.target);
        w.int(channel.cell.0);
        w.int(channel.started);
    });
    put_option(w, 1, actor.respawn_at, |w, at| w.int(at));
    put_option(w, 4, actor.transit, |w, transit| {
        w.int(transit.destination.0);
        w.point(transit.origin);
        w.int(transit.arrive_at);
    });
    w.flag(actor.bot);
    put_option(w, 2, actor.aggression, |w, aggression| {
        w.actor(aggression.source);
        w.int(aggression.expires_at);
    });
    put_option(w, 4, actor.vitals.bleed, |w, bleed| {
        w.push(bleed.pending);
        w.int(bleed.next_at);
        put_option(w, 1, bleed.credit, |w, credit| w.actor(credit));
    });
    w.push(actor.vitals.burnt);
    w.push(actor.vitals.bleed_drained);
    w.push(actor.vitals.hit_damaged);
    w.int(actor.deadlines.skill_ready_at);
    w.int(actor.deadlines.weapon_ready_at);
    w.int(actor.deadlines.transit_ready_at);
    for status in STATUSES {
        put_option(w, 2, actor.statuses.get(&status), |w, window| {
            w.int(window.active_from);
            w.int(window.expires_at);
        });
    }
    if let Some(projector) = actor.projector {
        w.int(u64::from(projector.item.0) + 1);
        put_pick(w, &PROJECTOR_PHASES, &projector.phase);
        w.int(projector.ready_at);
        w.push(projector.shield);
    } else {
        w.extend([0.0; 4]);
    }
    put_option(w, 3, actor.dash, |w, dash| {
        w.int(dash.window.active_from);
        w.int(dash.window.expires_at);
        w.push(dash.aim);
    });
    debug_assert_eq!(w.len() - start, ACTOR_STRIDE);
}

fn get_actor(r: &mut Reader) -> Result<(ActorId, Actor)> {
    let id = r.actor()?;
    let presence = r.pick(&PRESENCE)?;
    let kit = r.option(1, |r| r.pick(&KITS))?;
    let level = r.u8()?;
    let kills = r.u32()?;
    let (hp, max_hp, shield, max_shield, aim) = (
        r.finite()?,
        r.finite()?,
        r.finite()?,
        r.finite()?,
        r.finite()?,
    );
    let sneak = r.bool()?;
    let view_lag = r.u32()?;
    let inventory = get_inventory(r)?;
    let channel = r.option(4, |r| {
        Ok(Channel {
            target: get_channel_target(r)?,
            cell: ItemId(r.u32()?),
            started: r.u32()?,
        })
    })?;
    let respawn_at = r.option(1, |r| r.u32())?;
    let transit = r.option(4, |r| {
        Ok(Transit {
            destination: StationId(r.u32()?),
            origin: r.point()?,
            arrive_at: r.u32()?,
        })
    })?;
    let bot = r.bool()?;
    let aggression = r.option(2, |r| {
        Ok(Aggression {
            source: r.actor()?,
            expires_at: r.u32()?,
        })
    })?;
    let bleed = r.option(4, |r| {
        Ok(Bleed {
            pending: r.finite()?,
            next_at: r.u32()?,
            credit: r.option(1, |r| r.actor())?,
        })
    })?;
    let burnt = r.finite()?;
    let bleed_drained = r.finite()?;
    let hit_damaged = r.finite()?;
    let deadlines = Deadlines {
        skill_ready_at: r.u32()?,
        weapon_ready_at: r.u32()?,
        transit_ready_at: r.u32()?,
    };
    let mut statuses = BTreeMap::new();
    for status in STATUSES {
        let window = r.option(2, |r| {
            Ok(Window {
                active_from: r.u32()?,
                expires_at: r.u32()?,
            })
        })?;
        if let Some(window) = window {
            statuses.insert(status, window);
        }
    }
    let item = r.u64()?;
    let projector = if item == 0 {
        r.skip(3)?;
        None
    } else {
        let Ok(item) = u32::try_from(item - 1) else {
            return r.fail("invalid projector item ID");
        };
        Some(projector::Projector {
            item: ItemId(item),
            phase: r.pick(&PROJECTOR_PHASES)?,
            ready_at: r.u32()?,
            shield: r.finite()?,
        })
    };
    let dash = r.option(3, |r| {
        Ok(Dash {
            window: Window {
                active_from: r.u32()?,
                expires_at: r.u32()?,
            },
            aim: r.finite()?,
        })
    })?;
    let actor = Actor {
        presence,
        kit,
        level,
        kills,
        vitals: Vitals {
            bleed,
            burnt,
            bleed_drained,
            hit_damaged,
            ..Vitals::new(Pool::new(hp, max_hp), Pool::new(shield, max_shield))
        },
        aim,
        sneak,
        view_lag,
        inventory,
        projector,
        dash,
        channel,
        respawn_at,
        transit,
        bot,
        aggression,
        deadlines,
        statuses,
    };
    Ok((id, actor))
}

fn put_item(w: &mut Vec<f64>, id: ItemId, item: &GroundItem) {
    let start = w.len();
    w.int(id.0);
    put_loot(w, item.loot);
    put_option(w, 1, item.lineage, |w, lineage| w.int(lineage.0));
    put_option(w, 2, item.unplaced_at, |w, at| w.point(at));
    put_option(w, 1, item.dropped_by, |w, actor| w.actor(actor));
    w.int(item.pickup_ready_at);
    put_option(w, 1, item.building, |w, slot| w.int(slot));
    debug_assert_eq!(w.len() - start, ITEM_STRIDE);
}

fn get_item(r: &mut Reader) -> Result<(ItemId, GroundItem)> {
    let id = ItemId(r.u32()?);
    let item = GroundItem {
        loot: get_loot(r)?,
        lineage: r.option(1, |r| Ok(ItemId(r.u32()?)))?,
        unplaced_at: r.option(2, |r| r.point())?,
        dropped_by: r.option(1, |r| r.actor())?,
        pickup_ready_at: r.u32()?,
        building: r.option(1, |r| r.u32())?,
    };
    Ok((id, item))
}

fn put_projectile(w: &mut Vec<f64>, id: ProjectileId, p: &Projectile) {
    w.int(id.0);
    w.entity(p.source);
    w.point(p.position);
    w.point(p.velocity);
    w.push(p.damage);
    w.push(p.bleed);
    w.int(p.active_from);
    w.int(p.expires_at);
    put_option(w, 1, p.tool.as_ref(), |w, tool| put_pick(w, &TOOLS, tool));
}

fn get_projectile(r: &mut Reader) -> Result<(ProjectileId, Projectile)> {
    Ok((
        ProjectileId(r.u32()?),
        Projectile {
            source: r.entity()?,
            position: r.point()?,
            velocity: r.point()?,
            damage: r.finite()?,
            bleed: r.finite()?,
            active_from: r.u32()?,
            expires_at: r.u32()?,
            tool: r.option(1, |r| r.pick(&TOOLS))?,
        },
    ))
}

fn put_blood(w: &mut Vec<f64>, id: BloodId, b: &Blood) {
    w.int(id.0);
    w.point(b.from);
    w.point(b.at);
    w.int(b.thrown);
    w.int(b.landed);
    w.int(b.until);
    w.push(b.radius);
}

fn get_blood(r: &mut Reader) -> Result<(BloodId, Blood)> {
    Ok((
        BloodId(r.u32()?),
        Blood {
            from: r.point()?,
            at: r.point()?,
            thrown: r.u32()?,
            landed: r.u32()?,
            until: r.u32()?,
            radius: r.finite()?,
        },
    ))
}

fn put_hook(w: &mut Vec<f64>, id: HookId, hook: &Hook) {
    w.int(id.0);
    w.actor(hook.owner);
    let start = w.len();
    match hook.phase {
        HookPhase::Flying {
            position,
            direction,
            travelled,
        } => {
            w.int(0u32);
            w.point(position);
            w.point(direction);
            w.push(travelled);
        }
        HookPhase::Pulling { target, length } => {
            w.int(1u32);
            w.actor(target);
            w.push(length);
        }
        HookPhase::GrappleFlying {
            position,
            aim,
            travelled,
            item,
        } => {
            w.int(2u32);
            w.point(position);
            w.extend([aim, travelled]);
            w.int(item.0);
        }
        HookPhase::Anchored {
            point,
            length,
            item,
        } => {
            w.int(3u32);
            w.point(point);
            w.push(length);
            w.int(item.0);
        }
    }
    w.pad_to(start + 6);
    w.int(hook.expires_at);
}

fn get_hook(r: &mut Reader) -> Result<(HookId, Hook)> {
    let id = HookId(r.u32()?);
    let owner = r.actor()?;
    let tag = r.u32()?;
    let phase = r.padded(5, |r| {
        Ok(match tag {
            0 => HookPhase::Flying {
                position: r.point()?,
                direction: r.point()?,
                travelled: r.finite()?,
            },
            1 => HookPhase::Pulling {
                target: r.actor()?,
                length: r.finite()?,
            },
            2 => HookPhase::GrappleFlying {
                position: r.point()?,
                aim: r.finite()?,
                travelled: r.finite()?,
                item: ItemId(r.u32()?),
            },
            3 => HookPhase::Anchored {
                point: r.point()?,
                length: r.finite()?,
                item: ItemId(r.u32()?),
            },
            _ => return r.fail("unknown hook phase"),
        })
    })?;
    Ok((
        id,
        Hook {
            owner,
            phase,
            expires_at: r.u32()?,
        },
    ))
}

fn put_gate(w: &mut Vec<f64>, id: GateId, gate: &Gate) {
    w.int(id.0);
    w.flag(gate.open);
    w.flag(gate.locked);
    w.flag(gate.door);
    w.point(gate.position);
    put_option(w, 1, gate.building, |w, slot| w.int(slot));
}

fn get_gate(r: &mut Reader) -> Result<(GateId, Gate)> {
    Ok((
        GateId(r.u32()?),
        Gate {
            open: r.bool()?,
            locked: r.bool()?,
            door: r.bool()?,
            position: r.point()?,
            building: r.option(1, |r| r.u32())?,
        },
    ))
}

fn put_trap(w: &mut Vec<f64>, id: TrapId, trap: &Trap) {
    w.int(id.0);
    w.point(trap.position);
    w.push(trap.heading);
    w.int(trap.ready_at);
    let start = w.len();
    match trap.kind {
        TrapKind::Mine { spent } => {
            w.int(0u32);
            w.flag(spent);
        }
        TrapKind::Turret { aiming } => {
            w.int(1u32);
            w.flag(aiming);
        }
        TrapKind::Flame {
            offset,
            warning,
            firing,
        } => {
            w.int(2u32);
            w.int(offset);
            w.flag(warning);
            w.flag(firing);
        }
        TrapKind::Spider { home, target } => {
            w.int(3u32);
            w.point(home);
            put_option(w, 1, target, |w, actor| w.actor(actor));
        }
    }
    w.pad_to(start + 5);
}

fn get_trap(r: &mut Reader) -> Result<(TrapId, Trap)> {
    let id = TrapId(r.u32()?);
    let position = r.point()?;
    let heading = r.finite()?;
    let ready_at = r.u32()?;
    let tag = r.u32()?;
    let kind = r.padded(4, |r| {
        Ok(match tag {
            0 => TrapKind::Mine { spent: r.bool()? },
            1 => TrapKind::Turret { aiming: r.bool()? },
            2 => TrapKind::Flame {
                offset: r.u32()?,
                warning: r.bool()?,
                firing: r.bool()?,
            },
            3 => TrapKind::Spider {
                home: r.point()?,
                target: r.option(1, |r| r.actor())?,
            },
            _ => return r.fail("unknown trap kind"),
        })
    })?;
    Ok((
        id,
        Trap {
            position,
            heading,
            ready_at,
            kind,
        },
    ))
}

fn put_station(w: &mut Vec<f64>, id: StationId, station: &Station) {
    w.int(id.0);
    put_pick(w, &STATION_KINDS, &station.kind);
    w.point(station.position);
}

fn get_station(r: &mut Reader) -> Result<(StationId, Station)> {
    Ok((
        StationId(r.u32()?),
        Station {
            kind: r.pick(&STATION_KINDS)?,
            position: r.point()?,
        },
    ))
}

const CONTAINER_KINDS: [ContainerKind; 3] = [
    ContainerKind::GunCase,
    ContainerKind::StarredCase,
    ContainerKind::AmmoCanister,
];

fn put_container(w: &mut Vec<f64>, id: ContainerId, container: &Container) {
    w.int(id.0);
    if let ContainerKind::Trunk { at, normal, common } = container.kind {
        w.int(3_u32);
        w.point(at);
        w.point(normal);
        w.flag(common);
    } else {
        put_pick(w, &CONTAINER_KINDS, &container.kind);
    }
    w.flag(container.opened);
    w.extend(container.roll.weights);
    put_text(w, &container.roll.key);
    w.size(container.roll.labels.len());
    for label in &container.roll.labels {
        put_text(w, label);
    }
}

fn get_container(r: &mut Reader) -> Result<(ContainerId, Container)> {
    let id = ContainerId(r.u32()?);
    let tag = r.u32()? as usize;
    let kind = if tag == 3 {
        let at = r.point()?;
        let normal = r.point()?;
        if ![[1., 0.], [-1., 0.], [0., 1.], [0., -1.]].contains(&normal) {
            return r.fail("invalid trunk normal");
        }
        ContainerKind::Trunk {
            at,
            normal,
            common: r.bool()?,
        }
    } else if let Some(&kind) = CONTAINER_KINDS.get(tag) {
        kind
    } else {
        return r.fail("unknown tag");
    };
    let opened = r.bool()?;
    let mut weights = [0.0; 6];
    for weight in &mut weights {
        *weight = r.finite()?;
        if *weight < 0.0 {
            return r.fail("negative tier weight");
        }
    }
    let key = get_text(r)?;
    // The key goes into the draw's JSON text unescaped, so it is printable ASCII without a quote or backslash.
    if key.is_empty()
        || !key
            .bytes()
            .all(|b| (0x20..0x7f).contains(&b) && b != b'"' && b != 0x5c)
    {
        return r.fail("invalid container key");
    }
    let count = r.count(1)?;
    let labels = (0..count)
        .map(|_| get_text(r))
        .collect::<Result<Vec<_>>>()?;
    Ok((
        id,
        Container {
            kind,
            opened,
            roll: ContainerRoll {
                key,
                weights,
                labels,
            },
        },
    ))
}

fn put_channel_target(w: &mut Vec<f64>, target: ChannelTarget) {
    match target {
        ChannelTarget::Station(id) => {
            w.int(0u32);
            w.int(id.0);
        }
        ChannelTarget::Exit(index) => {
            w.int(1u32);
            w.int(index);
        }
        ChannelTarget::Kit => {
            w.int(2u32);
            w.int(0u32);
        }
    }
}

fn get_channel_target(r: &mut Reader) -> Result<ChannelTarget> {
    match r.u32()? {
        0 => Ok(ChannelTarget::Station(StationId(r.u32()?))),
        1 => Ok(ChannelTarget::Exit(r.u32()?)),
        2 => {
            r.skip(1)?;
            Ok(ChannelTarget::Kit)
        }
        _ => r.fail("invalid channel target tag"),
    }
}

fn put_exits(w: &mut Vec<f64>, exits: &[Extraction]) {
    w.size(exits.len());
    for exit in exits {
        w.point(exit.position);
        w.int(exit.slots);
    }
}

fn get_exits(r: &mut Reader) -> Result<Vec<Extraction>> {
    let count = r.count(EXTRACTION_WORDS)?;
    (0..count)
        .map(|_| {
            Ok(Extraction {
                position: r.point()?,
                slots: r.u32()?,
            })
        })
        .collect()
}

/// A section of table rows: a count, then each record.
fn put_table<K: Copy, V>(
    w: &mut Vec<f64>,
    table: &BTreeMap<K, V>,
    put: impl Fn(&mut Vec<f64>, K, &V),
) {
    w.size(table.len());
    for (&id, record) in table {
        put(w, id, record);
    }
}

fn get_table<K: Ord, V>(
    r: &mut Reader,
    stride: usize,
    get: impl Fn(&mut Reader) -> Result<(K, V)>,
) -> Result<BTreeMap<K, V>> {
    let count = r.count(stride)?;
    let mut table = BTreeMap::new();
    for _ in 0..count {
        let (id, record) = get(r)?;
        if table.insert(id, record).is_some() {
            return r.fail("duplicate row ID");
        }
    }
    Ok(table)
}

pub const BARREL_STRIDE: usize = 6;

fn put_barrel(w: &mut Vec<f64>, id: u32, barrel: &Barrel) {
    w.int(id);
    put_option(w, 1, barrel.fuse, |w, fuse| w.int(fuse));
    put_option(w, 2, barrel.igniter, |w, entity| w.entity(entity));
}

fn get_barrel(r: &mut Reader) -> Result<(u32, Barrel)> {
    Ok((
        r.u32()?,
        Barrel {
            fuse: r.option(1, |r| r.u32())?,
            igniter: r.option(2, |r| r.entity())?,
        },
    ))
}

/// The state tables, in the order the module documentation gives.
pub fn put_state(w: &mut Vec<f64>, state: &State) {
    put_table(w, &state.actors, put_actor);
    put_table(w, &state.items, put_item);
    put_table(w, &state.projectiles, put_projectile);
    put_table(w, &state.hooks, put_hook);
    put_table(w, &state.gates, put_gate);
    put_table(w, &state.traps, put_trap);
    put_table(w, &state.stations, put_station);
    put_table(w, &state.containers, put_container);
    put_table(w, &state.barrels, put_barrel);
    put_exits(w, &state.exits);
    w.size(state.sensors.len());
    for &sensor in &state.sensors {
        w.point(sensor);
    }
    put_option(w, 1, state.hazard_x, |w, x| w.push(x));
    put_table(w, &state.blood, put_blood);
    w.int(state.blood_thrown);
}

pub fn get_state(r: &mut Reader) -> Result<State> {
    let actors = get_table(r, ACTOR_STRIDE, get_actor)?;
    let items = get_table(r, ITEM_STRIDE, get_item)?;
    let projectiles = get_table(r, PROJECTILE_STRIDE, get_projectile)?;
    let hooks = get_table(r, HOOK_STRIDE, get_hook)?;
    let gates = get_table(r, GATE_STRIDE, get_gate)?;
    let traps = get_table(r, TRAP_STRIDE, get_trap)?;
    let stations = get_table(r, STATION_STRIDE, get_station)?;
    let containers = get_table(r, CONTAINER_MIN_STRIDE, get_container)?;
    let barrels = get_table(r, BARREL_STRIDE, get_barrel)?;
    let exits = get_exits(r)?;
    let count = r.count(2)?;
    let sensors = (0..count).map(|_| r.point()).collect::<Result<Vec<_>>>()?;
    Ok(State {
        actors,
        items,
        projectiles,
        hooks,
        gates,
        traps,
        stations,
        containers,
        barrels,
        exits,
        sensors,
        hazard_x: r.option(1, |r| r.finite())?,
        blood: get_table(r, BLOOD_STRIDE, get_blood)?,
        blood_thrown: r.u32()?,
    })
}

fn put_poses(w: &mut Vec<f64>, poses: &BTreeMap<BodyId, Pose>) {
    w.size(poses.len());
    for (&body, pose) in poses {
        w.body(body);
        w.point(pose.at);
        w.push(pose.angle);
        w.point(pose.velocity);
        w.push(pose.spin);
        w.flag(pose.sleeping);
    }
}

fn get_poses(r: &mut Reader) -> Result<BTreeMap<BodyId, Pose>> {
    let count = r.count(POSE_STRIDE)?;
    let mut poses = BTreeMap::new();
    for _ in 0..count {
        let body = r.body()?;
        let pose = Pose {
            at: r.point()?,
            angle: r.finite()?,
            velocity: r.point()?,
            spin: r.finite()?,
            sleeping: r.bool()?,
        };
        poses.insert(body, pose);
    }
    Ok(poses)
}

pub fn put_snapshot(w: &mut Vec<f64>, snapshot: &Snapshot) {
    w.int(snapshot.tick);
    put_state(w, &snapshot.state);
    put_poses(w, &snapshot.poses);
}

pub fn get_snapshot(r: &mut Reader) -> Result<Snapshot> {
    Ok(Snapshot {
        tick: r.u32()?,
        state: get_state(r)?,
        poses: get_poses(r)?,
    })
}

// ---- Changes and events

fn put_rejection(w: &mut Vec<f64>, reason: Rejection) {
    let start = w.len();
    match reason {
        Rejection::SkillCooldown => w.int(0u32),
        Rejection::HookCapacity => w.int(1u32),
        Rejection::Drop => w.int(2u32),
        Rejection::DropAmmo(family) => {
            w.int(3u32);
            put_pick(w, &FAMILIES, &family);
        }
        Rejection::Reload => w.int(4u32),
        Rejection::SelectSlot => w.int(5u32),
        Rejection::MoveSlot => w.int(6u32),
        Rejection::Pickup(item) => {
            w.int(7u32);
            w.int(item.0);
        }
        Rejection::Swap(item) => {
            w.int(8u32);
            w.int(item.0);
        }
        Rejection::Interaction(target) => {
            w.int(9u32);
            put_option(w, 2, target, put_target);
        }
        Rejection::GateLocked(gate) => {
            w.int(10u32);
            w.int(gate.0);
        }
        Rejection::GateOccupied(gate) => {
            w.int(11u32);
            w.int(gate.0);
        }
        Rejection::GateContested(gate) => {
            w.int(12u32);
            w.int(gate.0);
        }
        Rejection::Transit(station) => {
            w.int(13u32);
            w.int(station.0);
        }
    }
    w.pad_to(start + 4);
}

fn get_rejection(r: &mut Reader) -> Result<Rejection> {
    let tag = r.u32()?;
    r.padded(3, |r| {
        Ok(match tag {
            0 => Rejection::SkillCooldown,
            1 => Rejection::HookCapacity,
            2 => Rejection::Drop,
            3 => Rejection::DropAmmo(r.pick(&FAMILIES)?),
            4 => Rejection::Reload,
            5 => Rejection::SelectSlot,
            6 => Rejection::MoveSlot,
            7 => Rejection::Pickup(ItemId(r.u32()?)),
            8 => Rejection::Swap(ItemId(r.u32()?)),
            9 => Rejection::Interaction(r.option(2, get_target)?),
            10 => Rejection::GateLocked(GateId(r.u32()?)),
            11 => Rejection::GateOccupied(GateId(r.u32()?)),
            12 => Rejection::GateContested(GateId(r.u32()?)),
            13 => Rejection::Transit(StationId(r.u32()?)),
            _ => return r.fail("unknown rejection tag"),
        })
    })
}

fn put_fact(w: &mut Vec<f64>, fact: Fact) {
    let start = w.len();
    match fact {
        Fact::Hit { source, target } => {
            w.int(0u32);
            w.entity(source);
            w.actor(target);
        }
        Fact::Rejected { actor, reason } => {
            w.int(1u32);
            w.actor(actor);
            put_rejection(w, reason);
        }
        Fact::Eliminated { actor } => {
            w.int(2u32);
            w.actor(actor);
        }
        Fact::Respawned { actor } => {
            w.int(3u32);
            w.actor(actor);
        }
        Fact::KillCredited { actor, target } => {
            w.int(4u32);
            w.actor(actor);
            w.actor(target);
        }
        Fact::Assisted { actor, target } => {
            w.int(5u32);
            w.actor(actor);
            w.actor(target);
        }
        Fact::KillRewarded { actor } => {
            w.int(6u32);
            w.actor(actor);
        }
        Fact::Placed { source, placed } => {
            w.int(7u32);
            w.entity(source);
            w.entity(placed);
        }
        Fact::Boosted { actor } => {
            w.int(8u32);
            w.actor(actor);
        }
        Fact::ShotFired { actor, weapon } => {
            w.int(9u32);
            w.actor(actor);
            put_pick(w, &WEAPONS, &weapon);
        }
        Fact::ReloadStarted { actor, ready_at } => {
            w.int(10u32);
            w.actor(actor);
            w.int(ready_at);
        }
        Fact::Reloaded {
            actor,
            weapon,
            rounds,
        } => {
            w.int(11u32);
            w.actor(actor);
            put_pick(w, &WEAPONS, &weapon);
            w.int(rounds);
        }
        Fact::Pickup { actor, item, count } => {
            w.int(12u32);
            w.actor(actor);
            w.int(item.0);
            w.int(count);
        }
        Fact::Escaped {
            actor,
            cell,
            exit,
            slots,
            remaining,
        } => {
            w.int(13u32);
            w.actor(actor);
            w.int(cell.0);
            w.int(exit);
            w.int(slots);
            w.int(remaining);
        }
        Fact::ChannelStarted { actor, target } | Fact::ChannelStopped { actor, target } => {
            w.int(if matches!(fact, Fact::ChannelStarted { .. }) {
                14u32
            } else {
                15
            });
            w.actor(actor);
            put_channel_target(w, target);
        }
        Fact::CellCharged { actor, station }
        | Fact::TransitDeparted {
            actor,
            destination: station,
        }
        | Fact::TransitLanded {
            actor,
            destination: station,
        } => {
            w.int(match fact {
                Fact::CellCharged { .. } => 16u32,
                Fact::TransitDeparted { .. } => 19,
                _ => 20,
            });
            w.actor(actor);
            w.int(station.0);
        }
        Fact::GateChanged { actor, gate, open } => {
            w.int(17u32);
            w.actor(actor);
            w.int(gate.0);
            w.flag(open);
        }
        Fact::GateObserved {
            actor,
            gate,
            open,
            locked,
        } => {
            w.int(18u32);
            w.actor(actor);
            w.int(gate.0);
            w.flag(open);
            w.flag(locked);
        }
        Fact::UtilityUsed { actor, utility } => {
            w.int(21u32);
            w.actor(actor);
            put_pick(w, &UTILITIES, &utility);
        }
        Fact::MeleeSwung { actor } => {
            w.int(22u32);
            w.actor(actor);
        }
        Fact::WardenPulsed { actor } => {
            w.int(23u32);
            w.actor(actor);
        }
        Fact::SpecterScanned { actor } => {
            w.int(24u32);
            w.actor(actor);
        }
        Fact::HookFired { owner } => {
            w.int(25u32);
            w.actor(owner);
        }
        Fact::HookAttached { owner, target } => {
            w.int(26u32);
            w.actor(owner);
            w.actor(target);
        }
        Fact::HookReleased { owner, reason } => {
            w.int(27u32);
            w.actor(owner);
            put_pick(w, &RELEASES, &reason);
        }
        Fact::MineExploded { trap } => {
            w.int(28u32);
            w.int(trap.0);
        }
        Fact::SpiderGrappled { trap, target, at } => {
            w.int(29u32);
            w.int(trap.0);
            w.actor(target);
            w.point(at.position());
        }
        Fact::Heard {
            listener,
            at,
            until,
        } => {
            w.int(30u32);
            w.actor(listener);
            w.point(at.position());
            w.int(until);
        }
        Fact::Contact(contact) => {
            w.int(31u32);
            w.int(contact.substep);
            w.body(contact.a);
            w.body(contact.b);
            put_pick(w, &CONTACTS, &contact.kind);
        }
        Fact::ContainerOpened { actor, container } => {
            w.int(33u32);
            w.actor(actor);
            w.int(container.0);
        }
        Fact::ShieldCracked { actor, cell } => {
            w.int(34u32);
            w.actor(actor);
            w.int(cell.0);
        }
        Fact::StunPulse { actor, cell } => {
            w.int(35u32);
            w.actor(actor);
            w.int(cell.0);
        }
        Fact::Dashed { actor } => {
            w.int(36u32);
            w.actor(actor);
        }
        Fact::ThrowableDetonated { actor, tool, at } => {
            w.int(37u32);
            w.actor(actor);
            put_pick(w, &TOOLS, &tool);
            w.point(at.position());
        }
        Fact::BarrelExploded { prop, at, radius } => {
            w.int(38u32);
            w.int(prop);
            w.point(at.position());
            w.int(radius);
        }
        Fact::Finished => w.int(32u32),
    }
    w.pad_to(start + 1 + FACT_PAYLOAD);
}

fn get_fact(r: &mut Reader) -> Result<Fact> {
    let tag = r.u32()?;
    r.padded(FACT_PAYLOAD, |r| {
        Ok(match tag {
            0 => Fact::Hit {
                source: r.entity()?,
                target: r.actor()?,
            },
            1 => Fact::Rejected {
                actor: r.actor()?,
                reason: get_rejection(r)?,
            },
            2 => Fact::Eliminated { actor: r.actor()? },
            3 => Fact::Respawned { actor: r.actor()? },
            4 => Fact::KillCredited {
                actor: r.actor()?,
                target: r.actor()?,
            },
            5 => Fact::Assisted {
                actor: r.actor()?,
                target: r.actor()?,
            },
            6 => Fact::KillRewarded { actor: r.actor()? },
            7 => Fact::Placed {
                source: r.entity()?,
                placed: r.entity()?,
            },
            8 => Fact::Boosted { actor: r.actor()? },
            9 => Fact::ShotFired {
                actor: r.actor()?,
                weapon: r.pick(&WEAPONS)?,
            },
            10 => Fact::ReloadStarted {
                actor: r.actor()?,
                ready_at: r.u32()?,
            },
            11 => Fact::Reloaded {
                actor: r.actor()?,
                weapon: r.pick(&WEAPONS)?,
                rounds: r.u32()?,
            },
            12 => Fact::Pickup {
                actor: r.actor()?,
                item: ItemId(r.u32()?),
                count: r.u32()?,
            },
            13 => Fact::Escaped {
                actor: r.actor()?,
                cell: ItemId(r.u32()?),
                exit: r.u32()?,
                slots: r.u32()?,
                remaining: r.u32()?,
            },
            14 => Fact::ChannelStarted {
                actor: r.actor()?,
                target: get_channel_target(r)?,
            },
            15 => Fact::ChannelStopped {
                actor: r.actor()?,
                target: get_channel_target(r)?,
            },
            16 => Fact::CellCharged {
                actor: r.actor()?,
                station: StationId(r.u32()?),
            },
            17 => Fact::GateChanged {
                actor: r.actor()?,
                gate: GateId(r.u32()?),
                open: r.bool()?,
            },
            18 => Fact::GateObserved {
                actor: r.actor()?,
                gate: GateId(r.u32()?),
                open: r.bool()?,
                locked: r.bool()?,
            },
            19 => Fact::TransitDeparted {
                actor: r.actor()?,
                destination: StationId(r.u32()?),
            },
            20 => Fact::TransitLanded {
                actor: r.actor()?,
                destination: StationId(r.u32()?),
            },
            21 => Fact::UtilityUsed {
                actor: r.actor()?,
                utility: r.pick(&UTILITIES)?,
            },
            22 => Fact::MeleeSwung { actor: r.actor()? },
            23 => Fact::WardenPulsed { actor: r.actor()? },
            24 => Fact::SpecterScanned { actor: r.actor()? },
            25 => Fact::HookFired { owner: r.actor()? },
            26 => Fact::HookAttached {
                owner: r.actor()?,
                target: r.actor()?,
            },
            27 => Fact::HookReleased {
                owner: r.actor()?,
                reason: r.pick(&RELEASES)?,
            },
            28 => Fact::MineExploded {
                trap: TrapId(r.u32()?),
            },
            29 => Fact::SpiderGrappled {
                trap: TrapId(r.u32()?),
                target: r.actor()?,
                at: r.point()?.into(),
            },
            30 => Fact::Heard {
                listener: r.actor()?,
                at: r.point()?.into(),
                until: r.u32()?,
            },
            31 => Fact::Contact(Contact {
                substep: r.u8()?,
                a: r.body()?,
                b: r.body()?,
                kind: r.pick(&CONTACTS)?,
            }),
            32 => Fact::Finished,
            33 => Fact::ContainerOpened {
                actor: r.actor()?,
                container: ContainerId(r.u32()?),
            },
            34 => Fact::ShieldCracked {
                actor: r.actor()?,
                cell: ItemId(r.u32()?),
            },
            35 => Fact::StunPulse {
                actor: r.actor()?,
                cell: ItemId(r.u32()?),
            },
            36 => Fact::Dashed { actor: r.actor()? },
            37 => Fact::ThrowableDetonated {
                actor: r.actor()?,
                tool: r.pick(&TOOLS)?,
                at: r.point()?.into(),
            },
            38 => Fact::BarrelExploded {
                prop: r.u32()?,
                at: r.point()?.into(),
                radius: r.u32()?,
            },
            _ => return r.fail("unknown fact tag"),
        })
    })
}

fn put_event(w: &mut Vec<f64>, event: &Event) {
    w.int(event.id);
    w.int(event.tick);
    put_fact(w, event.fact);
}

fn get_event(r: &mut Reader) -> Result<Event> {
    Ok(Event {
        id: r.u64()?,
        tick: r.u32()?,
        fact: get_fact(r)?,
    })
}

pub fn put_changes(w: &mut Vec<f64>, changes: &Changes) {
    put_table(w, &changes.actors, put_actor);
    put_table(w, &changes.items, put_item);
    put_table(w, &changes.projectiles, put_projectile);
    put_table(w, &changes.hooks, put_hook);
    put_table(w, &changes.gates, put_gate);
    put_table(w, &changes.traps, put_trap);
    put_table(w, &changes.containers, put_container);
    put_table(w, &changes.barrels, put_barrel);
    put_exits(w, &changes.exits);
    put_option(w, 1, changes.hazard_x, |w, x| w.push(x));
    put_table(w, &changes.blood, put_blood);
    w.size(changes.removed.len());
    for &entity in &changes.removed {
        w.entity(entity);
    }
    put_poses(w, &changes.poses);
    w.size(changes.events.len());
    for event in &changes.events {
        put_event(w, event);
    }
}

pub fn get_changes(r: &mut Reader) -> Result<Changes> {
    let actors = get_table(r, ACTOR_STRIDE, get_actor)?;
    let items = get_table(r, ITEM_STRIDE, get_item)?;
    let projectiles = get_table(r, PROJECTILE_STRIDE, get_projectile)?;
    let hooks = get_table(r, HOOK_STRIDE, get_hook)?;
    let gates = get_table(r, GATE_STRIDE, get_gate)?;
    let traps = get_table(r, TRAP_STRIDE, get_trap)?;
    let containers = get_table(r, CONTAINER_MIN_STRIDE, get_container)?;
    let barrels = get_table(r, BARREL_STRIDE, get_barrel)?;
    let exits = get_exits(r)?;
    let hazard_x = r.option(1, |r| r.finite())?;
    let blood = get_table(r, BLOOD_STRIDE, get_blood)?;
    let count = r.count(2)?;
    let removed = (0..count).map(|_| r.entity()).collect::<Result<Vec<_>>>()?;
    let poses = get_poses(r)?;
    let count = r.count(EVENT_STRIDE)?;
    let events = (0..count)
        .map(|_| get_event(r))
        .collect::<Result<Vec<_>>>()?;
    Ok(Changes {
        actors,
        items,
        projectiles,
        hooks,
        gates,
        traps,
        containers,
        barrels,
        exits,
        hazard_x,
        blood,
        removed,
        poses,
        events,
    })
}

// ---- Inbound

fn put_target(w: &mut Vec<f64>, target: Target) {
    let (tag, id) = match target {
        Target::Extraction => (0u32, 0),
        Target::Station(id) => (1, id.0),
        Target::Gate(id) => (2, id.0),
        Target::Item(id) => (3, id.0),
        Target::Unresolved => (4, 0),
        Target::Container(id) => (5, id.0),
    };
    w.int(tag);
    w.int(id);
}

fn get_target(r: &mut Reader) -> Result<Target> {
    let tag = r.u32()?;
    let id = r.u32()?;
    Ok(match tag {
        0 => Target::Extraction,
        1 => Target::Station(StationId(id)),
        2 => Target::Gate(GateId(id)),
        3 => Target::Item(ItemId(id)),
        4 => Target::Unresolved,
        5 => Target::Container(ContainerId(id)),
        _ => return r.fail("unknown target tag"),
    })
}

fn put_input(w: &mut Vec<f64>, input: &Input) {
    let start = w.len();
    w.point(input.movement);
    put_option(w, 1, input.aim, |w, aim| w.push(aim));
    w.flag(input.sneak);
    w.flag(input.attack);
    put_option(w, 1, input.utility_slot, |w, slot| w.int(slot));
    w.flag(input.skill);
    w.flag(input.interact);
    put_option(w, 2, input.target, put_target);
    put_option(w, 1, input.slot, |w, slot| w.int(slot));
    put_option(w, 2, input.move_slot, |w, (from, to)| {
        w.int(from);
        w.int(to);
    });
    put_option(w, 2, input.drop, |w, drop| match drop {
        DropSlot::Selected => {
            w.int(0u32);
            w.int(0u32);
        }
        DropSlot::Slot(slot) => {
            w.int(1u32);
            w.int(slot);
        }
    });
    w.flag(input.reload);
    put_option(w, 2, input.drop_ammo, |w, (family, count)| {
        put_pick(w, &FAMILIES, &family);
        w.int(count);
    });
    put_option(w, 1, input.transit, |w, station| w.int(station.0));
    debug_assert_eq!(w.len() - start, INPUT_WORDS);
}

fn get_input(r: &mut Reader) -> Result<Input> {
    Ok(Input {
        movement: r.point()?,
        aim: r.option(1, |r| r.finite())?,
        sneak: r.bool()?,
        attack: r.bool()?,
        utility_slot: r.option(1, |r| r.u8())?,
        skill: r.bool()?,
        interact: r.bool()?,
        target: r.option(2, get_target)?,
        slot: r.option(1, |r| r.u8())?,
        move_slot: r.option(2, |r| Ok((r.u8()?, r.u8()?)))?,
        drop: r.option(2, |r| {
            let tag = r.u32()?;
            let slot = r.u8()?;
            Ok(match tag {
                0 => DropSlot::Selected,
                1 => DropSlot::Slot(slot),
                _ => return r.fail("unknown drop tag"),
            })
        })?,
        reload: r.bool()?,
        drop_ammo: r.option(2, |r| Ok((r.pick(&FAMILIES)?, r.u32()?)))?,
        transit: r.option(1, |r| Ok(StationId(r.u32()?)))?,
    })
}

pub fn put_inbound(w: &mut Vec<f64>, inbound: &Inbound) {
    let start = w.len();
    match inbound {
        Inbound::Command(command) => {
            w.int(0u32);
            w.actor(command.actor);
            put_pick(w, &SOURCES, &command.source);
            w.int(command.tick);
            w.int(command.seq);
            put_input(w, &command.input);
        }
        Inbound::Observation(observation) => {
            w.int(1u32);
            match *observation {
                Observation::ViewLag { actor, ticks } => {
                    w.int(0u32);
                    w.actor(actor);
                    w.int(ticks);
                }
                Observation::InputLead { actor, ticks } => {
                    w.int(1u32);
                    w.actor(actor);
                    w.int(ticks);
                }
                Observation::Join {
                    actor,
                    kit,
                    bot_label,
                } => {
                    w.int(2u32);
                    w.actor(actor);
                    put_option(w, 1, kit, |w, kit| put_pick(w, &KITS, &kit));
                    put_option(w, 2, bot_label, |w, (rank, opportunistic)| {
                        w.size(rank);
                        w.flag(opportunistic);
                    });
                }
                Observation::Leave { actor } => {
                    w.int(3u32);
                    w.actor(actor);
                }
                Observation::Teleport { body, to } => {
                    w.int(4u32);
                    w.body(body);
                    w.point(to);
                }
                Observation::Arrive { actor, at, aim } => {
                    w.int(5u32);
                    w.actor(actor);
                    w.point(at);
                    w.push(aim);
                }
                Observation::Depart { actor } => {
                    w.int(6u32);
                    w.actor(actor);
                }
            }
        }
        Inbound::Carried(carried) => {
            w.int(2u32);
            match *carried {
                Carried::Impulse { body, impulse } => {
                    w.int(0u32);
                    w.body(body);
                    w.point(impulse);
                }
                Carried::KillReward { actor } => {
                    w.int(1u32);
                    w.actor(actor);
                }
                Carried::GateObserved {
                    actor,
                    gate,
                    open,
                    locked,
                } => {
                    w.int(2u32);
                    w.actor(actor);
                    w.int(gate.0);
                    w.flag(open);
                    w.flag(locked);
                }
            }
        }
    }
    w.pad_to(start + INBOUND_STRIDE);
}

pub fn get_inbound(r: &mut Reader) -> Result<Inbound> {
    let tag = r.u32()?;
    r.padded(INBOUND_STRIDE - 1, |r| {
        Ok(match tag {
            0 => Inbound::Command(Command {
                actor: r.actor()?,
                source: r.pick(&SOURCES)?,
                tick: r.u32()?,
                seq: r.u64()?,
                input: get_input(r)?,
            }),
            1 => Inbound::Observation(match r.u32()? {
                0 => Observation::ViewLag {
                    actor: r.actor()?,
                    ticks: r.u32()?,
                },
                1 => Observation::InputLead {
                    actor: r.actor()?,
                    ticks: r.u32()?,
                },
                2 => Observation::Join {
                    actor: r.actor()?,
                    kit: r.option(1, |r| r.pick(&KITS))?,
                    bot_label: r.option(2, |r| Ok((r.u32()? as usize, r.bool()?)))?,
                },
                3 => Observation::Leave { actor: r.actor()? },
                4 => Observation::Teleport {
                    body: r.body()?,
                    to: r.point()?,
                },
                5 => Observation::Arrive {
                    actor: r.actor()?,
                    at: r.point()?,
                    aim: r.finite()?,
                },
                6 => Observation::Depart { actor: r.actor()? },
                _ => return r.fail("unknown observation tag"),
            }),
            2 => Inbound::Carried(match r.u32()? {
                0 => Carried::Impulse {
                    body: r.body()?,
                    impulse: r.point()?,
                },
                1 => Carried::KillReward { actor: r.actor()? },
                2 => Carried::GateObserved {
                    actor: r.actor()?,
                    gate: GateId(r.u32()?),
                    open: r.bool()?,
                    locked: r.bool()?,
                },
                _ => return r.fail("unknown carried tag"),
            }),
            _ => return r.fail("unknown inbound tag"),
        })
    })
}

// ---- Discontinuities, discovery, memory and cues

pub fn put_discontinuity(w: &mut Vec<f64>, marker: Discontinuity) {
    let (tag, body, request) = match marker {
        Discontinuity::Placed(body) => (0u32, body, 0),
        Discontinuity::Warped(body) => (1, body, 0),
        Discontinuity::Removed(body) => (2, body, 0),
        Discontinuity::DevWarped { body, request } => (3, body, request),
    };
    w.int(tag);
    w.body(body);
    w.int(request);
}

pub fn get_discontinuity(r: &mut Reader) -> Result<Discontinuity> {
    let tag = r.u32()?;
    let body = r.body()?;
    let request = r.u32()?;
    Ok(match tag {
        0 if request == 0 => Discontinuity::Placed(body),
        1 if request == 0 => Discontinuity::Warped(body),
        2 if request == 0 => Discontinuity::Removed(body),
        3 => Discontinuity::DevWarped { body, request },
        _ => return r.fail("unknown discontinuity tag"),
    })
}

pub fn put_discovery(w: &mut Vec<f64>, discovery: &Discovery) {
    w.size(discovery.gates.len());
    for observation in &discovery.gates {
        w.actor(observation.actor);
        w.int(observation.gate.0);
        w.flag(observation.open);
        w.flag(observation.locked);
    }
    w.size(discovery.samples.len());
    for sample in &discovery.samples {
        w.actor(sample.actor);
        w.point(sample.eye);
    }
}

pub fn get_discovery(r: &mut Reader) -> Result<Discovery> {
    let count = r.count(GATE_OBSERVATION_STRIDE)?;
    let gates = (0..count)
        .map(|_| {
            Ok(GateObservation {
                actor: r.actor()?,
                gate: GateId(r.u32()?),
                open: r.bool()?,
                locked: r.bool()?,
            })
        })
        .collect::<Result<Vec<_>>>()?;
    let count = r.count(SAMPLE_STRIDE)?;
    let samples = (0..count)
        .map(|_| {
            Ok(DiscoverySample {
                actor: r.actor()?,
                eye: r.point()?,
            })
        })
        .collect::<Result<Vec<_>>>()?;
    Ok(Discovery { gates, samples })
}

fn put_cells(w: &mut Vec<f64>, cells: &BTreeSet<u32>) {
    w.size(cells.len());
    for &cell in cells {
        w.int(cell);
    }
}

fn get_cells(r: &mut Reader) -> Result<BTreeSet<u32>> {
    let count = r.count(1)?;
    (0..count).map(|_| r.u32()).collect()
}

/// A presence word, then the memory. `None` is the one word 0.
// The diagnostic memory query keeps its existing wire layout. Remembered cases and
// exits' seen spent state are private planner state and are omitted from this encoding.
pub fn put_memory(w: &mut Vec<f64>, memory: Option<&Memory>) {
    let Some(memory) = memory else {
        w.flag(false);
        return;
    };
    w.flag(true);
    put_cells(w, &memory.discovered);
    put_cells(w, &memory.seen);
    put_cells(w, &memory.surveyed);
    w.size(memory.items.len());
    for (&id, remembered) in &memory.items {
        w.point(remembered.at);
        put_item(w, id, &remembered.item);
    }
    w.size(memory.gates.len());
    for (&gate, door) in &memory.gates {
        w.int(gate.0);
        w.flag(door.open);
        w.flag(door.locked);
    }
    w.int(memory.revision);
}

pub fn get_memory(r: &mut Reader) -> Result<Option<Memory>> {
    if !r.bool()? {
        return Ok(None);
    }
    let discovered = get_cells(r)?;
    let seen = get_cells(r)?;
    let surveyed = get_cells(r)?;
    let count = r.count(REMEMBERED_ITEM_STRIDE)?;
    let mut items = BTreeMap::new();
    for _ in 0..count {
        let at = r.point()?;
        let (id, item) = get_item(r)?;
        items.insert(id, RememberedItem { at, item });
    }
    let count = r.count(DOOR_MEMORY_STRIDE)?;
    let mut gates = BTreeMap::new();
    for _ in 0..count {
        gates.insert(
            GateId(r.u32()?),
            DoorMemory {
                open: r.bool()?,
                locked: r.bool()?,
            },
        );
    }
    Ok(Some(Memory {
        discovered,
        seen_order: seen.iter().copied().collect(),
        item_order: items.keys().copied().collect(),
        containers: BTreeMap::new(),
        exits: BTreeMap::new(),
        seen,
        surveyed,
        items,
        gates,
        revision: r.u64()?,
    }))
}

pub fn put_cues(w: &mut Vec<f64>, cues: &[Cue]) {
    w.size(cues.len());
    for cue in cues {
        w.point(cue.at);
        w.int(cue.tick);
        w.int(cue.until);
    }
}

pub fn get_cues(r: &mut Reader) -> Result<Vec<Cue>> {
    let count = r.count(CUE_STRIDE)?;
    (0..count)
        .map(|_| {
            Ok(Cue {
                at: r.point()?,
                tick: r.u32()?,
                until: r.u32()?,
            })
        })
        .collect()
}

/// A completed tick as the live adapter sends it. The solved paths stay in Rust.
#[derive(Debug, PartialEq)]
pub struct DecodedTick {
    pub tick: Tick,
    pub inbound: Vec<Inbound>,
    pub changes: Changes,
    pub discontinuities: Vec<Discontinuity>,
    pub discovery: Discovery,
}

pub fn put_completed(w: &mut Vec<f64>, tick: &CompletedTick) {
    w.int(tick.tick);
    w.size(tick.inbound.len());
    for inbound in &tick.inbound {
        put_inbound(w, inbound);
    }
    put_changes(w, &tick.changes);
    w.size(tick.discontinuities.len());
    for &marker in &tick.discontinuities {
        put_discontinuity(w, marker);
    }
    put_discovery(w, &tick.discovery);
}

/// Words per effect a live step made: event index, kind code, `at`, radius, expiry.
pub const EFFECT_STRIDE: usize = 6;

pub fn put_effects(w: &mut Vec<f64>, effects: &[super::presentation::Effect]) {
    w.size(effects.len());
    for effect in effects {
        w.int(effect.event);
        w.int(effect.kind.code());
        w.extend(effect.at);
        w.push(effect.radius);
        w.int(effect.expires_at);
    }
}

pub fn get_completed(r: &mut Reader) -> Result<DecodedTick> {
    let tick = r.u32()?;
    let count = r.count(INBOUND_STRIDE)?;
    let inbound = (0..count)
        .map(|_| get_inbound(r))
        .collect::<Result<Vec<_>>>()?;
    let changes = get_changes(r)?;
    let count = r.count(DISCONTINUITY_STRIDE)?;
    let discontinuities = (0..count)
        .map(|_| get_discontinuity(r))
        .collect::<Result<Vec<_>>>()?;
    Ok(DecodedTick {
        tick,
        inbound,
        changes,
        discontinuities,
        discovery: get_discovery(r)?,
    })
}

// ---- Setup

/// Everything a match start takes besides the map's handles.
pub struct Setup {
    pub seed: u64,
    pub time_limit: Tick,
    pub state: State,
    pub bodies: Vec<(BodyId, BodySpec)>,
    pub hazard_areas: Vec<[f64; 4]>,
    pub wall: Option<(f64, Tick, Tick)>,
    pub bounds: Option<[f64; 4]>,
    pub entry_x: f64,
    pub bots: super::bots::Settings,
    pub combat: Combat,
    /// Arranged knowledge per contestant, in actor order: surveyed cells and remembered doors
    /// (`Scenario::know`). Empty for a room.
    pub known: Vec<Known>,
    /// Only the time limit ends the match (`Scenario::endless`): the waiting yard's (#1428).
    pub endless: bool,
}

/// One contestant's arranged knowledge in a setup.
#[derive(Clone, Debug, PartialEq)]
pub struct Known {
    pub actor: ActorId,
    pub surveyed: Vec<u32>,
    pub gates: Vec<(GateId, DoorMemory)>,
}

/// The map's handles, which JavaScript owns and the core copies.
#[derive(Clone, Copy, Default)]
pub struct Handles<'a> {
    pub roofs: Option<&'a DiscoveryMap>,
    pub sight: Option<(&'a SightIndex, &'a GateSet)>,
    pub discovery: Option<(&'a DiscoveryMap, &'a SightIndex, &'a GateSet)>,
}

fn put_surface(w: &mut Vec<f64>, surface: &MotorSurface) {
    let key: u32 = surface
        .id
        .parse()
        .expect("a codec surface ID is its numeric key");
    w.int(key);
    w.push(surface.priority);
    w.point(surface.origin);
    w.point(surface.size);
    w.extend([surface.speed, surface.traction, surface.braking]);
    put_option(w, 1, surface.drag, |w, drag| w.push(drag));
}

fn get_surface(r: &mut Reader) -> Result<MotorSurface> {
    Ok(MotorSurface {
        id: format!("{:010}", r.u32()?),
        priority: r.finite()?,
        origin: r.point()?,
        size: r.point()?,
        speed: r.finite()?,
        traction: r.finite()?,
        braking: r.finite()?,
        drag: r.option(1, |r| r.finite())?,
    })
}

fn put_body(w: &mut Vec<f64>, id: BodyId, spec: &BodySpec) {
    let p = &spec.params;
    w.body(id);
    w.int(p.kind);
    w.flag(p.map_geometry);
    w.int(spec.shape);
    w.extend(spec.dimensions);
    w.extend(p.pose);
    w.extend(p.material);
    for damping in p.damping {
        put_option(w, 1, damping, |w, value| w.push(value));
    }
    w.int(p.groups);
    w.flag(p.kind == KIND_PROP && p.groups >> 16 == LOOT_GROUP);
    w.push(spec.speed_limit);
    w.push(spec.tip_radius);
    w.size(spec.vertices.len() / 2);
    w.extend(&spec.vertices);
}

fn get_body_spec(r: &mut Reader) -> Result<(BodyId, BodySpec)> {
    let id = r.body()?;
    let kind = r.u32()?;
    let map_geometry = r.bool()?;
    let shape = r.u32()?;
    let dimensions = [r.finite()?, r.finite()?];
    let mut pose = [0.0; 6];
    for word in &mut pose {
        *word = r.finite()?;
    }
    let mut material = [0.0; 3];
    for word in &mut material {
        *word = r.finite()?;
    }
    let damping = [r.option(1, |r| r.finite())?, r.option(1, |r| r.finite())?];
    let groups = r.u32()?;
    r.bool()?;
    let speed_limit = r.finite()?;
    let tip_radius = r.finite()?;
    let count = r.count(2)?;
    let mut vertices = Vec::with_capacity(count * 2);
    for _ in 0..count * 2 {
        vertices.push(r.finite()?);
    }
    if !physics::shape_valid(shape, dimensions[0], dimensions[1], &vertices) {
        return r.fail("not a valid body shape");
    }
    Ok((
        id,
        BodySpec {
            params: BodyParams {
                kind,
                map_geometry,
                pose,
                material,
                damping,
                groups,
            },
            shape,
            dimensions,
            vertices,
            speed_limit,
            tip_radius,
        },
    ))
}

/// Read the same body rows as match setup, using only island-local ordinals.
pub(crate) fn prediction_bodies(words: &[f64]) -> Result<Vec<BodySpec>> {
    let mut r = Reader::new(words);
    let count = r.count(BODY_HEADER)?;
    let mut bodies = Vec::with_capacity(count);
    for index in 0..count {
        let (id, spec) = get_body_spec(&mut r)?;
        if id != BodyId::Geometry(index as u32) {
            return r.fail("not an island-local body ID");
        }
        bodies.push(spec);
    }
    if !r.is_empty() {
        return r.fail("trailing prediction bodies");
    }
    Ok(bodies)
}

fn put_text(w: &mut Vec<f64>, text: &str) {
    w.size(text.len());
    for byte in text.bytes() {
        w.int(byte as u32);
    }
}

fn get_text(r: &mut Reader) -> Result<String> {
    let length = r.count(1)?;
    let bytes = (0..length).map(|_| r.u8()).collect::<Result<Vec<_>>>()?;
    String::from_utf8(bytes).or_else(|_| r.fail("invalid item catalogue text"))
}

fn put_catalogue(w: &mut Vec<f64>, catalogue: &ItemCatalogue) {
    let entries = catalogue.iter();
    w.size(entries.len());
    for (id, item) in entries {
        put_text(w, id);
        w.int(item.tier as u32);
        w.size(item.labels.len());
        for label in &item.labels {
            put_text(w, label);
        }
        match &item.tuning {
            ItemTuning::Weapon(weapon) => {
                let shot = &weapon.shot;
                assert!(shot.spread.len() <= MAX_SPREAD, "spread exceeds the codec");
                w.int(0u32);
                put_pick(w, &WEAPONS, &weapon.kind);
                w.extend([shot.damage, shot.speed, shot.bloom]);
                w.int(shot.life);
                w.int(shot.cooldown);
                w.size(shot.spread.len());
                w.extend(&shot.spread);
                w.int(weapon.capacity);
                w.int(weapon.ammo);
                w.push(weapon.hearing_range);
                put_pick(w, &FAMILIES, &weapon.ammo_family);
                put_option(w, 3, weapon.magazine.as_ref(), |w, magazine| {
                    put_pick(w, &FAMILIES, &magazine.family);
                    w.int(magazine.capacity);
                    w.int(magazine.reload_ticks);
                });
            }
            ItemTuning::Battery { capacity } => {
                w.int(1u32);
                w.int(*capacity);
            }
            ItemTuning::Consumable(tuning) => {
                w.int(2u32);
                w.push(tuning.amount);
                w.int(tuning.stack_capacity);
                w.int(tuning.cooldown);
            }
            ItemTuning::Tool {
                cooldown,
                throwable,
            } => {
                w.int(3u32);
                put_option(w, 1, cooldown.as_ref(), |w, c| w.int(*c));
                put_option(w, 11, throwable.as_ref(), |w, t| {
                    w.int(t.stack_capacity);
                    w.int(t.spawn_count);
                    w.int(t.cooldown);
                    w.push(t.speed);
                    w.int(t.life);
                    w.extend([t.blast_radius, t.damage, t.impulse, t.actor_impulse_limit]);
                    w.int(t.stun_ticks);
                    w.flag(t.silent);
                });
            }
            ItemTuning::Cure => w.int(5u32),
            ItemTuning::Ammo { family, count } => {
                w.int(4u32);
                put_pick(w, &FAMILIES, family);
                w.int(*count);
            }
        }
    }
}

fn get_weapon_definition(r: &mut Reader) -> Result<WeaponDefinition> {
    let kind = r.pick(&WEAPONS)?;
    let (damage, speed, bloom) = (r.finite()?, r.finite()?, r.finite()?);
    if bloom < 0.0 {
        return r.fail("negative weapon bloom");
    }
    let (life, cooldown) = (r.u32()?, r.u32()?);
    let count = r.count(1)?;
    if count > MAX_SPREAD {
        return r.fail("spread count exceeds the maximum");
    }
    let spread = (0..count).map(|_| r.finite()).collect::<Result<Vec<_>>>()?;
    let capacity = r.u32()?;
    let ammo = r.u32()?;
    let hearing_range = r.finite()?;
    let ammo_family = r.pick(&FAMILIES)?;
    let magazine = r.option(3, |r| {
        Ok(MagazineTuning {
            family: r.pick(&FAMILIES)?,
            capacity: r.u32()?,
            reload_ticks: r.u32()?,
        })
    })?;
    Ok(WeaponDefinition {
        kind,
        shot: WeaponTuning {
            bloom,
            damage,
            speed,
            life,
            cooldown,
            spread,
        },
        capacity,
        ammo,
        hearing_range,
        ammo_family,
        magazine,
    })
}

fn get_catalogue(r: &mut Reader) -> Result<ItemCatalogue> {
    let count = r.count(4)?;
    let mut catalogue = ItemCatalogue::empty();
    for _ in 0..count {
        let id = get_text(r)?;
        let tier = r.u8()?;
        if id.is_empty() || tier > 5 {
            return r.fail("invalid item catalogue ID or tier");
        }
        let count = r.count(1)?;
        let labels = (0..count)
            .map(|_| get_text(r))
            .collect::<Result<Vec<_>>>()?;
        let tuning = match r.u32()? {
            0 => ItemTuning::Weapon(get_weapon_definition(r)?),
            1 => ItemTuning::Battery { capacity: r.u32()? },
            2 => {
                let amount = r.finite()?;
                let stack_capacity = r.u32()?;
                if stack_capacity == 0 {
                    return r.fail("item stack capacity must be positive");
                }
                ItemTuning::Consumable(ConsumableDefinition {
                    amount,
                    stack_capacity,
                    cooldown: r.u32()?,
                })
            }

            3 => {
                let cooldown = r.option(1, Reader::u32)?;
                let throwable = r.option(11, |r| {
                    let stack_capacity = r.u32()?;
                    let spawn_count = r.u32()?;
                    let cooldown = r.u32()?;
                    let speed = r.finite()?;
                    let life = r.u32()?;
                    let blast_radius = r.finite()?;
                    let damage = r.finite()?;
                    let impulse = r.finite()?;
                    let actor_impulse_limit = r.finite()?;
                    let stun_ticks = r.u32()?;
                    let silent = r.bool()?;
                    if stack_capacity == 0
                        || spawn_count == 0
                        || spawn_count > stack_capacity
                        || speed <= 0.0
                        || life == 0
                    {
                        return r.fail("invalid throwable tuning");
                    }
                    Ok(ThrowableTuning {
                        stack_capacity,
                        spawn_count,
                        cooldown,
                        speed,
                        life,
                        blast_radius,
                        damage,
                        impulse,
                        actor_impulse_limit,
                        stun_ticks,
                        silent,
                    })
                })?;
                if cooldown.is_some() && throwable.is_some() {
                    return r.fail("tool cannot set both cooldown and throwable tuning");
                }
                if (id == "dash" || id == "grappling-hook")
                    && (cooldown.is_none() || throwable.is_some())
                {
                    return r.fail("tool cooldown is required");
                }
                ItemTuning::Tool {
                    cooldown,
                    throwable,
                }
            }
            4 => ItemTuning::Ammo {
                family: r.pick(&FAMILIES)?,
                count: r.u32()?,
            },
            5 => ItemTuning::Cure,
            _ => return r.fail("invalid item catalogue kind"),
        };
        if !catalogue.insert(
            id,
            ItemDefinition {
                tier,
                labels,
                tuning,
            },
        ) {
            return r.fail("duplicate item catalogue ID or weapon kind and tier");
        }
    }
    if catalogue.iter().any(|(_, item)| {
        matches!(&item.tuning, ItemTuning::Weapon(weapon)
            if !catalogue.supports(EquipmentKind::Firearm { kind: weapon.kind, rounds: 0 }))
    }) {
        return r.fail("weapon definition has no canonical tier-one base");
    }
    Ok(catalogue)
}

/// The words `loot_draw` reads: the seed's low word, the six tier weights (tiers 0–5), a section of label texts, the key text and
/// the catalogue (`put_catalogue`). A parity check of `loot::draw_loot` against `drawLoot` only.
pub fn put_loot_draw(
    w: &mut Vec<f64>,
    seed: u32,
    weights: [f64; 6],
    labels: &[String],
    key: &str,
    catalogue: &ItemCatalogue,
) {
    w.int(seed);
    w.extend(weights);
    w.size(labels.len());
    for label in labels {
        put_text(w, label);
    }
    put_text(w, key);
    put_catalogue(w, catalogue);
}

/// The index, in authored catalogue order, of the definition `loot::draw_loot` picks; -1 for none and -2 for words that do
/// not decode.
pub fn loot_draw(words: &[f64]) -> f64 {
    let read = || -> Result<f64> {
        let mut r = Reader::new(words);
        let seed = r.u32()?;
        let mut weights = [0.0; 6];
        for weight in &mut weights {
            *weight = r.finite()?;
        }
        let count = r.count(1)?;
        let labels = (0..count)
            .map(|_| get_text(&mut r))
            .collect::<Result<Vec<_>>>()?;
        let key = get_text(&mut r)?;
        let catalogue = get_catalogue(&mut r)?;
        if !r.is_empty() {
            return r.fail("trailing words");
        }
        Ok(
            super::loot::draw_loot(&catalogue, seed, &key, &weights, &labels)
                .and_then(|(id, _)| catalogue.iter().position(|(other, _)| other == id))
                .map_or(-1.0, |index| index as f64),
        )
    };
    read().unwrap_or(-2.0)
}

fn put_tuning(w: &mut Vec<f64>, combat: &Combat) {
    let m = &combat.movement;
    w.extend(m.motor.base_speed);
    w.extend(m.motor.boost);
    w.extend([
        m.motor.stun,
        m.motor.sneak,
        m.motor.acceleration,
        m.motor.braking,
    ]);
    let h = &m.hook;
    w.extend([
        h.range,
        h.speed,
        h.max_force,
        h.stiffness,
        h.damping,
        h.pull_speed,
    ]);
    w.int(h.duration);
    w.int(h.cooldown);
    w.extend([h.standoff, h.target_distance, h.break_distance]);
    w.int(m.boost_duration);
    w.int(m.boost_cooldown);
    let rules = &combat.rules;
    put_catalogue(w, &combat.items.catalogue);
    w.extend(rules.melee_damage);
    w.int(rules.warden_cooldown);
    w.int(rules.specter_cooldown);
    w.int(rules.respawn_ticks);
    put_option(w, 4, rules.hearing.as_ref(), |w, hearing| {
        w.int(hearing.ticks);
        w.extend([hearing.width, hearing.height, hearing.cell_size]);
    });
    let items = &combat.items;
    w.flag(items.dedicated_tool_slot);
    w.flag(items.auto_reload);
    w.flag(items.manual_weapon_pickup);
    w.flag(items.manual_tool_pickup);
    put_option(w, 3, items.reloading.as_ref(), |w, tuning| {
        for capacity in tuning.reserve_capacity {
            w.int(capacity);
        }
    });
    w.size(items.drops.ground_capacity);
    w.size(items.drops.optional_body_capacity);
    w.size(items.drops.body_capacity);
    w.size(items.drops.drop_reserve);
    let i = &combat.interactions;
    w.extend([i.transit_base, i.transit_per_unit]);
    w.int(i.channel_ticks);
    w.flag(items.kit_channel);
    put_option(w, 14, combat.rules.bleed, |w, bleed| {
        w.int(bleed.bleeding.interval);
        w.extend([
            bleed.bleeding.share,
            bleed.bleeding.floor,
            bleed.bleeding.bound,
        ]);
        w.extend(bleed.weapons);
        w.push(bleed.melee);
        w.int(bleed.blood.lifetime);
        w.int(bleed.blood.flight_ticks);
        w.extend([
            bleed.blood.near_distance,
            bleed.blood.far_distance,
            bleed.blood.arc_radians,
        ]);
    });
    put_option(w, 7, combat.rules.death_blood, |w, death| {
        w.int(death.lifetime);
        w.int(death.count);
        w.int(death.flight_ticks);
        w.extend([
            death.near_distance,
            death.far_distance,
            death.min_fullness,
            death.max_fullness,
        ]);
    });
    put_option(w, 7, combat.rules.explosive_barrel, |w, barrel| {
        w.push(barrel.radius);
        w.int(barrel.fuse_ticks);
        w.int(barrel.chain_fuse_ticks);
        w.extend([
            barrel.blast_radius,
            barrel.damage,
            barrel.impulse,
            barrel.actor_impulse_limit,
        ]);
    });
    let hz = &combat.hazards;
    w.extend([
        hz.mine.trigger,
        hz.mine.blast,
        hz.mine.damage,
        hz.mine.world_impulse,
        hz.mine.actor_impulse_limit,
        hz.turret.range,
    ]);
    w.int(hz.turret.cooldown);
    w.extend([hz.turret.speed, hz.turret.damage]);
    w.int(hz.turret.life);
    w.int(hz.flame.cycle);
    w.int(hz.flame.warn_at);
    w.int(hz.flame.fire_at);
    w.int(hz.flame.interval);
    w.extend([hz.flame.range, hz.flame.cone, hz.flame.damage]);
    w.extend([
        hz.spider.leash,
        hz.spider.acquire,
        hz.spider.step,
        hz.spider.grapple,
    ]);
    w.int(hz.spider.cooldown);
    w.int(hz.spider.stun);
    w.push(hz.spider.damage);
    // Burn shares (#1558 step 5): absent for content without burn, so its setup is all-zero shares.
    let burn = (hz.burn != BurnShares::default()).then_some(hz.burn);
    put_option(w, 2, burn, |w, burn| w.extend([burn.flame, burn.wall]));
    // Each role's sizes (#1982 step 3b), last: contestant then gladiator, each hurt, hit, clearance.
    for role in [combat.sizes.contestant, combat.sizes.gladiator] {
        w.extend([role.hurt, role.hit, role.clearance]);
    }
    // Interaction reaches and respawn rules (#1982 step 3c), after the sizes `Edge` adds: the basis, then the ten
    // reaches in `Reaches` field order, then the respawn margin, contestant distance and clearance.
    let reaches = &combat.reaches;
    w.flag(reaches.basis == Basis::Edge);
    w.extend([
        reaches.gate,
        reaches.extraction,
        reaches.charge,
        reaches.pickup,
        reaches.transit,
        reaches.container,
        reaches.melee,
        reaches.warden,
        reaches.specter,
        reaches.stun_pulse,
    ]);
    w.extend([
        combat.respawn.hazard_margin,
        combat.respawn.contestant_distance,
        combat.respawn.clearance,
        combat.interactions.tile,
        combat.discovery_cell_size,
    ]);
}

#[allow(clippy::field_reassign_with_default)]
fn get_tuning(r: &mut Reader, surfaces: Vec<MotorSurface>) -> Result<Combat> {
    let mut movement = Movement::default();
    movement.motor = MotorTuning {
        base_speed: [r.finite()?, r.finite()?],
        boost: [r.finite()?, r.finite()?],
        stun: r.finite()?,
        sneak: r.finite()?,
        acceleration: r.finite()?,
        braking: r.finite()?,
    };
    movement.hook = HookTuning {
        range: r.finite()?,
        speed: r.finite()?,
        max_force: r.finite()?,
        stiffness: r.finite()?,
        damping: r.finite()?,
        pull_speed: r.finite()?,
        duration: r.u32()?,
        cooldown: r.u32()?,
        standoff: r.finite()?,
        target_distance: r.finite()?,
        break_distance: r.finite()?,
    };
    movement.boost_duration = r.u32()?;
    movement.boost_cooldown = r.u32()?;
    let movement = movement.with_surfaces(surfaces);
    let mut rules = CombatRules::default();
    let catalogue = get_catalogue(r)?;
    for damage in &mut rules.melee_damage {
        *damage = r.finite()?;
    }
    rules.warden_cooldown = r.u32()?;
    rules.specter_cooldown = r.u32()?;
    rules.respawn_ticks = r.u32()?;
    rules.hearing = r.option(4, |r| {
        let hearing = Hearing {
            ticks: r.u32()?,
            width: r.finite()?,
            height: r.finite()?,
            cell_size: r.finite()?,
        };
        if hearing.cell_size <= 0.0 {
            return r.fail("hearing cell size must be positive");
        }
        Ok(hearing)
    })?;
    let items = ItemRules {
        catalogue,
        dedicated_tool_slot: r.bool()?,
        auto_reload: r.bool()?,
        manual_weapon_pickup: r.bool()?,
        manual_tool_pickup: r.bool()?,
        reloading: r.option(3, |r| {
            Ok(ReloadTuning {
                reserve_capacity: [r.u32()?, r.u32()?, r.u32()?],
            })
        })?,
        drops: DropTuning {
            ground_capacity: r.u32()? as usize,
            optional_body_capacity: r.u32()? as usize,
            body_capacity: r.u32()? as usize,
            drop_reserve: r.u32()? as usize,
        },
        kit_channel: false,
    };
    let transit_base = r.finite()?;
    let transit_per_unit = r.finite()?;
    let channel_ticks = r.u32()?;
    let kit_channel = r.bool()?;
    rules.bleed = r.option(14, |r| {
        let bleeding = Bleeding {
            interval: r.u32()?,
            share: r.finite()?,
            floor: r.finite()?,
            bound: r.finite()?,
        };
        let weapons = [r.finite()?, r.finite()?, r.finite()?, r.finite()?];
        let melee = r.finite()?;
        let blood = BloodRules {
            lifetime: r.u32()?,
            flight_ticks: r.u32()?,
            near_distance: r.finite()?,
            far_distance: r.finite()?,
            arc_radians: r.finite()?,
        };
        if blood.flight_ticks == 0
            || blood.near_distance < 0.0
            || blood.far_distance < blood.near_distance
            || blood.arc_radians <= 0.0
            || blood.arc_radians > std::f64::consts::TAU
        {
            return r.fail("invalid blood flight");
        }
        Ok(BleedRules {
            bleeding,
            weapons,
            melee,
            blood,
        })
    })?;
    rules.death_blood = r.option(7, |r| {
        let death = DeathBloodRules {
            lifetime: r.u32()?,
            count: r.u32()?,
            flight_ticks: r.u32()?,
            near_distance: r.finite()?,
            far_distance: r.finite()?,
            min_fullness: r.finite()?,
            max_fullness: r.finite()?,
        };
        if death.count == 0
            || death.count > 64
            || death.flight_ticks == 0
            || death.near_distance < 0.0
            || death.far_distance < death.near_distance
            || death.min_fullness < 0.0
            || death.max_fullness > 1.0
            || death.max_fullness < death.min_fullness
        {
            return r.fail("invalid death blood");
        }
        Ok(death)
    })?;
    rules.explosive_barrel = r.option(7, |r| {
        let barrel = ExplosiveBarrelRules {
            radius: r.finite()?,
            fuse_ticks: r.u32()?,
            chain_fuse_ticks: r.u32()?,
            blast_radius: r.finite()?,
            damage: r.finite()?,
            impulse: r.finite()?,
            actor_impulse_limit: r.finite()?,
        };
        if barrel.radius <= 0.0
            || barrel.blast_radius < 0.0
            || barrel.damage < 0.0
            || barrel.impulse < 0.0
            || barrel.actor_impulse_limit < 0.0
        {
            return r.fail("invalid explosive barrel rules");
        }
        Ok(barrel)
    })?;
    let items = ItemRules {
        kit_channel,
        ..items
    };
    let hazards = HazardRules {
        mine: MineTuning {
            trigger: r.finite()?,
            blast: r.finite()?,
            damage: r.finite()?,
            world_impulse: r.finite()?,
            actor_impulse_limit: r.finite()?,
        },
        turret: TurretTuning {
            range: r.finite()?,
            cooldown: r.u32()?,
            speed: r.finite()?,
            damage: r.finite()?,
            life: r.u32()?,
        },
        flame: FlameTuning {
            cycle: r.u32()?,
            warn_at: r.u32()?,
            fire_at: r.u32()?,
            interval: r.u32()?,
            range: r.finite()?,
            cone: r.finite()?,
            damage: r.finite()?,
        },
        spider: SpiderTuning {
            leash: r.finite()?,
            acquire: r.finite()?,
            step: r.finite()?,
            grapple: r.finite()?,
            cooldown: r.u32()?,
            stun: r.u32()?,
            damage: r.finite()?,
        },
        burn: r
            .option(2, |r| {
                let burn = BurnShares {
                    flame: r.finite()?,
                    wall: r.finite()?,
                };
                if ![burn.flame, burn.wall]
                    .iter()
                    .all(|s| (0.0..=1.0).contains(s))
                {
                    return r.fail("burn share outside 0..1");
                }
                Ok(burn)
            })?
            .unwrap_or_default(),
    };
    let role = |r: &mut Reader| -> Result<RoleSizes> {
        let sizes = RoleSizes {
            hurt: r.finite()?,
            hit: r.finite()?,
            clearance: r.finite()?,
        };
        if sizes.hurt <= 0.0 || sizes.hit <= 0.0 || sizes.clearance <= 0.0 {
            return r.fail("role sizes must be positive");
        }
        Ok(sizes)
    };
    let sizes = ActorSizes {
        contestant: role(r)?,
        gladiator: role(r)?,
    };
    let basis = if r.bool()? {
        Basis::Edge
    } else {
        Basis::Centre
    };
    let reaches = Reaches {
        basis,
        gate: r.finite()?,
        extraction: r.finite()?,
        charge: r.finite()?,
        pickup: r.finite()?,
        transit: r.finite()?,
        container: r.finite()?,
        melee: r.finite()?,
        warden: r.finite()?,
        specter: r.finite()?,
        stun_pulse: r.finite()?,
        sizes,
    };
    if [
        reaches.gate,
        reaches.extraction,
        reaches.charge,
        reaches.pickup,
        reaches.transit,
        reaches.container,
        reaches.melee,
        reaches.warden,
        reaches.specter,
        reaches.stun_pulse,
    ]
    .iter()
    .any(|&reach| reach <= 0.0)
    {
        return r.fail("reaches must be positive");
    }
    let respawn = Respawn {
        hazard_margin: r.finite()?,
        contestant_distance: r.finite()?,
        clearance: r.finite()?,
    };
    if respawn.hazard_margin <= 0.0
        || respawn.contestant_distance <= 0.0
        || respawn.clearance <= 0.0
    {
        return r.fail("respawn rules must be positive");
    }
    let tile = r.finite()?;
    let discovery_cell_size = r.finite()?;
    if tile <= 0.0 || discovery_cell_size <= 0.0 {
        return r.fail("world sizes must be positive");
    }
    Ok(Combat {
        sizes,
        reaches,
        respawn,
        movement,
        rules,
        items,
        interactions: InteractionRules {
            tile,
            transit_base,
            transit_per_unit,
            channel_ticks,
        },
        hazards,
        discovery_cell_size,
    })
}

impl Setup {
    pub fn encode(&self) -> Vec<f64> {
        let mut w = Vec::new();
        w.int(self.seed >> 32);
        w.int(self.seed & 0xffff_ffff);
        w.int(self.time_limit);
        put_state(&mut w, &self.state);
        w.size(self.bodies.len());
        for (id, spec) in &self.bodies {
            put_body(&mut w, *id, spec);
        }
        let surfaces = self.combat.movement.surfaces();
        w.size(surfaces.len());
        for surface in surfaces {
            put_surface(&mut w, surface);
        }
        w.size(self.hazard_areas.len());
        for area in &self.hazard_areas {
            w.extend(area);
        }
        put_option(&mut w, 3, self.wall, |w, (width, grace, close_tick)| {
            w.push(width);
            w.int(grace);
            w.int(close_tick);
        });
        put_option(&mut w, 4, self.bounds, |w, bounds| w.extend(bounds));
        w.push(self.entry_x);
        put_tuning(&mut w, &self.combat);
        w.flag(self.bots.hearing);
        w.int(self.bots.hunting as u32);
        w.flag(self.bots.portals);
        w.flag(self.bots.selectable_transit);
        w.flag(self.bots.blood_search);
        w.size(self.bots.roster.len());
        for &(id, opportunistic, inventory, rank) in &self.bots.roster {
            w.int(actor_word(id));
            w.flag(opportunistic);
            w.flag(inventory);
            w.size(rank);
        }
        w.size(self.known.len());
        for known in &self.known {
            w.int(actor_word(known.actor));
            w.size(known.surveyed.len());
            for &cell in &known.surveyed {
                w.int(cell);
            }
            w.size(known.gates.len());
            for &(gate, door) in &known.gates {
                w.int(gate.0);
                w.flag(door.open);
                w.flag(door.locked);
            }
        }
        w.flag(self.endless);
        w
    }

    /// Decodes a whole buffer. Any malformed or leftover word is an error.
    pub fn decode(words: &[f64]) -> Result<Self> {
        let mut r = Reader::new(words);
        let seed = (u64::from(r.u32()?) << 32) | u64::from(r.u32()?);
        let time_limit = r.u32()?;
        let state = get_state(&mut r)?;
        let count = r.count(BODY_HEADER)?;
        let mut bodies = Vec::with_capacity(count);
        let mut seen = BTreeSet::new();
        for _ in 0..count {
            let (id, spec) = get_body_spec(&mut r)?;
            if !seen.insert(id) {
                return r.fail("duplicate body ID");
            }
            bodies.push((id, spec));
        }
        let container_bodies = seen
            .iter()
            .filter(|body| matches!(body, BodyId::Container(_)))
            .count();
        let mut dynamic = state
            .containers
            .iter()
            .filter(|(_, c)| !matches!(c.kind, ContainerKind::Trunk { .. }));
        if container_bodies != dynamic.clone().count()
            || !dynamic.all(|(&id, _)| seen.contains(&BodyId::Container(id)))
        {
            return r.fail("the containers and their body rows disagree");
        }
        // The opening's moving bodies as `try_start` inserts them, held to the body capacity every later placement keeps
        // (`placement.rs`): active actors, placed items, props and containers. Unplaced items wait for placement.
        let opening_dynamic = bodies
            .iter()
            .filter(|(id, spec)| {
                spec.params.kind != crate::physics::KIND_STATIC
                    && match id {
                        BodyId::Actor(actor) => state.active(*actor),
                        BodyId::Item(item) => state
                            .items
                            .get(item)
                            .is_none_or(|item| item.unplaced_at.is_none()),
                        _ => true,
                    }
            })
            .count();
        let count = r.count(SURFACE_ROW)?;
        let surfaces = (0..count)
            .map(|_| get_surface(&mut r))
            .collect::<Result<Vec<_>>>()?;
        let count = r.count(4)?;
        let hazard_areas = (0..count)
            .map(|_| Ok([r.finite()?, r.finite()?, r.finite()?, r.finite()?]))
            .collect::<Result<Vec<_>>>()?;
        let wall = r.option(3, |r| Ok((r.finite()?, r.u32()?, r.u32()?)))?;
        let bounds = r.option(4, |r| {
            Ok([r.finite()?, r.finite()?, r.finite()?, r.finite()?])
        })?;
        let entry_x = r.finite()?;
        let combat = get_tuning(&mut r, surfaces)?;
        if opening_dynamic > combat.items.drops.body_limit() {
            return r.fail("the opening holds more moving bodies than the dynamic-body ceiling");
        }
        if combat.items.dedicated_tool_slot
            && state.actors.values().any(|actor| {
                let ordinary = combat.items.ordinary_slot_count();
                let inventory = &actor.inventory;
                usize::from(inventory.selected) > ordinary
                    || inventory.slots[..ordinary]
                        .iter()
                        .flatten()
                        .any(|item| matches!(item.equipment.kind, EquipmentKind::Tool { .. }))
                    || inventory.slots[ordinary].is_some_and(|item| {
                        !matches!(item.equipment.kind, EquipmentKind::Tool { .. })
                    })
                    || inventory.slots[ordinary + 1..].iter().any(Option::is_some)
            })
        {
            return r.fail("invalid opening inventory for the dedicated tool layout");
        }
        let mut ground_equipment = state.items.values().filter_map(|item| match item.loot {
            Loot::Equipment(equipment) => Some(equipment.kind),
            Loot::AccessKey | Loot::Ammo { .. } | Loot::Bandage => None,
        });
        let mut carried_equipment = state.actors.values().flat_map(|actor| {
            actor
                .inventory
                .slots
                .iter()
                .flatten()
                .map(|item| item.equipment.kind)
        });
        if !ground_equipment.all(|kind| combat.items.catalogue.supports(kind))
            || !carried_equipment.all(|kind| combat.items.catalogue.supports_carried(kind))
        {
            return r.fail("opening equipment has no matching item definition");
        }
        let hearing = r.bool()?;
        let hunting = match r.u32()? {
            0 => super::bots::Hunting::None,
            1 => super::bots::Hunting::Sweep,
            2 => super::bots::Hunting::Front,
            _ => return r.fail("invalid bot hunting rule"),
        };
        let portals = r.bool()?;
        let selectable_transit = r.bool()?;
        let blood_search = r.bool()?;
        let count = r.count(4)?;
        let mut roster = Vec::with_capacity(count);
        let mut seats = BTreeSet::new();
        let mut ranks = BTreeSet::new();
        for _ in 0..count {
            let id = r.actor()?;
            if !state.actors.contains_key(&id) || !seats.insert(id) {
                return r.fail("invalid bot roster seat");
            }
            let (opportunistic, inventory, rank) = (r.bool()?, r.bool()?, r.u32()? as usize);
            if rank >= count || !ranks.insert(rank) {
                return r.fail("invalid bot roster ordering");
            }
            roster.push((id, opportunistic, inventory, rank));
        }
        let bots = super::bots::Settings {
            hearing,
            hunting,
            portals,
            selectable_transit,
            blood_search,
            roster,
        };
        let count = r.count(3)?;
        let mut known = Vec::with_capacity(count);
        for _ in 0..count {
            let actor = r.actor()?;
            let contestant =
                actor.kind == ActorKind::Contestant && state.actors.contains_key(&actor);
            if !contestant || known.last().is_some_and(|k: &Known| k.actor >= actor) {
                return r.fail("arranged knowledge names no contestant, or is out of actor order");
            }
            let cells = r.count(1)?;
            let surveyed = (0..cells).map(|_| r.u32()).collect::<Result<Vec<_>>>()?;
            let doors = r.count(3)?;
            let mut gates = Vec::with_capacity(doors);
            for _ in 0..doors {
                let gate = GateId(r.u32()?);
                if !state.gates.contains_key(&gate) {
                    return r.fail("arranged knowledge remembers no gate of the map");
                }
                gates.push((
                    gate,
                    DoorMemory {
                        open: r.bool()?,
                        locked: r.bool()?,
                    },
                ));
            }
            known.push(Known {
                actor,
                surveyed,
                gates,
            });
        }
        let endless = r.bool()?;
        if !r.is_empty() {
            return r.fail("trailing words");
        }
        Ok(Self {
            seed,
            time_limit,
            state,
            bodies,
            hazard_areas,
            wall,
            bounds,
            entry_x,
            bots,
            combat,
            known,
            endless,
        })
    }

    /// Builds the scenario, copying the handles' maps so JavaScript's gate mask and polygon
    /// buffers never alias the match's.
    #[allow(clippy::field_reassign_with_default)]
    pub fn into_scenario(self, handles: Handles<'_>) -> (Scenario, Combat, u64, Tick) {
        let mut scenario = Scenario::default();
        scenario.state = self.state;
        for (id, spec) in self.bodies {
            scenario.body(id, spec);
        }
        scenario.floor_drag(self.combat.movement.floor_drag());
        scenario.reaches(self.combat.reaches);
        for area in self.hazard_areas {
            scenario.hazard_area(area);
        }
        if let Some((width, grace, close_tick)) = self.wall {
            scenario.hazard_wall(width, grace, close_tick);
        }
        if let Some([x0, y0, x1, y1]) = self.bounds {
            scenario.bounds([x0, y0], [x1, y1]);
        }
        if self.endless {
            scenario.endless();
        }
        if let Some((index, gates)) = handles.sight {
            scenario.sight(
                std::sync::Arc::new(index.clone()),
                std::sync::Arc::new(gates.clone()),
            );
        }
        if let Some((map, index, gates)) = handles.discovery {
            scenario.discovery(map.clone(), index.clone(), gates.clone());
        }
        for known in self.known {
            scenario.know(known.actor, known.surveyed, known.gates);
        }
        (scenario, self.combat, self.seed, self.time_limit)
    }
}

// ---- The live match

/// A match the WASM exports own: the new tick, its rules, and the buffers JavaScript reads.
pub struct LiveMatch {
    game: Match,
    rules: Combat,
    presented: super::presentation::Presentation,
    input: Vec<f64>,
    flags: Vec<u8>,
    output: Vec<f64>,
}

impl LiveMatch {
    pub fn new(setup: &[f64], handles: Handles<'_>) -> Result<Self> {
        let mut setup = Setup::decode(setup)?;
        let planner = super::bots::Planner::new(
            std::mem::take(&mut setup.bots),
            setup.entry_x,
            handles.roofs.map(DiscoveryMap::covers),
        );
        let radii = super::admission::Radii::of(&setup.bodies);
        let (mut scenario, rules, seed, time_limit) = setup.into_scenario(handles);
        scenario.planner(planner).place_opening();
        let mut game = scenario
            .try_start(seed, time_limit)
            .map_err(|actor| CodecError {
                at: 0,
                what: "no legal opening placement",
                opening_actor: Some(actor),
            })?;
        let start = game.snapshot();
        let mut presented =
            super::presentation::Presentation::start(&start.state, &start.poses, radii);
        if game.sampler.is_some() {
            for &actor in start.state.actors.keys() {
                presented.learn(actor, game.memory(actor));
            }
        }
        Ok(Self {
            game,
            rules,
            presented,
            input: Vec::new(),
            flags: Vec::new(),
            output: Vec::new(),
        })
    }

    pub fn entry_x(&self) -> f64 {
        self.game.bots.map.entry_x
    }

    pub fn covers(&self) -> Option<&crate::discovery::Covers> {
        self.game.bots.map.covers.as_deref()
    }

    pub(crate) fn set_navigation(
        &mut self,
        navigation: &std::rc::Rc<crate::runtime_navigation::RuntimeNavigation>,
    ) -> bool {
        if self.game.tick != 0
            || self.game.bots.map.navigation.is_some()
            || !navigation.matches(self.game.bounds, self.game.state().gates.len())
        {
            return false;
        }
        self.game.bots.map.navigation = Some(navigation.clone());
        true
    }

    pub fn navigation(&self) -> Option<&crate::runtime_navigation::RuntimeNavigation> {
        self.game.bots.map.navigation.as_deref()
    }

    /// The input buffer, resized to `words`. Each call may move it.
    pub fn input(&mut self, words: usize) -> &mut [f64] {
        self.input.resize(words, 0.0);
        &mut self.input
    }

    /// Submits the first `count` inbound rows of the input buffer for `tick`, one flag per row:
    /// 1 when the match queued it. A row that does not decode is refused with the rest unharmed.
    pub fn submit(&mut self, tick: Tick, count: usize) -> u32 {
        self.flags.clear();
        let mut accepted = 0;
        for row in 0..count {
            let words = self
                .input
                .get(row * INBOUND_STRIDE..(row + 1) * INBOUND_STRIDE);
            let queued = words
                .and_then(|words| get_inbound(&mut Reader::new(words)).ok())
                .is_some_and(|item| self.game.submit(tick, item));
            self.flags.push(u8::from(queued));
            accepted += u32::from(queued);
        }
        accepted
    }

    pub fn flags(&self) -> &[u8] {
        &self.flags
    }

    /// A permanent spring between two setup props, configured before the first lab tick.
    pub fn lab_spring(&mut self) -> bool {
        fn decode(words: &[f64]) -> Result<(u32, u32, [f64; 4])> {
            let mut r = Reader::new(words);
            Ok((
                r.u32()?,
                r.u32()?,
                [r.finite()?, r.finite()?, r.finite()?, r.finite()?],
            ))
        }
        if self.game.tick != 0 || self.input.len() != 6 {
            return false;
        }
        let Ok((a, b, parameters)) = decode(&self.input) else {
            return false;
        };
        if parameters[0] <= 0.0 || parameters.iter().any(|&value| value < 0.0) {
            return false;
        }
        self.game.bodies.lab_spring(a, b, parameters)
    }

    /// The Lab can inject a test impulse into the carried work for its next solve.
    /// Match command submission continues to reserve carried rows for the core.
    pub fn lab_impulse(&mut self, actor: f64, x: f64, y: f64) -> bool {
        let words = [actor, x, y];
        let mut r = Reader::new(&words);
        let (Ok(actor), Ok(impulse)) = (r.actor(), r.point()) else {
            return false;
        };
        if self.game.finished
            || !self
                .game
                .state()
                .actors
                .get(&actor)
                .is_some_and(|actor| actor.presence == Presence::Active)
        {
            return false;
        }
        self.game.carried.push(Carried::Impulse {
            body: BodyId::Actor(actor),
            impulse,
        });
        true
    }

    /// Private final-substep samples from the match's solver, encoded only on request.
    pub fn lab_diagnostics(&mut self) {
        let w = &mut self.output;
        w.clear();
        w.push(0.0);
        let mut contacts = 0;
        for (a, b, sample) in self.game.bodies.lab_contacts().take(256) {
            w.body(a);
            w.body(b);
            w.extend(sample);
            contacts += 1;
        }
        w[0] = f64::from(contacts);
        for (body, sample) in self.game.bodies.lab_forces() {
            w.body(body);
            w.extend(sample);
        }
    }

    /// Steps one tick and encodes it into the output buffer. False once the match is over.
    pub fn step(&mut self) -> bool {
        self.output.clear();
        let Some(tick) = self.game.step_with_bots(&self.rules, Some(&self.rules)) else {
            return false;
        };
        put_completed(&mut self.output, &tick);
        let made = self.presented.take(
            tick.tick,
            &tick.changes,
            &tick.discontinuities,
            self.game.state(),
            self.rules.hazards.mine.blast,
            &self.rules.items.catalogue,
        );
        put_effects(&mut self.output, made);
        if self.game.sampler.is_some() {
            let named: BTreeSet<ActorId> = tick
                .discovery
                .gates
                .iter()
                .map(|gate| gate.actor)
                .chain(tick.discovery.samples.iter().map(|sample| sample.actor))
                .collect();
            for actor in named {
                self.presented.learn(actor, self.game.memory(actor));
            }
        }
        true
    }

    /// Records where an actor stands when it has no body at the start. Nothing changes once a
    /// place is known.
    /// An effect arranged before the start (`Presentation::arrange`). False for an unknown kind,
    /// a non-finite place or radius, or an expiry that is not a tick.
    pub fn arrange_effect(&mut self, kind: f64, at: Point, radius: f64, expires_at: f64) -> bool {
        let kind = (kind >= 0.0 && kind.fract() == 0.0 && kind <= u32::MAX as f64)
            .then(|| super::presentation::EffectKind::from_code(kind as u32))
            .flatten();
        let expiry =
            (expires_at >= 0.0 && expires_at.fract() == 0.0 && expires_at <= Tick::MAX as f64)
                .then_some(expires_at as Tick);
        match (kind, expiry) {
            (Some(kind), Some(expiry))
                if at.iter().all(|v| v.is_finite()) && radius.is_finite() =>
            {
                self.presented.arrange(kind, at, radius, expiry);
                true
            }
            _ => false,
        }
    }

    pub fn stand(&mut self, actor: f64, at: Point) {
        if let Some(actor) = word_actor(actor) {
            self.presented.stand(actor, at);
        }
    }

    /// What each viewer in the input buffer may receive at the last completed tick (the
    /// Admission row of the Outputs table). The input is the reach, whether the room stranded its
    /// contestants, a viewer count, then each viewer's actor word and how many discovered cells
    /// its caller holds. False when the input does not decode.
    pub fn admit(&mut self) -> bool {
        self.output.clear();
        if self.write_admission().is_err() {
            self.output.clear();
            return false;
        }
        true
    }

    fn write_admission(&mut self) -> Result<()> {
        let Self {
            game,
            presented,
            input,
            output: w,
            ..
        } = self;
        let mut r = Reader::new(input);
        let reach = r.finite()?;
        let stranded = r.bool()?;
        let viewers = r.count(2)?;
        let tick = game.tick;
        w.int(tick);
        w.size(viewers);
        for _ in 0..viewers {
            let word = r.finite()?;
            let held = r.u32()? as usize;
            w.push(word);
            let viewer = word_actor(word).filter(|id| game.state().actors.contains_key(id));
            let admitted = viewer
                .map(|viewer| presented.admit(game.state(), viewer, reach, stranded))
                .unwrap_or_default();
            w.size(admitted.players.len());
            for &actor in &admitted.players {
                w.actor(actor);
            }
            w.size(admitted.items.len());
            for id in &admitted.items {
                w.int(id.0);
            }
            w.size(admitted.bodies.len());
            for &body in &admitted.bodies {
                w.body(body);
            }
            for ids in [&admitted.tethers, &admitted.flights] {
                w.size(ids.len());
                for id in ids {
                    w.int(id.0);
                }
            }
            w.size(admitted.traps.len());
            for id in &admitted.traps {
                w.int(id.0);
            }
            w.size(admitted.projectiles.len());
            for id in &admitted.projectiles {
                w.int(id.0);
            }
            w.size(admitted.effects.len());
            for &index in &admitted.effects {
                w.int(index);
            }
            w.size(admitted.blood.len());
            for id in &admitted.blood {
                w.int(id.0);
            }
            w.size(admitted.opened_trunks.len());
            for id in &admitted.opened_trunks {
                w.int(id.0);
            }
            match viewer.and_then(|viewer| presented.learned(viewer)) {
                Some(cells) => {
                    w.size(cells.len());
                    let fresh = super::admission::since(cells, held);
                    w.size(fresh.len());
                    for &cell in fresh {
                        w.int(cell);
                    }
                }
                None => {
                    w.push(-1.0);
                    w.size(0);
                }
            }
            let heard: Vec<Cue> = viewer
                .map(|viewer| game.heard(viewer))
                .unwrap_or_default()
                .into_iter()
                .filter(|cue| cue.until > tick)
                .collect();
            put_cues(w, &heard);
        }
        Ok(())
    }

    pub fn bot_routes(&mut self) {
        self.output.clear();
        self.output.push(0.0);
        for (actor, points) in self.game.bots.planned_routes() {
            self.output[0] += 1.0;
            self.output.actor(actor);
            self.output.size(points.len());
            self.output.extend(points.iter().flatten().copied());
        }
    }

    pub fn bot_traces(&mut self) {
        self.output.clear();
        self.output.push(0.0);
        for (actor, trace, points) in self.game.bots.traces() {
            self.output[0] += 1.0;
            self.output.actor(actor);
            self.output.push(trace.tick as f64);
            self.output.extend(trace.pos);
            self.output.push(trace.goal_kind as u8 as f64);
            self.output.push(trace.goal_id);
            self.output.extend(trace.target);
            self.output.extend(trace.leg);
            self.output.extend(trace.waypoint);
            self.output.extend(trace.steered);
            self.output.push(trace.route_gen as f64);
            self.output.push(trace.route_status as f64);
            let flags = (trace.blocked_retreat as u8)
                | ((trace.flee as u8) << 1)
                | ((trace.interacting as u8) << 2)
                | ((trace.has_plan as u8) << 3)
                | ((trace.route_cleared as u8) << 4);
            self.output.push(flags as f64);
            self.output.extend(trace.movement);
            self.output.size(points.len());
            self.output.extend(points.iter().flatten().copied());
        }
    }

    pub fn snapshot(&mut self) {
        self.output.clear();
        let snapshot = self.game.snapshot();
        put_snapshot(&mut self.output, &snapshot);
    }

    pub fn memory(&mut self, actor: f64) {
        self.output.clear();
        let memory = word_actor(actor).and_then(|actor| self.game.memory(actor));
        put_memory(&mut self.output, memory);
    }

    pub fn bot_route(&mut self, actor: f64) {
        self.output.clear();
        if let Some(id) = word_actor(actor) {
            self.output
                .extend(self.game.bots.route(id).iter().flatten().copied());
        }
    }

    pub fn heard(&mut self, actor: f64) {
        self.output.clear();
        let cues = word_actor(actor).map_or_else(Vec::new, |actor| self.game.heard(actor));
        put_cues(&mut self.output, &cues);
    }

    /// The last sequence spent for the actor, or -1.
    pub fn acknowledged(&self, actor: f64) -> f64 {
        word_actor(actor)
            .and_then(|actor| self.game.acknowledged(actor))
            .map_or(-1.0, |seq| seq as f64)
    }

    pub fn output(&self) -> &[f64] {
        &self.output
    }
}

fn word_actor(word: f64) -> Option<ActorId> {
    (word >= 0.0 && word.fract() == 0.0 && word <= SAFE_INTEGER as f64)
        .then(|| actor_from_word(word as u64))
        .flatten()
}
