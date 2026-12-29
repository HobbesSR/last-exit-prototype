/** Authored chain libraries, resolved from macro's bundled content modules (51.2). */
import diamond12x6 from '../../content/diamond-12x6.json' with { type: 'json' };
import diamond24x12 from '../../content/diamond-24x12.json' with { type: 'json' };
import diamond36x18 from '../../content/diamond-36x18.json' with { type: 'json' };
import commonPrimitives from '../../content/common-primitives@10.json' with { type: 'json' };
import commonSetPieces from '../../content/common-set-pieces@10.json' with { type: 'json' };
import districtSetPieces from '../../content/district-set-pieces@9.json' with { type: 'json' };
import { withArenaEdge } from './arena-edge.ts';
import { checkpointEndsLibrary } from './checkpoint-ends.ts';
import { withIrregularDistricts } from './irregular-districts.ts';
import { resolveLibrary } from './library.ts';
import type { ChainLibrary } from './library.ts';
import { DEFAULT_CHAIN_PARAMS } from './placement.ts';
import type { ChainParams } from './types.ts';

const MODULES = {
  'common-primitives@10': commonPrimitives, 'common-set-pieces@10': commonSetPieces,
  'district-set-pieces@9': districtSetPieces,
};

/** The authored libraries as their modules resolve, before the bundled variants below apply. */
export const AUTHORED_CHAIN_LIBRARIES: readonly ChainLibrary[] = Object.freeze(
  [diamond12x6, diamond24x12, diamond36x18].map((top) => resolveLibrary(top, MODULES)));

/**
 * The bundled libraries, one per zone size the diamond is authored for (55), default first. Their
 * checkpoint lanes guarantee crossings at their ends only (#1664, adopted in #1656), and their
 * districts and landings are compiled from the irregular plans (52.2, #2211).
 */
export const CHAIN_LIBRARIES: readonly ChainLibrary[] = Object.freeze(AUTHORED_CHAIN_LIBRARIES.map(library => withIrregularDistricts(checkpointEndsLibrary(library))));

/** Each bundled library with the curved edge's class and tile, for params that round the arena (55, #2225). */
const ROUNDED: ReadonlyMap<ChainLibrary, ChainLibrary> = new Map(CHAIN_LIBRARIES.map(library => [library, withArenaEdge(library)]));

/** The bundled library for the default zone size, which live matches use. */
export const CHAIN_LIBRARY: ChainLibrary = CHAIN_LIBRARIES[0]!;

/**
 * The L-shaped car park has a three-by-three block of field tiles in the crook of its wings.
 * Give the outer four to a breaker's yard and leave a full tile of open street along both
 * frontages. Copy the field's permissive edges so the same neighbours can still fit.
 */
export function withImpoundYard(library: ChainLibrary): ChainLibrary {
  const hall = library.setPieces.find(piece => piece.id === 'pillar-hall-winged');
  const field = library.tiles.find(tile => tile.id === 'field');
  const fields = library.tileSets.find(set => set.id === 'fields');
  const { open, junkyard: yard } = library.cellClasses;
  if (!hall || field?.defaultCellClass !== 'open' || field.cells ||
      fields?.members.length !== 1 || fields.members[0] !== field.id) return library;
  if (open?.regionType !== 'open' || open.coreElements || open.params?.regionYards !== 'on' ||
      yard?.regionType !== 'junkyard' || yard.coreElements || yard.params?.regionYards !== 'on') return library;
  // A draft may have repurposed these slots or already define a tile under this name.
  const id = 'hall-impound';
  if (library.cellClasses[id] || library.tiles.some(tile => tile.id === id) || library.tileSets.some(set => set.id === id)) return library;
  const corner = hall.tiles.filter(slot => slot.tileSetId === 'fields' &&
    (slot.dx === 4 || slot.dx === 5) && (slot.dy === 3 || slot.dy === 4));
  if (corner.length !== 4) return library;
  const slots = hall.tiles.map(slot => corner.includes(slot) ? { ...slot, tileSetId: id } : slot);
  return {
    ...library,
    // This lot owns its own layout even where it abuts a large salvage district.
    cellClasses: { ...library.cellClasses, [id]: yard },
    tiles: [...library.tiles, { ...field, id, defaultCellClass: id, fillable: false }],
    tileSets: [...library.tileSets, { id, members: [id] }],
    setPieces: library.setPieces.map(piece => piece === hall ? { ...piece, tiles: slots } : piece),
  };
}

/**
 * The bundled library authored for a zone size. Game mode accepts only authored sizes;
 * playground mode accepts any, and takes the default library where none is authored (51).
 */
export function bundledLibrary(params: Pick<ChainParams, 'zoneWidth' | 'zoneHeight' | 'mode' | 'arenaEdge'> = DEFAULT_CHAIN_PARAMS): ChainLibrary {
  const authored = CHAIN_LIBRARIES.find((library) => library.zoneWidth === params.zoneWidth && library.zoneHeight === params.zoneHeight);
  const edged = (library: ChainLibrary) => (params.arenaEdge ?? 'stepped') === 'stepped' ? library : ROUNDED.get(library)!;
  if (authored) return edged(authored);
  if ((params.mode ?? 'game') === 'playground') return edged(CHAIN_LIBRARY);
  const sizes = CHAIN_LIBRARIES.map((library) => `${library.zoneWidth} x ${library.zoneHeight}`).join(', ');
  throw new Error(`no bundled library is authored for ${params.zoneWidth} x ${params.zoneHeight} tile zones; game mode takes ${sizes}`);
}
