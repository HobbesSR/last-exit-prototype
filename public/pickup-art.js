import { canonicalAmmoFamily, canonicalWeaponType } from '/shared/equipment.ts';
import { SHIPPED_ITEMS } from '/shared/simulation/item-catalogue.ts';

// Original pickup art keyed by catalogue definition ID (29.4.1).
const ART_IDS = ['pistol', 'rifle', 'shotgun', 'smg', 'cell', 'medkit', 'bandage', 'ammo-pistol', 'ammo-automatic', 'ammo-shotgun'];
export const PICKUP_ART = new Map(ART_IDS.map(id => [id, { texture: `pickup-${id}`, url: `/assets/pickup-${id}.svg` }]));

// Ground and slot records carry equipment tags; these resolve them to catalogue IDs.
const KIND_IDS = { med: 'medkit', cell: 'cell', bandage: 'bandage' };

export function pickupArt(item) {
  if (!item) return undefined;
  const id = item.kind === 'weapon' ? canonicalWeaponType(item.weaponType ?? '')
    : item.kind === 'ammo' ? `ammo-${canonicalAmmoFamily(item.family ?? '')}`
    : Object.hasOwn(KIND_IDS, item.kind) ? KIND_IDS[item.kind] : undefined;
  if (!id || !Object.hasOwn(SHIPPED_ITEMS, id)) return undefined;
  const definition = SHIPPED_ITEMS[id];
  if ((definition.kind === 'weapon') !== (item.kind === 'weapon')) return undefined;
  return PICKUP_ART.get(id);
}
