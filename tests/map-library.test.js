import test from 'node:test';
import assert from 'node:assert/strict';
import { validateLibrary } from '../map/macro/src/chain/library.ts';
import { REGION_TYPES } from '../map/micro/region-types.ts';
import { CHAIN_LIBRARIES, validateLibrary as validateGameLibrary, withIrregularDistricts } from '../map/chain.ts';

/**
 * B4 (#97): the chain's bundled libraries are valid for the game. Maps built from them,
 * with the game's own strategies, are slow-tier work (31, #849): tests/slow/map-library.test.js
 * checks one at 24 contestants and one at the default count, diagnosed whole.
 */
test('every class in each bundled library names a region type the game registers', () => {
  for (const library of CHAIN_LIBRARIES) {
    assert.deepEqual(validateLibrary(library, new Set(Object.keys(REGION_TYPES))), { valid: true, errors: [] }, library.name);
  }
});

test('each bundled library is valid for the game under matched passability (#849)', () => {
  for (const library of CHAIN_LIBRARIES) {
    assert.deepEqual(validateGameLibrary(library).errors, [], library.name);
    assert.equal(library.passabilityRules, 'matched', library.name);
    // Weight 0 is retired in bundled content: `fillable: false` keeps a tile to set pieces (17.2.2).
    assert.deepEqual(library.tiles.filter(tile => !(tile.weight > 0)).map(tile => tile.id), [], library.name);
  }
});

test('every bundled size offers salvage and freight destinations in place of parks and markets', () => {
  for (const library of CHAIN_LIBRARIES) {
    for (const type of ['junkyard', 'shipyard']) {
      assert.equal(library.cellClasses[type].regionType, type);
      assert.ok(library.tiles.some(tile => tile.defaultCellClass === type));
      assert.ok(library.setPieces.some(piece => piece.primaryRegionClass === type));
    }
    assert.equal(library.cellClasses.park, undefined);
    assert.equal(library.cellClasses.market, undefined);
    const pieces = library.setPieceClasses.flatMap(group => group.setPieces);
    if (pieces.includes('junkyard-square')) {
      for (const shape of ['court', 'elbow', 'step']) assert.ok(pieces.includes('junkyard-' + shape));
    }
  }
});

test('irregular plans leave a full landing and two different searches at every start', () => {
  for (const base of CHAIN_LIBRARIES) {
    const library = withIrregularDistricts(base);
    assert.deepEqual(validateGameLibrary(library).errors, [], base.name);
    assert.deepEqual(withIrregularDistricts(library), library, 'reopening a compiled library adds no more variants');
    const starts = library.setPieceClasses.find(g => g.placementRule === 'start');
    const sets = new Map(library.tileSets.map(s => [s.id, s.members]));
    const tiles = new Map(library.tiles.map(t => [t.id, t]));
    assert.ok(starts.setPieces.length > 1);
    for (const id of starts.setPieces) {
      const slots = library.setPieces.find(p => p.id === id).tiles;
      const choices = slots.map(slot => sets.get(slot.tileSetId).map(name => tiles.get(name)));
      const ground = choices.map(group => group[0].defaultCellClass);
      assert.equal(ground.filter(t => t === 'arrival').length, 6, id);
      assert.ok(ground.includes('hut') && ground.includes('ruins'), id);
      assert.ok(choices.some(group => group.length > 1), 'an edge can step back');
      assert.ok(choices.flat().filter(t => t.defaultCellClass === 'arrival').every(t => !t.cells), 'no apron takes spawn space');
    }
  }
});
