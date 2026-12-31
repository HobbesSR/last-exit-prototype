// Actor-bound feedback uses the presented tick, including replay and pause.
// An attack can kick and settle. A field cuts out as soon as it stops hitting.
import { lineClear } from '/shared/sight.ts';
import { HUNTER_FX as fx } from './effect-recipes.js';
import { silhouetteWidth } from './silhouette-pen.js';
import { extent, point, tongue } from './attack-field.js';
import { drawPlume } from './flame-field.js';
import { drawColdFront, drawIceShell, drawSpike, drawSpray } from './frost-field.js';

const turn = Math.PI * 2;
const unit = n => Math.min(1, Math.max(0, n));
const attackAge = (h, tick) => h.attackAt ? tick - h.attackAt : Infinity;

export function hunterPose(actor, player, rot, swing, tick, alpha, rules) {
  const h = player.hunter, age = attackAge(h, tick), pose = fx.pose;
  const fists = player.kit === 'brawler';
  const reach = Math.sin(unit((age + 1) / (pose.jab + 1)) * Math.PI);
  const draw = h.chargeAt ? unit((tick - h.chargeAt) / rules.gladiators.punch.chargeTicks) : 0;
  const firing = h.firing;
  const kick = firing ? pose.streamKick + Math.sin(tick * pose.streamRate) * pose.streamPulse : unit(1 - age / pose.kick) ** 2;
  const stride = swing * (fists ? pose.fistSwing : pose.gunSwing);
  const cos = Math.cos(rot), sin = Math.sin(rot);
  const punchSide = h.leftHand ? -1 : 1;
  for (const { side, forearm, sleeve } of actor.arms) {
    // Wind up the next fist while the last punch is coming back. Scissor
    // step uses both hands and the three lunges stay extended to contact.
    const lead = fists && (side === punchSide || h.attackKind === 4);
    const raised = lead ? Math.max(reach, Number(tick < h.lungeUntil)) : 0;
    const windup = fists && side !== punchSide ? draw : 0;
    const retract = fists ? pose.tuck * windup : side === 1 ? kick * pose.knock : 0;
    const x = pose.shoulderX + pose.punchTravel * raised - retract;
    const y = side * (pose.shoulderY - pose.shoulderIn * raised);
    const upper = rot + side * (pose.upperRest + side * stride + pose.upperFlex * (windup - raised)) * Math.PI / 180;
    const elbow = rot - side * (pose.elbowRest + pose.elbowDraw * windup - pose.elbowReach * raised) * Math.PI / 180;
    const sx = cos * x - sin * y, sy = sin * x + cos * y;
    sleeve.setPosition(sx, sy).setRotation(upper).setFlipY(side > 0).setAlpha(alpha);
    forearm.setPosition(sx + pose.upperLength * Math.cos(upper), sy + pose.upperLength * Math.sin(upper))
      .setRotation(elbow).setFlipY(side > 0).setAlpha(alpha);
  }
  if (actor.weapon) {
    const x = pose.gripX - kick * (player.kit === 'hook' ? pose.breachKnock : pose.knock);
    actor.weapon.setPosition(x * cos - pose.gripY * sin, x * sin + pose.gripY * cos)
      .setRotation(rot - kick * pose.kickTilt).setAlpha(alpha);
  }
}

// A moving, scalloped ring leaves the inside legible when the hunter
// catches a contestant. Blocked sectors have no bright leading edge.
function fireRing(g, map, at, radius, tick, pen, fine, fade = 1) {
  const f = fx.fire, count = fine ? f.ringSpokes : f.ringSpokes / 2;
  const field = [], band = [], rim = [];
  for (let i = 0; i <= count; ++i) {
    const angle = turn * (i % count) / count + tick * f.rotation;
    const d = extent(map, at, angle, radius);
    const flicker = Math.sin(i * 2.4 + tick * .95);
    field.push(point(at, angle, d));
    band.push(point(at, angle, d * (i % 2 ? f.innerPeak : f.innerTrough + f.innerSwing * flicker)));
    rim.push(d === radius);
  }
  g.fillStyle(fx.orange, f.field * fade).fillPoints(field, true);
  g.fillStyle(fx.orange, f.band * fade).fillPoints([...field, ...band.reverse()], true);
  for (let i = 0; i < count; i++) {
    if (!rim[i] || !rim[i + 1]) continue;
    const a = field[i], b = field[i + 1];
    g.lineStyle(f.rim + 2 * pen, fx.ink, .7 * fade).lineBetween(a.x, a.y, b.x, b.y);
    g.lineStyle(f.rim, fx.gold, f.flare * fade).lineBetween(a.x, a.y, b.x, b.y);
  }
}

