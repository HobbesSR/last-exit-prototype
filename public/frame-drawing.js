import { TRUNK_LOOT_RADIUS, trunkSpill } from '/shared/map/trunk.ts';
import { canOccupy } from '/shared/movement.ts';
import { diskPenetration } from '/shared/shape-queries.ts';
import { mapExits } from '/shared/map/world.ts';
import { defaultContent, defaultReach } from '/shared/simulation/content.ts';
import { throwableTuning } from '/shared/simulation/item-catalogue.ts';
import { canonicalAmmoFamily, canonicalWeaponType, ORDINARY_SLOT_COUNT, TOOL_LAYOUT_SLOT_COUNT, TOOL_SLOT } from '/shared/equipment.ts';
import { FOG_CONCEALED } from '/shared/sight-core.ts';
import { gateShape } from '/shared/gate-index.ts';
import { count } from '/shared/profiler.ts';
import { pointIsLit, seesActor, createShapeVisibility, LOD_LOW_ZOOM, LOD_MEDIUM_ZOOM } from '/shared/view.ts';
import { outline, shapeOf } from '/shared/shape.ts';
import { bodyRadius, bodyShape } from '/shared/physics/presentation-geometry.ts';
import { PICKUP_KIND_COLOURS } from './appearance.js';
import { NEUTRAL_LIGHT, lightColor } from './map-light.js';
import { eventLightAt, liftByEventLight } from './event-light.js';
import { itemTier } from './weapon-tiers.js';
import { cachedPenWidth, minimumSpan, silhouetteWidth } from './silhouette-pen.js';
import { ART_BINDINGS, GROUND_WEAPON, TRANSIT_ART, containerBinding, gateBinding, pickupBinding } from './art-catalog.js';
import { drawEffect, effectRemaining } from './effect-drawer.js';
import { drawShapes } from './svg-art.js';
import { point } from './attack-field.js';
import { CAMERA_MARGIN, drawCameraMount } from './camera-mount.js';
import { drawFlameField } from './flame-field.js';
import { drawSilk, spiderPose } from './spider-web.js';
import { OPEN_HATCH } from './palette.js';
import { EFFECTS, SHOTS, ROPE, HOOK, HEARD_RING, HEARD_ARROW, TURRET, REMEMBERED_HARDWARE_ALPHA, WEB, FUSE_REACH, FUSE_BURN, SNARE_REACH } from './effect-recipes.js';

// The per-frame layers, drawn by the arena scene's `update` in the order listed there. Each is
// handed its graphics target, its slice of the frame and the frame's view; none keeps state.

const TIERED_TILE = 0x192a37;
const defaultTraps = defaultContent().traps;

/**
 * What every layer asks of the frame: where the camera is, how detailed to draw, and the two culling
 * rules. One instance lives on the scene. The camera and fog results are refreshed each frame, and
 * `nearView` and `lit` can be handed on as plain functions.
 */
