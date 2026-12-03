import type { AmmoFamily, MatchContent, WeaponSpec, WeaponType } from '../types.ts';

type Magazine = NonNullable<MatchContent['reloading']>['weapons'][WeaponType];
type ItemMetadata = { tier: number; labels: readonly string[] };
type WeaponDefinition = ItemMetadata & {
  kind: 'weapon'; id: string; weaponType: WeaponType; spec: WeaponSpec;
  ammoFamily: AmmoFamily; hearingRange: number; magazine?: Magazine;
};

export type ItemDefinition = WeaponDefinition | (ItemMetadata & (
  | { kind: 'battery'; id: 'cell'; chargeTicks: number }
  | { kind: 'consumable'; id: 'medkit' | 'shield'; amount: number; stackCapacity: number; cooldown: number }
  | { kind: 'tool'; id: string }
  | { kind: 'ammo'; id: string; family: AmmoFamily; count: number }
));

// Authored item values. MatchContent retains its historical shape for recordings and callers.
export const SHIPPED_ITEMS = {
  pistol: { kind: 'weapon', id: 'pistol', weaponType: 'pistol', ammoFamily: 'pistol', tier: 1, labels: ['weapon', 'pistol'],
    spec: { name: 'Pistol', ammo: 48, maxAmmo: 192, cooldown: 8, damage: 10, speed: 35, life: 24, spread: [0] }, hearingRange: 8000 },
  rifle: { kind: 'weapon', id: 'rifle', weaponType: 'rifle', ammoFamily: 'automatic', tier: 1, labels: ['weapon', 'rifle'],
    spec: { name: 'Rifle', ammo: 90, maxAmmo: 360, cooldown: 4, damage: 6, speed: 44, life: 28, spread: [0] }, hearingRange: 10000 },
  shotgun: { kind: 'weapon', id: 'shotgun', weaponType: 'shotgun', ammoFamily: 'shotgun', tier: 1, labels: ['weapon', 'shotgun'],
    spec: { name: 'Shotgun', ammo: 24, maxAmmo: 96, cooldown: 18, damage: 7, speed: 30, life: 12, spread: [-0.18, -0.09, 0, 0.09, 0.18] }, hearingRange: 12000 },
  'ammo-pistol': { kind: 'ammo', id: 'ammo-pistol', tier: 1, labels: ['ammo'], family: 'pistol', count: 12 },
  'ammo-automatic': { kind: 'ammo', id: 'ammo-automatic', tier: 1, labels: ['ammo'], family: 'automatic', count: 30 },
  'ammo-shotgun': { kind: 'ammo', id: 'ammo-shotgun', tier: 1, labels: ['ammo'], family: 'shotgun', count: 6 },
  cell: { kind: 'battery', id: 'cell', tier: 1, labels: ['battery'], chargeTicks: 5 * 20 },
  medkit: { kind: 'consumable', id: 'medkit', tier: 1, labels: ['consumable', 'health'], amount: 40, stackCapacity: 3, cooldown: 20 },
  shield: { kind: 'consumable', id: 'shield', tier: 1, labels: ['consumable', 'shield'], amount: 30, stackCapacity: 3, cooldown: 20 },
} satisfies Record<string, ItemDefinition>;

export const AMMO_ITEM_IDS = ['ammo-pistol', 'ammo-automatic', 'ammo-shotgun'] as const;

export const SHIPPED_ITEM_IDS = ['pistol', 'rifle', 'shotgun', 'cell', 'medkit', 'shield'] as const;

const authoredItems: Readonly<Record<string, ItemDefinition>> = SHIPPED_ITEMS;

function resolveWeapon(content: MatchContent, item: WeaponDefinition): WeaponDefinition {
  const { magazine: authoredMagazine, weaponType, tier, ...definition } = item;
  const legacy = tier === 1;
  const magazine = content.reloading
    ? (legacy ? undefined : authoredMagazine) ?? content.reloading.weapons[weaponType]
    : undefined;
  return {
    ...definition, weaponType, tier, spec: legacy ? content.weapons[weaponType] : item.spec,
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
  return ids.map(id => {
    if (!Object.hasOwn(authoredItems, id)) throw new RangeError(`Unknown item definition: ${id}`);
    const item = authoredItems[id]!;
    if (!Number.isInteger(item.tier) || item.tier < 1 || item.tier > 5) {
      throw new RangeError(`Item ${id} has invalid tier ${item.tier}. Expected an integer from 1 to 5.`);
    }
    if (item.kind === 'weapon') {
      if (item.tier === 1 ? id !== item.weaponType : !selectedIds.has(item.weaponType)) {
        throw new RangeError(`Weapon ${id} requires the canonical tier-1 definition ${item.weaponType}`);
      }
      const key = `${item.weaponType}:${item.tier}`;
      if (weaponTiers.has(key)) throw new RangeError(`Duplicate weapon type and tier in content: ${key}`);
      weaponTiers.add(key);
      return resolveWeapon(content, item);
    }
    return item.kind === 'battery' ? { ...item, chargeTicks: content.cellChargeTicks } : item;
  });
}
