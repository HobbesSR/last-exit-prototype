import { cardGuide, CardId } from '/shared/gladiator-cards.ts';
import { playableAreaRects } from '/shared/playable-area.ts';
import { HZ } from '/shared/simulation/rules.ts';
import { TILE } from '/shared/movement.ts';
import { DRAFT_COLUMNS } from '/shared/wire-schema.generated.ts';
import { hudIcon } from './hud-controller.js';

const byId = id => document.getElementById(id);
const sharedIcons = {
  [CardId.CRASH_CAGE]: 'hand',
  [CardId.BLOOD_PUMP]: 'crosshair',
  [CardId.HOT_WIRING]: 'rotate-ccw',
  [CardId.RUNNING_GEAR]: 'wind',
};
const serial = index => String(index + 1).padStart(2, '0');
const unavailableReason = (data, id) => {
  if (id === data.station.id) return 'This is your current station.';
  if (data.player.stun > 0) return 'Travel is unavailable while stunned.';
  if (data.player.railCd) return 'Travel is cooling down.';
  const station = data.map.stations.find(item => item.id === id);
  return station && station.x <= data.state.hazardX + TILE ? 'Station shut down by the advancing wall.' : 'No route is currently available.';
};

function node(tag, className, text = '') {
  const item = document.createElement(tag);
  item.className = className;
  item.textContent = text;
  return item;
}

function button(label, className, action) {
  const item = node('button', className, label);
  item.type = 'button';
  item.addEventListener('click', action);
  return item;
}

function draftPanel({ player, content }, choose) {
  const { banked, cards, offer } = player.build;
  const intro = banked
    ? `${banked} draft${banked === 1 ? '' : 's'} banked. Repeat picks add stats.`
    : 'Each contestant death gives you a new draft. Return here to spend it.';
  const row = node('div', 'hunter-cards');
  offer.forEach((id, column) => {
    const { name, description, stat, slot, partners } = cardGuide(player.kit, id, content?.gladiators, cards);
    const rank = cards.filter(card => card === id).length + 1;
    const card = button('', 'hunter-card', () => choose(1 + DRAFT_COLUMNS * cards.length + column));
    const badge = node('div', 'hunter-card-badge');
    badge.innerHTML = hudIcon(slot ? player.kit + '-' + slot : sharedIcons[id]);
    badge.append(node('span', '', `${slot ? 'Kit' : 'Shared'} · Rank ${rank}`));
    card.disabled = !banked;
    card.append(badge, node('strong', '', name), node('span', 'hunter-stat', stat));
    for (const partner of partners) {
      const owned = cards.includes(partner.id), offered = offer.includes(partner.id);
      const cue = node('span', `hunter-synergy${owned || offered ? ' active' : ''}`);
      const partnerGuide = cardGuide(player.kit, partner.id, content?.gladiators, cards);
      cue.innerHTML = hudIcon(partnerGuide.slot ? player.kit + '-' + partnerGuide.slot : sharedIcons[partner.id]);
      cue.append(node('span', '', `${partner.name}${owned ? ' - Owned' : offered ? ' - Offered' : ''}`));
      cue.title = `${owned ? 'Owned' : offered ? 'Offered' : 'Pairs with'} ${partner.name}`;
      card.append(cue);
    }
    const details = node('details', 'hunter-card-details');
    details.append(node('summary', '', 'Details'), node('p', '', description));
    for (const partner of partners) details.append(node('p', 'hunter-partners', `With ${partner.name} · ${partner.tactic}`));
    const wrapper = node('div', 'hunter-card-wrap');
    wrapper.append(card, details);
    row.append(wrapper);
  });
  const history = node('div', 'hunter-history');
  if (cards.length) {
    history.append(node('strong', '', 'Your build'));
    for (const id of new Set(cards)) {
      const count = cards.filter(card => card === id).length;
      const { name, stat, description, partners } = cardGuide(player.kit, id, content?.gladiators);
      const chip = node('details', '');
      chip.name = 'hunter-card-details';
      const effect = node('p', '', `${stat} per rank. ${description}`);
      if (partners.length) {
        const names = partners.map(partner => partner.name).join(' · ');
        effect.append(node('span', 'hunter-partners', `Pairs with ${names}`));
      }
      chip.append(node('summary', '', name + (count > 1 ? ` ×${count}` : '')), effect);
      history.append(chip);
    }
  }
  return [node('p', 'hunter-intro', intro), row, history];
}

