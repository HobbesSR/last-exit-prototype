// Client presentation resolver for static material, and wear/scars (29.4, 41.2). The map's light is `map-light.js`.
// Presentation only: resolves existing geometry records, optional appearance descriptors, and the
// viewer's art mode into material fills, structural edges, and a bounded list of decorative marks.
// Never allocates game IDs, consumes simulation RNG, modifies `shapeOf`, or reads dynamic state.

import { TRANSIT_ART } from './art-catalog.js';
import { DEFAULT_THEME, themeColors, mix, contrast, resolveColorExpression, resolveSwatchGroups, U, L, T, G } from './palette.js';
import { ROOF_FINISHES, expandBuildingStyle } from './building-styles.js';

export const APPEARANCE_RECIPE_VERSION = 2;

function materialSwatches({ U, L }) {
  return {
    // Urban foundations
    asphalt: U.nightAsphalt,
    nightAsphalt: U.nightAsphalt,
    slatePaving: mix(U.nightAsphalt, U.slateShadow, 0.45),
    slateShadow: U.slateShadow,
    concrete: U.coolConcrete,
    coolConcrete: U.coolConcrete,
    sidewalk: U.dirtySidewalk,
    dirtySidewalk: U.dirtySidewalk,
    warmMasonry: mix(U.weatheredBrick, L.weatheredCoral, 0.35),
    brick: U.weatheredBrick,
    weatheredBrick: U.weatheredBrick,
    stucco: U.dustyStucco,
    dustyStucco: U.dustyStucco,
    metal: U.oxidizedMetal,
    oxidizedMetal: U.oxidizedMetal,
    vegetation: U.urbanVegetation,
    urbanVegetation: U.urbanVegetation,
    structuralVoid: U.structuralVoid,

    // Legacy commercial colors
    storefrontTeal: L.storefrontTeal,
    weatheredCoral: L.weatheredCoral,
    awningsYellow: L.awningsYellow,
    oldSignRed: L.oldSignRed,
    dirtyCream: L.dirtyCream,
    fadedViolet: L.fadedViolet,
    motelTurquoise: L.motelTurquoise,
    oldAdvertBlue: L.oldAdvertBlue,
    fadedMint: L.fadedMint,
  };
}
export const MATERIAL_SWATCH = Object.freeze(materialSwatches({ U, L }));

function tintSwatches({ T, G }) {
  return {
    cobaltBlue: T.cobaltBlue,
    deepStageBlue: T.deepStageBlue,
    hotOrange: T.hotOrange,
    sodiumAmber: G.sodiumAmber,
    showtimeMagenta: T.showtimeMagenta,
    electricTurquoise: T.electricTurquoise,
    crimsonRose: T.crimsonRose,
    ultraviolet: T.ultraviolet,
    hotPink: T.hotPink,
    toxicLime: T.toxicLime,
    signalCyan: G.signalCyan,
    hazardRed: G.hazardRed,
    prizeGold: G.prizeGold,
    extractionMint: G.extractionMint,
    broadcastPink: G.broadcastPink,
  };
}
export const TINT_SWATCH = Object.freeze(tintSwatches({ T, G }));

/**
 * Resolve a material or tint name (`shared/appearance-names.ts`) to a colour, falling back to `fallback`.
 * A raw 24-bit integer is the legacy read path: map data names its colours (#1697), but an older
 * saved map or recording may still hold a number, so it is drawn rather than dropped.
 */
