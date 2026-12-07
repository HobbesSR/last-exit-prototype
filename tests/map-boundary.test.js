import test from 'node:test';
import assert from 'node:assert/strict';
import { canOccupy, moveBody } from '../shared/movement.ts';
import { insideMap, openPlayableArea, playableAreaFromCells, playableAreaRects, voidBoxes, voidEdges } from '../shared/playable-area.ts';
import { lineClear, reachClear } from '../shared/sight.ts';
import { initCoreSight } from '../shared/sight-core.ts';

const coreSight = await initCoreSight();

const map = {
  width: 250, height: 250, obstacles: [], gates: [],
  playableArea: { cellSize: 50, rows: [
    { y: 0, runs: [[0, 5]] },
    { y: 1, runs: [[0, 5]] },
    { y: 2, runs: [[0, 2], [3, 5]] },
    { y: 3, runs: [[0, 3]] },
    { y: 4, runs: [[0, 3]] },
  ] },
};

test('open playable ground covers partial edge cells and survives JSON without methods', () => {
  const area = JSON.parse(JSON.stringify(openPlayableArea(125, 75, 50)));
  assert.deepEqual([...playableAreaRects(area)], [
    { x: 0, y: 0, w: 150, h: 50 }, { x: 0, y: 50, w: 150, h: 50 },
  ]);
  const frame = { width: 125, height: 75, playableArea: area };
  assert.equal(insideMap(frame, 124, 74), true);
  assert.equal(insideMap(frame, 125, 74), false, 'map bounds still clip the partial cell');
});

test('cell encoding and rectangle reading retain sparse rows, holes and drawing order', () => {
  const area = playableAreaFromCells([{ x: 4, y: 3 }, { x: 1, y: 1 }, { x: 0, y: 1 }, { x: 3, y: 1 }], 50);
  assert.deepEqual(area, { cellSize: 50, rows: [
    { y: 1, runs: [[0, 2], [3, 4]] }, { y: 3, runs: [[4, 5]] },
  ] });
  assert.deepEqual([...playableAreaRects(JSON.parse(JSON.stringify(area)))], [
    { x: 0, y: 50, w: 100, h: 50 }, { x: 150, y: 50, w: 50, h: 50 }, { x: 200, y: 150, w: 50, h: 50 },
  ]);
  const frame = { width: 250, height: 200, playableArea: area };
  assert.equal(insideMap(frame, 125, 75), false, 'hole stays void');
  assert.equal(insideMap(frame, 175, 75), true);
  assert.equal(insideMap(frame, 225, 125), false, 'absent row stays void');
});

test('mask occupancy respects concave edges, a hole, and the whole body disc', () => {
  assert.equal(insideMap(map, 125, 125, 0), false, 'hole centre');
  assert.equal(insideMap(map, 225, 175, 0), false, 'concave missing arm');
  assert.equal(insideMap(map, 125, 75, 0), true);
  assert.equal(insideMap(map, 89, 125, 10), true);
  assert.equal(insideMap(map, 91, 125, 10), false, 'disc crosses into hole');
  assert.equal(insideMap(map, 125, 89, 12), false, 'disc crosses a different hole side');
  assert.equal(insideMap(map, 245, 25, 6), false, 'outer rectangle clearance');
  assert.equal(canOccupy(map, 91, 125, 10), false);
  assert.equal(canOccupy(map, 89, 125, 10), true);
});

test('movement slides along a void wall and does not enter a deep hole', () => {
  const player = { x: 75, y: 125 };
  moveBody(map, player, { x: 1, y: 1 }, 10, 30);
  assert.ok(player.x <= 90.001, `x stayed outside hole: ${player.x}`);
  assert.ok(player.y > 125, `y advanced along wall: ${player.y}`);
  assert.equal(canOccupy(map, player.x, player.y, 10), true);
  const across = { x: 75, y: 125 };
  moveBody(map, across, { x: 1 }, 10, 90);
  assert.equal(canOccupy(map, across.x, across.y, 10), true);
  assert.ok(across.x < 100, `cannot tunnel through hole: ${across.x}`);
});

test('a map without a playable area is rejected, not bounded by a default shape', () => {
  const bare = { width: 250, height: 250, obstacles: [], gates: [] };
  assert.throws(() => insideMap(bare, 125, 125), /playableArea/);
  assert.throws(() => moveBody(bare, { x: 125, y: 125 }, { x: -1, y: -1 }, 10, 160), /playableArea/);
});

