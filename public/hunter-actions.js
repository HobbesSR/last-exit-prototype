import { kitGuide } from '/shared/gladiator-cards.ts';
import { coarsePointer, hudIcon } from './hud-controller.js';

const byId = id => document.getElementById(id);
const update = (element, text) => { if (element.textContent !== text) element.textContent = text; };

/** Learn the selected kit before spawning. Keep the open move through roster refreshes. */
export function renderHunterBrief(role, kit, rules, rate) {
  const panel = byId('lobby-kit-brief');
  const profile = rules?.gladiators && rules.kits[kit]?.profile;
  panel.hidden = role !== 'gladiator' || !profile;
  if (panel.hidden || panel.dataset.kit === kit && panel.dataset.content === rules.id) return;
  const guide = kitGuide(kit, rules.gladiators);
  panel.dataset.kit = kit;
  panel.dataset.content = rules.id;
  panel.replaceChildren();
  const entries = [
    ['weapon', 'Fire', profile.attackTicks],
    ['skill', 'Left Shift', rules.kits[kit].cooldown],
    ['ultimate', 'Q', profile.ultimateCooldown],
  ];
  for (const [move, key, ticks] of entries) {
    const row = document.createElement('details');
    const summary = document.createElement('summary');
    summary.innerHTML = hudIcon(kit + '-' + move);
    const label = document.createElement('strong');
    label.textContent = key + ' · ' + guide[move];
    const cadence = document.createElement('span');
    cadence.textContent = ticks / rate + 's';
    const tip = document.createElement('p');
    const duration = move === 'ultimate' ? `Active for ${profile.ultimateTicks / rate}s. ` : '';
    tip.textContent = duration + guide[move + 'Tip'];
    summary.append(label, cadence);
    row.append(summary, tip);
    panel.append(row);
  }
}

function face(kit, move, key, guide) {
  const row = document.createElement('div');
  row.className = 'hunter-action';
  row.tabIndex = 0;
  row.dataset.tip = guide[move + 'Tip'];
  row.setAttribute('aria-label', guide[move] + '. ' + guide[move + 'Tip']);
  row.innerHTML = hudIcon(kit + '-' + move);
  const name = document.createElement('span');
  name.textContent = guide[move];
  const binding = document.createElement('kbd');
  binding.textContent = key;
  row.append(binding, name, document.createElement('strong'));
  return row;
}

function meter(row, label, remaining = 0, total = 0, active = false) {
  update(row.querySelector('strong'), label);
  const progress = total > 0 ? 1 - remaining / total : 1;
  row.style.setProperty('--ready', Math.min(1, Math.max(0, progress)).toFixed(3));
  row.classList.toggle('cooling', remaining > 0);
  row.classList.toggle('engaged', active);
}

function touchIcon(button, icon) {
  if (button.dataset.kitIcon === icon) return;
  button.querySelector('svg').outerHTML = hudIcon(icon);
  button.dataset.kitIcon = icon;
}

