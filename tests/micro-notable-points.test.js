import assert from 'node:assert/strict';
import test from 'node:test';
import { regionNotablePoints } from '../map/micro/sdk.ts';

function region(rows, { x = 0, y = 0, cellSize = 10 } = {}) {
  return {
    cellSize,
    cells: rows.flatMap((row, dy) => [...row].flatMap((cell, dx) =>
      cell === '#' ? [{ x: x + dx, y: y + dy }] : [])),
  };
}

test('outline corners distinguish convex, reflex and straight vertices', () => {
  const brief = region(['##', '#.'], { x: -3, y: 4 });
  const points = regionNotablePoints(brief);
  assert.deepEqual(points, [
    { kind: 'convex-corner', point: { x: -30, y: 40 } },
    { kind: 'convex-corner', point: { x: -10, y: 40 } },
    { kind: 'reflex-corner', point: { x: -20, y: 50 } },
    { kind: 'convex-corner', point: { x: -10, y: 50 } },
    { kind: 'convex-corner', point: { x: -30, y: 60 } },
    { kind: 'convex-corner', point: { x: -20, y: 60 } },
  ]);
  assert.deepEqual(regionNotablePoints({ ...brief, cells: [...brief.cells].reverse() }), points);
});

test('neck crosses the middle of a narrow plateau between wider sections in either axis', () => {
  const brief = region(['###', '###', '.#.', '.#.', '###', '###']);
  const onlyNecks = (region, options) => regionNotablePoints(region, options).filter(point => point.kind === 'neck');
  assert.deepEqual(onlyNecks(brief), [
    { kind: 'neck', point: { x: 15, y: 25 }, span: [{ x: 10, y: 25 }, { x: 20, y: 25 }], width: 10 },
  ]);
  assert.deepEqual(onlyNecks({ ...brief, cells: brief.cells.map(({ x, y }) => ({ x: y, y: x })) }), [
    { kind: 'neck', point: { x: 25, y: 15 }, span: [{ x: 25, y: 10 }, { x: 25, y: 20 }], width: 10 },
  ]);
  assert.deepEqual(onlyNecks(region(['###', '.##', '###']), { maxNeckWidthCells: 1 }), []);
  assert.deepEqual(onlyNecks(region(['###', '.#.', '.#.'])), []);
});

test('hole centres land in each enclosed void and open bays produce none', () => {
  const points = regionNotablePoints(region(['#######', '#..#.##', '#.#####', '#######'], { cellSize: 12 }));
  assert.deepEqual(points.filter(point => point.kind === 'hole-centre'), [
    { kind: 'hole-centre', point: { x: 54, y: 18 } },
    { kind: 'hole-centre', point: { x: 22, y: 22 } },
  ]);
  assert.ok(points.some(p => p.kind === 'reflex-corner' && p.point.x === 12 && p.point.y === 12));
  assert.ok(regionNotablePoints(region(['#.##', '#..#', '####'])).every(p => p.kind !== 'hole-centre'));
  assert.deepEqual(regionNotablePoints(region(['####', '#..#', '#..#', '####'])).find(p => p.kind === 'hole-centre'),
    { kind: 'hole-centre', point: { x: 20, y: 20 } });
  assert.deepEqual(regionNotablePoints(region(['#####', '#.#.#', '#.#.#', '#.#.#', '#...#', '#####'])).find(p => p.kind === 'hole-centre'),
    { kind: 'hole-centre', point: { x: 15, y: 35 } });
});
