import type { AmmoFamily, MatchContent, Tick, ToolKind, WeaponSpec, WeaponType } from '../types.ts';

type Magazine = NonNullable<NonNullable<MatchContent['reloading']>['weapons'][WeaponType]>;
type ItemMetadata = { tier: number; labels: readonly string[] };
type WeaponDefinition = ItemMetadata & {
  kind: 'weapon'; id: string; weaponType: WeaponType; spec: WeaponSpec;
  ammoFamily: AmmoFamily; hearingRange: number; magazine?: Magazine;
};

export interface ThrowableTuning {
  stackCapacity: number;
  spawnCount: number;
  cooldown: number;
  speed: number;
  life: number;
  blastRadius: number;
  damage: number;
  impulse: number;
  actorImpulseLimit: number;
  stunTicks: number;
  silent: boolean;
}

export type ItemDefinition = WeaponDefinition | (ItemMetadata & (
  | { kind: 'battery'; id: string; /** Whole charges the cell holds (17.8 LR11). */ capacity: number }
  | { kind: 'consumable'; id: 'medkit'; amount: number; stackCapacity: number; cooldown: number }
  | { kind: 'tool'; id: ToolKind; cooldown?: Tick; throwable?: ThrowableTuning }
  /** A bandage (#1558): on the ground until a bleeding contestant takes it, which ends the bleed. */
  | { kind: 'cure'; id: 'bandage' }
  | { kind: 'ammo'; id: string; family: AmmoFamily; count: number }
));

// Authored item values. MatchContent retains its historical shape for recordings and callers.
const BASE_ITEMS = {
  pistol: { kind: 'weapon', id: 'pistol', weaponType: 'pistol', ammoFamily: 'pistol', tier: 1, labels: ['weapon', 'pistol'],
    spec: { name: 'Pistol', ammo: 48, maxAmmo: 192, cooldown: 8, damage: 10, speed: 35, life: 24, spread: [0] }, hearingRange: 8000 },
  rifle: { kind: 'weapon', id: 'rifle', weaponType: 'rifle', ammoFamily: 'automatic', tier: 1, labels: ['weapon', 'rifle'],
    spec: { name: 'Rifle', ammo: 90, maxAmmo: 360, cooldown: 4, damage: 6, speed: 44, life: 28, spread: [0] }, hearingRange: 10000 },
  shotgun: { kind: 'weapon', id: 'shotgun', weaponType: 'shotgun', ammoFamily: 'shotgun', tier: 1, labels: ['weapon', 'shotgun'],
    spec: { name: 'Shotgun', ammo: 24, maxAmmo: 96, cooldown: 18, damage: 7, speed: 30, life: 12, spread: [-0.18, -0.09, 0, 0.09, 0.18] }, hearingRange: 12000 },
  smg: { kind: 'weapon', id: 'smg', weaponType: 'smg', ammoFamily: 'automatic', tier: 1, labels: ['weapon', 'smg'],
    spec: { name: 'SMG', ammo: 24, maxAmmo: 120, cooldown: 3, damage: 4, speed: 36, life: 11, spread: [0], bloom: 0.06 }, hearingRange: 8000 },
  'ammo-pistol': { kind: 'ammo', id: 'ammo-pistol', tier: 1, labels: ['ammo'], family: 'pistol', count: 12 },
  'ammo-automatic': { kind: 'ammo', id: 'ammo-automatic', tier: 1, labels: ['ammo'], family: 'automatic', count: 30 },
  'ammo-shotgun': { kind: 'ammo', id: 'ammo-shotgun', tier: 1, labels: ['ammo'], family: 'shotgun', count: 6 },
  cell: { kind: 'battery', id: 'cell', tier: 1, labels: ['battery'], capacity: 1 },
  'cell-2': { kind: 'battery', id: 'cell-2', tier: 2, labels: ['battery'], capacity: 2 },
  'cell-3': { kind: 'battery', id: 'cell-3', tier: 3, labels: ['battery'], capacity: 3 },
  'shield-projector': { kind: 'tool', id: 'shield-projector', tier: 3, labels: ['tool'] },
  'stun-pulse': { kind: 'tool', id: 'stun-pulse', tier: 3, labels: ['tool'] },
  dash: { kind: 'tool', id: 'dash', tier: 2, labels: ['tool'], cooldown: 120 },
  medkit: { kind: 'consumable', id: 'medkit', tier: 1, labels: ['consumable', 'health'], amount: 40, stackCapacity: 3, cooldown: 20 },
  bandage: { kind: 'cure', id: 'bandage', tier: 1, labels: ['consumable', 'health'] },
  'grappling-hook': { kind: 'tool', id: 'grappling-hook', tier: 4, labels: ['tool'], cooldown: 100 },
  'concussion-grenade': { kind: 'tool', id: 'concussion-grenade', tier: 1, labels: ['tool', 'throwable'],
    throwable: { stackCapacity: 3, spawnCount: 2, cooldown: 30, speed: 24, life: 18, blastRadius: 130, damage: 0, impulse: 500, actorImpulseLimit: 600, stunTicks: 0, silent: false } },
  'throwing-star': { kind: 'tool', id: 'throwing-star', tier: 2, labels: ['tool', 'throwable'],
    throwable: { stackCapacity: 5, spawnCount: 3, cooldown: 6, speed: 48, life: 18, blastRadius: 0, damage: 35, impulse: 0, actorImpulseLimit: 0, stunTicks: 0, silent: true } },
  flashbang: { kind: 'tool', id: 'flashbang', tier: 3, labels: ['tool', 'throwable'],
    throwable: { stackCapacity: 3, spawnCount: 2, cooldown: 30, speed: 24, life: 18, blastRadius: 140, damage: 0, impulse: 0, actorImpulseLimit: 0, stunTicks: 40, silent: false } },
  'explosive-grenade': { kind: 'tool', id: 'explosive-grenade', tier: 4, labels: ['tool', 'throwable'],
    throwable: { stackCapacity: 3, spawnCount: 2, cooldown: 30, speed: 24, life: 18, blastRadius: 120, damage: 50, impulse: 300, actorImpulseLimit: 600, stunTicks: 0, silent: false } },
} satisfies Record<string, ItemDefinition>;

