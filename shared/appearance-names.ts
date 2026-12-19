/**
 * The appearance vocabulary map data may name (29.4.2 "Appearance names", #1697).
 *
 * Map data chooses appearance by meaning: a material, a tint, a wear state, a theme and named
 * pieces along an outline. It never carries renderer colours or art file names. `public/appearance.js`
 * stays the only place a name becomes a colour (#1695 A6); `tests/appearance-names.test.js` pins its
 * swatch keys to these lists, so a name added here without a colour, or a colour without a name, fails.
 *
 * Unknown names are reported, not refused: the renderer falls back to a neutral look, and the
 * authoring tools list and mark them (`appearanceNameIssues`).
 */
// The style names only: `building-styles.ts` checks the styles against this module.
import styleData from './config/building-styles.json' with { type: 'json' };

/** Static material names, resolved to base fills by `MATERIAL_SWATCH`. */
export const MATERIAL_NAMES = Object.freeze([
  'asphalt', 'nightAsphalt', 'slatePaving', 'slateShadow', 'concrete', 'coolConcrete', 'sidewalk',
  'dirtySidewalk', 'warmMasonry', 'brick', 'weatheredBrick', 'stucco', 'dustyStucco', 'metal',
  'oxidizedMetal', 'vegetation', 'urbanVegetation', 'structuralVoid',
  'storefrontTeal', 'weatheredCoral', 'awningsYellow', 'oldSignRed', 'dirtyCream', 'fadedViolet',
  'motelTurquoise', 'oldAdvertBlue', 'fadedMint',
] as const);

/** Theatrical tint names, resolved by `TINT_SWATCH`. Lighting and accent fields may name these too. */
export const TINT_NAMES = Object.freeze([
  'cobaltBlue', 'deepStageBlue', 'hotOrange', 'sodiumAmber', 'showtimeMagenta', 'electricTurquoise',
  'crimsonRose', 'ultraviolet', 'hotPink', 'toxicLime', 'signalCyan', 'hazardRed', 'prizeGold',
  'extractionMint', 'broadcastPink',
] as const);

/**
 * Wear states. Absent means kept; `weathered` is the token form of the older `weathered: true`.
 * `damaged` is a building's worst wear level (#2013); obstacles use `weathered` only.
 */
export const WEAR_NAMES = Object.freeze(['weathered', 'damaged'] as const);

/**
 * Shared building styles (#2013, 11.2.3 "Share roof styles across buildings"). A style names a
 * construction and its paints by how it looks, never by building class. The styles are data in
 * `config/building-styles.json` (checked by `building-styles.ts`), so a style is added or
 * restyled without code. A building descriptor that names a style carries no colour fields.
 */
export const BUILDING_STYLE_NAMES: readonly string[] = Object.freeze(Object.keys(styleData.styles));

/** Roof constructions a building style draws with (`ROOF_FINISHES` in `public/building-styles.js`). */
export const ROOF_FINISH_NAMES = Object.freeze(['folded-metal', 'broad-panel'] as const);

/**
 * Skin families a builder may ask for. A skin without the family draws `plain`, as door and window
 * decals already do (`Decal.theme`).
 */
export const THEME_NAMES = Object.freeze(['plain', 'hut', 'depot', 'compound'] as const);

/**
 * Meaning-level pieces along a run or polygon outline (#1695 E3). A piece dresses geometry the
 * builder already decided: over a gap it names the opening, elsewhere it is surface treatment only.
 * It never decides passability, and a skin that lacks the piece draws the plain geometry.
 */
export const PIECE_NAMES = Object.freeze(['gate', 'broken', 'doorway', 'post', 'end'] as const);

export type MaterialName = typeof MATERIAL_NAMES[number];
export type TintName = typeof TINT_NAMES[number];
/** Any name a colour field may hold: a material or a tint. */
export type ColourName = MaterialName | TintName;
export type WearName = typeof WEAR_NAMES[number];
/** A style's name; which names exist is data (`BUILDING_STYLE_NAMES`). */
export type BuildingStyleName = string;
export type RoofFinishName = typeof ROOF_FINISH_NAMES[number];
export const RUN_KIND_NAMES = Object.freeze(['fence', 'pipe', 'hedge', 'ruin', 'trim'] as const);
export type RunKind = typeof RUN_KIND_NAMES[number];
export type ThemeName = typeof THEME_NAMES[number];
export type PieceName = typeof PIECE_NAMES[number];

const COLOURS = new Set<string>([...MATERIAL_NAMES, ...TINT_NAMES]);
const LISTS = {
  colour: COLOURS,
  wear: new Set<string>(WEAR_NAMES),
  style: new Set<string>(BUILDING_STYLE_NAMES),
  finish: new Set<string>(ROOF_FINISH_NAMES),
  theme: new Set<string>(THEME_NAMES),
  runKind: new Set<string>(RUN_KIND_NAMES),
  piece: new Set<string>(PIECE_NAMES),
} as const;

/** Which vocabulary a field draws from. */
export type NameKind = keyof typeof LISTS;

/** Whether `value` is a known name of the given kind. */
export function isAppearanceName(kind: NameKind, value: unknown): boolean {
  return typeof value === 'string' && LISTS[kind].has(value);
}

/** Field names whose value is a colour name, wherever they appear in an appearance descriptor. */
const COLOUR_FIELDS = new Set([
  'material', 'floorMaterial', 'wallMaterial', 'roofPaint', 'freightPaint', 'roofRim', 'interiorTrim',
  'color', 'backing', 'stripe', 'stripeColor', 'seamColor', 'coreColor', 'ejectionColor', 'tint',
]);

/**
 * Every unknown or legacy name in an appearance descriptor, as readable messages with their path.
 * Walks any descriptor shape (building, obstacle, element, map, outline), so new fields need no
 * new checker. A number in a colour field is a legacy raw colour: still drawn, but reported.
 */
export function appearanceNameIssues(appearance: unknown, path = 'appearance'): string[] {
  const issues: string[] = [];
  const visit = (value: unknown, at: string, key: string | null): void => {
    if (Array.isArray(value)) {
      value.forEach((entry, i) => visit(entry, `${at}[${i}]`, key === 'pieces' ? 'piece' : null));
      return;
    }
    if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) visit(v, `${at}.${k}`, k);
      if (key === 'piece') check('piece', (value as { name?: unknown }).name, `${at}.name`);
      return;
    }
    if (key === null) return;
    if (COLOUR_FIELDS.has(key)) {
      if (typeof value === 'number') issues.push(`${at}: legacy raw colour ${value}; name a material or tint instead`);
      else check('colour', value, at);
    } else if (key === 'wear' && typeof value === 'string') check('wear', value, at);
    else if (key === 'style') check('style', value, at);
    else if (key === 'theme') check('theme', value, at);
    else if (key === 'runKind') check('runKind', value, at);
  };
  const check = (kind: NameKind, value: unknown, at: string) => {
    if (!isAppearanceName(kind, value)) issues.push(`${at}: unknown ${kind} name ${JSON.stringify(value)}`);
  };
  visit(appearance, path, null);
  return issues;
}
