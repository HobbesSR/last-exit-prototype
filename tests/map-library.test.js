import test from 'node:test';
import assert from 'node:assert/strict';
import { validateLibrary } from '../map/macro/src/chain/library.ts';
import { REGION_TYPES } from '../map/micro/region-types.ts';
import { CHAIN_LIBRARIES, validateLibrary as validateGameLibrary } from '../map/chain.ts';
import { regionPilotLibrary } from '../map/region-pilot-library.ts';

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

test('region pilot preserves every park tile and dependent set piece as junkyard at every map size', () => {
  for (const library of CHAIN_LIBRARIES) {
    const pilot = regionPilotLibrary(library);
    const parkTiles = library.tiles.filter(tile => tile.defaultCellClass === 'park' || Object.values(tile.legend ?? {}).includes('park'));
    assert.ok(parkTiles.length);
    assert.equal(pilot.tiles.length, library.tiles.length);
    assert.equal(pilot.tiles.filter(tile => tile.defaultCellClass === 'junkyard'
      || Object.values(tile.legend ?? {}).includes('junkyard')).length, parkTiles.length);
    assert.equal(pilot.cellClasses.junkyard.regionType, 'junkyard');
    assert.equal(pilot.cellClasses.park, undefined);
    const suppressed = regionPilotLibrary(library, { omitPark: true });
    assert.equal(suppressed.tiles.length, library.tiles.length - parkTiles.length);
    assert.ok(!suppressed.setPieces.some(p => p.id.startsWith('park-')));
    const pieces = lib => lib.setPieces.filter(p => p.id.startsWith('junkyard-')).map(p => p.id).sort();
    const expected = ['junkyard-green', 'junkyard-square'];
    if (library.setPieceClasses.some(c => c.setPieces.includes('park-square'))) {
      expected.push('junkyard-court', 'junkyard-elbow', 'junkyard-step');
    }
    assert.deepEqual(pieces(pilot), expected.sort());
    assert.ok(regionPilotLibrary(library, { keepPark: true }).setPieces.some(p => p.id.startsWith('park-')));
    assert.deepEqual(validateGameLibrary(pilot).errors, []);
    assert.equal(pilot.cellClasses.hut.params.hutPilot, true);
    assert.equal(pilot.cellClasses.block.params.hutPilot, true);
    assert.equal(library.cellClasses.hut.params?.hutPilot, undefined);
  }
});
