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
