import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAIN_LIBRARY } from '../map/chain.ts';
import { CELL_SCALE } from '../map/kernel/scale.ts';
import { libraryFingerprint } from '../map/macro/src/coding.ts';
import { declaredGrid, layoutViolations, orientDesign } from '../map/macro/src/chain/declared-grid.ts';
import { resolution } from '../map/macro/src/chain/resolution.ts';
import { regions, portalViolations } from '../map/macro/src/chain/regions.ts';
import { briefs, chainZones } from '../map/macro/src/chain/briefs.ts';
import { buildRegion } from '../map/micro/region-types.ts';
import { createRegionMask, elementShapes, findRegionRoute } from '../map/micro/geometry.ts';
import { hunterClearance, portalStands, validatePortalReach } from '../map/micro/portals.ts';
import { composeRegions } from '../map/micro/compose.ts';
import { diagnoseBuiltMap } from '../map/micro/diagnose.ts';
import { builtMapCollision, builtMapFrame } from '../map/micro/adapter.ts';
import { canOccupy, moveBody } from '../shared/movement.ts';

const PARAMS = { mode: 'playground', zoneWidth: 1, zoneHeight: 1,
  exitCount: 2, contestantCount: 8, hunterCount: 3 };
const CLEAR = ['clear-rubble-bank', 'clear-rubble-bend', 'clear-rubble-center'];
const tile = id => CHAIN_LIBRARY.tiles.find(design => design.id === id);

function layout(slots, library = CHAIN_LIBRARY, params = PARAMS) {
  return { seed: 'clear-tiles', params, library: libraryFingerprint(library),
    slots: slots.map(([col, row, design, orientation = 0]) => ({ col, row, design, orientation })), setPieces: [] };
}
const at = (grid, x, y) => grid.cells[y * grid.width + x];
// The game fill case builds a whole game map, so it is in tests/slow/map-clear-tiles.test.js (31, #1071).

test('authored clear tiles leave their unpainted cells deferred in every orientation', () => {
  for (const id of CLEAR) {
    const design = tile(id);
    assert.ok(design, id);
    assert.deepEqual(design.orientations, [0, 90, 180, 270]);
    assert.ok(Object.values(design.segments).every(segment => segment.adjacency === undefined), `${id} does not ask its neighbours for a class`);
    for (const orientation of design.orientations) {
      const placed = layout([[2, 2, id, orientation]]);
      const grid = declaredGrid(placed, CHAIN_LIBRARY);
      const oriented = orientDesign(design, orientation);
      assert.deepEqual(layoutViolations(grid), [], `${id}@${orientation}`);
      for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++)
        assert.equal(at(grid, 12 + x, 12 + y), oriented.cells[y * 6 + x], `${id}@${orientation} ${x},${y}`);
      assert.equal(oriented.cells.filter(cell => cell === 'any').length,
        id.endsWith('bank') ? 18 : id.endsWith('bend') ? 9 : 20);
      const resolved = resolution(placed, CHAIN_LIBRARY);
      for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++)
        assert.equal(at(resolved, 12 + x, 12 + y), oriented.cells[y * 6 + x] === 'any' ? 'open' : 'rubble',
          `${id}@${orientation} ${x},${y}`);
      const found = regions(resolved, placed.seed);
      assert.deepEqual(portalViolations(found), [], `${id}@${orientation}`);
      assert.ok(found.portals.some(portal => portal.length === (id.endsWith('center') ? 4 : 3)),
        `${id}@${orientation} keeps its authored opening`);
    }
  }
});

test('a neighbouring adjacency ask settles an authored any cell, and conflicting corner asks fail', () => {
  // The bank's top-right cell is `any`. Its east and north neighbours may each ask it for a class.
  const ask = (id, segments) => ({ ...tile('field'), id, segments: { ...tile('field').segments, ...segments } });
  const library = { ...CHAIN_LIBRARY, tiles: [...CHAIN_LIBRARY.tiles,
    ask('asks-rubble-west', { 'v:0,0': { adjacency: 'rubble', passability: 'any' } }),
    ask('asks-cover-south', { 'h:6,5': { adjacency: 'cover', passability: 'any' } })] };
  const bank = [2, 2, 'clear-rubble-bank'];
  const east = [3, 2, 'asks-rubble-west'];
  const north = [2, 1, 'asks-cover-south'];
  const onlyEast = layout([bank, east], library);
  const declared = declaredGrid(onlyEast, library);
  assert.equal(at(declared, 17, 12), 'any');
  assert.deepEqual(layoutViolations(declared), []);
  assert.equal(at(resolution(onlyEast, library), 17, 12), 'rubble');
  assert.equal(at(resolution(onlyEast, library), 16, 12), 'open', 'an unasked any cell still defaults to open');

  const corner = layout([bank, east, north], library);
  assert.equal(at(declaredGrid(corner, library), 17, 12), 'any');
  assert.match(layoutViolations(declaredGrid(corner, library)).join('; '), /any cell 17,12 is asked for cover and rubble/);
  assert.throws(() => resolution(corner, library), /any cell 17,12 is asked for rubble and cover|any cell 17,12 is asked for cover and rubble/);
});

