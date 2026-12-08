import { briefErrors } from './region-types.ts';
import { PLACEABLES, buildPlaceable } from './placeables/index.ts';
import { placeableErrors, placedElements } from './placeables/placeable.ts';
import { builtRegion } from './result.ts';
import { validShape } from './geometry.ts';
import { bounds } from '../../shared/shape.ts';
import { convexPieces } from '../../shared/shape-construction.ts';
import type { ParamSpec, Placeable } from './placeables/placeable.ts';
import type { BuildingAllocation, BuildingDesign } from './building/design.ts';
import type { BuildingRealization } from './building/realize.ts';
import type { BuildingTrace } from './building/trace.ts';
import type { BuiltRegion, Cell, CoreElementSite, LootSite, RegionBrief, RegionElement } from './types.ts';
import type { ObstacleKind, Vec2 } from '../../shared/types.ts';

export const AUTHORED_REFERENCE_VERSION = 'authored-region-1' as const;

export const AUTHORED_OBSTACLE_KINDS: readonly ObstacleKind[] = Object.freeze([
  'ruin-wall',
  'building',
  'window',
  'container',
  'crate',
  'pipe',
  'tree',
  'hedge',
]);

/** One placed placeable instance inside an authored region reference. */
export interface AuthoredPlaceable {
  id: string;
  placeableId: string;
  params: Record<string, unknown>;
  cell: Cell;
  note?: string;
}

/** One raw freeform polygon obstacle inside an authored region reference. */
export interface AuthoredPolygon {
  id: string;
  points: Vec2[];
  kind: ObstacleKind;
  note?: string;
}

/** Editable region reference document that compiles to `region-2` without discarding authoring structure. */
export interface AuthoredRegionReference {
  version: typeof AUTHORED_REFERENCE_VERSION;
  brief: RegionBrief;
  notes: string;
  placeables: AuthoredPlaceable[];
  polygons: AuthoredPolygon[];
  loot?: LootSite[];
  coreElements?: CoreElementSite[];
}

/** Compiled output of an authored region reference. */
export interface CompiledAuthoredReference {
  result: BuiltRegion;
  warnings: string[];
  traces: BuildingTrace[];
}

const SIDE_ORDER = ['N', 'E', 'S', 'W'] as const;

/** Create an empty editable reference seeded from a region brief. */
export function createAuthoredReference(brief: RegionBrief, notes = ''): AuthoredRegionReference {
  return {
    version: AUTHORED_REFERENCE_VERSION,
    brief: structuredClone(brief),
    notes,
    placeables: [],
    polygons: [],
  };
}

/** Type guard for candidate `authored-region-1` JSON payloads. */
export function isAuthoredReference(data: unknown): data is AuthoredRegionReference {
  return Boolean(data && typeof data === 'object' && !Array.isArray(data)
    && (data as { version?: unknown }).version === AUTHORED_REFERENCE_VERSION);
}

function isWholeCell(cell: unknown): cell is Cell {
  return Boolean(cell && typeof cell === 'object' && !Array.isArray(cell)
    && Number.isSafeInteger((cell as Cell).x) && Number.isSafeInteger((cell as Cell).y));
}

function isFinitePoint(point: unknown): point is Vec2 {
  return Boolean(point && typeof point === 'object' && !Array.isArray(point)
    && Number.isFinite((point as Vec2).x) && Number.isFinite((point as Vec2).y));
}

/** Validate an unknown value against the `authored-region-1` contract. */
export function authoredReferenceErrors(doc: unknown): string[] {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['Authored reference must be an object.'];
  const record = doc as Record<string, unknown>;
  const errors: string[] = [];

  if (record.version !== AUTHORED_REFERENCE_VERSION) {
    errors.push(`Expected version ${AUTHORED_REFERENCE_VERSION}.`);
  }
  errors.push(...briefErrors(record.brief as RegionBrief));
  if (typeof record.notes !== 'string') errors.push('Authored reference notes must be a string.');

  const ids = new Set<string>();
  const registerId = (id: unknown, label: string) => {
    if (typeof id !== 'string' || !id.trim()) {
      errors.push(`${label} id must be a non-empty string.`);
      return;
    }
    if (ids.has(id)) errors.push(`Duplicate authored item id ${id}.`);
    ids.add(id);
  };

  if (!Array.isArray(record.placeables)) {
    errors.push('Authored reference placeables must be an array.');
  } else {
    record.placeables.forEach((entry, index) => {
      const label = `Placeable[${index}]`;
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        errors.push(`${label} must be an object.`);
        return;
      }
      const item = entry as Record<string, unknown>;
      registerId(item.id, label);
      if (typeof item.placeableId !== 'string' || !Object.hasOwn(PLACEABLES, item.placeableId)) {
        errors.push(`${label} references unknown placeable ${String(item.placeableId)}.`);
      } else {
        errors.push(...placeableErrors(PLACEABLES[item.placeableId]!, item.params));
      }
      if (!isWholeCell(item.cell)) errors.push(`${label} cell must have integer x and y.`);
      if (item.note !== undefined && typeof item.note !== 'string') {
        errors.push(`${label} note must be a string.`);
      }
    });
  }

  if (!Array.isArray(record.polygons)) {
    errors.push('Authored reference polygons must be an array.');
  } else {
    record.polygons.forEach((entry, index) => {
      const label = `Polygon[${index}]`;
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        errors.push(`${label} must be an object.`);
        return;
      }
      const poly = entry as Record<string, unknown>;
      registerId(poly.id, label);
      if (!Array.isArray(poly.points) || poly.points.length < 3 || !poly.points.every(isFinitePoint)) {
        errors.push(`${label} needs at least 3 finite points.`);
      }
      if (typeof poly.kind !== 'string' || !AUTHORED_OBSTACLE_KINDS.includes(poly.kind as ObstacleKind)) {
        errors.push(`${label} has invalid obstacle kind ${String(poly.kind)}.`);
      }
      if (poly.note !== undefined && typeof poly.note !== 'string') {
        errors.push(`${label} note must be a string.`);
      }
    });
  }

  if (record.loot !== undefined && !Array.isArray(record.loot)) {
    errors.push('Authored reference loot must be an array when present.');
  }
  if (record.coreElements !== undefined && !Array.isArray(record.coreElements)) {
    errors.push('Authored reference coreElements must be an array when present.');
  }

  return errors;
}

