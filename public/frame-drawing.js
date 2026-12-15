import { PICKUP_REACH } from '/shared/simulation/rules.ts';
import { throwableTuning } from '/shared/simulation/item-catalogue.ts';
import { canonicalAmmoFamily, canonicalWeaponType, ORDINARY_SLOT_COUNT, TOOL_LAYOUT_SLOT_COUNT, TOOL_SLOT } from '/shared/equipment.ts';
import { FOG_CONCEALED } from '/shared/sight-core.ts';
import { gateShape } from '/shared/gate-index.ts';
import { count } from '/shared/profiler.ts';
import { pointIsLit, seesActor, roofRevealed, canopyRevealed, stepRoofAlpha, openingDistance, createShapeVisibility, CANOPY_REVEAL_RADIUS, LOD_LOW_ZOOM, LOD_MEDIUM_ZOOM } from '/shared/view.ts';
import { outline } from '/shared/shape.ts';
import { bodyRadius, bodyShape } from '/shared/physics/presentation-geometry.ts';
import { sampleSpatialLight, resolvePropAppearance, PICKUP_KIND_COLOURS } from './appearance.js';
import { eventLightAt, liftByEventLight } from './event-light.js';
import { weaponTier } from './weapon-tiers.js';
import { cachedPenWidth, minimumSpan, silhouetteWidth } from './silhouette-pen.js';
import { ART_BINDINGS, containerBinding, gateBinding, pickupBinding } from './art-catalog.js';
import { drawEffect, effectRemaining } from './effect-drawer.js';
import { EFFECTS, SHOTS, ROPE, HOOK, HEARD_RING, HEARD_ARROW, SENSOR, WEB, FLAME, WARNING } from './effect-recipes.js';

// The per-frame layers, drawn by the arena scene's `update` in the order listed there. Each is
// handed its graphics target, its slice of the frame and the frame's view; none keeps state.

const TIERED_TILE = 0x192a37;

/**
 * What every layer asks of the frame: where the camera is, how detailed to draw, and the two culling
 * rules. One instance lives on the scene. The camera and fog results are refreshed each frame, and
 * `nearView` and `lit` can be handed on as plain functions.
 */
export class FrameView {
  constructor() {
    this.sight = null; this.fogFlags = new Map(); this.fogged = false; this.now = 0; this.alpha = 0;
    this.cx = 0; this.cy = 0; this.zoom = 1; this.halfWidth = 0; this.halfHeight = 0; this.lowLod = false; this.medLod = false;
    /** Whether a point lies within the camera's view plus a margin. */
    this.nearView = (x, y, margin = 400) => Math.abs(x - this.cx) < this.halfWidth + margin && Math.abs(y - this.cy) < this.halfHeight + margin;
    const flagAt = (x, y) => {
      const flags = this.fogFlags.get(`${x},${y}`);
      if (flags === undefined) count('fog.miss');
      return flags;
    };
    this.concealed = (x, y) => ((flagAt(x, y) ?? FOG_CONCEALED) & FOG_CONCEALED) !== 0;
    this.lit = (x, y) => !this.fogged || pointIsLit(this.sight, flagAt, x, y);
  }
  setSight(sight, points = [], flags = []) {
    this.sight = sight;
    this.fogFlags.clear();
    for (let i = 0; i < points.length; i++) {
      const { x, y } = points[i];
      this.fogFlags.set(`${x},${y}`, flags[i]);
    }
  }
  /** Take the camera's centre and zoom for this frame. */
  setCamera({ x, y, zoom }, width, height) {
    this.cx = x; this.cy = y; this.zoom = zoom;
    this.halfWidth = width / zoom / 2; this.halfHeight = height / zoom / 2;
    // Level of detail thresholds for distant / spectator views:
    // zoom < LOD_LOW_ZOOM: simplified rects / outlines, skip sub-pixel inner details and rounded arc tessellations.
    // zoom < LOD_MEDIUM_ZOOM: simplified item geometry without sinusoids or drop shadows.
    // zoom >= LOD_MEDIUM_ZOOM: full detail with floating animations, drop shadows and glyphs.
    this.lowLod = zoom < LOD_LOW_ZOOM; this.medLod = zoom < LOD_MEDIUM_ZOOM;
  }
}

