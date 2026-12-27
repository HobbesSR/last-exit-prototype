/** The game's entry point for the generation chain (51): macro placement through micro construction. */
import { validateLibrary as validateChainLibrary } from './macro/src/chain/library.ts';
import type { ChainLibrary, LibraryValidation } from './macro/src/chain/library.ts';
import { generateChainMap } from './macro/src/chain/map.ts';
import { placement, setPieceSeamProblems } from './macro/src/chain/placement.ts';
import type { ChainMap } from './macro/src/chain/types.ts';
import type { RegionElement } from './micro/types.ts';
import { DEFAULT_CELL_SIZE, GAME_ENGINES, GAME_REGION_TYPES } from './engines.ts';
import { isCellSize } from './kernel/scale.ts';
import { EXTRA_CHARGERS_PARAMETER } from './kernel/contract.ts';
import { CHAIN_LIBRARY, bundledLibrary } from './macro/src/chain/bundled-library.ts';
import { withIrregularDistricts as districtPlans } from './macro/src/chain/irregular-districts.ts';
import { chainParams } from './macro/src/chain/params.ts';
export { CHAIN_LIBRARIES, CHAIN_LIBRARY, bundledLibrary } from './macro/src/chain/bundled-library.ts';
export { chainParams, paramValue, withoutOffParams } from './macro/src/chain/params.ts';

export type GameChainMap = ChainMap<RegionElement>;

/**
 * The library checks, then its set pieces' own seams under matched passability (17.2.2): a rule or tile change can leave a set piece that was valid when saved unplaceable.
 */
export function validateLibrary(library: unknown): LibraryValidation {
  const checked = validateChainLibrary(library, GAME_REGION_TYPES);
  if (!checked.valid) return checked;
  const seams = setPieceSeamProblems(library as ChainLibrary);
  return seams.length ? { valid: false, errors: seams } : checked;
}

export function checkedLibrary(library: unknown = CHAIN_LIBRARY): ChainLibrary {
  const checked = validateLibrary(library);
  if (!checked.valid) throw new Error(`invalid library: ${checked.errors.join('; ')}`);
  return library as ChainLibrary;
}

export function seedText(seed: unknown): string {
  if (typeof seed !== 'string' && typeof seed !== 'number') throw new Error('seed must be a string or number');
  return String(seed);
}

/**
 * A map from the generation chain, placed by macro and built with the game's
 * region strategies. Uses the bundled library for its zone size unless supplied another.
 */
export function generate(seed: unknown, params: object = {}, library?: unknown, cellSize = DEFAULT_CELL_SIZE): GameChainMap {
  if (!isCellSize(cellSize)) throw new Error('cell size must be a positive whole number of world units');
  const resolved = chainParams(params);
  return generateChainMap(seedText(seed), resolved, checkedLibrary(library ?? bundledLibrary(resolved)), cellSize, GAME_ENGINES);
}

/** The library with `params` handed to every region's builder, under whatever a class states itself. */
export function withRegionParams(library: ChainLibrary, params: Record<string, string>): ChainLibrary {
  const cellClasses = Object.fromEntries(Object.entries(library.cellClasses)
    .map(([name, cls]) => [name, { ...cls, params: { ...params, ...cls.params } }]));
  return { ...library, cellClasses };
}

/** Flag the stepped outline for builders that fit a court or keep
 * approaches to loot clear on the new ground. */
export function withIrregularDistricts(library: ChainLibrary): ChainLibrary {
  const planned = districtPlans(library);
  // A single-region preview has no set pieces, but its builder still needs the flag.
  return ['rubble', 'cover', 'plant', 'ruins', 'hut', 'compound', 'block']
    .reduce((given, type) => withTypeParam(given, type, { districtLayout: 'irregular' }), planned);
}

/**
 * The library with each `plant` class building the works layout, with one extra charger (#1834, experimental).
 * Only the plant's classes ask for the charger, so one sited in any other region is still reported.
 */
export function withPlantWorks(library: ChainLibrary): ChainLibrary {
  const cellClasses = Object.fromEntries(Object.entries(library.cellClasses).map(([name, cls]) => [name,
    cls.regionType === 'plant' ? { ...cls, params: { plantLayout: 'works', [EXTRA_CHARGERS_PARAMETER]: 1, ...cls.params } } : cls]));
  return { ...library, cellClasses };
}

/**
 * The library with each depot and plant, and each block's depot lots, spreading laydown stock over the ground their own
 * layouts leave (experimental, 54.2 `laydown`).
 */
export function withLaydown(library: ChainLibrary): ChainLibrary {
  const cellClasses = Object.fromEntries(Object.entries(library.cellClasses).map(([name, cls]) => [name,
    ['depot', 'plant', 'block'].includes(cls.regionType) ? { ...cls, params: { spareGround: 'laydown', ...cls.params } } : cls]));
  return { ...library, cellClasses };
}

/** The library with each depot, and each block's depot lots, laid out as a fenced compound (experimental, #1833, 54.2). */
export function withDepotCompound(library: ChainLibrary): ChainLibrary {
  const cellClasses = Object.fromEntries(Object.entries(library.cellClasses).map(([name, cls]) => [name,
    ['depot', 'block'].includes(cls.regionType) ? { ...cls, params: { depotLayout: 'compound', ...cls.params } } : cls]));
  return { ...library, cellClasses };
}

