import type { ElementTemplate } from '../../../shared/map/element.ts';
import { bounds } from '../../../shared/shape.ts';
import type { SurfaceAppearance } from '../../../shared/types.ts';
import { oriented } from './frame.ts';
import type { Placeable } from './placeable.ts';
import { SHIPPING_CONTAINER_WIDTH, SHIPPING_LENGTHS, type ShippingContainerParams } from './shipping-container.ts';

/*
 * `open-freight`: the roofless, searchable form of a shipping container. Door leaves
 * are fixed against the sides. A closed end is a back wall, never a working gate.
 */
const ENDS = ['start', 'end', 'both'] as const;
export interface OpenFreightParams extends ShippingContainerParams { opening: typeof ENDS[number] }

export const OPEN_FREIGHT = Object.freeze<Placeable<OpenFreightParams>>({
  id: 'open-freight', version: 'open-freight-1',
  summary: 'Shipping container with a single mouth or a through aisle.',
  params: [
    { name: 'length', summary: 'Length in cells.', kind: 'enum', values: SHIPPING_LENGTHS },
    { name: 'alongX', summary: 'Runs along x rather than y.', kind: 'boolean' },
    { name: 'opening', summary: 'Open at the low coordinate, high coordinate or both.', kind: 'enum', values: ENDS },
  ],
  examples: [
    { length: '10', alongX: true, opening: 'start' },
    { length: '10', alongX: false, opening: 'end' },
    { length: '20', alongX: true, opening: 'both' },
  ],
  rotate(p) {
    const reverse = !p.alongX && p.opening !== 'both';
    return { ...p, alongX: !p.alongX, opening: reverse ? (p.opening === 'start' ? 'end' : 'start') : p.opening };
  },
  build({ length: choice, alongX, opening }, cellSize) {
    const length = Number(choice), width = SHIPPING_CONTAINER_WIDTH;
    const box = oriented(cellSize, alongX);
    const parts: ElementTemplate['parts'] = [];
    const wall = 0.25;
    for (const side of [0, width - wall]) {
      parts.push({ part: 'obstacle', shape: box(0, side, length, wall), kind: 'container' });
    }
    if (opening !== 'both') {
      const back = opening === 'start' ? length - wall : 0;
      parts.push({ part: 'obstacle', shape: box(back, wall, wall, width - 2 * wall), kind: 'container' });
    }
    // A recessed floor and folded leaves mark open ends without a line across the path.
    const surfaces: SurfaceAppearance[] = [
      { bounds: bounds(box(0, wall, length, width - 2 * wall)), material: 'slatePaving', weathered: true, curb: false },
    ];
    for (const end of ['start', 'end']) {
      if (opening !== 'both' && end !== opening) continue;
      for (const side of [wall, width - wall - 0.14]) {
        const u = end === 'start' ? 0 : length - 1.5;
        surfaces.push({ bounds: bounds(box(u, side, 1.5, 0.14)), material: 'awningsYellow', curb: false });
      }
    }
    const body = alongX ? { w: length, h: width } : { w: width, h: length };
    return { elements: [{ x: 0, y: 0, template: { w: body.w * cellSize, h: body.h * cellSize, parts, appearance: { surfaces } } }],
      demand: { body, clear: [] }, details: undefined };
  },
});
