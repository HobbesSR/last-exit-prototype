import type { ColourName } from '../../../shared/appearance-names.ts';
import { rect } from '../../../shared/shape.ts';
import type { FurniturePiece, ObstacleKind } from '../../../shared/types.ts';
import type { RegionElement } from '../types.ts';
import type { Side } from '../port-terms.ts';
import { expectPlaced, type Placeable } from './placeable.ts';

/*
 * `furniture`: one piece of indoor furniture, as the compound complex's rooms hold (20.3.4). A bed stands with its head to a wall
 * and lockers with their backs to one. Players see and shoot over a bed, a desk or a table, and none of them can be walked through.
 * The art fills the body, all but a desk's chair back and an open locker door, which stand outside it.
 */

/** Clockwise. A piece facing E is drawn as its art is authored. */
const DIRECTIONS: readonly Side[] = ['E', 'S', 'W', 'N'];
/** Drawings to each piece. */
export const FURNITURE_VARIANTS = 3;
/**
 * Each piece's obstacle type, its body in cells facing E (`long` runs east) and its paint by variant. Sizes are as large as
 * the rooms' aisles allow, which is a little under the actors' scale (Corey, 2026-12-25).
 */
export const FURNITURE_PIECES = {
  bed: { kind: 'bed', long: 2, deep: 1, paint: ['oldAdvertBlue', 'fadedMint', 'weatheredCoral'] },
  lockers: { kind: 'container', long: 2.5, deep: 0.6, paint: ['coolConcrete', 'coolConcrete', 'coolConcrete'] },
  desk: { kind: 'desk', long: 1.8, deep: 0.9, paint: ['warmMasonry', 'warmMasonry', 'warmMasonry'] },
  table: { kind: 'table', long: 2.8, deep: 1.1, paint: ['warmMasonry', 'warmMasonry', 'warmMasonry'] },
  shelves: { kind: 'container', long: 3, deep: 0.7, paint: ['oxidizedMetal', 'oxidizedMetal', 'oxidizedMetal'] },
} as const satisfies Record<FurniturePiece, { kind: ObstacleKind; long: number; deep: number; paint: readonly ColourName[] }>;
const NAMES = Object.keys(FURNITURE_PIECES) as FurniturePiece[];

export interface FurnitureParams {
  piece: FurniturePiece;
  variant: number;
  /** Where a bed's foot points, so its head is at the opposite wall. A desk's chair and lockers' doors are a quarter turn clockwise from it. */
  direction: Side;
}

export const FURNITURE = Object.freeze<Placeable<FurnitureParams>>({
  id: 'furniture', version: 'furniture-1',
  summary: 'A bed, a bank of lockers, a desk, a table or a run of shelves.',
  params: [
    { name: 'piece', summary: 'What it is.', kind: 'enum', values: NAMES },
    { name: 'variant', summary: 'Which of the piece\'s drawings.', kind: 'int', min: 0, max: FURNITURE_VARIANTS - 1 },
    { name: 'direction', summary: 'Where the foot of a bed points; the others turn with it.', kind: 'enum', values: DIRECTIONS },
  ],
  examples: NAMES.flatMap(piece => [0, 1, 2].map(variant => ({ piece, variant, direction: DIRECTIONS[variant]! }))),
  rotate: p => ({ ...p, direction: DIRECTIONS[(DIRECTIONS.indexOf(p.direction) + 1) % 4]! }),
  build({ piece, variant, direction }, cellSize) {
    const { kind, long, deep, paint } = FURNITURE_PIECES[piece], turn = DIRECTIONS.indexOf(direction) as 0 | 1 | 2 | 3, upright = turn % 2 === 1;
    const [w, h] = upright ? [deep, long] : [long, deep], body = { w: Math.ceil(w), h: Math.ceil(h) };
    // Whole units, as every generated box has.
    const [pw, ph] = [Math.round(w * cellSize), Math.round(h * cellSize)];
    const shape = rect(Math.round((body.w * cellSize - pw) / 2), Math.round((body.h * cellSize - ph) / 2), pw, ph);
    const parts = [{ part: 'obstacle' as const, kind, shape, ...(turn ? { turn } : {}),
      appearance: { material: paint[variant]!, furniture: { piece, variant } } }];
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
