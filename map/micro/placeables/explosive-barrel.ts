import type { Placeable } from './placeable.ts';

/*
 * `explosive-barrel`: a single dynamic explosive barrel in a one-cell footprint (#1739).
 * Available to the Region Editor and future region strategies; no builder places it by default.
 */

const BARREL_CELLS = 1;

export type ExplosiveBarrelParams = Record<string, never>;

export const EXPLOSIVE_BARREL = Object.freeze<Placeable<ExplosiveBarrelParams>>({
  id: 'explosive-barrel',
  version: 'explosive-barrel-1',
  summary: 'A dynamic explosive barrel that detonates when shot, struck, or caught in a blast.',
  params: [],
  examples: [{}],
  build(_params, cellSize) {
    const mid = BARREL_CELLS * cellSize / 2;
    return {
      elements: [{
        x: 0,
        y: 0,
        template: {
          w: BARREL_CELLS * cellSize,
          h: BARREL_CELLS * cellSize,
          parts: [{ part: 'prop' as const, profile: 'explosive-barrel' as const, x: mid, y: mid }],
        },
      }],
      demand: { body: { w: BARREL_CELLS, h: BARREL_CELLS }, clear: [] },
      details: undefined,
    };
  },
});