function exhaust(g, at, angle, tick, fine) {
  const jet = fx.jet;
  for (const side of [-1, 1]) {
    const root = point(point(at, angle, jet.root), angle + Math.PI / 2, side * jet.gap);
    const length = jet.length + jet.flare * Math.sin(2 * tick + side);
    tongue(g, root, angle + Math.PI, length, jet.width, fx.gold, jet.opacity);
    if (fine) tongue(g, root, angle + Math.PI, jet.core, jet.coreWidth, fx.cream, 1);
  }
}

// An instant shot leaves a short wake from the barrel. Cap it independently
// of targets so a hidden contact can't shorten the visible streak.
function volley(g, map, at, h, age, pen, breach) {
  const v = fx.volley;
  const start = point(point(at, h.attackAim, v.muzzle), h.attackAim + Math.PI / 2, v.offset);
  if (!lineClear(map, at, start)) return;
  const shatter = !breach && h.attackKind === 2;
  const fade = unit(1 - age / v.ticks);
  const spread = breach ? h.spread : v.shardSpread;
  const count = breach ? v.pelletPairs : shatter ? v.shardPairs : 0;
  const width = breach ? v.pellet : shatter ? v.shatter : v.rivet;
  const color = breach ? fx.cream : shatter ? fx.snow : fx.ice;
  const reach = Math.min(h.reach - v.muzzle, v.blast * (1 - .26 * fade));
  for (let i = -count; i <= count; i++) {
    const angle = h.attackAim + spread * i;
    const length = extent(map, start, angle, reach);
    if (length < width * 2) continue;
    const tip = Math.min(length, width * v.point);
    const end = point(start, angle, length - tip);
    const from = point(start, angle, Math.max(0, length - tip - v.wake * fade));
    g.lineStyle(width + pen, fx.ink, v.edge * fade).lineBetween(from.x, from.y, end.x, end.y);
    g.lineStyle(width, color, fade).lineBetween(from.x, from.y, end.x, end.y);
    tongue(g, end, angle, tip, width * v.taper, color, fade);
  }
  if (breach) tongue(g, start, h.attackAim, v.flash * fade, v.flare, fx.gold, v.flashOpacity);
}

function brawler(g, at, h, angle, tick, age, rules, profile, pen) {
  const p = fx.punch;
  if (h.chargeAt) {
    const windup = unit((tick - h.chargeAt) / rules.gladiators.punch.chargeTicks);
    const start = angle - p.windup;
    g.lineStyle(p.width, fx.piston).beginPath().arc(at.x, at.y, p.radius, start, start + 2 * p.windup * windup).strokePath();
  }
  if (age < p.ticks) {
    const d = h.reach * (p.arcStart + (1 - p.arcStart) * unit((age + 1) / (p.ticks - 1)));
    const arc = Math.acos(profile.arcCos), fade = 1 - age / p.ticks;
    const width = h.attackKind > 1 ? p.heavy : p.width;
    const start = h.attackAim - arc, end = h.attackAim + arc;
    g.lineStyle(width + 2 * pen, fx.ink, p.edge * fade).beginPath().arc(at.x, at.y, d, start, end).strokePath();
    g.lineStyle(width, fx.piston, fade).beginPath().arc(at.x, at.y, d, start, end).strokePath();
    if (h.attackKind === 4) g.lineStyle(p.width, fx.cream, fade).beginPath().arc(at.x, at.y, d * p.secondArc, start, end).strokePath();
  }
  if (h.boostUntil > tick || h.lungeUntil > tick) {
    for (const side of [-1, 1]) {
      tongue(g, point(at, h.boostAim + Math.PI / 2, side * p.offset), h.boostAim + Math.PI, p.trail, p.root, fx.piston, p.trailOpacity);
    }
  }
  for (let i = 0; i < h.lunges; ++i) {
    const a = angle + Math.PI + (i - 1) * p.gap;
    tongue(g, point(at, a, p.pip), a + Math.PI, p.size, p.root, fx.cream, p.pipOpacity);
  }
}

