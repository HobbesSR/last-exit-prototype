import { bodyRelations } from '../shared/relational-frame.ts';
import { sweptClear } from '/shared/movement.ts';
import { playableAreaRects } from '/shared/playable-area.ts';
import { mapExits } from '/shared/map/world.ts';
import { bloodLanded } from '/shared/blood.ts';
import { playerZoom, markerScale, labelScale, LABEL_FONT_PX, viewBounds, viewRadius, seesActor, observeGates, observeExits, observeTrunks, observeTraps, observeBlood, previewGateViews, rememberGates, buildingOpenings, INSIDE_ZOOM, LOD_LABEL_ZOOM } from '/shared/view.ts';
import { bodyRadius } from '/shared/physics/presentation-geometry.ts';
import { observe, start, stop, count, frame as endProfileFrame } from '/shared/profiler.ts';
import { noteFrame } from '/diagnostics.js';
import { EYE_SLACK, easeEye, journeyPosition } from './eye.js';
import { reloadProgress } from './ui.js';
import { DEFAULT_THEME, themeColors, groundShadowTiers, css } from './palette.js';
import { contestantLook, hunterTint } from './appearance.js';
import { bakeMapLight, baseLight, lightingFields, mapLight } from './map-light.js';
import { resolveEventLights, drawEventLights } from './event-light.js';
import { AttackFields } from './attack-field.js';
import { recordCameraPlates } from './camera-mount.js';
import { TileCache } from './tile-cache.js';
import { recordStatic } from './static-drawing.js';
import { ART_ASSETS, compileCatalog } from './art-catalog.js';
import { PointImages } from './point-drawer.js';
import { coverFrame, fadeCovers, roofReveal } from './covers.js';
import { BloodDecals, drawBloodInFlight, projectBloodFlights } from './blood-drawing.js';
import { actorCostume, actorPenTier, actorWeapon, loadActorArt, registerActorFrames } from './actor-art.js';
import { drawContactMarks, drawHunterAttack, drawRoute, hunterPose } from './hunter-motion.js';
import {
  FrameView, visibleBodies, staticUsePoints, interactionHints, drawOpenedTrunks, drawStationLights, drawTethers, drawHookFlights, drawProps, drawContainers, drawGates, drawItems,
  drawSensors, drawExits, drawTraps, projectShots, drawShots, drawEffects, drawHazard, drawHeardCues,
} from './frame-drawing.js';
import { trapSightPoints, spiderPose } from './spider-web.js';

/**
 * The arena's Phaser scene: lifecycle, input, the camera and its eased eye, sight and shade, and the
 * actors. The map's static drawing is in static-drawing.js, baked by tile-cache.js; the per-frame
 * layers are in frame-drawing.js, drawn by `update` in a fixed order.
 *
 * `api.sight` casts the polygon and resolves roof and light rules in one batch (docs/27).
 */
