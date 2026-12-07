import type { Box, Cell, CollisionMap, PlayableArea, World } from './types.ts';

// The mask build walks rows and each row's runs, never columns, so rows are what it bounds.
const MAX_MASK_ROWS = 2 ** 16;

/** A merged non-playable rectangle inside `[0, width] x [0, height]`, with the grid span it came from. */
export interface VoidBox extends Box {
  /** Stable key `first:left:right` in cell coordinates, used for static body IDs (`void:...`). */
  key: string;
}

/** An axis-aligned boundary segment separating playable ground from void or the outer map edge. */
export interface VoidEdge {
  x1: World;
  y1: World;
  x2: World;
  y2: World;
  /** Outward unit normal pointing from playable ground into void (-1, 0, or 1). */
  nx: -1 | 0 | 1;
  ny: -1 | 0 | 1;
}

/** Cover a world rectangle with whole playable cells, including its partial edge cells. */
export function openPlayableArea(width: World, height: World, cellSize: World): PlayableArea {
  const cols = Math.ceil(width / cellSize);
  return { cellSize, rows: Array.from({ length: Math.ceil(height / cellSize) }, (_, y) => ({ y, runs: [[0, cols]] })) };
}

/** Encode distinct occupied grid cells, preserving holes and concave outlines in row-major order. */
export function playableAreaFromCells(cells: Iterable<Cell>, cellSize: World): PlayableArea {
  const rows = new Map<number, number[]>();
  for (const { x, y } of cells) {
    if (!rows.has(y)) rows.set(y, []);
    rows.get(y)!.push(x);
  }
  return { cellSize, rows: [...rows].sort(([a], [b]) => a - b).map(([y, cells]) => {
    const runs: [number, number][] = [];
    for (const x of cells.sort((a, b) => a - b)) {
      const last = runs.at(-1);
      if (last && last[1] === x) last[1]++;
      else runs.push([x, x + 1]);
    }
    return { y, runs };
  }) };
}

/** Read playable ground as world rectangles in stored row/run order, without exposing its encoding. */
export function* playableAreaRects(area: PlayableArea): Generator<Box> {
  const { cellSize, rows } = area;
  for (const row of rows) for (const [start, end] of row.runs)
    yield { x: start * cellSize, y: row.y * cellSize, w: (end - start) * cellSize, h: cellSize };
}

// Reading the area by cell, for collision and anything else asking whether a place is on the map. The rows
// are indexed once per area, keyed by the area object.
const playableRows = new WeakMap<PlayableArea, Map<number, Array<[number, number]>>>();
/** Whether grid cell `col`,`row` is playable ground. */
export function occupiedCell(area: PlayableArea, col: number, row: number): boolean {
  let rows = playableRows.get(area);
  if (!rows) { rows = new Map(area.rows.map(entry => [entry.y, entry.runs])); playableRows.set(area, rows); }
  const runs = rows.get(row);
  if (!runs) return false;
  // Runs are ordered and disjoint in the map contract.
  let lo = 0, hi = runs.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (runs[mid][1] <= col) lo = mid + 1; else hi = mid;
  }
  return lo < runs.length && runs[lo][0] <= col;
}
/**
 * The playable area as one byte per cell of the map's grid, row-major, nonzero where the cell is playable:
 * what `occupiedCell` answers for every cell `insideMap` can ask about, for the Rust core (#1233).
 */
