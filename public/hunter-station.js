import { cardGuide, CardId } from '/shared/gladiator-cards.ts';
import { playableAreaRects } from '/shared/playable-area.ts';
import { HZ } from '/shared/simulation/rules.ts';
import { hudIcon } from './hud-controller.js';

const byId = id => document.getElementById(id);
const sharedIcons = {
  [CardId.CRASH_CAGE]: 'hand',
  [CardId.BLOOD_PUMP]: 'crosshair',
  [CardId.HOT_WIRING]: 'rotate-ccw',
  [CardId.RUNNING_GEAR]: 'wind',
};
const serial = index => String(index + 1).padStart(2, '0');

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
    ? `${banked} draft${banked === 1 ? '' : 's'} banked. Choose one upgrade. Repeated picks add stats.`
    : 'Each contestant death gives you a new draft. Return here to spend it.';
  const row = node('div', 'hunter-cards');
  offer.forEach((id, column) => {
    const { name, description, stat, slot, combo } = cardGuide(player.kit, id, content?.gladiators, cards);
    const rank = cards.filter(card => card === id).length + 1;
    const card = button('', 'hunter-card', () => choose(1 + 3 * cards.length + column));
    const badge = node('div', 'hunter-card-badge');
    badge.innerHTML = hudIcon(slot ? player.kit + '-' + slot : sharedIcons[id]);
    badge.append(node('span', '', `${slot ? 'Kit' : 'Shared'} · Rank ${rank}`));
    card.append(badge, node('strong', '', name), node('span', 'hunter-stat', stat), node('span', 'hunter-effect', description));
    if (combo && rank === 1) card.append(node('span', 'hunter-combo', combo));
    row.append(card);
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

function recoveryPanel({ player, content, state, rate = HZ }, recover) {
  const seconds = (content?.gladiators?.recoverTicks ?? 50) / rate;
  const intro = node('p', 'hunter-intro', `Stay still for ${seconds.toFixed(1)}s to restore all health. Moving, fighting, being stunned or leaving the station interrupts recovery.`);
  const label = player.hp >= player.maxHp ? 'Health is full' : player.build.recoverUntil > state.tick ? 'Recovering' : '';
  const action = button(label || 'Begin recovery', 'ui-button is-primary', recover);
  action.disabled = !!label;
  return [intro, action];
}

// Use the same map space as the minimap. Destination names come from the stable station order.
function travelPanel(data, selected, choose, confirm) {
  const { player, map, choices, station, content, rate = HZ } = data;
  const eligible = new Set(choices?.ahead.map(st => st.id) ?? []);
  const target = choices?.ahead.find(st => st.id === selected);
  const intro = node('p', 'hunter-intro', 'Select a numbered station on the map, then confirm your underground trip.');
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
  select.append(new Option('Choose destination', ''));
  map.stations.forEach((st, index) => {
    const here = st.id === station.id, available = eligible.has(st.id);
    const marker = button(here ? 'You' : serial(index), 'hunter-map-point', () => choose(st.id));
    marker.classList.toggle('origin', here);
    marker.setAttribute('aria-pressed', String(target?.id === st.id));
    marker.style.left = `clamp(17px, ${100 * st.x / map.width}%, 100% - 17px)`;
    marker.style.top = `clamp(17px, ${100 * st.y / map.height}%, 100% - 17px)`;
    marker.disabled = !available;
    marker.setAttribute('aria-label', here ? 'Current station' : `Station ${serial(index)}${available ? '' : ', unavailable'}`);
    mapView.append(marker);
    if (available) select.append(new Option(`Station ${serial(index)}`, st.id));
  });
  select.disabled = !eligible.size;
  select.value = target?.id ?? '';
  select.addEventListener('change', () => choose(select.value || null));
  const footer = node('div', 'hunter-travel-footer');
  const info = node('span', 'hunter-travel-info');
  if (!eligible.size && !player.railCd) info.textContent = 'No destinations ahead of the wall.';
  if (target && content?.transitTime) {
    const { base, perUnit } = content.transitTime;
    const ticks = Math.round(base + perUnit * Math.hypot(player.x - target.x, player.y - target.y));
    info.textContent = `About ${(ticks / rate).toFixed(1)}s in transit`;
  }
  const action = button('Confirm travel', 'ui-button is-primary', confirm);
  action.disabled = !target;
  footer.append(select, info, action);
  return [intro, mapView, footer];
}

export function createHunterStation({ context, clearInput, draft, recover, travel }) {
  const dialog = byId('hunter-station');
  const body = byId('hunter-station-body');
  const title = byId('hunter-station-title');
  const vitals = byId('hunter-station-vitals');
  const warning = byId('hunter-station-warning');
  const tabs = dialog.querySelectorAll('[data-station-tab]');
  let tab, selected, origin, lastKey, pending;
  let lastHealth, damageUntil;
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
    if (!data || pending) return;
    const { cards, banked } = data.player.build;
    if (Math.floor((token - 1) / 3) !== cards.length) return;
    if (banked <= 1) close();
    else {
      pending = { picks: cards.length, tick: data.state.tick };
      for (const card of body.querySelectorAll('.hunter-card')) card.disabled = true;
    }
    draft(token);
  }
  function confirm() {
    const data = valid();
    if (!data) return;
    if (!data.choices?.ahead.some(st => st.id === selected)) {
      selected = null;
      render(true);
      return;
    }
    close();
    travel(selected);
  }
  function choose(id) {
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
    if (health < lastHealth) damageUntil = state.tick + rate;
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
    if (!available.includes(selected)) selected = null;
    // Keep focus and pointer capture while heat, cooldowns and the wall advance.
    const key = JSON.stringify([tab, selected,
      tab === 'upgrade' && [build.cards.length, build.banked],
      tab === 'recover' && [build.recoverUntil > state.tick, player.hp >= player.maxHp],
      tab === 'travel' && [!!player.railCd, available]]);
    if (force || key !== lastKey) {
      lastKey = key;
      for (const item of tabs) item.setAttribute('aria-pressed', String(item.dataset.stationTab === tab));
      if (tab === 'upgrade') {
        title.textContent = build.banked ? 'Choose an upgrade' : 'Your upgrades';
        body.replaceChildren(...draftPanel(data, pick));
        if (pending) for (const card of body.querySelectorAll('.hunter-card')) card.disabled = true;
      } else if (tab === 'recover') {
        title.textContent = 'Restore health';
        body.replaceChildren(...recoveryPanel(data, () => { close(); recover(); }));
      } else {
        title.textContent = 'Choose a destination';
        body.replaceChildren(...travelPanel(data, selected, choose, confirm));
      }
    }
    if (tab === 'travel') {
      const wall = body.querySelector('.hunter-map-wall');
      wall.style.width = `${Math.max(0, Math.min(100, 100 * state.hazardX / map.width))}%`;
      if (player.railCd) body.querySelector('.hunter-travel-info').textContent = `Travel ready in ${(player.railCd / rate).toFixed(1)}s`;
    }
  }
  byId('hunter-close').addEventListener('click', close);
  dialog.addEventListener('cancel', clearInput);
  for (const item of tabs) {
    item.addEventListener('click', () => {
      tab = item.dataset.stationTab;
      selected = null;
      render(true);
    });
  }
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
      tab = data.player.build.banked ? 'upgrade' : 'travel';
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
