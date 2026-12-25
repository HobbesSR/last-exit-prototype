import type { CarForm } from '../../../shared/types.ts';
import type { ColourName } from '../../../shared/appearance-names.ts';
import { TRUNK_CLEARANCE_RADIUS, TRUNK_LOOT, TRUNK_SPILL_OFFSET, trunkFace } from '../../../shared/map/trunk.ts';
import { polygon, rect } from '../../../shared/shape.ts';
import { OPPOSITE, type Side } from '../port-terms.ts';
import type { Placeable } from './placeable.ts';

/*
 * `derelict-car`: a static vehicle with standing room behind its trunk.
 * Direction points toward the front of the car.
 */
const DIRECTIONS: readonly Side[] = ['E', 'S', 'W', 'N'];
export const CAR_FORMS = ['hatchback', 'sedan', 'pickup', 'van'] as const satisfies readonly CarForm[];
/**
 * Each form's bodywork in cells, without its mirrors, on the one ruler of 11.2 ("One ruler for every sheet"): two drawn
 * contestants abreast fit inside. All stand in a body of 3 x 5, a parking space wide, so a hunter fits between any two side by side.
 */
export const CAR_CHASSIS: Readonly<Record<CarForm, { long: number; wide: number }>> = Object.freeze({
  hatchback: { long: 196 / 48, wide: 88 / 48 }, sedan: { long: 225 / 48, wide: 93 / 48 },
  pickup: { long: 234 / 48, wide: 95 / 48 }, van: { long: 234 / 48, wide: 98 / 48 } });
/** Where the bodywork's outline turns at the tail and at the nose: cells in from that end, and in from the side. */
const TAIL = [[0, 12], [4, 3], [14, 0]] as const, NOSE = [[21, 0], [7, 5], [0, 17]] as const;
/**
 * A form's solid outline about its centre, in cells, nose to `direction`. It follows the drawn bodywork, so sight and bodies
 * stop where the car does. The art is the same shape (`public/assets/art/car-*.svg`), which a test holds.
 */
export function carOutline(form: CarForm, direction: Side): { x: number; y: number }[] {
  const { long, wide } = CAR_CHASSIS[form], x = long / 2, y = wide / 2;
  const top = [...TAIL.map(([l, w]) => ({ x: l / 48 - x, y: w / 48 - y })), ...NOSE.map(([l, w]) => ({ x: x - l / 48, y: w / 48 - y }))];
  const east = [...top, ...top.map(p => ({ x: p.x, y: -p.y })).reverse()];
  const turn = { E: p => p, S: p => ({ x: -p.y, y: p.x }), W: p => ({ x: -p.x, y: -p.y }), N: p => ({ x: p.y, y: -p.x }) } satisfies
    Record<Side, (p: { x: number; y: number }) => { x: number; y: number }>;
  return east.map(turn[direction]);
}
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
      shape: form ? polygon(w / 2, h / 2, carOutline(form, direction).map(p => ({ x: p.x * size, y: p.y * size })))
        : rect((w - carWidth) / 2, (h - carHeight) / 2, carWidth, carHeight),
      appearance: { material: form ? CAR_PAINTS[paint]! : 'metal' as const, car: direction,
        ...(form ? { carForm: form } : {}), ...(emptied ? { carEmptied: true } : {}) },
      // An emptied boot is only drawn: it offers nothing to search.
      ...(emptied ? {} : { interaction: { kind: 'trunk' as const, side: rear, ...(table ? { table } : {}) } }),
    }] };
    return { elements: [{ x: 0, y: 0, template }], details: undefined,
      demand: { body, clear: [clear] } };
  },
});
