import { cos, sin } from '../../shared/math.ts';
import { bounds, circle, outline, polygon, transform, type Shape } from '../../shared/shape.ts';
import type { Placed } from './placeables/placeable.ts';
import type { RegionElement } from './types.ts';

/**
 * A placeable's one element at a free pose: the middle of its template at `centre` (world units), turned by `angle`.
 * Boxes turn into polygons and circles stay circles, and the template is refitted around them. Only plain obstacles
 * take one: a part with a named side, a roof or a standing spot means nothing at a free angle, so it is refused.
 */
export function posed(built: Placed<unknown>, label: string, centre: { x: number; y: number }, angle: number): RegionElement {
  const [element, ...others] = built.elements;
  if (!element || others.length) throw new Error(`${label}: only a one-element placeable takes a free pose.`);
  const c = cos(angle), s = sin(angle), midX = element.template.w / 2, midY = element.template.h / 2;
  const parts = element.template.parts.map(part => {
    if (part.part !== 'obstacle' || part.interaction) throw new Error(`${label}: only plain obstacles take a free pose.`);
    const { shape } = part;
    const turned: Shape = shape.kind === 'circle'
      ? circle(centre.x + (shape.x - midX) * c - (shape.y - midY) * s, centre.y + (shape.x - midX) * s + (shape.y - midY) * c, shape.r)
      : transform(polygon(0, 0, outline(shape).map(p => ({ x: p.x - midX, y: p.y - midY }))), centre.x, centre.y, angle);
    return { ...part, shape: turned };
  });
  const boxes = parts.map(part => bounds(part.shape));
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y));
  return { label, x, y, template: {
    w: Math.max(...boxes.map(b => b.x + b.w)) - x, h: Math.max(...boxes.map(b => b.y + b.h)) - y,
    parts: parts.map(part => ({ ...part, shape: transform(part.shape, -x, -y) })),
  } };
}
