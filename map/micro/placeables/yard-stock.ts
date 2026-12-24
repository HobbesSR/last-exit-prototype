import { circle, outline, polygon, rect, type Shape } from '../../../shared/shape.ts';
import type { ColourName } from '../../../shared/appearance-names.ts';
import type { ObstacleKind } from '../../../shared/types.ts';
import type { Placeable } from './placeable.ts';

/*
 * `yard-stock`: one stack of goods or gear left standing in an industrial yard. A pallet stack, a cable reel and a
 * forklift's body block sight and shots. A bundle of pipes and a forklift's forks only stop a body.
 */

/** Clockwise. */
const DIRECTIONS = ['E', 'S', 'W', 'N'] as const;
const FORMS = ['pallets', 'pipes', 'reel', 'forklift'] as const;
export type YardStockForm = typeof FORMS[number];
/** Each form's footprint in whole cells, facing E. */
export const YARD_STOCK_BODY: Readonly<Record<YardStockForm, { w: number; h: number }>> = Object.freeze({
  pallets: { w: 1, h: 1 }, pipes: { w: 4, h: 1 }, reel: { w: 2, h: 2 }, forklift: { w: 3, h: 2 } });

export interface YardStockParams {
  form: YardStockForm;
  /** Which paint, and which way a pallet stack's top layer has slipped. */
  variant: number;
  /** The way a forklift's forks point; the other forms turn with it. */
  direction: typeof DIRECTIONS[number];
}

const TIMBER: readonly ColourName[] = ['dirtyCream', 'warmMasonry', 'dustyStucco'];
const GOODS: readonly ColourName[] = ['storefrontTeal', 'weatheredCoral', 'fadedMint'];
const CABLE: readonly ColourName[] = ['oldSignRed', 'slateShadow', 'oldAdvertBlue'];
const PLANT: readonly ColourName[] = ['awningsYellow', 'weatheredCoral', 'awningsYellow'];

export const YARD_STOCK = Object.freeze<Placeable<YardStockParams>>({
  id: 'yard-stock', version: 'yard-stock-1',
  summary: 'A pallet stack, a bundle of pipes, a cable reel or a derelict forklift.',
  params: [
    { name: 'form', summary: 'What is standing there.', kind: 'enum', values: FORMS },
    { name: 'variant', summary: 'Paint and small differences.', kind: 'int', min: 0, max: 2 },
    { name: 'direction', summary: 'Direction the piece faces; a reel looks the same from every side.', kind: 'enum', values: DIRECTIONS },
  ],
  examples: [
    { form: 'pallets', variant: 0, direction: 'E' },
    { form: 'pipes', variant: 1, direction: 'S' },
    { form: 'reel', variant: 2, direction: 'E' },
    { form: 'forklift', variant: 0, direction: 'N' },
  ],
  rotate: p => p.form === 'reel' ? p : { ...p, direction: DIRECTIONS[(DIRECTIONS.indexOf(p.direction) + 1) % 4]! },
  build({ form, variant, direction }, cellSize) {
    const { w, h } = YARD_STOCK_BODY[form], body = direction === 'S' || direction === 'N' ? { w: h, h: w } : { w, h };
    // Shapes are written facing E, in cells.
    const box = (x: number, y: number, bw: number, bh: number): Shape => {
      const [px, py, pw, ph] = direction === 'E' ? [x, y, bw, bh] : direction === 'S' ? [h - y - bh, x, bh, bw]
        : direction === 'W' ? [w - x - bw, h - y - bh, bw, bh] : [y, w - x - bw, bh, bw];
      return rect(px * cellSize, py * cellSize, pw * cellSize, ph * cellSize);
    };
    const part = (kind: ObstacleKind, shape: Shape, material: ColourName) =>
      ({ part: 'obstacle' as const, kind, shape, appearance: { material, wear: 'weathered' as const } });
    // A reel lies flat, so it is a many-sided disc rather than a circle, whose art is domed like a tank's.
    const disc = (r: number) => polygon(0, 0, outline(circle(w * cellSize / 2, h * cellSize / 2, r * cellSize)));
    const slip = (variant - 1) * 0.06;
    const parts = form === 'pallets'
      // Timber shows on every side of the wrapped goods, so it reads as a stack rather than a crate.
      ? [part('crate', box(0.05, 0.05, 0.9, 0.9), TIMBER[variant]!), part('crate', box(0.17 + slip, 0.17, 0.66, 0.66), GOODS[variant]!)]
      : form === 'pipes'
        // The ends are uneven, as cut stock is.
        ? [0, 1, 2].map(i => part('pipe', box(0.05 + 0.13 * ((i + variant) % 3), 0.08 + 0.29 * i, 3.6, 0.26), 'coolConcrete'))
        : form === 'reel'
          // The flange hides the cable from above, all but a ring of it round the hub.
          ? [part('container', disc(0.85), TIMBER[variant]!), part('container', disc(0.3), CABLE[variant]!)]
          : [part('container', box(0.1, 0.35, 1.55, 1.3), PLANT[variant]!), part('container', box(0.55, 0.55, 0.75, 0.9), 'slateShadow'),
            part('container', box(1.65, 0.45, 0.2, 1.1), 'oxidizedMetal'),
            part('pipe', box(1.85, 0.6, 1.05, 0.2), 'metal'), part('pipe', box(1.85, 1.2, 1.05, 0.2), 'metal')];
    return { elements: [{ x: 0, y: 0, template: { w: body.w * cellSize, h: body.h * cellSize, parts } }],
      demand: { body, clear: [] }, details: undefined };
  },
});
