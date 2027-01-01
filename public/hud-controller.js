import { bindTooltips } from './interface/tooltip.js';
import { formatEvent } from '/shared/events.ts';
import { playableAreaRects, voidBoxes, voidEdges } from '/shared/playable-area.ts';
import { nearbyGate } from '/shared/gate-query.ts';
import { INITIAL_ESCAPE_SLOTS } from '/shared/simulation/rules.ts';
import { defaultReach } from '/shared/simulation/content.ts';
import { revealsActor, seesActor } from '/shared/view.ts';
import { carriedCell, reserveForFamily, SLOT_COUNT, TOOL_LAYOUT_SLOT_COUNT, TOOL_SLOT } from '/shared/equipment.ts';
import { applyHudPalette } from './hud-palette.js';
import { hunterPortrait } from './actor-art.js';
import { journeyPosition } from './eye.js';
import { discoveryGrid, isFeatureDiscovered } from '/shared/discovery.ts';
import { mapExits } from '/shared/map/world.ts';
import { slotPresentation } from '/equipment-ui.js';
import * as profiler from '/shared/profiler.ts';
import { $, HZ, kitName, kitSkill, reloadProgress, tickRate, time, toolCooldownProgress, SHIPPED_PRESENTATION, UNAVAILABLE } from '/ui.js';
import { modalOpen } from '/interface/modal.js';
import { ART_ASSETS, HUD_FRAME, HUD_ICONS, HUD_PORTRAITS, MINIMAP_ART, pickupBinding } from './art-catalog.js';
import { resolveArtRole } from './appearance.js';
import { DEFAULT_THEME, css, themeColors } from './palette.js';

export const coarsePointer = globalThis.matchMedia?.('(pointer: coarse)');
const reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');

// A frame's own tick value when it has one: present values beat the descriptor, zero included.
const ticksOf = value => Number.isSafeInteger(value) && value > 0 ? value : null;

const toolSkillHud = new Map([
  ['shield-projector', () => ({
    passive: true,
    tipSuffix: ' - passive',
    status: 'PASSIVE',
    disabled: true,
  })],
  ['stun-pulse', inventory => {
    const hasCharge = inventory.some(item => item?.kind === 'cell' && item.charge > 0);
    return {
      tipSuffix: ' (Shift) · 1 battery charge',
      status: hasCharge ? '1 CHARGE' : 'NO CHARGE',
      disabled: !hasCharge,
    };
  }],
]);

// Render supplied state without mutating it; application callbacks own all user actions.
/**
 * The health track's segments, as CSS percentages of the maximum before burn, laid out together so adjacent ones share
 * their edges: pending bleed (#1558, #1572) at the bottom (start) of the fill in light pink (17.8), kept rendered at
 * 0% when empty so gains and drains animate; the health fill behind it; burnt max health (#1558 step 5, 13 F-23) at
 * the track's end, or null for none; and shield (#1572) as an underline bar along the bottom edge, kept rendered at 0%
 * when empty so gains and breaks animate.
 */
function vitalSegments({ hp, maxHp, bleed = 0, burnt = 0, shield = 0 }) {
  const whole = maxHp + burnt, pct = value => whole > 0 ? `${100 * value / whole}%` : '0%';
  const pending = Math.min(bleed, hp), shieldFill = Math.min(shield, whole);
  return {
    whole,
    pct,
    health: { width: pct(hp) },
    bleed: { left: '0%', width: pct(pending) },
    burnt: burnt > 0 ? { left: pct(maxHp), width: pct(burnt) } : null,
    shield: { left: '0%', width: pct(shieldFill) },
  };
}

const VITAL_EPSILON = 1e-6;
// A gap larger than this many ticks indicates a replay seek or reconnect, so drop transient damage animations.
const VITAL_RESET_TICKS = 20;
const VITAL_DURATIONS = { snap: '0s', drain: '0.18s', bleed: '0.22s', fill: '0.25s', shield: '0.1s', idle: '0.15s' };

/**
 * Classify a frame-to-frame change in the player's vitals (#1572): `hitDamaged` and `bleedDrained` deltas cleanly
 * separate direct hits (snap and drop a flashing chunk) from bleed ticks (shrink bleed so non-bleed health slides
 * down), healing previews the endpoint immediately in `#heal-bar` while `#health-bar` fills smoothly, and shield
 * shrinks immediately.
 */
function vitalTransition(prev, next, tick) {
  if (!prev || prev.playerId !== next.id || Math.abs(tick - prev.tick) > VITAL_RESET_TICKS) {
    return { reset: true, directLoss: 0, hp: 'snap', bleed: 'snap', shield: 'snap' };
  }
  const nextBleed = next.bleed ?? 0, nextHit = next.hitDamaged ?? 0, nextDrained = next.bleedDrained ?? 0;
  const hpDelta = next.hp - prev.hp;
  const prevPending = Math.min(prev.bleed, prev.hp), nextPending = Math.min(nextBleed, next.hp);
  const bleedDelta = Math.max(0, nextDrained - prev.bleedDrained);
  const bleedDrained = bleedDelta > VITAL_EPSILON ? bleedDelta : 0;
  const rawDirect = Math.max(0, nextHit - prev.hitDamaged);
  const directLoss = rawDirect > VITAL_EPSILON ? rawDirect : 0;
  const hp = hpDelta > 0 ? 'fill' : directLoss > 0 ? 'snap' : hpDelta < 0 ? 'drain' : 'idle';
  const bleed = directLoss > 0 && nextPending < prevPending && bleedDrained === 0 ? 'snap'
    : nextPending > prevPending ? 'bleed'
    : nextPending < prevPending && bleedDrained > 0 ? 'drain' : 'idle';
  return { reset: false, directLoss, hp, bleed, shield: 'shield' };
}


export function hudIcon(name) {
  return `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor"
    stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${HUD_ICONS[name]}"/></svg>`;
}

