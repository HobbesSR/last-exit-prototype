import { cellKey, compareCells, type Cell } from './cell.ts';
import { clearFootprint } from './margins.ts';
import { containerFootprint, type RegionResult } from './contract.ts';

/**
 * Sealed cells (20.1, #1835): owned cells a builder's result declares to be the map's outside. They are void, exactly as
 * the ground no region owns is: no floor, nothing in them, and no body, shot or sight crosses them.
 */
type Sealable = Pick<RegionResult, 'brief' | 'sealed'>;

/** The cells of a region that are ground: what it owns, less what its result seals. */
export function openCells({ brief, sealed }: Sealable): readonly Cell[] {
  if (!sealed?.length) return brief.cells;
  const shut = new Set(sealed.map(cellKey));
  return brief.cells.filter(cell => !shut.has(cellKey(cell)));
}

/** Distinct cells in row order, as a result states them. */
export const sealedCells = (cells: Iterable<Cell>): Cell[] =>
  [...new Map([...cells].map(({ x, y }) => [cellKey({ x, y }), { x, y }])).values()].sort(compareCells);

/**
 * Why a result's seal can't stand, or nothing when it can. The geometry in it is the game's to check
 * (`map/micro/sealed.ts`). A region with no portals may seal all of itself (#1612); any other keeps its ground in one piece.
 */
export function sealProblems(result: Sealable & Pick<RegionResult, 'loot' | 'coreElements' | 'hazardSites'>): string[] {
  const { brief, sealed, loot, coreElements, hazardSites } = result;
  if (sealed === undefined) return [];
  if (!Array.isArray(sealed) || !sealed.length || sealed.some(c => !Number.isSafeInteger(c?.x) || !Number.isSafeInteger(c?.y)))
    return ['A seal must list whole cells.'];
  if (sealed.some((c, i) => i > 0 && compareCells(sealed[i - 1]!, c) >= 0)) return ['Sealed cells must be distinct and in row order.'];
  const problems: string[] = [], shut = new Set(sealed.map(cellKey)), owned = new Set(brief.cells.map(cellKey)), size = brief.cellSize;
  const stray = sealed.find(c => !owned.has(cellKey(c)));
  if (stray) problems.push(`Sealed cell ${cellKey(stray)} isn't the region's.`);
  // The ground at a portal, or at a guaranteed run inside the region, is a promise to somebody.
  const fill = brief.fillCells && new Set(brief.fillCells.map(cellKey));
  const promised = new Set(clearFootprint([...brief.portals, ...(brief.internalGuaranteed ?? [])], brief.cells).map(cellKey));
  const kept = sealed.find(c => promised.has(cellKey(c)) || fill && owned.has(cellKey(c)) && !fill.has(cellKey(c)));
  if (kept) problems.push(`Sealed cell ${cellKey(kept)} covers ground kept clear for a portal.`);
  const ground = new Map(openCells(result).map(c => [cellKey(c), c])), [start] = ground.values();
  if (!start) { if (brief.portals.length) problems.push('The seal leaves a region with portals no ground.'); }
  else {
    const reached = [start];
    ground.delete(cellKey(start));
    for (const { x, y } of reached) for (const next of [{ x: x + 1, y }, { x: x - 1, y }, { x, y: y + 1 }, { x, y: y - 1 }])
      if (ground.delete(cellKey(next))) reached.push(next);
    if (ground.size) problems.push(`The seal cuts the region's ground in two at ${[...ground.keys()][0]}.`);
  }
  // A body flush against a seal is beside it, as a wall that lines one is.
  const last = (at: number, half: number) => half > 0 ? Math.ceil((at + half) / size) - 1 : Math.floor(at / size);
  const over = (x: number, y: number, hx = 0, hy = 0): boolean => {
    for (let j = Math.floor((y - hy) / size); j <= last(y, hy); j++)
      for (let i = Math.floor((x - hx) / size); i <= last(x, hx); i++) if (shut.has(`${i},${j}`)) return true;
    return false;
  };
  for (const site of loot) {
    const body = site.kind ? containerFootprint(site.kind, site.turn) : undefined;
    if (over(site.x, site.y, body?.hx, body?.hy)) problems.push(`Loot at ${site.x},${site.y} is on sealed cells.`);
  }
  for (const site of coreElements) if (over(site.x, site.y)) problems.push(`A ${site.kind} at ${site.x},${site.y} is on sealed cells.`);
  for (const site of hazardSites ?? []) if (over(site.x, site.y)) problems.push(`A ${site.kind} at ${site.x},${site.y} is on sealed cells.`);
  return problems;
}
