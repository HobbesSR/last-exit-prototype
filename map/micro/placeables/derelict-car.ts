import { TRUNK_CLEARANCE_RADIUS, TRUNK_LOOT, TRUNK_SPILL_OFFSET } from '../../../shared/map/trunk.ts';
import { rect } from '../../../shared/shape.ts';
import type { Side } from '../port-terms.ts';
import type { Placeable } from './placeable.ts';

/*
 * `derelict-car`: a static sedan with standing room behind its trunk.
 * Direction points toward the front of the car.
 */
const DIRECTIONS: readonly Side[] = ['E', 'S', 'W', 'N'];

export const DERELICT_CAR = Object.freeze<Placeable<{ direction: Side; table?: keyof typeof TRUNK_LOOT }>>({
  id: 'derelict-car', version: 'derelict-car-1',
  summary: 'Derelict sedan with a clear approach to its trunk.',
  params: [
    { name: 'direction', summary: 'Direction of the front.', kind: 'enum', values: DIRECTIONS },
    { name: 'table', summary: 'Trunk loot preset (schedule and labels).', kind: 'enum', values: Object.keys(TRUNK_LOOT), optional: true },
  ],
  examples: DIRECTIONS.map(direction => ({ direction })),
  rotate: ({ direction, table }) => ({ direction: DIRECTIONS[(DIRECTIONS.indexOf(direction) + 1) % 4]!, ...(table ? { table } : {}) }),
  build({ direction, table }, size) {
    const horizontal = direction === 'E' || direction === 'W';
    const body = horizontal ? { w: 3, h: 2 } : { w: 2, h: 3 };
    // The rear face is inset by a quarter cell from the body demand.
    const depth = table ? Math.max(1, Math.ceil((TRUNK_SPILL_OFFSET + TRUNK_CLEARANCE_RADIUS) / size - .25)) : 1;
    const clear = {
      E: { x: -depth, y: 0, w: depth, h: 2 }, W: { x: 3, y: 0, w: depth, h: 2 },
      S: { x: 0, y: -depth, w: 2, h: depth }, N: { x: 0, y: 3, w: 2, h: depth },
    };
    const rear = { E: 'W', S: 'N', W: 'E', N: 'S' } as const;
    const w = body.w * size, h = body.h * size;
    const carWidth = (horizontal ? 2.5 : 1.2) * size;
    const carHeight = (horizontal ? 1.2 : 2.5) * size;
    const template = { w, h, parts: [{
      part: 'obstacle' as const, kind: 'container' as const,
      shape: rect((w - carWidth) / 2, (h - carHeight) / 2, carWidth, carHeight),
      appearance: { material: 'metal' as const, car: direction },
      interaction: { kind: 'trunk' as const, side: rear[direction], ...(table ? { table } : {}) },
    }] };
    return { elements: [{ x: 0, y: 0, template }], details: undefined,
      demand: { body, clear: [clear[direction]] } };
  },
});
