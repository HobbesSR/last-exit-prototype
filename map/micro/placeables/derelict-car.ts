import type { CarForm } from '../../../shared/types.ts';
import type { ColourName } from '../../../shared/appearance-names.ts';
import { TRUNK_CLEARANCE_RADIUS, TRUNK_LOOT, TRUNK_SPILL_OFFSET, trunkFace } from '../../../shared/map/trunk.ts';
import { rect } from '../../../shared/shape.ts';
import { OPPOSITE, type Side } from '../port-terms.ts';
import type { Placeable } from './placeable.ts';

/*
 * `derelict-car`: a static vehicle with standing room behind its trunk.
 * Direction points toward the front of the car.
 */
const DIRECTIONS: readonly Side[] = ['E', 'S', 'W', 'N'];
export const CAR_FORMS = ['hatchback', 'sedan', 'pickup', 'van'] as const satisfies readonly CarForm[];
/**
 * Each form's chassis in cells, on the one ruler of 11.2 ("One ruler for every sheet"): two drawn contestants abreast fit
 * inside. All stand in a body of 3 x 5, a parking space wide, so a hunter fits between any two side by side.
 */
export const CAR_CHASSIS: Readonly<Record<CarForm, { long: number; wide: number }>> = Object.freeze({
  hatchback: { long: 4.1, wide: 2 }, sedan: { long: 4.7, wide: 2.1 }, pickup: { long: 4.9, wide: 2.15 }, van: { long: 4.9, wide: 2.2 } });
export const CAR_BODY = Object.freeze({ long: 5, wide: 3 });
/** Faded paints, then a burnt-out shell. */
export const CAR_PAINTS: readonly ColourName[] = Object.freeze(['weatheredCoral', 'storefrontTeal', 'dirtyCream', 'oldAdvertBlue', 'fadedMint', 'awningsYellow', 'oxidizedMetal'] as const);
/** The first sedan (#1974), kept for the maps that place it until the batch recaptures them. */
const SMALL = { long: 2.5, wide: 1.2 }, SMALL_BODY = { long: 3, wide: 2 };

export interface DerelictCarParams {
  direction: Side;
  table?: keyof typeof TRUNK_LOOT;
  /** Omit for the first small sedan. */
  form?: CarForm;
  paint?: number;
  /** The boot stands open and empty, so it takes no `table`. */
  emptied?: boolean;
}

export const DERELICT_CAR = Object.freeze<Placeable<DerelictCarParams>>({
  id: 'derelict-car', version: 'derelict-car-1',
  summary: 'Derelict vehicle with a clear approach to its trunk.',
  params: [
    { name: 'direction', summary: 'Direction of the front.', kind: 'enum', values: DIRECTIONS },
    { name: 'table', summary: 'Trunk loot preset (schedule and labels).', kind: 'enum', values: Object.keys(TRUNK_LOOT), optional: true },
    { name: 'form', summary: 'Kind of vehicle, at full size. Omit for the first small sedan.', kind: 'enum', values: CAR_FORMS, optional: true },
    { name: 'paint', summary: 'Paint; the last is a burnt-out shell.', kind: 'int', min: 0, max: CAR_PAINTS.length - 1, optional: true },
    { name: 'emptied', summary: 'The boot stands open with nothing in it.', kind: 'boolean', optional: true },
  ],
  check: ({ table, form, paint, emptied }) => [
    ...(emptied && table ? ['An emptied car has no trunk loot.'] : []),
    ...(!form && (paint !== undefined || emptied) ? ['Only a car with a form takes a paint or an open boot.'] : []),
  ],
  examples: [...DIRECTIONS.map(direction => ({ direction })),
    ...CAR_FORMS.map((form, i) => ({ direction: DIRECTIONS[i]!, form, paint: i, table: 'general' as const })),
    { direction: 'E', form: 'sedan', paint: 6, emptied: true }],
  rotate: ({ direction, ...rest }) => ({ direction: DIRECTIONS[(DIRECTIONS.indexOf(direction) + 1) % 4]!, ...rest }),
  build({ direction, table, form, paint = 0, emptied }, size) {
    const horizontal = direction === 'E' || direction === 'W';
    const turned = ({ long, wide }: { long: number; wide: number }) => horizontal ? { w: long, h: wide } : { w: wide, h: long };
    const body = turned(form ? CAR_BODY : SMALL_BODY), chassis = turned(form ? CAR_CHASSIS[form] : SMALL);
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
      appearance: { material: form ? CAR_PAINTS[paint]! : 'metal' as const, car: direction,
        ...(form ? { carForm: form } : {}), ...(emptied ? { carEmptied: true } : {}) },
      // An emptied boot is only drawn: it offers nothing to search.
      ...(emptied ? {} : { interaction: { kind: 'trunk' as const, side: rear, ...(table ? { table } : {}) } }),
    }] };
    return { elements: [{ x: 0, y: 0, template }], details: undefined,
      demand: { body, clear: [clear] } };
  },
});
