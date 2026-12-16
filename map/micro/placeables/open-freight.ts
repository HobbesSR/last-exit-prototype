import type { ElementTemplate } from '../../../shared/map/element.ts';
import { bounds } from '../../../shared/shape.ts';
import type { Decal } from '../../../shared/types.ts';
import { oriented } from './frame.ts';
import type { Placeable } from './placeable.ts';
import { SHIPPING_CONTAINER_WIDTH, SHIPPING_LENGTHS, type ShippingContainerParams } from './shipping-container.ts';

/*
 * `open-freight`: shipyard loads have two fixed leaves at each end. The depot still uses
 * the single solid shipping-container outside the pilot.
 */
const ENDS = ['start', 'end', 'both', 'sealed'] as const;
export interface OpenFreightParams extends ShippingContainerParams { opening: typeof ENDS[number] }

export const OPEN_FREIGHT = Object.freeze<Placeable<OpenFreightParams>>({
  id: 'open-freight', version: 'open-freight-6',
  summary: 'Shipping container with fixed double doors and a roof over searchable space.',
  params: [
    { name: 'length', summary: 'Length in cells.', kind: 'enum', values: SHIPPING_LENGTHS },
    { name: 'alongX', summary: 'Runs along x rather than y.', kind: 'boolean' },
    { name: 'opening', summary: 'Open at the low coordinate, high coordinate, both or neither.', kind: 'enum', values: ENDS },
  ],
  examples: [
    { length: '10', alongX: true, opening: 'start' },
    { length: '10', alongX: false, opening: 'end' },
    { length: '20', alongX: true, opening: 'both' },
  ],
  rotate(p) {
    const reverse = !p.alongX && (p.opening === 'start' || p.opening === 'end');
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
    const sealed = opening === 'sealed';
    if (sealed) {
      parts.push({ part: 'obstacle', shape: box(2 * wall, wall, length - 4 * wall, width - 2 * wall), kind: 'container' });
    }
    const shell = alongX ? { w: length, h: width } : { w: width, h: length };
    const cells = Array.from({ length: shell.w * shell.h }, (_, i) => ({ x: i % shell.w, y: Math.floor(i / shell.w) }));
    const thresholds = [];
    const clear = [];
    const decals: Decal[] = [];
    for (const end of ['start', 'end']) {
      const start = end === 'start';
      const open = opening === 'both' || end === opening;
      const leaf = width / 2 - wall;
      // Leave a square post at each corner. A 270-degree turn about its
      // centre maps the recessed leaf exactly onto the outside of the wall.
      const inset = start ? wall : length - wall - (open ? leaf : wall);
      // Each leaf is a static blocker in its final pose, with no swept area.
      for (const low of [true, false]) {
        const shape = open
          ? box(inset, low ? -wall : width, leaf, wall)
          : box(inset, low ? wall : width / 2, wall, leaf);
        // The pivot lies half a wall thickness beyond both edges of this
        // corner. Folding changes the corner but leaves the pivot in place.
        const north = alongX ? low !== open : start;
        const west = alongX ? start : low !== open;
        const freightHinge = north ? (west ? 'NW' : 'NE') : (west ? 'SW' : 'SE');
        parts.push({ part: 'obstacle', kind: 'container', shape,
          appearance: { material: 'coolConcrete', wear: 'weathered', freightHinge } });
      }
      if (!open) continue;
      const edge = start ? 0 : length - 1;
      thresholds.push(...cells.filter(cell => (alongX ? cell.x : cell.y) === edge));
      const apron = start ? -1 : length;
      clear.push(alongX ? { x: apron, y: 1, w: 1, h: width } : { x: 1, y: apron, w: width, h: 1 });
      // The painted band spans the clear opening just outside the flush roof.
      const depth = 3 / 8;
      const side = alongX ? (start ? 'W' : 'E') : (start ? 'N' : 'S');
      decals.push({ theme: 'freight', marks: 'door', side,
        ...bounds(box(start ? -depth : length, wall, depth, width - 2 * wall)) });
    }
    const w = shell.w * cellSize, h = shell.h * cellSize;
    if (sealed) {
      return { elements: [{ x: 0, y: 0, template: { w, h, parts } }], demand: { body: shell, clear: [] }, details: undefined };
    }
    // Reserve whole side cells for the folded leaves. Keep roof and deck
    // coordinates relative to the shell, including when rotated in the editor.
    const body = alongX ? { w: length, h: width + 2 } : { w: width + 2, h: length };
    const offset = alongX ? { x: 0, y: cellSize } : { x: cellSize, y: 0 };
    const deck = bounds(box(0, wall, length, width - 2 * wall));
    const template: ElementTemplate = {
      w, h, parts, decals,
      appearance: { surfaces: [{ bounds: deck, material: 'slatePaving', weathered: true, curb: false }] },
      roofs: [{ id: 'freight', cells, cellSize, thresholds, overhang: 0, appearance: { roofPaint: 'oxidizedMetal' } }],
    };
    return { elements: [{ ...offset, template }], demand: { body, clear }, details: undefined };
  },
});