/**
 * Step every roof's fade. A roof is either revealed (inside its group, or at one of its openings) or
 * covered, and fades between the two at a constant rate. This is cosmetic: concealment is still
 * decided by the core. Every roof on the map steps, near the view or not, so this grows with
 * map size.
 */
export function fadeRoofs(map, { roofs, roofMembers, coveredBuildingIds }, eye, inside, openings, fadeMs, view) {
  const insideMembers = inside ? (roofMembers.get(inside.id) || [inside]) : [];
  const insideGroupIds = new Set(insideMembers.map(m => 'groupId' in m ? m.groupId : m.id));
  const insideIds = new Set(insideMembers.map(m => m.id));
  if (map.roofs?.length) {
    for (const roof of map.roofs) {
      const roofObj = roofs.get(roof.id);
      if (!roofObj) continue;
      const isInside = insideGroupIds.has(roof.groupId) || insideIds.has(roof.id);
      const members = roofMembers.get(roof.id) || [roof];
      const revealed = !view.fogged || !!eye && roofRevealed(isInside, openingDistance(map, members, eye, openings));
      roofObj.alpha = stepRoofAlpha(roofObj.alpha, revealed, fadeMs);
      roofObj.visible = roofObj.alpha > 0 && view.nearView(roof.bounds.x + roof.bounds.w / 2, roof.bounds.y + roof.bounds.h / 2);
    }
  }
  for (const building of map.buildings || []) {
    if (coveredBuildingIds.has(building.id)) continue;
    const roof = roofs.get(building.id);
    if (!roof) continue;
    const isInside = insideIds.has(building.id);
    const members = roofMembers.get(building.id) || [building];
    const revealed = !view.fogged || !!eye && roofRevealed(isInside, openingDistance(map, members, eye, openings));
    roof.alpha = stepRoofAlpha(roof.alpha, revealed, fadeMs);
    roof.visible = roof.alpha > 0 && view.nearView(building.x + building.w / 2, building.y + building.h / 2);
  }
}

/**
 * Step the shared canopy layer's fade and eye-centred reveal cutout. Unfogged views reveal every
 * canopy; fogged views keep the shared `'canopy'` group opaque and open an eye-centred cutout when
 * the eye is under or near any tree's crown.
 */
export function fadeCanopies(canopies, canopyGroup, canopyReveal, revealBlend, eye, fadeMs, view) {
  if (!canopyGroup) return 0;
  canopyGroup.alpha = stepRoofAlpha(canopyGroup.alpha, !view.fogged, fadeMs);
  canopyGroup.visible = canopyGroup.alpha > 0;
  const nearTree = view.fogged && !!eye && (canopies || []).some(t => canopyRevealed(t, eye));
  const nextBlend = 1 - stepRoofAlpha(1 - revealBlend, nearTree, fadeMs);
  canopyReveal.clear();
  if (canopyGroup.visible && nextBlend > 0 && eye) {
    canopyReveal.fillStyle(0xffffff).fillCircle(eye.x, eye.y, CANOPY_REVEAL_RADIUS * nextBlend);
  }
  return nextBlend;
}

/**
 * The physics bodies this view may show, by id. Physics projections contain authorized endpoints, but
 * current sight can still withhold an actor (cloak, roof, status). Tethers must use the same actor
 * rule as the sprite they join.
 */
export function visibleBodies(state, playersById, viewer, view) {
  const propVisible = createShapeVisibility(view.sight, view.concealed, view.lit);
  return new Map((state.bodies || []).filter(body => {
    if (body.kind !== 'actor') return !view.fogged || propVisible(bodyShape(body));
    const player = playersById.get(body.owner?.kind === 'actor' ? body.owner.playerIdx : body.actorId);
    if (!player || player.status !== 'active') return false;
    const atBody = { ...player, x: body.x, y: body.y };
    return !view.fogged || player.id === viewer?.id || seesActor(view.lit, viewer, atBody);
  }).map(body => [body.id, body]));
}

