import { rect } from '../../../shared/shape.ts';
import type { ObstacleAppearance } from '../../../shared/types.ts';
import type { Placeable } from './placeable.ts';

/*
 * `ruin-room-span`: one surviving wall cell of a roofless room. `ruins` chooses each room,
 * doorway, decay roll, and the cells it can safely occupy.
 */
export interface RuinRoomSpanParams {
  side: 'north' | 'east' | 'south' | 'west';
  appearance?: ObstacleAppearance | undefined;
}
const WALL = 0.25;
const SIDES = ['north', 'east', 'south', 'west'] as const;

export const RUIN_ROOM_SPAN = Object.freeze<Placeable<RuinRoomSpanParams>>({
  id: 'ruin-room-span', version: 'ruin-room-span-1',
  summary: 'One surviving wall cell of a roofless room.',
  picker: false, // line-defined or strategy-internal: hidden until #1753 retires it (20.8)
  params: [{ name: 'side', summary: 'Room side carrying the wall.', kind: 'enum', values: ['north', 'east', 'south', 'west'] }],
  examples: [{ side: 'north' }, { side: 'east' }, { side: 'south' }, { side: 'west' }],
  rotate: p => ({ ...p, side: SIDES[(SIDES.indexOf(p.side) + 1) % SIDES.length]! }),
  build({ side, appearance }, cellSize) {
    const t = WALL * cellSize;
    const shape = side === 'north' ? rect(0, 0, cellSize, t)
      : side === 'south' ? rect(0, cellSize - t, cellSize, t)
      : side === 'west' ? rect(0, 0, t, cellSize) : rect(cellSize - t, 0, t, cellSize);
    return { elements: [{ x: 0, y: 0, template: { w: cellSize, h: cellSize,
      parts: [{ part: 'obstacle' as const, kind: 'ruin-wall' as const, shape, ...(appearance ? { appearance } : {}) }] } }],
      demand: { body: { w: 1, h: 1 }, clear: [] }, details: undefined };
  },
});
