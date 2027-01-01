import { compileSvg } from './svg-art.js';
export { HUD_ICONS, HUD_FRAME, HUD_PORTRAITS } from './hud-art.js';

// The art catalog (#1695 A8; 29.4.1 "SVG art"). An asset is what an artist makes: its SVG, the roles it paints
// and its level-of-detail record (E6). A binding is how the game uses an asset: which drawer draws it, on which
// plane, how it fits its footprint and what shadow it casts. One asset may serve several bindings. The catalog is
// JS until a non-code authoring tool writes it (A8); validation tests hold the split.

/** Asset fields: geometry, roles and origin, never placement. */
export const ASSET_FIELDS = Object.freeze(['svg', 'roles', 'lod']);
/** Binding fields: placement, never colour or geometry. */
export const BINDING_FIELDS = Object.freeze(['asset', 'drawer', 'plane', 'fit', 'shadow', 'params', 'overlay']);
/** The drawing planes (29.4 "Drawing planes"). Only ground objects cast a ground-sitting shadow (A4). */
export const PLANES = Object.freeze(['ground', 'ground-object', 'overhead']);
export const DRAWERS = Object.freeze(['point', 'polygon', 'run', 'overdraw']);

/**
 * How low rubble's skins are mixed (#1829). `patch` is about how far apart, in world units, the ground changes from one skin to another, so the
 * piles of one bank or one fallen building mostly match, and piles within `join` of each other always do. A pile that asks for a mix takes one of
 * its skins by position. `fallen` is a ruin's, and leaves out earth, which no building sheds.
 */
export const RUBBLE_MIXES = Object.freeze({
  mixed: Object.freeze({ patch: 420, join: 36, skins: Object.freeze(['slab', 'brick', 'earth', 'waste']) }),
  fallen: Object.freeze({ patch: 760, join: 36, skins: Object.freeze(['slab', 'brick', 'waste']) }),
});

/**
 * Assets. `svg` is the served path; `roles` lists the roles it paints. `lod` is the E6 record: the distant
 * marker's outer and inner colours as roles (`hollow: true` draws an outline-only marker for passable openings),
 * and an optional authored low-detail SVG (`svg`). The origin is the SVG's `#footprint` centre for a point asset.
 */
