import { readLibraryState, classColor, setPieceSlots, blueprintOrientation } from "./library-preview.ts";
import { orientDesign } from "../macro/src/chain/declared-grid.ts";
import type { ChainTileDesign } from "../macro/src/chain/library.ts";
import { FEATURES, rgb } from "./drawing.ts";
import type { Picture, PictureShape } from "./picture.ts";

/** An authored blueprint, using the tab's first set member and slot orientation. */
export function libraryPicture(raw: unknown): Picture {
  const state = readLibraryState(raw);
  const { library, section, selectedId } = state;
  const id = selectedId || (section === "setPieces" ? library.setPieces[0]?.id : library.tiles[0]?.id);
  if (!id) throw new Error("a library picture needs an entry");
  let slots: Array<{ dx: number; dy: number; tile: ChainTileDesign; orientation: number }>;
  if (section === "tiles") {
    const tile = library.tiles.find(t => t.id === id);
    if (!tile) throw new Error(`unknown tile ${id}`);
    slots = [{ dx: 0, dy: 0, tile, orientation: 0 }];
  } else if (section === "setPieces") {
    slots = setPieceSlots(library, id).flatMap(slot => {
      const tile = library.tiles.find(t => t.id === slot.memberId);
      return tile ? [{ dx: slot.dx, dy: slot.dy, tile, orientation: slot.orientation ?? 0 }] : [];
    });
  } else throw new Error("library pictures support tiles and setPieces");
  if (!slots.length) throw new Error("the blueprint has no resolved tiles to draw");
  if (slots.length > 10_000) throw new Error("library blueprint has too many slots to picture");
  const minX = Math.min(...slots.map(s => s.dx)) * 6;
  const minY = Math.min(...slots.map(s => s.dy)) * 6;
  const spanX = (Math.max(...slots.map(s => s.dx)) + 1) * 6 - minX;
  const spanY = (Math.max(...slots.map(s => s.dy)) + 1) * 6 - minY;
  if (!Number.isSafeInteger(spanX * spanY) || spanX * spanY > 100_000) throw new Error("library blueprint is too large to picture");
  const scale = Math.max(1, Math.min(24, Math.floor(1500 / Math.max(spanX, spanY))));
  const pad = 4;
  const shapes: PictureShape[] = [];
  const legend = new Map<string, string>();
  const rectangle = (x: number, y: number, w: number, h: number, color: string) => {
    const fill = rgb(color);
    shapes.push({ fill, alpha: 1, rings: [[x, y, x + w, y, x + w, y + h, x, y + h]] });
  };
  for (const slot of slots) {
    const design = orientDesign(slot.tile, blueprintOrientation(slot.orientation));
    const x0 = pad + (slot.dx * 6 - minX) * scale;
    const y0 = pad + (slot.dy * 6 - minY) * scale;
    design.cells.forEach((cell, i) => {
      const color = classColor(cell);
      legend.set(cell, color);
      rectangle(x0 + (i % 6) * scale, y0 + Math.floor(i / 6) * scale, scale - .5, scale - .5, color);
    });
    for (const [key, prescription] of design.segments) {
      const [axis, coordinates] = key.split(":");
      const [x, y] = coordinates!.split(",").map(Number);
      if (prescription.adjacency) {
        const color = classColor(prescription.adjacency);
        legend.set(prescription.adjacency, color);
        rectangle(x0 + (x! + (axis === "h" ? .5 : 0)) * scale - 2, y0 + (y! + (axis === "v" ? .5 : 0)) * scale - 2, 4, 4, color);
      }
      if (!prescription.passability) continue;
      const mark = prescription.passability === "not-passable-hint" ? FEATURES.blocked : prescription.passability === "passable" ? FEATURES.passable : FEATURES.unset;
      legend.set(mark.label, mark.color);
      rectangle(x0 + x! * scale - (axis === "v" ? 1 : 0), y0 + y! * scale - (axis === "h" ? 1 : 0), axis === "v" ? 2 : scale, axis === "h" ? 2 : scale, mark.color);
    }
  }
  return { width: spanX * scale + pad * 2, height: spanY * scale + pad * 2, scale, origin: { x: minX, y: minY }, shapes,
    legend: [...legend].map(([label, colour]) => ({ label, colour })),
    summary: { regions: 0, elements: slots.length, coreElements: {}, loot: {} } };
}
