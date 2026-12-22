// Palettes for the arena renderer (11.1, 29.4). Presentation only: nothing here reaches the
// simulation, the wire, a recording or a saved map, so switching a palette changes pixels and nothing else.

/** Open rear hatch, in world units. */
export const OPEN_HATCH = {
  halfWidth: 12, alpha: 0.9,
  strokes: [{ offset: 0, width: 4, colour: 0x222d2d }, { offset: 5, width: 2, colour: 0xb9c7b8 }],
};

/** Color Palette v1.0, 11.1's swatches as Corey supplied them; a test holds this equal to the document. */
export const SWATCHES = Object.freeze({
  version: '1.0-working',
  urban: { nightAsphalt: '#49535A', coolConcrete: '#7C8088', slateShadow: '#5B6169', weatheredBrick: '#7A5A54', dirtySidewalk: '#9A9389', structuralVoid: '#29333D', dustyStucco: '#B0A497', oxidizedMetal: '#99664C', urbanVegetation: '#68735C' },
  legacy: { storefrontTeal: '#4F8C92', oldSignRed: '#B5544F', awningsYellow: '#C69A49', dirtyCream: '#CFC5AF', weatheredCoral: '#C9775F', fadedViolet: '#766B87', motelTurquoise: '#69AAA3', oldAdvertBlue: '#5579A8', fadedMint: '#91A98C' },
  theatrical: { cobaltBlue: '#305EC4', showtimeMagenta: '#B642B6', hotOrange: '#E87C42', electricTurquoise: '#19BDD3', crimsonRose: '#D8445C', ultraviolet: '#7760C8', deepStageBlue: '#243B82', hotPink: '#EB4B9A', toxicLime: '#A4DF47' },
  gameplay: { signalCyan: '#36D6E7', hazardRed: '#E04545', sodiumAmber: '#F0B43A', prizeGold: '#FFE06B', extractionMint: '#55F0B1', broadcastPink: '#D94BC6' },
});

export const { urban: U, legacy: L, theatrical: T, gameplay: G } = Object.fromEntries(Object.entries(SWATCHES).filter(([, v]) => typeof v === 'object')
  .map(([group, colors]) => [group, Object.fromEntries(Object.entries(colors).map(([key, hex]) => [key, parseInt(hex.slice(1), 16)]))]));