/** Only called for a visible caster. The layer also carries the viewer's sight mask. */
export function drawHunterAttack(g, view, at, player, angle, tick, rules) {
  const { fields } = view, { map } = fields;
  const { kit, hunter: h } = player;
  const active = h.ultimateUntil > tick, boosting = h.boostUntil > tick;
  const age = attackAge(h, tick);
  if (!(active || boosting || h.firing || h.chargeAt || age < fx.pose.jab || h.lungeUntil > tick)) return;
  const profile = rules.kits[kit].profile;
  if (!view.nearView(at.x, at.y, Math.max(h.reach, profile.range)) && !(kit === 'frost' && active)) return;
  const fine = !view.medLod, pen = silhouetteWidth(view.zoom), v = fx.volley;
  g.setVisible(true);
  if (kit === 'pyromaniac') {
    if (active || h.halo > 0) fireRing(g, map, at, active ? h.reach : h.halo, tick, pen, fine);
    else if (h.attackKind === 3 && age < fx.fire.ventTicks) {
      fireRing(g, map, at, h.reach, tick, pen, fine, 1 - age / fx.fire.ventTicks);
    }
    if (h.firing && !active) {
      drawPlume(g, fields.stream(at, angle, profile, fx.pose.nozzle, fx.pose.gripY), tick, fine);
    }
    if (boosting || active) exhaust(g, at, angle, tick, fine);
  } else if (kit === 'frost') {
    const ice = rules.gladiators.ice;
    if (active) drawColdFront(g, fields, h, tick, ice, pen, fine);
    if (!ice.freeze && age < v.ticks) volley(g, map, at, h, age, pen, false);
    if (ice.freeze && h.firing) {
      drawSpray(g, fields.stream(at, angle, profile, fx.pose.nozzle, fx.pose.gripY), tick, fine);
    }
    if (ice.freeze && h.attackKind === 2 && age < profile.skillTicks) {
      drawSpike(g, map, at, h, age, profile.skillTicks, pen);
    }
  } else if (kit === 'hook') {
    if (age < v.ticks) volley(g, map, at, h, age, pen, true);
    if (active) {
      for (const side of [-1, 1]) {
        const a = angle + side * Math.PI / 2 + tick * v.spin;
        g.lineStyle(v.width, fx.gold).beginPath().arc(at.x, at.y, v.winch, a - v.arc, a + v.arc).strokePath();
      }
    }
  } else if (kit === 'brawler') {
    brawler(g, at, h, angle, tick, age, rules, profile, pen);
  }
}

export function drawContactMarks(g, overlay, player, tick, viewer, rules) {
  const f = fx.frost, s = fx.slam;
  if (player.frost === 3 && rules?.gladiators?.ice.freeze) drawIceShell(overlay, tick);
  const marks = viewer?.kit === 'frost' && viewer.build
    ? viewer.build.frosted?.find(mark => mark.playerIdx === player.playerIdx)?.marks
    : player.frost;
  for (let i = 0; i < (marks ?? 0); ++i) {
    const x = f.x, y = (i - 1) * f.step;
    tongue(g, { x: x + f.size * .7, y }, Math.PI, f.size * 2, f.size, fx.ink, 1);
    tongue(g, { x: x + f.size * .4, y }, Math.PI, f.size * 2 * f.inner, f.size * f.inner, fx.ice, 1);
  }
  const age = tick - player.slamAt;
  if (age >= 0 && age < s.ticks) {
    const radius = (player.hunter ? s.hunter : s.contestant) + s.growth * age;
    for (let i = 0; i < s.count; ++i) {
      const angle = i * turn / s.count + s.angle;
      tongue(g, point({ x: 0, y: 0 }, angle, radius), angle, i % 2 ? s.short : s.wide, s.width, fx.cream, 1 - age / s.ticks);
    }
  }
}

export function drawRoute(g, eye, journey, zoom) {
  const angle = Math.atan2(journey.toY - journey.y, journey.toX - journey.x);
  const { width, colour, count, step, dash, chevron, gap, opacity } = fx.route;
  g.setVisible(true).save().translateCanvas(eye.x, eye.y).rotateCanvas(angle);
  for (const [stroke, fill] of [[width + 2 * silhouetteWidth(zoom), fx.ink], [width, colour]]) {
    g.lineStyle(stroke, fill, opacity);
    for (let i = 1; i <= count; ++i) {
      const d = step * i;
      g.lineBetween(d - dash, 0, d + dash, 0);
      g.lineBetween(-d - dash, 0, -d + dash, 0);
    }
    for (const d of [-gap / 2, gap / 2]) {
      g.lineBetween(d - chevron / 2, -chevron, d + chevron / 2, 0);
      g.lineBetween(d - chevron / 2, chevron, d + chevron / 2, 0);
    }
  }
  g.restore();
}
