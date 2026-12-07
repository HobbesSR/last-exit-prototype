import type { Vec2 } from '../../shared/types.ts';
import { cellKey, compareCells } from '../kernel/cell.ts';
import { enclosedCellComponents } from './decomposition/analysis.ts';
import { checkedRegionCells } from './limits.ts';
import type { Cell, RegionMask } from './types.ts';

export type RegionNotablePoint =
  | { kind: 'convex-corner' | 'reflex-corner' | 'hole-centre'; point: Vec2 }
  | { kind: 'neck'; point: Vec2; span: [Vec2, Vec2]; width: number };

interface Section {
  row: number;
  start: number;
  end: number;
}

/** One crossing per straight, equal-width throat with a wider section at both ends. */
function necks(cells: readonly Cell[], vertical: boolean, maxWidth: number, size: number): RegionNotablePoint[] {
  const oriented = vertical ? cells.map(({ x, y }) => ({ x: y, y: x })).sort(compareCells) : cells;
  const sections: Section[] = [];
  const at = new Map<string, Section>();
  for (const { x, y } of oriented) {
    let section = sections.at(-1);
    if (!section || section.row !== y || section.end !== x) {
      section = { row: y, start: x, end: x };
      sections.push(section);
    }
    section.end = x + 1;
    at.set(`${x},${y}`, section);
  }
  const same = (a: Section, b?: Section): boolean => b?.start === a.start && b.end === a.end;
  const wider = (a: Section, b?: Section): boolean => !!b && b.start <= a.start && b.end >= a.end
    && b.end - b.start > a.end - a.start;
  const world = (x: number, y: number): Vec2 => vertical ? { x: y * size, y: x * size } : { x: x * size, y: y * size };
  const result: RegionNotablePoint[] = [];
  for (const section of sections) {
    const { row, start, end } = section;
    if (end - start > maxWidth || !wider(section, at.get(`${start},${row - 1}`))) continue;
    let next = row + 1;
    while (same(section, at.get(`${start},${next}`))) next++;
    if (!wider(section, at.get(`${start},${next}`))) continue;
    const cross = Math.floor(row + (next - row - 1) / 2) + 0.5;
    result.push({
      kind: 'neck', point: world(start + (end - start) / 2, cross),
      span: [world(start, cross), world(end, cross)], width: (end - start) * size,
    });
  }
  return result;
}

function holeCentre(cells: readonly Cell[], size: number): Vec2 {
  const origin = cells[0]!;
  let x = 0, y = 0;
  for (const cell of cells) { x += cell.x - origin.x; y += cell.y - origin.y; }
  x /= cells.length;
  y /= cells.length;
  // Keep the area centroid when it lies inside the void. At a grid seam,
  // every incident cell must belong to the same hole.
  const cx = x + 0.5, cy = y + 0.5, occupied = new Set(cells.map(cellKey));
  const xs = [Math.ceil(cx) - 1, Math.floor(cx)];
  const ys = [Math.ceil(cy) - 1, Math.floor(cy)];
  if (xs.every(dx => ys.every(dy => occupied.has(`${origin.x + dx},${origin.y + dy}`)))) {
    return { x: (origin.x + cx) * size, y: (origin.y + cy) * size };
  }
  let closest = origin, best = Infinity;
  for (const cell of cells) {
    const dx = cell.x - origin.x - x, dy = cell.y - origin.y - y, distance = dx * dx + dy * dy;
    if (distance < best) { closest = cell; best = distance; }
  }
  return { x: (closest.x + 0.5) * size, y: (closest.y + 0.5) * size };
}

/** Derive world-space landmarks from original region ownership, before obstacles. */
export function regionNotablePoints(
  mask: Pick<RegionMask, 'cells' | 'cellSize'>, { maxNeckWidthCells = 3 } = {},
): RegionNotablePoint[] {
  const size = mask.cellSize;
  if (!Number.isFinite(size) || size <= 0) throw new Error('Notable points need a positive finite cell size.');
  if (!Number.isSafeInteger(maxNeckWidthCells) || maxNeckWidthCells < 1) {
    throw new Error('Maximum neck width must be a positive whole number of cells.');
  }
  if (!mask.cells.length) return [];
  const cells = checkedRegionCells(mask.cells);
  const owned = new Set(cells.map(cellKey));
  const vertices = new Set<string>();
  const result: RegionNotablePoint[] = [];
  for (const cell of cells) {
    for (const dy of [0, 1]) for (const dx of [0, 1]) {
      const x = cell.x + dx, y = cell.y + dy, key = cellKey({ x, y });
      if (vertices.has(key)) continue;
      vertices.add(key);
      const nw = owned.has(`${x - 1},${y - 1}`), ne = owned.has(`${x},${y - 1}`);
      const sw = owned.has(`${x - 1},${y}`), se = owned.has(key);
      const count = Number(nw) + Number(ne) + Number(sw) + Number(se);
      if (count === 1 || count === 2 && (nw && se || ne && sw)) {
        result.push({ kind: 'convex-corner', point: { x: x * size, y: y * size } });
      } else if (count === 3) {
        result.push({ kind: 'reflex-corner', point: { x: x * size, y: y * size } });
      }
    }
  }
  for (const hole of enclosedCellComponents(cells)) result.push({ kind: 'hole-centre', point: holeCentre(hole, size) });
  for (const vertical of [false, true]) {
    for (const neck of necks(cells, vertical, maxNeckWidthCells, size)) result.push(neck);
  }
  return result.sort((a, b) => compareCells(a.point, b.point));
}