/**
 * Compile an `authored-region-1` reference into a playable `region-2` result, keeping any
 * building traces and non-fatal item warnings separate from the raw authored document.
 */
export function compileAuthoredReference(doc: AuthoredRegionReference): CompiledAuthoredReference {
  const bErrors = briefErrors(doc.brief);
  if (bErrors.length) throw new Error(`Invalid brief: ${bErrors.join(' ')}`);

  const cellSize = doc.brief.cellSize;
  const elements: RegionElement[] = [];
  const warnings: string[] = [];
  const traces: BuildingTrace[] = [];

  for (const item of doc.placeables) {
    const placed = buildPlaceable(item.placeableId, item.params, cellSize);
    if ('refused' in placed) {
      warnings.push(`${item.id} (${item.placeableId}): ${placed.refused}`);
      continue;
    }
    elements.push(...placedElements(placed, item.id, item.cell.x, item.cell.y, cellSize));
    const details = placed.details as Record<string, unknown> | undefined;
    if (details && typeof details === 'object' && 'design' in details && 'allocation' in details && 'realization' in details) {
      traces.push({
        label: item.id,
        origin: { x: item.cell.x * cellSize, y: item.cell.y * cellSize },
        cellSize,
        design: details.design as BuildingDesign,
        allocation: details.allocation as BuildingAllocation,
        realization: details.realization as BuildingRealization,
      });
    }
  }

  for (const poly of doc.polygons) {
    const pieces = convexPieces([poly.points]).filter(validShape);
    if (!pieces.length) {
      warnings.push(`${poly.id}: polygon is degenerate and produced no convex pieces.`);
      continue;
    }
    let maxX = 0;
    let maxY = 0;
    for (const piece of pieces) {
      const box = bounds(piece);
      maxX = Math.max(maxX, box.x + box.w);
      maxY = Math.max(maxY, box.y + box.h);
    }
    elements.push({
      label: poly.id,
      x: 0,
      y: 0,
      template: {
        w: maxX,
        h: maxY,
        parts: pieces.map(shape => ({ part: 'obstacle' as const, shape, kind: poly.kind })),
      },
    });
  }

  const result = builtRegion(
    doc.brief,
    elements,
    structuredClone(doc.loot ?? []),
    structuredClone(doc.coreElements ?? []),
    { authoredPlaceables: doc.placeables.length, authoredPolygons: doc.polygons.length },
  );
  return { result, warnings, traces };
}

function numericSpec(placeable: Placeable<any, unknown>, name: string): Extract<ParamSpec, { kind: 'int' | 'number' }> | undefined {
  for (const spec of placeable.params) {
    if (spec.name === name && (spec.kind === 'int' || spec.kind === 'number')) return spec;
  }
  return undefined;
}

/**
 * Rotate a placeable's parameter object by a quarter turn when its specs support
 * cardinal `Side` enums, a `turned` flag, or unequal `w`/`h` extents. Returns `null` if unchanged.
 */
export function rotatePlaceableParams(placeable: Placeable<any, unknown>, params: Record<string, unknown>): Record<string, unknown> | null {
  for (const spec of placeable.params) {
    if (spec.kind === 'enum' && spec.values.length > 1 && spec.values.every(v => (SIDE_ORDER as readonly string[]).includes(v))) {
      const current = params[spec.name];
      const idx = SIDE_ORDER.indexOf(current as typeof SIDE_ORDER[number]);
      if (idx >= 0) {
        for (let step = 1; step <= SIDE_ORDER.length; step++) {
          const next = SIDE_ORDER[(idx + step) % SIDE_ORDER.length]!;
          if (spec.values.includes(next)) {
            return next === current ? null : { ...params, [spec.name]: next };
          }
        }
      }
    }
  }

  const turnedSpec = placeable.params.find(spec => spec.name === 'turned' && spec.kind === 'boolean');
  if (turnedSpec && typeof params.turned === 'boolean') {
    return { ...params, turned: !params.turned };
  }

  const wSpec = numericSpec(placeable, 'w');
  const hSpec = numericSpec(placeable, 'h');
  if (wSpec && hSpec && typeof params.w === 'number' && typeof params.h === 'number' && params.w !== params.h) {
    const nextW = params.h;
    const nextH = params.w;
    const wValid = nextW >= wSpec.min && nextW <= wSpec.max && (wSpec.kind !== 'int' || Number.isInteger(nextW));
    const hValid = nextH >= hSpec.min && nextH <= hSpec.max && (hSpec.kind !== 'int' || Number.isInteger(nextH));
    if (wValid && hValid) return { ...params, w: nextW, h: nextH };
  }

  return null;
}
