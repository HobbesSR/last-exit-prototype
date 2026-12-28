import assert from 'node:assert/strict';
import test from 'node:test';
import { CHAIN_LIBRARIES, CHAIN_LIBRARY } from '../map/chain.ts';
import { gridSize } from '../map/macro/src/chain/declared-grid.ts';
import { briefs, chainZones } from '../map/macro/src/chain/briefs.ts';
import { regions } from '../map/macro/src/chain/regions.ts';
import { guaranteesPassability, resolution } from '../map/macro/src/chain/resolution.ts';
import { buildRegion } from '../map/micro/region-types.ts';
import { elementShapes } from '../map/micro/geometry.ts';
import { validatePortalReach } from '../map/micro/portals.ts';

const SIDES = {
  N: { dx: 0, dy: -1, opposite: 'S', segment: i => `h:0,${i}` },
  E: { dx: 1, dy: 0, opposite: 'W', segment: i => `v:6,${i}` },
  S: { dx: 0, dy: 1, opposite: 'N', segment: i => `h:6,${i}` },
  W: { dx: -1, dy: 0, opposite: 'E', segment: i => `v:0,${i}` },
};
const PIECES = [
  ['city-block', 'block'],
  ['depot-yard', 'depot'],
  ['walled-base', 'compound'],
];
const PARAMS = { mode: 'playground', zoneWidth: 4, zoneHeight: 3,
  exitCount: 2, contestantCount: 8, hunterCount: 3 };

const HINT = 'not-passable-hint';

test('ground of one class joins inside a set piece without reserving a way across every seam', () => {
  for (const library of CHAIN_LIBRARIES) {
    const members = new Map(library.tileSets.map(set => [set.id, set.members])), tiles = new Map(library.tiles.map(tile => [tile.id, tile]));
    const designs = slot => members.get(slot.tileSetId).map(id => tiles.get(id));
    let joined = 0;
    for (const piece of library.setPieces) {
      // A yard or row of huts is separate houses, each with its own way in.
      if (piece.primaryRegionClass === 'hut') continue;
      const slots = new Map(piece.tiles.map(slot => [`${slot.dx},${slot.dy}`, slot]));
      for (const slot of piece.tiles) for (const [side, spec] of Object.entries(SIDES)) {
        const across = slots.get(`${slot.dx + spec.dx},${slot.dy + spec.dy}`);
        if (!across) continue;
        for (const tile of designs(slot)) for (const other of designs(across)) {
          if (tile.defaultCellClass !== other.defaultCellClass) continue;
          for (let i = 0; i < 6; i++) {
            const facing = other.segments?.[SIDES[spec.opposite].segment(i)]?.passability;
            assert.equal(guaranteesPassability(tile.segments?.[spec.segment(i)]?.passability, facing, true), false,
              `${library.name} ${piece.id} (${slot.dx},${slot.dy}) ${side}:${i}`);
          }
          joined++;
        }
      }
    }
    assert.ok(joined > 1000, `${library.name}: ${joined} joined sides`);
  }
  assert.equal(CHAIN_LIBRARIES.length, 3, 'all three library sizes are checked');
});

/** Surround one exact set-piece footprint with field, so its original edge portals are derived. */
function pieceBrief(pieceId, type) {
  const library = CHAIN_LIBRARY, piece = library.setPieces.find(p => p.id === pieceId);
  assert.ok(piece, pieceId);
  const width = Math.max(...piece.tiles.map(slot => slot.dx)) + 1;
  const height = Math.max(...piece.tiles.map(slot => slot.dy)) + 1;
  const pieceSlots = new Map(piece.tiles.map(slot => [`${slot.dx},${slot.dy}`, slot]));
  const slots = [];
  for (let row = 0; row < height + 2; row++) for (let col = 0; col < width + 2; col++) {
    const inside = pieceSlots.get(`${col - 1},${row - 1}`);
    const design = inside ? library.tileSets.find(set => set.id === inside.tileSetId).members[0] : 'field';
    slots.push({ col, row, design, orientation: 0 });
  }
  const { width: gridWidth, height: gridHeight } = gridSize(PARAMS);
  const zones = [{ id: 'fixture', tier: 3, bonus: 0,
    cells: { x0: 0, y0: 0, x1: gridWidth - 1, y1: gridHeight - 1 } }];
  const layout = { seed: 'authored-seam', params: PARAMS, library: 'fixture', slots, setPieces: [] };
  const resolved = resolution(layout, library), found = regions(resolved, layout.seed);
  const brief = briefs(layout, resolved, found, zones, library, 40).find(b => b.type === type);
  assert.ok(brief, `${pieceId} yields a ${type} brief`);
  return brief;
}