/** How near a contestant's centre must be to a container's to open it: the core's `CONTAINER_REACH` (#1468). */
export const CONTAINER_REACH = 60;

/**
 * The unopened loot container a contestant could open, among the cases this view decided to show (`visibleBodies`),
 * so the HUD never hints at a case the arena hides behind a wall or roof. A hint only: the core decides (#1468).
 */
export function openableCase(cases, me) {
  return cases.find(b => b.owner?.kind === 'container' && !b.owner.opened && Math.hypot(b.x - me.x, b.y - me.y) < CONTAINER_REACH);
}

/**
 * The E hint for a visible nearby item that only E takes: `'TAKE firearm'`, `'SWAP firearm'`, `'TAKE tool'` or
 * `'SWAP tool'`, else null. `manual` says which kinds the content makes manual (#1607, #1741). Like the simulation's
 * interaction, the hint names the nearest eligible pickup of either kind. A tool swap replaces the held tool whatever
 * is selected; a tool of the held kind and tier only tops up a throwable stack with room. The simulation resolves
 * reach, obstruction and lockout.
 */
export function pickupHint(items, itemBodies, me, view, manual) {
  if (!manual?.weapon && !manual?.tool || me?.role !== 'contestant' || me.status !== 'active' || !me.inventory) return null;
  const toolLayout = me.inventory.length === TOOL_LAYOUT_SLOT_COUNT;
  const ordinary = toolLayout ? me.inventory.slice(0, ORDINARY_SLOT_COUNT) : me.inventory;
  const full = ordinary.every(Boolean);
  const held = toolLayout ? me.inventory[TOOL_SLOT] : null;
  const hint = item => {
    if (item.kind === 'weapon' && manual.weapon) {
      if (!full) return 'TAKE firearm';
      const selected = ordinary[me.selectedSlot];
      return selected && selected.kind !== 'tool' ? 'SWAP firearm' : null;
    }
    if (item.kind !== 'tool' || !manual.tool || !toolLayout) return null;
    if (!held) return 'TAKE tool';
    if (held.tool !== item.tool || (held.quality ?? 1) !== (item.quality ?? 1)) return 'SWAP tool';
    const capacity = throwableTuning(item.tool)?.stackCapacity;
    return capacity !== undefined && (held.count ?? 0) < capacity ? 'TAKE tool' : null;
  };
  let nearest = null, nearestDistance = PICKUP_REACH;
  for (const item of items) {
    const label = hint(item);
    if (!label) continue;
    const position = itemBodies.get(item.id) ?? item;
    const distance = Math.hypot(position.x - me.x, position.y - me.y);
    if (distance < nearestDistance && view.nearView(position.x, position.y, 30) && view.lit(position.x, position.y)) {
      nearest = label;
      nearestDistance = distance;
    }
  }
  return nearest;
}

export function drawTethers(g, tethers, bodies, { fogged, lit, nearView }) {
  for (const tether of tethers) {
    const a = bodies.get(tether.a), b = bodies.get(tether.b);
    if (!a || !b || !nearView((a.x + b.x) / 2, (a.y + b.y) / 2, Math.hypot(a.x - b.x, a.y - b.y) / 2)) continue;
    // Seeing a prop's edge does not expose its hidden center anchor. Omit that tether rather
    // than drawing a line into shadow; actor anchors retain their cloak/reveal policy above.
    if (fogged && (a.kind === 'prop' && !lit(a.x, a.y) || b.kind === 'prop' && !lit(b.x, b.y))) continue;
    drawEffect(g, ROPE, b, { source: a });
  }
}

export function drawHookFlight(g, caster, flight) {
  drawEffect(g, HOOK, flight, { source: caster });
}

