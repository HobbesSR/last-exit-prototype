import { ROOF_CELL_SIZE } from '../../../shared/map/element.ts';
import { createTieredBuildingAppearance, type TieredAppearanceOptions } from '../building/appearance.ts';
import { oriented } from './frame.ts';
import type { BuildingAppearance } from '../../../shared/types.ts';
import type { Placeable } from './placeable.ts';
import { MARKET_STALL_MARKS } from '../building/wear-geometry.ts';

/*
 * `market-stall`: a low counter beneath an optional open-sided awning.
 */
export interface MarketStallParams {
  length: number;
  alongX: boolean;
  flipped: boolean;
  roofed: boolean;
  appearance?: BuildingAppearance | undefined;
}

export const MARKET_STALL = Object.freeze<Placeable<MarketStallParams>>({
  id: 'market-stall',
  version: 'market-stall-1',
  summary: 'A counter at one edge of a two-cell-deep stall, with an optional awning.',
  params: [
    { name: 'length', summary: 'Counter length in cells.', kind: 'int', min: 2, max: 4 },
    { name: 'alongX', summary: 'Counter runs along x rather than y.', kind: 'boolean' },
    { name: 'flipped', summary: 'Counter stands at the far edge rather than the near edge.', kind: 'boolean' },
    { name: 'roofed', summary: 'Open-sided awning over the stall.', kind: 'boolean' },
  ],
  examples: [
    { length: 4, alongX: true, flipped: false, roofed: true },
    { length: 2, alongX: false, flipped: true, roofed: false },
  ],
  rotate: p => ({ ...p, alongX: !p.alongX, flipped: p.alongX ? !p.flipped : p.flipped }),
  build({ length, alongX, flipped, roofed, appearance }: MarketStallParams, cellSize: number) {
    const box = oriented(cellSize, alongX), w = alongX ? length : 2, h = alongX ? 2 : length;
    const cells = Array.from({ length: w * h }, (_, i) => ({ x: i % w, y: Math.floor(i / w) }));
    return {
      elements: [{ x: 0, y: 0, template: {
        w: w * cellSize, h: h * cellSize,
        parts: [{ part: 'obstacle', kind: 'crate', shape: box(0.1, flipped ? 1.1 : 0.1, length - 0.2, 0.8), ...(appearance?.wallMaterial ? { appearance: { material: appearance.wallMaterial } } : {}) }],
        ...(roofed ? { roofs: [{ id: 'awning', cellSize, cells, overhang: 0, ...(appearance ? { appearance } : {}) }] } : {}),
        ...(appearance ? { appearance: { building: appearance } } : {}),
      } }],
      demand: { body: { w, h }, clear: [] }, details: undefined,
    };
  },
});

export interface MarketStallAppearanceOptions extends TieredAppearanceOptions {
  length?: number | undefined;
  alongX?: boolean | undefined;
  cellSize?: number | undefined;
}

/**
 * Procedural appearance generator for civic market stalls across intact, weathered, and
 * competition-damaged visual decay tiers (11.1 §5.5, 41.2 Step 5).
 */
export function createMarketStallAppearance(options: MarketStallAppearanceOptions = {}): BuildingAppearance {
  const alongX = options.alongX ?? true;
  const length = options.length ?? 2;
  const size = options.cellSize ?? ROOF_CELL_SIZE;
  const bw = (alongX ? length : 2) * size;
  const bh = (alongX ? 2 : length) * size;
  return createTieredBuildingAppearance({
    ...options,
    w: bw,
    h: bh,
  }, {
    buildingClass: 'storefront',
    marks: MARKET_STALL_MARKS,
    thresholds: [0.4, 0.75],
    tierChannel: 'stall-tier',
  });
}
