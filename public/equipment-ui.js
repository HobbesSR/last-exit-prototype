import { SHIPPED_PRESENTATION, UNAVAILABLE } from '/ui.js';
import { canonicalAmmoFamily, canonicalWeaponType } from '/shared/equipment.ts';
import { ART_ASSETS, pickupBinding } from './art-catalog.js';
import { weaponTier } from './weapon-tiers.js';

const toolNames = {
  'shield-projector': 'Shield projector',
  'stun-pulse': 'Stun pulse',
  dash: 'Dash',
  'grappling-hook': 'Grappling hook',
  'explosive-grenade': 'Explosive grenade',
  flashbang: 'Flashbang',
  'concussion-grenade': 'Concussion grenade',
  'throwing-star': 'Throwing star',
};
/**
 * How a slot reads. `presentation` is the displayed match's content descriptor (shipped content when left
 * out; null when unknown) Recorded
 * values win: a weapon's own ammo, even zero, before the content's default, and nothing is guessed.
 */
export function slotPresentation(item, presentation = SHIPPED_PRESENTATION) {
  if (!item) return { name: 'Empty', glyph: '', count: '', key: 'empty' };
  const kind = item.kind === 'tool' ? item.tool || 'tool' : item.weaponType || item.kind;
  const artKind = canonicalWeaponType(kind);
  const weapons = presentation?.weapons;
  const weapon = item.kind === 'weapon' ? weapons?.find(w => w.id === artKind) ?? weapons?.find(w => canonicalWeaponType(w.id) === artKind) : undefined;
  const toolName = Object.hasOwn(toolNames, kind) ? toolNames[kind] : kind === 'tool' ? 'Tool' : kind;
  const name = item.kind === 'weapon' ? weapon?.name || kind
    : item.kind === 'tool' ? toolName : { med: 'Medkit', cell: 'Power cell' }[kind] || kind;
  const count = item.kind === 'weapon' ? String(item.ammo ?? weapon?.ammo ?? UNAVAILABLE)
    : item.kind === 'cell' ? String(item.charge)
    : item.kind === 'tool' ? (item.count != null ? String(item.count) : '') : String(item.count);
  const capacity = item.kind === 'cell' && Number.isInteger(item.capacity) && item.capacity >= 1 && item.capacity <= 3 ? item.capacity : null;
  const binding = pickupBinding(item, {
    weaponType: item.kind === 'weapon' ? artKind : undefined,
    ammoFamily: item.kind === 'ammo' ? canonicalAmmoFamily(item.family ?? '') : undefined,
  });
  const glyph = `<img class="slot-art" alt="" draggable="false" src="${ART_ASSETS[binding.asset].svg}">`;
  const tier = weaponTier(item);
  return { name, glyph, count, tier, capacity, key: `${kind}:${count}:${name}:${tier?.tier ?? ''}:${capacity ?? ''}` };
}
