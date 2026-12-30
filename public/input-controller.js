import { $ } from '/ui.js';
import { modalOpen } from '/interface/modal.js';
import { SLOT_COUNT, TOOL_LAYOUT_SLOT_COUNT, TOOL_SLOT } from '/shared/equipment.ts';

// Device state and one-shot intent only. No socket, sequence, prediction or authoritative writes.
export function createInputController({ getPlayer, onSelectionChange, onToggleFullscreen, onToggleReplay, onMarkLag, onInteract = () => false }) {
  const listeners = new AbortController(), releaseCaptures = [];
  const listen = (target, type, handler) => target.addEventListener(type, handler, { signal: listeners.signal });
  let pulseSkill = false, pulseInteract = false, pointerFire = false, sneakHeld = false, currentAim = 0;
  let tappedFire = false;
  let selectedSlot;
  let pulseDrop = false, pulseReload = false, pulseUltimate = false, pulseRecover = false, pendingDraft = null, pendingAmmoDrop = null, pendingTransit = null;
  let moveFrom = null, pendingMove = null, dragDropSource = null;
  const slotCount = () => getPlayer()?.inventory?.length ?? SLOT_COUNT;
  const validSlot = (index, count) => Number.isInteger(index) && index >= 0 && index < count;
  const canArrangeSlot = (index, count) => validSlot(index, count)
    && (count !== TOOL_LAYOUT_SLOT_COUNT || index !== TOOL_SLOT);
  const canMove = (from, to, count) => from !== to && canArrangeSlot(from, count) && canArrangeSlot(to, count);
  function selectSlot(index) {
    const count = slotCount();
    if (!validSlot(index, count)) return;
    if (moveFrom !== null) {
      if (canMove(moveFrom, index, count)) pendingMove = { from: moveFrom, to: index };
      moveFrom = null;
      onSelectionChange();
    }
    else selectedSlot = index;
  }
  function toggleArrange() {
    const me = getPlayer();
    moveFrom = moveFrom === null && me?.inventory?.[me.selectedSlot]
      && canArrangeSlot(me.selectedSlot, me.inventory.length) ? me.selectedSlot : null;
    onSelectionChange();
  }
  // Drag gestures are translated into the existing, server-validated one-shot intents.
  // Include the source selection so an unselected item can be moved or dropped.
  function moveSlot(from, to) {
    const me = getPlayer();
    if (!canMove(from, to, slotCount()) || !me?.inventory?.[from]) return;
    selectedSlot = from; pendingMove = { from, to }; moveFrom = null;
    onSelectionChange();
  }
  function dropSlot(from) {
    const me = getPlayer();
    if (!validSlot(from, slotCount()) || !me?.inventory?.[from]) return;
    // A world drop must not be preceded by a queued rearrange in the same input.
    selectedSlot = from; pendingMove = null; moveFrom = null; dragDropSource = from; pulseDrop = true;
    onSelectionChange();
  }
  // L2 drops a family's whole reserve as one pickup; the server bounds it by what is held.
  function dropAmmo(family) {
    const count = getPlayer()?.reserves?.[family];
    if (Number.isSafeInteger(count) && count > 0) pendingAmmoDrop = { family, count };
  }
  const movementStick = { x: 0, y: 0, active: false }, aimingStick = { x: 0, y: 0, active: false };
  const held = new Set();
  function clearInput() {
    moveFrom = null;
    pendingMove = null;
    dragDropSource = null;
    held.clear();
    pointerFire = false;
    tappedFire = false;
    sneakHeld = false;
    pulseSkill = false;
    pulseInteract = false;
    pulseDrop = false;
    pulseReload = false;
    pulseUltimate = false;
    pulseRecover = false;
    pendingDraft = null;
    pendingAmmoDrop = null;
    pendingTransit = null;
    selectedSlot = undefined;
    for (const stick of [movementStick, aimingStick]) Object.assign(stick, { x: 0, y: 0, active: false });
    document.querySelectorAll('.virtual-stick span').forEach(el => el.style.transform = '');
  }
  // Preserve a complete tap between two 20 Hz input stamps. A held trigger
  // still spends just one barrel or starts one charge on the rising edge.
  function pressFire() {
    const player = getPlayer();
    if (player?.build && player.status === 'active') tappedFire = true;
  }
  listen(document, 'keydown', e => {
    if (e.target.matches('input,select,textarea') || modalOpen()) return;
    // During play, Space activates the focused HUD button. Replays own Space in their view.
    if (e.code === 'Space' && e.target.closest('button') && $('arena-menu').hasAttribute('popover')) return;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    held.add(e.code);
    if (!e.repeat && e.code === 'KeyG') pulseDrop = true;
    if (/^Digit[1-6]$/.test(e.code)) selectSlot(Number(e.code.slice(-1)) - 1);
    if (!e.repeat && e.code === 'KeyR') {
      if (getPlayer()?.build) pulseUltimate = true;
      else pulseReload = true;
    }
    if (!e.repeat && e.code === 'KeyM') toggleArrange();
    if (!e.repeat && e.code === 'KeyQ') pulseSkill = true;
    if (!e.repeat && e.code === 'KeyE' && !onInteract()) pulseInteract = true;
    if (!e.repeat && e.code === 'KeyF') onToggleFullscreen();
    if (!e.repeat && e.code === 'KeyB') onMarkLag();
    if (!e.repeat && e.code === 'Space') onToggleReplay();
  });
  listen(document, 'keyup', e => held.delete(e.code));
  listen(window, 'blur', clearInput);
  listen(document, 'visibilitychange', () => { if (document.hidden) clearInput(); });
  listen(window, 'pointerup', e => { if (e.pointerType !== 'touch') { pointerFire = false; sneakHeld = false; } });
  listen($('sneak'), 'pointerdown', e => { sneakHeld = true; e.currentTarget.setPointerCapture(e.pointerId); });
  for (const type of ['pointerup', 'pointercancel']) listen($('sneak'), type, e => { sneakHeld = false; e.preventDefault(); });
  function bindStick(id, stick) {
    const element = $(id), thumb = element.querySelector('span'); let activePointer;
    const move = e => {
      if (e.pointerId !== activePointer) return;
      const box = element.getBoundingClientRect(), dx = e.clientX - box.left - box.width / 2, dy = e.clientY - box.top - box.height / 2;
      const length = Math.max(34, Math.hypot(dx, dy)); stick.x = dx / length; stick.y = dy / length;
      thumb.style.transform = `translate(${stick.x * 28}px, ${stick.y * 28}px)`;
      if (id === 'aim-stick' && stick.active) {
        const reach = Math.hypot(stick.x, stick.y);
        if (reach > 0.1) currentAim = Math.atan2(stick.y, stick.x);
        if (reach > 0.2) pressFire();
      }
    };
    listen(element, 'pointerdown', e => { e.preventDefault(); activePointer = e.pointerId; stick.active = true; element.setPointerCapture(e.pointerId); move(e); });
    listen(element, 'pointermove', move);
    const release = e => { if (e.pointerId !== activePointer) return; activePointer = null; Object.assign(stick, { x: 0, y: 0, active: false }); thumb.style.transform = ''; };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) listen(element, type, release);
    releaseCaptures.push(() => { if (activePointer != null && element.hasPointerCapture(activePointer)) element.releasePointerCapture(activePointer); });
  }
  bindStick('move-stick', movementStick); bindStick('aim-stick', aimingStick);
  function collectIntent({ blocked, pointerAim }) {
    const firing = pointerFire || tappedFire || aimingStick.active && Math.hypot(aimingStick.x, aimingStick.y) > 0.2;
    tappedFire = false;
    const input = {
      x: blocked ? 0 : movementStick.active ? movementStick.x :
        Number(held.has('KeyD') || held.has('ArrowRight')) - Number(held.has('KeyA') || held.has('ArrowLeft')),
      y: blocked ? 0 : movementStick.active ? movementStick.y :
        Number(held.has('KeyS') || held.has('ArrowDown')) - Number(held.has('KeyW') || held.has('ArrowUp')),
      attack: !blocked && firing,
      skill: !blocked && pulseSkill,
      interact: !blocked && pulseInteract,
      sneak: !blocked && (held.has('ShiftLeft') || held.has('ShiftRight') || sneakHeld),
      aim: currentAim,
    };
    if (pointerAim !== undefined) {
      input.aim = pointerAim;
      if (aimingStick.active) input.aim = Math.atan2(aimingStick.y, aimingStick.x);
      else if (matchMedia('(pointer:coarse)').matches) input.aim = currentAim;
    }
    currentAim = input.aim;
    if (!blocked && pendingMove && dragDropSource === null) input.moveSlot = pendingMove; pendingMove = null;
    input.drop = !blocked && pulseDrop; pulseDrop = false;
    // Sent only when pressed, matching the server's optional L2 commands.
    if (!blocked && pulseReload) input.reload = true; pulseReload = false;
    if (!blocked && pendingAmmoDrop) input.dropAmmo = pendingAmmoDrop; pendingAmmoDrop = null;
    if (!blocked) {
      if (pendingTransit) input.transit = pendingTransit;
      if (pulseUltimate) input.ultimate = true;
      if (pulseRecover) input.recover = true;
    }
    pendingTransit = null;
    pulseUltimate = false;
    pulseRecover = false;
    // The station can keep the next banked hand open while the pick is sent.
    if (pendingDraft !== null) input.draft = pendingDraft;
    pendingDraft = null;
    if (dragDropSource !== null) { if (!blocked) input.slot = dragDropSource; dragDropSource = null; selectedSlot = undefined; }
    else if (selectedSlot !== undefined) { input.slot = selectedSlot; selectedSlot = undefined; }
    return input;
  }
  return {
    collectIntent, reset: clearInput, selectSlot, toggleArrange, moveSlot, dropSlot, dropAmmo,
    selection: () => ({ moveFrom }), aim: () => currentAim,
    setPointerFire(value) {
      if (value && !pointerFire) pressFire();
      pointerFire = value;
    },
    skill: () => pulseSkill = true, interact: () => pulseInteract = true, drop: () => pulseDrop = true, reload: () => pulseReload = true,
    transit: stationId => pendingTransit = stationId,
    ultimate: () => pulseUltimate = true, recover: () => pulseRecover = true, draft: choice => pendingDraft = choice,
    // Preserve consumption after the application has sent and predicted this input.
    consumeActions: () => { pulseSkill = false; pulseInteract = false; },
    destroy() { listeners.abort(); for (const release of releaseCaptures) release(); clearInput(); }
  };
}
