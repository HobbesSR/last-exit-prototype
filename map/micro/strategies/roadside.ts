import { rect } from '../../../shared/shape.ts';
import type { Box, CarForm, ObstacleAppearance, ObstacleKind, SurfaceAppearance, WearMarkAppearance } from '../../../shared/types.ts';
import { expectPlaced, placedElements, type RegionElement, type Side } from '../sdk.ts';
import { DERELICT_CAR } from '../placeables/derelict-car.ts';

export function obstacle(label: string, box: Box, size: number, kind: ObstacleKind, appearance?: ObstacleAppearance): RegionElement {
  const x = box.x * size, y = box.y * size, w = box.w * size, h = box.h * size;
  return { label, x, y, template: { w, h, parts: [{ part: 'obstacle', kind, shape: rect(0, 0, w, h), ...(appearance ? { appearance } : {}) }] } };
}

/** A vehicle already searched. The player can still walk up to the boot.
 * Only detached yard bays bring their own paving. Courts supply theirs. */
export function searchedVehicle(label: string, x: number, y: number, size: number, direction: Side, form: CarForm, paint: number,
  yardBays?: 1 | 2) {
  const car = expectPlaced(DERELICT_CAR.build({ direction, form, paint, emptied: true }, size));
  const element = placedElements(car, label, x, y, size)[0]!;
  const { w, h } = element.template;
  if (size >= 32) {
    const horizontal = direction === 'E' || direction === 'W';
    const length = horizontal ? w : h, across = horizontal ? h : w, bays = yardBays ?? 1;
    const slot = (u: number, v: number, long: number, wide: number) => horizontal
      ? { x: u, y: v, w: long, h: wide } : { x: v, y: u, w: wide, h: long };
    const apron = slot(0, 0, length, across * bays);
    const surfaces: SurfaceAppearance[] = [{ bounds: apron, material: 'slateShadow', alpha: 0.48 }];
    const wear: WearMarkAppearance[] = [{ kind: 'drain-stain', bounds: { x: 0.1 * size, y: 0.2 * size, w: 2.6 * size, h: 2.6 * size } }];
    if (yardBays) {
      surfaces.unshift({ material: 'coolConcrete', weathered: true, alpha: 0.38, split: true,
        bounds: slot(-2 * size, -size, length + 4 * size, bays * across + 2 * size) });
      const front = direction === 'E' || direction === 'S';
      wear.push(
        { kind: 'patch-repair', bounds: slot(front ? -1.7 * size : length - 0.5 * size, -0.6 * size, 2.2 * size, 1.4 * size) },
        { kind: 'pavement-crack', bounds: slot(front ? length - size : -size, bays * across - size, 2 * size, 1.7 * size) });
    }
    element.template.appearance = { surfaces, wear,
      commercial: [{ kind: 'parking-stripes', head: direction, count: bays, color: 'awningsYellow',
        bounds: { x: 3, y: 3, w: apron.w - 6, h: apron.h - 6 } }],
    };
  }
  const space = [{ x, y, ...car.demand.body }, ...car.demand.clear.map(step => ({ ...step, x: step.x + x, y: step.y + y }))];
  return { element, space };
}