test('void boxes and void edges describe outer walls, concave corners and interior holes (#1606)', () => {
  const boxes = voidBoxes(map);
  // Hole at cell (2,2) -> (100,100,50,50); missing arm at cols 3..5 rows 3..4 -> (150,150,100,100).
  assert.deepEqual(boxes.map(({ x, y, w, h }) => ({ x, y, w, h })), [
    { x: 100, y: 100, w: 50, h: 50 },
    { x: 150, y: 150, w: 100, h: 100 },
  ]);
  const edges = voidEdges(map);
  assert.equal(voidBoxes({ ...map }), boxes, 'voidBoxes caches per playableArea across spread copies');
  assert.equal(voidEdges({ ...map }), edges, 'voidEdges caches per playableArea across spread copies');
  // Every edge has an outward normal pointing from playable ground into void.
  for (const e of edges) {
    assert.ok(Math.abs(e.nx) + Math.abs(e.ny) === 1, `unit axis normal: ${JSON.stringify(e)}`);
    const mx = (e.x1 + e.x2) / 2, my = (e.y1 + e.y2) / 2;
    assert.equal(insideMap(map, mx - e.nx * 2, my - e.ny * 2), true, `playable side of ${JSON.stringify(e)}`);
    assert.equal(insideMap(map, mx + e.nx * 2, my + e.ny * 2), false, `void side of ${JSON.stringify(e)}`);
  }
  // Touching runs in one row merge rather than emitting phantom interior vertical walls.
  const touching = { width: 250, height: 50, obstacles: [], gates: [],
    playableArea: { cellSize: 50, rows: [{ y: 0, runs: [[0, 3], [3, 5]] }] } };
  assert.equal(voidEdges(touching).filter(e => e.nx !== 0).length, 2, 'only outer west and east vertical edges');
});

test('interior mask holes and outer arena edges block sight in both TS and Rust core (#1606)', () => {
  // Across the interior hole at [100, 150] x [100, 150]:
  const left = { x: 75, y: 125 }, right = { x: 175, y: 125 };
  const top = { x: 125, y: 75 }, bottom = { x: 125, y: 175 };
  // Clear line on playable ground above the hole:
  const clearA = { x: 25, y: 75 }, clearB = { x: 225, y: 75 };
  // Across the outer arena edge (x = 0 and x = 250):
  const outsideWest = { x: -20, y: 75 }, outsideEast = { x: 270, y: 75 };
  // Into the hole itself:
  const insideHole = { x: 125, y: 125 };

  for (const [label, a, b, expected] of [
    ['horizontally across interior hole', left, right, false],
    ['vertically across interior hole', top, bottom, false],
    ['into interior hole', left, insideHole, false],
    ['across western outer arena edge', clearA, outsideWest, false],
    ['across eastern outer arena edge', clearB, outsideEast, false],
    ['clear playable corridor above hole', clearA, clearB, true],
  ]) {
    assert.equal(lineClear(map, a, b), expected, `TS lineClear: ${label}`);
    assert.equal(coreSight.lineClear(map, a, b), expected, `Rust lineClear: ${label}`);
    assert.equal(reachClear(map, a, b), expected, `TS reachClear: ${label}`);
    assert.equal(coreSight.reachClear(map, a, b), expected, `Rust reachClear: ${label}`);
  }

  // Visibility polygon from (75, 125) must stop at the hole wall (x = 100) to the east and at x = 0 to the west.
  const poly = coreSight.visibilityPolygon(map, left, 300);
  const east = poly.reduce((best, p) => Math.abs(p.angle) < Math.abs(best.angle) ? p : best);
  const west = poly.reduce((best, p) => Math.abs(Math.abs(p.angle) - Math.PI) < Math.abs(Math.abs(best.angle) - Math.PI) ? p : best);
  assert.ok(Math.abs(east.x - 100) < 1e-4, `east ray stopped at hole wall x=100, got ${east.x}`);
  assert.ok(Math.abs(west.x - 0) < 1e-4, `west ray stopped at outer edge x=0, got ${west.x}`);
  // Every visibility vertex stays within the arena bounds [0, width] x [0, height].
  for (const p of poly) {
    assert.ok(p.x >= -1e-4 && p.x <= map.width + 1e-4 && p.y >= -1e-4 && p.y <= map.height + 1e-4,
      `visibility vertex stayed inside arena: ${p.x}, ${p.y}`);
  }
});
