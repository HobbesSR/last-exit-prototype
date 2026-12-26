import assert from 'node:assert/strict';
import { shapesOverlap } from '../../map/micro/geometry.ts';
import { hunterClearance } from '../../map/micro/portals.ts';
import { bounds, circle } from '../../shared/shape.ts';

/** Points an eighth of a cell apart where a hunter's body stands clear, and those it reaches from the first portal. */
export function hunterGround(result, solid) {
  const Q = 8, step = result.brief.cellSize / Q, r = hunterClearance(result.brief.cellSize), cells = result.brief.cells;
  const w = (Math.max(...cells.map(c => c.x)) + 1) * Q + 1, h = (Math.max(...cells.map(c => c.y)) + 1) * Q + 1, open = new Uint8Array(w * h);
  for (const c of cells) for (let j = 0; j <= Q; j++) for (let i = 0; i <= Q; i++) open[(c.y * Q + j) * w + c.x * Q + i] = 1;
  for (const s of solid) {
    const b = bounds(s);
    for (let j = Math.max(0, Math.floor((b.y - r) / step)); j <= Math.min(h - 1, Math.ceil((b.y + b.h + r) / step)); j++)
      for (let i = Math.max(0, Math.floor((b.x - r) / step)); i <= Math.min(w - 1, Math.ceil((b.x + b.w + r) / step)); i++)
        if (open[j * w + i] && shapesOverlap(s, circle(i * step, j * step, r))) open[j * w + i] = 0;
  }
  const { axis, x, y, length } = result.brief.portals[0], half = length / 2, [px, py] = axis === 'h' ? [x + half, y] : [x, y + half];
  const queue = [Math.round(py * Q) * w + Math.round(px * Q)], reached = new Uint8Array(w * h);
  assert.ok(open[queue[0]], 'the flood starts on open ground');
  reached[queue[0]] = 1;
  for (let n = 0; n < queue.length; n++) for (const d of [1, -1, w, -w]) {
    const k = queue[n] + d;
    if (open[k] && !reached[k]) { reached[k] = 1; queue.push(k); }
  }
  return { at: (cell, inside) => {
    for (let j = 1; j < Q; j++) for (let i = 1; i < Q; i++) { const k = (cell.y * Q + j) * w + cell.x * Q + i; inside(open[k], reached[k]); }
  } };
}
