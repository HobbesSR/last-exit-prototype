import type { BuildingStyleName, WearName } from '../../../shared/appearance-names.ts';
import { BUILDING_CLASSES, DEFAULT_CLASS_STYLES, styleListIssues, type BuildingClass } from '../../../shared/building-styles.ts';
import type { Marks } from './wear-geometry.ts';
import type { BuildingAppearance } from '../../../shared/types.ts';
import { rng } from '../random.ts';

/*
 * Shared building styles, map side (#2013, 56 "Shared building styles"). A building descriptor
 * names a style and wear level and keeps sign placement and neglect marks. The client resolves
 * the style (`public/building-styles.js`).
 *
 * Each class draws from its default list in `shared/config/building-styles.json`.
 * Brief parameters are scalars, so a string names lists
 * for some classes, such as `'storefront: violet-brick, coral-stucco; hall: slate-works'`, and
 * the rest keep their defaults.
 */

export type { BuildingClass };
type Briefed = { parameters?: Readonly<Record<string, unknown>> | undefined };

/**
 * The lists a `buildingStyles` string names, by class. Each class and style must be known and
 * each list non-empty, so a typo fails loudly rather than drawing a neutral building.
 */
export function parseClassStyles(spec: string): Partial<Record<BuildingClass, readonly BuildingStyleName[]>> {
  const lists: Partial<Record<BuildingClass, readonly BuildingStyleName[]>> = {};
  for (const entry of spec.split(';').map(part => part.trim())) {
    if (!entry) throw new Error('buildingStyles: expected class:style entries separated by semicolons.');
    const colon = entry.indexOf(':');
    const cls = (colon < 0 ? entry : entry.slice(0, colon)).trim();
    if (!(BUILDING_CLASSES as readonly string[]).includes(cls)) throw new Error(`buildingStyles: unknown class ${cls}; the classes are ${BUILDING_CLASSES.join(', ')}`);
    const names = colon < 0 ? '' : entry.slice(colon + 1).trim();
    const list = names ? names.split(',').map(name => name.trim()) : [];
    const issues = styleListIssues(list, `buildingStyles.${cls}`);
    if (issues.length) throw new Error(issues.join('; '));
    lists[cls as BuildingClass] = list;
  }
  return lists;
}

/** A class's configured style list. */
export function classStyles(brief: Briefed, cls: BuildingClass): readonly BuildingStyleName[] {
  const value = brief.parameters?.buildingStyles;
  if (typeof value === 'string' && value.trim()) return parseClassStyles(value)[cls] ?? DEFAULT_CLASS_STYLES[cls];
  return DEFAULT_CLASS_STYLES[cls];
}

/**
 * One style from a list, drawn on its own stream from a seed. Pieces that share the seed (a
 * compound's rooms, a hall's bays) share the style; the wear roll is not consumed.
 */
export function pickStyle(styles: readonly BuildingStyleName[], seed: number, channel: string): BuildingStyleName {
  if (styles.length === 1) return styles[0]!;
  return styles[Math.floor(rng(seed, `${channel}:style`).next() * styles.length)]!;
}

/** The wear a fixed preset shows: scorched is damaged, any other neglect weathered. */
function presetWear(appearance: Marks): WearName | undefined {
  return appearance.neglect?.scorchMark ? 'damaged' : appearance.neglect ? 'weathered' : undefined;
}

/**
 * A descriptor names its style and wear. The sign keeps its placement
 * and the neglect marks their geometry; the style decides whether a sign is drawn and in what.
 */
export function styledAppearance(appearance: Marks, style: BuildingStyleName, wear: WearName | undefined = presetWear(appearance)): BuildingAppearance {
  const sign = appearance.roofSign;
  return {
    style,
    ...(wear ? { wear } : {}),
    ...(sign ? { roofSign: { dx: sign.dx, dy: sign.dy, w: sign.w, h: sign.h } } : {}),
    ...(appearance.neglect ? { neglect: appearance.neglect } : {}),
  };
}

/** A fixed appearance as its class's style. */
export function classAppearance(brief: Briefed, cls: BuildingClass, preset: Marks, seed = 0): BuildingAppearance {
  const styles = classStyles(brief, cls);
  return styledAppearance(preset, pickStyle(styles, seed, cls));
}
