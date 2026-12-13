import type { MapSize, MatchContent, Tick } from '../types.ts';
import { EXPLOSIVE_BARREL_BODY } from '../physics/types.ts';
import { AMMO_ITEM_IDS, SHIPPED_ITEM_IDS, SHIPPED_ITEMS, STAGE_5_WEAPON_IDS } from './item-catalogue.ts';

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
export const CONTENT_ID = 'content-20';

/** Recursively freeze, so a match cannot edit the balance it is running under. */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

// The first physics set (#523). It kept the legacy mover's last set's numbers (content-5) and added narrow character
// bodies, physical items and props, the hook kit, and temporary body detours for planning (#921 folded in the P2 to P8
// stage sets it was built from; 42.12 to 42.19). Written out whole since #920 retired content 1 to 5; its key order is
// theirs, which recordings and the frozen fixture keep. Ground capacity covers every live zone size: 65,536 holds a
// 72x36 map (about 31,000 items) twice over. The drop reserve exists because a real 12x6 map has 974 items, which fill
// the world's 128 dynamic bodies (11 actors and 117 items) at tick 0, so no player could drop anything. The hook tuning
// is provisional.
const CONTENT_6: MatchContent = {
  id: 'content-6',
  itemIds: SHIPPED_ITEM_IDS,
  roster: {
    contestants: ['Mica', 'Juno', 'Patch', 'Pip', 'Nova', 'Rook', 'Echo', 'Sol'],
    gladiators: [{ name: 'IRONCLAD', kit: 'warden' }, { name: 'VESPER', kit: 'specter' }, { name: 'BLAZE', kit: 'striker' }],
  },
  weapons: {
    pistol: SHIPPED_ITEMS.pistol.spec,
    rifle: SHIPPED_ITEMS.rifle.spec,
    shotgun: SHIPPED_ITEMS.shotgun.spec,
  },
  kits: {
    warden: { name: 'Warden', color: 0xff6b70, damage: 24, cooldown: 110, skill: 'Shockwave' },
    specter: { name: 'Specter', color: 0xb39aff, damage: 19, cooldown: 150, skill: 'Pulse scan' },
    striker: { name: 'Striker', color: 0xffba62, damage: 29, cooldown: 95, skill: 'Overdrive' },
    hook: { name: 'Hook', color: 0x77dddd, damage: 24, cooldown: 140, skill: 'Hook / release' },
  },
  traps: {
    mine: { trigger: 65, blast: 120, damage: 45 },
    turret: { range: 650, cooldown: 35, speed: 24, damage: 12, life: 30 },
    flame: { cycle: 160, warnAt: 80, fireAt: 120, interval: 5, range: 240, cone: 0.8, damage: 6 },
    spider: { leash: 360, acquire: 240, step: 5, grapple: 150, cooldown: 50, stun: 30, damage: 10 },
  },
  durationTicks: 600 * 20,
  channelTicks: 60,
  exitSlots: 1,
  gladiatorRespawnTicks: 20 * 20,
  hazardGraceTicks: 60 * 20,
  // Contestants know what they have discovered (15); bots plan over free-space tiles (22.6, #424), spreading a repath
  // over ticks and repairing a change near them at once (#470, #948).
  discovery: true,
  actorPhysics: {
    geometry: {
      contestant: { headRadius: 14.109375, bodyRadius: 11.2875, hurtRadius: 12 },
      gladiator: { headRadius: 20.3125, bodyRadius: 16.25, hurtRadius: 23 },
    }, acceleration: 3600, braking: 3600, maxImpulse: 600, maxSpeed: 600,
  },
  itemInstances: { groundCapacity: 65536 },
  worldPhysics: {
    loot: { radius: 6, mass: 0.2, linearDamping: 5, angularDamping: 5, dropSpeed: 60 },
    prop: { hx: 24, hy: 12, mass: 2, friction: 0.4, linearDamping: 2, angularDamping: 2 },
    maxImpulse: 300, dropReserve: 48,
  },
  hook: { range: 500, speed: 900, maxForce: 6000, stiffness: 120, damping: 30, pullSpeed: 240,
    durationTicks: 60, cooldownTicks: 140, standoff: 55, targetDistance: 35, breakDistance: 550 },
  dynamicNavigation: true,
};
const SHIPPED: Record<string, MatchContent> = { 'content-6': CONTENT_6 };
// Gladiators plan trips across regions over the portal graph, a leg at a time (#682); otherwise content-6.
SHIPPED['content-7'] = { ...SHIPPED['content-6'], id: 'content-7', hunterPlanning: 'portals' };
// Gunfire is heard (#684); otherwise content-7. Placeholders, deliberately detuned (17.3 #26): ranges far beyond a fair
// game's, so gladiators hear shots on today's maps, set by `tools/navigation/hunter-report.mjs` (42.22); four seconds' fade.
SHIPPED['content-8'] = { ...SHIPPED['content-7'], id: 'content-8', hearing: { ticks: 4 * 20, ranges: { pistol: SHIPPED_ITEMS.pistol.hearingRange, rifle: SHIPPED_ITEMS.rifle.hearingRange, shotgun: SHIPPED_ITEMS.shotgun.hearingRange } } };
// Bots act on what they hear, by temperament (#685, 17.3 #26); otherwise content-8.
SHIPPED['content-9'] = { ...SHIPPED['content-8'], id: 'content-9', hearingResponse: 'temperament' };
// Gladiators choose their transit destination (#692, 17.3 #26); otherwise content-9. Travel time scales with distance,
// tuned here to behave as the instant transit before it.
SHIPPED['content-10'] = { ...SHIPPED['content-9'], id: 'content-10', transit: 'selectable', transitTime: { base: 0, perUnit: 0 } };
// Gladiator bots sweep regions ahead of the wall and take transit when it is quicker (#683, 17.3 #26); otherwise content-10.
SHIPPED['content-11'] = { ...SHIPPED['content-10'], id: 'content-11', hunting: 'sweep' };
// Gladiator bots sweep coarse waypoints along an estimated contestant front, repel each other when targetless, and goalkeep at the exit once evidence places a contestant further right (#681, 17.3 #26); otherwise content-11.
SHIPPED['content-12'] = { ...SHIPPED['content-11'], id: 'content-12', hunting: 'front' };
SHIPPED['content-13'] = { ...SHIPPED['content-12'], id: 'content-13', dedicatedToolSlot: true };
// Activate reloading and ammo catalogue items alongside the dedicated tool slot (#1462, #1487, #1463).
const CONTENT_14 = SHIPPED['content-14'] = {
  ...SHIPPED['content-13'],
  id: 'content-14',
  itemIds: [...SHIPPED_ITEM_IDS, ...AMMO_ITEM_IDS],
  reloading: {
    weapons: {
      pistol: { family: 'pistol', magazine: 12, reloadTicks: 20 },
      rifle: { family: 'automatic', magazine: 30, reloadTicks: 30 },
      shotgun: { family: 'shotgun', magazine: 6, reloadTicks: 30 },
    },
    reserves: { pistol: 72, automatic: 120, shotgun: 30 },
  },
};

