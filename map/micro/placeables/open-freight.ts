import type { ElementTemplate } from '../../../shared/map/element.ts';
import { bounds } from '../../../shared/shape.ts';
import type { SurfaceAppearance } from '../../../shared/types.ts';
import { oriented } from './frame.ts';
import type { Placeable } from './placeable.ts';
import { SHIPPING_CONTAINER_WIDTH, SHIPPING_LENGTHS, type ShippingContainerParams } from './shipping-container.ts';

/*
 * `open-freight`: the roofed, searchable form of a shipping container. Door leaves
 * are fixed against the sides. A closed end is a back wall, never a working gate.
 */
const ENDS = ['start', 'end', 'both'] as const;
export interface OpenFreightParams extends ShippingContainerParams { opening: typeof ENDS[number] }

export const OPEN_FREIGHT = Object.freeze<Placeable<OpenFreightParams>>({
  id: 'open-freight', version: 'open-freight-2',
  summary: 'Roofed shipping container with painted approaches to one or both ends.',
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
    const body = alongX ? { w: length, h: width } : { w: width, h: length };
    const cells = Array.from({ length: body.w * body.h }, (_, i) => ({ x: i % body.w, y: Math.floor(i / body.w) }));
    const thresholds = [];
    const clear = [];
    // Continue the folded leaves onto the apron as two painted corners. Leave
    // the centre open, including when the roof hides the recessed deck.
    const surfaces: SurfaceAppearance[] = [
      { bounds: bounds(box(0, wall, length, width - 2 * wall)), material: 'slatePaving', weathered: true, curb: false },
    ];
    for (const end of ['start', 'end']) {
      if (opening !== 'both' && end !== opening) continue;
      const start = end === 'start';
      const edge = start ? 0 : length - 1;
      thresholds.push(...cells.filter(cell => (alongX ? cell.x : cell.y) === edge));
      const apron = start ? -1 : length;
      clear.push(alongX ? { x: apron, y: 0, w: 1, h: width } : { x: 0, y: apron, w: width, h: 1 });
      const paint = { material: 'awningsYellow', curb: false } as const;
      for (const side of [wall, width - wall - 0.16]) {
        surfaces.push({ ...paint, bounds: bounds(box(start ? -1 : length - 1.5, side, 2.5, 0.16)) });
        const inset = side === wall ? wall + 0.16 : side - 0.55;
        surfaces.push({ ...paint, bounds: bounds(box(start ? -1 : length + 0.84, inset, 0.16, 0.55)) });
      }
    }
    const template: ElementTemplate = {
      w: body.w * cellSize, h: body.h * cellSize, parts, appearance: { surfaces },
      roofs: [{ id: 'freight', cells, cellSize, thresholds, overhang: 0, appearance: { roofPaint: 'oxidizedMetal' } }],
    };
    return { elements: [{ x: 0, y: 0, template }], demand: { body, clear }, details: undefined };
  },
});