/** The library with each compound laid out as a complex of large buildings (experimental, #1835, 54.2). A block's compound lots keep the ring. */
export function withCompoundComplex(library: ChainLibrary): ChainLibrary {
  return withTypeParam(library, 'compound', { compoundLayout: 'complex' });
}

/** The library with each ruins region, and each block's ruin lots, built as demolished buildings (experimental, #1830, 54.1). */
export function withDemolishedRuins(library: ChainLibrary): ChainLibrary {
  return withTypeParam(withTypeParam(library, 'ruins', { ruinsLayout: 'demolished' }), 'block', { ruinsLayout: 'demolished' });
}

/** The library with each block region built as square city blocks (experimental, #1835, 54.3). */
export function withCityBlocks(library: ChainLibrary): ChainLibrary {
  return withTypeParam(library, 'block', { blockLayout: 'city' });
}

/** The library with the low piles of each rubble and ruins region, and of each block's ruin lots, skinned (experimental, #1829, 54.1). */
export function withRubbleSkins(library: ChainLibrary, rubbleSkins: string): ChainLibrary {
  return ['rubble', 'ruins', 'block'].reduce((given, type) => withTypeParam(given, type, { rubbleSkins }), library);
}

/** The library with each hall laid out as a covered car park with its own doors (experimental, #1831, 54.1). */
export function withCarPark(library: ChainLibrary): ChainLibrary {
  return withHallDoors(withTypeParam(library, 'hall', { hallLayout: 'car-park' }));
}

/**
 * Each hall set piece's ways in for the car park, as tile column, row and side: one on each side of the map, on a leg
 * the winding drive can take. The pillared halls open on eight to ten, most of which no lane could meet.
 */
const HALL_DOORS: Readonly<Record<string, readonly string[]>> = {
  'pillar-hall': ['0,0,W', '3,0,N', '5,4,E', '2,4,S'],
  'pillar-hall-winged': ['5,0,E', '2,0,N', '0,4,W', '1,4,S'],
};
/** The passable half of an open tile side, which every bundled tile shares (52.2). */
const DOOR_CELLS = [3, 4, 5];

/** The library with its hall set pieces opening only at `HALL_DOORS`; every other outer side hints a wall. */
function withHallDoors(library: ChainLibrary): ChainLibrary {
  const tiles = [...library.tiles], tileSets = [...library.tileSets];
  const setPieces = library.setPieces.map(piece => {
    const doors = HALL_DOORS[piece.id];
    if (!doors) return piece;
    const hallAt = new Map(piece.tiles.flatMap(slot => {
      const members = library.tileSets.find(set => set.id === slot.tileSetId)?.members ?? [];
      const design = members.length === 1 ? library.tiles.find(tile => tile.id === members[0]) : undefined;
      return design && library.cellClasses[design.defaultCellClass]?.regionType === 'hall' ? [[`${slot.dx},${slot.dy}`, design] as const] : [];
    }));
    return { ...piece, tiles: piece.tiles.map(slot => {
      const design = hallAt.get(`${slot.dx},${slot.dy}`);
      if (!design) return slot;
      const segments = { ...design.segments };
      for (const [side, dx, dy, key] of [['N', 0, -1, 'h:0,'], ['S', 0, 1, 'h:6,'], ['W', -1, 0, 'v:0,'], ['E', 1, 0, 'v:6,']] as const) {
        if (hallAt.has(`${slot.dx + dx},${slot.dy + dy}`)) continue;
        const door = doors.includes(`${slot.dx},${slot.dy},${side}`);
        for (let i = 0; i < 6; i++) segments[`${key}${i}`] = { passability: door && DOOR_CELLS.includes(i) ? 'passable' : 'not-passable-hint' };
      }
      const id = `${piece.id}-park-${slot.dx}-${slot.dy}`;
      tiles.push({ ...design, id, segments, fillable: false });
      tileSets.push({ id: `${id}-tiles`, members: [id] });
      return { ...slot, tileSetId: `${id}-tiles` };
    }) };
  });
  return { ...library, tiles, tileSets, setPieces };
}

/** The library with each junkyard's vehicles at full size (experimental, #1831, 11.2.5). */
export function withFullVehicles(library: ChainLibrary): ChainLibrary {
  return withTypeParam(library, 'junkyard', { vehicles: 'full' });
}

function withTypeParam(library: ChainLibrary, type: string, params: Record<string, string>): ChainLibrary {
  return { ...library, cellClasses: Object.fromEntries(Object.entries(library.cellClasses).map(([name, cls]) => [name,
    cls.regionType === type ? { ...cls, params: { ...params, ...cls.params } } : cls])) };
}

/**
 * Macro's layer of `generate` alone (#821): the same Layout, with no region built. Its views
 * through the briefs are those `generate` gives for the same arguments; it has no built map or
 * report. A test of macro, or of what macro hands a builder, reads it without paying for the builds.
 */
export function generateMacro(seed: unknown, params: object = {}, library?: unknown, cellSize = DEFAULT_CELL_SIZE): GameChainMap {
  if (!isCellSize(cellSize)) throw new Error('cell size must be a positive whole number of world units');
  const resolved = chainParams(params), checked = checkedLibrary(library ?? bundledLibrary(resolved));
  return { layout: placement(seedText(seed), resolved, checked), library: checked, cellSize, build: GAME_ENGINES.version, results: [] };
}