test('rotated bank and bend merge into an irregular rubble region and build reachable portals', () => {
  const placed = layout([[1, 1, 'field'], [2, 1, 'field'],
    [1, 2, 'clear-rubble-bank', 180], [2, 2, 'clear-rubble-bend', 0]]);
  const grid = declaredGrid(placed, CHAIN_LIBRARY);
  assert.deepEqual(layoutViolations(grid), []);
  const resolved = resolution(placed, CHAIN_LIBRARY);
  const found = regions(resolved, placed.seed);
  assert.deepEqual(portalViolations(found), []);
  const rubble = found.regions.filter(region => region.class === 'rubble');
  assert.equal(rubble.length, 1, 'the painted rubble joins across the tile seam');
  assert.equal(rubble[0].cells.length, 45);
  assert.ok(found.regions.some(region => region.class === 'open'));
  const inputs = briefs(placed, resolved, found, chainZones(PARAMS), CHAIN_LIBRARY, 48);
  assert.ok(inputs.some(input => input.type === 'rubble' && input.portals.length >= 2));
  assert.ok(inputs.some(input => input.type === 'open' && input.portals.length >= 2));
  for (const input of inputs) {
    const built = buildRegion(input);
    if (input.type === 'rubble') assert.ok(built.elements.length, 'merged rubble paints physical geometry');
    const blockers = built.elements.flatMap(element => elementShapes(element));
    // Thorough, as the map diagnosis is: the grid search misses this rubble's gap (#849).
    assert.deepEqual(validatePortalReach({ ...input, blockers }, { search: 'thorough' }).errors, [], `${input.type} ${input.id}`);
  }
});