export function drawHookFlights(g, flights, bodies, { fogged, lit, nearView }) {
  for (const flight of flights) {
    const caster = bodies.get(flight.a);
    if (!caster || fogged && !lit(flight.x, flight.y) ||
      !nearView((caster.x + flight.x) / 2, (caster.y + flight.y) / 2,
        Math.hypot(caster.x - flight.x, caster.y - flight.y) / 2)) continue;
    drawHookFlight(g, caster, flight);
  }
}

/** Loose props, lit by the map's light fields and any event light; props carrying an item are drawn as items. */
export function drawProps(g, propImages, bodies, items, fields, artOpts, eventLights, view, shadow) {
  const { nearView } = view, lod = frameLod(view);
  const drawnItems = new Set(items.map(item => item.id));
  const zoom = view.zoom ?? 1;
  propImages.begin();
  for (const body of bodies.values()) {
    if (body.kind !== 'prop' || body.owner?.kind === 'container' || (body.owner?.kind === 'item' && drawnItems.has(body.owner.itemId)) || (body.itemId != null && drawnItems.has(body.itemId))) continue;
    const shape = body.shape;
    if (!nearView(body.x, body.y, bodyRadius(shape))) continue;
    const propLight = sampleSpatialLight(fields, body.x, body.y, artOpts);
    const isBarrel = body.owner?.kind === 'prop' && body.owner.profile === 'explosive-barrel';
    const fuse = isBarrel ? body.owner.fuse : undefined;
    const baseFill = isBarrel ? (fuse != null && (fuse & 2) ? 0xffd95c : 0xc94230) : 0x8fa9a0;
    const baseStroke = isBarrel ? (fuse != null ? 0xffe896 : 0xff9a5c) : 0xdce8d7;
    const { fill: propFill, stroke: propStroke } = resolvePropAppearance(baseFill, baseStroke, propLight, artOpts);
    const propLift = eventLights.length ? eventLightAt(eventLights, body.x, body.y) : [0, 0, 0];
    const fill = liftByEventLight(propFill, propLift), stroke = liftByEventLight(propStroke, propLift);
    if (shape.kind === 'circle' || shape.kind === 'box') {
      const w = shape.kind === 'circle' ? shape.radius * 2 : shape.hx * 2;
      const h = shape.kind === 'circle' ? shape.radius * 2 : shape.hy * 2;
      const prefix = shape.kind === 'circle' ? 'prop.circle' : 'prop.box';
      propImages.draw(ART_BINDINGS[prefix], w, h, body.x, body.y, body.angle ?? 0, {}, shadow, { lod, tint: fill, alpha: 0.9 });
      const rimWidth = lod === 'low' ? undefined : cachedPenWidth(zoom, Math.min(w, h));
      propImages.draw(ART_BINDINGS[`${prefix}.rim`], w, h, body.x, body.y, body.angle ?? 0, { rimWidth }, shadow, { lod, tint: stroke, alpha: 0.95 });
      if (fuse != null && shape.kind === 'circle') {
        const pulse = 1 + (fuse & 2 ? 0.35 : 0.15);
        g.lineStyle(2, 0xff873e, 0.85);
        g.strokeCircle(body.x, body.y, shape.radius * pulse);
      }
    } else {
      const width = lod === 'low' ? 2 : silhouetteWidth(zoom, minimumSpan(shape.vertices));
      g.fillStyle(fill, 0.9); g.lineStyle(width, stroke, 0.95);
      const points = outline(bodyShape(body));
      g.fillPoints(points, true); g.strokePoints(points, true);
    }
  }
  propImages.end();
}

const frameLod = ({ lowLod, medLod }) => lowLod ? 'low' : medLod ? 'med' : 'high';

