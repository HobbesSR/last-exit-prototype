/** The light macro chooses (29.4.2 "Macro light"): what the library states for a set piece, a tile or the whole map, as world areas. */
import { CHAIN_TILE_SIZE, type ChainLight } from './macro/src/chain/library.ts';
import type { ChainMap } from './macro/src/chain/types.ts';
import type { ColourName } from '../shared/appearance-names.ts';
import type { LightingAppearance, LightingFieldAppearance, Vec2 } from '../shared/types.ts';

/** How far a macro light fades past its slots where it doesn't say, in cells: half a tile. */
const EDGE_CELLS = CHAIN_TILE_SIZE / 2;

/** The areas and the ambient light `chain`'s library asks for. Empty where it asks for none, as the bundled ones do. */
export function macroLighting({ layout, library, cellSize }: Pick<ChainMap, 'layout' | 'library' | 'cellSize'>, origin: Vec2): LightingAppearance {
  const tiles = new Map(library.tiles.map(t => [t.id, t.light])), pieces = new Map(library.setPieces.map(p => [p.id, p.light]));
  const side = CHAIN_TILE_SIZE * cellSize, fields: LightingFieldAppearance[] = [], taken = new Set<string>();
  // A box per slot. Boxes whose ids share the part before `#` are one area.
  const area = (id: string, slots: readonly { col: number; row: number }[], { tint, intensity, brightness, edge = EDGE_CELLS }: ChainLight) => slots.forEach(({ col, row }, i) =>
    fields.push({ id: `macro-light:${id}#${i}`, bounds: { x: origin.x + col * side, y: origin.y + row * side, w: side, h: side },
      tint: tint as ColourName, intensity, ...(brightness === undefined ? {} : { brightness }), falloff: edge * cellSize }));
  for (const { id, setPiece, slots } of layout.setPieces) {
    const light = pieces.get(setPiece);
    if (!light) continue;
    area(id, slots, light);
    for (const { col, row } of slots) taken.add(`${col},${row}`);
  }
  // A lit set piece lights its slots as a whole, over what their tiles say. Tiles of one design are one area, so they join without a seam.
  const byDesign = new Map<string, typeof layout.slots>();
  for (const slot of layout.slots) if (tiles.get(slot.design) && !taken.has(`${slot.col},${slot.row}`)) byDesign.set(slot.design, [...(byDesign.get(slot.design) ?? []), slot]);
  for (const [design, slots] of byDesign) area(`tile-${design}`, slots, tiles.get(design)!);
  const ambient = library.ambientLight;
  return { ...(fields.length ? { fields } : {}), ...(ambient ? { ambient: { tint: ambient.tint as ColourName, intensity: ambient.intensity } } : {}) };
}

/** Add the macro's light to a stamped map's. */
export function addMacroLight(map: { appearance?: { lighting?: LightingAppearance | undefined } | undefined }, chosen: LightingAppearance): void {
  if (!chosen.fields && !chosen.ambient) return;
  const lighting = ((map.appearance ??= {}).lighting ??= {});
  if (chosen.fields) lighting.fields = [...(lighting.fields ?? []), ...chosen.fields];
  if (chosen.ambient) lighting.ambient = chosen.ambient;
}