function recoveryPanel({ content, rate = HZ }, recover) {
  const seconds = (content?.gladiators?.recoverTicks ?? 50) / rate;
  const intro = node('p', 'hunter-intro', `Stay still for ${seconds.toFixed(1)}s to heal. Moving, fighting, stun or leaving interrupts recovery.`);
  const action = button('', 'ui-button is-primary hunter-recover-button', recover);
  action.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M9 2h6v7h7v6h-7v7H9v-7H2V9h7z"/></svg>';
  action.append(node('span', '', 'Begin recovery'));
  const progress = node('progress', 'hunter-recovery-progress');
  progress.setAttribute('aria-label', 'Recovery progress');
  const status = node('p', 'hunter-recovery-status');
  status.setAttribute('role', 'status');
  return [intro, action, progress, status];
}

// Use the same map space as the minimap. Destination names come from the stable station order.
function travelPanel(data, selected, choose, confirm) {
  const { player, map, choices, station, content, rate = HZ } = data;
  const eligible = new Set(choices?.ahead.map(st => st.id) ?? []);
  const target = map.stations.find(st => st.id === selected);
  const targetAvailable = eligible.has(selected);
  const intro = node('p', 'hunter-intro', 'Select a station and confirm, or double-click a marker.');
  const mapView = node('div', 'hunter-map');
  mapView.setAttribute('role', 'group');
  mapView.setAttribute('aria-label', 'Station destinations');
  const terrain = node('canvas', 'hunter-map-terrain');
  terrain.width = 780;
  terrain.height = 340;
  const paint = terrain.getContext('2d');
  const sx = terrain.width / map.width, sy = terrain.height / map.height;
  const palette = getComputedStyle(document.documentElement);
  paint.fillStyle = palette.getPropertyValue('--swatch-structural-void');
  paint.beginPath();
  for (const rect of playableAreaRects(map.playableArea)) {
    paint.rect(rect.x * sx, rect.y * sy, rect.w * sx, rect.h * sy);
  }
  paint.fill();
  if (target) {
    paint.strokeStyle = palette.getPropertyValue('--swatch-toxic-lime');
    paint.setLineDash([8, 5]);
    paint.lineWidth = 2;
    paint.beginPath();
    paint.moveTo(station.x * sx, station.y * sy);
    paint.lineTo(target.x * sx, target.y * sy);
    paint.stroke();
  }
  mapView.append(terrain, node('div', 'hunter-map-wall'));
  const select = node('select', 'ui-select');
  select.setAttribute('aria-label', 'Destination station');
  select.append(new Option('Destination', ''));
  map.stations.forEach((st, index) => {
    const here = st.id === station.id, available = eligible.has(st.id);
    const marker = button(here ? 'You' : serial(index), 'hunter-map-point', event => choose(st.id, event));
    marker.classList.toggle('origin', here);
    marker.setAttribute('aria-pressed', String(target?.id === st.id));
    marker.style.left = `clamp(17px, ${100 * st.x / map.width}%, 100% - 17px)`;
    marker.style.top = `clamp(17px, ${100 * st.y / map.height}%, 100% - 17px)`;
    marker.setAttribute('aria-disabled', String(!available));
    marker.classList.toggle('unavailable', !available);
    marker.setAttribute('aria-label', here ? 'Current station' : `Station ${serial(index)}${available ? '' : ', unavailable'}`);
    mapView.append(marker);
    if (available || st.id === selected) select.append(new Option(`Station ${serial(index)}${available ? '' : ' — unavailable'}`, st.id));
  });
  select.disabled = !eligible.size;
  select.value = target?.id ?? '';
  select.addEventListener('change', () => choose(select.value || null));
  const footer = node('div', 'hunter-travel-footer');
  const info = node('span', 'hunter-travel-info');
  info.setAttribute('role', 'status');
  if (!eligible.size && !player.railCd) info.textContent = 'No destinations ahead of the wall.';
  if (target && !targetAvailable) info.textContent = `Selected station is unavailable. ${unavailableReason(data, selected)}`;
  if (targetAvailable && target && content?.transitTime) {
    const { base, perUnit } = content.transitTime;
    const ticks = Math.round(base + perUnit * Math.hypot(player.x - target.x, player.y - target.y));
    info.textContent = `About ${(ticks / rate).toFixed(1)}s in transit`;
  }
  const action = button('Confirm travel', 'ui-button is-primary', confirm);
  action.disabled = !targetAvailable;
  footer.append(select, info, action);
  return [intro, mapView, footer];
}