/**
 * Loot containers (#1468): gun and starred cases and ammo canisters, at the body's live pose. Each is a Point picture
 * (#1698 pilot; 29.4.1 "SVG art") fitted to the body's box before it is rasterised: closed, a lid with latches and a
 * handle or star; opened, an empty tray with its lid dropped beside it. Only bodies the view may show reach here.
 * `shadow` is the palette's ground shadow: the picture tinted flat and scaled about the body's centre (#1695 A2, B2).
 */
export function drawContainers(images, bodies, view, shadow, ink) {
  const { nearView } = view, lod = frameLod(view), drawOpts = { lod };
  const context = { ink, variant: '' };
  images.begin();
  for (const body of bodies.values()) {
    const owner = body.owner;
    if (owner?.kind !== 'container' || body.shape.kind !== 'box') continue;
    const { hx, hy } = body.shape;
    if (!nearView(body.x, body.y, hx + hy)) continue;
    context.variant = owner.variant;
    images.draw(containerBinding(owner.variant, owner.opened), hx * 2, hy * 2, body.x, body.y, body.angle, context, shadow, drawOpts);
  }
  images.end();
}

/** Doors and gates: what the view remembers when fogged, the truth otherwise (#1699). */
export function drawGates(images, gates, view, shadow, ink) {
  const { nearView } = view, lod = frameLod(view), drawOpts = { lod };
  const context = { ink, stale: false };
  images.begin();
  for (const gate of gates) {
    if (!nearView(gate.x, gate.y, 60)) continue;
    const binding = gateBinding(gate), box = gateShape(gate);
    context.stale = gate.stale;
    if (gate.kind === 'door') {
      const vertical = box.h > box.w;
      images.draw(binding, vertical ? box.h : box.w, vertical ? box.w : box.h, gate.x, gate.y, vertical ? Math.PI / 2 : 0, context, shadow, drawOpts);
    } else {
      const pad = gate.open ? 4 : 0;
      images.draw(binding, box.w + pad, box.h + pad, gate.x, gate.y, 0, context, shadow, drawOpts);
    }
  }
  images.end();
}

/** A contrasting row keeps weapon tiers readable independently of their colour. */
function drawTierPips(graphics, tier, x, y) {
  const width = tier * 4 + 2;
  graphics.fillStyle(TIERED_TILE);
  graphics.fillRect(x - width / 2, y, width, 5);
  graphics.fillStyle(0xffffff);
  for (let pip = 0; pip < tier; pip++) {
    graphics.fillRect(x - width / 2 + 2 + pip * 4, y + 1, 2, 3);
  }
}

/** Loot, at its physics body when it has one, drawn on PointImages with E6 LOD and B6 backing badge. */
export function drawItems(foreground, pickupImages, items, itemBodies, view, shadow, ink) {
  const { nearView, lit } = view, lod = frameLod(view);
  const drawShadow = lod !== 'low' ? shadow : null;
  const drawOpts = lod !== 'low' ? { lod, under: ART_BINDINGS['pickup.badge'] } : { lod };
  const context = { ink, kind: '', tier: null };
  const bindingOpts = { weaponType: undefined, ammoFamily: undefined };
  pickupImages.begin();
  for (const item of items) {
    const itemBody = itemBodies.get(item.id);
    const ix = itemBody ? itemBody.x : item.x, iy = itemBody ? itemBody.y : item.y;
    if (!nearView(ix, iy, 30)) continue;
    if (!lit(ix, iy)) continue;
    const tier = weaponTier(item);
    context.kind = item.kind; context.tier = tier;
    bindingOpts.weaponType = item.kind === 'weapon' ? canonicalWeaponType(item.weaponType ?? '') : undefined;
    bindingOpts.ammoFamily = item.kind === 'ammo' ? canonicalAmmoFamily(item.family ?? '') : undefined;
    const binding = pickupBinding(item, bindingOpts);
    pickupImages.draw(binding, null, null, ix, iy, 0, context, drawShadow, drawOpts);
    if (lod !== 'high') continue;
    const cellPips = item.kind === 'cell' && Number.isInteger(item.capacity) && item.capacity >= 1 && item.capacity <= 3;
    if (item.kind === 'cell' && !cellPips && item.charge > 0) {
      foreground.fillStyle(PICKUP_KIND_COLOURS.cell);
      foreground.fillCircle(ix + 8, iy + 8, 2);
    }
    if (item.kind === 'tool' && Number.isInteger(item.count) && item.count > 1) {
      for (let i = 0; i < item.count; i++) {
        const x = ix + (i - (item.count - 1) / 2) * 5;
        foreground.fillStyle(PICKUP_KIND_COLOURS.tool);
        foreground.fillCircle(x, iy + 15, 1.8);
      }
    }
    if (cellPips) {
      for (let i = 0; i < item.capacity; i++) {
        const x = ix + (i - (item.capacity - 1) / 2) * 6;
        foreground.lineStyle(1, PICKUP_KIND_COLOURS.cell);
        if (i < item.charge) { foreground.fillStyle(PICKUP_KIND_COLOURS.cell); foreground.fillCircle(x, iy + 15, 2); }
        else foreground.strokeCircle(x, iy + 15, 2);
      }
    }
    if (tier) drawTierPips(foreground, tier.tier, ix, iy + 15);
  }
  pickupImages.end();
}

