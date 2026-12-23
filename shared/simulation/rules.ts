import { defaultContent } from './content.ts';
import { ROLES as ROLE_ORDER } from '../enum-tables.ts';
import type { Kit, MatchContent, Role, Tick } from '../types.ts';

export const VERSION = 'last-exit-0.7';
/** The one physics rules version. Which features a match has is stated by its content, never by this string (26). */
export const PHYSICS_VERSION = 'last-exit-0.12-physics';
export const HZ = 20;
/** How long Striker's Overdrive boosts, in ticks: the core's tuning, which the new tick's loader hands it (`tick-match.ts`). */
export const OVERDRIVE_TICKS = 55;
/**
 * Each role's maximum health as it enters a match: unmodified, before burn and kill growth. A contestant's also bounds
 * how much bleed can be pending (17.8 "Bleed drain", #1570), which the loader hands the core (`tick-match.ts`).
 */
export const CONTESTANT_HP = 100;
export const GLADIATOR_HP = 360;
/** The seeds a room accepts: whole numbers from 1 to this. */
export const MAX_ARENA_SEED = 2147483647;
export const isArenaSeed = (seed: number): boolean => Number.isInteger(seed) && seed >= 1 && seed <= MAX_ARENA_SEED;
/**
 * Ticks the client's receive buffer holds a frame before drawing it. A presentation choice that hit
 * resolution has to know about: it is part of how far behind a player's view runs when they aim.
 */
export { INTERPOLATION_DELAY_TICKS } from '../wire-schema.generated.ts';
/**
 * How many of the newest events a match keeps (`event`, loot.ts), and so how many a frame carries. A reader of
 * fast frames, which hold events longer, draws this many too (24.5.1 "Events"; fast-state.ts).
 */
export const KEPT_EVENTS = 6;
/** Lifetime in ticks of a presentation effect, matching EFFECT_LIFE in rust/core/src/tick/presentation.rs. */
export const EFFECT_LIFE = 12;
/** Shield projector capacity as a share of max health, matching CAPACITY_RATIO in rust/core/src/tick/projector.rs. */
export const PROJECTOR_CAPACITY_RATIO = 0.5;

// Standalone defaults for callers without a match. A live match reads its own pinned content
// instead; these are detached copies of the shipped set (22.7), so editing one changes neither the
// retained content literals nor any match already created.
const shipped = defaultContent();
export const DURATION: Tick = shipped.durationTicks;
export const GLADIATOR_RESPAWN_TICKS: Tick = shipped.gladiatorRespawnTicks;
export const HAZARD_GRACE_TICKS: Tick = shipped.hazardGraceTicks;
export const KITS: MatchContent['kits'] = structuredClone(shipped.kits);

/** A player's name is cut to this many UTF-16 code units. */
export const MAX_PLAYER_NAME = 16;
/** Roles in roster and identifier order. */
export const ROLES: readonly Role[] = ROLE_ORDER;
/** The kit preferred when none is chosen; content must still offer it. */
export const DEFAULT_KIT: Kit = 'warden';
/** Escape pods a match starts with. A rule, not a roster capacity or a content field. */
export const INITIAL_ESCAPE_SLOTS = 3;