export function createHunterStation({ context, clearInput, draft, recover, travel }) {
  const dialog = byId('hunter-station');
  const body = byId('hunter-station-body');
  const title = byId('hunter-station-title');
  const vitals = byId('hunter-station-vitals');
  const warning = byId('hunter-station-warning');
  let selected, origin, lastKey, pending, lastClick, recovering, recoveryNotice;
  let lastHealth, damageUntil, requestedRecoveryAt;
  function close() {
    dialog.close();
    clearInput();
  }
  function valid() {
    const data = context();
    if (data?.station?.id === origin && data.player.status === 'active' && data.player.build) return data;
    close();
    return null;
  }
  function pick(token) {
    const data = valid();
    if (!data || pending || data.player.stun > 0) return;
    const { cards, banked } = data.player.build;
    if (Math.floor((token - 1) / DRAFT_COLUMNS) !== cards.length) return;
    if (banked <= 1) close();
    else {
      pending = { picks: cards.length, tick: data.state.tick };
      for (const card of body.querySelectorAll('.hunter-card')) card.disabled = true;
    }
    draft(token);
  }
  function beginRecovery() {
    const data = valid();
    if (!data || requestedRecoveryAt != null) return;
    const { player, state } = data;
    if (player.stun > 0 || player.hp >= player.maxHp || player.build.recoverUntil > state.tick) return;
    requestedRecoveryAt = state.tick;
    recoveryNotice = 'Starting recovery…';
    recover();
    render();
  }
  function confirm() {
    const data = valid();
    if (!data) return;
    if (!data.choices?.ahead.some(st => st.id === selected)) {
      render(true);
      return;
    }
    close();
    travel(selected);
  }
  function choose(id, event) {
    const data = valid();
    if (!data) return;
    if (id != null && !data.choices?.ahead.some(st => st.id === id)) {
      lastClick = null;
      body.querySelector('.hunter-travel-info').textContent = unavailableReason(data, id);
      return;
    }
    const mouseClick = event?.detail && event.pointerType !== 'touch';
    if (mouseClick && lastClick?.id === id && performance.now() - lastClick.time < 500) {
      confirm();
      return;
    }
    lastClick = mouseClick ? { id, time: performance.now() } : null;
    const fromList = document.activeElement === body.querySelector('select');
    selected = id;
    render(true);
    // Replacing the map must leave the keyboard on the chosen control.
    const selector = fromList ? 'select' : '.hunter-map-point[aria-pressed="true"]';
    body.querySelector(selector)?.focus({ preventScroll: true });
  }
  function render(force = false) {
    if (!dialog.open) return;
    const data = valid();
    if (!data) return;
    const { player, state, map, choices, rate = HZ } = data;
    const { build } = player;
    // Keep incoming fire visible while the modal obscures the arena HUD.
    const shield = player.shield ?? 0;
    const health = player.hp + shield;
    if (health < lastHealth) {
      damageUntil = state.tick + rate;
      if (requestedRecoveryAt == null) recoveryNotice = '';
    }
    lastHealth = health;
    const label = `${Math.ceil(player.hp)} / ${player.maxHp} HP` + (shield > 0 ? ` · ${Math.ceil(shield)} shield` : '');
    if (vitals.textContent !== label) vitals.textContent = label;
    const damaged = state.tick < damageUntil;
    const notice = damaged ? 'Taking damage!' : 'You can still take damage here.';
    if (warning.textContent !== notice) warning.textContent = notice;
    dialog.classList.toggle('damaged', damaged);
    if (pending && (build.cards.length !== pending.picks || state.tick - pending.tick > rate)) {
      pending = null;
      force = true;
    }
    const available = choices?.ahead.map(st => st.id) ?? [];
    const activeRecovery = build.recoverUntil > state.tick;
    const stunned = player.stun > 0;
    if (requestedRecoveryAt != null && (activeRecovery || stunned || player.hp >= player.maxHp)) {
      requestedRecoveryAt = null;
      recoveryNotice = '';
    }
    if (requestedRecoveryAt != null && state.tick - requestedRecoveryAt >= rate) {
      requestedRecoveryAt = null;
      recoveryNotice = 'Recovery did not start. Try again.';
    }
    if (recovering && !activeRecovery) {
      recoveryNotice = player.hp >= player.maxHp ? 'Recovery complete.' : 'Recovery interrupted. Stay still and try again.';
    }
    recovering = activeRecovery;
    const key = JSON.stringify([selected, build.cards, build.offer, build.banked, !!player.railCd, available, stunned]);
    if (force || key !== lastKey) {
      lastKey = key;
      title.textContent = 'Station controls';
      const upgrades = node('section', 'hunter-upgrades');
      upgrades.append(node('h3', '', 'Upgrades'), ...draftPanel(data, pick));
      const recovery = node('section', 'hunter-recovery');
      recovery.append(node('h3', '', 'Recovery'), ...recoveryPanel(data, beginRecovery));
      const destinations = node('section', 'hunter-travel');
      destinations.append(node('h3', '', 'Travel'), ...travelPanel(data, selected, choose, confirm));
      body.replaceChildren(upgrades, recovery, destinations);
      if (pending || stunned) for (const card of body.querySelectorAll('.hunter-card')) card.disabled = true;
    }
    const action = body.querySelector('.hunter-recover-button');
    action.disabled = stunned || requestedRecoveryAt != null || activeRecovery || player.hp >= player.maxHp;
    action.querySelector('span').textContent = activeRecovery ? 'Recovering' : player.hp >= player.maxHp ? 'Health is full' : 'Begin recovery';
    const duration = data.content?.gladiators?.recoverTicks ?? 50;
    const progress = body.querySelector('.hunter-recovery-progress');
    progress.max = duration;
    progress.value = activeRecovery ? Math.max(0, duration - (build.recoverUntil - state.tick)) : player.hp >= player.maxHp ? duration : 0;
    const status = body.querySelector('.hunter-recovery-status');
    const noticeText = stunned ? `${recoveryNotice} Actions unavailable while stunned.`.trim()
      : activeRecovery ? `Recovering · ${((build.recoverUntil - state.tick) / rate).toFixed(1)}s remaining` : recoveryNotice;
    if (status.textContent !== noticeText) status.textContent = noticeText;
    const wall = body.querySelector('.hunter-map-wall');
    wall.style.width = `${Math.max(0, Math.min(100, 100 * state.hazardX / map.width))}%`;
    if (player.railCd && !selected) body.querySelector('.hunter-travel-info').textContent = `Travel ready in ${(player.railCd / rate).toFixed(1)}s`;
  }
  byId('hunter-close').addEventListener('click', close);
  dialog.addEventListener('cancel', clearInput);
  dialog.addEventListener('keydown', event => {
    const selectedMarker = event.target.matches('.hunter-map-point[aria-pressed="true"]');
    if (event.key === 'Enter' && (selectedMarker || !['BUTTON', 'SUMMARY', 'SELECT'].includes(event.target.tagName))) {
      event.preventDefault();
      confirm();
    }
  });
  return {
    open() {
      const data = context();
      if (!data?.station || !data.player.build) return false;
      clearInput();
      origin = data.station.id;
      lastHealth = data.player.hp + (data.player.shield ?? 0);
      damageUntil = 0;
      selected = null;
      pending = null;
      lastClick = null;
      requestedRecoveryAt = null;
      recovering = data.player.build.recoverUntil > data.state.tick;
      recoveryNotice = '';
      const name = byId('hunter-station-name');
      if (name) name.textContent = `Gladiator station ${serial(data.map.stations.findIndex(st => st.id === origin))}`;
      dialog.showModal();
      render(true);
      return true;
    },
    render,
    close,
  };
}