// Stage 5 opt-in (#1522). Kept for replays now that `content-15` adopts it.
const CONTENT_WEAPONS_1 = SHIPPED['content-weapons-1'] = {
  ...CONTENT_14,
  id: 'content-weapons-1',
  itemIds: [...CONTENT_14.itemIds, ...STAGE_5_WEAPON_IDS],
  weapons: { ...CONTENT_14.weapons, smg: SHIPPED_ITEMS.smg.spec },
  hearing: { ticks: CONTENT_14.hearing!.ticks, ranges: { ...CONTENT_14.hearing!.ranges, smg: SHIPPED_ITEMS.smg.hearingRange } },
  reloading: {
    ...CONTENT_14.reloading,
    weapons: { ...CONTENT_14.reloading.weapons, smg: { family: 'automatic', magazine: 24, reloadTicks: 24 } },
  },
};

// Stage 5's tiers by default, and the playtest's item tiers (#1531, 17.8 "Playtest feedback"; shield removed in #1602).
SHIPPED['content-15'] = { ...CONTENT_WEAPONS_1, id: 'content-15', itemTiers: { medkit: 1, cell: 3 } };

// Channels replace charging, and each exit holds `exitSlots` (17.8 LR11, LR12, #1538); the base carries both for every set.
SHIPPED['content-16'] = { ...SHIPPED['content-15'], id: 'content-16' };

// Stage 7's opt-in (#1558): bleed, the bandage and the channelled health kit. The numbers are placeholders (17.8 "Still open"),
// generous so the mechanic happens in bot matches. Kept for replays now that `content-17` adopts it.
SHIPPED['content-bleed-1'] = {
  ...SHIPPED['content-16'],
  id: 'content-bleed-1',
  itemIds: [...SHIPPED['content-16']!.itemIds!, 'bandage'],
  kitChannel: true,
  // A decal lasts a minute (1,200 ticks) once landed: long enough to follow a trail, short enough to tell old from new.
  // Each step drains a fifth of what is pending, never less than 2 (#1570): stand-ins, like the rest.
  // A drop flies 4 ticks and lands 20 to 44 units away, within a quarter-turn arc centred opposite the bleeder's aim (#1558 step 4).
  bleed: { intervalTicks: 10, share: 0.2, floor: 2, weapons: { pistol: 6, rifle: 3, shotgun: 2, smg: 2 }, melee: 10, bloodTicks: 1200,
    flight: { flightTicks: 4, nearDistance: 20, farDistance: 44, arcRadians: Math.PI / 2 } },
  // Burn (#1558 step 5): the flame is all fire and the closing wall half, placeholders like the bleed numbers.
  burn: { flame: 1, wall: 0.5 },
};