function drawMapMarker(c, x, y, art, { spent = false, age = 0 } = {}) {
  const { shape, color, width, height, cross } = art;
  c.lineWidth = art.lineWidth ?? 1;
  c.globalAlpha = spent ? art.spentAlpha : 1 - age * (1 - (art.endAlpha ?? 1));
  c.strokeStyle = color;
  c.fillStyle = color;
  if (shape === 'box') {
    c.fillRect(x - width / 2, y - height / 2, width, height);
  } else if (shape === 'frame') {
    c.strokeRect(x - width / 2, y - height / 2, width, height);
    if (spent) {
      const dx = width / 2 + cross, dy = height / 2 + cross;
      c.beginPath();
      c.moveTo(x - dx, y - dy);
      c.lineTo(x + dx, y + dy);
      c.moveTo(x + dx, y - dy);
      c.lineTo(x - dx, y + dy);
      c.stroke();
    }
  } else {
    c.beginPath();
    c.arc(x, y, art.radius + age * (art.expansion ?? 0), 0, Math.PI * 2);
    if (shape === 'dot') c.fill();
    else c.stroke();
  }
  c.globalAlpha = 1;
  c.lineWidth = 1;
}

function drawSpotted(c, x, y, art, rim, phase) {
  // The square outline distinguishes the alert from a sound ring even without colour or motion.
  const square = age => {
    const r = art.inset + art.expansion * age;
    c.globalAlpha = 1 - age;
    c.lineWidth = art.lineWidth + rim.lineWidth;
    c.strokeStyle = rim.color;
    c.strokeRect(x - r, y - r, 2 * r, 2 * r);
    c.lineWidth = art.lineWidth;
    c.strokeStyle = art.color;
    c.strokeRect(x - r, y - r, 2 * r, 2 * r);
  };
  if (reducedMotion?.matches) square(art.staticPhase);
  else for (let i = 0; i < art.pulses; i++) square((phase + i / art.pulses) % 1);
  drawMapMarker(c, x, y, art);
  c.strokeStyle = rim.color;
  c.lineWidth = rim.lineWidth;
  c.stroke();
  c.lineWidth = 1;
}

