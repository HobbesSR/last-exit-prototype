import { TRUNK_CLEARANCE_RADIUS, TRUNK_LOOT, TRUNK_SPILL_OFFSET, trunkFace } from '../../../shared/map/trunk.ts';
import { rect } from '../../../shared/shape.ts';
import { OPPOSITE, type Side } from '../port-terms.ts';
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
    const chassis = horizontal ? { w: 2.5, h: 1.2 } : { w: 1.2, h: 2.5 };
    const rear = OPPOSITE[direction];
    const face = trunkFace(chassis, rear);
    const inset = horizontal ? body.w / 2 - Math.abs(face.x) : body.h / 2 - Math.abs(face.y);
    const depth = table ? Math.max(1, Math.ceil((TRUNK_SPILL_OFFSET + TRUNK_CLEARANCE_RADIUS) / size - inset)) : 1;
    const clear = horizontal
      ? { x: face.normal.x < 0 ? -depth : body.w, y: 0, w: depth, h: body.h }
      : { x: 0, y: face.normal.y < 0 ? -depth : body.h, w: body.w, h: depth };
    const w = body.w * size, h = body.h * size;
    const carWidth = chassis.w * size;
    const carHeight = chassis.h * size;
    const template = { w, h, parts: [{
      part: 'obstacle' as const, kind: 'container' as const,
      shape: rect((w - carWidth) / 2, (h - carHeight) / 2, carWidth, carHeight),
      appearance: { material: 'metal' as const, car: direction },
      interaction: { kind: 'trunk' as const, side: rear, ...(table ? { table } : {}) },
    }] };
    return { elements: [{ x: 0, y: 0, template }], details: undefined,
      demand: { body, clear: [clear] } };
  },
});