// Stage 7 by default (#1558 step 7): bleed, blood, the bandage, the channelled kit and burn, with the same stand-ins.
SHIPPED['content-17'] = { ...SHIPPED['content-bleed-1'], id: 'content-17' };
SHIPPED['content-tools-1'] = { ...SHIPPED['content-17'], id: 'content-tools-1',
  itemIds: [...SHIPPED['content-17']!.itemIds!, 'grappling-hook'] };
SHIPPED['content-tools-2'] = { ...SHIPPED['content-tools-1'], id: 'content-tools-2',
  itemTiers: { ...SHIPPED['content-tools-1']!.itemTiers, cell: 1 },
  itemIds: [...SHIPPED['content-tools-1']!.itemIds!, 'cell-2', 'cell-3', 'shield-projector'] };
SHIPPED['content-tools-3'] = { ...SHIPPED['content-tools-2']!, id: 'content-tools-3',
  itemIds: [...SHIPPED['content-tools-2']!.itemIds!, 'stun-pulse'] };
SHIPPED['content-tools-4'] = { ...SHIPPED['content-tools-3']!, id: 'content-tools-4',
  itemIds: [...SHIPPED['content-tools-3']!.itemIds!, 'dash'] };
SHIPPED['content-tools-5'] = { ...SHIPPED['content-tools-4']!, id: 'content-tools-5',
  itemIds: [...SHIPPED['content-tools-4']!.itemIds!, 'concussion-grenade', 'throwing-star', 'flashbang', 'explosive-grenade'] };

// Stage 8 by default (#1590): every tool experiment, with the same stand-ins. The content-tools sets stay for replays.
SHIPPED['content-18'] = { ...SHIPPED['content-tools-5']!, id: 'content-18' };
// Opt-in auto-reload when firing an empty weapon (#1615, batched for #1625).
SHIPPED['content-auto-reload-1'] = { ...SHIPPED['content-18']!, id: 'content-auto-reload-1', autoReload: true };
SHIPPED['content-manual-weapon-pickup-1'] = { ...SHIPPED['content-18']!, id: 'content-manual-weapon-pickup-1', manualWeaponPickup: true };
// Opt-in bleed drain: 15% of what is pending, at least 2 (#1620, batched for #1625).
SHIPPED['content-bleed-2'] = {
  ...SHIPPED['content-18']!,
  id: 'content-bleed-2',
  bleed: { ...SHIPPED['content-18']!.bleed!, share: 0.15, floor: 2 },
};
// Opt-in death blood fountain (#1621, batched for #1625): 8 drops flying 6 ticks to land 16 to 56 units away, lasting a minute.
SHIPPED['content-death-blood-1'] = { ...SHIPPED['content-18']!, id: 'content-death-blood-1',
  deathBlood: { lifetime: 1200, count: 8, flightTicks: 6, nearDistance: 16, farDistance: 56, minFullness: 0.4, maxFullness: 1.0 } };
SHIPPED['content-blood-search-1'] = { ...SHIPPED['content-death-blood-1']!, id: 'content-blood-search-1', bloodSearch: true };
// Opt-in match and wall schedule by map size (#1613, batched for #1625).
SHIPPED['content-match-timing-1'] = {
  ...SHIPPED['content-18']!,
  id: 'content-match-timing-1',
  durationTicksBySize: { '12x6': 6 * 60 * 20, '24x12': 9 * 60 * 20, '36x18': 12 * 60 * 20 },
  hazardCloseLeadTicks: 30 * 20,
};

SHIPPED['content-19'] = {
  ...SHIPPED['content-match-timing-1']!,
  id: 'content-19',
  bleed: SHIPPED['content-bleed-2']!.bleed,
  manualWeaponPickup: true,
  autoReload: true,
  deathBlood: SHIPPED['content-blood-search-1']!.deathBlood,
  bloodSearch: true,
};
// Opt-in manual tool pickup: E or Hand takes a tool or swaps out the held one (#1741, batched for the next content set).
SHIPPED['content-manual-tool-pickup-1'] = { ...SHIPPED['content-19']!, id: 'content-manual-tool-pickup-1', manualToolPickup: true };
// Opt-in explosive barrel placeable mechanics (#1739, batched for the next content set).
SHIPPED['content-explosive-barrel-1'] = {
  ...SHIPPED['content-19']!,
  id: 'content-explosive-barrel-1',
  explosiveBarrel: {
    ...EXPLOSIVE_BARREL_BODY,
    fuseTicks: 18,
    chainFuseTicks: 6,
    blastRadius: 160,
    damage: 75,
    impulse: 400,
    actorImpulseLimit: 600,
  },
};
// Adopts both experiments above (#1788).
SHIPPED['content-20'] = {
  ...SHIPPED['content-explosive-barrel-1']!,
  id: 'content-20',
  manualToolPickup: true,
};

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
