import { rect } from '../../../shared/shape.ts';
import type { ObstacleAppearance } from '../../../shared/types.ts';
import type { Placeable } from './placeable.ts';

/*
 * `hall-pillar`: one building-kind pillar inset into a two-cell block. `hall` chooses
 * the lattice, skipped route cells, and enclosing roof. `slim` is a car park's: half a cell
 * across in a one-cell block, to stand on the corner of a parking space.
 */
const BLOCK = 2;
export const HALL_PILLAR_INSET = 0.25;

export interface HallPillarParams {
  appearance?: ObstacleAppearance | undefined;
  slim?: boolean;
}

export const HALL_PILLAR = Object.freeze<Placeable<HallPillarParams>>({
  id: 'hall-pillar', version: 'hall-pillar-1',
  summary: 'A square building pillar inset into a two-cell block.',
  params: [{ name: 'slim', summary: 'Half a cell across, for the corner of a parking space.', kind: 'boolean', optional: true }], examples: [{}, { slim: true }],
  build({ appearance, slim }, cellSize) {
    const block = slim ? 1 : BLOCK, span = (block - 2 * HALL_PILLAR_INSET) * cellSize;
    return { elements: [{ x: 0, y: 0, template: { w: block * cellSize, h: block * cellSize,
      parts: [{ part: 'obstacle' as const, kind: 'building' as const,
        shape: rect(HALL_PILLAR_INSET * cellSize, HALL_PILLAR_INSET * cellSize, span, span),
        ...(appearance ? { appearance } : {}) }] } }],
      demand: { body: { w: block, h: block }, clear: [] }, details: undefined };
  },
});
