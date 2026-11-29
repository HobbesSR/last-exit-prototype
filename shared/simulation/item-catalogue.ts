import type { AmmoFamily, MatchContent, WeaponSpec, WeaponType } from '../types.ts';

type Magazine = NonNullable<MatchContent['reloading']>['weapons'][WeaponType];
type ItemMetadata = { tier: number; labels: readonly string[] };

export type ItemDefinition = ItemMetadata & (
  | { kind: 'weapon'; id: WeaponType; spec: WeaponSpec; ammoFamily: AmmoFamily; hearingRange: number; magazine?: Magazine }
  | { kind: 'battery'; id: 'cell'; chargeTicks: number }
  | { kind: 'consumable'; id: 'medkit' | 'shield'; amount: number; stackCapacity: number; cooldown: number }
  | { kind: 'tool'; id: string }
);

// Authored item values. MatchContent retains its historical shape for recordings and callers.
export const SHIPPED_ITEMS = {
  pistol: { kind: 'weapon', id: 'pistol', ammoFamily: 'pistol', tier: 1, labels: ['weapon', 'pistol'],
    spec: { name: 'Pistol', ammo: 48, maxAmmo: 192, cooldown: 8, damage: 10, speed: 35, life: 24, spread: [0] }, hearingRange: 8000 },
  rifle: { kind: 'weapon', id: 'rifle', ammoFamily: 'rifle', tier: 1, labels: ['weapon', 'rifle'],
    spec: { name: 'Rifle', ammo: 90, maxAmmo: 360, cooldown: 4, damage: 6, speed: 44, life: 28, spread: [0] }, hearingRange: 10000 },
  scattergun: { kind: 'weapon', id: 'scattergun', ammoFamily: 'shell', tier: 1, labels: ['weapon', 'scattergun'],
    spec: { name: 'Scattergun', ammo: 24, maxAmmo: 96, cooldown: 18, damage: 7, speed: 30, life: 12, spread: [-0.18, -0.09, 0, 0.09, 0.18] }, hearingRange: 12000 },
  cell: { kind: 'battery', id: 'cell', tier: 1, labels: ['battery'], chargeTicks: 5 * 20 },
  medkit: { kind: 'consumable', id: 'medkit', tier: 1, labels: ['consumable', 'health'], amount: 40, stackCapacity: 3, cooldown: 20 },
  shield: { kind: 'consumable', id: 'shield', tier: 1, labels: ['consumable', 'shield'], amount: 30, stackCapacity: 3, cooldown: 20 },
} satisfies Record<string, ItemDefinition>;

export const SHIPPED_ITEM_IDS = ['pistol', 'rifle', 'scattergun', 'cell', 'medkit', 'shield'] as const;

/** Resolve selected definitions and apply the pinned content's legacy tuning overrides. */
export function itemCatalogue(content: MatchContent): readonly ItemDefinition[] {
  const ids = content.itemIds ?? SHIPPED_ITEM_IDS;
  if (new Set(ids).size !== ids.length) throw new RangeError('Duplicate item definition in content');
  return ids.map(id => {
    if (!Object.hasOwn(SHIPPED_ITEMS, id)) throw new RangeError(`Unknown item definition: ${id}`);
    const item = SHIPPED_ITEMS[id as keyof typeof SHIPPED_ITEMS];
    if (item.kind === 'weapon') {
      return {
        ...item, spec: content.weapons[item.id], hearingRange: content.hearing?.ranges[item.id] ?? 0,
        ...(content.reloading ? { magazine: content.reloading.weapons[item.id] } : {}),
      };
    }
    return item.kind === 'battery' ? { ...item, chargeTicks: content.cellChargeTicks } : item;
  });
}