export function playableCells(map: Pick<CollisionMap, 'width' | 'height' | 'playableArea'>): { cellSize: World; cols: number; rows: number; occupied: Uint8Array } {
  const area = playableAreaOf(map), cellSize = area.cellSize;
  const cols = Math.ceil(map.width / cellSize), rows = Math.ceil(map.height / cellSize), occupied = new Uint8Array(cols * rows);
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) occupied[row * cols + col] = occupiedCell(area, col, row) ? 1 : 0;
  return { cellSize, cols, rows, occupied };
}
/** The map's playable area. Every match map has one; a map without it is rejected rather than bounded by a default shape. */
export function playableAreaOf(map: Pick<CollisionMap, 'playableArea'>): PlayableArea {
  if (!map.playableArea) throw new RangeError('Map has no playableArea');
  return map.playableArea;
}
/** Whether a disk of `radius` at `x`,`y` lies wholly on the map's playable ground. */
export function insideMap(map: Pick<CollisionMap, 'width' | 'height' | 'playableArea'>, x: World, y: World, radius: World = 0): boolean {
  const area = playableAreaOf(map), size = area.cellSize;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(radius) || radius < 0
    || x - radius < 0 || y - radius < 0 || x + radius > map.width || y + radius > map.height
    || x >= map.width || y >= map.height) return false;
  if (radius === 0) return occupiedCell(area, Math.floor(x / size), Math.floor(y / size));
  const left = Math.max(0, Math.floor((x - radius) / size));
  const right = Math.min(Math.ceil(map.width / size) - 1, Math.floor((x + radius) / size));
  const top = Math.max(0, Math.floor((y - radius) / size));
  const bottom = Math.min(Math.ceil(map.height / size) - 1, Math.floor((y + radius) / size));
  for (let row = top; row <= bottom; row++) for (let col = left; col <= right; col++) {
    if (occupiedCell(area, col, row)) continue;
    const nearX = Math.max(col * size, Math.min((col + 1) * size, x));
    const nearY = Math.max(row * size, Math.min((row + 1) * size, y));
    const ex = x - nearX, ey = y - nearY;
    if (ex * ex + ey * ey < radius * radius) return false;
  }
  return true;
}

function maskGrid(map: Pick<CollisionMap, 'width' | 'height' | 'playableArea'>): {
  area: PlayableArea; width: World; height: World; size: World; cols: number; rows: number;
} {
  const area = playableAreaOf(map), { width, height } = map, size = area.cellSize;
  if (!Number.isFinite(size) || size <= 0) throw new RangeError('Invalid physics mask cell size');
  const cols = Math.ceil(width / size), rows = Math.ceil(height / size);
  if (rows > MAX_MASK_ROWS) throw new RangeError('Physics mask grid capacity exceeded');
  return { area, width, height, size, cols, rows };
}

// Cached per PlayableArea object (which survives spread copies of a map, #727), keyed beside map bounds
// because boxes and edges clamp to [0, width] x [0, height].
const voidGeometryCache = new WeakMap<PlayableArea, {
  width: World; height: World; boxes?: readonly VoidBox[]; edges?: readonly VoidEdge[];
}>();

function cachedVoidEntry(area: PlayableArea, width: World, height: World): {
  width: World; height: World; boxes?: readonly VoidBox[]; edges?: readonly VoidEdge[];
} {
  let entry = voidGeometryCache.get(area);
  if (!entry || entry.width !== width || entry.height !== height) {
    entry = { width, height };
    voidGeometryCache.set(area, entry);
  }
  return entry;
}

/**
 * Merged rectangles covering every non-playable cell inside `[0, map.width] x [0, map.height]`.
 * Equal void intervals in adjacent rows merge into one box so physics, drawing and minimap share
 * one compact description of both the outside and interior holes (#1606).
 */
export function voidBoxes(map: Pick<CollisionMap, 'width' | 'height' | 'playableArea'>): readonly VoidBox[] {
  const { area, width, height, size, cols, rows } = maskGrid(map);
  const entry = cachedVoidEntry(area, width, height);
  if (entry.boxes) return entry.boxes;
  type Gap = { left: number; right: number; first: number; last: number };
  const result: VoidBox[] = [];
  let active = new Map<string, Gap>();
  const emit = (gap: Gap): void => {
    const x = gap.left * size, y = gap.first * size;
    result.push({
      key: `${gap.first}:${gap.left}:${gap.right}`,
      x, y,
      w: Math.min(width, gap.right * size) - x,
      h: Math.min(height, (gap.last + 1) * size) - y,
    });
  };
  let cursor = 0;
  for (let row = 0; row < rows; row++) {
    const rowEntry = area.rows[cursor];
    const runs = rowEntry?.y === row ? rowEntry.runs : [];
    if (rowEntry && rowEntry.y < row) throw new RangeError('Physics mask rows must be ordered and unique');
    if (rowEntry?.y === row) cursor++;
    const gaps: Array<[number, number]> = [];
    let col = 0;
    for (const [left, right] of runs) {
      if (!Number.isInteger(left) || !Number.isInteger(right) || left < col || right <= left || right > cols) {
        throw new RangeError('Invalid physics mask run');
      }
      if (left > col) gaps.push([col, left]);
      col = right;
    }
    if (col < cols) gaps.push([col, cols]);
    const next = new Map<string, Gap>();
    for (const [left, right] of gaps) {
      const key = `${left}:${right}`;
      const prior = active.get(key);
      next.set(key, prior ? { ...prior, last: row } : { left, right, first: row, last: row });
    }
    for (const [key, gap] of active) if (!next.has(key)) emit(gap);
    active = next;
  }
  if (cursor !== area.rows.length) throw new RangeError('Physics mask row exceeds map');
  for (const gap of active.values()) emit(gap);
  return entry.boxes = result;
}

