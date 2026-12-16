import type { ChainLibrary } from './macro/src/chain/library.ts';

/** Opt-in region pilots over the supplied library, preserving its authored seams and envelopes. */
export function regionPilotLibrary(library: ChainLibrary, options: { coverPriority?: boolean } = {}): ChainLibrary {
  const pilot = structuredClone(library);
  const rename = (id: string): string => id.replaceAll('market', 'shipyard');
  if (pilot.cellClasses.market) {
    pilot.cellClasses.shipyard = { ...pilot.cellClasses.market, regionType: 'shipyard' };
    delete pilot.cellClasses.market;
  }
  for (const tile of pilot.tiles) {
    tile.id = rename(tile.id);
    tile.defaultCellClass = rename(tile.defaultCellClass);
    if (tile.legend) {
      for (const mark of Object.keys(tile.legend)) tile.legend[mark] = rename(tile.legend[mark]!);
    }
    for (const segment of Object.values(tile.segments ?? {})) {
      if (segment.adjacency) segment.adjacency = rename(segment.adjacency);
    }
  }
  for (const set of pilot.tileSets) {
    set.id = rename(set.id);
    set.members = set.members.map(rename);
  }
  for (const piece of pilot.setPieces) {
    piece.id = rename(piece.id);
    if (piece.primaryRegionClass) piece.primaryRegionClass = rename(piece.primaryRegionClass);
    for (const slot of piece.tiles) slot.tileSetId = rename(slot.tileSetId);
  }
  for (const pieceClass of pilot.setPieceClasses) {
    pieceClass.id = rename(pieceClass.id);
    pieceClass.setPieces = pieceClass.setPieces.map(rename);
  }
  for (const regionClass of ['open', 'cover']) {
    const definition = pilot.cellClasses[regionClass];
    if (definition) definition.params = { ...definition.params, connectorPilot: true };
  }
  const depot = pilot.cellClasses.depot;
  if (depot) depot.params = { ...depot.params, freightDoors: true };
  if (options.coverPriority === true) {
    for (const tile of pilot.tiles) {
      if (tile.id === 'cover-ground' || tile.id.startsWith('cover-ground-open-')) tile.weight = 1;
    }
  }
  return pilot;
}
