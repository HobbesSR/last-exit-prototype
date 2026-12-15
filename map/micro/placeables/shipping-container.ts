import { oriented } from './frame.ts';
import type { Placeable } from './placeable.ts';

/*
 * `shipping-container`: a sealed shipping container shared by industrial region builders.
 */
export const SHIPPING_CONTAINER_WIDTH = 4;
export const SHIPPING_CONTAINER_SHORT = 10;
export const SHIPPING_CONTAINER_LONG = 20;

export interface ShippingContainerParams { length: number; alongX: boolean }

export const SHIPPING_CONTAINER = Object.freeze<Placeable<ShippingContainerParams>>({
  id: 'shipping-container', version: 'shipping-container-1',
  summary: 'A sealed shipping container, four cells wide and ten or twenty cells long.',
  params: [
    { name: 'length', summary: 'Length in cells, 10 or 20.', kind: 'int', min: SHIPPING_CONTAINER_SHORT, max: SHIPPING_CONTAINER_LONG },
    { name: 'alongX', summary: 'Runs along x rather than y.', kind: 'boolean' },
  ],
  check: ({ length }) => length === SHIPPING_CONTAINER_SHORT || length === SHIPPING_CONTAINER_LONG ? [] : ['shipping-container length must be 10 or 20.'],
  examples: [{ length: 10, alongX: true }, { length: 20, alongX: false }],
  rotate: p => ({ ...p, alongX: !p.alongX }),
  build({ length, alongX }, cellSize) {
    const box = oriented(cellSize, alongX);
    const body = alongX ? { w: length, h: SHIPPING_CONTAINER_WIDTH } : { w: SHIPPING_CONTAINER_WIDTH, h: length };
    return { elements: [{ x: 0, y: 0, template: { w: body.w * cellSize, h: body.h * cellSize,
      parts: [{ part: 'obstacle', shape: box(0.05, 0.05, length - 0.1, SHIPPING_CONTAINER_WIDTH - 0.1), kind: 'container' }] } }],
      demand: { body, clear: [] }, details: undefined };
  },
});
