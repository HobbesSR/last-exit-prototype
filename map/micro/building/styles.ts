import type { BuildingStyleName, WearName } from '../../../shared/appearance-names.ts';
import type { BuildingAppearance } from '../../../shared/types.ts';
import { rng } from '../random.ts';

/*
 * Shared building styles, map side (#2013 stage 2, 11.2.3 "Share roof styles across buildings").
 * Off unless a brief sets `buildingStyles: true`. When it is on, a building descriptor names a
 * style and a wear level, and keeps only the placement of its sign and neglect marks; the client
 * resolves the style (`public/building-styles.js`). Wear rolls, sign placement and neglect
 * scatter are drawn exactly as with the switch off, so only the paint changes.
 */

/**
 * The styles each kind of building draws from. These are content choices, judged in the Map Lab;
 * a style may serve several classes, and a class lists only constructions that suit it.
 */
export const CLASS_STYLES = Object.freeze({
  storefront: ['teal-shopfront', 'coral-stucco', 'cream-concrete', 'violet-brick', 'sign-red-stucco'],
  compound: ['violet-brick', 'coral-stucco', 'cream-concrete'],
  hall: ['teal-shopfront', 'coral-stucco', 'cream-concrete', 'slate-works'],
  warehouse: ['teal-shopfront', 'slate-works', 'advert-blue-metal'],
  post: ['advert-blue-metal'],
  shed: ['slate-works'],
  office: ['advert-blue-metal'],
  'gas-station': ['motel-turquoise'],
  'collapsed-parking': ['bare-concrete'],
  'ruined-restaurant': ['sign-red-stucco'],
} satisfies Record<string, readonly BuildingStyleName[]>);

export type BuildingClass = keyof typeof CLASS_STYLES;

/** Whether the brief turns shared building styles on (#2013 stage 2). */
export function stylesOn(brief: { parameters?: Readonly<Record<string, unknown>> | undefined }): boolean {
  return brief.parameters?.buildingStyles === true;
}

/** A class's style list when the brief turns styles on, else nothing. */
export function classStyles(brief: { parameters?: Readonly<Record<string, unknown>> | undefined }, cls: BuildingClass): readonly BuildingStyleName[] | undefined {
  return stylesOn(brief) ? CLASS_STYLES[cls] : undefined;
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
export function classAppearance(brief: { parameters?: Readonly<Record<string, unknown>> | undefined }, cls: BuildingClass, preset: BuildingAppearance, seed = 0): BuildingAppearance {
  const styles = classStyles(brief, cls);
  return styles ? styledAppearance(preset, pickStyle(styles, seed, cls)) : preset;
}
