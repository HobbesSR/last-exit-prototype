import type { BuildingStyleName, WearName } from '../../../shared/appearance-names.ts';
import { BUILDING_CLASSES, DEFAULT_CLASS_STYLES, styleListIssues, type BuildingClass } from '../../../shared/building-styles.ts';
import type { BuildingAppearance } from '../../../shared/types.ts';
import { rng } from '../random.ts';

/*
 * Shared building styles, map side (#2013 stage 2, 56 "Shared building styles").
 * Off unless a brief sets `buildingStyles`. When it is on, a building descriptor names a style
 * and a wear level, and keeps only the placement of its sign and neglect marks; the client
 * resolves the style (`public/building-styles.js`). Wear rolls, sign placement and neglect
 * scatter are drawn exactly as with the switch off, so only the paint changes.
 *
 * `buildingStyles: true` draws each class from its default list in
 * `shared/config/building-styles.json`. Brief parameters are scalars, so a string names lists
 * for some classes, such as `'storefront: violet-brick, coral-stucco; hall: slate-works'`, and
 * the rest keep their defaults.
 */

export type { BuildingClass };
type Briefed = { parameters?: Readonly<Record<string, unknown>> | undefined };

/** Whether the brief turns shared building styles on (#2013 stage 2). */
export function stylesOn(brief: Briefed): boolean {
  const value = brief.parameters?.buildingStyles;
  return value === true || (typeof value === 'string' && value.trim() !== '');
}

/**
 * The lists a `buildingStyles` string names, by class. Each class and style must be known and
 * each list non-empty, so a typo fails loudly rather than drawing a neutral building.
 */
export function parseClassStyles(spec: string): Partial<Record<BuildingClass, readonly BuildingStyleName[]>> {
  const lists: Partial<Record<BuildingClass, readonly BuildingStyleName[]>> = {};
  for (const entry of spec.split(';').map(part => part.trim()).filter(Boolean)) {
    const colon = entry.indexOf(':');
    const cls = (colon < 0 ? entry : entry.slice(0, colon)).trim();
    if (!(BUILDING_CLASSES as readonly string[]).includes(cls)) throw new Error(`buildingStyles: unknown class ${cls}; the classes are ${BUILDING_CLASSES.join(', ')}`);
    const list = colon < 0 ? [] : entry.slice(colon + 1).split(',').map(name => name.trim()).filter(Boolean);
    const issues = styleListIssues(list, `buildingStyles.${cls}`);
    if (issues.length) throw new Error(issues.join('; '));
    lists[cls as BuildingClass] = list;
  }
  return lists;
}

/** A class's style list when the brief turns styles on, else nothing. */
export function classStyles(brief: Briefed, cls: BuildingClass): readonly BuildingStyleName[] | undefined {
  const value = brief.parameters?.buildingStyles;
  if (value === true) return DEFAULT_CLASS_STYLES[cls];
  if (!stylesOn(brief)) return undefined;
  return parseClassStyles(value as string)[cls] ?? DEFAULT_CLASS_STYLES[cls];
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
function presetWear(appearance: BuildingAppearance): WearName | undefined {
  return appearance.neglect?.scorchMark ? 'damaged' : appearance.neglect ? 'weathered' : undefined;
}

/**
 * A descriptor that names a style in place of the preset's paints. The sign keeps its placement
 * and the neglect marks their geometry; the style decides whether a sign is drawn and in what.
 */
export function styledAppearance(appearance: BuildingAppearance, style: BuildingStyleName, wear: WearName | undefined = presetWear(appearance)): BuildingAppearance {
  const sign = appearance.roofSign;
  return {
    style,
    ...(wear ? { wear } : {}),
    ...(sign ? { roofSign: { dx: sign.dx, dy: sign.dy, w: sign.w, h: sign.h } } : {}),
    ...(appearance.neglect ? { neglect: appearance.neglect } : {}),
  };
}

/** A fixed preset as its class's style when the brief turns styles on; otherwise the preset. */
export function classAppearance(brief: Briefed, cls: BuildingClass, preset: BuildingAppearance, seed = 0): BuildingAppearance {
  const styles = classStyles(brief, cls);
  return styles ? styledAppearance(preset, pickStyle(styles, seed, cls)) : preset;
}
