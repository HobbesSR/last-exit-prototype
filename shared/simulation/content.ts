import type { MapSize, MatchContent, Role, Tick, WeaponType } from '../types.ts';
import { CONTENT_FILES, CONTENT_SETS } from '../config/content.ts';
import { actorSizes, type ActorSizes, type RoleGeometry } from '../config/body.ts';
import { reachLimit } from '../config/reach.ts';

/** The reaches a content states, without their basis. */
type ReachName = Exclude<keyof MatchContent['reaches'], 'basis'>;

// Compile-time key checks on the content files (review 1742 on #1985): a file whose top-level keys are not
// `MatchContent` keys, whose role geometry names a size `RoleGeometry` does not have, whose reaches or respawn name
// an unknown rule, or whose `weaponDamageShift` names an unknown weapon (review 1935), fails `npm run typecheck`
// with the offending key in the message.
type Files = typeof CONTENT_FILES;
type UnknownKeys = { [Id in keyof Files]: Exclude<keyof Files[Id], keyof MatchContent | 'extends'> }[keyof Files];
type GeometryKeys<G> = { [R in keyof G]: Exclude<keyof G[R], keyof RoleGeometry>
  | (G[R] extends { legacy: infer L } ? Exclude<keyof L, keyof NonNullable<RoleGeometry['legacy']>> : never) }[keyof G];
// Every file that states role geometry is checked, not only content-6 (review 1745).
type UnknownGeometryKeys = { [Id in keyof Files]: Files[Id] extends { actorPhysics: { geometry: infer G } } ? GeometryKeys<G> : never }[keyof Files];
// A file's `reaches` and `respawn` blocks name only rules those types have (review 1752).
type UnknownRuleKeys = { [Id in keyof Files]:
  | (Files[Id] extends { reaches: infer R } ? Exclude<keyof R, keyof MatchContent['reaches']> : never)
  | (Files[Id] extends { respawn: infer R } ? Exclude<keyof R, keyof MatchContent['respawn']> : never) }[keyof Files];
type UnknownShiftKeys = { [Id in keyof Files]: Files[Id] extends { weaponDamageShift: infer S } ? Exclude<keyof S, WeaponType> : never }[keyof Files];
type NoKeys<K> = [K] extends [never] ? true : K;
/** `true` while every content file's keys are known; otherwise the unknown keys, which `true` cannot satisfy. */
export const CONTENT_KEYS_CHECKED: [NoKeys<UnknownKeys>, NoKeys<UnknownGeometryKeys>, NoKeys<UnknownRuleKeys>, NoKeys<UnknownShiftKeys>]
  = [true, true, true, true];

// The values a match's `MatchContent` is pinned to, and the copy it takes of them.
/*
 *
 * Weapon and kit tables and the tick-denominated rules were read straight from module constants, so
 * a match had no content of its own: it used whatever the process happened to hold. That is fine
 * while the numbers never change, and stops being fine the moment they do. A recording header could
 * not identify the tuning that produced its frames, and a match in progress would change under its
 * players.
 *
 * Pinning is what makes a content change a versioned event rather than an ambient one. A match takes
 * a copy at creation and reads that copy for the rest of its life; the copy is deep frozen, so the
 * simulation cannot edit the balance it is running under even by accident. The recording records
 * which set it was, so a reader can say what the numbers meant rather than guessing.
 *
 * Deliberately not in `Snapshot`. Content is fixed for the whole match, so a per-frame copy would
 * repeat the same tables thousands of times; the recording header names it once instead.
 */