function subtractRuns(runs: readonly [number, number][], mask: readonly [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  let j = 0;
  for (const [start, end] of runs) {
    let cur = start;
    while (j < mask.length && mask[j]![1] <= cur) j++;
    let k = j;
    while (k < mask.length && mask[k]![0] < end) {
      if (mask[k]![0] > cur) out.push([cur, mask[k]![0]]);
      cur = Math.max(cur, mask[k]![1]);
      if (cur >= end) break;
      k++;
    }
    if (cur < end) out.push([cur, end]);
  }
  return out;
}

/**
 * Merged boundary segments separating playable ground from void (both the outer arena edge and
 * interior holes). Each segment carries the outward unit normal `(nx, ny)` pointing into void.
 * Sight (`shared/sight.ts`), static drawing and the minimap all read this one owner (#1606).
 */
export function voidEdges(map: Pick<CollisionMap, 'width' | 'height' | 'playableArea'>): readonly VoidEdge[] {
  const { area, width, height, size, cols, rows } = maskGrid(map);
  const cached = cachedVoidEntry(area, width, height);
  if (cached.edges) return cached.edges;
  const byRow = new Map<number, [number, number][]>();
  for (const entry of area.rows) {
    if (entry.y < 0 || entry.y >= rows) continue;
    const merged: [number, number][] = [];
    for (const [left, right] of entry.runs) {
      const a = Math.max(0, left), b = Math.min(cols, right);
      if (b <= a) continue;
      // Merge touching runs (e.g. [0, 3], [3, 5]) so no phantom vertical wall is emitted inside playable ground.
      const last = merged.at(-1);
      if (last && a <= last[1]) last[1] = Math.max(last[1], b);
      else merged.push([a, b]);
    }
    if (merged.length) byRow.set(entry.y, merged);
  }
  const edges: VoidEdge[] = [];
  type VSpan = { col: number; nx: -1 | 1; first: number; last: number };
  let active = new Map<string, VSpan>();
  const flushVertical = (span: VSpan): void => {
    const x = Math.min(width, span.col * size);
    edges.push({
      x1: x, y1: span.first * size,
      x2: x, y2: Math.min(height, (span.last + 1) * size),
      nx: span.nx, ny: 0,
    });
  };
  const empty: [number, number][] = [];
  for (let row = 0; row < rows; row++) {
    const runs = byRow.get(row) ?? empty;
    const prev = byRow.get(row - 1) ?? empty;
    const nextRuns = byRow.get(row + 1) ?? empty;
    if (runs.length) {
      const topY = row * size;
      for (const [a, b] of subtractRuns(runs, prev)) {
        edges.push({ x1: a * size, y1: topY, x2: Math.min(width, b * size), y2: topY, nx: 0, ny: -1 });
      }
      const botY = Math.min(height, (row + 1) * size);
      for (const [a, b] of subtractRuns(runs, nextRuns)) {
        edges.push({ x1: a * size, y1: botY, x2: Math.min(width, b * size), y2: botY, nx: 0, ny: 1 });
      }
    }
    const nextActive = new Map<string, VSpan>();
    for (const [left, right] of runs) {
      for (const [col, nx] of [[left, -1], [right, 1]] as const) {
        const key = `${nx}:${col}`;
        const prior = active.get(key);
        nextActive.set(key, prior ? { ...prior, last: row } : { col, nx, first: row, last: row });
      }
    }
    for (const [key, span] of active) if (!nextActive.has(key)) flushVertical(span);
    active = nextActive;
  }
  for (const span of active.values()) flushVertical(span);
  return cached.edges = edges;
}
