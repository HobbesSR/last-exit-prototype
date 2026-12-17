import { cos, sin } from '../../../shared/math.ts';
import { bounds, polygon } from '../../../shared/shape.ts';
import type { RegionElement } from '../types.ts';
import { expectPlaced, type Placeable } from './placeable.ts';

/*
 * `salvage`: low sorted scrap or accumulated refuse, and an occasional tall discarded object.
 * The builder chooses the site and variant; this placeable consumes no randomness.
 */
export interface SalvageParams {
  piece: 'bank' | 'heap' | 'large-heap' | 'tall';
  variant: number;
  turned: boolean;
}

export const SALVAGE = Object.freeze<Placeable<SalvageParams>>({
  id: 'salvage', version: 'salvage-1',
  summary: 'Sorted scrap, an irregular refuse heap, or a tall discarded object.',
  params: [
    { name: 'piece', summary: 'Kind of salvage.', kind: 'enum', values: ['bank', 'heap', 'large-heap', 'tall'] },
    { name: 'variant', summary: 'Material and silhouette variation.', kind: 'int', min: 0, max: 2 },
    { name: 'turned', summary: 'Turn the piece a quarter turn.', kind: 'boolean' },
  ],
  examples: [
    { piece: 'bank', variant: 0, turned: false },
    { piece: 'heap', variant: 1, turned: true },
    { piece: 'large-heap', variant: 2, turned: false },
    { piece: 'tall', variant: 0, turned: true },
  ],
  rotate: p => ({ ...p, turned: !p.turned }),
  build({ piece, variant, turned }, cellSize) {
    const span = piece === 'large-heap' ? 2 : 1;
    const size = span * cellSize;
    const transform = (x: number, y: number) => turned ? { x: (1 - y) * size, y: x * size } : { x: x * size, y: y * size };
    const poly = (points: number[][]) => polygon(0, 0, points.map(([x, y]) => transform(x!, y!)));
    const materials = ['oxidizedMetal', 'metal', 'weatheredBrick'] as const;
    const appearance = {
      material: piece === 'tall' ? 'dirtyCream' : materials[variant]!,
      wear: 'weathered',
      salvage: { piece, variant, turned },
    } as const;
    const outline = piece === 'bank'
      ? [[0, .2], [1, .2], [1, .8], [0, .8]]
      : piece === 'tall'
        ? [[.18, .16], [.82, .16], [.82, .84], [.18, .84]]
        : variant === 0
          ? [[0, .36], [.3, 0], [.64, 0], [1, .28], [1, .57], [.7, 1], [.42, 1], [0, .78]]
          : variant === 1
            ? [[0, .44], [.12, .12], [.46, 0], [.88, .13], [1, .53], [.86, .92], [.5, 1], [0, .65]]
            : [[0, .24], [.38, 0], [.72, 0], [1, .4], [1, .72], [.54, 1], [.23, .94], [0, .54]];
    const kind = piece === 'tall' ? 'container' as const : 'low-rubble' as const;
    const parts = [{ part: 'obstacle' as const, kind, shape: poly(outline), appearance }];
    return { elements: [{ x: 0, y: 0, template: { w: size, h: size, parts } }],
      demand: { body: { w: span, h: span }, clear: [] }, details: undefined };
  },
});

/** Fit the registered piece to a free pose. The template bounds and the
 * drawer's frame both follow the actual rotated collision polygon. */
export function salvageAt(label: string, piece: SalvageParams['piece'], variant: number,
  centre: { x: number; y: number }, angle: number, size: number): RegionElement {
  const built = expectPlaced(SALVAGE.build({ piece, variant, turned: false }, size));
  const part = built.elements[0]!.template.parts[0]!;
  if (part.part !== 'obstacle' || part.shape.kind !== 'polygon') throw new Error('Expected polygonal salvage');
  const c = cos(angle), s = sin(angle);
  const points = part.shape.points.map(({ x, y }) => ({ x: x * c - y * s, y: x * s + y * c }));
  const box = bounds(polygon(0, 0, points));
  const shape = polygon(0, 0, points.map(p => ({ x: p.x - box.x, y: p.y - box.y })));
  const appearance = { ...part.appearance, salvage: { piece, variant, turned: false, angle } };
  return {
    label, x: centre.x - box.w / 2, y: centre.y - box.h / 2,
    template: { w: box.w, h: box.h, parts: [{ ...part, shape, appearance }] },
  };
}
