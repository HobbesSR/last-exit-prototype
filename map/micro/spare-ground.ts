import { cellKey, compareCells, type Cell } from '../kernel/cell.ts';
import { largestRectangle } from './bays.ts';
import { cellComponents } from './components.ts';
import { createRegionMask } from './geometry.ts';

export interface SpareParcel {
  cells: Cell[];
  box: { x: number; y: number; w: number; h: number };
}

/** Measure connected unreserved ground, retaining the complete irregular component. */
export function spareGround(cells: readonly Cell[], reserved: ReadonlySet<string>, minimumSide: number): SpareParcel[] {
  const remaining = cells.filter(cell => !reserved.has(cellKey(cell))).sort(compareCells);
  const parcels: SpareParcel[] = [];
  for (const component of cellComponents(remaining)) {
    component.sort(compareCells);
    const box = largestRectangle(createRegionMask({ cells: component, cellSize: 1 }), minimumSide);
    if (box) parcels.push({ cells: component, box });
  }
  return parcels.sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h
    || compareCells(a.cells[0]!, b.cells[0]!));
}
