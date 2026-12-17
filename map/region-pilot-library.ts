import type { ChainLibrary } from './macro/src/chain/library.ts';

/** Opt-in region pilots over the supplied library, preserving its authored seams and envelopes. */
export function regionPilotLibrary(library: ChainLibrary, options: { coverPriority?: boolean; keepPark?: boolean; omitPark?: boolean } = {}): ChainLibrary {
  const pilot = structuredClone(library);
  const salvage = !options.keepPark && !options.omitPark;
  const rename = (id: string): string => id.replace(/(^|-)(market|park)(?=-|$)/g, (token, prefix, name) => {
    if (name === 'market') return prefix + 'shipyard';
    return salvage ? prefix + 'junkyard' : token;
  });
  if (options.omitPark) removePark(pilot);
  if (salvage && pilot.cellClasses.park) {
    pilot.cellClasses.junkyard = { ...pilot.cellClasses.park, regionType: 'junkyard' };
    delete pilot.cellClasses.park;
  }
  for (const regionClass of ['hut', 'block']) {
    const definition = pilot.cellClasses[regionClass];
    if (definition) definition.params = { ...definition.params, hutPilot: true };
  }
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
  if (salvage) addJunkyardPieces(pilot);
  for (const regionClass of ['open', 'cover']) {
    const definition = pilot.cellClasses[regionClass];
    if (definition) definition.params = { ...definition.params, connectorPilot: true };
  }
  const rubble = pilot.cellClasses.rubble;
  if (rubble) rubble.params = { ...rubble.params, rubbleHints: true };
  const depot = pilot.cellClasses.depot;
  if (depot) depot.params = { ...depot.params, freightDoors: true };
  if (options.coverPriority === true) {
    for (const tile of pilot.tiles) {
      if (tile.id === 'cover-ground' || tile.id.startsWith('cover-ground-open-')) tile.weight = 1;
    }
  }
  return pilot;
}

// Drop the whole authored piece even if a mixed slot could still draw a non-park tile.
function removePark(pilot: ChainLibrary): void {
  const parkTiles = new Set(pilot.tiles.filter(tile =>
    tile.defaultCellClass === 'park' || Object.values(tile.legend ?? {}).includes('park')
  ).map(tile => tile.id));
  const parkSets = new Set(pilot.tileSets.filter(set =>
    set.members.some(id => parkTiles.has(id))
  ).map(set => set.id));
  const removedPieces = new Set(pilot.setPieces.filter(piece =>
    piece.tiles.some(slot => parkSets.has(slot.tileSetId))
  ).map(piece => piece.id));
  pilot.tiles = pilot.tiles.filter(tile => !parkTiles.has(tile.id));
  for (const set of pilot.tileSets) set.members = set.members.filter(id => !parkTiles.has(id));
  pilot.tileSets = pilot.tileSets.filter(set => set.members.length > 0);
  pilot.setPieces = pilot.setPieces.filter(piece => !removedPieces.has(piece.id));
  for (const pieceClass of pilot.setPieceClasses) {
    pieceClass.setPieces = pieceClass.setPieces.filter(id => !removedPieces.has(id));
  }
  pilot.setPieceClasses = pilot.setPieceClasses.filter(pieceClass => pieceClass.setPieces.length > 0);
}

// Reuse the authored inward-facing seams. Every arm is at least two tiles wide,
// so each slot has a corresponding authored corner, edge, or interior set.
function addJunkyardPieces(pilot: ChainLibrary): void {
  const shapes = [
    { id: 'junkyard-elbow', rows: ['###...', '###...', '###...', '######', '######', '######'] },
    { id: 'junkyard-step', rows: ['###...', '###...', '######', '######', '...###', '...###'] },
    { id: 'junkyard-court', rows: ['##..##', '##..##', '##..##', '######', '######', '######'] },
  ];
  const availableSets = new Set(pilot.tileSets.map(set => set.id));
  const existingPieces = new Set(pilot.setPieces.map(piece => piece.id));
  const classes = pilot.setPieceClasses.filter(pieceClass => pieceClass.setPieces.includes('junkyard-square'));
  if (!classes.length) return;
  for (const shape of shapes) {
    if (existingPieces.has(shape.id)) continue;
    const tiles = shape.rows.flatMap((row, dy) => [...row].flatMap((cell, dx) => {
      if (cell !== '#') return [];
      const directions = [[0, -1, 'n'], [1, 0, 'e'], [0, 1, 's'], [-1, 0, 'w']] as const;
      const inward = directions.filter(([x, y]) => shape.rows[dy + y]?.[dx + x] === '#').map(([, , direction]) => direction).join('');
      return [{ dx, dy, tileSetId: `junkyard-ground-inward-${inward}-tiles` }];
    }));
    if (!tiles.every(tile => availableSets.has(tile.tileSetId))) continue;
    pilot.setPieces.push({ id: shape.id, primaryRegionClass: 'junkyard', tiles });
    for (const pieceClass of classes) pieceClass.setPieces.push(shape.id);
  }
}
