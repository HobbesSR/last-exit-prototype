import { DISTRICTS, GROUND, LANDINGS } from './district-plans.ts';
import { CHAIN_TILE_SIZE } from './library.ts';
import type { ChainLibrary, ChainSetPieceSlot, ChainTileDesign, ChainTileSet, SegmentPrescription } from './library.ts';

const SIDE = [
  { name: 'n', dx: 0, dy: -1, line: 'h:0' },
  { name: 'e', dx: 1, dy: 0, line: 'v:6' },
  { name: 's', dx: 0, dy: 1, line: 'h:6' },
  { name: 'w', dx: -1, dy: 0, line: 'v:0' },
] as const;
type Side = typeof SIDE[number];
type Segments = Record<string, SegmentPrescription>;
const HALF = CHAIN_TILE_SIZE / 2;

/** One half-side opening, aligned with the rest of the library (52.2). */
function face(segments: Segments, line: string, opens: boolean) {
  for (let i = 0; i < CHAIN_TILE_SIZE; i++) {
    segments[line + ',' + i] = { passability: opens && i >= HALF ? 'passable' : 'not-passable-hint' };
  }
}

/** Split off a three-cell strip, keeping one opening from the apron to its owner. */
function apron(tile: ChainTileDesign, side: Side, ground: string): ChainTileDesign {
  const segments = { ...tile.segments };
  face(segments, side.dx ? 'v:3' : 'h:3', true);
  const cells = Array.from({ length: CHAIN_TILE_SIZE }, (_, y) =>
    Array.from({ length: CHAIN_TILE_SIZE }, (_, x) => {
      const along = side.dx ? x : y;
      const outside = side.dx + side.dy < 0 ? along < HALF : along >= HALF;
      return outside ? 'a' : '.';
    }).join(''));
  return { ...tile, id: tile.id + '-' + side.name + '-' + ground, cells, legend: { a: ground }, segments };
}

/** Fill can continue a yard, turn across it into cover, or meet a bank of rubble. */
function verges(): ChainTileDesign[] {
  const segments: Segments = {};
  face(segments, 'h:6', false);
  const tile = { id: 'verge', defaultCellClass: 'cover', orientations: [0, 90, 180, 270], weight: 0.65, segments };
  return ['junkyard', 'rubble', 'open'].map(ground => apron(tile, SIDE[0], ground));
}

/**
 * Compile the district plans into ordinary set pieces. Interior joins don't
 * reserve a portal every six cells. Along a boundary, both sides open the first
 * tile of a run, then alternate, starting again when either neighbour changes.
 * On an exposed run the neighbouring piece or the fill gets the last word:
 * defer the opening to it so even interlocking pieces can meet at the edge.
 * At a return, the choice of full ground or an apron is the placement draw.
 */
export function withIrregularDistricts(library: ChainLibrary): ChainLibrary {
  // Single-region libraries have no such pieces. A saved custom library
  // can already contain the compiled slots, including all three landings.
  const pieces = library.setPieces.filter(piece => piece.id === 'landing' || Object.hasOwn(DISTRICTS, piece.id));
  if (pieces.every(piece => piece.tiles.every(slot => slot.tileSetId.startsWith('district-')))) return library;
  const tiles = new Map<string, ChainTileDesign>();
  const sets = new Map<string, ChainTileSet>();

  function slots(rows: readonly string[]): ChainSetPieceSlot[] {
    const at = (x: number, y: number) => rows[y]?.[x]?.toUpperCase() ?? '.';
    const result: ChainSetPieceSlot[] = [];
    for (const [dy, row] of rows.entries()) for (const [dx, mark] of [...row].entries()) {
      if (mark === '.') continue;
      const letter = mark.toUpperCase(), ground = GROUND[letter];
      if (!ground || !library.cellClasses[ground]) throw new Error(`Missing district class for ${mark} (${ground}).`);
      const faces = SIDE.map(side => {
        const x = dx + side.dx, y = dy + side.dy, other = at(x, y);
        if (other === letter || (letter === 'A' && side.name === 'w')) return 'h';
        const stepX = Math.abs(side.dy), stepY = Math.abs(side.dx);
        let offset = 0;
        while (at(dx - stepX * (offset + 1), dy - stepY * (offset + 1)) === letter &&
               at(x - stepX * (offset + 1), y - stepY * (offset + 1)) === other) offset++;
        if (offset % 2) return 'h';
        return other === '.' ? 'a' : 'p';
      });
      const id = 'district-' + ground + '-' + faces.join('');
      if (!tiles.has(id)) {
        const segments: Segments = {};
        for (const [i, side] of SIDE.entries()) {
          if (faces[i] !== 'a') face(segments, side.line, faces[i] === 'p');
        }
        tiles.set(id, { id, defaultCellClass: ground, orientations: [0], fillable: false, segments });
      }
      const edges = mark === letter ? [] : SIDE.filter(side => at(dx + side.dx, dy + side.dy) === '.');
      const tileSetId = id + '-tiles' + edges.map(side => '-' + side.name).join('');
      if (!sets.has(tileSetId)) {
        const members = [id];
        for (const side of edges) {
          const strip = apron(tiles.get(id)!, side, ground === 'cover' ? 'open' : 'cover');
          tiles.set(strip.id, strip);
          members.push(strip.id);
        }
        sets.set(tileSetId, { id: tileSetId, members });
      }
      result.push({ dx, dy, tileSetId });
    }
    return result;
  }

  const setPieces = library.setPieces.flatMap(piece => {
    if (piece.id === 'landing') return Object.entries(LANDINGS).map(([id, rows]) => ({ ...piece, id, tiles: slots(rows) }));
    const rows = Object.hasOwn(DISTRICTS, piece.id) ? DISTRICTS[piece.id] : undefined;
    return [rows ? { ...piece, tiles: slots(rows) } : piece];
  });
  const setPieceClasses = library.setPieceClasses.map(group => ({
    ...group, setPieces: group.setPieces.flatMap(id => id === 'landing' ? Object.keys(LANDINGS) : [id]),
  }));
  return { ...library, tiles: [...library.tiles, ...tiles.values(), ...verges()],
    tileSets: [...library.tileSets, ...sets.values()], setPieces, setPieceClasses };
}
