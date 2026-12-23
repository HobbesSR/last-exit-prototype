import { rect } from '../../../shared/shape.ts';
import type { Placeable } from './placeable.ts';

/*
 * `pipe-rack`: unbroken parallel pipes in a strip one cell deep. It stops a body, and passes sight, shots and throws,
 * so it closes a lane that players can still see and shoot down. `plant`'s works layout cuts its ends back to the
 * machines it meets.
 */

/** Each pipe's thickness, and where each one's near edge lies across the strip, in cells. */
const PIPE = 0.28, AT = [0.12, 0.6] as const;
export interface PipeRackParams { length: number; turned: boolean }

export const PIPE_RACK = Object.freeze<Placeable<PipeRackParams>>({
  id: 'pipe-rack', version: 'pipe-rack-1', summary: 'Unbroken parallel pipes that close a lane but pass sight and shots.',
  picker: false, // line-defined or strategy-internal: hidden until #1753 retires it (20.8)
  params: [
    { name: 'length', summary: 'Cells along the rack.', kind: 'int', min: 1, max: 24 },
    { name: 'turned', summary: 'Vertical rather than horizontal.', kind: 'boolean' },
  ],
  examples: [{ length: 2, turned: false }, { length: 6, turned: true }],
  rotate: p => ({ ...p, turned: !p.turned }),
  build({ length, turned }, cellSize) {
    const w = turned ? 1 : length, h = turned ? length : 1;
    return { elements: [{ x: 0, y: 0, template: { w: w * cellSize, h: h * cellSize,
      parts: AT.map(at => ({ part: 'obstacle' as const, kind: 'pipe' as const, shape: turned
        ? rect(at * cellSize, 0, PIPE * cellSize, h * cellSize) : rect(0, at * cellSize, w * cellSize, PIPE * cellSize) })) } }],
      demand: { body: { w, h }, clear: [] }, details: undefined };
  },
});