export const AMMO_ITEM_IDS = ['ammo-pistol', 'ammo-automatic', 'ammo-shotgun'] as const;

export const SHIPPED_ITEM_IDS = ['pistol', 'rifle', 'shotgun', 'cell', 'medkit'] as const;

function validTier(tier: number): boolean {
  return Number.isInteger(tier) && tier >= 0 && tier <= 5;
}

function validWeaponTier(tier: number): boolean {
  return Number.isInteger(tier) && tier >= 1 && tier <= 5;
}

/** Expand an authored set of overrides into independent single-tier catalogue definitions. */
export function expandWeaponTemplate(base: WeaponDefinition, tiers: readonly { tier: number; spec: Partial<WeaponSpec> }[]): WeaponDefinition[] {
  if (base.tier !== 1 || base.id !== base.weaponType) throw new RangeError('Weapon templates require a canonical tier-1 base');
  const seen = new Set<number>();
  return tiers.map(({ tier, spec }) => {
    if (!validWeaponTier(tier)) throw new RangeError(`Invalid weapon template tier: ${tier}`);
    if (seen.has(tier)) throw new RangeError(`Duplicate weapon template tier: ${tier}`);
    seen.add(tier);
    const tuning = { ...base.spec, ...spec };
    const id = tier === 1 ? base.id : `${base.id}-tier-${tier}`;
    return { ...base, id, tier, spec: { ...tuning, spread: [...tuning.spread] } };
  });
}

// Provisional family-specific tuning. Existing content selects none of these variants.
const upgradeTiers = [2, 3, 4, 5];
const variants = [
  ...expandWeaponTemplate(BASE_ITEMS.pistol, upgradeTiers.map(tier => ({ tier, spec: { damage: 8 + 2 * tier } }))),
  ...expandWeaponTemplate(BASE_ITEMS.rifle, upgradeTiers.map(tier => ({ tier, spec: { damage: 5 + tier } }))),
  ...expandWeaponTemplate(BASE_ITEMS.shotgun, upgradeTiers.map(tier => ({ tier, spec: { damage: 6 + tier, cooldown: 19 - tier } }))),
  ...expandWeaponTemplate(BASE_ITEMS.smg, upgradeTiers.map(tier => ({ tier, spec: { damage: 3 + tier, bloom: 0.06 - 0.005 * (tier - 1) } }))),
];

export const SHIPPED_ITEMS = { ...BASE_ITEMS, ...Object.fromEntries(variants.map(item => [item.id, item])) };
const authoredItems: Readonly<Record<string, ItemDefinition>> = SHIPPED_ITEMS;

/** Authored throwable tuning for a stackable tool, or undefined for non-throwables. */
export function throwableTuning(id: string): ThrowableTuning | undefined {
  const def = authoredItems[id];
  return def?.kind === 'tool' ? def.throwable : undefined;
}

