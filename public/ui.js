import { DEFAULT_KIT, HZ, INTERPOLATION_DELAY_TICKS } from '/shared/simulation/rules.ts';
import { contentById, defaultContent } from '/shared/simulation/content.ts';
import { toolCooldown } from '/shared/simulation/item-catalogue.ts';
import { TOOL_LAYOUT_SLOT_COUNT, TOOL_SLOT } from '/shared/equipment.ts';
import { describeContent } from '/shared/presentation.ts';

// Presentation vocabulary shared by the client modules. Names and abilities come from the displayed
// match's content descriptor (22.7), passed by whoever chose the context: the live room, the dev feed
// or a recording. Leaving it out means this build's shipped content, for standalone callers; an
// explicit `null` is content this build cannot describe, which shows raw ids rather than guessing.
export const $ = id => document.getElementById(id);
export { HZ, INTERPOLATION_DELAY_TICKS };
export const SHIPPED_PRESENTATION = describeContent(defaultContent());
/** A display value, or this when it is unavailable. */
export const UNAVAILABLE = '—';
/** The callsign a player is given when they enter none; the server's is `Player`, the simulation's `You`. */
export const DEFAULT_CALLSIGN = 'Runner';
const kitEntry = (kit, presentation) => presentation?.kits.find(k => k.id === kit);
export const kitName = (kit, presentation = SHIPPED_PRESENTATION) => kitEntry(kit, presentation)?.name ?? kit;
export const kitSkill = (kit, presentation = SHIPPED_PRESENTATION) => kit == null ? 'No innate ability' : kitEntry(kit, presentation)?.skill ?? UNAVAILABLE;
/** A positive whole tick rate, or the historical `HZ`. */
export const tickRate = hz => Number.isSafeInteger(hz) && hz > 0 ? hz : HZ;
/** Ticks as mm:ss. The match clock, the replay playhead and the archive all show the same shape. */
export const time = (ticks, hz = HZ) => {
  const seconds = Math.max(0, Math.floor(ticks / tickRate(hz)));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
};
/** Fill a camera-focus select: the whole arena, then the roster grouped by role. Replay and dev view share it. */
export function fillFollowOptions(select, roster = [], presentation = SHIPPED_PRESENTATION) {
  const whole = document.createElement('option'); whole.value = ''; whole.textContent = 'Whole arena';
  const groups = [['contestant', 'Contestants'], ['gladiator', 'Gladiators']].map(([role, label]) => {
    const group = document.createElement('optgroup'); group.label = label;
    for (const player of roster.filter(p => p.role === role)) {
      const option = document.createElement('option'); option.value = player.id;
      option.textContent = player.role === 'gladiator' ? `${player.name} / ${kitName(player.kit, presentation)}` : player.name;
      group.append(option);
    }
    return group;
  }).filter(group => group.childElementCount);
  select.replaceChildren(whole, ...groups);
}
/**
 * Offer a descriptor's kits in a select, keeping the selection when it is still offered, otherwise
 * the default kit when offered, otherwise the first. With none the select is disabled. Never sends a
 * choice: rebuilding controls is not the player choosing.
 */
export function fillKitOptions(select, presentation, preferred = select.value) {
  const kits = presentation?.kits ?? [];
  select.replaceChildren(...kits.map(kit => {
    const option = document.createElement('option'); option.value = kit.id; option.textContent = `${kit.name} / ${kit.skill}`;
    return option;
  }));
  const offered = id => kits.some(kit => kit.id === id);
  select.value = offered(preferred) ? preferred : offered(DEFAULT_KIT) ? DEFAULT_KIT : kits[0]?.id ?? '';
  select.disabled = !kits.length;
  return select.value;
}
/**
 * Progress of a player's active weapon reload (#1614), in `[0, 1]`. Reads `reloadTicks` from known
 * match content when available, falling back to the tick this reload was first observed in `tracker`.
 */
export function reloadProgress(player, tick, presentation = SHIPPED_PRESENTATION, tracker = null) {
  const reload = player?.reload;
  if (!reload || !Number.isFinite(reload.until) || !Number.isFinite(tick)) return null;
  const weapon = player.inventory?.[reload.slot];
  const weaponType = weapon?.kind === 'weapon' ? weapon.weaponType : null;
  let configuredTicks = null;
  if (weaponType && presentation?.contentId) {
    try {
      const ticks = contentById(presentation.contentId).reloading?.weapons?.[weaponType]?.reloadTicks;
      if (Number.isFinite(ticks) && ticks > 0) configuredTicks = ticks;
    } catch { /* Unknown content IDs fall back to the first-seen span below. */ }
  }
  let started, span;
  if (configuredTicks !== null) {
    span = configuredTicks;
    started = reload.until - span;
  } else if (tracker && tracker.playerId === player.id && tracker.slot === reload.slot && tracker.until === reload.until && tick >= tracker.started) {
    started = tracker.started;
    span = tracker.span;
  } else {
    started = Math.min(Math.floor(tick), reload.until - 1);
    span = Math.max(1, reload.until - started);
  }
  const progress = Math.max(0, Math.min(1, (tick - started) / span));
  return { slot: reload.slot, until: reload.until, started, span, progress, ammo: weapon?.ammo ?? 0 };
}

/**
 * Progress of a player's active tool cooldown (#1646), in `[0, 1]`, or null when the equipped
 * tool has no cooldown. Reads authored cooldown ticks for known match content when available,
 * falling back to the largest cooldown observed for this span in `tracker`.
 */
export function toolCooldownProgress(player, tick, presentation = SHIPPED_PRESENTATION, tracker = null) {
  const tool = player?.inventory?.length === TOOL_LAYOUT_SLOT_COUNT ? player.inventory[TOOL_SLOT] : null;
  if (tool?.kind !== 'tool' || !tool.tool) return null;
  const remaining = Number.isFinite(player.cooldown) && player.cooldown > 0 ? player.cooldown : 0;
  let configuredTicks = null;
  let knownContent = false;
  if (presentation?.contentId) {
    try {
      const content = contentById(presentation.contentId);
      knownContent = true;
      const ticks = content.itemIds?.includes(tool.tool) ? toolCooldown(tool.tool) : undefined;
      if (Number.isFinite(ticks) && ticks > 0) configuredTicks = ticks;
    } catch { /* Unknown content IDs fall back to the observed span below. */ }
  }
  if (knownContent && configuredTicks === null) return null;
  if (configuredTicks === null && (remaining <= 0 || tool.tool === 'shield-projector' || tool.tool === 'stun-pulse')) return null;
  const span = configuredTicks !== null
    ? configuredTicks
    : tracker && tracker.playerId === player.id && tracker.tool === tool.tool
      && tracker.cooling && Number.isFinite(tick) && tick >= tracker.tick
      && remaining <= tracker.remaining
      ? Math.max(tracker.span, remaining)
      : Math.max(1, remaining);
  const progress = remaining <= 0 ? 1 : Math.max(0, Math.min(1, (span - remaining) / span));
  return { tool: tool.tool, remaining, span, cooling: remaining > 0, progress };
}
