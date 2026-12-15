import { oriented } from './frame.ts';
import type { Placeable } from './placeable.ts';

/*
 * `shipping-container`: a sealed shipping container shared by industrial region builders.
 */
export const SHIPPING_CONTAINER_WIDTH = 4;
export const SHIPPING_LENGTHS = ['10', '20'] as const;

export interface ShippingContainerParams { length: typeof SHIPPING_LENGTHS[number]; alongX: boolean }

export const SHIPPING_CONTAINER = Object.freeze<Placeable<ShippingContainerParams>>({
  id: 'shipping-container', version: 'shipping-container-1',
  summary: 'A sealed shipping container, four cells wide and ten or twenty cells long.',
  params: [
    { name: 'length', summary: 'Length in cells, 10 or 20.', kind: 'enum', values: SHIPPING_LENGTHS },
    { name: 'alongX', summary: 'Runs along x rather than y.', kind: 'boolean' },
  ],
  examples: [{ length: '10', alongX: true }, { length: '20', alongX: false }],
  rotate: p => ({ ...p, alongX: !p.alongX }),
  build({ length: choice, alongX }, cellSize) {
    const length = Number(choice);
    const box = oriented(cellSize, alongX);
    const body = alongX ? { w: length, h: SHIPPING_CONTAINER_WIDTH } : { w: SHIPPING_CONTAINER_WIDTH, h: length };
    return { elements: [{ x: 0, y: 0, template: { w: body.w * cellSize, h: body.h * cellSize,
      parts: [{ part: 'obstacle', shape: box(0.05, 0.05, length - 0.1, SHIPPING_CONTAINER_WIDTH - 0.1), kind: 'container' }] } }],
      demand: { body, clear: [] }, details: undefined };
  },
});
