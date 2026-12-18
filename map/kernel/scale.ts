import { SCALE } from '../../shared/config/scale.ts';

/**
 * Body scale and passage widths in cells, as `shared/config/scale.json` states them (docs 52,
 * "Units and scale"; #2004). The radii are the default content's bodies in cells, about 0.47 and 0.68
 * cells across; 2 cells is a doorway, and a 0.625-cell squeeze admits a contestant and not a hunter.
 */
export const CELL_SCALE = SCALE.cells;

/**
 * A cell is a whole number of world units (52, "Coordinates"), so cell arithmetic and
 * world arithmetic agree exactly on the dyadic fractions builders use (a quarter-cell wall).
 */
export const isCellSize = (n: number): boolean => Number.isSafeInteger(n) && n > 0;

/** The shortest straight stretch of passable segments a hunter can pass through (#73). */
export const MIN_PORTAL_LENGTH = Math.ceil(2 * CELL_SCALE.hunterRadius);

/**
 * The shortest portal must admit a hunter's clearance (its body and margin, both sides). This is why
 * the portal validators and the crossing negotiation have no short-portal case: no portal is too
 * short for a hunter to stand in (#2004). A scale that violates it would need those cases back, so
 * it fails at load instead.
 */
if (MIN_PORTAL_LENGTH < 2 * (CELL_SCALE.hunterRadius + CELL_SCALE.clearanceMargin))
  throw new Error("the shortest portal must admit a hunter's clearance");