/**
 * The content set this build ships.
 *
 * Bump it when any value in `defaultContent` changes, the way a recording's schema is bumped for a
 * format change. It identifies balance, where `VERSION` identifies rules: two matches can run the
 * same rules over different numbers, and a reader looking at an old recording needs to tell which.
 *
 * `content-20` (#1788, Corey 2026-12-13) adopts the batch over `content-19`: manual tool pickup (E or Hand takes or
 * swaps a tool, #1741) and the explosive barrel's rules (#1739), which pair with region barrel placement (#1656).
 * `content-19` (#1625) adopts the playtest batch: size-based match and hazard timing, slower bleed,
 * manual firearm pickup, auto-reload on empty fire, and death blood with gladiator investigation.
 * `content-18` (#1590) adopts stage 8's `content-tools-5`: the Q-slot grappling hook, shield projector with 1-, 2- and 3-charge
 * cells, stun pulse, dash and four throwables, and bots that use the stun pulse and throwables (F-21, B-10). Corey adopted the
 * whole set to playtest it as the default; its tiers and tuning are stand-ins (17.8).
 * `content-17` (#1558) adopts stage 7's `content-bleed-1`: bleed with its blood, the bandage, the channelled health kit and
 * burn from fire (F-23). Its numbers are stand-ins (14, 17.8 "Still open").
 * `content-16` (#1538) carries the channel and the exit list: `channelTicks` (a charge or an escape holds that long; movement
 * or a stun loses its progress) and `exitSlots` per exit, one for now (17.8 LR11, LR12). Every older set carries the same defaults.
 * `content-15` (#1531) adopts stage 5's weapon tiers (`content-weapons-1`) and tiers the consumables and battery after
 * Corey's 2026-12-03 playtest: medkit 1, shield 3, battery 3 (17.8).
 * `content-14` (#1463) activates `content-13` (four ordinary slots + dedicated empty tool slot, #1462) together with
 * #1487's reloading and three ammo catalogue items (`pistol`, `automatic`, `shotgun`).
 * `content-12` (Corey, 2026-11-23, #1303) adopts what `content-8` to `content-12` built: heard gunfire, temperament,
 * selectable transit, and gladiator bots that hunt a front, repel and goalkeep at the exit instead of parking at a station.
 * `content-7` adopted portal-graph planning for gladiators (#682, #865). `content-6` was the first set built
 * for the physics engine (#523). Content 1 to 5 and `content-equipment-1` ran the retired legacy mover (#920);
 * old recordings that name them are labelled from `presentation.ts`, and this module no longer builds them.
 */
export const CONTENT_ID = 'content-27';

/** Recursively freeze, so a match cannot edit the balance it is running under. */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