export function resolveSwatch(nameOrHex, fallback, overrides = {}) {
  if (overrides.swatches && Object.keys(overrides.swatches).length) {
    const groups = resolveSwatchGroups(overrides.swatches);
    const colors = { ...materialSwatches(groups), ...tintSwatches(groups) };
    if (Object.hasOwn(colors, nameOrHex)) return colors[nameOrHex];
  }
  if (typeof nameOrHex === 'number' && Number.isInteger(nameOrHex) && nameOrHex >= 0 && nameOrHex <= 0xffffff) {
    return nameOrHex;
  }
  if (typeof nameOrHex === 'string') {
    if (Object.keys(overrides).length && /^(#|mix\(|[ULTG]\.|urban\.|legacy\.|theatrical\.|gameplay\.)/.test(nameOrHex)) return resolveColorExpression(nameOrHex, overrides.swatches);
    if (Object.hasOwn(MATERIAL_SWATCH, nameOrHex)) return MATERIAL_SWATCH[nameOrHex];
    if (Object.hasOwn(TINT_SWATCH, nameOrHex)) return TINT_SWATCH[nameOrHex];
  }
  return fallback;
}

/**
 * Deterministic versioned presentation-only hash (FNV-1a 32-bit over recipe version + stable id + channel).
 * Returns an unsigned 32-bit integer; never depends on camera position, frame time, or traversal order.
 */
export function appearanceHash(id, channel = 'default', version = APPEARANCE_RECIPE_VERSION) {
  const input = `v${version}:${String(id ?? '')}:${String(channel)}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Deterministic unit float in [0, 1) from a presentation hash. */
export function appearanceUnit(id, channel = 'default', version = APPEARANCE_RECIPE_VERSION) {
  return (appearanceHash(id, channel, version) >>> 8) / 0x01000000;
}

/**
 * Normalize art mode options (`lighting` and `wear` default to `true`; `palette` defaults to `DEFAULT_THEME` ('signature')).
 */
export function resolveArtOptions(options = {}) {
  const palette = typeof options.palette === 'string' ? options.palette : DEFAULT_THEME;
  const lighting = options.lighting !== false;
  const wear = options.wear !== false;
  return {
    version: APPEARANCE_RECIPE_VERSION,
    palette,
    lighting,
    wear,
    ink: themeColors(palette, options.overrides),
    ...(options.overrides && Object.keys(options.overrides).length ? { overrides: options.overrides } : {}),
  };
}

const DEFAULT_SWATCH_GROUPS = { U, L, T, G };

// Hunter kit plates retain their exact identity hues under lighting.
export const DEFAULT_KIT_COLORS = Object.freeze({
  warden: 0xff6b70,
  specter: 0xb39aff,
  striker: 0xffba62,
  hook: 0x77dddd,
  pyromaniac: 0xff7620,
  frost: 0x96faff,
  brawler: 0xec65dc,
});

// Hook shares an ID with the earlier kit. Its new winch costume has its own plate.
const WINCH_KIT_COLOR = 0xfab85c;
export const UNKNOWN_KIT_COLOR = 0xd0d5cc;

function costumeSlot(designs, hues) {
  return Object.freeze({ designs: Object.freeze(designs), hues: Object.freeze(hues) });
}

// Ordered slot palettes. The first design and hue in each are the human defaults.
export const CONTESTANT_SLOTS = Object.freeze({
  headwear: costumeSlot(['identity', 'knit'], [0xfff4df, 0x48ff89, 0x20ffff, 0xffffa0, 0xffbfde, 0xbcfc5c]),
  back: costumeSlot(['pack', 'roll'], [0xc88f60, 0x7aa68d, 0xb36a57, 0x91b4cc, 0xe5bc66]),
  outfit: costumeSlot(['cloth', 'armor'], [0x46a89e, 0xc7684c, 0x86a3dc, 0xdca73e, 0xbc80aa, 0x8caa62]),
});

// A bot character keeps its costume through a takeover. Conversely the bot
// steering a disconnected human keeps that character's defaults. Both labels
// survive projection, unlike the current controller's private bot flag.
export function contestantLook(player, seed) {
  const bot = typeof player.id === 'string' ? /^c(\d+)$/.exec(player.id) : null;
  const seat = player.seat ?? bot?.[1];
  const pick = (channel, choices) => {
    if (!bot) return choices[0];
    const unit = appearanceUnit(`${seed}:${seat}`, channel);
    return choices[Math.floor(unit * choices.length)];
  };
  const look = {};
  for (const [name, slot] of Object.entries(CONTESTANT_SLOTS)) {
    look[name] = { design: pick(name, slot.designs), hue: pick(name + '-hue', slot.hues) };
  }
  return look;
}

export function hunterTint(p, kits) {
  if (Array.isArray(kits)) {
    const match = kits.find(k => k.id === p.kit);
    if (typeof match?.color === 'number') return match.color;
  }
  if (p.kit === 'hook' && p.hunter != null) return WINCH_KIT_COLOR;
  return Object.hasOwn(DEFAULT_KIT_COLORS, p.kit) ? DEFAULT_KIT_COLORS[p.kit] : UNKNOWN_KIT_COLOR;
}

/**
 * Resolve each declared roof (`map.roofs`) to the appearance the scene draws it with (#584, #725).
 * A roof wears its owning building's authored appearance, falling back to its own. A building with
 * several roofs draws its marks (signs, stains) once, on its primary roof: the one covering or
 * nearest the building's origin, first wins on a tie. A roof with no building is its own primary.
 * Returns `[{ roof, resolved, primary }]` in `map.roofs` order.
 */
export function resolveDeclaredRoofs(map, options = {}) {
  const roofs = map?.roofs || [];
  if (!roofs.length) return [];
  const buildingsById = options.buildingsById || new Map((map.buildings || []).map(b => [b.id, b]));
  const primaryByBuildingId = new Map();
  for (const roof of roofs) {
    const b = roof.buildingId ? buildingsById.get(roof.buildingId) : null;
    if (!b) continue;
    const dx = Math.max(0, roof.bounds.x - b.x, b.x - (roof.bounds.x + roof.bounds.w));
    const dy = Math.max(0, roof.bounds.y - b.y, b.y - (roof.bounds.y + roof.bounds.h));
    const distSq = dx * dx + dy * dy;
    const cur = primaryByBuildingId.get(roof.buildingId);
    if (!cur || distSq < cur.distSq) primaryByBuildingId.set(roof.buildingId, { roof, distSq });
  }
  const artOpts = { ...options, buildingsById };
  return roofs.map(roof => {
    const building = roof.buildingId ? buildingsById.get(roof.buildingId) : null;
    const appearance = building?.appearance || roof.appearance;
    // Open freight lids match their container pending the shared style decision in #2035.
    const freightPaint = appearance?.freightPaint;
    const resolved = resolveBuildingSurface({ id: roof.buildingId || roof.id, ...roof.bounds, appearance }, map.appearance, artOpts, freightPaint);
    const primary = !roof.buildingId || primaryByBuildingId.get(roof.buildingId)?.roof === roof;
    return { roof, resolved, primary };
  });
}

/**
 * Resolve a building's floor, roof, and ground/roof decorative marks from optional `map.appearance`
 * (or neutral theme fallback when omitted).
 * Composition order (29.4):
 *   1. Base material and surviving commercial paint (e.g., warm masonry floor, legacy-teal roof, weathered coral awning, ochre stripes).
 *   2. Long-term neglect / wear and competition scars (e.g., faded paint panel, drain stain, scorch group) — gated by `options.wear`.
 *   3. Structural edge preservation. The map's light is multiplied in afterwards, over everything (`map-light.js`).
 */
export function resolveBuildingAppearance(building, mapAppearance, options = {}) {
  return resolveBuildingSurface(building, mapAppearance, options);
}

function resolveBuildingSurface(building, mapAppearance, options, freightPaint) {
  const art = resolveArtOptions(options);
  const { U, L, T, G } = options.overrides?.swatches ? resolveSwatchGroups(options.overrides.swatches) : DEFAULT_SWATCH_GROUPS;
  const swatch = (value, fallback) => resolveSwatch(value, fallback, options.overrides);
  const ink = art.ink;
  const desc = expandBuildingStyle(building?.appearance || null);

  // 1. Base material & surviving paint
  const baseFloor = desc?.floorMaterial ? swatch(desc.floorMaterial, ink.floor) : ink.floor;
  const roofPaint = desc?.roofPaint ?? freightPaint;
  const baseRoof = roofPaint ? swatch(roofPaint, ink.roof) : ink.roof;
  const baseRoofEave = roofPaint ? mix(baseRoof, ink.background, 0.42) : ink.roofEave;
  const authoredRim = swatch(desc?.roofRim, null);
  const rimPaint = authoredRim ?? baseRoof;
  const baseRoofRim = mix(rimPaint, U.structuralVoid, 0.64);
  const finish = ROOF_FINISHES[desc?.finish] ?? (freightPaint ? ROOF_FINISHES['folded-metal'] : { pitch: 1, highlight: 0 });
  const baseRoofRidge = mix(baseRoof, L.dirtyCream, finish.highlight);

  // 2. Wear / neglect transform on base material
  const weatheredRoof = art.wear && desc?.neglect
    ? mix(baseRoof, U.slateShadow, 0.16)
    : baseRoof;
  const weatheredFloor = art.wear && desc?.neglect
    ? mix(baseFloor, U.slateShadow, 0.12)
    : baseFloor;

  // 3. Static theatrical treatment on interior/roof surfaces
  const floorFill = weatheredFloor;
  const roofFill = weatheredRoof;
  const roofEave = baseRoofEave;
  // 4. Preserve structural edge after theatrical treatment
  let roofRim = baseRoofRim;
  if (authoredRim != null && contrast(roofRim, roofFill) < 1.5) {
    const lightRim = mix(rimPaint, L.dirtyCream, 0.55);
    const darkRim = mix(rimPaint, U.structuralVoid, 0.85);
    roofRim = contrast(lightRim, roofFill) > contrast(darkRim, roofFill) ? lightRim : darkRim;
  }
  const roofRidge = baseRoofRidge;

  // Decorative marks on the ground and roof planes, strictly bounded inside their owning surfaces
  const floorMarks = [];
  const roofMarks = [];
  let roofSign;

  if (desc?.interiorTrim) {
    const trimColor = swatch(desc.interiorTrim, L.storefrontTeal);
    floorMarks.push({
      kind: 'rect',
      layer: 'commercial',
      x: building.x + 22,
      y: building.y + 22,
      w: building.w - 44,
      h: 14,
      color: trimColor,
      alpha: 0.72,
    });
  }

  if (art.wear && desc?.neglect?.floorStain) {
    const st = desc.neglect.floorStain;
    const stainX = Math.max(building.x + 24, Math.min(building.x + building.w - 24, st.dx !== undefined ? building.x + st.dx : (st.x ?? (building.x + building.w * 0.72))));
    const stainY = Math.max(building.y + 24, Math.min(building.y + building.h - 24, st.dy !== undefined ? building.y + st.dy : (st.y ?? (building.y + building.h * 0.36))));
    const fw = st.w ?? 46, fh = st.h ?? 28;
    floorMarks.push({
      binding: 'mark.floor-stain',
      layer: 'neglect-stain',
      x: stainX,
      y: stainY,
      w: fw,
      h: fh,
      box: { x: stainX - fw / 2, y: stainY - fh / 2, w: fw, h: fh },
      angle: 0,
      context: { mark: { outer: mix(U.structuralVoid, U.weatheredBrick, 0.25), core: U.structuralVoid } },
    });
  }

  // Roof commercial graphic (large color-blocked sign backing / service block)
  if (desc?.roofSign) {
    const rs = desc.roofSign;
    const signColor = swatch(rs.color, L.weatheredCoral);
    const backingColor = swatch(rs.backing, U.structuralVoid);
    const sw = Math.min(rs.w ?? 120, Math.max(20, building.w - 32));
    const sh = Math.min(rs.h ?? 24, Math.max(12, building.h - 32));
    const sx = Math.max(building.x + 12, Math.min(building.x + building.w - sw - 12, building.x + (rs.dx ?? 26)));
    const sy = Math.max(building.y + 12, Math.min(building.y + building.h - sh - 12, building.y + (rs.dy ?? 18)));
    roofSign = {
      binding: 'roof.sign',
      layer: 'commercial-sign',
      box: { x: sx, y: sy, w: sw, h: sh },
      angle: 0,
      context: { surface: { fill: signColor, outline: backingColor, accent: swatch(rs.stripe, L.dirtyCream) } },
    };
  }

  // Roof wear: faded panel & roof drain stain (11.1 §5.6, 41.2)
  if (art.wear && desc?.neglect?.fadedPanel) {
    const fp = desc.neglect.fadedPanel;
    const pw = Math.min(fp.w ?? 88, Math.max(16, building.w - 32));
    const ph = Math.min(fp.h ?? 42, Math.max(12, building.h - 32));
    const px = Math.max(building.x + 12, Math.min(building.x + building.w - pw - 12, building.x + (fp.dx ?? 28)));
    const py = Math.max(building.y + 12, Math.min(building.y + building.h - ph - 12, building.y + (fp.dy ?? 56)));
    const fadedColor = mix(baseRoof, U.coolConcrete, 0.48);
    const exposedUnderlay = mix(U.slateShadow, U.oxidizedMetal, 0.38);
    roofMarks.push({
      binding: 'mark.faded-panel',
      layer: 'wear-faded-panel',
      box: { x: px, y: py, w: pw, h: ph },
      angle: 0,
      context: { mark: { faded: fadedColor, base: exposedUnderlay } },
    });
  }

  if (art.wear && desc?.neglect?.roofDrainStain) {
    const ds = desc.neglect.roofDrainStain;
    const dw = Math.min(ds.w ?? 44, Math.max(16, building.w - 32));
    const dh = Math.min(ds.h ?? 28, Math.max(12, building.h - 32));
    const dx = Math.max(building.x + dw / 2 + 12, Math.min(building.x + building.w - dw / 2 - 12, building.x + (ds.dx ?? 155)));
    const dy = Math.max(building.y + dh / 2 + 12, Math.min(building.y + building.h - dh / 2 - 12, building.y + (ds.dy ?? 38)));
    roofMarks.push({
      binding: 'mark.drain-stain',
      layer: 'wear-drain-stain',
      box: { x: dx - dw / 2, y: dy - dh / 2, w: dw, h: dh },
      angle: 0,
      context: { mark: { outer: U.structuralVoid, core: mix(U.structuralVoid, U.oxidizedMetal, 0.35) } },
    });
  }

  // Roof competition scar / scorch mark (11.1 §5.5, 41.2)
  if (art.wear && desc?.neglect?.scorchMark) {
    const sc = desc.neglect.scorchMark;
    const sw = Math.min(sc.w ?? 44, Math.max(16, building.w - 32));
    const sh = Math.min(sc.h ?? 30, Math.max(12, building.h - 32));
    const sx = Math.max(building.x + sw / 2 + 12, Math.min(building.x + building.w - sw / 2 - 12, building.x + (sc.dx ?? 40)));
    const sy = Math.max(building.y + sh / 2 + 12, Math.min(building.y + building.h - sh / 2 - 12, building.y + (sc.dy ?? 40)));
    const soot = U.structuralVoid;
    const ash = mix(U.structuralVoid, U.weatheredBrick, 0.32);
    const ember = mix(U.oxidizedMetal, U.structuralVoid, 0.45);
    const fw = Math.max(20, sw * 0.7), fh = Math.max(16, sh * 0.65);
    roofMarks.push({
      binding: 'mark.scorch-group',
      layer: 'wear-scorch-group',
      box: { x: sx - sw / 2, y: sy - sh / 2, w: sw, h: sh },
      angle: (appearanceUnit(`${building.id ?? ''}:scorch`, 'angle') - 0.5) * 0.4,
      context: { mark: { ash, soot, ember } },
    });
    floorMarks.push({
      binding: 'mark.floor-stain',
      layer: 'neglect-stain',
      x: sx,
      y: sy,
      w: fw,
      h: fh,
      box: { x: sx - fw / 2, y: sy - fh / 2, w: fw, h: fh },
      angle: 0,
      context: { mark: { outer: mix(U.structuralVoid, U.weatheredBrick, 0.35), core: soot } },
    });
  }

  // Roof & interior impact crater (kinetic competition damage, 11.1 §3.3)
  if (art.wear && desc?.neglect?.impactCrater) {
    const ic = desc.neglect.impactCrater;
    const cw = Math.min(ic.w ?? 38, Math.max(16, building.w - 32));
    const ch = Math.min(ic.h ?? 28, Math.max(12, building.h - 32));
    const cx = Math.max(building.x + cw / 2 + 12, Math.min(building.x + building.w - cw / 2 - 12, building.x + (ic.dx ?? 40)));
    const cy = Math.max(building.y + ch / 2 + 12, Math.min(building.y + building.h - ch / 2 - 12, building.y + (ic.dy ?? 40)));
    const pulverized = mix(U.coolConcrete, U.dirtySidewalk, 0.35);
    const craterCore = U.structuralVoid;
    const craterPit = mix(craterCore, 0x000000, 0.35);
    const fw = Math.max(18, Math.round(cw * 0.65)), fh = Math.max(14, Math.round(ch * 0.62));
    roofMarks.push({
      binding: 'mark.impact-crater',
      layer: 'wear-impact-crater',
      box: { x: cx - cw / 2, y: cy - ch / 2, w: cw, h: ch },
      angle: (appearanceUnit(`${building.id ?? ''}:crater`, 'angle') - 0.5) * 0.4,
      context: { mark: { halo: pulverized, basin: craterCore, core: craterPit, streak: craterCore } },
    });
    floorMarks.push({
      binding: 'mark.floor-stain',
      layer: 'neglect-stain',
      x: cx,
      y: cy,
      w: fw,
      h: fh,
      box: { x: cx - fw / 2, y: cy - fh / 2, w: fw, h: fh },
      angle: 0,
      context: { mark: { outer: craterCore, core: craterPit } },
    });
  }

  // Roof & edge vegetation encroachment (11.1 §5.1, 29.4)
  if (art.wear && desc?.neglect?.vegetationEdge) {
    const ve = desc.neglect.vegetationEdge;
    const vw = Math.min(ve.w ?? 44, Math.max(16, building.w - 24));
    const vh = Math.min(ve.h ?? 16, Math.max(10, building.h - 24));
    const vx = Math.max(building.x + vw / 2 + 8, Math.min(building.x + building.w - vw / 2 - 8, building.x + (ve.dx ?? 24)));
    const vy = Math.max(building.y + vh / 2 + 8, Math.min(building.y + building.h - vh / 2 - 8, building.y + (ve.dy ?? 24)));
    const vegColor = U.urbanVegetation;
    const vegShadow = mix(vegColor, U.slateShadow, 0.25);
    const vegLight = mix(vegColor, L.fadedMint, 0.22);
    roofMarks.push({
      binding: 'mark.vegetation-patch',
      layer: 'wear-vegetation',
      box: { x: vx - vw / 2, y: vy - vh / 2, w: vw, h: vh },
      angle: (appearanceHash(`${building.id ?? ''}:veg`, 'flip') & 1) ? Math.PI : 0,
      context: { mark: { base: vegColor, shade: vegShadow, light: vegLight } },
    });
  }

  if (roofSign) roofMarks.push(roofSign);
  return {
    floorFill,
    roofFill,
    roofPitch: finish.pitch,
    roofEave,
    roofRim,
    roofRidge,
    roofVent: ink.roofVent,
    floorMarks,
    roofMarks,
  };
}

/**
 * Resolve obstacle material fill, structural outline, highlight/rim, and bounded surface wear marks
 * in fixed order (base material -> wear -> structural edge).
 * Never alters `shapeOf(o)`.
 */
export function resolveObstacleAppearance(obstacle, mapAppearance, options = {}) {
  const art = resolveArtOptions(options);
  const { U, L, T, G } = options.overrides?.swatches ? resolveSwatchGroups(options.overrides.swatches) : DEFAULT_SWATCH_GROUPS;
  const swatch = (value, fallback) => resolveSwatch(value, fallback, options.overrides);
  const ink = art.ink;
  const desc = obstacle?.appearance || null;
  const building = obstacle.buildingId ? options.buildingsById?.get(obstacle.buildingId) : null;
  const buildingDesc = expandBuildingStyle(building?.appearance || null);

  let baseFill = obstacle.kind === 'fence' || obstacle.kind === 'chain-link' ? ink.fence
    : obstacle.kind === 'building' ? ink.wall
    : obstacle.kind === 'window' ? ink.glass
    : obstacle.kind === 'pipe' ? ink.pipe
    : obstacle.kind === 'hedge' ? ink.hedge
    : obstacle.kind === 'low-rubble' ? ink.rockMid
    : obstacle.kind === 'concrete-barrier' ? L.dirtyCream
    : obstacle.kind === 'ruin-wall' ? ink.ruin
    : obstacle.kind === 'tree' ? ink.trunk
    : obstacle.kind === 'rock' ? ink.rock
    : ink.crates[obstacle.color || 0];

  const isTier2TerrainObstacle = obstacle.kind === 'hedge' || obstacle.kind === 'ruin-wall';
  if (desc?.material) {
    const materialColor = swatch(desc.material, baseFill);
    baseFill = isTier2TerrainObstacle ? mix(baseFill, materialColor, 0.35) : materialColor;
  } else if (obstacle.kind === 'building' && buildingDesc?.wallMaterial) {
    baseFill = swatch(buildingDesc.wallMaterial, baseFill);
  }

  if (art.wear && (desc?.wear === 'weathered' || desc?.weathered || buildingDesc?.neglect)) {
    baseFill = mix(baseFill, U.slateShadow, isTier2TerrainObstacle ? 0.08 : 0.14);
  }

  const fill = baseFill;
  const outline = ink.outline;
  const wallLine = mix(fill, outline, 0.55);
  const trunkTop = mix(fill, 0xffffff, 0.25);

  // Directional focal rim:
  // "A colored rim belongs to an exposed, deliberately lit edge; the full structural perimeter must remain readable without it" (11.1 §5.5).
  // Authored strictly per obstacle via desc.focalRim so interior wall faces never inherit it.
  let focalRim = null;
  if (art.lighting && desc?.focalRim) {
    const rimSide = desc.focalRim.side || 'N';
    const rimColor = swatch(desc.focalRim.color, G.sodiumAmber);
    focalRim = { side: rimSide, color: rimColor, alpha: 0.84 };
  }

  return {
    fill,
    outline,
    wallLine,
    pipeEdge: ink.pipeEdge,
    trunkTop,
    focalRim,
  };
}

/**
 * Resolve ground-plane authored slice features (paving aprons, ochre parking stripes, weathered coral
 * storefront awnings, faded commercial panels, drain stains, competition scorch groups, and static
 * wear). The map's light is multiplied in later (`map-light.js`).
 *
 * Returns an ordered list of bounded ground drawings with explicit bounding boxes so `recordStatic()`
 * records them into `TileCache.record(...)` in exact layer order:
 *   1. `paving` — ordinary slate/concrete paving pads and service-lane aprons
 *   2. `commercial` — ochre parking stripes, loading bay markings, weathered coral storefront awnings/signage
 *   3. `wear` — long-term neglect (faded panels, water/drain stains, pavement cracks) [when `art.wear` is true]
 *   4. `scars` — accumulated competition damage (plausible scorch group with soot halo + dark core + directional blast streaks) [when `art.wear` is true]
 */
export function resolveGroundAppearance(mapAppearance, options = {}) {
  const art = resolveArtOptions(options);
  const { U, L, T, G } = options.overrides?.swatches ? resolveSwatchGroups(options.overrides.swatches) : DEFAULT_SWATCH_GROUPS;
  const swatch = (value, fallback) => resolveSwatch(value, fallback, options.overrides);
  if (!mapAppearance) return [];
  const items = [];

  // 1. Base paving surfaces (service lane, loading apron, sidewalk)
  for (const surf of mapAppearance.surfaces || []) {
    const b = surf.bounds;
    if (!b) continue;
    const base = swatch(surf.material, art.ink.ground);
    const weathered = art.wear && surf.weathered ? mix(base, U.slateShadow, 0.14) : base;

    const fillOps = [{ op: 'fillRect', x: b.x, y: b.y, w: b.w, h: b.h, color: weathered, alpha: surf.alpha ?? 1 }];
    const seamColor = mix(fillOps[0].color, U.dirtySidewalk, 0.22);
    if (surf.split) {
      // Cast slab joints stay below the road paint and break under a patch.
      // Leave the outside edge flush so it doesn't read as a wall.
      const pitch = Number.isFinite(surf.segmentSpan) && surf.segmentSpan >= 48 ? surf.segmentSpan : 96;
      const joint = { op: 'fillRect', color: U.structuralVoid, alpha: 0.16 };
      for (let dx = pitch; dx < b.w - 1; dx += pitch) fillOps.push({ ...joint, x: b.x + dx - 1, y: b.y, w: 2, h: b.h });
      for (let dy = pitch; dy < b.h - 1; dy += pitch) fillOps.push({ ...joint, x: b.x, y: b.y + dy - 1, w: b.w, h: 2 });
    }

    items.push({
      layer: 'paving',
      id: surf.id || 'surface',
      bounds: { x: b.x - 2, y: b.y - 2, w: b.w + 4, h: b.h + 4 },
      ops: fillOps,
      surface: b,
      curb: surf.curb ? seamColor : null,
    });
  }

  // 2. Commercial graphics & awnings (ochre parking stripes, weathered coral awnings, faded sign panel)
  for (const mark of mapAppearance.commercial || []) {
    const b = mark.bounds;
    if (!b) continue;
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    if (mark.kind === 'parking-stripes') {
      const baseColor = swatch(mark.color, L.awningsYellow);
      const stripeColor = art.wear ? mix(baseColor, U.nightAsphalt, 0.18) : baseColor;
      const count = mark.count ?? 4;
      // Bays lie side by side along `u` and run `v` deep, with a wheel stop at the head.
      const head = mark.head ?? 'S', flat = head === 'N' || head === 'S';
      const [u0, span, v0, deep] = flat ? [b.x, b.w, b.y, b.h] : [b.y, b.h, b.x, b.w];
      const step = span / count, stop = head === 'S' || head === 'E' ? v0 + deep - 7 : v0 + 3;
      const ops = [];
      for (let i = 0; i <= count; i++) {
        const u = Math.round(u0 + i * step);
        ops.push({ op: 'line', ...(flat ? { x1: u, y1: v0, x2: u, y2: v0 + deep } : { x1: v0, y1: u, x2: v0 + deep, y2: u }), width: 3, color: stripeColor, alpha: 0.78 });
      }
      // Front wheel-stop bar across each bay
      for (let i = 0; i < count; i++) {
        const u = Math.round(u0 + i * step + 8);
        const wide = Math.max(8, Math.round(step - 16));
        ops.push({ op: 'fillRect', ...(flat ? { x: u, y: stop, w: wide, h: 4 } : { x: stop, y: u, w: 4, h: wide }), color: stripeColor, alpha: 0.72 });
      }
      items.push({
        layer: 'commercial',
        id: mark.id || 'parking-stripes',
        bounds: { x: b.x - 4, y: b.y - 4, w: b.w + 8, h: b.h + 8 },
        ops,
      });
    } else if (mark.kind === 'lane-arrows') {
      const base = swatch(mark.color, L.dirtyCream), color = art.wear ? mix(base, U.nightAsphalt, 0.3) : base;
      const count = mark.count ?? 1, along = mark.side === 'E' || mark.side === 'W', sign = mark.side === 'E' || mark.side === 'S' ? 1 : -1;
      const ops = [];
      for (let i = 0; i < count; i++) {
        const t = (i + 0.5) / count, mx = along ? b.x + b.w * t : cx, my = along ? cy : b.y + b.h * t;
        // Drawn pointing along `a`, `c` across it.
        const line = (a1, c1, a2, c2) => ops.push({ op: 'line', width: 6, color, alpha: 0.6, ...(along
          ? { x1: mx + sign * a1, y1: my + c1, x2: mx + sign * a2, y2: my + c2 } : { x1: mx + c1, y1: my + sign * a1, x2: mx + c2, y2: my + sign * a2 }) });
        line(-30, 0, 26, 0); line(10, -15, 29, 1); line(10, 15, 29, -1);
      }
      items.push({ layer: 'commercial', id: mark.id || 'lane-arrows', bounds: { x: b.x - 4, y: b.y - 4, w: b.w + 8, h: b.h + 8 }, ops });
    } else if (mark.kind === 'awning') {
      const baseCoral = swatch(mark.color, L.weatheredCoral);
      const stripeAlt = swatch(mark.stripeColor, L.dirtyCream);
      const coralFill = art.wear ? mix(baseCoral, U.weatheredBrick, 0.22) : baseCoral;
      const creamFill = art.wear ? mix(stripeAlt, U.dirtySidewalk, 0.25) : stripeAlt;
      const trimColor = mix(coralFill, U.structuralVoid, 0.45);
      const ops = [
        { op: 'fillRect', x: b.x + 2, y: b.y + 3, w: b.w, h: b.h, color: U.structuralVoid, alpha: 0.32 },
        { op: 'fillRect', x: b.x, y: b.y, w: b.w, h: b.h, color: coralFill, alpha: 0.92 },
      ];
      const stripeStep = 14;
      for (let sx = b.x + 6; sx < b.x + b.w - 6; sx += stripeStep) {
        ops.push({ op: 'fillRect', x: sx, y: b.y + 2, w: 5, h: b.h - 4, color: creamFill, alpha: 0.78 });
      }
      if (art.wear && mark.weatheredPatch !== false) {
        ops.push({
          op: 'fillRect',
          x: b.x + Math.round(b.w * 0.58),
          y: b.y + 2,
          w: Math.max(10, Math.round(b.w * 0.22)),
          h: b.h - 4,
          color: U.oxidizedMetal,
          alpha: 0.85,
        });
      }
      ops.push({ op: 'strokeRect', x: b.x, y: b.y, w: b.w, h: b.h, width: 2, color: trimColor, alpha: 0.85 });
      items.push({
        layer: 'commercial',
        id: mark.id || 'awning',
        bounds: { x: b.x - 4, y: b.y - 4, w: b.w + 8, h: b.h + 8 },
        ops,
      });
    } else if (mark.kind === 'sign-panel') {
      const baseColor = swatch(mark.color, L.storefrontTeal);
      const fill = baseColor;
      const border = mix(fill, U.structuralVoid, 0.45);
      const ops = [
        { op: 'fillRect', x: b.x, y: b.y, w: b.w, h: b.h, color: fill, alpha: 0.86 },
        { op: 'strokeRect', x: b.x, y: b.y, w: b.w, h: b.h, width: 2, color: border, alpha: 0.8 },
      ];
      if (art.wear) {
        const fadedPatch = mix(baseColor, U.coolConcrete, 0.52);
        const rustEdge = U.oxidizedMetal;
        ops.push(
          { op: 'fillRect', x: b.x + 6, y: b.y + 4, w: Math.round(b.w * 0.48), h: b.h - 8, color: fadedPatch, alpha: 0.88 },
          { op: 'fillRect', x: b.x + Math.round(b.w * 0.52), y: b.y + 5, w: Math.round(b.w * 0.22), h: Math.max(4, b.h - 10), color: rustEdge, alpha: 0.78 },
        );
      }
      items.push({
        layer: 'commercial',
        id: mark.id || 'sign-panel',
        bounds: { x: b.x - 4, y: b.y - 4, w: b.w + 8, h: b.h + 8 },
        ops,
      });
    }
  }

  // 3. Long-term neglect / wear marks on ground (authored mark pictures placed deterministically)
  if (art.wear) {
    for (const w of mapAppearance.wear || []) {
      const b = w.bounds;
      if (!b) continue;
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      const id = w.id || w.kind;
      if (w.kind === 'drain-stain') {
        const stainOuter = mix(U.structuralVoid, U.oxidizedMetal, 0.35);
        const stainCore = U.structuralVoid;
        items.push({
          layer: 'wear',
          id,
          bounds: { x: b.x - 6, y: b.y - 6, w: b.w + 12, h: b.h + 12 },
          mark: { binding: 'mark.drain-stain', box: b, angle: (appearanceUnit(id, 'angle') - 0.5) * 0.3, context: { mark: { outer: stainOuter, core: stainCore } } },
        });
      } else if (w.kind === 'faded-panel') {
        const panelBase = swatch(w.color, L.storefrontTeal);
        const faded = mix(panelBase, U.coolConcrete, 0.5);
        items.push({
          layer: 'wear',
          id,
          bounds: { x: b.x - 4, y: b.y - 4, w: b.w + 8, h: b.h + 8 },
          mark: { binding: 'mark.faded-panel', box: b, angle: (appearanceHash(id, 'flip') & 1) ? Math.PI : 0, context: { mark: { base: panelBase, faded } } },
        });
      } else if (w.kind === 'patch-repair') {
        const basePatch = swatch(w.color, U.nightAsphalt);
        const patchFill = mix(basePatch, U.structuralVoid, 0.55);
        const seamColor = swatch(w.seamColor, U.structuralVoid);
        items.push({
          layer: 'wear',
          id,
          bounds: { x: b.x - 4, y: b.y - 4, w: b.w + 8, h: b.h + 8 },
          mark: { binding: 'mark.patch-repair', box: b, angle: 0, context: { mark: { fill: patchFill, seam: seamColor } } },
        });
      } else if (w.kind === 'pavement-crack') {
        const crackColor = swatch(w.color, U.structuralVoid);
        const chipColor = U.coolConcrete;
        items.push({
          layer: 'wear',
          id,
          bounds: { x: b.x - 4, y: b.y - 4, w: b.w + 8, h: b.h + 8 },
          mark: { binding: 'mark.pavement-crack', box: b, angle: (appearanceHash(id, 'flip') & 1) ? Math.PI : 0, context: { mark: { line: crackColor, chip: chipColor } } },
        });
      } else if (w.kind === 'vegetation-patch') {
        const vegBase = swatch(w.color, U.urbanVegetation);
        const vegShadow = mix(vegBase, U.slateShadow, 0.28);
        const vegHighlight = mix(vegBase, L.fadedMint, 0.22);
        items.push({
          layer: 'wear',
          id,
          bounds: { x: b.x - 6, y: b.y - 6, w: b.w + 12, h: b.h + 12 },
          mark: { binding: 'mark.vegetation-patch', box: b, angle: (appearanceHash(id, 'flip') & 1) ? Math.PI : 0, context: { mark: { base: vegBase, shade: vegShadow, light: vegHighlight } } },
        });
      }
    }

    // 4. Cosmetic competition scars (authored mark pictures placed deterministically, 11.1 §5.5 & 41.2)
    for (const scar of mapAppearance.scars || []) {
      const b = scar.bounds;
      if (!b) continue;
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      const id = scar.id || scar.kind;
      if (scar.kind === 'scorch-group') {
        const soot = U.structuralVoid;
        const ash = mix(U.structuralVoid, U.weatheredBrick, 0.32);
        const ember = mix(U.oxidizedMetal, U.structuralVoid, 0.45);
        items.push({
          layer: 'scars',
          id,
          bounds: { x: b.x - 8, y: b.y - 8, w: b.w + 16, h: b.h + 16 },
          mark: { binding: 'mark.scorch-group', box: b, angle: (appearanceUnit(id, 'angle') - 0.5) * 0.4, context: { mark: { ash, soot, ember } } },
        });
      } else if (scar.kind === 'impact-crater') {
        const pulverizedRim = swatch(scar.color, mix(U.coolConcrete, U.dirtySidewalk, 0.35));
        const craterBasin = swatch(scar.coreColor, U.structuralVoid);
        const craterCore = mix(craterBasin, 0x000000, 0.35);
        const fractureColor = swatch(scar.ejectionColor, U.structuralVoid);
        items.push({
          layer: 'scars',
          id,
          bounds: { x: b.x - 8, y: b.y - 8, w: b.w + 16, h: b.h + 16 },
          mark: { binding: 'mark.impact-crater', box: b, angle: (appearanceUnit(id, 'angle') - 0.5) * 0.4, context: { mark: { halo: pulverizedRim, basin: craterBasin, core: craterCore, streak: fractureColor } } },
        });
      }
    }
  }

  return items;
}

/** Replay a list of declarative drawing ops (`fillRect`, `strokeRect`, `fillEllipse`, `line`) into a static recorder `g`. */
export function recordAppearanceOps(g, ops) {
  for (const item of ops) {
    if (item.op === 'fillRect' || item.kind === 'rect') {
      g.fillStyle(item.color, item.alpha ?? 1);
      g.fillRect(item.x, item.y, item.w, item.h);
    } else if (item.op === 'strokeRect') {
      g.lineStyle(item.width ?? 2, item.color, item.alpha ?? 1);
      g.strokeRect(item.x, item.y, item.w, item.h);
    } else if (item.op === 'fillEllipse' || item.kind === 'ellipse') {
      g.fillStyle(item.color, item.alpha ?? 1);
      g.fillEllipse(item.x, item.y, item.w, item.h);
    } else if (item.op === 'line' || item.kind === 'line') {
      g.lineStyle(item.width ?? 2, item.color, item.alpha ?? 1);
      g.lineBetween(item.x1, item.y1, item.x2, item.y2);
    }
  }
}

// ---- Art roles (#1695 A5, A6; 29.4.1 "SVG art") ----------------------------------------------------------
// An SVG names each colour it paints with a role (`data-role`, `data-stroke-role`); this is the one place a role
// becomes a colour. A role is a meaning, never a swatch, so a palette switch or a retheme is a data change here.

/** Loot container colours by variant (#1468). */
const CASE_COLOURS = Object.freeze({
  'gun-case': { body: 0x4a5a52, edge: 0xb9c7b8, lid: 0x5d6f66, latch: 0xd8c27a, inner: 0x1f2a26 },
  'ammo-canister': { body: 0x64512f, edge: 0xe2c58a, lid: 0x82643d, latch: 0xeac46d, inner: 0x2d2417 },
  'starred-case': { body: 0x5a3f66, edge: 0xf2d27a, lid: 0x74508a, latch: 0xffe08a, inner: 0x24182c },
});
export const PICKUP_KIND_COLOURS = Object.freeze({
  access: 0xf4d26c, med: 0xff8b97, weapon: 0x8bd9f0, cell: 0xffe98a, ammo: 0xc5f16f, bandage: 0xe9c9a8, tool: 0x8eddeb,
});

/** Roles with a fixed meaning. Gameplay colours are not themed yet (29.4 "Palettes"); #1527 decides the charger's. */
const WARNING = 0xffd36c, FIRE = 0xff873e, FLASH = 0xfff8d6;
const FIXED_ROLES = Object.freeze({
  'transit.edge': () => TRANSIT_ART.edge,
  'minimap.self': () => 0xffffff,
  'minimap.gladiator': () => 0xff7d8a,
  'minimap.contestant': () => 0xc5f16f,
  'minimap.spotted': () => 0xff374b,
  'minimap.spottedRim': () => 0xffdedc,
  'minimap.heard': () => 0xffba62,
  'effect.rope': () => 0xd6dfbd,
  'effect.tip': () => 0xe9f5d4,
  'effect.tracer': () => 0xffffd8,
  'effect.star': () => 0xd8f8ff,
  'effect.shell': () => 0x232c33,
  'effect.blast': () => FIRE,
  'effect.impact': () => 0xff777e,
  'effect.spark': () => 0xffe08a,
  'effect.flash': () => FLASH,
  'effect.flare': () => 0xffe98a,
  'effect.pulse': () => 0xe4bdff,
  'effect.wave': () => 0x96dcf4,
  'effect.pressure': () => 0x77dddd,
  'effect.crest': () => 0xd8f8ff,
  'effect.signal': () => 0xeafdc1,
  'effect.smoke': () => 0xeaf4de,
  'effect.heard': () => 0xffba62,
  'effect.web': () => 0xc5aecf,
  'effect.warning': () => WARNING,
  'effect.reach': () => 0xf2df82,
  'effect.fresh': () => 0xbd173f,
  'effect.drying': () => 0x9d2034,
  'effect.dried': () => 0x7d252d,
  'effect.faded': () => 0x5d2729,
  'effect.old': () => 0x402322,
  'effect.mask': () => 0xffffff,
  'car.enamel': () => L.weatheredCoral,
  'car.tyre': c => c.ink?.outline ?? U.structuralVoid,
  'car.glass': () => L.motelTurquoise,
  'car.bumper': () => L.dirtyCream,
  'furniture.ink': c => c.ink?.outline ?? U.structuralVoid,
  'furniture.steel': () => U.coolConcrete,
  'furniture.steel.light': () => mix(U.coolConcrete, 0xffffff, 0.3),
  'furniture.linen': () => L.dirtyCream,
  'furniture.linen.shade': () => mix(L.dirtyCream, U.slateShadow, 0.4),
  'furniture.seat': () => U.slateShadow,
  'furniture.screen': c => c.ink?.glass ?? L.motelTurquoise,
  'crane.steel': c => c.ink?.outline ?? U.structuralVoid,
  'crane.paint': () => L.awningsYellow,
  'crane.glass': c => c.ink?.glass ?? L.motelTurquoise,
  'crane.light': () => L.dirtyCream,
  'charger.body': () => 0x273947,
  'charger.bolt': () => 0xffe98a,
  'hazard.body': () => 0x56605a,
  'hazard.edge': () => 0xe9b758,
  'hazard.stripe': () => 0xe6b357,
  'case.body': c => caseColours(c).body,
  'case.edge': c => caseColours(c).edge,
  'case.lid': c => caseColours(c).lid,
  'case.latch': c => caseColours(c).latch,
  'case.inner': c => caseColours(c).inner,
  // A surface's own material, named by its record (`material`), and the tones derived from it.
  material: c => materialOf(c),
  'material.edge': c => mix(materialOf(c), c.ink?.outline ?? U.structuralVoid, 0.6),
  'material.light': c => mix(materialOf(c), 0xffffff, 0.35),
  'material.dark': c => mix(materialOf(c), resolveSwatch('structuralVoid', U.structuralVoid, c.overrides), 0.55),
  // A generated obstacle's own surface, as `resolveObstacleAppearance` (or the theme, unstyled) resolved it.
  surface: c => c.surface?.fill ?? materialOf(c),
  'surface.outline': c => c.surface?.outline ?? c.ink?.outline ?? U.structuralVoid,
  // Broken masonry in its wall's resolved colour, and scree between the wall's and the rubble's (#1830).
  // Rubble's skins (#1829): each material worn towards the theme's own rubble, so a pile belongs to the ground it lies on.
  'rubble.concrete': c => rubbleOf(c, U.coolConcrete, 0.5),
  'rubble.concrete.light': c => mix(rubbleOf(c, U.coolConcrete, 0.5), 0xffffff, 0.32),
  'rubble.concrete.shade': c => mix(rubbleOf(c, U.coolConcrete, 0.5), inkOutline(c), 0.22),
  'rubble.concrete.dark': c => mix(rubbleOf(c, U.coolConcrete, 0.5), inkOutline(c), 0.45),
  'rubble.brick': c => rubbleOf(c, BRICK, 0.85),
  'rubble.brick.light': c => mix(rubbleOf(c, BRICK, 0.85), L.dirtyCream, 0.28),
  'rubble.brick.shade': c => mix(rubbleOf(c, BRICK, 0.85), inkOutline(c), 0.24),
  'rubble.earth': c => rubbleOf(c, EARTH, 0.55),
  'rubble.earth.light': c => mix(rubbleOf(c, EARTH, 0.55), L.dirtyCream, 0.35),
  'rubble.earth.shade': c => mix(rubbleOf(c, EARTH, 0.55), inkOutline(c), 0.12),
  'rubble.wood': c => rubbleOf(c, L.awningsYellow, 0.4),
  'rubble.wood.shade': c => mix(rubbleOf(c, L.awningsYellow, 0.4), inkOutline(c), 0.25),
  'rubble.steel': () => mix(L.storefrontTeal, U.coolConcrete, 0.6),
  'rubble.steel.light': () => mix(mix(L.storefrontTeal, U.coolConcrete, 0.6), L.dirtyCream, 0.3),
  'rubble.rust': () => U.oxidizedMetal,
  'rubble.contour': c => mix(c.ink?.rockMid ?? U.dustyStucco, inkOutline(c), 0.72),
  'masonry': c => masonryOf(c),
  'masonry.light': c => mix(masonryOf(c), 0xffffff, 0.2),
  'masonry.shade': c => mix(masonryOf(c), c.ink?.outline ?? U.structuralVoid, 0.14),
  'masonry.contour': c => mix(masonryOf(c), c.ink?.outline ?? U.structuralVoid, 0.6),
  'masonry.scree': c => screeOf(c),
  'masonry.scree.dark': c => mix(screeOf(c), c.ink?.outline ?? U.structuralVoid, 0.28),
  'surface.accent': c => c.surface?.accent ?? c.ink?.outline ?? U.structuralVoid,
  'surface.focal': c => c.surface?.focal ?? c.ink?.outline ?? U.structuralVoid,
  highlight: () => 0xffffff,
  // What lies behind a see-through part: the theme's outline ink, so it reads as solid mass.
  backing: c => mix(c.ink?.outline ?? U.structuralVoid, materialOf(c), 0.2),
  // Doors and arena gates (#1699; stale shifts colours into remembered fog tones).
  'gate.door.fill': c => c.stale ? 0x494451 : 0xa07952,
  'gate.door.edge': c => c.stale ? 0x687789 : 0xe8bc74,
  'gate.door.detail': c => c.stale ? 0x3b3e4a : 0x785839,
  'gate.exit.body': c => c.stale ? 0x263c43 : 0x304e44,
  'gate.exit.edge': c => c.stale ? 0x758583 : 0xf5cf76,
  'gate.exit.open': c => c.stale ? 0x758583 : 0xa6e5dc,
  'gate.exit.veil': () => 0x263c43,
  'gate.exit.mark': () => 0xb2c4c9,
  // Traps and sensors (#1699).
  'trap.hull': () => 0x454d55,
  'trap.outline': () => 0x273138,
  'trap.metal': c => c.alert ? WARNING : 0x939b97,
  'trap.metal.light': c => c.alert ? FLASH : 0xaab3ad,
  'trap.metal.dark': () => 0x505c62,
  'trap.mine.ring': c => c.alert ? WARNING : 0x586462,
  'trap.mine.core': c => c.alert ? FIRE : 0x303c44,
  'trap.spider.body': c => c.alert ? FIRE : 0x51505c,
  'trap.spider.leg': () => 0x84808a,
  'trap.spider.eye': c => c.alert ? FLASH : 0xc68574,
  'trap.turret.well': () => 0x30383d,
  'trap.turret.ring': c => c.alert ? WARNING : c.trapKind === 'flame' ? 0xb09870 : 0x927772,
  'trap.turret.strut': c => c.alert ? FIRE : c.trapKind === 'flame' ? 0x857458 : 0x6d7885,
  'sensor.body': () => 0x697370,
  'sensor.ring': () => 0x354044,
  'sensor.core': () => 0x203036,
  // Dynamic props (#1699; white base tinted by the map's light and event light).
  'prop.tint': () => 0xffffff,
  'prop.shade': () => 0x365162,
  // Ground pickups (#1699, #1826; tier 0 keeps its 0x505050 badge border while preserving kind colour at low LOD).
  'pickup.tier': c => c.tier?.rgb ?? PICKUP_KIND_COLOURS.weapon,
  'pickup.kind': c => PICKUP_KIND_COLOURS[c.kind] ?? PICKUP_KIND_COLOURS.weapon,
  'pickup.badge.fill': c => c.tier ? 0x192a37 : 0x28473f,
  'pickup.badge.border': c => c.tier?.rgb ?? PICKUP_KIND_COLOURS[c.kind] ?? PICKUP_KIND_COLOURS.weapon,
  'pickup.lod.inner': c => c.tier?.tier === 0 ? (PICKUP_KIND_COLOURS[c.kind] ?? PICKUP_KIND_COLOURS.weapon) : (c.tier ? 0x192a37 : 0x28473f),
  'pickup.outline': () => 0x192a37,
  'pickup.gun.body': c => c.tier?.rgb ?? 0xc5c3a7,
  'pickup.gun.dark': c => c.tier ? mix(c.tier.rgb, 0x192a37, 0.43) : 0x596c69,
  'pickup.gun.trim': () => 0xedf0dd,
  'pickup.ammo.tip': () => 0xd38b4f,
  'pickup.ammo.casing': () => 0xe8c55a,
  'pickup.ammo.rim': () => 0xc99b38,
  'pickup.ammo.highlight': () => 0xfbeeb0,
  'pickup.ammo.shell': () => 0xd96959,
  'pickup.ammo.shellLight': () => 0xf2a597,
  'pickup.ammo.shellShade': () => 0xa9483d,
  'pickup.cell.body': () => 0x9ddfe0,
  'pickup.cell.well': () => 0x327d89,
  'pickup.cell.bolt': () => 0xf3f1c8,
  'pickup.cell.trim': () => 0xe8f6ef,
  'pickup.med.case': () => 0xf1ece4,
  'pickup.med.cross': () => 0xe0525f,
  'pickup.med.glint': () => 0xffffff,
  'pickup.bandage.pad': () => 0xe9c9a8,
  'pickup.tool': () => 0x8eddeb,
  // Roofs, canopies, wear/scar marks, and door/window decals (#1702).
  'roof.fill': c => c.surface?.fill ?? c.ink?.roof ?? U.slateShadow,
  'roof.eave': c => c.surface?.eave ?? c.ink?.roofEave ?? U.structuralVoid,
  'roof.rim': c => c.surface?.rim ?? c.ink?.roofRim ?? U.coolConcrete,
  'roof.torn.edge': c => mix(c.surface?.rim ?? c.ink?.roofRim ?? U.coolConcrete, c.ink?.outline ?? U.structuralVoid, 0.5),
  'roof.batten': c => mix(c.surface?.fill ?? c.ink?.roof ?? U.slateShadow, c.ink?.outline ?? U.structuralVoid, 0.45),
  'roof.ridge': c => c.surface?.ridge ?? c.ink?.roofRidge ?? U.slateShadow,
  'roof.vent': c => c.surface?.vent ?? c.ink?.roofVent ?? U.structuralVoid,
  'roof.vent.frame': c => mix(c.surface?.vent ?? c.ink?.roofVent ?? U.structuralVoid, c.surface?.rim ?? c.ink?.roofRim ?? U.coolConcrete, 0.35),
  'roof.vent.slat': c => mix(c.surface?.vent ?? c.ink?.roofVent ?? U.structuralVoid, 0x000000, 0.35),
  'sign.face': c => c.surface?.fill ?? L.weatheredCoral,
  'sign.backing': c => c.surface?.outline ?? U.structuralVoid,
  'sign.stripe': c => c.surface?.accent ?? L.dirtyCream,
  'canopy.shade': c => c.ink?.canopy?.[0] ?? mix(U.urbanVegetation, U.structuralVoid, 0.5),
  'canopy.mid': c => c.ink?.canopy?.[1] ?? U.urbanVegetation,
  'canopy.light': c => c.ink?.canopy?.[2] ?? mix(U.urbanVegetation, U.dustyStucco, 0.35),
  'mark.stain.outer': c => c.mark?.outer ?? mix(U.structuralVoid, U.oxidizedMetal, 0.35),
  'mark.stain.core': c => c.mark?.core ?? U.structuralVoid,
  'mark.panel.base': c => c.mark?.base ?? L.storefrontTeal,
  'mark.panel.faded': c => c.mark?.faded ?? mix(L.storefrontTeal, U.coolConcrete, 0.5),
  'mark.patch.fill': c => c.mark?.fill ?? mix(U.nightAsphalt, U.structuralVoid, 0.55),
  'mark.patch.seam': c => c.mark?.seam ?? U.structuralVoid,
  'mark.crack.line': c => c.mark?.line ?? U.structuralVoid,
  'mark.crack.chip': c => c.mark?.chip ?? U.coolConcrete,
  'mark.veg.base': c => c.mark?.base ?? U.urbanVegetation,
  'mark.veg.shade': c => c.mark?.shade ?? mix(U.urbanVegetation, U.slateShadow, 0.28),
  'mark.veg.light': c => c.mark?.light ?? mix(U.urbanVegetation, L.fadedMint, 0.22),
  'mark.scorch.ash': c => c.mark?.ash ?? mix(U.structuralVoid, U.weatheredBrick, 0.32),
  'mark.scorch.soot': c => c.mark?.soot ?? U.structuralVoid,
  'mark.scorch.ember': c => c.mark?.ember ?? mix(U.oxidizedMetal, U.structuralVoid, 0.45),
  'mark.crater.halo': c => c.mark?.halo ?? mix(U.coolConcrete, U.dirtySidewalk, 0.35),
  'mark.crater.basin': c => c.mark?.basin ?? U.structuralVoid,
  'mark.crater.core': c => c.mark?.core ?? mix(U.structuralVoid, 0x000000, 0.35),
  'mark.crater.streak': c => c.mark?.streak ?? U.structuralVoid,
  'decal.window': c => ({ hut: 0x9c8a62, depot: 0xc9d1d4, compound: 0x9a958a }[c.theme] ?? 0xb7bdb4),
  // Smashed glass is surface history, so it sits back towards the pavement (11.2 "Move the subject through the light").
  'decal.glass': c => mix(c.ink?.glass ?? L.motelTurquoise, c.ink?.ground ?? U.slateShadow, 0.5),
  'decal.glass.light': c => mix(c.ink?.glass ?? L.motelTurquoise, c.ink?.ground ?? U.slateShadow, 0.22),
  'awning.return': c => mix(materialOf(c), U.structuralVoid, 0.32),
  'awning.stripe': c => mix(materialOf(c), L.dirtyCream, 0.7),
  'decal.door.hut.base': () => 0x4f6c68,
  'decal.door.hut.inner': () => 0x90b5a3,
  'decal.door.freight.yellow': () => 0xe6b357,
  'decal.door.freight.black': () => 0x242427,
  'freight.hinge.steel': () => 0x6b7880,
  'freight.hinge.glint': () => 0xc0c8c6,
  'decal.door.depot.base': () => 0x9f7549,
  'decal.door.depot.stripe': () => 0xedbd76,
  'decal.door.compound.base': () => 0x96645a,
  'decal.door.compound.lip': () => 0x4e4b45,
  'decal.door.compound.glint': () => 0xd69e84,
  'decal.door.plain': () => 0x637d7f,
  'decal.door.plain.tread': () => 0xacc6c0,
});
const masonryOf = c => c.surface?.fill ?? c.ink?.ruin ?? U.coolConcrete;
const screeOf = c => mix(masonryOf(c), c.surface?.rubble ?? c.ink?.rockMid ?? U.slateShadow, 0.5);
const BRICK = mix(U.weatheredBrick, L.weatheredCoral, 0.5), EARTH = mix(U.oxidizedMetal, U.urbanVegetation, 0.45);
const inkOutline = c => c.ink?.outline ?? U.structuralVoid;
const rubbleOf = (c, material, share) => mix(c.ink?.rockMid ?? U.dustyStucco, material, share);
const caseColours = c => CASE_COLOURS[c.variant] ?? CASE_COLOURS['gun-case'];
const materialOf = c => resolveSwatch(c.material, c.materialFallback ?? c.ink?.fence ?? U.oxidizedMetal, c.overrides);

/** The role names a resolver knows, besides `theme.<ink role>`. */
export const ART_ROLE_NAMES = Object.freeze(Object.keys(FIXED_ROLES));

/** Whether `role` is one `resolveArtRole` resolves: a fixed role, or `theme.<key>` for a theme ink role. */
export function artRoleKnown(role, ink = themeColors(DEFAULT_THEME)) {
  if (Object.hasOwn(FIXED_ROLES, role)) return true;
  return role.startsWith('theme.') && typeof ink[role.slice(6)] === 'number';
}

/**
 * Resolve an art role to a colour. `context` carries what a role may depend on: `ink` (the theme's colours),
 * `material` (a material name from the record), `materialFallback`, staged swatch `overrides` and `variant` (a container's). An unknown role
 * draws the theme's outline ink, the neutral fallback, so a broken file still shows its shape.
 */
export function resolveArtRole(role, context = {}) {
  if (Object.hasOwn(FIXED_ROLES, role)) return FIXED_ROLES[role](context);
  if (role?.startsWith('theme.')) { const v = context.ink?.[role.slice(6)]; if (typeof v === 'number') return v; }
  return context.ink?.outline ?? U.structuralVoid;
}
