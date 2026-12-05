import { SHIPPED_PRESENTATION, UNAVAILABLE } from '/ui.js';
import { canonicalWeaponType } from '/shared/equipment.ts';
import { pickupArt } from './pickup-art.js';
import { weaponTier } from './weapon-tiers.js';

// Code-native glyphs match the existing outlined HUD. Names remain in tooltips and ARIA labels.
const paths = {
  pistol: 'M3 7h16v5H11v8H6v-8H3z M16 7V5',
  rifle: 'M2 9h18v4H9v6H6v-6H2z M20 10h3 M13 9V6h4v3',
  shotgun: 'M2 8h21v4H10l-4 8H2l4-8H2z M14 8v4',
  med: 'M8 3h8v5h5v8h-5v5H8v-5H3V8h5z',
  shield: 'M12 2l9 4v7c0 4-5 8-9 10-4-2-9-6-9-10V6z',
  cell: 'M9 2h6v3H9z M6 5h12v17H6z M13 8l-4 6h4l-2 5',
};
const tools = {
  'shield-projector': { name: 'Shield projector', path: 'M12 2l8 4v6c0 4-4 7-8 10-4-3-8-6-8-10V6z M8 12h8 M12 8v8 M3 3l3 3 M21 3l-3 3' },
  'stun-pulse': { name: 'Stun pulse', path: 'M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M5 19l2-2 M17 7l2-2 M13 7l-4 6h4l-2 4' },
  dash: { name: 'Dash', path: 'M4 12h12 M12 7l5 5-5 5 M2 8h6 M2 16h6' },
  'grappling-hook': { name: 'Grappling hook', path: 'M12 2v10 M5 9v4a7 7 0 0 0 14 0V9 M2 9h6 M16 9h6' },
  'explosive-grenade': { name: 'Explosive grenade', path: 'M10 3h4v3h-4z M8 8h8l2 5-2 7H8l-2-7z M12 11v6 M9 14h6' },
  flashbang: { name: 'Flashbang', path: 'M9 3h6v3H9z M8 8h8v11H8z M4 11h2 M18 11h2 M4 15h2 M18 15h2' },
  'concussion-grenade': { name: 'Concussion grenade', path: 'M12 5a7 7 0 1 0 0 14 7 7 0 1 0 0-14z M12 9v6 M9 12l3-3 3 3' },
  'throwing-star': { name: 'Throwing star', path: 'M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5z M12 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 1 0 0-3z' },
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
  const name = item.kind === 'weapon' ? weapon?.name || kind
    : item.kind === 'tool' ? tools[kind]?.name || (kind === 'tool' ? 'Tool' : kind) : { med: 'Medkit', shield: 'Shield', cell: 'Power cell' }[kind] || kind;
  const count = item.kind === 'weapon' ? String(item.ammo ?? weapon?.ammo ?? UNAVAILABLE)
    : item.kind === 'cell' ? String(item.charge)
    : item.kind === 'tool' ? (item.count != null ? String(item.count) : '') : String(item.count);
  const capacity = item.kind === 'cell' && Number.isInteger(item.capacity) && item.capacity >= 1 && item.capacity <= 3 ? item.capacity : null;
  const art = pickupArt(item);
  const path = (item.kind === 'tool' ? tools[kind]?.path : Object.hasOwn(paths, artKind) ? paths[artKind] : undefined) || paths.cell;
  const glyph = art ? `<img class="slot-art" alt="" draggable="false" src="${art.url}">`
    : `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="${path}"/></svg>`;
  const tier = weaponTier(item);
  return { name, glyph, count, tier, capacity, key: `${kind}:${count}:${name}:${tier?.tier ?? ''}:${capacity ?? ''}` };
}
