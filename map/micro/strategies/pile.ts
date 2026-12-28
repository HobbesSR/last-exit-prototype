import { polygon } from '../../../shared/shape.ts';
import type { Box, RubbleMix } from '../../../shared/types.ts';
import type { RegionElement, RegionRandom } from '../types.ts';

// Opposite corners take the deeper cuts. The cuts sum to less than
// each edge, keeping one convex hull for movement and drawing.
export function pileHull(random: RegionRandom, w: number, h: number) {
  const deep = () => random.int(3, 5) / 8;
  const shallow = () => random.int(1, 2) / 8;
  const [a, b] = random.next() < 0.5 ? [deep, shallow] : [shallow, deep];
  const point = (u: number, v: number) => ({ x: u * w, y: v * h });
  return polygon(0, 0, [point(a(), 0), point(1 - b(), 0), point(1, b()), point(1, 1 - a()),
    point(1 - a(), 1), point(b(), 1), point(0, 1 - b()), point(0, a())]);
}

export function lowPile(label: string, { x, y, w, h }: Box, shape: ReturnType<typeof pileHull>): RegionElement {
  return { label, x, y, template: { w, h, parts: [{ part: 'obstacle', shape, kind: 'low-rubble' }] } };
}

/**
 * The elements with each plain low pile marked for a skin (#1829). It marks what is already placed, so it moves no
 * shape, site or draw. `rubble` is the mix this builder's piles take.
 */
export function skinPiles(elements: readonly RegionElement[], rubble: RubbleMix): RegionElement[] {
  return elements.map(element => {
    if (!element.template.parts.some(p => p.part === 'obstacle' && p.kind === 'low-rubble' && !p.appearance?.salvage)) return element;
    const parts = element.template.parts.map(p => p.part === 'obstacle' && p.kind === 'low-rubble' && !p.appearance?.salvage ? { ...p, appearance: { ...p.appearance, rubble } } : p);
    return { ...element, template: { ...element.template, parts } };
  });
}
