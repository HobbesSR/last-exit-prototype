import { hintErrors } from './hints.ts';
import { checkedRegionCells } from './limits.ts';
import { portalStands } from './portals.ts';
import { CORE_ELEMENT_KINDS, briefBodiesProblem } from '../kernel/contract.ts';
import type { RegionBrief } from './types.ts';

/**
 * Whether an outline asks for more wall than its region could stand. Its builder walks every panel, so a file or link may
 * not carry one without end. A joined region is never longer than its cells, and the flat allowance covers a tiny region's nearby
 * panels with the extra one at each end. Real maps use at most 0.28 cells of outline for each of a region's (#2225).
 */
const OUTLINE_CELLS = 48, OUTLINE_PANELS = 12;
function outlineTooLarge({ outline = [], cells, cellSize }: RegionBrief): boolean {
  let length = 0, panels = 0;
  for (const line of outline) for (let i = 1; i < line.length; i++) {
    const x = line[i]!.x - line[i - 1]!.x, y = line[i]!.y - line[i - 1]!.y;
    length += Math.sqrt(x * x + y * y) / cellSize;
    panels++;
  }
  return !(length <= cells.length + OUTLINE_CELLS && panels <= cells.length / 4 + OUTLINE_PANELS);
}

/**
 * Pure checks shared by direct dispatch and delegation (20.1). Never sorts or derives
 * margins. Only explicit fill and clear lists assert disjointness; callers own defaults.
 * `checkedCells` is only for the internal preparation path whose cells were just checked.
 */
export function briefShapeErrors(brief: RegionBrief, checkedCells = false): string[] {
  const errors: string[] = [];
  if (!brief || typeof brief !== 'object') return ['A brief must be an object.'];
  if (typeof brief.id !== 'string' || !brief.id || !Number.isSafeInteger(brief.seed)) errors.push('A brief needs a stable id and integer seed.');
  if (typeof brief.type !== 'string' || !brief.type) errors.push('A brief needs a region type.');
  if (!Number.isFinite(brief.cellSize) || brief.cellSize <= 0) return [...errors, 'A brief needs a positive finite cell size.'];
  if (brief.bodies !== undefined) { const problem = briefBodiesProblem(brief.bodies); if (problem) errors.push(`A brief's ${problem}.`); }
  if (!Array.isArray(brief.cells) || !brief.cells.length) return [...errors, 'A brief needs cells.'];
  if (!checkedCells) {
    try { checkedRegionCells(brief.cells); } catch (error) { return [...errors, (error as Error).message]; }
  }
  if (!Array.isArray(brief.portals)) return [...errors, 'A brief lists its portals, even when there are none.'];
  // Validate bounded runs before hint checking can expand their segments.
  try { portalStands(brief); } catch (error) { return [...errors, (error as Error).message]; }
  const cells = new Set(brief.cells.map(c => `${c.x},${c.y}`)), zoned = new Set<string>();
  const sets = new Map<string, Set<string>>();
  for (const field of ['fillCells', 'clearCells'] as const) {
    const listed = brief[field];
    if (listed === undefined) continue;
    if (!Array.isArray(listed)) { errors.push(`${field} must be a cell list.`); continue; }
    const seen = new Set<string>();
    for (const c of listed) {
      if (!c || !Number.isSafeInteger(c.x) || !Number.isSafeInteger(c.y)) { errors.push(`${field} needs whole cell addresses.`); continue; }
      const key = `${c.x},${c.y}`;
      if (seen.has(key)) errors.push(`${field} contains duplicate cell ${key}.`);
      seen.add(key);
      if (field === 'fillCells' && !cells.has(key)) errors.push(`Fill cell ${key} is outside original ownership.`);
      if (field === 'clearCells') {
        let nearby = false;
        for (let dy = -1; dy <= 1 && !nearby; dy++) for (let dx = -1; dx <= 1; dx++)
          if (cells.has(`${c.x + dx},${c.y + dy}`)) { nearby = true; break; }
        if (!nearby) errors.push(`Clear cell ${key} is outside the region's nearby access context.`);
      }
    }
    sets.set(field, seen);
  }
  for (const key of sets.get('clearCells') ?? []) if (sets.get('fillCells')?.has(key))
    errors.push(`Clear cell ${key} is available for filling.`);
  for (const zone of Array.isArray(brief.zones) ? brief.zones : []) {
    if (!zone || !Array.isArray(zone.cells)) { errors.push('A zone needs a cell list.'); continue; }
    if (!Number.isInteger(zone.tier) || zone.tier < 1 || zone.tier > 5 || !Number.isInteger(zone.bonus) || zone.bonus < 0)
      errors.push('A zone needs a tier from 1 to 5 and a whole bonus.');
    for (const c of Array.isArray(zone.cells) ? zone.cells : []) {
      if (!c || !Number.isSafeInteger(c.x) || !Number.isSafeInteger(c.y)) { errors.push('Zone cells need whole cell addresses.'); continue; }
      const key = `${c.x},${c.y}`;
      if (!cells.has(key) || zoned.has(key)) errors.push(`Zone cell ${key} is outside the brief or in two zones.`);
      zoned.add(key);
    }
  }
  if (zoned.size !== cells.size) errors.push('Every brief cell needs exactly one zone.');
  errors.push(...hintErrors(brief));
  if (brief.outline !== undefined && (!Array.isArray(brief.outline) || brief.outline.some(line => !Array.isArray(line) || line.length < 2
    || line.some((p, i) => !Number.isFinite(p?.x) || !Number.isFinite(p?.y) || i > 0 && p.x === line[i - 1]!.x && p.y === line[i - 1]!.y))))
    errors.push('An outline needs lines of at least two distinct finite points.');
  else if (brief.outline && outlineTooLarge(brief)) errors.push('The outline is too long for its region.');
  for (const [kind, count] of Object.entries(brief.coreElements ?? {})) {
    if (!CORE_ELEMENT_KINDS.includes(kind as never)) errors.push(`Unknown core element ${kind}.`);
    if (!Number.isSafeInteger(count) || count! < 0) errors.push(`Core element ${kind} needs a whole count.`);
  }
  return errors;
}
