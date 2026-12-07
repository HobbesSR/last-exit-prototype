import type { RegionElement } from "../../micro/types.ts";
import { PARTS, elementPartOutlines, type Part } from "../drawing.ts";

export { PARTS, PART_FILL, type Part } from "../drawing.ts";

export const partPaths = (): Record<Part, Path2D> => Object.fromEntries(PARTS.map((part) => [part, new Path2D()])) as Record<Part, Path2D>;

/** An element's part outlines (`elementPartOutlines`) added to `paths` in cell units, with `add` called once for each collider, gate or roof. */
export function addElementParts(element: RegionElement, cellSize: number, paths: Record<Part, Path2D>, add: (part: Part) => void): void {
  elementPartOutlines(element, cellSize, (part, rings) => {
    for (const ring of rings) {
      ring.forEach((p, j) => (j ? paths[part].lineTo(p.x, p.y) : paths[part].moveTo(p.x, p.y)));
      paths[part].closePath();
    }
    add(part);
  });
}