export const ART_ASSETS = Object.freeze({
  'charger-pad': { svg: '/assets/art/charger-pad.svg', roles: ['charger.body', 'charger.bolt'], lod: { outer: 'charger.body', inner: 'charger.bolt' } },
  'case-closed': { svg: '/assets/art/case-closed.svg', roles: ['case.body', 'case.edge', 'case.lid', 'case.latch'], lod: { outer: 'case.edge', inner: 'case.body' } },
  'case-starred-closed': { svg: '/assets/art/case-starred-closed.svg', roles: ['case.body', 'case.edge', 'case.lid', 'case.latch'], lod: { outer: 'case.latch', inner: 'case.body' } },
  'case-open': { svg: '/assets/art/case-open.svg', roles: ['case.body', 'case.edge', 'case.inner', 'case.lid'], lod: { outer: 'case.edge', inner: 'case.inner' } },
  'polygon-plain': { svg: '/assets/art/polygon-plain.svg', roles: ['surface', 'surface.outline', 'highlight'], lod: { outer: 'surface.outline', inner: 'surface' } },
  'wall-building': { svg: '/assets/art/wall-building.svg', roles: ['surface', 'surface.outline', 'surface.accent', 'surface.focal'], lod: { outer: 'surface.outline', inner: 'surface' } },
  'wall-ruin': { svg: '/assets/art/wall-ruin.svg', roles: ['surface', 'surface.accent', 'surface.focal'], lod: { outer: 'surface.accent', inner: 'surface' } },
  'ground-surface': { svg: '/assets/art/ground-surface.svg', roles: ['surface'], lod: { outer: 'surface', inner: 'surface' } },
  'ground-curb': { svg: '/assets/art/ground-curb.svg', roles: ['surface', 'surface.outline'], lod: { outer: 'surface.outline', inner: 'surface' } },
  'ground-hazard': { svg: '/assets/art/ground-hazard.svg', roles: ['hazard.body', 'hazard.edge', 'hazard.stripe'], lod: { outer: 'hazard.edge', inner: 'hazard.body' } },
  'ground-void': { svg: '/assets/art/ground-void.svg', roles: ['theme.voidFill', 'theme.voidLine', 'theme.shadow', 'theme.voidRim', 'theme.outline', 'theme.voidEdge'], lod: { outer: 'theme.outline', inner: 'theme.voidFill' } },
  'fence-plain': { svg: '/assets/art/fence-plain.svg', roles: ['backing', 'material', 'material.edge', 'material.light'], lod: { outer: 'material.edge', inner: 'material' } },
  'fence-depot': { svg: '/assets/art/fence-depot.svg', roles: ['material', 'material.dark', 'material.light'], lod: { outer: 'material.light', inner: 'material.dark' } },
  'run-pipe': { svg: '/assets/art/run-pipe.svg', roles: ['surface', 'surface.outline', 'surface.accent'], lod: { outer: 'surface.outline', inner: 'surface' } },
  'run-hedge': { svg: '/assets/art/run-hedge.svg', roles: ['surface', 'surface.accent'], lod: { outer: 'surface.accent', inner: 'surface' } },
  'run-ruin': { svg: '/assets/art/run-ruin.svg', roles: ['surface', 'surface.accent'], lod: { outer: 'surface.accent', inner: 'surface' } },
  'run-trim': { svg: '/assets/art/run-trim.svg', roles: ['material'], lod: { outer: 'material', inner: 'material' } },
  'gate-door-closed': { svg: '/assets/art/gate-door-closed.svg', roles: ['gate.door.fill', 'gate.door.edge', 'gate.door.detail'], lod: { outer: 'gate.door.edge', inner: 'gate.door.fill' } },
  'gate-door-open': { svg: '/assets/art/gate-door-open.svg', roles: ['gate.door.fill', 'gate.door.edge', 'gate.door.detail'], lod: { shape: 'jambs', outer: 'gate.door.edge', inner: 'gate.door.detail', hollow: true } },
  'gate-exit-closed': { svg: '/assets/art/gate-exit-closed.svg', roles: ['gate.exit.body', 'gate.exit.edge'], lod: { outer: 'gate.exit.edge', inner: 'gate.exit.body' } },
  'gate-exit-unknown': { svg: '/assets/art/gate-exit-unknown.svg', roles: ['gate.exit.body', 'gate.exit.edge', 'gate.exit.veil', 'gate.exit.mark'], lod: { outer: 'gate.exit.mark', inner: 'gate.exit.veil' } },
  'gate-exit-open': { svg: '/assets/art/gate-exit-open.svg', roles: ['gate.exit.open'], lod: { outer: 'gate.exit.open', inner: 'gate.exit.open', hollow: true } },
  'trap-mine': { svg: '/assets/art/trap-mine.svg', roles: ['trap.hull', 'trap.outline', 'trap.mine.ring', 'trap.metal', 'trap.mine.core'], lod: { outer: 'trap.mine.ring', inner: 'trap.hull' } },
  'trap-spider': { svg: '/assets/art/trap-spider.svg', roles: ['trap.spider.leg', 'trap.spider.body', 'trap.outline', 'trap.spider.eye'], lod: { outer: 'trap.spider.eye', inner: 'trap.spider.body' } },
  'trap-hatch': { svg: '/assets/art/trap-hatch.svg', roles: ['trap.hull', 'trap.outline', 'trap.turret.well', 'trap.metal.dark'], lod: { outer: 'trap.outline', inner: 'trap.metal.dark' } },
  'trap-turret-base': { svg: '/assets/art/trap-turret-base.svg', roles: ['trap.hull', 'trap.outline', 'trap.turret.strut', 'trap.turret.well', 'trap.turret.ring'], lod: { outer: 'trap.turret.ring', inner: 'trap.hull' } },
  'trap-turret-barrel': { svg: '/assets/art/trap-turret-barrel.svg', roles: ['trap.metal', 'trap.outline', 'trap.metal.light', 'trap.metal.dark'], lod: { outer: 'trap.metal', inner: 'trap.metal.dark' } },
  'trap-flame-base': { svg: '/assets/art/trap-flame-base.svg', roles: ['trap.hull', 'trap.outline', 'trap.turret.strut', 'trap.turret.well'], lod: { outer: 'trap.turret.ring', inner: 'trap.hull' } },
  'trap-flame-nozzle': { svg: '/assets/art/trap-flame-nozzle.svg', roles: ['trap.metal.dark', 'trap.outline', 'trap.turret.strut', 'trap.turret.well', 'trap.metal'], lod: { outer: 'trap.metal', inner: 'trap.metal.dark' } },
  'concrete-barrier': { svg: '/assets/art/concrete-barrier.svg', roles: ['surface', 'surface.accent', 'surface.outline'], lod: { outer: 'surface.outline', inner: 'surface' } },
  'sensor-node': { svg: '/assets/art/sensor-node.svg', roles: ['sensor.body', 'sensor.ring', 'sensor.core'], lod: { outer: 'sensor.ring', inner: 'sensor.body' } },
  'prop-circle-fill': { svg: '/assets/art/prop-circle-fill.svg', roles: ['prop.tint', 'prop.shade'], lod: { shape: 'ellipse', compact: 'body', outer: 'prop.tint', inner: 'prop.tint' } },
  'prop-circle-rim': { svg: '/assets/art/prop-circle-rim.svg', roles: ['prop.tint'], lod: { shape: 'ellipse', outer: 'prop.tint', inner: 'prop.tint', hollow: true } },
  'prop-box-fill': { svg: '/assets/art/prop-box-fill.svg', roles: ['prop.tint', 'prop.shade'], lod: { compact: 'body', outer: 'prop.tint', inner: 'prop.tint' } },
  'prop-box-rim': { svg: '/assets/art/prop-box-rim.svg', roles: ['prop.tint'], lod: { outer: 'prop.tint', inner: 'prop.tint', hollow: true } },
  'pickup-badge': { svg: '/assets/art/pickup-badge.svg', roles: ['pickup.badge.fill', 'pickup.badge.border'], lod: { outer: 'pickup.badge.border', inner: 'pickup.badge.fill' } },
  'pickup-pistol': { svg: '/assets/art/pickup-pistol.svg', roles: ['pickup.gun.body', 'pickup.gun.dark', 'pickup.gun.trim', 'pickup.outline', 'pickup.tier'], lod: { outer: 'pickup.tier', inner: 'pickup.kind' } },
  'pickup-rifle': { svg: '/assets/art/pickup-rifle.svg', roles: ['pickup.gun.body', 'pickup.gun.dark', 'pickup.gun.trim', 'pickup.outline', 'pickup.tier'], lod: { outer: 'pickup.tier', inner: 'pickup.kind' } },
  'pickup-shotgun': { svg: '/assets/art/pickup-shotgun.svg', roles: ['pickup.gun.body', 'pickup.gun.dark', 'pickup.gun.trim', 'pickup.outline', 'pickup.tier'], lod: { outer: 'pickup.tier', inner: 'pickup.kind' } },
  'pickup-smg': { svg: '/assets/art/pickup-smg.svg', roles: ['pickup.gun.body', 'pickup.gun.dark', 'pickup.gun.trim', 'pickup.outline', 'pickup.tier'], lod: { outer: 'pickup.tier', inner: 'pickup.kind' } },
  'pickup-ammo-pistol': { svg: '/assets/art/pickup-ammo-pistol.svg', roles: ['pickup.ammo.tip', 'pickup.ammo.casing', 'pickup.ammo.rim', 'pickup.ammo.highlight', 'pickup.outline'], lod: { outer: 'pickup.badge.border', inner: 'pickup.lod.inner' } },
  'pickup-ammo-automatic': { svg: '/assets/art/pickup-ammo-automatic.svg', roles: ['pickup.ammo.tip', 'pickup.ammo.casing', 'pickup.ammo.rim', 'pickup.ammo.highlight', 'pickup.outline'], lod: { outer: 'pickup.badge.border', inner: 'pickup.lod.inner' } },
  'pickup-ammo-shotgun': { svg: '/assets/art/pickup-ammo-shotgun.svg', roles: ['pickup.ammo.shell', 'pickup.ammo.casing', 'pickup.ammo.rim', 'pickup.ammo.shellLight', 'pickup.ammo.shellShade', 'pickup.outline'], lod: { outer: 'pickup.badge.border', inner: 'pickup.lod.inner' } },
  'pickup-cell': { svg: '/assets/art/pickup-cell.svg', roles: ['pickup.cell.body', 'pickup.cell.well', 'pickup.cell.bolt', 'pickup.cell.trim', 'pickup.outline'], lod: { outer: 'pickup.kind', inner: 'pickup.badge.fill' } },
  'pickup-medkit': { svg: '/assets/art/pickup-medkit.svg', roles: ['pickup.med.case', 'pickup.med.cross', 'pickup.med.glint', 'pickup.outline'], lod: { outer: 'pickup.kind', inner: 'pickup.badge.fill' } },
  'pickup-bandage': { svg: '/assets/art/pickup-bandage.svg', roles: ['pickup.med.case', 'pickup.bandage.pad', 'pickup.med.glint', 'pickup.outline'], lod: { outer: 'pickup.badge.border', inner: 'pickup.lod.inner' } },
  'pickup-shield-projector': { svg: '/assets/art/pickup-shield-projector.svg', roles: ['pickup.tool'], lod: { outer: 'pickup.kind', inner: 'pickup.badge.fill' } },
  'pickup-stun-pulse': { svg: '/assets/art/pickup-stun-pulse.svg', roles: ['pickup.tool'], lod: { outer: 'pickup.kind', inner: 'pickup.badge.fill' } },
  'pickup-dash': { svg: '/assets/art/pickup-dash.svg', roles: ['pickup.tool'], lod: { outer: 'pickup.kind', inner: 'pickup.badge.fill' } },
  'pickup-explosive-grenade': { svg: '/assets/art/pickup-explosive-grenade.svg', roles: ['pickup.tool'], lod: { outer: 'pickup.kind', inner: 'pickup.badge.fill' } },
  'pickup-flashbang': { svg: '/assets/art/pickup-flashbang.svg', roles: ['pickup.tool'], lod: { outer: 'pickup.kind', inner: 'pickup.badge.fill' } },
  'pickup-concussion-grenade': { svg: '/assets/art/pickup-concussion-grenade.svg', roles: ['pickup.tool'], lod: { outer: 'pickup.kind', inner: 'pickup.badge.fill' } },
  'pickup-throwing-star': { svg: '/assets/art/pickup-throwing-star.svg', roles: ['pickup.tool'], lod: { outer: 'pickup.kind', inner: 'pickup.badge.fill' } },
  'pickup-grappling-hook': { svg: '/assets/art/pickup-grappling-hook.svg', roles: ['pickup.tool'], lod: { outer: 'pickup.kind', inner: 'pickup.badge.fill' } },
  'pickup-access': { svg: '/assets/art/pickup-access.svg', roles: ['pickup.kind'], lod: { outer: 'pickup.kind', inner: 'pickup.badge.fill' } },
  'pickup-unknown': { svg: '/assets/art/pickup-unknown.svg', roles: ['pickup.kind'], lod: { outer: 'pickup.kind', inner: 'pickup.badge.fill' } },
  'roof': { svg: '/assets/art/roof.svg', roles: ['roof.fill', 'roof.eave', 'roof.rim', 'roof.ridge'], lod: { outer: 'roof.rim', inner: 'roof.fill' } },
  'masonry-break': { svg: '/assets/art/masonry-break.svg', roles: ['masonry', 'masonry.light', 'masonry.shade', 'masonry.contour', 'masonry.scree', 'masonry.scree.dark'], lod: { outer: 'masonry.contour', inner: 'masonry' } },
  'rubble-skins': { svg: '/assets/art/rubble-skins.svg', roles: ['rubble.concrete', 'rubble.concrete.light', 'rubble.concrete.shade', 'rubble.concrete.dark', 'rubble.brick', 'rubble.brick.light', 'rubble.brick.shade', 'rubble.earth', 'rubble.earth.light', 'rubble.earth.shade', 'rubble.wood', 'rubble.wood.shade', 'rubble.steel', 'rubble.steel.light', 'rubble.rust', 'rubble.contour'], lod: { outer: 'rubble.contour', inner: 'rubble.concrete' } },
  'roof-torn': { svg: '/assets/art/roof-torn.svg', roles: ['roof.fill', 'roof.torn.edge', 'roof.batten', 'theme.outline'], lod: { outer: 'roof.torn.edge', inner: 'roof.fill' } },
  'roof-vent': { svg: '/assets/art/roof-vent.svg', roles: ['roof.vent', 'roof.vent.frame', 'roof.vent.slat'], lod: { outer: 'roof.vent.frame', inner: 'roof.vent' } },
  'roof-sign': { svg: '/assets/art/roof-sign.svg', roles: ['sign.backing', 'sign.face', 'sign.stripe'], lod: { outer: 'sign.backing', inner: 'sign.face' } },
  'derelict-car': { svg: '/assets/art/derelict-car.svg', roles: ['car.tyre', 'car.enamel', 'car.glass', 'car.bumper'], lod: { outer: 'car.tyre', inner: 'car.enamel' } },
  'car-hatchback': { svg: '/assets/art/car-hatchback.svg', roles: ['car.tyre', 'material', 'material.light', 'material.dark', 'car.glass', 'car.bumper', 'car.enamel'], lod: { outer: 'car.tyre', inner: 'material' } },
  'car-sedan': { svg: '/assets/art/car-sedan.svg', roles: ['car.tyre', 'material', 'material.light', 'material.dark', 'car.glass', 'car.bumper', 'car.enamel'], lod: { outer: 'car.tyre', inner: 'material' } },
  'car-pickup': { svg: '/assets/art/car-pickup.svg', roles: ['car.tyre', 'material', 'material.light', 'material.dark', 'car.glass', 'car.bumper', 'car.enamel'], lod: { outer: 'car.tyre', inner: 'material' } },
  'car-van': { svg: '/assets/art/car-van.svg', roles: ['car.tyre', 'material', 'material.light', 'material.dark', 'car.glass', 'car.bumper', 'car.enamel'], lod: { outer: 'car.tyre', inner: 'material' } },
  'car-open-hatchback': { svg: '/assets/art/car-open-hatchback.svg', roles: ['car.tyre', 'material', 'material.dark', 'car.glass', 'car.bumper'], lod: { outer: 'car.tyre', inner: 'material.dark' } },
  'car-open-sedan': { svg: '/assets/art/car-open-sedan.svg', roles: ['car.tyre', 'material', 'material.light', 'material.dark', 'car.bumper'], lod: { outer: 'car.tyre', inner: 'material.dark' } },
  'car-open-pickup': { svg: '/assets/art/car-open-pickup.svg', roles: ['car.tyre', 'material', 'material.light', 'material.dark', 'car.bumper'], lod: { outer: 'car.tyre', inner: 'material.dark' } },
  'car-open-van': { svg: '/assets/art/car-open-van.svg', roles: ['car.tyre', 'material', 'material.dark', 'car.bumper'], lod: { outer: 'car.tyre', inner: 'material.dark' } },
  'bed-made': { svg: '/assets/art/bed-made.svg', roles: ['furniture.ink', 'furniture.steel.light', 'furniture.steel', 'furniture.linen', 'furniture.linen.shade', 'material', 'material.light', 'material.dark'], lod: { outer: 'furniture.ink', inner: 'material' } },
  'bed-slept': { svg: '/assets/art/bed-slept.svg', roles: ['furniture.ink', 'furniture.steel.light', 'furniture.steel', 'furniture.linen', 'furniture.linen.shade', 'material', 'material.light', 'material.dark'], lod: { outer: 'furniture.ink', inner: 'material' } },
  'bed-stripped': { svg: '/assets/art/bed-stripped.svg', roles: ['furniture.ink', 'furniture.steel.light', 'furniture.steel', 'furniture.linen', 'furniture.linen.shade', 'material', 'material.light', 'material.dark'], lod: { outer: 'furniture.ink', inner: 'material' } },
  'lockers-shut': { svg: '/assets/art/lockers-shut.svg', roles: ['furniture.ink', 'material', 'material.light', 'material.dark'], lod: { outer: 'furniture.ink', inner: 'material' } },
  'lockers-open': { svg: '/assets/art/lockers-open.svg', roles: ['furniture.ink', 'material.light', 'material', 'material.dark', 'furniture.linen', 'furniture.seat'], lod: { outer: 'furniture.ink', inner: 'material' } },
  'lockers-dented': { svg: '/assets/art/lockers-dented.svg', roles: ['furniture.ink', 'material', 'material.light', 'material.dark', 'furniture.linen.shade'], lod: { outer: 'furniture.ink', inner: 'material' } },
  'desk-computer': { svg: '/assets/art/desk-computer.svg', roles: ['furniture.ink', 'furniture.seat', 'material.dark', 'material', 'furniture.linen.shade', 'furniture.screen', 'furniture.linen'], lod: { outer: 'furniture.ink', inner: 'material' } },
  'desk-paperwork': { svg: '/assets/art/desk-paperwork.svg', roles: ['furniture.ink', 'furniture.seat', 'material.dark', 'material', 'furniture.linen', 'furniture.linen.shade'], lod: { outer: 'furniture.ink', inner: 'material' } },
  'desk-ransacked': { svg: '/assets/art/desk-ransacked.svg', roles: ['furniture.ink', 'furniture.seat', 'material.dark', 'material', 'furniture.linen', 'furniture.linen.shade'], lod: { outer: 'furniture.ink', inner: 'material' } },
  'table-bare': { svg: '/assets/art/table-bare.svg', roles: ['furniture.ink', 'material.dark', 'material', 'material.light'], lod: { outer: 'furniture.ink', inner: 'material' } },
  'table-meal': { svg: '/assets/art/table-meal.svg', roles: ['furniture.ink', 'material.dark', 'material', 'furniture.linen', 'furniture.linen.shade', 'furniture.steel.light'], lod: { outer: 'furniture.ink', inner: 'material' } },
  'table-cards': { svg: '/assets/art/table-cards.svg', roles: ['furniture.ink', 'material.dark', 'material', 'furniture.linen', 'furniture.linen.shade', 'furniture.steel.light'], lod: { outer: 'furniture.ink', inner: 'material' } },
  'shelves-boxes': { svg: '/assets/art/shelves-boxes.svg', roles: ['furniture.ink', 'material', 'material.dark', 'furniture.linen', 'furniture.linen.shade', 'furniture.steel.light', 'material.light'], lod: { outer: 'furniture.ink', inner: 'material' } },
  'shelves-tins': { svg: '/assets/art/shelves-tins.svg', roles: ['furniture.ink', 'material', 'material.dark', 'furniture.steel.light', 'furniture.linen', 'furniture.linen.shade', 'material.light'], lod: { outer: 'furniture.ink', inner: 'material' } },
  'shelves-sparse': { svg: '/assets/art/shelves-sparse.svg', roles: ['furniture.ink', 'material', 'material.dark', 'furniture.linen', 'furniture.linen.shade', 'furniture.steel.light', 'material.light'], lod: { outer: 'furniture.ink', inner: 'material' } },
  'crane-tracks': { svg: '/assets/art/crane-tracks.svg', roles: ['crane.steel', 'crane.paint', 'crane.light', 'crane.glass'], lod: { outer: 'crane.steel', inner: 'crane.paint' } },
  'crane-boom': { svg: '/assets/art/crane-boom.svg', roles: ['crane.steel', 'crane.paint', 'crane.light'], lod: { outer: 'crane.steel', inner: 'crane.paint' } },
  'tree-canopy': { svg: '/assets/art/tree-canopy.svg', roles: ['canopy.shade', 'canopy.mid', 'canopy.light'], lod: { outer: 'canopy.shade', inner: 'canopy.mid' } },
  'mark-impact-crater': { svg: '/assets/art/mark-impact-crater.svg', roles: ['mark.crater.halo', 'mark.crater.basin', 'mark.crater.core', 'mark.crater.streak'], lod: { outer: 'mark.crater.halo', inner: 'mark.crater.core' } },
  'mark-patch-repair': { svg: '/assets/art/mark-patch-repair.svg', roles: ['mark.patch.fill', 'mark.patch.seam'], lod: { outer: 'mark.patch.seam', inner: 'mark.patch.fill' } },
  'mark-pavement-crack': { svg: '/assets/art/mark-pavement-crack.svg', roles: ['mark.crack.chip', 'mark.crack.line'], lod: { outer: 'mark.crack.line', inner: 'mark.crack.chip' } },
  'mark-vegetation-patch': { svg: '/assets/art/mark-vegetation-patch.svg', roles: ['mark.veg.base', 'mark.veg.shade', 'mark.veg.light'], lod: { outer: 'mark.veg.shade', inner: 'mark.veg.base' } },
  'mark-drain-stain': { svg: '/assets/art/mark-drain-stain.svg', roles: ['mark.stain.outer', 'mark.stain.core'], lod: { outer: 'mark.stain.outer', inner: 'mark.stain.core' } },
  'mark-floor-stain': { svg: '/assets/art/mark-floor-stain.svg', roles: ['mark.stain.outer', 'mark.stain.core'], lod: { outer: 'mark.stain.outer', inner: 'mark.stain.core' } },
  'mark-faded-panel': { svg: '/assets/art/mark-faded-panel.svg', roles: ['mark.panel.faded', 'mark.panel.base'], lod: { outer: 'mark.panel.faded', inner: 'mark.panel.base' } },
  'mark-scorch-group': { svg: '/assets/art/mark-scorch-group.svg', roles: ['mark.scorch.ash', 'mark.scorch.soot', 'mark.scorch.ember'], lod: { outer: 'mark.scorch.ash', inner: 'mark.scorch.soot' } },
  'decal-window': { svg: '/assets/art/decal-window.svg', roles: ['decal.window'], lod: { outer: 'decal.window', inner: 'decal.window' } },
  'decal-window-broken': { svg: '/assets/art/decal-window-broken.svg', roles: ['decal.glass', 'decal.glass.light'], lod: { outer: 'decal.glass.light', inner: 'decal.glass' } },
  'awning': { svg: '/assets/art/awning.svg', roles: ['material', 'awning.return', 'awning.stripe', 'material.dark'], lod: { outer: 'material.dark', inner: 'material' } },
  'decal-door-hut': { svg: '/assets/art/decal-door-hut.svg', roles: ['decal.door.hut.base', 'decal.door.hut.inner'], lod: { outer: 'decal.door.hut.base', inner: 'decal.door.hut.inner' } },
  'freight-hinge': { svg: '/assets/art/freight-hinge.svg', roles: ['freight.hinge.steel', 'freight.hinge.glint'], lod: { outer: 'freight.hinge.steel', inner: 'freight.hinge.glint' } },
  'decal-door-freight': { svg: '/assets/art/decal-door-freight.svg', roles: ['decal.door.freight.yellow', 'decal.door.freight.black'], lod: { outer: 'decal.door.freight.black', inner: 'decal.door.freight.yellow' } },
  'decal-door-depot': { svg: '/assets/art/decal-door-depot.svg', roles: ['decal.door.depot.base', 'decal.door.depot.stripe'], lod: { outer: 'decal.door.depot.base', inner: 'decal.door.depot.stripe' } },
  'decal-door-compound': { svg: '/assets/art/decal-door-compound.svg', roles: ['decal.door.compound.base', 'decal.door.compound.lip', 'decal.door.compound.glint'], lod: { outer: 'decal.door.compound.lip', inner: 'decal.door.compound.base' } },
  'decal-door-plain': { svg: '/assets/art/decal-door-plain.svg', roles: ['decal.door.plain', 'decal.door.plain.tread'], lod: { outer: 'decal.door.plain', inner: 'decal.door.plain' } },
});