export function createHUDController(actions) {
  for (const node of document.querySelectorAll('[data-hud-icon]')) node.outerHTML = hudIcon(node.dataset.hudIcon);
  const listeners = new AbortController(), buttons = [];
  const listen = (target, type, handler) => target.addEventListener(type, handler, { signal: listeners.signal });
  // The same controls serve the full lobby header and the in-match menu. The native
  // popover handles Escape, light dismissal and returning focus to its invoker.
  const menu = $('arena-menu');
  listen(menu, 'click', event => {
    if (event.target.closest('button, a') && menu.matches(':popover-open')) menu.hidePopover();
  });
  let drag, dragEnabled = false, lastVital = null, lastReload = null, lastToolCooldown = null;
  const clearReloadVisuals = () => {
    const reloadBtn = $('reload-item');
    reloadBtn?.classList.remove('reloading');
    reloadBtn?.style.removeProperty('--reload-progress');
    for (const button of buttons) {
      button.classList.remove('reloading', 'reload-complete');
      button.style.removeProperty('--reload-progress');
    }
  };
  const clearCooldownVisuals = () => {
    for (const button of buttons) {
      button.classList.remove('cooling', 'cooldown-ready', 'cooldown-complete', 'hook-active');
      button.style.removeProperty('--cooldown-progress');
      const cd = button.querySelector('.tool-cooldown');
      if (cd) setText(cd, '');
    }
  };
  const suppressedClicks = new WeakSet();
  const cancelDrag = () => {
    if (!drag) return;
    const { button, pointerId, moved } = drag;
    drag = null;
    if (moved) suppressedClicks.add(button);
    if (button.hasPointerCapture?.(pointerId)) button.releasePointerCapture(pointerId);
    button.classList.remove('dragging'); document.body.classList.remove('inventory-dragging');
  };
  const slotAtPoint = (x, y) => {
    const target = document.elementFromPoint(x, y);
    const button = target?.closest?.('#equipment-slots button[data-slot]');
    return button ? Number(button.dataset.slot) : null;
  };
  const setText = (el, text) => { const s = String(text); if (el.textContent !== s) el.textContent = s; };
  const setHidden = (el, val) => { const b = Boolean(val); if (el.hidden !== b) el.hidden = b; };
  const hunterList = $('hunter-status');
  hunterList.replaceChildren();
  const rows = [];
  function showHunters(hunters, viewer, presentation, tick, rate) {
    while (rows.length > hunters.length) rows.pop().item.remove();
    for (const [i, hunter] of hunters.entries()) {
      if (!rows[i]) {
        const item = document.createElement('li'), icon = document.createElement('img');
        const name = document.createElement('strong'), callsign = document.createElement('small');
        const status = document.createElement('b');
        icon.alt = '';
        item.append(icon, name, callsign, status);
        hunterList.append(item);
        rows.push({ item, icon, name, callsign, status });
      }
      const row = rows[i];
      if (row.kit !== hunter.kit || row.presentation !== presentation) {
        row.kit = hunter.kit;
        row.presentation = presentation;
        row.icon.src = hunterPortrait({ role: 'gladiator', kit: hunter.kit, hunter: {} }, presentation?.kits) ?? HUD_PORTRAITS.gladiator;
        setText(row.name, kitName(hunter.kit, presentation));
      }
      setText(row.callsign, hunter.name);
      row.item.classList.toggle('down', hunter.down);
      const seconds = viewer?.role === 'gladiator' && hunter.respawnAt > tick
        ? Math.ceil((hunter.respawnAt - tick) / rate) : 0;
      setText(row.status, !hunter.down ? 'Active' : seconds ? `Down ${seconds}s` : 'Down');
    }
  }
  // Show `bar` at a health-track segment's place, or hide it for none.
  const placeSegment = (bar, segment) => {
    setHidden(bar, !segment);
    if (!segment) return;
    if (bar.style.left !== segment.left) bar.style.left = segment.left;
    if (bar.style.width !== segment.width) bar.style.width = segment.width;
  };
  for (let index = 0; index < SLOT_COUNT; index++) {
    const button = document.createElement('button'); button.type = 'button'; button.dataset.slot = index;
    listen(button, 'click', e => {
      if (e.detail !== 0) button.blur();
      if (suppressedClicks.delete(button) && e.detail !== 0) { e.preventDefault(); e.stopImmediatePropagation(); return; }
      actions.selectSlot(index);
    });
    listen(button, 'pointerdown', e => {
      suppressedClicks.delete(button);
      if (drag || !dragEnabled || (e.pointerType !== 'touch' && e.button !== 0) || modalOpen() || actions.canDrag?.() === false || button.dataset.occupied !== 'true') return;
      drag = { button, pointerId: e.pointerId, source: index, x: e.clientX, y: e.clientY, moved: false };
      button.setPointerCapture(e.pointerId);
    });
    listen(button, 'pointermove', e => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) >= 8) {
        drag.moved = true; actions.cancelPointerFire?.(); button.classList.add('dragging'); document.body.classList.add('inventory-dragging');
      }
      if (drag.moved) e.preventDefault();
    });
    listen(button, 'pointerup', e => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      const active = drag; cancelDrag();
      if (!active.moved) return;
      button.blur();
      suppressedClicks.add(button); e.preventDefault();
      if (!dragEnabled || modalOpen() || actions.canDrag?.() === false) return;
      const destination = slotAtPoint(e.clientX, e.clientY);
      if (destination !== null && destination !== active.source) actions.moveSlot(active.source, destination);
      else if (document.elementFromPoint(e.clientX, e.clientY) === document.querySelector('#game canvas')) actions.dropSlot(active.source);
    });
    for (const type of ['pointercancel', 'lostpointercapture']) listen(button, type, e => {
      if (drag && e.pointerId === drag.pointerId) cancelDrag();
    });
    $('equipment-slots').append(button); buttons.push(button);
  }
  listen(window, 'blur', cancelDrag);
  listen(document, 'visibilitychange', () => { if (document.hidden) cancelDrag(); });
  bindTooltips(listeners.signal);
  for (const [id, action] of [['skill', 'skill'], ['ultimate', 'ultimate'], ['interact', 'interact'], ['reload-item', 'reload'], ['fullscreen-toggle', 'toggleFullscreen']]) {
    listen($(id), 'click', () => actions[action]?.());
  }
  // One chip per L2 reserve family; activating a chip drops that family's reserve beside the player. Each shows its
  // family's ammo pickup art and its count; the name stays in the tooltip and ARIA label.
  $('portrait').src = HUD_PORTRAITS.contestant;
  const reserveChips = new Map();
  for (const [family, label] of [['pistol', 'Pistol rounds'], ['automatic', 'Automatic rounds'], ['shotgun', 'Shotgun shells']]) {
    const chip = document.createElement('button'); chip.type = 'button'; chip.className = 'reserve-chip'; chip.dataset.family = family; chip.dataset.label = label;
    const binding = pickupBinding({ kind: 'ammo', family });
    chip.innerHTML = HUD_FRAME + `<img class="reserve-icon" alt="" draggable="false" src="${ART_ASSETS[binding.asset].svg}"><span class="reserve-count"></span>`;
    listen(chip, 'click', () => actions.dropAmmo?.(family));
    $('ammo-reserves').append(chip); reserveChips.set(family, chip);
  }
  /** The last frame's interaction, combined with the arena's latest sight-dependent hints. */
  let interact = null, caseHint = false, pickupHint = null, trunkHint = false;
  // `presentation` is the displayed match's content descriptor, null when unknown; `hz` its tick rate.
  function hud({ state, arenaMap, playerId, view, savedReplay, selection: { moveFrom }, visibility, discovery, transit, station, rules, presentation = SHIPPED_PRESENTATION, hz = HZ }) {
    const me = state.players.find(p => p.id === playerId) || (view === 'replay' ? state.players[0] : null);
    // Every countdown divides by the displayed match's rate, never the shipped HZ (#427).
    const rate = tickRate(hz);
    dragEnabled = false;
    // The waiting area before a match (#236) has no clock, objective, loadout or outcome to show.
    const waiting = state.phase === 'waiting';
    const isPlay = view === 'play';
    const isOutcome = view === 'outcome';
    const inMatch = !waiting && (isPlay || (isOutcome && me?.status === 'transit'));
    menu.toggleAttribute('popover', inMatch);
    setHidden($('arena-menu-toggle'), !inMatch);
    setHidden($('minimap-panel'), waiting || !me || !(isPlay || isOutcome));
    setHidden($('touch-controls'), !isPlay);
    setHidden($('move-hint'), !isPlay || moveFrom === null);
    setHidden($('event-feed'), waiting);
    if (!isPlay) setHidden($('interaction-hint'), true);
    $('arena').classList.toggle('waiting', waiting);
    // A channel belongs to a live match's own player: a waiting frame or a view without one never shows its bar.
    if (waiting || !me) {
      interact = null;
      cancelDrag(); clearReloadVisuals(); clearCooldownVisuals();
      lastReload = null; lastToolCooldown = null;
      $('health-bar')?.parentElement?.classList.remove('low-hp');
      for (const id of ['channel-bar', 'ammo-panel', 'objective', 'interaction-hint', 'equipment-slots', 'hazard-warning']) setHidden($(id), true);
      if (waiting) return;
    }
    const duration = ticksOf(state.duration) ?? presentation?.durationTicks ?? null;
    setText($('clock'), duration === null ? UNAVAILABLE : time(duration - state.tick, hz));
    setText($('slots'), state.slots);
    setText($('remaining'), state.contestantsActive ?? state.players.filter(p => p.role === 'contestant' && p.status === 'active').length);
    showHunters(state.hunters ?? [], me, presentation, state.tick, rate);
    
    const feedTexts = state.events.slice(-3).map(e => formatEvent(e));
    const feedStr = feedTexts.join('|');
    if ($('event-feed').dataset.feed !== feedStr) {
      $('event-feed').replaceChildren(...feedTexts.map(text => { const line = document.createElement('div'); line.textContent = text; return line; }));
      $('event-feed').dataset.feed = feedStr;
    }
    
    if (me) {
      const gladiator = me.role === 'gladiator';
      setHidden($('key-count'), gladiator);
      dragEnabled = !gladiator && isPlay && !modalOpen();
      if (!dragEnabled) cancelDrag();
      const cell = carriedCell(me);
      // Only L2 matches carry reserves; non-L2 content and schema 10–12 recordings show no reload controls.
      const reloadState = !gladiator && isPlay ? reloadProgress(me, state.tick, presentation, lastReload) : null;
      const reloadPct = reloadState ? `${(reloadState.progress * 100).toFixed(1)}%` : null;
      setHidden($('ammo-panel'), gladiator || !isPlay || !me.reserves);
      setHidden($('reload-item'), $('ammo-panel').hidden);
      if (me.reserves) {
        const reloadBtn = $('reload-item');
        setText(reloadBtn.lastElementChild, reloadState ? 'LOADING' : 'RELOAD');
        reloadBtn.classList.toggle('reloading', !!reloadState);
        if (reloadPct) reloadBtn.style.setProperty('--reload-progress', reloadPct);
        else reloadBtn.style.removeProperty('--reload-progress');
        for (const [family, chip] of reserveChips) {
          const count = reserveForFamily(me.reserves, family);
          setText(chip.lastElementChild, String(count));
          chip.disabled = count <= 0;
          const label = count > 0 ? `${chip.dataset.label}: ${count} in reserve. Drop them` : `${chip.dataset.label}: none in reserve`;
          if (chip.ariaLabel !== label) { chip.ariaLabel = label; chip.dataset.tip = label; }
        }
      }
      
      setHidden($('equipment-slots'), gladiator || !isPlay);
      const tool = me.inventory?.[TOOL_SLOT];
      const hasTool = tool?.kind === 'tool';
      setHidden($('skill'), !gladiator && !hasTool);
      const toolHud = hasTool ? toolSkillHud.get(tool.tool)?.(me.inventory) : undefined;
      const passiveTool = toolHud?.passive ?? false;
      const passiveProjector = hasTool && tool.tool === 'shield-projector';
      const slotCount = me.inventory?.length ?? SLOT_COUNT;
      // Keep visual and tab order together. The data-slot indices and buttons array
      // always follow the simulation, including older six-ordinary-slot content.
      const slots = $('equipment-slots');
      const dedicatedTool = slotCount === TOOL_LAYOUT_SLOT_COUNT;
      if (dedicatedTool && slots.firstElementChild !== buttons[TOOL_SLOT]) slots.prepend(buttons[TOOL_SLOT]);
      if (!dedicatedTool && slots.firstElementChild !== buttons[0]) slots.replaceChildren(...buttons);
      const toolCooldownState = !gladiator && isPlay ? toolCooldownProgress(me, state.tick, presentation, lastToolCooldown) : null;
      const toolCooling = !!toolCooldownState?.cooling;
      const toolReady = !!toolCooldownState && !toolCooldownState.cooling;
      const cooldownPct = toolCooling ? `${(toolCooldownState.progress * 100).toFixed(1)}%` : null;
      let toolName = 'Tool';
      for (const button of buttons) {
        const index = Number(button.dataset.slot), item = me.inventory?.[index];
        const toolSlot = dedicatedTool && index === TOOL_SLOT;
        setHidden(button, index >= slotCount);
        button.classList.toggle('tool-slot', toolSlot);
        const display = slotPresentation(item, presentation);
        if (index === TOOL_SLOT && hasTool) toolName = display.name;
        // The tool slot shows its activation key, the gladiators' ability input (F-21), in place of a number.
        const itemKey = display.key + (toolSlot ? ':tool' : '');
        if (button.dataset.item !== itemKey) {
          const pips = display.tier && display.tier.tier > 0 ? '<span class="slot-tier-pips" aria-hidden="true">' + '<i></i>'.repeat(display.tier.tier) + '</span>' : '';
          const cellPips = display.capacity ? '<span class="cell-pips" aria-hidden="true">' + Array.from({ length: display.capacity }, (_, i) => `<i class="${i < item.charge ? 'filled' : ''}"></i>`).join('') + '</span>' : '';
          const key = toolSlot ? (passiveTool ? '' : 'Shift') : index + 1;
          const keyLabel = key ? `<span class="slot-number">${key}</span>` : '';
          const cooldownLabel = toolSlot && hasTool ? '<span class="tool-cooldown" aria-hidden="true"></span>' : '';
          button.innerHTML = HUD_FRAME + keyLabel + display.glyph + pips + cellPips + '<span class="slot-count">' + display.count + '</span>' + cooldownLabel;
          if (display.tier) button.style.setProperty('--weapon-tier-colour', display.tier.colour);
          else button.style.removeProperty('--weapon-tier-colour');
          button.dataset.item = itemKey;
        }
        const selectedSlot = me.selectedSlot ?? 0;
        button.classList.toggle('selected', selectedSlot === index);
        button.classList.toggle('move-source', moveFrom === index);
        const reloadingThis = reloadState?.slot === index;
        button.classList.toggle('reloading', reloadingThis);
        if (reloadingThis) {
          button.classList.remove('reload-complete');
          button.style.setProperty('--reload-progress', reloadPct);
        } else button.style.removeProperty('--reload-progress');
        const cooldownEl = toolSlot ? button.querySelector('.tool-cooldown') : null;
        if (toolSlot && toolCooldownState) {
          button.classList.toggle('cooling', toolCooling);
          button.classList.toggle('cooldown-ready', toolReady);
          button.classList.toggle('hook-active', toolCooling && !!state.hookActive);
          if (toolCooling) {
            button.classList.remove('cooldown-complete');
            button.style.setProperty('--cooldown-progress', cooldownPct);
            if (cooldownEl) setText(cooldownEl, `${(toolCooldownState.remaining / rate).toFixed(1)}s`);
          } else {
            button.style.removeProperty('--cooldown-progress');
            if (cooldownEl) setText(cooldownEl, '');
          }
        } else {
          button.classList.remove('cooling', 'cooldown-ready', 'hook-active');
          if (!toolSlot || !hasTool) button.classList.remove('cooldown-complete');
          button.style.removeProperty('--cooldown-progress');
          if (cooldownEl) setText(cooldownEl, '');
        }
        button.dataset.occupied = String(!!item);
        button.classList.toggle('empty-ammo', item?.kind === 'weapon' && item.ammo === 0);
        
        const slotLabel = toolSlot ? passiveTool ? 'Passive tool slot' : 'Tool slot (Shift)' : 'Slot ' + (index + 1);
        const tierLabel = display.tier ? ' · Tier ' + display.tier.tier : '';
        const cooldownText = toolSlot && toolCooldownState
          ? (toolCooling ? ` · Cooldown ${(toolCooldownState.remaining / rate).toFixed(1)}s` : ' · Ready')
          : '';
        const ariaLabel = slotLabel + ': ' + display.name + (display.capacity ? ` ${item.charge} of ${display.capacity} charges` : display.count ? ' ' + display.count : '') + tierLabel + cooldownText;
        if (button.ariaLabel !== ariaLabel) button.ariaLabel = ariaLabel;
        
        const title = display.name + tierLabel + (item?.kind === 'weapon' ? ' · ' + display.count + ' rounds' : item?.kind === 'tool' && display.count ? ' · ' + display.count + ' left' : '') + cooldownText;
        if (button.dataset.tip !== title) button.dataset.tip = title;
        
        const ariaPressed = String(selectedSlot === index);
        if (button.getAttribute('aria-pressed') !== ariaPressed) button.setAttribute('aria-pressed', ariaPressed);
      }
      const activeToolKind = dedicatedTool && hasTool ? tool.tool : null;
      const sameCooldownSpan = lastToolCooldown?.playerId === me.id
        && activeToolKind !== null
        && lastToolCooldown.tool === activeToolKind
        && Math.abs(state.tick - lastToolCooldown.tick) <= VITAL_RESET_TICKS;
      if (isPlay && !gladiator && sameCooldownSpan && lastToolCooldown.cooling && !toolCooling && me.status === 'active') {
        const slotButton = buttons[TOOL_SLOT];
        if (slotButton) {
          slotButton.classList.remove('cooldown-complete');
          void slotButton.offsetWidth;
          slotButton.classList.add('cooldown-complete');
          clearTimeout(slotButton._cooldownFlashTimer);
          const finishFlash = () => { clearTimeout(slotButton._cooldownFlashTimer); slotButton.classList.remove('cooldown-complete'); };
          slotButton.addEventListener('animationend', finishFlash, { once: true });
          slotButton._cooldownFlashTimer = setTimeout(finishFlash, 260);
        }
      }
      lastToolCooldown = {
        playerId: me.id,
        tool: activeToolKind,
        cooling: toolCooling,
        remaining: toolCooldownState?.remaining ?? 0,
        span: toolCooldownState?.span ?? 0,
        tick: state.tick,
      };
      const sameReloadSpan = lastReload?.playerId === me.id && Math.abs(state.tick - lastReload.tick) <= VITAL_RESET_TICKS;
      const prevReloadsCompleted = sameReloadSpan ? lastReload.reloadsCompleted : (me.reloadsCompleted ?? 0);
      const nextReloadsCompleted = me.reloadsCompleted ?? 0;
      if (isPlay && !gladiator && sameReloadSpan && nextReloadsCompleted > prevReloadsCompleted) {
        const flashSlot = lastReload?.slot ?? me.selectedSlot ?? 0;
        const slotButton = buttons[flashSlot];
        if (slotButton) {
          slotButton.classList.remove('reload-complete');
          void slotButton.offsetWidth;
          slotButton.classList.add('reload-complete');
          clearTimeout(slotButton._reloadFlashTimer);
          const finishFlash = () => { clearTimeout(slotButton._reloadFlashTimer); slotButton.classList.remove('reload-complete'); };
          slotButton.addEventListener('animationend', finishFlash, { once: true });
          slotButton._reloadFlashTimer = setTimeout(finishFlash, 260);
        }
      }
      lastReload = {
        playerId: me.id,
        slot: reloadState?.slot ?? null,
        ...(reloadState ? { started: reloadState.started, span: reloadState.span, until: reloadState.until } : {}),
        reloadsCompleted: nextReloadsCompleted,
        tick: state.tick,
      };
      const journey = me.status === 'transit' && me.journey;
      setHidden($('objective'), !journey && (gladiator || !isPlay));
      // Batteries count in whole charges (17.8); a channel in progress is the player's own and shows its share done.
      const channel = journey || me.channel, span = channel ? channel.until - channel.started : 0;
      const progress = channel ? Math.max(0, Math.min(1, span > 0 ? (state.tick - channel.started) / span : 1)) : 0;
      const percent = Math.floor(progress * 100);
      const charges = (me.inventory ?? []).reduce((sum, item) => sum + (item?.kind === 'cell' ? item.charge : 0), 0);
      const channelVerb = channel?.kit ? 'HEALING' : channel?.exit === undefined ? 'CHARGING' : 'ESCAPING';
      setText($('objective'), journey ? `UNDERGROUND · ${percent}% · ${(Math.max(0, journey.until - state.tick) / rate).toFixed(1)}s`
        : channel ? `${channelVerb} ${percent}% · hold still`
        : !cell ? 'Find a power cell · 1 slot'
        : charges <= 0 ? 'BATTERY EMPTY · E at a charger'
        : `BATTERY ${charges} CHARGE${charges === 1 ? '' : 'S'} · reach an exit · E to escape`);
      const bar = $('channel-bar');
      setHidden(bar, !journey && (!channel || gladiator || !isPlay));
      if (channel) { const w = `${percent}%`; if (bar.firstElementChild.style.width !== w) bar.firstElementChild.style.width = w; }
      
      const portraitSrc = gladiator ? hunterPortrait(me, presentation?.kits) ?? HUD_PORTRAITS.gladiator : HUD_PORTRAITS.contestant;
      if ($('portrait').getAttribute('src') !== portraitSrc) $('portrait').src = portraitSrc;
      
      setText($('player-name'), gladiator ? kitName(me.kit, presentation).toUpperCase() : me.name.toUpperCase());
      const picks = me.build?.cards.length;
      setText($('player-level'), me.build ? `${picks} PICK${picks === 1 ? '' : 'S'}` : gladiator ? `LV ${me.level}` : 'RUNNER');
      
      const segments = vitalSegments(me), healBar = $('heal-bar'), healthBar = $('health-bar'), bleedBar = $('bleed-bar'), shieldBar = $('shield-bar');
      const healthTrack = healthBar.parentElement;
      const transition = vitalTransition(lastVital, me, state.tick);
      if (transition.reset) healthTrack.querySelectorAll('.health-chunk').forEach(el => el.remove());
      if (healBar.style.width !== segments.health.width) healBar.style.width = segments.health.width;
      const hpDuration = VITAL_DURATIONS[transition.hp], bleedDuration = VITAL_DURATIONS[transition.bleed], shieldDuration = VITAL_DURATIONS[transition.shield];
      if (healthBar.style.transitionDuration !== hpDuration) healthBar.style.transitionDuration = hpDuration;
      if (bleedBar.style.transitionDuration !== bleedDuration) bleedBar.style.transitionDuration = bleedDuration;
      if (shieldBar.style.transitionDuration !== shieldDuration) shieldBar.style.transitionDuration = shieldDuration;
      if (healthBar.style.width !== segments.health.width) healthBar.style.width = segments.health.width;
      healthTrack.classList.toggle('low-hp', me.hp > 0 && me.hp < me.maxHp * 0.3);
      placeSegment(bleedBar, segments.bleed);
      placeSegment($('burnt-bar'), segments.burnt);
      placeSegment(shieldBar, segments.shield);
      const chunkWidth = Math.min(transition.directLoss, Math.max(0, me.maxHp - me.hp));
      if (chunkWidth > 0 && segments.whole > 0) {
        const chunk = document.createElement('span'), inner = document.createElement('span');
        chunk.className = 'health-chunk';
        chunk.style.left = segments.pct(me.hp);
        chunk.style.width = segments.pct(chunkWidth);
        chunk.append(inner);
        const drop = () => chunk.remove();
        inner.addEventListener('animationend', drop, { once: true });
        setTimeout(drop, 300);
        healthTrack.append(chunk);
      }
      lastVital = { playerId: me.id, hp: me.hp, bleed: me.bleed ?? 0, shield: me.shield ?? 0, bleedDrained: me.bleedDrained ?? 0, hitDamaged: me.hitDamaged ?? 0, tick: state.tick };
      
      setText($('health-value'), `${Math.ceil(me.hp)} HP`);
      setText($('shield-value'), gladiator && !me.shield ? `${me.kills} KILL${me.kills === 1 ? '' : 'S'}` : `${Math.ceil(me.shield)} SHIELD`);
      setText($('keys'), me.keys);
      
      const skillName = gladiator ? kitSkill(me.kit, presentation) : hasTool ? toolName : kitSkill(null);
      
      const projector = passiveProjector ? me.projector : null;
      const projectorStatus = projector ? `${projector.state.toUpperCase()} ${Number(projector.shield.toFixed(1))}/${Number(projector.capacity.toFixed(1))}` : 'PASSIVE';
      setHidden($('projector-hud'), !passiveProjector);
      setText($('projector-status'), projectorStatus);
      const projectorFill = projector?.capacity > 0 ? Math.max(0, Math.min(100, 100 * projector.shield / projector.capacity)) : 0;
      $('projector-bar').style.width = `${projectorFill}%`;
      $('skill').classList.toggle('passive', passiveTool);
      const skillStatus = toolHud?.status ?? (state.hookActive ? 'RELEASE' : me.cooldown ? `${(me.cooldown / rate).toFixed(1)}s` : 'READY');
      // The station kits render this button alongside their weapon and ultimate.
      if (!me.build) {
        const skillTip = skillName + (toolHud?.tipSuffix ?? (gladiator ? ' (Left Shift)' : ' (Shift)'));
        if ($('skill').dataset.tip !== skillTip) $('skill').dataset.tip = skillTip;
        setText($('skill-cd'), skillStatus);
        // A deployed hook can be released even on cooldown.
        const skillDisabled = (toolHud?.disabled ?? (me.cooldown > 0 && !state.hookActive)) || me.status !== 'active';
        if ($('skill').disabled !== skillDisabled) $('skill').disabled = skillDisabled;
      }
      $('skill').classList.toggle('active', me.boost > 0 || me.cloak > 0);
      
      const rail = me.railCd ? `${(me.railCd / rate).toFixed(1)}s` : 'RAIL';
      // The slot itself shows normal tool cooldowns. Keep kit, rail, charge and
      // hook feedback available on keyboards without a second set of buttons.
      const abilityStatus = $('ability-status');
      const ice = rules?.gladiators?.ice;
      const chilled = !!me.frost && !!ice;
      abilityStatus.classList.toggle('chilled', chilled);
      setHidden(abilityStatus, !isPlay || !!me.build || !(chilled || gladiator || state.hookActive || tool?.tool === 'stun-pulse'));
      if (chilled) {
        // This frame is post-tick. frozenUntil is the first input tick that can move.
        const remaining = (me.frozenUntil ?? 0) - state.tick;
        const tenths = Math.max(1, Math.ceil(10 * (remaining - 1) / rate));
        setText(abilityStatus, remaining > 0
          ? `Frozen · ${(tenths / 10).toFixed(1)}s`
          : `Frost ${me.frost}/3 · ${Math.round(100 * me.frost * ice.slowPerMark)}% slower`);
      } else if (!abilityStatus.hidden) {
        const transitStatus = gladiator && me.railCd ? ` · Rail ${rail}` : '';
        setText(abilityStatus, `${gladiator ? 'Left Shift' : 'Shift'} · ${skillName} · ${skillStatus}${transitStatus}`);
      }
      // A proximity hint in map order, deliberately not the simulation's nearest-gate choice (22.7).
      // The client has no match content yet (#1566), so the hint's reach is the shipped default content's.
      const nearbyDoor = nearbyGate(arenaMap, me, { accepts: g => g.kind === 'door', order: 'map', reach: defaultReach('gate', me.role) });
      const label = nearbyDoor ? (nearbyDoor.open ? 'CLOSE' : nearbyDoor.locked ? 'UNLOCK' : 'OPEN') : station ? 'STATION' : gladiator ? rail : 'USE';
      const stationTip = coarsePointer?.matches ? 'Tap Station' : 'Open station (E)';
      const interactTip = nearbyDoor ? `${nearbyDoor.open ? 'Close door' : nearbyDoor.locked ? 'Unlock door · one key' : 'Open door'} (E)` : station ? stationTip : 'Use / charge / extract / transit (E)';
      // The arena ranks visible containers and pickups against eligible doors (#1978).
      interact = { label, tip: interactTip, caseEligible: !gladiator, door: !!nearbyDoor || !!station, showHint: isPlay && !channel };
      showInteract();
      
      setHidden($('hazard-warning'), !isPlay || me.x - state.hazardX > 230);
      
      setHidden($('outcome'), !isOutcome || me.status === 'transit');
      setHidden($('play-again'), me.status === 'respawning' && state.phase !== 'finished');
      setHidden($('watch-match'), me.status === 'respawning' && state.phase !== 'finished');
      // A gladiator in transit (#692) is between stations, not out of the match.
      const isEndedState = state.phase === 'finished' || me.status !== 'active' && me.status !== 'transit';
      if (isEndedState) {
        const escaped = me.status === 'escaped';
        setText($('outcome-label'), escaped ? 'EXTRACTION CONFIRMED' : state.phase === 'finished' ? 'BROADCAST COMPLETE' : 'CONTESTANT ELIMINATED');
        setText($('outcome-title'), escaped ? 'You made it out.' : gladiator ? 'The hunt is over.' : 'End of the line.');
        const pods = INITIAL_ESCAPE_SLOTS;
        setText($('outcome-detail'), gladiator ? `${me.kills} eliminations. ${pods - state.slots} contestants escaped.` : escaped ? `${state.slots} escape slots remain.` : `${pods - state.slots} escaped. ${state.slots} exits unclaimed.`);
        
        const watchDisabled = !savedReplay;
        if ($('watch-match').disabled !== watchDisabled) $('watch-match').disabled = watchDisabled;
        
        if (me.status === 'respawning' && state.phase !== 'finished') {
          setText($('outcome-label'), 'GLADIATOR REDEPLOYMENT');
          const remaining = Math.max(0, Math.ceil(((me.respawnAt ?? state.tick) - state.tick) / rate));
          setText($('outcome-title'), remaining ? `Returning in ${remaining}s` : 'Waiting for a safe station');
          setText($('outcome-detail'), remaining ? 'Earned upgrades are retained.' : 'Redeployment begins when a safe station is available.');
        }
      }
    } else {
      lastVital = null;
    }
    if (!visibility?.deferMinimap) drawMinimap({ arenaMap, state, playerId, visibility, discovery, transit, hz });
  }
  // Transit route selection (#692, 12): while the player can transit, the minimap rings every station it may go
  // to, the default more strongly, and a click or tap on one sends the choice.
  let transitShown = null;
  listen($('minimap'), 'pointerdown', e => {
    if (!transitShown) return;
    const box = e.currentTarget.getBoundingClientRect(), x = (e.clientX - box.left) * 260 / box.width, y = (e.clientY - box.top) * 124 / box.height;
    const near = transitShown.stations.map(st => ({ st, d: Math.hypot(st.x * transitShown.sx - x, st.y * transitShown.sy - y) }))
      .filter(({ d }) => d < 12).sort((a, b) => a.d - b.d)[0];
    if (near) { e.preventDefault(); actions.transit(near.st.id); }
  });
  let lastMinimap = null;
  let mapArt;
  function setPalette(id) {
    applyHudPalette(id);
    const ink = themeColors(id);
    mapArt = Object.fromEntries(Object.entries(MINIMAP_ART).map(([name, recipe]) =>
      [name, { ...recipe, color: css(resolveArtRole(recipe.role, { ink })) }]));
    if (lastMinimap) drawMinimap(lastMinimap);
  }
  setPalette(DEFAULT_THEME);

  function drawMinimap(frame) {
    lastMinimap = frame;
    profiler.start('render.minimap');
    try { paintMinimap(frame); }
    finally { profiler.stop('render.minimap'); }
  }
  function paintMinimap({ arenaMap, state, playerId, visibility, discovery, transit, hz }) {
    transitShown = null;
    if (!arenaMap || !state) return;
    const c = $('minimap').getContext('2d'); const sx = 260 / arenaMap.width, sy = 124 / arenaMap.height;
    c.clearRect(0, 0, 260, 124);

    const mine = state.players.find(q => q.id === playerId);
    const isContestant = mine?.role === 'contestant' && !visibility?.directed;
    const known = isContestant ? (discovery ?? new Set()) : null;
    const memory = known ? { discovered: known } : null;

    if (isContestant) {
      c.save();
      c.beginPath();
      if (known.size > 0) {
        const { cols: dCols, size } = discoveryGrid(arenaMap);
        const byRow = new Map();
        for (const idx of known) {
          const col = idx % dCols, row = Math.floor(idx / dCols);
          let list = byRow.get(row);
          if (!list) byRow.set(row, list = []);
          list.push(col);
        }
        for (const [row, cols] of byRow) {
          cols.sort((a, b) => a - b);
          let start = cols[0], prev = cols[0];
          for (let i = 1; i <= cols.length; i++) {
            if (i < cols.length && cols[i] === prev + 1) {
              prev = cols[i];
            } else {
              c.rect(start * size * sx, row * size * sy, (prev - start + 1) * size * sx, size * sy);
              if (i < cols.length) { start = cols[i]; prev = cols[i]; }
            }
          }
        }
      }
      c.clip();
    }

    c.beginPath();
    for (const { x, y, w, h } of voidBoxes(arenaMap)) c.rect(x * sx, y * sy, w * sx, h * sy);
    c.fillStyle = mapArt.void.color; c.fill();

    const playable = [...playableAreaRects(arenaMap.playableArea)];
    c.beginPath();
    for (const { x, y, w, h } of playable) c.rect(x * sx, y * sy, w * sx, h * sy);
    c.fillStyle = mapArt.ground.color; c.fill();
    // Stroke the playable-to-void perimeter so the arena edge and interior holes read as walls (#1606).
    c.beginPath();
    for (const e of voidEdges(arenaMap)) { c.moveTo(e.x1 * sx, e.y1 * sy); c.lineTo(e.x2 * sx, e.y2 * sy); }
    c.strokeStyle = mapArt.perimeter.color;
    c.lineWidth = mapArt.perimeter.lineWidth;
    c.stroke();
    c.lineWidth = 1;
    if (isContestant) c.restore();
    // Clip hazard overlay to playable ground so it stays off void.
    c.save();
    c.beginPath();
    for (const { x, y, w, h } of playable) c.rect(x * sx, y * sy, w * sx, h * sy);
    c.clip();
    c.globalAlpha = mapArt.hazard.alpha;
    c.fillStyle = mapArt.hazard.color;
    c.fillRect(0, 0, Math.max(0, state.hazardX * sx), 124);
    c.restore();

    const discovered = feature => !isContestant || isFeatureDiscovered(memory, arenaMap, feature);
    const mark = (feature, art, state) => drawMapMarker(c, feature.x * sx, feature.y * sy, art, state);
    for (const station of arenaMap.stations) if (discovered(station)) mark(station, mapArt.transit);
    for (const charger of arenaMap.chargers || []) if (discovered(charger)) mark(charger, mapArt.charger);
    if (transit) {
      transitShown = { stations: transit.ahead, sx, sy };
      for (const station of transit.ahead) mark(station, station === transit.next ? mapArt.next : mapArt.destination);
    }
    if (!visibility?.directed && mine?.journey) {
      const { x, y, toX, toY } = mine.journey;
      c.save();
      c.strokeStyle = mapArt.next.color;
      c.lineWidth = 2;
      c.setLineDash([4, 3]);
      c.beginPath();
      c.moveTo(x * sx, y * sy);
      c.lineTo(toX * sx, toY * sy);
      c.stroke();
      c.restore();
      mark(journeyPosition(mine.journey, state.tick), mapArt.next);
    }
    // The server sends more than the eye can reach, so the minimap applies the very same predicate the
    // renderer does — literally the same function, so the two views cannot drift apart again.
    const unseen = () => false;
    const shown = p => visibility?.directed
      ? !visibility.fogged || !!visibility.viewer && (p.id === visibility.viewer.id || seesActor(visibility.lit ?? unseen, visibility.viewer, p))
      : p.id === playerId || seesActor(visibility?.lit ?? unseen, mine, p);
    const viewer = visibility?.directed ? visibility.viewer : mine;
    for (const p of mine?.status === 'transit' && !visibility?.directed ? [] : state.players) {
      if (p.status !== 'active' || !shown(p)) continue;
      if (p.role === 'contestant' && revealsActor(viewer, p)) {
        const phase = state.tick / (tickRate(hz) * mapArt.spotted.period) % 1;
        drawSpotted(c, p.x * sx, p.y * sy, mapArt.spotted, mapArt.spottedRim, phase);
        continue;
      }
      const kind = p.id === playerId ? 'self' : p.role === 'gladiator' ? 'gladiator' : 'contestant';
      mark(p, mapArt[kind]);
    }
    // Heard gunfire (#684): the player's own cues, pinged over the minimap's fog, since sound passes walls (15).
    for (const cue of visibility?.directed || mine?.status === 'transit' ? [] : mine?.heard ?? []) {
      const fade = Math.max(0, Math.min(1, (cue.until - state.tick) / Math.max(1, cue.until - cue.tick)));
      mark(cue, mapArt.heard, { age: 1 - fade });
    }
    // Each exit is its own feature to discover; a spent one (no slots left) is dimmed and crossed.
    mapExits(arenaMap).forEach((exit, i) => {
      if (!discovered(exit)) return;
      const spent = mine?.status === 'transit' && !visibility?.directed ? false : visibility?.spentExits ? visibility.spentExits[i] === true : state.exitSlots?.[i] === 0;
      mark(exit, mapArt.exit, { spent });
    });
  }
  /** The touch control and keyboard prompt name the same nearby action. */
  function showInteract() {
    if (!interact) return;
    let { label, tip } = interact;
    const loot = interact.caseEligible && (caseHint || pickupHint || trunkHint);
    if (loot) {
      if (caseHint) {
        label = 'OPEN';
        tip = 'Open case (E)';
      } else if (pickupHint) {
        // A hint like 'TAKE tool' gives the touch label and the keyboard prompt.
        const [verb, noun] = pickupHint.split(' ');
        label = verb;
        tip = `${verb === 'TAKE' ? 'Take' : 'Swap'} ${noun} (E)`;
      } else {
        label = 'TRUNK';
        tip = 'Open trunk (E)';
      }
    }
    setText($('interact-label'), label);
    if ($('interact').dataset.tip !== tip) $('interact').dataset.tip = tip;
    const hint = $('interaction-hint');
    setHidden(hint, !interact.showHint || !(loot || interact.door));
    if (!hint.hidden) setText(hint, tip);
  }
  return {
    drawMinimap,
    setPalette,
    setTrunkHint(value) { if (trunkHint === value) return; trunkHint = value; showInteract(); },
    /** Whether the arena's latest draw shows an unopened case the player could open (#1468). */
    setCaseHint(value) { if (caseHint === value) return; caseHint = value; showInteract(); },
    /** The arena's E hint for a firearm or tool only E takes (#1607, #1741), such as 'TAKE tool', or null. */
    setPickupHint(value) { if (pickupHint === value) return; pickupHint = value; showInteract(); },
    render(props) {
      if (!props.state) return;
      profiler.start('render.hud');
      try { hud(props); } finally { profiler.stop('render.hud'); }
    },
    cancelDrag,
    destroy() { cancelDrag(); clearReloadVisuals(); clearCooldownVisuals(); lastVital = null; lastReload = null; lastToolCooldown = null; $('health-bar')?.parentElement?.classList.remove('low-hp'); $('health-bar')?.parentElement?.querySelectorAll('.health-chunk').forEach(el => el.remove()); listeners.abort(); for (const button of buttons) button.remove(); }
  };
}