// The shipped sets are JSON under `shared/config/content/<id>.json` (#1982), built by `shared/config/content.ts`: a
// file is `content-6` written out whole, or names the set it `extends` and carries the top-level keys it replaces. Each
// set's history, since JSON has no comments. The key order a built set has is what recordings and the frozen fixture keep.
//
// content-6: the first physics set (#523). It kept the legacy mover's last set's numbers (content-5) and added narrow
//   character bodies, physical items and props, the hook kit, and temporary body detours for planning (#921 folded in the
//   P2 to P8 stage sets it was built from; 42.12 to 42.19). Written out whole since #920 retired content 1 to 5; its key
//   order is theirs. Ground capacity covers every live zone size: 65,536 holds a 72x36 map (about 31,000 items) twice
//   over. The drop reserve exists because a real 12x6 map has 974 items, which fill the world's 128 dynamic bodies
//   (11 actors and 117 items) at tick 0, so no player could drop anything. The hook tuning is provisional. Contestants
//   know what they have discovered (15); bots plan over free-space tiles (22.6, #424), spreading a repath over ticks and
//   repairing a change near them at once (#470, #948).
//   Each role's `legacy` geometry block holds the sizes that predate one size per role (#1982): hurt, hit and navigation clearance.
//   Its `reaches` and `respawn` blocks state what the core and the client once held as constants (#1982): each interaction reach,
//   measured from centres (`basis`), and the rules for where a gladiator may respawn.
// content-7: gladiators plan trips across regions over the portal graph, a leg at a time (#682).
// content-8: gunfire is heard (#684). Placeholders, deliberately detuned (17.3 #26): ranges far beyond a fair game's, so
//   gladiators hear shots on today's maps, set by `tools/navigation/hunter-report.mjs` (42.22); four seconds' fade.
// content-9: bots act on what they hear, by temperament (#685, 17.3 #26).
// content-10: gladiators choose their transit destination (#692, 17.3 #26). Travel time scales with distance, tuned here
//   to behave as the instant transit before it.
// content-11: gladiator bots sweep regions ahead of the wall and take transit when it is quicker (#683, 17.3 #26).
// content-12: gladiator bots sweep coarse waypoints along an estimated contestant front, repel each other when targetless,
//   and goalkeep at the exit once evidence places a contestant further right (#681, 17.3 #26).
// content-13: the dedicated tool slot.
// content-14: activates reloading and ammo catalogue items alongside the dedicated tool slot (#1462, #1487, #1463).
// content-weapons-1: stage 5 opt-in (#1522). Kept for replays now that `content-15` adopts it.
// content-15: stage 5's tiers by default, and the playtest's item tiers (#1531, 17.8 "Playtest feedback"; shield removed
//   in #1602).
// content-16: channels replace charging, and each exit holds `exitSlots` (17.8 LR11, LR12, #1538); the base carries both
//   for every set.
// content-bleed-1: stage 7's opt-in (#1558): bleed, the bandage and the channelled health kit. The numbers are
//   placeholders (17.8 "Still open"), generous so the mechanic happens in bot matches. Kept for replays now that
//   `content-17` adopts it. A decal lasts a minute (1,200 ticks) once landed: long enough to follow a trail, short enough
//   to tell old from new. Each step drains a fifth of what is pending, never less than 2 (#1570): stand-ins, like the
//   rest. A drop flies 4 ticks and lands 20 to 44 units away, within a quarter-turn arc centred opposite the bleeder's
//   aim (#1558 step 4). Burn (#1558 step 5): the flame is all fire and the closing wall half, placeholders like the bleed
//   numbers.
// content-17: stage 7 by default (#1558 step 7): bleed, blood, the bandage, the channelled kit and burn, with the same
//   stand-ins.
// content-tools-1 to -5: stage 8's tool experiments, one more tool each (grappling hook; cells, shield projector; stun
//   pulse; dash; the four throwables).
// content-18: stage 8 by default (#1590): every tool experiment, with the same stand-ins. The content-tools sets stay for
//   replays.
// content-auto-reload-1: opt-in auto-reload when firing an empty weapon (#1615, batched for #1625).
// content-manual-weapon-pickup-1: opt-in manual firearm pickup (batched for #1625).
// content-bleed-2: opt-in bleed drain: 15% of what is pending, at least 2 (#1620, batched for #1625).
// content-death-blood-1: opt-in death blood fountain (#1621, batched for #1625): 8 drops flying 6 ticks to land 16 to 56
//   units away, lasting a minute. content-blood-search-1 adds `bloodSearch`.
// content-match-timing-1: opt-in match and wall schedule by map size (#1613, batched for #1625).
// content-19: adopts the batch above; its `bleed` and `deathBlood` are those of content-bleed-2 and
//   content-blood-search-1, written out in full.
// content-manual-tool-pickup-1: opt-in manual tool pickup: E or Hand takes a tool or swaps out the held one (#1741,
//   batched for the next content set).
// content-explosive-barrel-1: opt-in explosive barrel placeable mechanics (#1739, batched for the next content set); its
//   body is `EXPLOSIVE_BARREL_BODY` as it was when the set was frozen.
// content-20: adopts both experiments above (#1788).
// content-21 adopts content-common-tier-1 (#1826, #1986): bandages and loose ammunition
//   (ammo-pistol, ammo-automatic, ammo-shotgun) move to catalogue tier 0; medkit and 1-charge cell stay tier 1.
// content-22 derives gladiator navigation clearance from the physics body and scale margin (#2037).
// content-bleed-3: opt-in longer bleed, so a bandage is worth reaching: 2.5% of what is pending each step, at least 0.5, and
//   1.5 times the bleed per hit with direct damage cut to match (`weaponDamageShift`, and the kits' melee damage).
// content-23 adopts content-bleed-3 (#2215).
// content-gladiators-1 (#2223) opts into the four pursuit kits, station drafts, timed rail and wall impacts.
// content-mine-fuse-1 (#2228): opt-in fuse, long enough that running straight across a mine just clears its blast (14).
// content-24 adopts both sets above (#2223, #2228).
// content-25 (#2248) adds triggered jets, predictive turrets, directional cameras and freeze with Ice spike.
// content-26 (#2251, #2252, #2254, #2258) adds wall escape, searchable weapons, two-card drafts and anchored webs.
// content-27 (#2261) adds station lamps, turret deployment, bot avoidance, a frost tank and slower Brawler pursuit.
// The files are data, not checked against `MatchContent` here: the content tests and the frozen fixture are the check.
const SHIPPED = CONTENT_SETS as unknown as Readonly<Record<string, MatchContent>>;

