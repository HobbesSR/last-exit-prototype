import { CELL_SCALE } from '../../kernel/scale.ts';
import { rect } from '../../../shared/shape.ts';
import type { ObstacleAppearance } from '../../../shared/types.ts';
import type { Placeable } from './placeable.ts';

/*
 * `rubble-debris`: one square debris block, broad enough to leave a squeeze gap or narrow
 * enough for an ordinary passage. `rubble` chooses its cells and protects portal routes.
 *
 * Blocks sit on a two-cell lattice, so the gap between neighbours is the lattice pitch less the
 * block's width. The squeeze block is wider than one cell (2 - CELL_SCALE.squeeze), so its body
 * is the whole 2 x 2 pitch and its neighbours leave exactly a squeeze (#2004).
 */
export interface RubbleDebrisParams {
  squeeze: boolean;
  appearance?: ObstacleAppearance | undefined;
}

export const RUBBLE_DEBRIS = Object.freeze<Placeable<RubbleDebrisParams>>({
  id: 'rubble-debris', version: 'rubble-debris-2',
  summary: 'A centred square of debris with an ordinary or squeeze gap.',
  params: [{ name: 'squeeze', summary: 'Leave the narrower gap.', kind: 'boolean' }],
  examples: [{ squeeze: true }, { squeeze: false }],
  build({ squeeze, appearance }, cellSize) {
    const span = squeeze ? 2 : 1;
    const width = (squeeze ? span - CELL_SCALE.squeeze : 0.1) * cellSize;
    const start = .5 * span * cellSize - width / 2;
    return { elements: [{ x: 0, y: 0, template: { w: span * cellSize, h: span * cellSize,
      parts: [{ part: 'obstacle' as const, kind: 'ruin-wall' as const, shape: rect(start, start, width, width),
        ...(appearance ? { appearance } : {}) }] } }],
      demand: { body: { w: span, h: span }, clear: [] }, details: undefined };
  },
});