/** Sensors: their reach and a sweeping beam (effect layer, #1703), plus the node on the Point drawer (#1699). */
export function drawSensors(fixed, images, sensors, view, shadow, ink) {
  const { nearView, now } = view, lod = frameLod(view);
  images.begin();
  for (const sensor of sensors) {
    if (!nearView(sensor.x, sensor.y, 200)) continue;
    drawEffect(fixed, SENSOR, sensor, { now });
    images.draw(ART_BINDINGS['sensor.node'], null, null, sensor.x, sensor.y, 0, { ink }, shadow, { lod });
  }
  images.end();
}

/**
 * Spent exits: a dark wash over the pad, the arrow crossed out and a hatched plaque. `spent` is the scene's per-exit
 * answer for this view (what a fogged view has seen, the truth otherwise), shared with the minimap. The pad is static.
 */
export function drawExits(fixed, exits, spent, { nearView, lowLod }) {
  for (let i = 0; i < exits.length; i++) {
    const ex = exits[i];
    if (!spent[i] || !nearView(ex.x, ex.y, 60)) continue;
    fixed.fillStyle(0x0b1512, 0.72); fixed.fillRoundedRect(ex.x - 44, ex.y - 42, 88, 84, 12);
    fixed.lineStyle(4, 0x6b7f78); fixed.strokeRoundedRect(ex.x - 38, ex.y - 36, 76, 72, 8);
    if (lowLod) continue;
    fixed.lineStyle(5, 0xff8185); fixed.lineBetween(ex.x - 26, ex.y - 24, ex.x + 26, ex.y + 24); fixed.lineBetween(ex.x + 26, ex.y - 24, ex.x - 26, ex.y + 24);
    // The pad's label is static text; the mark is drawn as a plaque so no per-frame text object is needed.
    fixed.fillStyle(0x3a1618, 0.95); fixed.fillRoundedRect(ex.x - 28, ex.y + 44, 56, 16, 3);
    fixed.lineStyle(2, 0xff8185); fixed.strokeRoundedRect(ex.x - 28, ex.y + 44, 56, 16, 3);
    for (let k = -3; k <= 3; k++) fixed.lineBetween(ex.x + k * 7 - 2, ex.y + 48, ex.x + k * 7 + 2, ex.y + 56);
  }
}