export class FrameView {
  constructor() {
    this.sight = null; this.fogFlags = new Map(); this.fogged = false; this.tick = 0; this.alpha = 0;
    this.cx = 0; this.cy = 0; this.zoom = 1; this.halfWidth = 0; this.halfHeight = 0; this.lowLod = false; this.medLod = false;
    /** Whether a point lies within the camera's view plus a margin. */
    this.nearView = (x, y, margin = 400) => Math.abs(x - this.cx) < this.halfWidth + margin && Math.abs(y - this.cy) < this.halfHeight + margin;
    const flagAt = (x, y) => {
      const flags = this.fogFlags.get(`${x},${y}`);
      if (flags === undefined) count('fog.miss');
      return flags;
    };
    this.concealed = (x, y) => ((flagAt(x, y) ?? FOG_CONCEALED) & FOG_CONCEALED) !== 0;
    /** The map's light at a point (`mapLight`), set when the map is recorded. */
    this.light = () => NEUTRAL_LIGHT;
    /** The frame's event glows (`resolveEventLights`). */
    this.eventLights = [];
    /** A colour as it looks at a point: under the map's light, lifted by any glow. For what is drawn above the glow layer. */
    this.shine = (x, y, color = NEUTRAL_LIGHT) => {
      const lit = lightColor(color, this.light(x, y));
      return this.eventLights.length ? liftByEventLight(lit, eventLightAt(this.eventLights, x, y)) : lit;
    };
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

/**
 * How near `me`'s centre must be to a point to reach it for `reach`, as the core limits it (#1468, #1982). The client has only
 * the presentation descriptor, not the content (#1566), so these hints use the shipped default content's reaches and sizes;
 * a match whose content differs shows a hint the core may then refuse.
 */
const reachOf = (reach, me) => defaultReach(reach, me?.role === 'gladiator' ? 'gladiator' : 'contestant');

/**
 * The unopened loot container a contestant could open, among the cases this view decided to show (`visibleBodies`),
 * so the HUD never hints at a case the arena hides behind a wall or roof. A hint only: the core decides (#1468).
 */
export function openableCase(cases, me) {
  let nearest, reach = reachOf('container', me);
  for (const body of cases) {
    if (body.owner?.kind !== 'container' || body.owner.opened) continue;
    const distance = Math.hypot(body.x - me.x, body.y - me.y);
    if (distance >= reach) continue;
    nearest = body;
    reach = distance;
  }
  return nearest;
}

/**
 * The E hint for a visible nearby item that only E takes: `'TAKE firearm'`, `'SWAP firearm'`, `'TAKE tool'` or
 * `'SWAP tool'`, else null. `manual` says which kinds the content makes manual (#1607, #1741). Like the simulation's
 * interaction, the hint names the nearest eligible pickup of either kind. A tool swap replaces the held tool whatever
 * is selected; a tool of the held kind and tier only tops up a throwable stack with room. The simulation resolves
 * reach, obstruction and lockout.
 */
export function pickupHint(items, itemBodies, me, view, manual, details = false) {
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
  let nearest = null, nearestDistance = reachOf('pickup', me);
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
  return details && nearest ? { label: nearest, distance: nearestDistance } : nearest;
}

/** Static trunk anchors are supplied by the map with their container indices. */
export function staticUsePoints(containers = []) {
  return containers.flatMap((container, index) => container.kind === 'trunk' || container.normal
    ? [{ ...container, index: container.index ?? index }] : []);
}

// Use only bodies the arena draws. A hidden blocker must not give itself away via the HUD.
function blockedSpill(point, bodies, gates, view, map = null) {
  const { x, y } = trunkSpill(point);
  if (map && !canOccupy(map, x, y, TRUNK_LOOT_RADIUS, true)) return true;
  for (const body of bodies.values()) {
    if (body.owner?.kind !== 'prop') continue;
    if (Math.hypot(body.x - x, body.y - y) > bodyRadius(body.shape) + TRUNK_LOOT_RADIUS) continue;
    if (diskPenetration(x, y, TRUNK_LOOT_RADIUS, bodyShape(body))) return true;
  }
  return gates.some(gate => !gate.open && view.lit(gate.x, gate.y)
    && diskPenetration(x, y, TRUNK_LOOT_RADIUS, shapeOf(gateShape(gate))));
}

export function nearbyTrunk(points, me, view, opened = [], bodies = [], gates = [], map = null) {
  if (me.role !== 'contestant' || me.status !== 'active') return;
  let nearest, reach = reachOf('container', me);
  for (const p of points) {
    const dx = me.x - p.x, dy = me.y - p.y;
    const distance = Math.hypot(dx, dy);
    if (distance >= reach || dx * p.normal.x + dy * p.normal.y < 0 || opened.includes(p.index) || !view.lit(p.x, p.y)) continue;
    if (blockedSpill(p, bodies, gates, view, map)) continue;
    nearest = p;
    reach = distance;
  }
  return nearest;
}

/** Select the visible hint with the resolver's tier and distance order. */
export function interactionHints(bodies, points, items, itemBodies, me, view, map, state, manual) {
  if (me.role !== 'contestant' || me.status !== 'active') return {};
  const distance = p => Math.hypot(me.x - p.x, me.y - p.y);
  const cells = (me.inventory ?? []).filter(item => item?.kind === 'cell');
  if (cells.some(cell => cell.charge >= 1) && mapExits(map).some((exit, index) =>
    state.exitSlots?.[index] > 0 && distance(exit) < reachOf('extraction', me) && view.lit(exit.x, exit.y))) return {};
  if (cells.some(cell => cell.charge < (cell.capacity ?? 1)) && map.chargers?.some(charger =>
    distance(charger) < reachOf('charge', me) && view.lit(charger.x, charger.y))) return {};
  const candidates = [];
  const nearbyCase = openableCase(bodies.values(), me);
  if (nearbyCase) candidates.push({ kind: 'case', distance: distance(nearbyCase) });
  const gates = state.gates ?? map.gates ?? [];
  const trunk = nearbyTrunk(points, me, view, state.openedTrunks, bodies, gates, map);
  if (trunk) candidates.push({ kind: 'trunk', distance: distance(trunk) });
  const pickup = pickupHint(items, itemBodies, me, view, manual, true);
  if (pickup) candidates.push({ kind: 'pickup', ...pickup });
  if (!candidates.length) return {};
  for (const gate of gates) {
    if ((!gate.open && (!gate.locked || me.keys > 0) || gate.open && gate.kind === 'door')
      && distance(gate) < reachOf('gate', me) && view.lit(gate.x, gate.y))
      candidates.push({ kind: 'gate', distance: distance(gate) });
  }
  candidates.sort((a, b) => a.distance - b.distance);
  return candidates[0] ?? {};
}

/** Light the transit plate and two banks of lamps clear of an arriving hunter's feet. */
export function drawStationLights(g, stations, litStations, view) {
  if (!litStations?.length) return;
  const { light, lamp, bezel } = TRANSIT_ART;
  for (const { id, x, y } of stations) {
    if (!litStations.includes(id) || !view.nearView(x, y, 62) || !view.lit(x, y)) continue;
    if (!view.lowLod) {
      g.fillStyle(light, 0.13);
      g.fillRoundedRect(x - 53, y - 46, 106, 92, 23);
      g.fillRoundedRect(x - 47, y - 40, 94, 80, 17);
    }
    g.lineStyle(view.lowLod ? 8 : 5, light);
    g.strokeRoundedRect(x - 36, y - 29, 72, 58, 7);
    if (view.lowLod) continue;
    for (const side of [-1, 1]) {
      const cx = x + side * 37;
      g.fillStyle(bezel);
      g.fillRoundedRect(cx - 6, y - 22, 12, 44, 4);
      g.fillStyle(lamp);
      for (const offset of [-13, 0, 13]) g.fillRoundedRect(cx - 4, y + offset - 5, 8, 10, 2);
    }
  }
}

/**
 * Draw each boot the view knows is open: a full-size car's own open-boot art (`openBoots`, from `recordStatic`), the
 * same as a car that starts emptied, and a mark at the hatch of the small sedan. Drawn on the ground side of the shade, as the car is.
 */
export function drawOpenedTrunks(g, points, opened, view, openBoots = new Map()) {
  for (const point of points) {
    if (!opened.includes(point.index)) continue;
    const boot = openBoots.get(String(point.id));
    // The art reaches well past the rear face, so any of it near the view draws it.
    const seen = boot
      ? view.nearView(boot.bounds.x + boot.bounds.w / 2, boot.bounds.y + boot.bounds.h / 2, Math.max(boot.bounds.w, boot.bounds.h) / 2)
      : view.nearView(point.x, point.y, 20);
    if (!seen) continue;
    const light = view.light(point.x, point.y);
    if (boot) {
      drawShapes(g, boot.items, { color: role => lightColor(boot.color(role), light) }); continue;
    }
    const { x, y, normal } = point;
    const tx = -normal.y * OPEN_HATCH.halfWidth, ty = normal.x * OPEN_HATCH.halfWidth;
    for (const { offset, width, colour } of OPEN_HATCH.strokes) {
      const cx = x + normal.x * offset, cy = y + normal.y * offset;
      g.lineStyle(width, lightColor(colour, light), OPEN_HATCH.alpha);
      g.lineBetween(cx - tx, cy - ty, cx + tx, cy + ty);
    }
  }
}

export function drawTethers(g, tethers, bodies, { fogged, lit, nearView, zoom = 1 }) {
  if (!tethers.length) return;
  const options = { pen: silhouetteWidth(zoom), source: null };
  for (const tether of tethers) {
    const a = bodies.get(tether.a), b = bodies.get(tether.b);
    if (!a || !b || !nearView((a.x + b.x) / 2, (a.y + b.y) / 2, Math.hypot(a.x - b.x, a.y - b.y) / 2)) continue;
    // Seeing a prop's edge does not expose its hidden center anchor. Omit that tether rather
    // than drawing a line into shadow; actor anchors retain their cloak/reveal policy above.
    if (fogged && (a.kind === 'prop' && !lit(a.x, a.y) || b.kind === 'prop' && !lit(b.x, b.y))) continue;
    options.source = a;
    drawEffect(g, ROPE, b, options);
  }
}

export function drawHookFlight(g, caster, flight, options = {}) {
  options.source = caster;
  drawEffect(g, HOOK, flight, options);
}

export function drawHookFlights(g, flights, bodies, { fogged, lit, nearView, zoom = 1 }) {
  if (!flights.length) return;
  const pen = silhouetteWidth(zoom);
  // Maintain the unit-zoom tip/line ratio, including at the one-pixel floor.
  const options = { pen, radius: pen / ROPE[0].width, source: null };
  for (const flight of flights) {
    const caster = bodies.get(flight.a);
    if (!caster || fogged && !lit(flight.x, flight.y) ||
      !nearView((caster.x + flight.x) / 2, (caster.y + flight.y) / 2,
        Math.hypot(caster.x - flight.x, caster.y - flight.y) / 2)) continue;
    drawHookFlight(g, caster, flight, options);
  }
}

/** Loose props, lit by the map's light and any event light; props carrying an item are drawn as items. */
export function drawProps(g, propImages, bodies, items, view, shadow) {
  const { nearView } = view, lod = frameLod(view);
  const drawnItems = new Set(items.map(item => item.id));
  const zoom = view.zoom ?? 1;
  propImages.begin();
  for (const body of bodies.values()) {
    if (body.kind !== 'prop' || body.owner?.kind === 'container' || (body.owner?.kind === 'item' && drawnItems.has(body.owner.itemId)) || (body.itemId != null && drawnItems.has(body.itemId))) continue;
    const shape = body.shape;
    if (!nearView(body.x, body.y, bodyRadius(shape))) continue;
    const isBarrel = body.owner?.kind === 'prop' && body.owner.profile === 'explosive-barrel';
    const fuse = isBarrel ? body.owner.fuse : undefined;
    const baseFill = isBarrel ? (fuse != null && (fuse & 2) ? 0xffd95c : 0xc94230) : 0x94bcb6;
    const baseStroke = isBarrel ? (fuse != null ? 0xffe896 : 0xff9a5c) : 0x20383e;
    const fill = view.shine(body.x, body.y, baseFill), stroke = view.shine(body.x, body.y, baseStroke);
    if (shape.kind === 'circle' || shape.kind === 'box') {
      const w = shape.kind === 'circle' ? shape.radius * 2 : shape.hx * 2;
      const h = shape.kind === 'circle' ? shape.radius * 2 : shape.hy * 2;
      const prefix = shape.kind === 'circle' ? 'prop.circle' : 'prop.box';
      propImages.draw(ART_BINDINGS[prefix], w, h, body.x, body.y, body.angle ?? 0, {}, shadow, { lod, tint: fill });
      const rimWidth = lod === 'low' ? undefined : cachedPenWidth(zoom, Math.min(w, h));
      propImages.draw(ART_BINDINGS[`${prefix}.rim`], w, h, body.x, body.y, body.angle ?? 0, { rimWidth }, shadow, { lod, tint: stroke, alpha: 0.95 });
      if (fuse != null && shape.kind === 'circle') {
        const pulse = 1 + (fuse & 2 ? 0.35 : 0.15);
        g.lineStyle(2, 0xff873e, 0.85);
        g.strokeCircle(body.x, body.y, shape.radius * pulse);
        // Two fixed fans still identify a live fuse on the darker beat.
        const start = shape.radius * 1.4;
        const end = start + 8;
        g.lineStyle(silhouetteWidth(zoom), 0xffe896, 1);
        for (let side = -1; side <= 1; side += 2) {
          g.lineBetween(body.x + side * start, body.y, body.x + side * end, body.y);
          if (lod === 'high') {
            g.lineBetween(body.x + side * start, body.y - 5, body.x + side * end, body.y - 9);
            g.lineBetween(body.x + side * start, body.y + 5, body.x + side * end, body.y + 9);
          }
        }
      }
    } else {
      const width = lod === 'low' ? 2 : silhouetteWidth(zoom, minimumSpan(shape.vertices));
      g.fillStyle(fill, 1); g.lineStyle(width, stroke, 0.95);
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
  const { nearView } = view, lod = frameLod(view), drawOpts = { lod, tint: NEUTRAL_LIGHT };
  const context = { ink, variant: '', rimWidth: undefined };
  images.begin();
  for (const body of bodies.values()) {
    const owner = body.owner;
    if (owner?.kind !== 'container' || body.shape.kind !== 'box') continue;
    const { hx, hy } = body.shape;
    if (!nearView(body.x, body.y, hx + hy)) continue;
    context.variant = owner.variant;
    drawOpts.tint = view.shine(body.x, body.y);
    context.rimWidth = lod === 'low' ? undefined : cachedPenWidth(view.zoom ?? 1, Math.min(hx, hy) * 2);
    images.draw(containerBinding(owner.variant, owner.opened), hx * 2, hy * 2, body.x, body.y, body.angle, context, shadow, drawOpts);
  }
  images.end();
}

/** Doors and gates: what the view remembers when fogged, the truth otherwise (#1699). */
export function drawGates(images, gates, view, shadow, ink) {
  const { nearView } = view, lod = frameLod(view), drawOpts = { lod, tint: NEUTRAL_LIGHT };
  const context = { ink, stale: false, rimWidth: undefined };
  images.begin();
  for (const gate of gates) {
    if (!nearView(gate.x, gate.y, 60)) continue;
    const binding = gateBinding(gate), box = gateShape(gate);
    context.stale = gate.stale;
    drawOpts.tint = view.light(gate.x, gate.y);
    context.rimWidth = lod === 'low' ? undefined : cachedPenWidth(view.zoom ?? 1, Math.min(box.w, box.h));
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

/** Loot, at its physics body when it has one, drawn on PointImages with E6 LOD and badges for non-weapons. */
export function drawItems(foreground, pickupImages, items, itemBodies, view, shadow, ink) {
  const { nearView, lit } = view, lod = frameLod(view);
  const drawShadow = lod !== 'low' ? shadow : null;
  const weaponOpts = { lod };
  const drawOpts = lod !== 'low' ? { lod, under: ART_BINDINGS['pickup.badge'] } : { lod };
  const zoom = view.zoom ?? 1;
  const rimWidth = lod === 'low' ? undefined : cachedPenWidth(zoom, 24);
  const rowY = lod === 'high' ? Math.ceil(14.5 + rimWidth / 2 + 1 / zoom) : 0;
  const context = { ink, kind: '', tier: null, rimWidth };
  const bindingOpts = { weaponType: undefined, ammoFamily: undefined };
  pickupImages.begin();
  for (const item of items) {
    const itemBody = itemBodies.get(item.id);
    const ix = itemBody ? itemBody.x : item.x, iy = itemBody ? itemBody.y : item.y;
    if (!nearView(ix, iy, 30)) continue;
    if (!lit(ix, iy)) continue;
    const tier = itemTier(item);
    context.kind = item.kind; context.tier = tier;
    bindingOpts.weaponType = item.kind === 'weapon' ? canonicalWeaponType(item.weaponType ?? '') : undefined;
    bindingOpts.ammoFamily = item.kind === 'ammo' ? canonicalAmmoFamily(item.family ?? '') : undefined;
    const binding = pickupBinding(item, bindingOpts);
    const weapon = item.kind === 'weapon' && binding !== ART_BINDINGS['pickup.unknown'];
    const size = weapon && lod !== 'low' ? GROUND_WEAPON.size : null;
    const opts = weapon ? weaponOpts : drawOpts;
    opts.tint = view.shine(ix, iy);
    pickupImages.draw(binding, size, size, ix, iy, 0, context, drawShadow, opts);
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
        foreground.fillCircle(x, iy + rowY, 1.8);
      }
    }
    if (cellPips) {
      for (let i = 0; i < item.capacity; i++) {
        const x = ix + (i - (item.capacity - 1) / 2) * 6;
        foreground.lineStyle(1, PICKUP_KIND_COLOURS.cell);
        if (i < item.charge) { foreground.fillStyle(PICKUP_KIND_COLOURS.cell); foreground.fillCircle(x, iy + rowY, 2); }
        else foreground.strokeCircle(x, iy + rowY, 2);
      }
    }
    if (tier && tier.tier > 0) drawTierPips(foreground, tier.tier, ix, iy + (weapon ? GROUND_WEAPON.pipY : 15));
  }
  pickupImages.end();
}

/** The bracket and housing are fixtures. The beam belongs to the sighting effect. */
export function drawSensors(fixed, images, sensors, view, ink, { camera } = defaultTraps) {
  const { nearView, fields } = view, lod = frameLod(view);
  const mounts = camera && sensors.length ? fields.cameras(camera.range) : fields?.mounts;
  const rimWidth = lod === 'low' ? undefined : cachedPenWidth(view.zoom ?? 1, 22);
  images.begin();
  for (let i = 0; i < sensors.length; i++) {
    const sensor = sensors[i], mount = mounts?.[i];
    if (!nearView(sensor.x, sensor.y, CAMERA_MARGIN)) continue;
    const tint = view.light(sensor.x, sensor.y);
    if (mount && rimWidth) drawCameraMount(fixed, mount, tint, rimWidth, lod === 'high');
    images.draw(ART_BINDINGS['sensor.node'], null, null, sensor.x, sensor.y, mount?.heading ?? 0,
      { ink, rimWidth }, null, { lod, tint });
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

// Recompute from the two match deadlines, including for seeks and a reversed stroke.
function turretLift(trap, tick, duration) {
  if (!duration || !trap.deployedAt) return trap.aiming ? 1 : 0;
  const lowered = Math.max(0, trap.deployedAt - tick, trap.retractAt ? tick - trap.retractAt : 0);
  const t = Math.max(0, 1 - lowered / duration);
  return t * t * (3 - 2 * t);
}

/** Draw visible warnings first, then only the admitted active fields. */
export function drawTraps(webG, flameG, images, traps, view, shadow, ink, tuning = defaultTraps) {
  const { nearView, lit } = view, zoom = view.zoom ?? 1, lod = frameLod(view);
  // Measure the painted hulls, excluding legs and transparent rotation margins.
  const pen = span => lod === 'low' ? undefined : cachedPenWidth(zoom, span);
  let active;
  images.begin();
  for (const trap of traps) {
    if (trap.spent) continue;
    const remembered = trap.remembered === true;
    const tick = remembered ? trap.lastSeenTick : view.tick;
    const drawOpts = { lod, tint: view.shine(trap.x, trap.y), alpha: remembered ? REMEMBERED_HARDWARE_ALPHA : 1 };
    if (trap.web) {
      const pose = spiderPose(trap, tick);
      if (!remembered) drawSilk(webG, trap, pose, view, lod);
      const away = (trap.x - trap.homeX) ** 2 + (trap.y - trap.homeY) ** 2 > 20 ** 2;
      if ((trap.awake || away) && nearView(pose.x, pose.y, 30) && (remembered || lit(pose.x, pose.y))) {
        images.draw(ART_BINDINGS['trap.spider'], null, null, pose.x, pose.y, pose.heading,
          { ink, alert: trap.awake, rimWidth: pen(26) }, shadow, { ...drawOpts, tint: view.shine(pose.x, pose.y) });
      }
      continue;
    }
    if (!remembered && !lit(trap.x, trap.y)) continue;
    const heading = trap.heading || 0;
    if (trap.kind === 'mine') {
      const burning = trap.warning === true;
      if (!nearView(trap.x, trap.y, burning ? tuning.mine.blast + 3 : 20)) continue;
      if (burning && !remembered) {
        const { blast, fuse = 1 } = tuning.mine;
        drawEffect(flameG, FUSE_REACH, trap, { radius: blast, zoom });
        drawEffect(flameG, FUSE_BURN, trap, { radius: blast * (1 - Math.min(1, trap.cooldown / fuse)), zoom });
      }
      images.draw(ART_BINDINGS['trap.mine'], null, null, trap.x, trap.y, 0, { ink, alert: burning, rimWidth: pen(28) }, shadow, drawOpts);
    } else if (trap.kind === 'spider') {
      // Only show the web while visibly away from the nest. The spider stops within
      // 20 units on its way home (tick/hazards.rs). Target identity is private.
      const roaming = (trap.x - trap.homeX) ** 2 + (trap.y - trap.homeY) ** 2 > 20 ** 2;
      const ringInView = !remembered && roaming && nearView(trap.homeX, trap.homeY, 240);
      const spiderInView = nearView(trap.x, trap.y, 30);
      if (!ringInView && !spiderInView) continue;
      if (ringInView) {
        webG.setVisible(true);
        drawEffect(webG, WEB, { x: trap.homeX, y: trap.homeY }, { radius: 240, zoom, lowLod: lod !== 'high' });
      }
      if (spiderInView) {
        images.draw(ART_BINDINGS['trap.spider'], null, null, trap.x, trap.y, heading, { ink, alert: roaming, rimWidth: pen(26) }, roaming ? shadow : null, drawOpts);
      }
    } else {
      const flame = trap.kind === 'flame';
      const alert = flame ? trap.warning || trap.firing : trap.aiming || tick < trap.deployedAt;
      if (!nearView(trap.x, trap.y, flame && alert ? tuning.flame.range + 20 : 42)) continue;
      const lift = flame ? Number(!!alert) : turretLift(trap, tick, tuning.turret.deployTicks);
      if (lift < 1) {
        images.draw(ART_BINDINGS['trap.hatch'], null, null, trap.x, trap.y, 0,
          { ink, rimWidth: pen(38) }, null, drawOpts);
        if (!lift) continue;
      }
      const raised = lift === 1 ? drawOpts : {
        ...drawOpts, scale: TURRET.wellScale + (1 - TURRET.wellScale) * lift,
        alpha: drawOpts.alpha * Math.min(1, lift / TURRET.barrelStart),
      };
      images.draw(ART_BINDINGS[flame ? 'trap.flame.base' : 'trap.turret.base'], null, null, trap.x, trap.y, 0,
        { ink, alert, trapKind: trap.kind, rimWidth: pen(38) }, shadow, raised);
      if (lod !== 'low' && lift > TURRET.barrelStart) {
        // The barrel unfolds after the well opens. Only an actual shot kicks it back.
        let mount = trap;
        if (!flame && trap.cooldown) {
          const fraction = remembered ? tick - Math.floor(tick) : view.alpha ?? 0;
          const age = tuning.turret.cooldown - trap.cooldown + fraction;
          const recoil = Math.max(0, 1 - Math.max(0, age) / TURRET.ticks);
          mount = point(trap, heading, -TURRET.travel * recoil ** 2);
        }
        const barrel = lift === 1 ? drawOpts : { ...drawOpts, scale: (lift - TURRET.barrelStart) / (1 - TURRET.barrelStart) };
        images.draw(ART_BINDINGS[flame ? 'trap.flame.nozzle' : 'trap.turret.barrel'], null, null, mount.x, mount.y, heading,
          { ink, alert, trapKind: trap.kind, rimWidth: pen(flame ? 24 : 14) }, shadow, barrel);
      }
      if (flame && !remembered) {
        if (trap.firing) (active ??= []).push(trap);
        else drawFlameField(flameG, trap, tuning.flame, view);
      }
    }
  }
  images.end();
  if (active) for (const trap of active) drawFlameField(flameG, trap, tuning.flame, view);
}

/** Projectiles advanced by the frame's interpolation fraction. */
export function projectShots(projectiles, alpha) {
  return projectiles.map(b => ({ id: b.id, x: b.x + b.dx * alpha, y: b.y + b.dy * alpha, dx: b.dx, dy: b.dy, ...(b.tool ? { tool: b.tool } : {}) }));
}

// Every admitted source still draws its primary shape, in frame order.
const impactRings = 2;
const accented = new Set(Object.values(EFFECTS)
  .filter(recipe => recipe.some(layer => layer.detail)));

export function drawShots(g, shots, view) {
  if (!shots.length) return;
  const { lit, nearView, zoom = 1 } = view;
  const options = { lowLod: frameLod(view) !== 'high', pen: silhouetteWidth(zoom) };
  for (const b of shots) {
    if (!lit(b.x, b.y)) continue;
    if (nearView && !nearView(b.x, b.y, Math.max(8, Math.abs(b.dx), Math.abs(b.dy)))) continue;
    drawEffect(g, SHOTS[b.tool] ?? SHOTS.tracer, b, options);
  }
}

function visibleEffect(e, view) {
  const extent = e.kind === 'grapple' ? e.radius * SNARE_REACH : e.radius;
  return view.lit(e.x, e.y) && (!view.nearView || view.nearView(e.x, e.y, extent + 3));
}

// Events are appended in creation order. Find the newest visible accents
// from the end, then paint normally so an old impact can't cover a new one.
function firstAccent(effects, view) {
  if (frameLod(view) !== 'high') return effects.length;
  if (effects.length <= impactRings) return 0;
  let rings = impactRings;
  for (let i = effects.length - 1; i >= 0; i--) {
    const e = effects[i];
    if (!accented.has(EFFECTS[e.kind]) || effectRemaining(e.life, view.alpha) <= 0) continue;
    if (!visibleEffect(e, view)) continue;
    rings--;
    if (!rings) return i;
  }
  return 0;
}

export function drawEffects(g, effects, view, camera = defaultTraps.camera, fieldGraphics = g) {
  if (!effects.length) return;
  const first = firstAccent(effects, view);
  const options = { remaining: 0, radius: 0, lowLod: false, pen: silhouetteWidth(view.zoom ?? 1) };
  for (let i = 0; i < effects.length; i++) {
    const e = effects[i];
    if (!visibleEffect(e, view)) continue;
    options.remaining = effectRemaining(e.life, view.alpha);
    if (options.remaining <= 0) continue;
    if (e.kind === 'camera-flash') {
      const field = camera && view.fields.cameraFlash(e, camera);
      if (field) drawEffect(fieldGraphics.setVisible(true), EFFECTS[e.kind], e, { field, remaining: options.remaining ** 2 });
      continue;
    }
    options.radius = e.radius;
    options.lowLod = i < first;
    drawEffect(g, EFFECTS[e.kind] ?? EFFECTS.fallback, e, options);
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
