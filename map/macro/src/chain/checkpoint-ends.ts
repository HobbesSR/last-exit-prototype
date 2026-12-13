import { CHAIN_TILE_SIZE } from './library.ts';
import type { ChainLibrary, ChainTileDesign, ChainTileSet } from './library.ts';

const LANE_ID = 'checkpoint-lane';
const HINT = 'not-passable-hint';

/**
 * Checkpoint lanes guarantee crossings at their ends only (#1664, adopted in #1656): every outer
 * north and south segment of a `checkpoint-lane` set piece becomes `not-passable-hint`, through
 * end-only variants of its tile designs that never fill elsewhere. The bundled libraries apply it
 * as they resolve (`bundled-library.ts`); the fill catalogue and other set pieces are untouched.
 */
export function checkpointEndsLibrary(library: ChainLibrary): ChainLibrary {
  const lane = library.setPieces.find(piece => piece.id === LANE_ID);
  if (!lane) return library;

  const north = Math.min(...lane.tiles.map(slot => slot.dy));
  const south = Math.max(...lane.tiles.map(slot => slot.dy));
  const tiles = new Map(library.tiles.map(tile => [tile.id, tile]));
  const tileSets = new Map(library.tileSets.map(set => [set.id, set]));
  const variants = new Map<string, ChainTileDesign>();
  const variantSets = new Map<string, ChainTileSet>();

  const slots = lane.tiles.map(slot => {
    const set = tileSets.get(slot.tileSetId)!;
    const members = set.members.map(id => tiles.get(id)!);
    if ((slot.orientation ?? 0) !== 0
      || members.some(tile => !tile.orientations.includes(0) || (slot.orientation === undefined && tile.orientations.length !== 1))) {
      throw new Error(`${LANE_ID} end-only experiment requires unrotated tile designs`);
    }
    const perimeterRows = [0, CHAIN_TILE_SIZE].filter(row => row === 0 ? slot.dy === north : slot.dy === south);
    if (!perimeterRows.length) return slot;
    const keys = perimeterRows.flatMap(row => Array.from({ length: CHAIN_TILE_SIZE }, (_, col) => `h:${row},${col}`));
    const variantMembers = members.map(tile => {
      if (keys.every(key => tile.segments?.[key]?.passability === HINT)) return tile.id;
      const id = `${tile.id}-checkpoint-ends-${perimeterRows.join('-')}`;
      if (!variants.has(id)) {
        const segments = { ...tile.segments };
        for (const key of keys) segments[key] = { ...segments[key], passability: HINT };
        variants.set(id, { ...tile, id, segments, orientations: [0], fillable: false });
      }
      return id;
    });
    if (variantMembers.every((id, i) => id === set.members[i])) return slot;
    const id = `${set.id}-checkpoint-ends-${perimeterRows.join('-')}`;
    variantSets.set(id, { id, members: variantMembers });
    return { ...slot, tileSetId: id };
  });

  if (!variantSets.size) return library;
  return {
    ...library,
    tiles: [...library.tiles, ...variants.values()],
    tileSets: [...library.tileSets, ...variantSets.values()],
    setPieces: library.setPieces.map(piece => piece === lane ? { ...lane, tiles: slots } : piece),
  };
}
