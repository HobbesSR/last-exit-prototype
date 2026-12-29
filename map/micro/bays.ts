import { cellKey, type Cell } from '../kernel/cell.ts';
import { CELL_SCALE } from '../kernel/scale.ts';
import { createRegionMask } from './geometry.ts';
import type { RegionElement, RegionMask } from './types.ts';

type Box = { x: number; y: number; w: number; h: number };

/** Whole cells left between the footprints of the standing pieces. Count the
 * full template, including the empty space inside an open load or a car's bay. */
export function vacantGround(fill: RegionMask, standing: readonly RegionElement[], within: (cell: Cell) => boolean) {
  const size = fill.cellSize;
  const open = new Set(fill.cells.filter(within).map(cellKey));
  for (const { x, y, template } of standing) {
    for (let row = Math.floor(y / size); row < (y + template.h) / size; row++) {
      for (let col = Math.floor(x / size); col < (x + template.w) / size; col++) open.delete(cellKey({ x: col, y: row }));
    }
  }
  return { cellSize: size, bounds: fill.bounds, open, has: (x: number, y: number) => open.has(cellKey({ x, y })) };
}

/** Fit disjoint rectangles largest first. A narrow passage between two bays is left clear. */
export function rectangularBays(mask: RegionMask, primary: Box, minimumSide: number, longSide = minimumSide): Box[] {
  const inside = (c: { x: number; y: number }, b: Box) => c.x >= b.x && c.x < b.x + b.w && c.y >= b.y && c.y < b.y + b.h;
  let remaining = mask.cells.filter(c => !inside(c, primary));
  const pending: Box[] = [];
  while (remaining.length) {
    const next = largestRectangle(createRegionMask({ cells: remaining, cellSize: mask.cellSize }), minimumSide, longSide);
    if (!next) break;
    pending.push(next);
    remaining = remaining.filter(c => !inside(c, next));
  }
  return [primary, ...pending];
}

/** Keep only bays joined by at least a doorway. Leave narrow tails clear. */
export function connectedBays(mask: RegionMask, primary: Box, minimumSide: number, longSide = minimumSide): Box[] {
  const pending = rectangularBays(mask, primary, minimumSide, longSide).slice(1);
  const connected = (a: Box, b: Box) =>
    ((a.x + a.w === b.x || b.x + b.w === a.x) && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) >= CELL_SCALE.doorway)
    || ((a.y + a.h === b.y || b.y + b.h === a.y) && Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) >= CELL_SCALE.doorway);
  const boxes = [primary];
  for (;;) {
    const index = pending.findIndex(b => boxes.some(a => connected(a, b)));
    if (index < 0) return boxes;
    boxes.push(pending.splice(index, 1)[0]!);
  }
}

/**
 * The owned rectangle of largest area, in cells, with both sides at least `least` and one at least `longSide`, or nothing.
 * Ties go to the first in row order, so the choice doesn't depend on the brief's cell order.
 */
export function largestRectangle(mask: Pick<RegionMask, 'cellSize' | 'bounds' | 'has'>, least: number, longSide = least): Box | undefined {
  const size = mask.cellSize;
  const x0 = Math.round(mask.bounds.x / size), y0 = Math.round(mask.bounds.y / size);
  const w = Math.round(mask.bounds.w / size), h = Math.round(mask.bounds.h / size);
  const heights = new Array<number>(w).fill(0);
  let best: Box | undefined;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) heights[x] = mask.has(x0 + x, y0 + y) ? heights[x]! + 1 : 0;
    // Every maximal rectangle ending on this row is the widest run at one bar's height.
    const stack: number[] = [];
    for (let x = 0; x <= w; x++) {
      const height = x < w ? heights[x]! : 0;
      while (stack.length && heights[stack[stack.length - 1]!]! >= height) {
        const top = heights[stack.pop()!]!, left = stack.length ? stack[stack.length - 1]! + 1 : 0, width = x - left;
        if (top >= least && width >= least && Math.max(top, width) >= longSide && (!best || top * width > best.w * best.h))
          best = { x: x0 + left, y: y0 + y - top + 1, w: width, h: top };
      }
      stack.push(x);
    }
  }
  return best;
}