/**
 * Bindings, keyed by what the game draws. `fit` is `footprint` (the art at its authored size about the anchor),
 * `body` (the art's `#footprint` fitted to the body's box), `outline` (a polygon's own), `path` (a run's), or for an overdraw
 * `end` (over a wall's end), `scatter` (loose, past it) or `edge` (along a line).
 * `shadow` is `{ tier }` naming a height tier (`prop`, `wall`, `roof`, #1721), or null when it casts nothing.
 * `overlay` marks secondary parts layered over a shadow-casting base so they cast no duplicate shadow.
 * `params` sets numbers the drawer takes from the binding, and overrides ones it extracts from the SVG (the hybrid,
 * `public/art-params.js`): a run's `spacing`, the most between posts, and its nominal `thickness`.
 */
/** Each furniture piece's drawings, by variant. */
export const FURNITURE_BINDINGS = Object.freeze({
  bed: ['bed.made', 'bed.slept', 'bed.stripped'],
  lockers: ['lockers.shut', 'lockers.open', 'lockers.dented'],
  desk: ['desk.computer', 'desk.paperwork', 'desk.ransacked'],
  table: ['table.bare', 'table.meal', 'table.cards'],
  shelves: ['shelves.boxes', 'shelves.tins', 'shelves.sparse'],
});
export const ART_BINDINGS = Object.freeze({
  charger: { asset: 'charger-pad', drawer: 'point', plane: 'ground', fit: 'footprint', shadow: null },
  'container.closed': { asset: 'case-closed', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'container.starred-case.closed': { asset: 'case-starred-closed', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'container.open': { asset: 'case-open', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'gate.door.closed': { asset: 'gate-door-closed', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'gate.door.open': { asset: 'gate-door-open', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: null },
  'gate.exit.closed': { asset: 'gate-exit-closed', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'gate.exit.unknown': { asset: 'gate-exit-unknown', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'gate.exit.open': { asset: 'gate-exit-open', drawer: 'point', plane: 'ground', fit: 'body', shadow: null },
  'trap.mine': { asset: 'trap-mine', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'trap.spider': { asset: 'trap-spider', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: { tier: 'prop' } },
  'trap.hatch': { asset: 'trap-hatch', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'trap.turret.base': { asset: 'trap-turret-base', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: { tier: 'prop' } },
  'trap.turret.barrel': { asset: 'trap-turret-barrel', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null, overlay: true },
  'trap.flame.base': { asset: 'trap-flame-base', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: { tier: 'prop' } },
  'trap.flame.nozzle': { asset: 'trap-flame-nozzle', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null, overlay: true },
  'obstacle.concrete-barrier': { asset: 'concrete-barrier', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'sensor.node': { asset: 'sensor-node', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'prop.circle': { asset: 'prop-circle-fill', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'prop.circle.rim': { asset: 'prop-circle-rim', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: null, overlay: true },
  'prop.box': { asset: 'prop-box-fill', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'prop.box.rim': { asset: 'prop-box-rim', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: null, overlay: true },
  'pickup.badge': { asset: 'pickup-badge', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'pickup.pistol': { asset: 'pickup-pistol', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'pickup.rifle': { asset: 'pickup-rifle', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'pickup.shotgun': { asset: 'pickup-shotgun', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'pickup.smg': { asset: 'pickup-smg', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'pickup.ammo.pistol': { asset: 'pickup-ammo-pistol', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'pickup.ammo.automatic': { asset: 'pickup-ammo-automatic', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'pickup.ammo.shotgun': { asset: 'pickup-ammo-shotgun', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'pickup.cell': { asset: 'pickup-cell', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'pickup.med': { asset: 'pickup-medkit', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'pickup.bandage': { asset: 'pickup-bandage', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'pickup.tool.shield-projector': { asset: 'pickup-shield-projector', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'pickup.tool.stun-pulse': { asset: 'pickup-stun-pulse', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'pickup.tool.dash': { asset: 'pickup-dash', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'pickup.tool.explosive-grenade': { asset: 'pickup-explosive-grenade', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'pickup.tool.flashbang': { asset: 'pickup-flashbang', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'pickup.tool.concussion-grenade': { asset: 'pickup-concussion-grenade', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'pickup.tool.throwing-star': { asset: 'pickup-throwing-star', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'pickup.tool.grappling-hook': { asset: 'pickup-grappling-hook', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'pickup.access': { asset: 'pickup-access', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  'pickup.unknown': { asset: 'pickup-unknown', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: null },
  // Generated convex obstacles (`points`), drawn from their own outline.
  'polygon.plain': { asset: 'polygon-plain', drawer: 'polygon', plane: 'ground-object', fit: 'outline', shadow: { tier: 'prop' } },
  'wall.building': { asset: 'wall-building', drawer: 'polygon', plane: 'ground-object', fit: 'outline', shadow: { tier: 'wall' } },
  'rubble.low': { asset: 'wall-ruin', drawer: 'polygon', plane: 'ground-object', fit: 'outline', shadow: { tier: 'prop' } },
  'wall.ruin': { asset: 'wall-ruin', drawer: 'polygon', plane: 'ground-object', fit: 'outline', shadow: { tier: 'wall' } },
  'floor': { asset: 'ground-surface', drawer: 'polygon', plane: 'ground', fit: 'outline', shadow: null },
  'paving': { asset: 'ground-surface', drawer: 'polygon', plane: 'ground', fit: 'outline', shadow: null },
  'paving.curb': { asset: 'ground-curb', drawer: 'polygon', plane: 'ground', fit: 'outline', shadow: null },
  'hazard': { asset: 'ground-hazard', drawer: 'polygon', plane: 'ground', fit: 'outline', shadow: null, params: { 'pattern.repeat': 22, 'pattern.inset': 11 } },
  'void': { asset: 'ground-void', drawer: 'polygon', plane: 'ground', fit: 'outline', shadow: null, params: { 'pattern.repeat': 48 } },
  // Run skins, selected first by drawing family, then by theme.
  'run.plain': { asset: 'fence-plain', drawer: 'run', plane: 'ground-object', fit: 'path', shadow: { tier: 'prop' }, params: { spacing: 80 } },
  // Tall chain-link: a post every three 40-unit segments (Corey, 2026-12-08).
  'run.depot': { asset: 'fence-depot', drawer: 'run', plane: 'ground-object', fit: 'path', shadow: { tier: 'prop' }, params: { spacing: 120 } },
  'run.pipe': { asset: 'run-pipe', drawer: 'run', plane: 'ground-object', fit: 'path', shadow: { tier: 'prop' } },
  'run.hedge': { asset: 'run-hedge', drawer: 'run', plane: 'ground-object', fit: 'path', shadow: { tier: 'prop' } },
  'run.ruin': { asset: 'run-ruin', drawer: 'run', plane: 'ground-object', fit: 'path', shadow: { tier: 'wall' } },
  'run.trim': { asset: 'run-trim', drawer: 'run', plane: 'ground', fit: 'path', shadow: null },
  // Roofs, canopies, wear/scar marks, and door/window decals (#1702).
  'roof': { asset: 'roof', drawer: 'polygon', plane: 'overhead', fit: 'outline', shadow: null, params: { 'pattern.repeat': 24, 'pattern.inset': 0 } },
  // Rubble skins (#1829). `rubble.<skin>` takes the parts named `<skin>-…` in the sheet. `big` and `small` are the pieces heaped on a pile: the
  // ground each has, their radii and how close they lie. `crest.share` is how far in towards the middle the raised part starts.
  'rubble.slab': { asset: 'rubble-skins', drawer: 'overdraw', plane: 'ground-object', fit: 'outline', shadow: null, overlay: true, params: { 'crest.share': 0.3, 'big.per': 560, 'big.min': 8, 'big.max': 15, 'big.lean': 1, 'big.apart': 0.95, 'small.per': 520, 'small.min': 2.6, 'small.max': 4.4, 'small.lean': 1, 'small.apart': 1.1 } },
  'rubble.brick': { asset: 'rubble-skins', drawer: 'overdraw', plane: 'ground-object', fit: 'outline', shadow: null, overlay: true, params: { 'crest.share': 0.3, 'big.per': 720, 'big.min': 11, 'big.max': 12.5, 'big.lean': 1, 'big.apart': 1, 'small.per': 620, 'small.min': 5.4, 'small.max': 6, 'small.lean': 1, 'small.apart': 1.05 } },
  'rubble.earth': { asset: 'rubble-skins', drawer: 'overdraw', plane: 'ground-object', fit: 'outline', shadow: null, overlay: true, params: { 'crest.share': 0.36, 'big.per': 620, 'big.min': 4.5, 'big.max': 7.5, 'big.lean': 1, 'big.apart': 1.6, 'small.per': 300, 'small.min': 1.8, 'small.max': 3, 'small.lean': 1, 'small.apart': 1.6 } },
  'rubble.waste': { asset: 'rubble-skins', drawer: 'overdraw', plane: 'ground-object', fit: 'outline', shadow: null, overlay: true, params: { 'crest.share': 0.3, 'big.per': 560, 'big.min': 10, 'big.max': 15, 'big.lean': 1, 'big.apart': 0.8, 'small.per': 560, 'small.min': 3, 'small.max': 4.8, 'small.lean': 1, 'small.apart': 1.05 } },
  // Broken masonry (#1830). Lengths are world units, and sizes are radii. The parts and their contracts are in the SVG.
  'break.end': { asset: 'masonry-break', drawer: 'overdraw', plane: 'ground-object', fit: 'end', shadow: { tier: 'prop' }, params: { 'cut.depth': 4, 'cut.share': 0.25, 'rubble.blend': 0.5 } },
  'break.scatter': { asset: 'masonry-break', drawer: 'overdraw', plane: 'ground', fit: 'scatter', shadow: null, params: { count: 5, 'out.from': 1, 'out.to': 23, 'out.lean': 1.3, stray: 4, side: 2, fan: 0.35, 'size.min': 2, 'size.max': 4.5, 'size.lean': 2.2, 'chunk.from': 5, 'ground.blend': 0.3 } },
  'break.seam': { asset: 'masonry-break', drawer: 'overdraw', plane: 'ground-object', fit: 'edge', shadow: null, overlay: true, params: { rest: 5, step: 5, taper: 7.5, 'taper.least': 0.27, 'stone.share': 0.16, spread: 5, inward: 0.35, 'size.min': 3, 'size.max': 6.2, 'size.lean': 2.2, 'chunk.from': 4 } },
  'roof.torn': { asset: 'roof-torn', drawer: 'overdraw', plane: 'overhead', fit: 'edge', shadow: null },
  'roof.vent': { asset: 'roof-vent', drawer: 'point', plane: 'overhead', fit: 'footprint', shadow: null, params: { 'spacing.every': 3 } },
  'roof.sign': { asset: 'roof-sign', drawer: 'point', plane: 'overhead', fit: 'body', shadow: null },
  'car.body': { asset: 'derelict-car', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'car.hatchback': { asset: 'car-hatchback', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'car.sedan': { asset: 'car-sedan', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'car.pickup': { asset: 'car-pickup', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'car.van': { asset: 'car-van', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'car.open.hatchback': { asset: 'car-open-hatchback', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: null },
  'car.open.sedan': { asset: 'car-open-sedan', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: null },
  'car.open.pickup': { asset: 'car-open-pickup', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: null },
  'car.open.van': { asset: 'car-open-van', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: null },
  'bed.made': { asset: 'bed-made', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'bed.slept': { asset: 'bed-slept', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'bed.stripped': { asset: 'bed-stripped', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'lockers.shut': { asset: 'lockers-shut', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'lockers.open': { asset: 'lockers-open', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'lockers.dented': { asset: 'lockers-dented', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'desk.computer': { asset: 'desk-computer', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'desk.paperwork': { asset: 'desk-paperwork', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'desk.ransacked': { asset: 'desk-ransacked', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'table.bare': { asset: 'table-bare', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'table.meal': { asset: 'table-meal', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'table.cards': { asset: 'table-cards', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'shelves.boxes': { asset: 'shelves-boxes', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'shelves.tins': { asset: 'shelves-tins', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'shelves.sparse': { asset: 'shelves-sparse', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { tier: 'prop' } },
  'crane.tracks': { asset: 'crane-tracks', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: null },
  'crane.boom': { asset: 'crane-boom', drawer: 'point', plane: 'overhead', fit: 'body', shadow: null },
  'canopy': { asset: 'tree-canopy', drawer: 'point', plane: 'overhead', fit: 'body', shadow: null },
  'mark.impact-crater': { asset: 'mark-impact-crater', drawer: 'point', plane: 'ground', fit: 'body', shadow: null },
  'mark.patch-repair': { asset: 'mark-patch-repair', drawer: 'point', plane: 'ground', fit: 'body', shadow: null },
  'mark.pavement-crack': { asset: 'mark-pavement-crack', drawer: 'point', plane: 'ground', fit: 'body', shadow: null },
  'mark.vegetation-patch': { asset: 'mark-vegetation-patch', drawer: 'point', plane: 'ground', fit: 'body', shadow: null },
  'mark.drain-stain': { asset: 'mark-drain-stain', drawer: 'point', plane: 'ground', fit: 'body', shadow: null },
  'mark.floor-stain': { asset: 'mark-floor-stain', drawer: 'point', plane: 'ground', fit: 'body', shadow: null },
  'mark.faded-panel': { asset: 'mark-faded-panel', drawer: 'point', plane: 'ground', fit: 'body', shadow: null },
  'mark.scorch-group': { asset: 'mark-scorch-group', drawer: 'point', plane: 'ground', fit: 'body', shadow: null },
  'decal.window': { asset: 'decal-window', drawer: 'point', plane: 'ground', fit: 'body', shadow: null },
  // One repeat of a smashed window, laid end to end along the gap (#1835).
  'decal.window.broken': { asset: 'decal-window-broken', drawer: 'point', plane: 'ground', fit: 'body', shadow: null },
  // An awning hangs from its roof: it fades with it, and its shadow is part of the building's (11.2.3 panel 04).
  'decal.awning': { asset: 'awning', drawer: 'run', plane: 'overhead', fit: 'path', shadow: null },
  'decal.door.hut': { asset: 'decal-door-hut', drawer: 'point', plane: 'ground', fit: 'body', shadow: null },
  'freight.hinge': { asset: 'freight-hinge', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: null },
  'decal.door.freight': { asset: 'decal-door-freight', drawer: 'point', plane: 'ground', fit: 'body', shadow: null },
  'decal.door.depot': { asset: 'decal-door-depot', drawer: 'point', plane: 'ground', fit: 'body', shadow: null },
  'decal.door.compound': { asset: 'decal-door-compound', drawer: 'point', plane: 'ground', fit: 'body', shadow: null },
  'decal.door.plain': { asset: 'decal-door-plain', drawer: 'point', plane: 'ground', fit: 'body', shadow: null },
});

const RUN_SKINS = Object.freeze({
  fence: { skins: { plain: 'run.plain', depot: 'run.depot' } },
  pipe: { skins: { plain: 'run.pipe' }, accent: 'pipeEdge' },
  hedge: { skins: { plain: 'run.hedge' }, accent: 'outline' },
  ruin: { skins: { plain: 'run.ruin' }, accent: 'outline' },
  trim: { skins: { plain: 'run.trim' } },
});

const runFamily = kind => Object.hasOwn(RUN_SKINS, kind) ? RUN_SKINS[kind] : RUN_SKINS.fence;

/** Fall back to the plain skin of the run's own family. */
export function runBinding(kind, theme) {
  const { skins } = runFamily(kind);
  return ART_BINDINGS[Object.hasOwn(skins, theme) ? skins[theme] : skins.plain];
}


// What throws light back rather than only taking it (29.4.2 "Materials"), by obstacle kind and by the material its record names.
const KIND_FINISH = Object.freeze({ window: 'glass', container: 'metal', pipe: 'metal' }), MATERIAL_FINISH = Object.freeze({ metal: 'metal' });

/** An obstacle's glossy finish, `glass`, `paint` or `metal`, or null when it is matte. */
export function finishOf({ kind, appearance }) {
  if (appearance?.car) return 'paint';
  if (Object.hasOwn(KIND_FINISH, kind)) return KIND_FINISH[kind];
  return Object.hasOwn(MATERIAL_FINISH, appearance?.material) ? MATERIAL_FINISH[appearance.material] : null;
}

export const runAccent = kind => runFamily(kind).accent ?? 'wallLine';

/** The binding for a loot container's look: its variant's own, else the shared one for its state. */
export function containerBinding(variant, opened) {
  const state = opened ? 'open' : 'closed';
  return ART_BINDINGS[`container.${variant}.${state}`] ?? ART_BINDINGS[`container.${state}`];
}

/** The binding for a gate or door in its current open/stale/known state. */
export function gateBinding(gate) {
  if (gate.kind === 'door') return ART_BINDINGS[gate.open ? 'gate.door.open' : 'gate.door.closed'];
  if (gate.open) return ART_BINDINGS['gate.exit.open'];
  return ART_BINDINGS[gate.stale && !gate.known ? 'gate.exit.unknown' : 'gate.exit.closed'];
}

/** The binding for a ground pickup given canonical weapon type / ammo family, falling back to `pickup.unknown`. */
export function pickupBinding(item, { weaponType = item?.weaponType, ammoFamily = item?.family } = {}) {
  const id = item?.kind === 'weapon' ? `pickup.${weaponType}`
    : item?.kind === 'ammo' ? `pickup.ammo.${ammoFamily}`
    : item?.kind === 'tool' ? `pickup.tool.${item.tool}`
    : `pickup.${item?.kind}`;
  return ART_BINDINGS[id] ?? ART_BINDINGS['pickup.unknown'];
}

/** The binding for a door, window or awning decal, falling back to `decal.door.plain`. */
export function decalBinding(decal) {
  if (decal?.marks === 'awning') return ART_BINDINGS['decal.awning'];
  if (decal?.marks === 'window') return ART_BINDINGS[decal.theme === 'broken' ? 'decal.window.broken' : 'decal.window'];
  return ART_BINDINGS[`decal.door.${decal?.theme}`] ?? ART_BINDINGS['decal.door.plain'];
}

/**
 * Compile every asset from its SVG text, `textOf(asset id, served path)`. A file the compiler refuses throws
 * with the file and element named (E1). Returns a Map of asset id to `{ ...asset, art }`.
 */
export function compileCatalog(textOf, assets = ART_ASSETS) {
  const out = new Map();
  for (const [id, asset] of Object.entries(assets)) out.set(id, { ...asset, id, art: compileSvg(textOf(id, asset.svg), asset.svg) });
  return out;
}

// Only the drawn profile grows. Inventory and low-zoom markers use the SVG footprint.
export const GROUND_WEAPON = Object.freeze({ size: 36, pipY: 19 });

// Transit platform colors shared by arena art and its compact map marker.
export const TRANSIT_ART = Object.freeze({
  body: 0x274c57, edge: 0x9bd6e6,
  light: 0xffc458, lamp: 0xfff9c9, bezel: 0x563d2c,
});

// Minimap LOD. Use the bound world skin's reduced ink even when a binding
// changes skins. Dimensions here are in minimap pixels.
const reducedInk = (binding, layer) => ART_ASSETS[ART_BINDINGS[binding].asset].lod[layer];
export const MINIMAP_ART = Object.freeze({
  ground: { role: 'theme.ground' },
  void: { role: reducedInk('void', 'inner') },
  perimeter: { role: 'theme.voidEdge', lineWidth: 1.25 },
  hazard: { role: reducedInk('hazard', 'outer'), alpha: 0.53 },
  transit: { role: 'transit.edge', shape: 'box', width: 4, height: 4 },
  destination: { role: 'transit.edge', shape: 'ring', radius: 5 },
  next: { role: 'transit.edge', shape: 'ring', radius: 6, lineWidth: 2 },
  charger: { role: reducedInk('charger', 'inner'), shape: 'frame', width: 4, height: 4 },
  exit: { role: reducedInk('gate.exit.open', 'outer'), shape: 'frame', width: 6, height: 8, cross: 1, spentAlpha: 0.45 },
  self: { role: 'minimap.self', shape: 'dot', radius: 3.5 },
  gladiator: { role: 'minimap.gladiator', shape: 'dot', radius: 2 },
  contestant: { role: 'minimap.contestant', shape: 'dot', radius: 2 },
  spotted: { role: 'minimap.spotted', shape: 'dot', radius: 3.5, period: 1.2, pulses: 2, staticPhase: .2, inset: 6, expansion: 7, lineWidth: 2.2 },
  spottedRim: { role: 'minimap.spottedRim', lineWidth: 1.5 },
  heard: { role: 'minimap.heard', shape: 'ring', radius: 3, expansion: 5, lineWidth: 1.5, endAlpha: 0.3 },
});
