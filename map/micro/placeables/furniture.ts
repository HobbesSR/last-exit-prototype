import type { ColourName } from '../../../shared/appearance-names.ts';
import { rect } from '../../../shared/shape.ts';
import type { FurniturePiece } from '../../../shared/types.ts';
import type { RegionElement } from '../types.ts';
import type { Side } from '../port-terms.ts';
import { expectPlaced, type Placeable } from './placeable.ts';

/*
 * `furniture`: one piece of indoor furniture, as the compound complex's rooms hold (20.3.4). A bunk stands with its head to a
 * wall. A desk stands free, with its chair on one side. The art fills the body, all but the chair's back, which stands outside it.
 */

/** Clockwise. A piece drawn facing E is as its art is authored. */
const DIRECTIONS: readonly Side[] = ['E', 'S', 'W', 'N'];
export const FURNITURE_PIECES = ['bunk', 'desk'] as const satisfies readonly FurniturePiece[];
/** Each piece's body in cells, facing E: `long` runs east. */
export const FURNITURE_BODY: Readonly<Record<FurniturePiece, { long: number; deep: number }>> = Object.freeze({
  bunk: { long: 2, deep: 1 }, desk: { long: 1.8, deep: 0.9 } });
/** Drawings to each piece. */
export const FURNITURE_VARIANTS = 3;
/** Blankets by variant, then desk tops. */
const PAINT: Readonly<Record<FurniturePiece, readonly ColourName[]>> = {
  bunk: ['oldAdvertBlue', 'fadedMint', 'weatheredCoral'], desk: ['warmMasonry', 'warmMasonry', 'warmMasonry'] };

export interface FurnitureParams {
  piece: FurniturePiece;
  variant: number;
  /** Where a bunk's foot points, so its head is at the opposite wall. A desk's chair is a quarter turn clockwise from it. */
  direction: Side;
}

export const FURNITURE = Object.freeze<Placeable<FurnitureParams>>({
  id: 'furniture', version: 'furniture-1',
  summary: 'A two-tier bunk or an office desk.',
  params: [
    { name: 'piece', summary: 'What it is.', kind: 'enum', values: FURNITURE_PIECES },
    { name: 'variant', summary: 'Which drawing: tidy, used or stripped.', kind: 'int', min: 0, max: FURNITURE_VARIANTS - 1 },
    { name: 'direction', summary: 'Where the foot of a bunk points; a desk turns with it.', kind: 'enum', values: DIRECTIONS },
  ],
  examples: FURNITURE_PIECES.flatMap(piece => [0, 1, 2].map(variant => ({ piece, variant, direction: DIRECTIONS[variant]! }))),
  rotate: p => ({ ...p, direction: DIRECTIONS[(DIRECTIONS.indexOf(p.direction) + 1) % 4]! }),
  build({ piece, variant, direction }, cellSize) {
    const { long, deep } = FURNITURE_BODY[piece], turn = DIRECTIONS.indexOf(direction) as 0 | 1 | 2 | 3, upright = turn % 2 === 1;
    const [w, h] = upright ? [deep, long] : [long, deep], body = { w: Math.ceil(w), h: Math.ceil(h) };
    // Whole units, as every generated box has.
    const [pw, ph] = [Math.round(w * cellSize), Math.round(h * cellSize)];
    const shape = rect(Math.round((body.w * cellSize - pw) / 2), Math.round((body.h * cellSize - ph) / 2), pw, ph);
    const parts = [{ part: 'obstacle' as const, kind: 'crate' as const, shape, ...(turn ? { turn } : {}),
      appearance: { material: PAINT[piece][variant]!, furniture: { piece, variant } } }];
    return { elements: [{ x: 0, y: 0, template: { w: body.w * cellSize, h: body.h * cellSize, parts } }],
      demand: { body, clear: [] }, details: undefined };
  },
});

/** The registered piece with its body's corner at `x`, `y`, off the grid. */
export function furnitureAt(label: string, piece: FurniturePiece, variant: number, direction: Side, x: number, y: number, size: number): RegionElement {
  const built = expectPlaced(FURNITURE.build({ piece, variant, direction }, size)), part = built.elements[0]!.template.parts[0]!;
  if (part.part !== 'obstacle' || part.shape.kind !== 'rect') throw new Error('Expected a box of furniture');
  const { w, h } = part.shape;
  return { label, x, y, template: { w, h, parts: [{ ...part, shape: rect(0, 0, w, h) }] } };
}