/** Authored cooldown in ticks for an active tool, or undefined when the tool has no cooldown. */
export function toolCooldown(id: string): Tick | undefined {
  const def = authoredItems[id];
  return def?.kind === 'tool' ? def.throwable?.cooldown ?? def.cooldown : undefined;
}

function resolveWeapon(content: MatchContent, item: WeaponDefinition): WeaponDefinition {
  const { magazine: authoredMagazine, weaponType, tier, ...definition } = item;
  const legacy = tier === 1;
  const spec = legacy ? content.weapons[weaponType] : item.spec;
  if (!spec) throw new RangeError(`Content is missing weapon tuning for ${weaponType}`);
  const magazine = content.reloading
    ? (legacy ? undefined : authoredMagazine) ?? content.reloading.weapons[weaponType]
    : undefined;
  return {
    ...definition, weaponType, tier, spec,
    hearingRange: content.hearing ? (legacy ? content.hearing.ranges[weaponType] ?? 0 : item.hearingRange) : 0,
    ...(magazine ? { magazine } : {}),
  };
}

/** The optional tier-specific definition selected by this match. Legacy qualities use base tuning. */
export function weaponVariant(content: MatchContent, weaponType: WeaponType, tier: number | undefined): WeaponDefinition | undefined {
  if (tier === undefined || tier === 1) return;
  for (const id of content.itemIds ?? SHIPPED_ITEM_IDS) {
    const item = authoredItems[id];
    if (item?.kind === 'weapon' && item.weaponType === weaponType && item.tier === tier) return resolveWeapon(content, item);
  }
}

/** Resolve selected definitions and apply the pinned content's legacy tuning overrides. */
export function itemCatalogue(content: MatchContent): readonly ItemDefinition[] {
  const ids = content.itemIds ?? SHIPPED_ITEM_IDS;
  const selectedIds = new Set(ids);
  if (selectedIds.size !== ids.length) throw new RangeError('Duplicate item definition in content');
  const weaponTiers = new Set<string>();
  for (const id of Object.keys(content.itemLabels ?? {})) {
    if (!selectedIds.has(id)) throw new RangeError(`Label override for unselected item ${id}`);
  }
  for (const id of Object.keys(content.itemTiers ?? {})) {
    if (!selectedIds.has(id)) throw new RangeError(`Tier override for unselected item ${id}`);
    if (authoredItems[id]?.kind === 'weapon') throw new RangeError(`Weapon ${id} takes its tier from its definition`);
  }
  return ids.map(id => {
    if (!Object.hasOwn(authoredItems, id)) throw new RangeError(`Unknown item definition: ${id}`);
    const authored = authoredItems[id]!;
    const tier = content.itemTiers?.[id];
    const labels = content.itemLabels?.[id];
    const item = {
      ...authored,
      tier: tier === undefined ? authored.tier : tier,
      labels: labels ? [...new Set([...authored.labels, ...labels])] : authored.labels,
    };
    if (!validTier(item.tier)) {
      throw new RangeError(`Item ${id} has invalid tier ${item.tier}. Expected an integer from 0 to 5.`);
    }
    if (item.kind === 'weapon') {
      if (!validWeaponTier(item.tier)) {
        throw new RangeError(`Weapon ${id} has invalid tier ${item.tier}. Expected an integer from 1 to 5.`);
      }
      if (item.tier === 1 ? id !== item.weaponType : !selectedIds.has(item.weaponType)) {
        throw new RangeError(`Weapon ${id} requires the canonical tier-1 definition ${item.weaponType}`);
      }
      const key = `${item.weaponType}:${item.tier}`;
      if (weaponTiers.has(key)) throw new RangeError(`Duplicate weapon type and tier in content: ${key}`);
      weaponTiers.add(key);
      return resolveWeapon(content, item);
    }
    if (item.kind === 'tool') {
      if (item.cooldown !== undefined && (!Number.isInteger(item.cooldown) || item.cooldown < 0)) {
        throw new RangeError(`Item ${id} has invalid tool cooldown`);
      }
      if (item.cooldown !== undefined && item.throwable) {
        throw new RangeError(`Item ${id} cannot set both tool cooldown and throwable tuning`);
      }
      if ((id === 'dash' || id === 'grappling-hook') && item.cooldown === undefined) {
        throw new RangeError(`Item ${id} requires a tool cooldown`);
      }
      if (item.throwable) {
        const { stackCapacity, spawnCount, speed, life } = item.throwable;
        if (stackCapacity < 1 || spawnCount < 1 || spawnCount > stackCapacity || speed <= 0 || life < 1) {
          throw new RangeError(`Item ${id} has invalid throwable tuning`);
        }
      }
    }
    return item;
  });
}
