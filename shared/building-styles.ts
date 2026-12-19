/**
 * Shared building styles as data (#2013, 11.2.3 "Share roof styles across buildings").
 * `config/building-styles.json` holds each style's roof finish and paint names and the styles
 * each building class draws from by default. This module checks it once and freezes it; it
 * sits outside `config/`, which imports nothing beyond itself, because the check needs the
 * appearance vocabulary. The map reads the names and class lists; `public/building-styles.js`
 * expands a style for the client. It holds names only: `public/appearance.js` stays the only
 * place a name becomes a colour (29.4.2, #1695 A6), and the finishes' rib pitch and ridge mix
 * stay in the client.
 */
import data from './config/building-styles.json' with { type: 'json' };
import { ROOF_FINISH_NAMES, appearanceNameIssues, isAppearanceName, type ColourName, type RoofFinishName } from './appearance-names.ts';

/** The kinds of building a builder asks styles for; each names its class in code. */
export const BUILDING_CLASSES = Object.freeze([
  'storefront', 'compound', 'hall', 'warehouse', 'post', 'shed', 'office',
  'gas-station', 'collapsed-parking', 'ruined-restaurant',
] as const);
export type BuildingClass = typeof BUILDING_CLASSES[number];

export interface BuildingStyle {
  readonly finish: RoofFinishName;
  readonly roofPaint: ColourName;
  readonly roofRim: ColourName;
  readonly wallMaterial: ColourName;
  readonly floorMaterial: ColourName;
  readonly interiorTrim: ColourName;
  /** The sign's colours. A style without one draws no sign, wherever a builder placed it. */
  readonly roofSign?: { readonly color: ColourName; readonly backing: ColourName; readonly stripe: ColourName };
}

const PAINTS = ['roofPaint', 'roofRim', 'wallMaterial', 'floorMaterial', 'interiorTrim'] as const;
const SIGN = ['color', 'backing', 'stripe'] as const;
const KEYS = new Set<string>(['finish', ...PAINTS, 'roofSign']);

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Every problem in a styles document, as readable messages; empty when it is sound. */
export function buildingStyleIssues(value: unknown): string[] {
  if (!isObject(value) || !isObject(value.styles) || !isObject(value.classes)) return ['building styles need "styles" and "classes" objects'];
  const issues: string[] = [];
  const styles = value.styles, names = new Set(Object.keys(styles));
  for (const [name, style] of Object.entries(styles)) {
    if (!isObject(style)) { issues.push(`${name}: a style is an object`); continue; }
    for (const key of Object.keys(style)) if (!KEYS.has(key)) issues.push(`${name}: unknown field ${key}`);
    if (!isAppearanceName('finish', style.finish)) issues.push(`${name}.finish: one of ${ROOF_FINISH_NAMES.join(', ')}, not ${JSON.stringify(style.finish)}`);
    for (const key of PAINTS) if (style[key] === undefined) issues.push(`${name}: needs ${key}`);
    const sign = style.roofSign;
    if (sign !== undefined && (!isObject(sign) || SIGN.some(key => sign[key] === undefined) || Object.keys(sign).some(key => !(SIGN as readonly string[]).includes(key)))) {
      issues.push(`${name}.roofSign: needs exactly ${SIGN.join(', ')}`);
    }
    const { finish: _finish, ...paints } = style;
    issues.push(...appearanceNameIssues(paints, name));
  }
  const classes = value.classes;
  for (const cls of BUILDING_CLASSES) if (!(cls in classes)) issues.push(`classes: needs ${cls}`);
  for (const [cls, list] of Object.entries(classes)) {
    if (!(BUILDING_CLASSES as readonly string[]).includes(cls)) issues.push(`classes: unknown class ${cls}`);
    issues.push(...styleListIssues(list, `classes.${cls}`, names));
  }
  return issues;
}

/** Problems in one class's style list: it must name at least one known style. */
export function styleListIssues(list: unknown, at: string, names: ReadonlySet<string> = new Set(Object.keys(BUILDING_STYLES))): string[] {
  if (!Array.isArray(list) || !list.length) return [`${at}: a non-empty list of style names`];
  return list.filter(name => !names.has(name)).map(name => `${at}: unknown style ${JSON.stringify(name)}`);
}

const issues = buildingStyleIssues(data);
if (issues.length) throw new Error(`shared/config/building-styles.json: ${issues.join('; ')}`);

const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === 'object') { for (const inner of Object.values(value)) deepFreeze(inner); Object.freeze(value); }
  return value;
};

/** Each style's finish and paint names, by style name. */
export const BUILDING_STYLES: Readonly<Record<string, BuildingStyle>> = deepFreeze(structuredClone(data.styles) as Record<string, BuildingStyle>);

/** The styles each class draws from unless a brief names its own (`buildingStyles` in 56). */
export const DEFAULT_CLASS_STYLES: Readonly<Record<BuildingClass, readonly string[]>> =
  deepFreeze(structuredClone(data.classes) as Record<BuildingClass, string[]>);
