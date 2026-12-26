/*
 * How broken masonry looks (#1830, 11.2.2 "Where a wall broke"). `broken-masonry.js` works out where each piece goes and reads
 * its sizes, counts and colours here. Lengths are world units. A pair is a least and a most, unless its comment says otherwise. A tint is the ink
 * it mixes towards and how far.
 */

/** A wall's torn end: how deep it is cut back, at most this share of the wall, in three courses. Each split is where a course ends along the cut, with its spread. */
export const CUT = { bite: 7, share: 0.25, splits: [[0.28, 0.12], [0.62, 0.12]] };

/** One stone. `corners` is the fewest and how many more there can be. `size` and `flat` are the least of the radius, and its spread. */
export const STONE = {
  corners: [3, 2.6], uneven: 0.5, size: [0.8, 0.4], flat: [0.55, 0.35],
  /** How strongly sizes lean to the small end: mostly grit, with a few real chunks. */
  grit: 2.2,
  /** Tones by share of the stones, the first whose `below` is past the stone's own number. */
  tones: [{ below: 0.35, tint: ['white', 0.2] }, { below: 0.7, tint: ['outline', 0.08] }, { below: Infinity, tint: ['outline', 0.32] }],
  /** Only stones this large get a contour, so small ones read as grit and not as beads. */
  contour: { from: 4, width: 1, tint: ['outline', 0.6] },
};

/** Flat stones on the floor past a break: how far they lie, thinning outward, and how they fan. */
export const SCATTER = { count: 11, from: 1, reach: 22, thin: 1.3, stray: 4, side: 2, fan: 0.35, size: [1.2, 4.5], tint: ['ground', 0.3] };

/** Stones over a torn end. `across` is in half thicknesses of the wall, and `back` is how far in from the end. */
export const CAP = [
  { across: -0.7, size: [3.4, 5.2], even: true, back: [1, 3.5] },
  { across: 0.75, size: [3.4, 5.2], even: true, back: [1, 3.5] },
  { across: 0.1, size: [2, 4], back: [1, 3.5] },
  { across: -0.2, size: [2, 4], back: [5, 9] },
  { across: 0.5, size: [2, 4], back: [5, 9] },
];

/** Where rubble rests against a wall, within `rest` of it: banks of scree, the lower one first, and chunks in them. */
export const SEAM = {
  rest: 5, step: 5, blend: ['rockMid', 0.5],
  /** `reach` is out over the pile and `climb` up the wall. Both thin out over `taper` steps at the ends. */
  banks: [{ reach: 6.5, climb: 2.5, tint: ['outline', 0.28] }, { reach: 4, climb: 4.5 }], least: 0.35, taper: 1.5,
  chunks: { share: 0.42, size: [1.8, 6.2], spread: 5, inward: 0.35 },
};

/** A torn roof's edge: where the sheeting is cut along a cell's side and how far each point hangs, and the odd broken batten. */
export const TORN_ROOF = {
  cuts: [0, 0.14, 0.3, 0.44, 0.6, 0.78, 0.9, 1], hang: [1, 10], edge: ['outline', 0.5],
  battens: { at: [0.25, 0.7], share: 0.6, reach: [9, 14], width: 2, contour: 4, tint: ['outline', 0.45] },
};