test('centered rubble leaves a clear ring that carries hunter movement through a built cover patch', () => {
  const design = tile('clear-rubble-center');
  const court = CHAIN_LIBRARY.setPieces.find(piece => piece.id === 'rubble-court');
  // The four cover tiles beside the centre face it with a passable side, so the ring is
  // guaranteed all round under matched passability (#849); the corners are plain cover.
  const facing = { 1: 's', 3: 'e', 5: 'w', 7: 'n' };
  // Sparse sides (#851, #895) give the court's slots their own `-sp-<n>` sets; the authored set is the stem.
  assert.deepEqual(court.tiles.map(slot => ({ ...slot, tileSetId: slot.tileSetId.replace(/-sp-\d+$/, '') })), Array.from({ length: 9 }, (_, i) => ({ dx: i % 3, dy: Math.floor(i / 3),
    tileSetId: i === 4 ? 'clear-rubble-centers' : facing[i] ? `cover-ground-court-${facing[i]}-tiles` : 'cover-grounds' })),
    'the shipped courtyard supplies the tested surrounding cover');
  const member = id => CHAIN_LIBRARY.tileSets.find(set => set.id === id).members[0];
  const params = { ...PARAMS, zoneWidth: 2, zoneHeight: 2 };
  assert.deepEqual(design.cells, ['......', '.rrrr.', '.rrrr.', '.rrrr.', '.rrrr.', '......']);
  const perimeter = Array.from({ length: 6 }, (_, i) => [`h:0,${i}`, `h:6,${i}`, `v:0,${i}`, `v:6,${i}`]).flat();
  // Under matched passability (#849) the tile edges are `any`, so the courtyard's cover can meet
  // them; the authored crossing stays passable and the rest of the island's sides are hinted.
  const crossing = [1, 2, 3, 4].map(i => `h:1,${i}`);
  const sides = [1, 2, 3, 4].flatMap(i => [`h:5,${i}`, `v:1,${i}`, `v:5,${i}`]);
  assert.deepEqual(Object.keys(design.segments).sort(), [...perimeter, ...crossing, ...sides].sort());
  const stated = Object.fromEntries(Object.entries(design.segments).map(([key, segment]) => [key, segment.passability]));
  for (const key of perimeter) assert.equal(stated[key], 'any', key);
  for (const key of crossing) assert.equal(stated[key], 'passable', key);
  for (const key of sides) assert.equal(stated[key], 'not-passable-hint', key);
  assert.ok(Object.values(design.segments).every(segment => segment.adjacency === undefined));
  const isolatedLibrary = structuredClone(CHAIN_LIBRARY);
  for (const orientation of design.orientations) {
    const slots = [];
    for (let row = 3; row <= 5; row++) for (let col = 3; col <= 5; col++) {
      if (col === 4 && row === 4) {
        slots.push([col, row, design.id, orientation]);
        continue;
      }
      // Placing the 3x3 courtyard alone in playground exposes outer cover sides to the perimeter (#1752).
      const baseId = member(court.tiles[(row - 3) * 3 + col - 3].tileSetId);
      const borderId = `${baseId}-ring-${col}-${row}`;
      if (!isolatedLibrary.tiles.some(t => t.id === borderId)) {
        const baseTile = isolatedLibrary.tiles.find(t => t.id === baseId);
        const segments = structuredClone(baseTile.segments);
        for (const [k, s] of Object.entries(segments)) {
          if (s.passability !== 'passable') continue;
          if ((col === 3 && k.startsWith('v:0,')) || (col === 5 && k.startsWith('v:6,')) ||
              (row === 3 && k.startsWith('h:0,')) || (row === 5 && k.startsWith('h:6,')))
            s.passability = 'not-passable-hint';
        }
        isolatedLibrary.tiles.push({ ...baseTile, id: borderId, orientations: [0], segments });
      }
      slots.push([col, row, borderId, 0]);
    }
    const placed = layout(slots, isolatedLibrary, params), grid = declaredGrid(placed, isolatedLibrary);
    assert.deepEqual(layoutViolations(grid), [], `${orientation} adjacency`);
    const resolved = resolution(placed, isolatedLibrary), found = regions(resolved, placed.seed);
    assert.deepEqual(portalViolations(found), [], `${orientation} portal width`);
    const inputs = briefs(placed, resolved, found, chainZones(params), isolatedLibrary, 40);
    const rubble = inputs.find(input => input.type === 'rubble');
    const open = inputs.find(input => input.type === 'open');
    assert.equal(rubble.cells.length, 16, `${orientation} centered rubble ownership`);
    assert.equal(rubble.fillCells.length, 12, `${orientation} rubble keeps its clear margin`);
    assert.equal(open.cells.length, 20, `${orientation} open ring ownership`);
    const results = inputs.map(input => buildRegion(input));
    assert.ok(results.find(result => result.brief.type === 'rubble').manifest.obstacles >= 2,
      `${orientation} places physical debris inside the ring`);
    const composed = composeRegions(results);
    assert.deepEqual(diagnoseBuiltMap(composed), [], `${orientation} composed portal promises`);

    // The route uses all explicitly assembled cells and geometry; movement then checks
    // the same hunter clearance through the arena collision used by a live match.
    const stands = portalStands(open).flatMap(portal => portal.points);
    assert.ok(stands.length >= 2, `${orientation} has original open-region portal stands`);
    const from = stands[0], to = stands.at(-1), radius = hunterClearance(40);
    assert.notDeepEqual(from, to, `${orientation} traverses distinct portal stands`);
    assert.equal(radius, 40 * (CELL_SCALE.hunterRadius + CELL_SCALE.clearanceMargin), 'the cell-profile hunter clearance at 40 units per cell');
    const mask = createRegionMask({ cellSize: 40, cells: inputs.flatMap(input => input.cells) });
    const blockers = results.flatMap(result => result.elements.flatMap(elementShapes));
    const route = findRegionRoute(mask, blockers, from, to, radius);
    assert.ok(route, `${orientation} assembled hunter route reaches the original portal stands`);
    assert.ok(route.length >= 2, `${orientation} route spans the clear ring`);
    const collision = builtMapCollision(composed), { origin } = builtMapFrame(composed);
    const mover = { x: from.x + origin.x, y: from.y + origin.y };
    assert.ok(canOccupy(collision, mover.x, mover.y, radius), `${orientation} first portal stand fits`);
    for (const goal of route.slice(1)) {
      let steps = 1000;
      while (Math.hypot(goal.x + origin.x - mover.x, goal.y + origin.y - mover.y) > .01 && steps-- > 0) {
        const dx = goal.x + origin.x - mover.x, dy = goal.y + origin.y - mover.y, distance = Math.hypot(dx, dy);
        moveBody(collision, mover, { x: dx / distance, y: dy / distance }, radius, Math.min(4, distance));
        assert.ok(canOccupy(collision, mover.x, mover.y, radius), `${orientation} body stays in the built map`);
      }
      assert.ok(steps > 0, `${orientation} actual movement reaches the portal stand`);
    }
    assert.ok(Math.hypot(to.x + origin.x - mover.x, to.y + origin.y - mover.y) <= .01,
      `${orientation} mover arrives at the destination portal stand`);
  }
});
