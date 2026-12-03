import { defaultContent } from './simulation/content.ts';
import { AMMO_FAMILIES as AMMO_ORDER, WEAPONS as WEAPON_ORDER } from './enum-tables.ts';
import type { AmmoFamily, CellItem, InventoryItem, Player, WeaponSpec, WeaponType } from './types.ts';

export const SLOT_COUNT = 6;
export const ORDINARY_SLOT_COUNT = 4;
export const TOOL_SLOT = ORDINARY_SLOT_COUNT;
export const TOOL_LAYOUT_SLOT_COUNT = ORDINARY_SLOT_COUNT + 1;
/** L2 reserve families, in their fixed drop and display order. */
export const AMMO_FAMILIES: readonly AmmoFamily[] = AMMO_ORDER;
export const isAmmoFamily = (value: unknown): value is AmmoFamily => AMMO_FAMILIES.includes(value as AmmoFamily);
/** Canonicalize names that can appear in saved arenas and pre-28 recording payloads. */
export const canonicalAmmoFamily = (family: string): string =>
  family === 'rifle' ? 'automatic' : family === 'shell' ? 'shotgun' : family;

export const canonicalWeaponType = (weaponType: string): string =>
  weaponType === 'scattergun' ? 'shotgun' : weaponType;

/** Read a reserve by canonical family, accepting legacy keys in old recordings. */
export function reserveForFamily(reserves: Record<string, number>, family: string): number {
  return reserves[family] ?? Object.entries(reserves).find(([key]) => canonicalAmmoFamily(key) === family)?.[1] ?? 0;
}

export function canonicalItemNames<T extends { kind?: unknown; weaponType?: unknown; family?: unknown } | null>(item: T): T {
  if (item?.kind === 'weapon' && typeof item.weaponType === 'string') {
    const weaponType = canonicalWeaponType(item.weaponType);
    if (weaponType !== item.weaponType) return { ...item, weaponType };
  }
  if (item?.kind === 'ammo' && typeof item.family === 'string') {
    const family = canonicalAmmoFamily(item.family);
    if (family !== item.family) return { ...item, family };
  }
  return item;
}

/** The weapon table a match is pinned to. Defaults below; a match passes its own copy. */
type WeaponTable = Record<WeaponType, WeaponSpec>;
// A detached copy of the shipped weapons for callers without a match (22.7). Editing it changes no
// content set and no match; a match passes its own pinned table.
export const WEAPONS: Record<WeaponType, WeaponSpec> = structuredClone(defaultContent().weapons);
export function equipped(p: Player): InventoryItem | null { return p.inventory?.[p.selectedSlot || 0] || null; }
export function carriedCell(p: Player): CellItem | null { return equipped(p)?.kind === 'cell' ? equipped(p) as CellItem : p.inventory?.find((item): item is CellItem => item?.kind === 'cell') || null; }
export function syncWeapon(p: Player, weapons: WeaponTable = WEAPONS): void {
  const item = equipped(p);
  p.weapon = item?.kind === 'weapon' && Object.hasOwn(weapons, item.weaponType) ? WEAPON_ORDER.indexOf(item.weaponType) + 1 : 0;
}

const qualityOf = (item: { quality?: number | undefined }): number => item.quality ?? 1;
/** Only equal qualities merge or refill; omitted quality means 1 (14). */
export const sameQuality = (a: { quality?: number | undefined }, b: { quality?: number | undefined }): boolean => qualityOf(a) === qualityOf(b);
