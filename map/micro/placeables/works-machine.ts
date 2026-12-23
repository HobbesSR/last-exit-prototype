import { circle, polygon, rect } from '../../../shared/shape.ts';
import type { Shape } from '../../../shared/shape.ts';
import type { ObstacleAppearance } from '../../../shared/types.ts';
import type { Placeable } from './placeable.ts';

/*
 * `works-machine`: one large machine of an industrial works. `plant`'s works layout fills its lattice with these,
 * so its lanes are cut by masses of different outlines rather than one repeated box.
 */

const FORMS = ['hall', 'tower', 'tank', 'press'] as const;
export type WorksMachineForm = typeof FORMS[number];
/** Cells a tower's corners are cut by, the share of a tower its mouth spans, and cells a press's bed is set in. */
const CUT = 0.9, MOUTH = 0.62, BED = 0.6;

export interface WorksMachineParams { w: number; h: number; form: WorksMachineForm; appearance?: ObstacleAppearance | undefined; bedAppearance?: ObstacleAppearance | undefined }

export const WORKS_MACHINE = Object.freeze<Placeable<WorksMachineParams>>({
  id: 'works-machine', version: 'works-machine-1', summary: 'A large machine: a hall, a cut-cornered tower, a round tank or a press on its bed.',
  params: [
    { name: 'w', summary: 'Width in cells.', kind: 'int', min: 1, max: 16 },
    { name: 'h', summary: 'Height in cells.', kind: 'int', min: 1, max: 16 },
    { name: 'form', summary: 'Outline.', kind: 'enum', values: FORMS },
  ],
  check: ({ w, h, form }) => form !== 'hall' && Math.min(w, h) < 2 ? ['works-machine: only a hall is one cell wide.'] : [],
  examples: [{ w: 5, h: 3, form: 'hall' }, { w: 4, h: 4, form: 'tower' }, { w: 3, h: 3, form: 'tank' }, { w: 3, h: 5, form: 'press' }],
  rotate: p => ({ ...p, w: p.h, h: p.w }),
  build({ w, h, form, appearance, bedAppearance }: WorksMachineParams, cellSize: number) {
    // Each stands flush with its box, so a joined pair leaves no slit to see through.
    const x0 = 0, y0 = 0, x1 = w * cellSize, y1 = h * cellSize, c = CUT * cellSize;
    const solid = (shape: Shape, look = appearance) =>
      ({ part: 'obstacle' as const, shape, kind: 'container' as const, ...(look ? { appearance: look } : {}) });
    // A press is a tall body across the middle of a longer bed, so its silhouette steps in at both ends.
    const alongX = w >= h, step = BED * cellSize, third = (alongX ? x1 - x0 : y1 - y0) / 4;
    const parts = form === 'tank' ? [solid(circle(w * cellSize / 2, h * cellSize / 2, Math.min(w, h) * cellSize / 2))]
      : form === 'tower' ? [solid(polygon(0, 0, [{ x: x0 + c, y: y0 }, { x: x1 - c, y: y0 }, { x: x1, y: y0 + c }, { x: x1, y: y1 - c },
        { x: x1 - c, y: y1 }, { x: x0 + c, y: y1 }, { x: x0, y: y1 - c }, { x: x0, y: y0 + c }])),
        solid(circle(w * cellSize / 2, h * cellSize / 2, MOUTH * Math.min(w, h) * cellSize / 2), bedAppearance ?? appearance)]
      : form === 'press' ? alongX
        ? [solid(rect(x0 + third, y0, x1 - x0 - 2 * third, y1 - y0)), solid(rect(x0, y0 + step, third, y1 - y0 - 2 * step), bedAppearance ?? appearance),
          solid(rect(x1 - third, y0 + step, third, y1 - y0 - 2 * step), bedAppearance ?? appearance)]
        : [solid(rect(x0, y0 + third, x1 - x0, y1 - y0 - 2 * third)), solid(rect(x0 + step, y0, x1 - x0 - 2 * step, third), bedAppearance ?? appearance),
          solid(rect(x0 + step, y1 - third, x1 - x0 - 2 * step, third), bedAppearance ?? appearance)]
      : [solid(rect(x0, y0, x1 - x0, y1 - y0))];
    return { elements: [{ x: 0, y: 0, template: { w: w * cellSize, h: h * cellSize, parts } }],
      demand: { body: { w, h }, clear: [] }, details: undefined };
  },
});
