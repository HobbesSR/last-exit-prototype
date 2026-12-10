import type { Game } from '../types.ts';
import { weaponVariant } from './item-catalogue.ts';

// L2 reloading (14.1 "Reloading", #444): weapon-owned magazines and per-player reserves outside the slots.
// A spawned weapon holds at most one full magazine and nothing is placed beside it (17.8, #1468 slice 3);
// the core does the same for a container's weapon (`rust/core/src/tick/loot.rs`). Ammo comes from #1487.

/** Before identities are assigned: cap each map weapon's rounds at one full magazine. */
export function loadMapWeapons(s: Pick<Game, 'content' | 'items'>): void {
  const rules = s.content.reloading;
  if (!rules) return;
  for (const item of s.items) {
    if (item.kind !== 'weapon') continue;
    const type = item.weaponType ?? 'pistol', variant = weaponVariant(s.content, type, item.quality);
    const spec = variant?.spec ?? s.content.weapons[type], rule = variant?.magazine ?? rules.weapons[type];
    if (!spec || !rule) continue;
    const rounds = item.ammo ?? spec.ammo;
    if (!Number.isSafeInteger(rounds) || rounds < 0) continue; // Identity validation refuses it.
    item.ammo = Math.min(rounds, rule.magazine);
  }
}

/** Contestants start with empty reserves. */
export function emptyReserves(s: Game): void {
  if (!s.content.reloading) return;
  for (const p of s.players) if (p.role === 'contestant') p.reserves = { pistol: 0, automatic: 0, shotgun: 0 };
}
