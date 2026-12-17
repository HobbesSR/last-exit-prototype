import { regionExample } from '../../micro/region-examples.ts';
import type { RegionShape } from '../../micro/region-examples.ts';
import { REGION_TYPES_VERSION } from '../../micro/region-types.ts';
import type { RegionBrief } from '../../micro/types.ts';
import type { ShapeStats, WorkshopCase } from './types.ts';

export interface SyntheticPresetSpec {
  id: string;
  label: string;
  shape: RegionShape;
  width: number;
  height: number;
  northPortal: boolean;
  description: string;
}

/**
 * Starter synthetic gallery presets (#1977): tiny lot, typical lot, elbow, court,
 * large irregular lot, and constrained entrances.
 */
export const SYNTHETIC_PRESETS: readonly SyntheticPresetSpec[] = [
  {
    id: 'tiny-lot',
    label: 'Tiny lot (10x8)',
    shape: 'rectangle',
    width: 10,
    height: 8,
    northPortal: false,
    description: 'Minimal rectangular lot exercising compact packing and minimum-side fallbacks.',
  },
  {
    id: 'typical-lot',
    label: 'Typical lot (24x18)',
    shape: 'rectangle',
    width: 24,
    height: 18,
    northPortal: false,
    description: 'Standard rectangular lot matching the explorer default footprint.',
  },
  {
    id: 'elbow',
    label: 'Elbow lot (28x24 L)',
    shape: 'l',
    width: 28,
    height: 24,
    northPortal: true,
    description: 'L-shaped irregular lot with three entrances around a reflex corner.',
  },
  {
    id: 'court',
    label: 'Court lot (26x22 hole)',
    shape: 'hole',
    width: 26,
    height: 22,
    northPortal: true,
    description: 'Courtyard footprint with an interior hole and three entrances.',
  },
  {
    id: 'large-irregular',
    label: 'Large irregular lot (36x28 stair)',
    shape: 'stair',
    width: 36,
    height: 28,
    northPortal: true,
    description: 'Large stepped irregular footprint with three entrances.',
  },
  {
    id: 'constrained-entrances',
    label: 'Constrained entrances (24x18 neck)',
    shape: 'neck',
    width: 24,
    height: 18,
    northPortal: false,
    description: 'Two wings joined by a narrow neck between opposing entrances.',
  },
];

/** Analyze footprint geometry, rectangularity, and interior holes of any brief. */
export function analyzeBriefShape(brief: Pick<RegionBrief, 'cells' | 'portals'>): ShapeStats {
  if (!brief.cells.length) {
    return {
      cells: 0, width: 0, height: 0, rectangularity: 1, holes: 0, portals: brief.portals.length,
      isIrregular: false, hasHoles: false, bbox: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    };
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const owned = new Set<string>();
  for (const c of brief.cells) {
    if (c.x < minX) minX = c.x;
    if (c.y < minY) minY = c.y;
    if (c.x > maxX) maxX = c.x;
    if (c.y > maxY) maxY = c.y;
    owned.add(`${c.x},${c.y}`);
  }
  const width = maxX - minX + 1;
  const height = maxY - minY + 1;
  const area = width * height;
  const rectangularity = area > 0 ? Number((owned.size / area).toFixed(4)) : 1;

  // Flood fill exterior on a 1-cell padded bounding box to count enclosed hole components.
  const padMinX = minX - 1, padMinY = minY - 1, padMaxX = maxX + 1, padMaxY = maxY + 1;
  const exterior = new Set<string>([`${padMinX},${padMinY}`]);
  const queue: Array<[number, number]> = [[padMinX, padMinY]];
  for (let i = 0; i < queue.length; i++) {
    const [x, y] = queue[i]!;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx, ny = y + dy;
      if (nx < padMinX || nx > padMaxX || ny < padMinY || ny > padMaxY) continue;
      const key = `${nx},${ny}`;
      if (owned.has(key) || exterior.has(key)) continue;
      exterior.add(key);
      queue.push([nx, ny]);
    }
  }
  const visitedHole = new Set<string>();
  let holes = 0;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const key = `${x},${y}`;
      if (owned.has(key) || exterior.has(key) || visitedHole.has(key)) continue;
      holes++;
      visitedHole.add(key);
      const hq: Array<[number, number]> = [[x, y]];
      for (let i = 0; i < hq.length; i++) {
        const [hx, hy] = hq[i]!;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nx = hx + dx, ny = hy + dy;
          const nkey = `${nx},${ny}`;
          if (nx < minX || nx > maxX || ny < minY || ny > maxY) continue;
          if (owned.has(nkey) || exterior.has(nkey) || visitedHole.has(nkey)) continue;
          visitedHole.add(nkey);
          hq.push([nx, ny]);
        }
      }
    }
  }

  return {
    cells: owned.size,
    width,
    height,
    rectangularity,
    holes,
    portals: brief.portals.length,
    isIrregular: rectangularity < 0.999 || holes > 0,
    hasHoles: holes > 0,
    bbox: { minX, minY, maxX, maxY },
  };
}

/** Build a synthetic preset WorkshopCase for any registered region type. */
export function syntheticPresetCase(
  presetId: string,
  type: string,
  options: {
    seed?: number;
    parameters?: Record<string, string | number | boolean>;
    gitCommit?: string;
  } = {},
): WorkshopCase {
  const spec = SYNTHETIC_PRESETS.find((p) => p.id === presetId);
  if (!spec) {
    throw new Error(`Unknown synthetic preset "${presetId}". Available: ${SYNTHETIC_PRESETS.map((p) => p.id).join(', ')}`);
  }
  const seed = options.seed ?? 4217;
  const baseBrief = regionExample({
    type,
    seed,
    shape: spec.shape,
    width: spec.width,
    height: spec.height,
    northPortal: spec.northPortal,
  });
  const parameters = { ...(baseBrief.parameters ?? {}), ...(options.parameters ?? {}) };
  const brief: RegionBrief = {
    ...baseBrief,
    id: `synth-${type}-${spec.id}`,
    ...(Object.keys(parameters).length ? { parameters } : {}),
  };
  return {
    id: `synth-${type}-${spec.id}-${seed}`,
    label: `${type} · ${spec.label} (seed ${seed})`,
    brief,
    seed,
    parameters,
    scale: { cellSize: brief.cellSize, bodyProfile: 'cell' },
    provenance: {
      sourceKind: 'synthetic',
      preset: spec.id,
      ...(options.gitCommit ? { gitCommit: options.gitCommit } : {}),
      regionTypesVersion: REGION_TYPES_VERSION,
      capturedAt: new Date().toISOString(),
    },
    shapeStats: analyzeBriefShape(brief),
  };
}