/** Traps: mine, spider, turret and flame on the Point drawer (#1699); web rings and flame cones use Effect. */
export function drawTraps(webG, flameG, images, traps, view, shadow, ink) {
  const { nearView, lit, lowLod, now } = view, lod = frameLod(view);
  const blink = Math.floor(now / 400) % 2 !== 0;
  images.begin();
  for (const trap of traps) {
    if (trap.spent || !lit(trap.x, trap.y)) continue;
    const heading = trap.heading || 0;
    if (trap.kind === 'mine') {
      if (!nearView(trap.x, trap.y, 20)) continue;
      images.draw(ART_BINDINGS['trap.mine'], null, null, trap.x, trap.y, 0, { ink, blink }, shadow, { lod });
    } else if (trap.kind === 'spider') {
      // A roaming spider body can chase up to leash (360) from its home ring (240 radius).
      const ringInView = nearView(trap.homeX, trap.homeY, 240);
      const spiderInView = nearView(trap.x, trap.y, 30);
      if (!ringInView && !spiderInView) continue;
      if (ringInView) {
        drawEffect(webG, WEB, { x: trap.homeX, y: trap.homeY }, { radius: 240, lowLod });
      }
      if (spiderInView) {
        images.draw(ART_BINDINGS['trap.spider'], null, null, trap.x, trap.y, heading, { ink }, shadow, { lod });
      }
    } else {
      if (!nearView(trap.x, trap.y, 260)) continue;
      images.draw(ART_BINDINGS['trap.turret.base'], null, null, trap.x, trap.y, 0, { ink, trapKind: trap.kind }, shadow, { lod });
      if (lod !== 'low') images.draw(ART_BINDINGS['trap.turret.barrel'], null, null, trap.x, trap.y, heading, { ink }, shadow, { lod });
      if (trap.kind === 'flame' && (trap.warning || trap.firing)) {
        drawEffect(flameG, trap.firing ? FLAME : WARNING, trap, { angle: heading, radius: 240 });
      }
    }
  }
  images.end();
}

/** Projectiles advanced by the frame's interpolation fraction. */
export function projectShots(projectiles, alpha) {
  return projectiles.map(b => ({ id: b.id, x: b.x + b.dx * alpha, y: b.y + b.dy * alpha, dx: b.dx, dy: b.dy, ...(b.tool ? { tool: b.tool } : {}) }));
}

export function drawShots(g, shots, { lit }) {
  for (const b of shots) {
    if (!lit(b.x, b.y)) continue;
    drawEffect(g, SHOTS[b.tool] ?? SHOTS.tracer, b);
  }
}

export function drawEffects(g, effects, { lit, alpha }) {
  for (const e of effects) {
    if (!lit(e.x, e.y)) continue;
    drawEffect(g, EFFECTS[e.kind] ?? EFFECTS.fallback, e, { remaining: effectRemaining(e.life, alpha), radius: e.radius });
  }
}

/** The advancing hazard wall. The waiting area before a match (#236) has none. */
export function drawHazard(fixed, hazardX, map) {
  if (hazardX == null) return;
  fixed.fillStyle(0xd65065, 0.68); fixed.fillRect(-80, -80, Math.max(0, hazardX + 80), map.height + 160);
  fixed.lineStyle(4, 0xffaaa1); fixed.lineBetween(hazardX, -80, hazardX, map.height + 80);
}

/**
 * Heard gunfire (#684, 15): the player's own cues, an area rather than an actor, so drawn through walls
 * and fog. On screen a fading ring over the cell; off screen an arrow at the view's edge toward it.
 */
export function drawHeardCues(g, cues, tick, { cx, cy, zoom, halfWidth, halfHeight }) {
  for (const cue of cues) {
    const fade = Math.max(0, Math.min(1, (cue.until - tick) / Math.max(1, cue.until - cue.tick)));
    const dx = cue.x - cx, dy = cue.y - cy, edge = Math.max(Math.abs(dx) / (halfWidth - 40 / zoom), Math.abs(dy) / (halfHeight - 40 / zoom));
    if (edge <= 1) {
      drawEffect(g, HEARD_RING, cue, { remaining: fade, radius: 96, zoom });
      continue;
    }
    const tip = { x: cx + dx / edge, y: cy + dy / edge };
    drawEffect(g, HEARD_ARROW, tip, { remaining: fade, radius: 1 / zoom, angle: Math.atan2(dy, dx) + Math.PI });
  }
}