/** Keep a stable tooltip target while the server advances the three independent clocks. */
export function renderHunterActions(player, tick, rate, playing, hooked, rules) {
  const panel = byId('hunter-actions'), skill = byId('skill'), ult = byId('ultimate');
  const active = player?.status === 'active' && !!player.build && !!player.hunter && !!rules?.gladiators && playing;
  panel.hidden = !active;
  ult.hidden = !active;
  if (!active) {
    if (skill.dataset.kitIcon && skill.dataset.kitIcon !== 'wind') touchIcon(skill, 'wind');
    return;
  }
  const { kit, build, hunter } = player;
  const guide = kitGuide(kit, rules.gladiators);
  if (panel.dataset.kit !== kit || panel.dataset.content !== rules.id) {
    const status = document.createElement('div');
    status.className = 'hunter-status';
    panel.replaceChildren(
      face(kit, 'weapon', 'FIRE', guide),
      face(kit, 'skill', 'L SHIFT', guide),
      face(kit, 'ultimate', 'Q', guide),
      status,
    );
    panel.dataset.kit = kit;
    panel.dataset.content = rules.id;
  }
  const [weapon, signature, ultimate, status] = panel.children;
  const time = ticks => ticks > 0 ? `${(ticks / rate).toFixed(1)}s` : 'Ready';
  const activeUlt = hunter.ultimateUntil > tick;
  const jet = kit === 'pyromaniac' && activeUlt;
  const locked = jet || hunter.lungeUntil > tick || player.stun > 0;
  const cooldown = player.cooldown ?? 0;
  const boosting = hunter.boostUntil > tick;
  const attackCd = player.attackCd ?? 0;
  const attackTotal = build.attackTotal;
  const tank = kit === 'frost' && rules.gladiators.ice.tank && Number.isFinite(build.coolant)
    ? rules.gladiators.ice.tank : null;
  let tankMeter = weapon.querySelector('.hunter-tank');
  if (tank && !tankMeter) {
    tankMeter = document.createElement('div');
    tankMeter.className = 'hunter-tank';
    weapon.append(tankMeter);
  }
  if (tankMeter) {
    tankMeter.hidden = !tank;
    if (tank) {
      const fraction = Math.max(0, Math.min(1, build.coolant / tank.capacity));
      update(tankMeter, `Tank ${Math.floor(100 * build.coolant / tank.capacity)}%`);
      tankMeter.style.setProperty('--tank', fraction.toFixed(3));
      tankMeter.classList.toggle('low', build.coolant < tank.spikeCost);
    }
  }
  if (jet) meter(weapon, 'Steer only', 0, 0, true);
  else if (kit === 'pyromaniac') {
    // Match the 75% vent threshold and show 100% only once the nozzle locks.
    const heat = Math.floor(build.heat);
    const lock = build.lockedUntil - tick;
    if (lock > 0) meter(weapon, `Locked ${time(lock)}`, lock, rules.gladiators.jet.lockTicks);
    else meter(weapon, `${heat}% heat`, heat, 100, hunter.firing);
  } else if (kit === 'frost' && hunter.firing) {
    meter(weapon, `Spray ${time(attackCd)}`, attackCd, attackTotal, true);
  } else if (tank && !attackCd && build.coolant < tank.sprayCost) {
    const wait = Math.ceil((tank.sprayCost - build.coolant) / tank.regenPerTick);
    meter(weapon, `Refill ${time(wait)}`, wait, Math.ceil(tank.sprayCost / tank.regenPerTick));
  } else if (kit === 'hook') {
    const reload = build.ammo ? 0 : build.reloadUntil - tick;
    const wait = Math.max(attackCd, reload);
    const label = build.triggerDown && !wait ? 'Release' : time(wait);
    meter(weapon, `${build.ammo}/2 · ${label}`, wait, attackTotal);
  } else if (kit === 'brawler' && hunter.chargeAt) {
    const charge = Math.min(1, (tick - hunter.chargeAt) / rules.gladiators.punch.chargeTicks + (build.primed ? .4 : 0));
    meter(weapon, `${Math.round(100 * charge)}% charge`, 1 - charge, 1, true);
  } else {
    const label = hunter.lungeUntil > tick ? 'Lunging' : build.primed && !attackCd ? '40% primed' : time(attackCd);
    meter(weapon, label, attackCd, attackTotal, hunter.lungeUntil > tick);
  }
  const quickStep = kit === 'brawler' && build.followUntil > tick;
  const lowTank = tank && build.coolant < tank.spikeCost;
  const skillStatus = hooked ? 'Release' : locked ? 'Locked' : quickStep ? 'Quick step' :
    boosting ? 'Active' : cooldown > 0 ? time(cooldown) : lowTank ? 'Low tank' : 'Ready';
  meter(signature, skillStatus, quickStep ? 0 : cooldown, build.skillTotal, hooked || boosting);
  signature.classList.toggle('low', lowTank && !cooldown && !locked);
  const remaining = hunter.ultimateUntil - tick;
  const ultStatus = hunter.lunges ? `${hunter.lunges}× · ${time(remaining)}` : activeUlt ? `Active ${time(remaining)}` : time(build.ultimateCd);
  meter(ultimate, ultStatus, build.ultimateCd, build.ultimateTotal, activeUlt);
  const bank = `${build.banked} draft${build.banked === 1 ? '' : 's'}`;
  const recovery = build.recoverUntil - tick;
  const prompt = coarsePointer?.matches ? 'Tap Station nearby' : 'E at a station';
  let hint = build.banked ? bank + ' · ' + prompt : prompt;
  if (recovery > 0) hint = `Recovering · ${time(recovery)} · Hold still`;
  else if (lowTank && !cooldown) hint = 'Pause fire to refill for Ice spike';
  if (jet) hint = 'Steer the fire ring into runners';
  else if (locked) hint = player.stun > 0 ? `Stunned · ${time(player.stun)}` : 'Lunging';
  update(status, hint);
  status.classList.toggle('banked', !locked && (build.banked > 0 || recovery > 0));

  touchIcon(skill, kit + '-skill');
  touchIcon(ult, kit + '-ultimate');
  update(skill.querySelector('span'), skillStatus);
  update(ult.querySelector('span'), activeUlt ? time(remaining) : build.ultimateCd ? time(build.ultimateCd) : 'Ultimate');
  skill.disabled = locked || (!hooked && !quickStep && (cooldown > 0 || lowTank));
  ult.disabled = locked || build.ultimateCd > 0;
  skill.dataset.tip = guide.skill + ' (Left Shift) · ' + guide.skillTip;
  ult.dataset.tip = guide.ultimate + ' (Q) · ' + guide.ultimateTip;
}