export function makeArenaScene(api) {
  return class ArenaScene extends Phaser.Scene {
    constructor() { super('arena'); }
    preload() {
      loadActorArt(this.load);
      // Catalog art is read as text and compiled, never loaded as a texture (#1698; 29.4.1 "SVG art").
      for (const [id, { svg }] of Object.entries(ART_ASSETS)) this.load.text(`art:${id}`, svg);
    }
    create() {
      registerActorFrames(this.textures);
      this.ready = true; this.paletteId = api.palette?.() || DEFAULT_THEME;
      const artOptions = api.artOptions?.() ?? {};
      this.lighting = artOptions.lighting !== false; this.wear = artOptions.wear !== false; this.overrides = artOptions.overrides ?? {};
      this.colors = themeColors(this.paletteId, this.overrides); this.cameras.main.setBackgroundColor(css(this.colors.voidFill));
      this.art = compileCatalog(id => this.cache.text.get(`art:${id}`));
      this.world = this.add.container(0, 0);
      // Terrain, structures and fixtures are drawn everywhere and dimmed where they are out of sight,
      // so the arena stays legible instead of being cut away. Only actors, loot, shots and effects are
      // withheld, and they sit above the shade so anything in view reads at full brightness.
      // Ground and static objects share baked tiles in their recorded draw order; actors join the
      // object plane at runtime. The overhead plane has separate tiles so each group owns its alpha.
      this.decor = this.add.container(0, 0);
      this.fixtures = this.add.graphics();
      const gateShadowLayer = this.add.container(0, 0), gateLayer = this.add.container(0, 0);
      this.gateImages = new PointImages(this, gateShadowLayer, gateLayer, this.art);
      const sensorShadowLayer = this.add.container(0, 0), sensorLayer = this.add.container(0, 0);
      this.sensorImages = new PointImages(this, sensorShadowLayer, sensorLayer, this.art);
      this.shade = this.add.graphics(); this.silk = this.add.graphics(); this.dynamic = this.add.graphics();
      // Event light (#594) adds onto the ground below the shade, so a glow spilling past a wall dims
      // with the terrain there, and below actors and items, whose identity colors it must not tint.
      this.eventLight = this.add.graphics().setBlendMode('ADD');
      // Static tile textures are inserted at index 0, beneath everything here.
      const propShadowLayer = this.add.container(0, 0), propLayer = this.add.container(0, 0);
      this.propImages = new PointImages(this, propShadowLayer, propLayer, this.art);
      // Loot cases: their shadows, then the cases, above the props and tethers drawn into `dynamic`.
      const caseShadowLayer = this.add.container(0, 0), caseLayer = this.add.container(0, 0);
      this.caseImages = new PointImages(this, caseShadowLayer, caseLayer, this.art);
      // Pickups: above the cases so loot lying on a case or its open lid stays on top.
      const pickupShadowLayer = this.add.container(0, 0), pickupLayer = this.add.container(0, 0);
      this.pickupImages = new PointImages(this, pickupShadowLayer, pickupLayer, this.art);
      const trapShadowLayer = this.add.container(0, 0), trapLayer = this.add.container(0, 0);
      this.trapImages = new PointImages(this, trapShadowLayer, trapLayer, this.art);
      // Pool reset order. The world container below sets display order.
      this.pointPools = [
        this.pickupImages, this.propImages, this.caseImages,
        this.gateImages, this.sensorImages, this.trapImages,
      ];
      this.foreground = this.add.graphics();
      this.attacks = this.add.graphics();
      this.actorRoles = this.add.graphics();
      // Blood decals lie on the ground, under the shade, so a known decal out of sight dims with the terrain (#1558).
      const bloodLayer = this.add.container(0, 0);
      this.bloodDecals = new BloodDecals(this, bloodLayer); this.bloodMemory = new Map();
      this.world.add([this.decor, bloodLayer, this.fixtures, gateShadowLayer, gateLayer, sensorShadowLayer, sensorLayer, this.eventLight, this.shade, this.silk, this.dynamic, propShadowLayer, propLayer, caseShadowLayer, caseLayer, pickupShadowLayer, pickupLayer, trapShadowLayer, trapLayer, this.foreground, this.attacks, this.actorRoles]);
      this.roofs = new Map(); this.roofMembers = new Map(); this.covers = []; this.roofCovers = new Map(); this.insideBlend = 0;
      this.overheadLayer = this.add.container(0, 0);
      this.overheadCanopies = this.add.container(0, 0); this.overheadRoofs = this.add.container(0, 0);
      this.overheadLayer.add([this.overheadCanopies, this.overheadRoofs]); this.world.add(this.overheadLayer);
      this.tileCache = new TileCache(this, this.world, { canopy: this.overheadCanopies, roof: this.overheadRoofs });
      this.view = new FrameView();
      this.actors = new Map(); this.labels = []; this.eye = null; this.reloadTrackers = new Map();
      this.marker = 1; this.nameScale = 1 / LABEL_FONT_PX;
      this.vision = this.make.graphics({ x: 0, y: 0, add: false });
      this.shadeMask = this.vision.createGeometryMask();
      this.shadeMask.invertAlpha = true;
      this.shade.setMask(this.shadeMask);
      this.attackMask = this.vision.createGeometryMask();
      // A broadcast overlay above roofs. The passenger has no sight underneath.
      this.route = this.add.graphics().setVisible(false);
      this.input.on('pointerdown', p => {
        if (!p.leftButtonDown()) return;
        if (!api.directed()) { api.onFire(true); return; }
        // Clicking a marker is the fastest way to pick a subject out of a crowd; the roster select
        // covers anyone too small, too distant or not currently on screen to hit. Anywhere else drags.
        const target = this.playerAt(p);
        if (target) api.director.setFollow(target.id);
        else this.drag = { x: p.x, y: p.y };
      });
      this.input.on('pointermove', p => {
        if (!this.drag || !p.isDown || !api.directed()) return;
        const zoom = this.cameras.main.zoom;
        api.director.pan((this.drag.x - p.x) / zoom, (this.drag.y - p.y) / zoom);
        this.drag = { x: p.x, y: p.y };
      });
      this.input.on('pointerup', () => { this.drag = null; api.onFire(false); });
      this.input.on('wheel', (p, _objects, _dx, dy) => {
        if (!api.directed() || !dy) return;
        api.director.zoomAt(Math.exp(-dy / 600), this.cameras.main.getWorldPoint(p.x, p.y));
      });
      this.game.canvas.addEventListener('contextmenu', e => e.preventDefault());
      this.game.canvas.style.cursor = 'crosshair';
      this.scale.on('resize', () => this.updateCamera());
      api.onReady(this); if (api.map()) this.buildMap();
    }
    label(x, y, text, color = '#2c514b', size = 12) {
      const label = this.add.text(x, y, text, { fontFamily: 'Arial', fontSize: size, fontStyle: 'bold', color }).setOrigin(0.5);
      this.labels.push(label); this.decor.add(label);
    }
    /**
     * The remembered gates as one list per map, with only `open` rewritten each frame: the caster indexes a
     * gate list once and reads open states per call, so a fresh list each frame would be indexed again.
     */
    sightGates(which, remembered) {
      let gates = this.castGates[which];
      if (gates?.length !== remembered.length) gates = this.castGates[which] = remembered.map(g => ({ ...g }));
      for (let i = 0; i < gates.length; i++) gates[i].open = remembered[i].open;
      return gates;
    }
    buildMap() {
      const map = api.map();
      if (!map?.obstacles) return;
      this.gateMemory = new Map(); this.exitMemory = new Map(); this.spentExits = []; this.rememberedGates = []; this.eye = null; this.insideBlend = 0;
      this.bloodMemory = new Map(); this.bloodDecals.reset();
      this.trunkMemory = new Map(); this.trapMemory = new Map(); this.hardwareSubject = null; this.hardwareTick = null;
      this.view.setSight(null); this.vision.clear(); this.castGates = {};
      this.actors.forEach(a => { a.container.destroy(); }); this.actors.clear(); this.reloadTrackers.clear();
      for (const pool of this.pointPools) pool.reset();
      // Chain starts can be right by the western edge. Follow must still centre on
      // that subject at every viewport/zoom; its authoritative position is bounded.
      this.cameras.main.removeBounds();
      this.recordStatic(map);
      this.updateCamera();
    }
    /** Draw in another palette or static art mode (11.1, 29.4). Only static drawings are recorded again; sight, memory and actors are kept. */
    setPalette(id, overrides = this.overrides) {
      this.setArtOptions({ palette: id, overrides });
    }
    setArtOptions({ palette = this.paletteId, lighting = this.lighting, wear = this.wear, overrides = this.overrides } = {}) {
      const colors = themeColors(palette, overrides);
      this.overrides = overrides; this.paletteId = palette; this.lighting = lighting !== false; this.wear = wear !== false;
      this.colors = colors; this.cameras.main.setBackgroundColor(css(this.colors.voidFill));
      // A role may resolve through the theme, so a restyle drops dynamic point textures too; they rebuild as drawn.
      for (const pool of this.pointPools) pool.reset();
      this.bloodDecals.reset();
      const map = api.map(); if (map?.obstacles && this.castGates) this.recordStatic(map, new Map(this.tileCache.groups));
    }
    /**
     * Record the map's static drawings and labels in the current palette, replacing any recorded before.
     * `priorGroups` carries roof and canopy fades over a restyle; a new map starts them afresh.
     */
    recordStatic(map, priorGroups = new Map()) {
      this.tileCache.reset();
      // The art preview can swap maps here without starting a new match.
      this.view.fields = new AttackFields(api.sight, map);
      const fields = lightingFields(map.appearance, { overrides: this.overrides }), lit = { lighting: this.lighting, overrides: this.overrides, base: baseLight(map.appearance, { overrides: this.overrides }) };
      const light = this.view.light = mapLight(fields, lit), baked = bakeMapLight(light, map);
      this.tileCache.setLight(baked, fields.some(f => f.indoor) ? bakeMapLight(mapLight(fields, { ...lit, roof: true }), map) : baked);
      this.labels.forEach(l => l.destroy()); this.labels = [];
      const recorded = recordStatic(this.tileCache, map, { ink: this.colors, palette: this.paletteId, lighting: this.lighting, wear: this.wear, overrides: this.overrides, art: this.art, light },
        priorGroups, (x, y, text, color, size) => this.label(x, y, text, color, size));
      recordCameraPlates(this.tileCache, this.view.fields.mounts, recorded.roofs);
      this.usePoints = staticUsePoints(map.trunks ?? map.containers);
      this.roofs = recorded.roofs; this.roofMembers = recorded.roofMembers;
      this.buildingsById = recorded.buildingsById; this.covers = recorded.covers; this.roofCovers = recorded.roofCovers;
      this.openBoots = recorded.openBoots;
    }
    makeActor(p, tier) {
      const size = p.role === 'gladiator' ? 65 : 43;
      const costume = actorCostume(p);
      const look = costume === 'contestant' ? contestantLook(p, api.map()?.seed) : null;
      const layer = design => this.add.image(0, 0, `actor-${costume}-${design}`, tier).setDisplaySize(size, size);
      const sprite = layer(look?.outfit.design ?? 'cloth');
      const back = look ? layer(look.back.design) : null;
      const identity = look ? layer(look.headwear.design)
        : this.add.image(0, 0, `actor-${costume}-identity`).setDisplaySize(size, size);
      const visor = this.add.image(0, 0, `actor-${costume}-face`).setDisplaySize(size, size);
      const mount = actorWeapon(p);
      const weapon = mount?.mount === 'held' ? this.add.image(0, 0, mount.texture, tier)
        .setOrigin(mount.originX, mount.originY).setDisplaySize(mount.width, mount.height) : null;
      const hand = mount?.mount === 'forearm' ? mount.texture : 'actor-forearm';
      const arms = p.role === 'gladiator' ? [-1, 1].map(side => ({ side,
        sleeve: this.add.image(0, 0, 'actor-sleeve', tier).setOrigin(7 / 24, .5).setDisplaySize(24, 16),
        forearm: this.add.image(0, 0, hand, tier).setOrigin(6 / 24, .5).setDisplaySize(24, 16),
      })) : [];
      const ring = this.add.graphics(), bar = this.add.graphics(), geometry = this.add.graphics().setVisible(false);
      const name = this.add.text(0, -35, p.id === api.playerId() && !api.replay() ? 'YOU' : p.name, { fontFamily: 'Arial', fontSize: LABEL_FONT_PX, fontStyle: 'bold', color: '#f8fce9', stroke: '#294a3e', strokeThickness: 8 }).setOrigin(0.5).setScale(this.nameScale);
      const layers = back ? [sprite, back] : [...arms.flatMap(arm => [arm.sleeve, arm.forearm]), ...(weapon ? [weapon] : []), sprite];
      if (mount) { bar.y = 9; name.y = -44; }
      const container = this.add.container(p.x, p.y, [ring, ...layers, identity, visor, bar, name, geometry]);
      this.world.add(container);
      this.world.bringToTop(this.overheadLayer);
      const actor = { sprite, back, look, identity, visor, arms, mount, weapon, ring, bar, name, geometry, container,
        size, costume, role: p.role, tier, lastX: p.x, lastY: p.y, stride: 0 };
      this.actors.set(p.id, actor);
      return actor;
    }
    /** The active player nearest a pointer, within a fixed screen distance of it, or null. */
    playerAt(pointer) {
      const state = api.state(); if (!state) return null;
      const point = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
      let best = null, nearest = 44 / this.cameras.main.zoom;
      for (const p of state.players) {
        if (p.status !== 'active') continue;
        if (!this.actors.get(p.id)?.container.visible) continue;
        const distance = Math.hypot(p.x - point.x, p.y - point.y);
        if (distance <= nearest) { best = p; nearest = distance; }
      }
      return best;
    }
    get visionPoints() { return this.view.sight?.points ?? null; }
    /** The world point under the pointer. */
    pointerWorld() { const p = this.input.activePointer; return this.cameras.main.getWorldPoint(p.x, p.y); }
    /** Where the camera is now: its centre and zoom, the shape the director works in. */
    cameraView() {
      const camera = this.cameras.main;
      return { x: camera.scrollX + camera.width / 2, y: camera.scrollY + camera.height / 2, zoom: camera.zoom };
    }
    /**
     * The blood decals the fogged view's subject has seen (#1558). It belongs to that subject and to time running
     * forward: another subject, or a seek back, starts it empty, since neither has seen what it holds. A cut that keeps
     * the subject and the time, such as the tab coming back into view, keeps it.
     */
    bloodMemoryFor(subject, tick) {
      const id = subject?.playerIdx ?? subject?.id ?? null;
      if (id !== this.bloodSubject || tick < (this.bloodTick ?? 0)) this.bloodMemory = new Map();
      this.bloodSubject = id; this.bloodTick = tick;
      return this.bloodMemory;
    }
    /** Hardware observations belong to one fogged subject and forward match time. */
    hardwareMemoryFor(subject, tick) {
      const id = subject?.playerIdx ?? subject?.id ?? null;
      if (id !== this.hardwareSubject || tick < (this.hardwareTick ?? 0)) {
        this.trunkMemory = new Map(); this.trapMemory = new Map();
      }
      this.hardwareSubject = id; this.hardwareTick = tick;
    }
    /** Drop the smoothed eye and the old subject's gate memory, so the next frame cuts to a new subject. */
    cutTo() {
      this.eye = null; this.view.setSight(null);
      this.trunkMemory?.clear(); this.trapMemory?.clear();
      this.gateMemory?.clear(); this.exitMemory?.clear(); this.rememberedGates = []; this.reloadTrackers?.clear(); this.vision?.clear(); this.updateCamera();
    }
    updateCamera() {
      const state = api.state(), map = api.map(); if (!state || !map) return;
      // A directed camera is the director's to point: whole arena, a free view, or a followed player.
      const focus = this.eye || api.follow() || api.self() || state.players[0];
      const { x, y, zoom } = api.directed()
        ? api.director.frame({ width: this.scale.width, height: this.scale.height, map, focus: this.eye || api.follow() })
        : { x: focus?.x || map.width / 2, y: focus?.y || map.height / 2, zoom: playerZoom(this.scale.width, this.scale.height) * (1 + (INSIDE_ZOOM - 1) * this.insideBlend) };
      const camera = this.cameras.main; camera.setZoom(zoom);
      // The eye is already smoothed, so the camera tracks it directly rather than easing a second time.
      camera.centerOn(x, y);
      this.marker = api.directed() ? markerScale(zoom) : 1;
      this.nameScale = labelScale(zoom, this.marker);
    }
    /**
     * Ease the eye toward its focus, or cut to it. Camera, own sprite, fog and cover all read this one
     * eased eye: fog sampled from the raw predicted position would lead the world by the easing lag and
     * step at the input tick.
     */
    stepEye(state, map, actorBodies, self, selfBody, rawDelta, delta) {
      // A followed replay subject drives the same eased eye the player's own view uses, so a followed
      // camera glides exactly like a live one and cuts only when the subject changes or teleports.
      // A directed view's eye is the followed player or nobody: never the viewer's own player, whose
      // position would otherwise cull a whole-arena view down to the area around them.
      if (api.directed()) api.director.step(rawDelta ?? delta);
      const rawFollow = api.directed() ? api.follow() : null;
      const followBody = rawFollow && actorBodies.byActor(rawFollow.playerIdx ?? rawFollow.id);
      const follow = followBody ? { ...rawFollow, x: followBody.x, y: followBody.y } : rawFollow;
      const focus = api.directed() ? follow : self;
      const focusBody = api.directed() ? followBody : selfBody;
      const eyeBodyKey = focus ? { focusId: focus.id, bodyId: focusBody?.id, generation: focusBody?.generation,
        profile: focusBody ? state.physicsProfile : undefined,
        placementTick: focusBody?.discontinuity === 'placed' ? state.tick : null } : null;
      const previousEyeBodyKey = this.eyeBodyKey;
      const bodyCut = eyeBodyKey && previousEyeBodyKey && (focusBody || previousEyeBodyKey.bodyId != null) &&
        (eyeBodyKey.focusId !== previousEyeBodyKey.focusId || eyeBodyKey.bodyId !== previousEyeBodyKey.bodyId ||
          eyeBodyKey.generation !== previousEyeBodyKey.generation || eyeBodyKey.profile !== previousEyeBodyKey.profile ||
          eyeBodyKey.placementTick != null && eyeBodyKey.placementTick !== previousEyeBodyKey.placementTick);
      this.eyeBodyKey = eyeBodyKey;
      const local = api.localPhysics?.(), correction = local ? api.takeCorrection?.() : null;
      this.eye = easeEye(this.eye, focus, { cut: bodyCut, local, correction, delta, rawDelta,
        clear: (from, to) => sweptClear(map, from, to, (selfBody ? bodyRadius(selfBody.shape) : 12) - EYE_SLACK) });
      return this.eye;
    }
    /** Cover only playable ground with the out-of-sight shade wash so void never takes fog (#1606). */
    fillShade(map) {
      this.shade.fillStyle(this.colors.shade, 0.46);
      if (!map.playableArea) { this.shade.fillRect(0, 0, map.width, map.height); return; }
      for (const { x, y, w, h } of playableAreaRects(map.playableArea)) {
        const cw = Math.min(map.width, x + w) - x;
        const ch = Math.min(map.height, y + h) - y;
        if (cw > 0 && ch > 0) this.shade.fillRect(x, y, cw, ch);
      }
    }
    /** Resolve the eye's roof, fog polygon and all draw candidates before any layer reads sight. */
    updateSight(state, map, eye, fogged, cameraCases, points, frameFor) {
      this.shade.clear();
      this.vision.clear();
      if (!fogged || !eye) {
        this.view.setSight(null);
        // An empty viewport retains known gates and unknown closed silhouettes.
        this.rememberedGates = fogged ? observeGates(map, { x: 0, y: 0 },
          { x: 0, y: 0, width: -1, height: -1 }, this.gateMemory, state.tick) : [];
        if (fogged) this.fillShade(map);
        return null;
      }
      start('render.vision');
      const [outdoor, indoor] = cameraCases;
      const bounds = zoom => viewBounds(eye, this.scale.width, this.scale.height, zoom);
      const outerBounds = bounds(outdoor), innerBounds = outdoor === indoor ? outerBounds : bounds(indoor);
      const [outerGates, innerGates] = previewGateViews(map, eye, outerBounds, innerBounds, this.gateMemory, state.tick);
      const outerCast = { gates: this.sightGates('outdoor', outerGates), radius: viewRadius(outerBounds, eye) };
      const innerCast = innerGates === outerGates ? outerCast
        : { gates: this.sightGates('indoor', innerGates), radius: viewRadius(innerBounds, eye) };
      const { roof, polygon, flags } = api.sight.fogFrame(map, eye, points, outerCast, innerCast, roofReveal(this.roofCovers, frameFor));
      this.rememberedGates = roof ? innerGates : outerGates;
      rememberGates(this.rememberedGates, this.gateMemory);
      this.view.setSight({ eye, bounds: roof ? innerBounds : outerBounds, points: polygon }, points, flags);
      this.vision.fillStyle(0xffffff); this.vision.fillPoints(polygon, true);
      this.fillShade(map);
      stop('render.vision');
      return roof;
    }
    /** Place, show and mark every player's sprite, making and destroying them as players come and go. */
    drawActors(state, actorBodies, eye, viewer, fogged) {
      this.actorRoles.clear();
      const directed = api.directed();
      const followedId = directed ? api.follow()?.id : null;
      const tier = actorPenTier(this.cameras.main.zoom, this.marker);
      const actorGeometry = api.geometryOverlay?.();
      const rules = api.rules?.(), tick = state.tick + this.view.alpha;
      const ids = new Set();
      for (const rawPlayer of state.players) {
        const body = actorBodies.byActor(rawPlayer.playerIdx ?? rawPlayer.id);
        const p = body ? { ...rawPlayer, x: body.x, y: body.y } : rawPlayer;
        ids.add(p.id);
        let actor = this.actors.get(p.id);
        if (actor && (actor.role !== p.role || actor.mount !== actorWeapon(p))) {
          actor.container.destroy();
          actor = null;
        }
        actor ||= this.makeActor(p, tier);
        const own = p.id === api.playerId();
        // Own marks the viewer's player in any view; only a live one is steered by local aim and eye.
        const controlled = own && !directed;
        // Ordinary dynamic actors, including allies, are occluded. Reveals remain an explicit exception.
        // The player whose sight this is always sees themselves, cloaked or not. In a fogged directed
        // view that is the followed player, not the viewer's own, who is shown only if in their sight.
        const shown = !fogged || p.id === viewer?.id || seesActor(this.view.lit, viewer, p);
        actor.container.setVisible(p.status === 'active' && shown);
        // Everyone but the viewer is drawn where the frame says, with no filter of its own. The
        // position already arrived interpolated between two authoritative states, so easing toward
        // it a second time would only add back the lag the buffer exists to remove.
        if (controlled && eye) { actor.container.x = eye.x; actor.container.y = eye.y; }
        else { actor.container.x = p.x; actor.container.y = p.y; }
        const rot = controlled ? api.self()?.steering ?? api.aim() : p.heading;
        const alpha = p.cloak ? 0.45 : 1;
        const costume = actorCostume(p);
        if (costume !== actor.costume) {
          actor.costume = costume;
          actor.sprite.setTexture(`actor-${costume}-cloth`, tier);
          actor.identity.setTexture(`actor-${costume}-identity`);
          actor.visor.setTexture(`actor-${costume}-face`);
        }
        if (tier !== actor.tier) {
          actor.tier = tier;
          actor.sprite.setFrame(tier);
          actor.weapon?.setFrame(tier);
          if (actor.back) {
            actor.back.setFrame(tier);
            actor.identity.setFrame(tier);
          }
          for (const arm of actor.arms) {
            arm.sleeve.setFrame(tier);
            arm.forearm.setFrame(tier);
          }
        }
        actor.sprite.setRotation(rot); actor.sprite.setAlpha(alpha);
        actor.back?.setRotation(rot).setAlpha(alpha);
        actor.identity.setRotation(rot); actor.identity.setAlpha(alpha);
        actor.visor.setRotation(rot); actor.visor.setAlpha(alpha);
        const distance = Math.hypot(p.x - actor.lastX, p.y - actor.lastY);
        actor.lastX = p.x; actor.lastY = p.y;
        if (distance < 40) actor.stride += distance / 18;
        const swing = Math.sin(actor.stride) * 17.5;
        if (actor.mount && rules?.gladiators) {
          hunterPose(actor, p, rot, swing, tick, alpha, rules);
        } else for (const arm of actor.arms) {
          const side = arm.side;
          const upper = rot + side * (32.5 + side * swing) * Math.PI / 180;
          const elbow = upper - side * (54.5 + side * swing) * Math.PI / 180;
          // Tuck the shoulders so a turning arm clears the upright health bar.
          const shoulderX = -2 * Math.cos(rot) - side * 11 * Math.sin(rot);
          const shoulderY = -2 * Math.sin(rot) + side * 11 * Math.cos(rot);
          arm.sleeve.setPosition(shoulderX, shoulderY).setRotation(upper).setFlipY(side > 0).setAlpha(alpha);
          arm.forearm.setPosition(shoulderX + 9 * Math.cos(upper), shoulderY + 9 * Math.sin(upper))
            .setRotation(elbow).setFlipY(side > 0).setAlpha(alpha);
        }
        if (p.status === 'active' && shown) {
          const { x, y } = actor.container;
          const shine = color => this.view.shine(x, y, color), light = shine();
          actor.visor.setTint(light);
          if (actor.look) {
            actor.sprite.setTint(shine(actor.look.outfit.hue));
            actor.back.setTint(shine(actor.look.back.hue));
            actor.identity.setTint(shine(actor.look.headwear.hue));
          } else {
            actor.identity.setTint(shine(hunterTint(p, api.kits?.())));
            actor.sprite.setTint(light);
            actor.weapon?.setTint(light);
            for (const arm of actor.arms) { arm.sleeve.setTint(light); arm.forearm.setTint(light); }
            if (actor.mount && rules?.gladiators) {
              drawHunterAttack(this.attacks, this.view, actor.container, p, rot, tick, rules);
            }
          }
        }
        // Markers hold their apparent size as the camera pulls back; names hold a fixed pixel height
        // rather than riding that scale, which would leave them unreadable at whole arena zoom.
        actor.container.setScale(this.marker); actor.name.setScale(this.nameScale);
        if (actorGeometry) {
          // The marker may grow as the camera pulls back; these radii remain world distances.
          actor.geometry.clear(); actor.geometry.setVisible(true);
          actor.geometry.setScale(1 / this.marker);
          const { headRadius, bodyRadius, hurtRadius } = actorGeometry[p.role];
          actor.geometry.lineStyle(2, 0x79d7ff, 0.9); actor.geometry.strokeCircle(0, 0, headRadius);
          actor.geometry.lineStyle(2, 0xffd46d, 0.9); actor.geometry.strokeCircle(0, 0, bodyRadius);
          actor.geometry.lineStyle(2, 0xff6d9a, 0.9); actor.geometry.strokeCircle(0, 0, hurtRadius);
        } else if (actor.geometry.visible) { actor.geometry.clear(); actor.geometry.setVisible(false); }
        actor.ring.clear(); actor.bar.clear();
        if (p.frost || p.slamAt) drawContactMarks(actor.ring, actor.bar, p, tick, viewer, rules);
        if (own) { actor.ring.lineStyle(2, 0xf8ffd0, 0.8); actor.ring.strokeCircle(0, 0, p.role === 'gladiator' ? 34 : 25); }
        // Role rings sit behind the whole roster so a neighbour's ring cannot cut across a costume.
        if (directed && actor.container.visible) {
          const followed = p.id === followedId;
          const gladiator = p.role === 'gladiator';
          this.actorRoles.lineStyle((followed ? 5 : 3) * this.marker, gladiator ? 0xff7d8a : 0xc5f16f, followed ? 1 : 0.8);
          this.actorRoles.strokeCircle(actor.container.x, actor.container.y, (gladiator ? 42 : 31) * this.marker);
        }
        if (p.revealed) { actor.ring.lineStyle(2, 0xff7769); actor.ring.strokeCircle(0, 0, 29); }
        if (p.shield) { actor.ring.lineStyle(2, 0x98ddff, 0.7); actor.ring.strokeCircle(0, 0, 23); }
        // Pulse contact stays in the world. Read only the owner's actual status,
        // including extensions, and clear these paired tabs on the first free frame.
        if (own && p.status === 'active' && p.stun > 0) {
          const offset = p.role === 'gladiator' ? 40 : 36;
          actor.ring.lineStyle(4, 0xe4bdff);
          for (let side = -1; side <= 1; side += 2) {
            actor.ring.lineBetween(side * offset, -12, side * offset, -3);
            actor.ring.lineBetween(side * offset, 3, side * offset, 12);
          }
        }
        const projector = own ? p.projector : null;
        if (projector?.shield > 0 && (projector.state === 'active' || projector.state === 'recovering')) {
          actor.ring.lineStyle(3, 0xb39aff, projector.state === 'recovering' ? 0.5 : 0.9);
          actor.ring.strokeCircle(0, 0, 30);
        }
        actor.bar.fillStyle(0x254939); actor.bar.fillRect(-18, 29, 36, 4); actor.bar.fillStyle(p.role === 'gladiator' ? 0xff8185 : 0xc5f16f); actor.bar.fillRect(-18, 29, 36 * p.hp / p.maxHp, 4);
        if (p.shield > 0) {
          const shieldFrac = Math.min(1, p.shield / p.maxHp);
          actor.bar.fillStyle(0x254939); actor.bar.fillRect(-18, 34, 36, 2);
          actor.bar.fillStyle(0x98ddff); actor.bar.fillRect(-18, 34, 36 * shieldFrac, 2);
        }
        const showReload = p.reload && own;
        if (showReload) {
          const rel = reloadProgress(p, state.tick + this.view.alpha, api.presentation?.(), this.reloadTrackers.get(p.id));
          if (rel) {
            this.reloadTrackers.set(p.id, { playerId: p.id, ...rel });
            const barY = p.shield > 0 ? 38 : 35;
            actor.bar.fillStyle(0x172a2b, 0.92); actor.bar.fillRect(-18, barY, 36, 4);
            actor.bar.lineStyle(1, 0xffe98a, 0.8); actor.bar.strokeRect(-18, barY, 36, 4);
            if (rel.progress > 0) {
              actor.bar.fillStyle(0xffe98a); actor.bar.fillRect(-17, barY + 1, 34 * rel.progress, 2);
            }
          }
        } else this.reloadTrackers.delete(p.id);
        if (p.weapon && p.role === 'contestant') {
          const angle = controlled ? api.aim() : p.heading;
          actor.ring.lineStyle(7, 0x344b4f); actor.ring.lineBetween(Math.cos(angle) * 15, Math.sin(angle) * 15, Math.cos(angle) * 34, Math.sin(angle) * 34);
        }
      }
      for (const [id, actor] of this.actors) if (!ids.has(id)) { actor.container.destroy(); this.actors.delete(id); }
    }
    /** Underground travel gets a camera but no eye. Clear live pools even on the
     * first frame, while the interpolation buffer still holds the departure fight. */
    drawJourney(journey) {
      for (const actor of this.actors.values()) actor.container.setVisible(false);
      for (const pool of this.pointPools) { pool.begin(); pool.end(); }
      this.eventLight.setVisible(false);
      this.bloodDecals.layer.setVisible(false);
      this.actorRoles.clear();
      drawRoute(this.route, this.eye, journey, this.view.zoom);
    }
    update(_now, delta) {
      const rawDelta = noteFrame();
      start('render.frame'); if (rawDelta !== null) observe('render.delta', rawDelta);
      api.onFrame(delta);
      if (this.route.visible) this.route.clear().setVisible(false);
      const state = api.state(), map = api.map(), rawSelf = api.self();
      if (!state || !map) {
        this.actorRoles.clear();
        for (const pool of this.pointPools) { pool.begin(); pool.end(); }
        stop('render.frame'); endProfileFrame(); return;
      }
      const actorBodies = bodyRelations(state.bodies);
      const itemBodies = { get: actorBodies.byItem };
      const selfBody = rawSelf && actorBodies.byActor(rawSelf.playerIdx ?? rawSelf.id);
      const self = selfBody && !api.localPhysics?.() ? { ...rawSelf, x: selfBody.x, y: selfBody.y } : rawSelf;
      const journey = !api.directed() && self?.journey;
      const eye = journey ? null : this.stepEye(state, map, actorBodies, self, selfBody, rawDelta, delta);
      if (journey) {
        this.eye = { ...journeyPosition(journey, state.tick + api.frameAlpha()), lag: { x: 0, y: 0 } };
        this.eyeBodyKey = null;
      }
      // Whose sight the view is cut to: the player's own, a followed player's in a fogged directed
      // view, or nobody's, which is the unfogged directed view.
      const fogged = !api.directed() || api.director.fog() && !!api.director.followId();
      const rawViewer = api.directed() ? api.director.viewer() : self;
      const viewerBody = rawViewer && actorBodies.byActor(rawViewer.playerIdx ?? rawViewer.id);
      const viewer = viewerBody ? { ...rawViewer, x: viewerBody.x, y: viewerBody.y } : rawViewer;
      // The current eye roof selects the same-frame zoom and fog radius. Prepare both options
      // in JS so the core can classify all points before sending one result back.
      const view = this.view, camera = this.cameras.main;
      view.fogged = fogged; view.alpha = api.frameAlpha(); view.tick = state.tick + view.alpha;
      this.hardwareMemoryFor(fogged ? rawViewer : null, state.tick);
      this.shots = projectShots(state.projectiles, view.alpha);
      this.bloodFlights = projectBloodFlights(state.blood ?? [], state.tick + view.alpha);
      const points = fogged && eye ? [
        ...state.players.map(p => actorBodies.byActor(p.playerIdx ?? p.id) ?? p),
        ...(api.minimapPlayers?.() ?? state.players),
        ...(state.bodies ?? []),
        ...state.items.map(item => itemBodies.get(item.id) ?? item),
        ...(state.hookFlights ?? []), ...trapSightPoints(state.traps ?? [], view.tick, this.trapMemory), ...this.shots, ...state.effects,
        // Each exit's pad: whether it is lit decides if a fogged view learns that it is spent (15).
        ...mapExits(map),
        // Classify static interaction points in the same fog pass as moving cases.
        ...this.usePoints, ...(map.chargers ?? []), ...(map.stations ?? []), ...(state.gates ?? map.gates ?? []),
        // Where blood lands: whether it is lit decides if a fogged view learns of the decal (15, #1558). Blood in flight
        // is lit where it is now, as a shot is.
        ...(state.blood ?? []), ...this.bloodFlights,
      ] : [];
      const directed = api.directed();
      const ease = 1 - Math.exp(-(rawDelta ?? delta) / 250);
      const nextBlend = target => {
        const blend = this.insideBlend + (target - this.insideBlend) * ease;
        return Math.abs(target - blend) < 0.005 ? target : blend;
      };
      const outdoor = nextBlend(0), indoor = nextBlend(1);
      if (directed) this.updateCamera();
      const baseZoom = playerZoom(this.scale.width, this.scale.height);
      const zoom = blend => directed ? camera.zoom : baseZoom * (1 + (INSIDE_ZOOM - 1) * blend);
      // One pass over the map's openings serves both the fog query and the fades.
      const openings = buildingOpenings(map), coversFor = eyeRoof => coverFrame(map, eye, eyeRoof, openings, this.roofMembers);
      const roof = this.updateSight(state, map, eye, fogged, [zoom(outdoor), zoom(indoor)], points, coversFor);
      // Which exits this view shows spent, settled once before the minimap and the world draw it (15, 29.4): a fogged
      // view what it has seen, learned from this frame's sight first; an unfogged view the truth.
      const exits = mapExits(map);
      this.spentExits = fogged ? observeExits(exits, state.exitSlots, view.lit, this.exitMemory) : exits.map((_, i) => state.exitSlots?.[i] === 0);
      const knownTrunks = journey ? [] : fogged ? observeTrunks(this.usePoints, state.openedTrunks, view.lit, this.trunkMemory)
        : state.openedTrunks ?? [];
      const knownTraps = journey ? [] : fogged ? observeTraps(state.traps ?? [], view.tick, view.lit, this.trapMemory,
        (trap, tick) => trap.web ? spiderPose(trap, tick) : trap) : state.traps ?? [];
      // Which blood decals this view knows of: a fogged view those it has seen, kept until they leave; an unfogged view all
      // that have landed. Each is drawn in its colour at the current tick (17.8 "Blood colour and age").
      const knownBlood = journey ? [] : fogged ? observeBlood(state.blood, state.tick, view.lit, this.bloodMemoryFor(rawViewer, state.tick))
        : (state.blood ?? []).filter(drop => bloodLanded(drop, state.tick));
      this.insideBlend = !directed && roof ? indoor : outdoor;
      if (!directed) { start('render.camera'); this.updateCamera(); stop('render.camera'); }
      view.setCamera(this.cameraView(), camera.width, camera.height);
      start('render.roofs'); fadeCovers(this.covers, coversFor(roof), rawDelta ?? delta, view); stop('render.roofs');
      start('render.tiles'); this.tileCache.update(camera, rawDelta ?? delta); stop('render.tiles');
      // Sub-pixel map labels become illegible smudge below LOD_LABEL_ZOOM.
      const showLabels = view.zoom >= LOD_LABEL_ZOOM;
      for (const label of this.labels) label.setVisible(showLabels && view.nearView(label.x, label.y));
      api.onSight?.();
      const g = this.dynamic; g.clear();
      const foreground = this.foreground; foreground.clear();
      const fixed = this.fixtures; fixed.clear();
      for (const layer of [this.silk, this.attacks]) {
        layer.clear().setVisible(false);
        if (fogged) layer.setMask(this.attackMask);
        else layer.clearMask();
      }
      if (journey) {
        this.drawJourney(journey);
        stop('render.frame');
        endProfileFrame();
        return;
      }
      start('render.world');
      const trapRules = api.rules?.()?.traps;
      view.fields.setGates(fogged ? this.rememberedGates : state.gates ?? map.gates);
      // Event light (#594): only sources that pass the same `lit` rule as the shots and effects drawn
      // below may light anything. Props drawn above the layer take the same lift as the ground beneath.
      const eventLights = resolveEventLights(state, { lighting: this.lighting, lit: view.lit, inView: view.nearView, alpha: view.alpha, fields: view.fields });
      view.eventLights = eventLights;
      drawEventLights(this.eventLight, eventLights);
      // An empty additive layer still costs Phaser a blend switch and batch flush each frame.
      this.eventLight.setVisible(eventLights.length > 0);
      count('work.eventLights', eventLights.length);
      start('render.bodySelection');
      const playersById = new Map(state.players.map(player => [player.playerIdx ?? player.id, player]));
      const bodies = visibleBodies(state, playersById, viewer, view);
      stop('render.bodySelection');
      count('work.projectedBodies', state.bodies?.length ?? 0);
      count('work.visibleBodies', bodies.size);
      count('work.sightTriangles', view.sight?.points.length ?? 0);
      // The open hint follows this draw's visibility (#1468): a case the drawn player could open among the cases shown,
      // never the admitted bodies. The HUD hears only when it changes.
      const hint = !api.directed() && self
        ? interactionHints(bodies, this.usePoints, state.items, itemBodies, self, view, map, state, api.manualPickup?.()) : {};
      const caseHint = hint.kind === 'case';
      const trunk = hint.kind === 'trunk';
      const pickHint = hint.kind === 'pickup' ? hint.label : null;
      if (caseHint !== this.caseHint) { this.caseHint = caseHint; api.onCaseHint?.(caseHint); }
      if (trunk !== this.trunk) { this.trunk = trunk; api.onTrunkHint?.(trunk); }
      if (pickHint !== this.pickupHint) { this.pickupHint = pickHint; api.onPickupHint?.(pickHint); }
      drawTethers(g, state.tethers || [], bodies, view);
      drawHookFlights(g, state.hookFlights || [], bodies, view);
      start('render.blood'); this.bloodDecals.draw(knownBlood, state.tick, view); stop('render.blood');
      const shadow = { color: this.colors.groundShadow, tiers: groundShadowTiers(this.paletteId) };
      start('render.props'); drawProps(g, this.propImages, bodies, state.items || [], view, shadow); stop('render.props');
      drawOpenedTrunks(fixed, this.usePoints, knownTrunks, view, this.openBoots);
      drawStationLights(fixed, map.stations, state.litStations, view);
      start('render.cases'); drawContainers(this.caseImages, bodies, view, shadow, this.colors); stop('render.cases');
      start('render.gates'); drawGates(this.gateImages, fogged ? this.rememberedGates : state.gates, view, shadow, this.colors); stop('render.gates');
      start('render.items'); drawItems(foreground, this.pickupImages, state.items, itemBodies, view, shadow, this.colors); stop('render.items');
      start('render.sensors'); drawSensors(fixed, this.sensorImages, map.sensors, view, this.colors, trapRules); stop('render.sensors');
      start('render.exits'); drawExits(fixed, mapExits(map), this.spentExits, view); stop('render.exits');
      start('render.traps'); drawTraps(this.silk, foreground, this.trapImages, knownTraps, view, shadow, this.colors, trapRules); stop('render.traps');
      start('render.shots');
      drawShots(foreground, this.shots, view);
      drawBloodInFlight(foreground, this.bloodFlights, view);
      // Full replay frames include anonymous camera events. Only a playing
      // client's projection has selected the flashes belonging to its runner.
      drawEffects(foreground, state.effects, view, directed ? null : trapRules?.camera, this.attacks);
      drawHazard(fixed, state.hazardX, map);
      // Read from the frame's own record: a predicted copy of the player may not carry the latest cues.
      drawHeardCues(foreground, api.directed() ? [] : state.players.find(player => player.id === api.playerId())?.heard ?? [], state.tick, view);
      stop('render.shots');
      stop('render.world');
      start('render.actors'); this.drawActors(state, actorBodies, eye, viewer, fogged); stop('render.actors');
      stop('render.frame');
      endProfileFrame();
    }
  };
}