/** Return an independent, deeply frozen copy of a shipped content set. */
export function contentById(id: string): MatchContent {
  const source = Object.hasOwn(SHIPPED, id) ? SHIPPED[id] : undefined;
  if (!source) throw new RangeError(`Unknown content id: ${id}`);
  return deepFreeze(structuredClone(source));
}

/**
 * A match's own copy of content a recording carried (26, #1566): the effective values the match ran under, which
 * replay uses rather than whatever this build ships under the same ID.
 */
export function recordedContent(content: MatchContent): MatchContent {
  if (!content || typeof content !== 'object' || typeof content.id !== 'string') throw new RangeError('Invalid recorded content');
  return deepFreeze(structuredClone(content));
}

/** A match's own copy of the shipped default content. */
export function defaultContent(): MatchContent {
  return contentById(CONTENT_ID);
}

/** Every size of both roles in a content set's actor physics (52 "Units and scale", #1982). */
export const contentSizes = (content: Pick<MatchContent, 'actorPhysics'>): ActorSizes => actorSizes(content.actorPhysics.geometry);

let shipped: ActorSizes | undefined;
/** The shipped default content's role sizes, for callers that have no match: map tools, Map Lab, generation metrics. */
export function defaultActorSizes(): ActorSizes {
  return shipped ??= contentSizes(defaultContent());
}

/**
 * The greatest distance between centres that `reach` allows `actor` (14, #1982): the content's reach, plus under an `edge`
 * basis the actor's hurt radius, and the target's where the target is an actor too (`melee`, `warden`, `specter`, `stunPulse`).
 * A check is `distance < limit`, as it was against the bare reach.
 */
export function contentReach(content: Pick<MatchContent, 'actorPhysics' | 'reaches'>, reach: ReachName, actor: Role, target?: Role): number {
  return limitFor(content.reaches, contentSizes(content), reach, actor, target);
}

const limitFor = (reaches: MatchContent['reaches'], sizes: ActorSizes, reach: ReachName, actor: Role, target?: Role): number =>
  reachLimit(reaches[reach], reaches.basis, sizes[actor].hurt, target ? sizes[target].hurt : 0);

let defaults: MatchContent | undefined;
/**
 * `contentReach` for the shipped default content, for callers that have no match: the browser client's hints, which
 * are sent only the presentation descriptor, not the content (#1566), and the labs. A hint only; the core decides.
 */
export function defaultReach(reach: ReachName, actor: Role, target?: Role): number {
  return limitFor((defaults ??= defaultContent()).reaches, defaultActorSizes(), reach, actor, target);
}

export type MapSizeInput = MapSize | { zoneWidth: number; zoneHeight: number };

/** Resolve the authored live map size key (`12x6`, `24x12`, `36x18`) from a size label or zone counts. */
export function mapSizeKey(size?: MapSizeInput): MapSize | undefined {
  if (!size) return undefined;
  const key = typeof size === 'string' ? size : `${size.zoneWidth}x${size.zoneHeight}`;
  return key === '12x6' || key === '24x12' || key === '36x18' ? key : undefined;
}

/** Match duration in ticks for a given map size, falling back to `content.durationTicks` (#1626). */
export function matchDuration(content: Pick<MatchContent, 'durationTicks' | 'durationTicksBySize'>, size?: MapSizeInput): Tick {
  const key = mapSizeKey(size);
  return (key ? content.durationTicksBySize?.[key] : undefined) ?? content.durationTicks;
}