const channels = c => [c >> 16 & 255, c >> 8 & 255, c & 255];
/** `a` moved a share `t` of the way to `b`, per channel, rounded. */
export function mix(a, b, t) {
  const [ar, ag, ab] = channels(a), [br, bg, bb] = channels(b);
  return Math.round(ar + (br - ar) * t) << 16 | Math.round(ag + (bg - ag) * t) << 8 | Math.round(ab + (bb - ab) * t);
}
/** WCAG relative luminance of an sRGB color. */
function luminance(c) {
  const [r, g, b] = channels(c).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** WCAG contrast ratio, 1 to 21, whichever color is lighter. */
export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// A theme maps the renderer's roles to colors. The roles are what the art is of (ground, floor, wall,
// roof), never which swatch fills them, so a palette is swapped without touching a draw call.
// Objectives, items, actors, traps and hazards keep their own colors: their meanings are #587's.

// Ground-sitting shadows (#1695 A3, B5; #1721): uniform-width soft contact halos in the `groundShadow` role,
// parameterised by height tier (`prop`, `wall`, `roof`). Each theme maps every tier to `{ width, softness, alpha }`,
// settled by paired captures (29.4 "Reviewing an art change").
const GROUND_SHADOW = 0x05080b;
const makeShadowTiers = (propAlpha, wallAlpha, roofAlpha) => Object.freeze({
  prop: Object.freeze({ width: 2.5, softness: 2.0, alpha: propAlpha }),
  wall: Object.freeze({ width: 4.5, softness: 3.0, alpha: wallAlpha }),
  roof: Object.freeze({ width: 7.0, softness: 4.5, alpha: roofAlpha }),
});
const PROTOTYPE_SHADOW_TIERS = makeShadowTiers(0.22, 0.24, 0.26);
const NIGHT_SHADOW_TIERS = makeShadowTiers(0.24, 0.26, 0.28);
const DEEP_NIGHT_SHADOW_TIERS = makeShadowTiers(0.28, 0.30, 0.34);

/** The colors the arena was drawn in before 11.1; retained as an explicit global comparison theme (41.2 step 6). */
const PROTOTYPE = {
  background: 0x162a29, ground: 0x39454c, tuft: 0x568f60, floor: 0x77717a,
  shadow: 0x264439, outline: 0x344d48, wall: 0x92929e, wallLine: 0x586b6b,
  fence: 0x53636b, fenceLine: 0x354c44, crates: [0x8d5669, 0x526f80, 0x8c815a], crateLine: 0x354e44,
  hedge: 0x3f7a47, ruin: 0x77828a,
  pipe: 0x7d6a52, pipeEdge: 0xc2a57c, glass: 0x77dbe3, glassEdge: 0xc1f4f6,
  rock: 0x5c6e68, rockMid: 0x899b91, rockTop: 0xb0bdb0, trunk: 0x4b392c, trunkTop: 0x766047,
  canopy: [0x244b39, 0x3f7747, 0x78a962],
  roofEave: 0x323a4b, roof: 0x4b586b, roofRim: 0x8091a8, roofRidge: 0x748298, roofVent: 0x273240,
  voidFill: 0x0f1a1b, voidLine: 0x1a2c2d, voidRim: 0x3b4d4f, voidEdge: 0x627c7d,
  shade: 0x123330,
  groundShadow: GROUND_SHADOW,
};

/**
 * A night theme from a dozen choices; the rest derive from them. Each keeps the prototype's value
 * order (dark ground, light walls on dark outlines), which already reads at play zoom.
 */
function nightColors(options, swatches) {
  const { U, L } = swatches;
  const { background = U.structuralVoid, ground, floor, wall, outline = U.structuralVoid, fence = U.oxidizedMetal,
    crates, vegetation = U.urbanVegetation, metal = U.oxidizedMetal, glass = L.motelTurquoise, roof, roofRim, shadeTint } = options;
  const white = 0xffffff;
  return {
    background, ground,
    tuft: mix(vegetation, white, 0.12), floor,
    shadow: background, outline, wall, wallLine: mix(wall, outline, 0.55),
    fence, fenceLine: mix(fence, outline, 0.6), crates, crateLine: outline,
    hedge: L.fadedMint, ruin: mix(wall, L.dirtyCream, 0.5),
    pipe: metal, pipeEdge: mix(metal, white, 0.45), glass, glassEdge: mix(glass, white, 0.5),
    rock: mix(U.dustyStucco, ground, 0.35), rockMid: U.dustyStucco, rockTop: mix(U.dustyStucco, white, 0.3),
    trunk: mix(U.weatheredBrick, background, 0.4), trunkTop: U.weatheredBrick,
    canopy: [mix(vegetation, background, 0.5), vegetation, mix(vegetation, U.dustyStucco, 0.35)],
    roofEave: mix(roof, background, 0.45), roof, roofRim, roofRidge: mix(roof, roofRim, 0.3), roofVent: background,
    // Off-playable void reads as a tall dark structure with a crisp coping rim, distinct from both lit and shaded ground (#1606).
    voidFill: mix(background, 0x080c10, 0.55), voidLine: mix(background, U.slateShadow, 0.18),
    voidRim: mix(U.slateShadow, wall, 0.25), voidEdge: mix(wall, U.coolConcrete, 0.45),
    // Out-of-sight dimming is a dark wash tinted by the scene's light; a saturated wash at full value
    // flattened obstacles into the ground beneath it, which the palette test now refuses.
    shade: mix(shadeTint, 0x0e1620, 0.6),
    groundShadow: GROUND_SHADOW,
  };
}

/**
 * Selectable palettes, in menu order. `signature` is the default arena theme (11.1 §5.3, 41.2 step 6, #593); the other
 * scene identities after it are his suggestions, each with roles assigned from its six swatches here.
 */
function makeThemes(swatches) {
  const { U, L, T, G } = swatches;
  const night = options => nightColors(options, swatches);
  return {
    prototype: { label: 'Prototype (comparison)', colors: PROTOTYPE, groundShadowTiers: PROTOTYPE_SHADOW_TIERS },
    signature: {
      label: 'Signature night',
      // Cool slate asphalt, weathered coral and brick, cobalt illumination, hot amber highlights.
      colors: night({ ground: mix(U.nightAsphalt, U.structuralVoid, 0.45),
        floor: U.weatheredBrick, wall: L.weatheredCoral, crates: [L.oldSignRed, L.storefrontTeal, L.awningsYellow],
        roof: mix(U.slateShadow, T.cobaltBlue, 0.3), roofRim: T.hotOrange, shadeTint: T.deepStageBlue }),
      groundShadowTiers: NIGHT_SHADOW_TIERS,
    },
    neonAftermath: {
      label: 'Neon Aftermath',
      colors: night({ ground: mix(U.nightAsphalt, U.structuralVoid, 0.45),
        floor: mix(U.nightAsphalt, L.storefrontTeal, 0.35), wall: U.coolConcrete, crates: [L.storefrontTeal, mix(G.broadcastPink, U.nightAsphalt, 0.2), T.hotOrange],
        roof: mix(U.nightAsphalt, T.cobaltBlue, 0.4), roofRim: T.hotOrange, shadeTint: mix(T.cobaltBlue, U.structuralVoid, 0.5) }),
      groundShadowTiers: NIGHT_SHADOW_TIERS,
    },
    sodiumGraveyard: {
      label: 'Sodium Graveyard',
      colors: night({ ground: mix(U.structuralVoid, U.weatheredBrick, 0.2),
        floor: U.weatheredBrick, wall: mix(U.oxidizedMetal, L.awningsYellow, 0.6), fence: U.oxidizedMetal, crates: [L.awningsYellow, mix(T.electricTurquoise, U.structuralVoid, 0.3), U.oxidizedMetal],
        roof: mix(U.structuralVoid, U.oxidizedMetal, 0.4), roofRim: T.electricTurquoise, shadeTint: U.structuralVoid }),
      groundShadowTiers: DEEP_NIGHT_SHADOW_TIERS,
    },
    deadMall: {
      label: 'Dead Mall District',
      colors: night({ ground: mix(U.slateShadow, U.structuralVoid, 0.6),
        floor: mix(L.weatheredCoral, U.slateShadow, 0.45), wall: L.dirtyCream, crates: [L.weatheredCoral, L.motelTurquoise, mix(L.fadedViolet, L.dirtyCream, 0.3)], vegetation: L.fadedMint,
        roof: mix(U.slateShadow, L.fadedViolet, 0.5), roofRim: L.motelTurquoise, shadeTint: mix(L.fadedViolet, U.structuralVoid, 0.55) }),
      groundShadowTiers: NIGHT_SHADOW_TIERS,
    },
    broadcastLockdown: {
      label: 'Broadcast Lockdown',
      colors: night({ ground: mix(U.structuralVoid, T.deepStageBlue, 0.15),
        floor: mix(U.coolConcrete, T.deepStageBlue, 0.25), wall: U.coolConcrete, crates: [T.crimsonRose, mix(T.deepStageBlue, U.coolConcrete, 0.6), mix(G.prizeGold, U.structuralVoid, 0.3)],
        roof: mix(U.structuralVoid, T.deepStageBlue, 0.6), roofRim: G.signalCyan, shadeTint: T.deepStageBlue }),
      groundShadowTiers: DEEP_NIGHT_SHADOW_TIERS,
    },
  };
}

export const THEMES = Object.freeze(makeThemes({ U, L, T, G }));

export const DEFAULT_THEME = 'signature';
/** A theme's colors by id, or the default's for an id that names none. */
export function themeColors(id, overrides = {}) {
  const theme = Object.hasOwn(THEMES, id) ? id : DEFAULT_THEME;
  const swatches = overrides.swatches ?? {};
  const source = Object.keys(swatches).length ? makeThemes(resolveSwatchGroups(swatches)) : THEMES;
  const roles = overrides.themes?.[theme] ?? {};
  if (!Object.keys(roles).length) return source[theme].colors;
  const colors = { ...source[theme].colors };
  for (const [role, value] of Object.entries(roles)) {
    if (!Object.hasOwn(colors, role)) throw new Error(`Unknown theme role "${role}"`);
    if (Array.isArray(colors[role])) {
      if (!Array.isArray(value) || value.length !== colors[role].length) throw new Error(`Expected ${colors[role].length} colors for ${role}`);
      colors[role] = value.map(expression => resolveColorExpression(expression, swatches));
    } else colors[role] = resolveColorExpression(value, swatches);
  }
  return colors;
}
/** A theme's ground shadow tier table (`{ prop, wall, roof }`), or the default theme's. */
export const groundShadowTiers = id => (Object.hasOwn(THEMES, id) ? THEMES[id] : THEMES[DEFAULT_THEME]).groundShadowTiers;
/** Resolve one ground shadow tier name (`prop`, `wall`, `roof`) to `{ width, softness, alpha }` in theme `id`. */
export function groundShadowTier(id, tier) {
  const tiers = groundShadowTiers(id);
  if (!Object.hasOwn(tiers, tier)) throw new Error(`Unknown ground shadow tier "${tier}"`);
  return tiers[tier];
}
/** `#rrggbb` for CSS and Phaser's string APIs. */
export const css = c => `#${c.toString(16).padStart(6, '0')}`;

const SWATCH_GROUPS = { U: 'urban', L: 'legacy', T: 'theatrical', G: 'gameplay' };
/** A swatch has one editable key, including when a CLI supplied a short alias. */
export function swatchKey(input) {
  const parts = input.split('.');
  const group = parts.length === 2 ? SWATCH_GROUPS[parts[0]] ?? parts[0]
    : Object.values(SWATCH_GROUPS).find(key => Object.hasOwn(SWATCHES[key], input));
  const name = parts.at(-1);
  if (!Object.values(SWATCH_GROUPS).includes(group) || !Object.hasOwn(SWATCHES[group], name)) throw new Error(`Unknown swatch "${input}"`);
  return `${group}.${name}`;
}

/** Resolve documented swatch names, hex colors and nested mix(a, b, t), without executing code. */
export function resolveColorExpression(expression, overrides = {}, visiting = new Set()) {
  if (Number.isInteger(expression) && expression >= 0 && expression <= 0xffffff) return expression;
  if (typeof expression !== 'string') throw new Error('Expected a color expression');
  const input = expression.trim();
  if (/^#[0-9a-f]{6}$/i.test(input)) return parseInt(input.slice(1), 16);
  const match = /^mix\((.*)\)$/.exec(input);
  if (match) {
    let depth = 0, start = 0;
    const args = [];
    for (let i = 0; i < match[1].length; i++) {
      const char = match[1][i];
      if (char === '(') depth++;
      if (char === ')') depth--;
      if (char === ',' && depth === 0) { args.push(match[1].slice(start, i).trim()); start = i + 1; }
    }
    args.push(match[1].slice(start).trim());
    const amount = Number(args[2]);
    if (depth !== 0 || args.length !== 3 || !args[2] || !Number.isFinite(amount) || amount < 0 || amount > 1) throw new Error(`Invalid mix expression "${input}"`);
    return mix(resolveColorExpression(args[0], overrides, visiting), resolveColorExpression(args[1], overrides, visiting), amount);
  }
  const key = swatchKey(input);
  const [group, name] = key.split('.');
  const alias = Object.keys(SWATCH_GROUPS).find(alias => SWATCH_GROUPS[alias] === group);
  const value = overrides[key] ?? overrides[`${alias}.${name}`] ?? overrides[name];
  if (value === undefined) return parseInt(SWATCHES[group][name].slice(1), 16);
  if (visiting.has(key)) throw new Error(`Cyclic swatch override "${key}"`);
  const next = new Set(visiting); next.add(key);
  return resolveColorExpression(value, overrides, next);
}

export function resolveSwatchGroups(overrides = {}) {
  return Object.fromEntries(Object.entries(SWATCH_GROUPS).map(([alias, group]) => [alias,
    Object.fromEntries(Object.keys(SWATCHES[group]).map(name => [name, resolveColorExpression(`${group}.${name}`, overrides)]))]));
}
