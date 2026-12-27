import { sealProblems } from '../kernel/sealed.ts';
import { rect, type Shape } from '../../shared/shape.ts';
import { elementShapes, shapesShareArea } from './geometry.ts';
import type { BuiltRegion } from './types.ts';

/** A result's sealed cells as solid rectangles, for a check that takes obstacles. */
export function sealedShapes({ brief, sealed }: Pick<BuiltRegion, 'brief' | 'sealed'>): Shape[] {
  const size = brief.cellSize, runs: { x: number; y: number; w: number }[] = [];
  for (const { x, y } of sealed ?? []) {
    const last = runs.at(-1);
    if (last && last.y === y && last.x + last.w === x) last.w++; else runs.push({ x, y, w: 1 });
  }
  return runs.map(r => rect(r.x * size, r.y * size, r.w * size, size));
}

/** Why a built region's seal can't stand: the kernel's reasons, then any geometry inside it. */
export function sealErrors(result: BuiltRegion): string[] {
  const { brief, sealed, elements } = result, problems = sealProblems(result);
  if (!sealed?.length || problems.length) return problems;
  const inside = sealedShapes({ brief, sealed });
  for (const element of elements)
    if (elementShapes(element, true).some(shape => inside.some(row => shapesShareArea(shape, row)))) problems.push(`Element ${element.label} is inside sealed cells.`);
  return problems;
}
