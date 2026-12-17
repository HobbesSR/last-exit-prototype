import { rect } from '../../../shared/shape.ts';
import type { Side } from '../port-terms.ts';
import type { Placeable } from './placeable.ts';

/*
 * `scrap-crane`: tracked base and a raised magnet boom. The three-cell
 * overreach is standing room. Only the two-cell chassis is solid.
 */
const DIRECTIONS: readonly Side[] = ['E', 'S', 'W', 'N'];

export const SCRAP_CRANE = Object.freeze<Placeable<{ direction: Side }>>({
  id: 'scrap-crane', version: 'scrap-crane-1',
  summary: 'Tracked crane with a walkable aisle under its raised boom.',
  params: [{ name: 'direction', summary: 'Direction of the boom.', kind: 'enum', values: DIRECTIONS }],
  examples: DIRECTIONS.map(direction => ({ direction })),
  rotate: ({ direction }) => ({ direction: DIRECTIONS[(DIRECTIONS.indexOf(direction) + 1) % 4]! }),
  build({ direction }, size) {
    const clear = {
      E: { x: 2, y: 0, w: 3, h: 2 }, W: { x: -3, y: 0, w: 3, h: 2 },
      S: { x: 0, y: 2, w: 2, h: 3 }, N: { x: 0, y: -3, w: 2, h: 3 },
    };
    const span = size * 2;
    const template = { w: span, h: span, parts: [{
      part: 'obstacle' as const, kind: 'container' as const, shape: rect(0, 0, span, span),
      appearance: { material: 'metal' as const, crane: direction },
    }] };
    return { elements: [{ x: 0, y: 0, template }], details: undefined,
      demand: { body: { w: 2, h: 2 }, clear: [clear[direction]] } };
  },
});