test('representative set pieces keep external portals and enough fill to build', () => {
  for (const [piece, type] of PIECES) {
    const current = pieceBrief(piece, type);
    assert.ok(current.portals.length > 0, `${piece}: keeps an external portal`);
    assert.deepEqual(current.internalGuaranteed, [], `${piece}: no seam is guaranteed`);
    const built = buildRegion(current);
    assert.ok(built.elements.some(element => element.template.roofs?.length), `${piece} builds under a roof`);
    assert.deepEqual(validatePortalReach({ ...current, blockers: built.elements.flatMap(e => elementShapes(e)) }, { search: 'thorough' }).errors, [], piece);
  }
});

test('tiles made for set pieces stay out of the random fill', () => {
  for (const library of CHAIN_LIBRARIES) {
    const made = library.tiles.filter(tile => /-ground-inward-|^district-|^pillar-hall-/.test(tile.id));
    assert.ok(made.length > 0, library.name);
    assert.ok(made.every(tile => tile.fillable === false), library.name);
  }
});

test('all resolved libraries contain the L variant alongside their rectangular hall, with compatible prescriptions', () => {
  const sides = [['n', 0, -1, 'h:0'], ['e', 1, 0, 'v:6'], ['s', 0, 1, 'h:6'], ['w', -1, 0, 'v:0']];
  const isHall = (x, y) => x >= 0 && x < 6 && y >= 0 && y < 5 && (y < 2 || x < 3);
  for (const library of CHAIN_LIBRARIES) {
    const piece = library.setPieces.find(p => p.id === 'pillar-hall-winged');
    assert.ok(piece, `${library.name} has pillar-hall-winged`);
    const owner = library.setPieceClasses.find(c => c.setPieces.includes('pillar-hall'));
    assert.ok(owner.setPieces.includes(piece.id));
    assert.ok(library.setPieces.some(p => p.id === 'pillar-hall'));
    assert.equal(piece.primaryRegionClass, 'hall');
    assert.equal(piece.tiles.length, 30);
    const fieldSet = library.tileSets.find(s => s.id === 'fields');
    const field = library.tiles.find(t => t.id === fieldSet.members[0]);
    assert.equal(field.defaultCellClass, 'open');
    assert.ok(Object.values(field.segments).every(s => s.passability === 'any' && Object.keys(s).length === 1));
    for (const slot of piece.tiles) {
      const { dx: x, dy: y, tileSetId } = slot;
      if (!isHall(x, y)) { assert.equal(tileSetId, 'fields'); continue; }
      const set = library.tileSets.find(s => s.id === tileSetId);
      const tile = library.tiles.find(t => t.id === set.members[0]);
      assert.equal(tile.defaultCellClass, 'hall');
      for (const [d, dx, dy, prefix] of sides) for (let k = 0; k < 6; k++) {
        const key = `${prefix},${k}`;
        if (isHall(x + dx, y + dy)) assert.equal(tile.segments[key].passability, HINT, `${library.name} ${x},${y} ${d}`);
      }
    }
  }
});

test('a placed winged variant becomes an L-shaped hall brief with real portals and one car park', () => {
  const library = CHAIN_LIBRARY, piece = library.setPieces.find(p => p.id === 'pillar-hall-winged');
  assert.ok(piece);
  const ox = 25, oy = 12, slots = [];
  for (let y = -1; y <= 5; y++) for (let x = -1; x <= 6; x++) {
    const slot = piece.tiles.find(t => t.dx === x && t.dy === y);
    const set = library.tileSets.find(s => s.id === (slot?.tileSetId ?? 'fields'));
    slots.push({ col: ox + x, row: oy + y, design: set.members[0], orientation: 0 });
  }
  const params = { mode: 'playground', zoneWidth: 12, zoneHeight: 6, exitCount: 2, contestantCount: 8, hunterCount: 3 };
  for (const seed of ['1', '7', '533']) {
    const layout = { seed, params, library: library.name, slots, setPieces: [] };
    const resolved = resolution(layout, library), found = regions(resolved, layout.seed);
    const region = found.regions.find(r => r.class === 'hall');
    assert.ok(region);
    assert.equal(region.cells.length, 21 * 36);
    const input = briefs(layout, resolved, found, chainZones(params), library, 40).find(b => b.id === region.id);
    assert.ok(input.portals.length > 0);
    assert.equal(input.internalGuaranteed.length, 0);
    const result = buildRegion(input);
    assert.ok(result.elements.some(e => e.label.startsWith('hall-pillar-')) && result.manifest.vehicles > 0, seed);
    assert.deepEqual(validatePortalReach({ ...input, blockers: result.elements.flatMap(e => elementShapes(e)) }, { search: 'thorough' }).errors, [], seed);
  }
});
