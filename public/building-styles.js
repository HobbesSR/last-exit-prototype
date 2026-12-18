// Shared building styles, client side (#2013 stage 2, 11.2.3 "Share roof styles across buildings").
// A style is a construction and its paints, named by how it looks and free to span building
// classes and districts. Map data names the style and a wear level; this catalog fills in the
// names, and `public/appearance.js` stays the only place a name becomes a colour (29.4.2).
// `shared/appearance-names.ts` lists the style and finish names; the names test holds the keys
// here to those lists.

/** Roof constructions: rib pitch as a multiple of the roof binding's, and the ridge's cream mix. */
export const ROOF_FINISHES = Object.freeze({
  'folded-metal': Object.freeze({ pitch: 1, highlight: 0.12 }),
  'broad-panel': Object.freeze({ pitch: 2, highlight: 0.08 }),
});

const sign = (color, backing, stripe) => Object.freeze({ color, backing, stripe });
const style = (finish, roofPaint, roofRim, wallMaterial, floorMaterial, interiorTrim, roofSign = null) =>
  Object.freeze({ finish, roofPaint, roofRim, wallMaterial, floorMaterial, interiorTrim, roofSign });

/** Each style's finish and paints. A style without a sign draws none, wherever the builder placed one. */
export const BUILDING_STYLES = Object.freeze({
  'teal-shopfront': style('folded-metal', 'storefrontTeal', 'weatheredCoral', 'warmMasonry', 'concrete', 'storefrontTeal',
    sign('weatheredCoral', 'structuralVoid', 'dirtyCream')),
  'coral-stucco': style('folded-metal', 'weatheredCoral', 'storefrontTeal', 'dustyStucco', 'warmMasonry', 'storefrontTeal',
    sign('storefrontTeal', 'structuralVoid', 'awningsYellow')),
  'cream-concrete': style('broad-panel', 'dirtyCream', 'oldSignRed', 'coolConcrete', 'slatePaving', 'oldSignRed',
    sign('oldSignRed', 'structuralVoid', 'weatheredCoral')),
  'violet-brick': style('broad-panel', 'fadedViolet', 'dirtyCream', 'weatheredBrick', 'slatePaving', 'storefrontTeal'),
  'advert-blue-metal': style('folded-metal', 'oldAdvertBlue', 'sodiumAmber', 'oxidizedMetal', 'concrete', 'sodiumAmber',
    sign('sodiumAmber', 'structuralVoid', 'dirtyCream')),
  'slate-works': style('broad-panel', 'slateShadow', 'sodiumAmber', 'metal', 'concrete', 'oxidizedMetal',
    sign('oxidizedMetal', 'structuralVoid', 'sodiumAmber')),
  'motel-turquoise': style('folded-metal', 'motelTurquoise', 'electricTurquoise', 'coolConcrete', 'concrete', 'motelTurquoise',
    sign('electricTurquoise', 'structuralVoid', 'sodiumAmber')),
  'bare-concrete': style('broad-panel', 'coolConcrete', 'structuralVoid', 'coolConcrete', 'concrete', 'coolConcrete',
    sign('oldAdvertBlue', 'structuralVoid', 'dirtyCream')),
  'sign-red-stucco': style('folded-metal', 'oldSignRed', 'weatheredCoral', 'dustyStucco', 'warmMasonry', 'oldSignRed',
    sign('oldSignRed', 'structuralVoid', 'dirtyCream')),
});

/**
 * A building descriptor with its style's finish and paints filled in. The descriptor keeps its
 * sign placement, neglect marks and wear; a descriptor without a known style is returned as is.
 */
export function expandBuildingStyle(desc) {
  const found = desc?.style ? BUILDING_STYLES[desc.style] : undefined;
  if (!found) return desc;
  const { roofSign, ...paints } = found;
  return {
    ...desc,
    ...paints,
    roofSign: roofSign && desc.roofSign ? { ...roofSign, ...desc.roofSign } : undefined,
  };
}
